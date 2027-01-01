// Velvet V33 — Real 6-Digit Email OTP (zero dependencies)
// Primary (100% Inbox Delivery): Gmail SMTP via GMAIL_APP_PASSWORD secret
//   Required Netlify secret: GMAIL_APP_PASSWORD (16-char Google App Password)
//   Optional Netlify env var: GMAIL_USER (defaults to sajidkhanyt77@gmail.com)
// Fallback: Brevo API via BREVO_API_KEY secret

const crypto = require('crypto');
const tls = require('tls');

const HEADERS = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const OTP_TTL_MS = 10 * 60 * 1000;

function getSecret(base) {
  return crypto.createHash('sha256').update('velvet-otp-v33:' + base).digest();
}

function signPayload(secret, email, otp, exp, purpose) {
  return crypto.createHmac('sha256', secret).update(`${email.toLowerCase()}|${otp}|${exp}|${purpose}`).digest('hex');
}

function safeEqualHex(a, b) {
  try {
    const ba = Buffer.from(String(a || ''), 'hex');
    const bb = Buffer.from(String(b || ''), 'hex');
    if (ba.length !== bb.length || ba.length === 0) return false;
    return crypto.timingSafeEqual(ba, bb);
  } catch {
    return false;
  }
}

// Zero-dependency SMTPS client for smtp.gmail.com:465
function sendViaGmailSMTP({ user, appPassword, to, subject, html, text }) {
  return new Promise((resolve, reject) => {
    const pass = appPassword.replace(/\s+/g, '');
    const boundary = 'velvet_' + crypto.randomBytes(6).toString('hex');
    const dateHdr = new Date().toUTCString();
    const rawMsg = [
      `From: "Velvet App" <${user}>`,
      `To: <${to}>`,
      `Subject: =?UTF-8?B?${Buffer.from(subject, 'utf8').toString('base64')}?=`,
      `Date: ${dateHdr}`,
      `MIME-Version: 1.0`,
      `Content-Type: multipart/alternative; boundary="${boundary}"`,
      ``,
      `--${boundary}`,
      `Content-Type: text/plain; charset=UTF-8`,
      `Content-Transfer-Encoding: 8bit`,
      ``,
      text,
      ``,
      `--${boundary}`,
      `Content-Type: text/html; charset=UTF-8`,
      `Content-Transfer-Encoding: 8bit`,
      ``,
      html,
      ``,
      `--${boundary}--`,
      ``,
    ].join('\r\n');

    const socket = tls.connect(465, 'smtp.gmail.com', { servername: 'smtp.gmail.com' });
    let buf = '';
    let step = 0;
    let settled = false;
    const finish = (err, info) => {
      if (settled) return;
      settled = true;
      try { socket.end(); socket.destroy(); } catch {}
      if (err) reject(err); else resolve(info);
    };

    socket.setTimeout(12000, () => finish(new Error('Gmail SMTP timeout')));
    socket.on('error', (err) => finish(err));

    const cmds = [
      `EHLO www-velvet-com.netlify.app`,
      `AUTH LOGIN`,
      Buffer.from(user).toString('base64'),
      Buffer.from(pass).toString('base64'),
      `MAIL FROM:<${user}>`,
      `RCPT TO:<${to}>`,
      `DATA`,
      rawMsg.replace(/^\./gm, '..') + `\r\n.`,
      `QUIT`,
    ];

    socket.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() || '';
      for (const line of lines) {
        if (!line) continue;
        // Wait for final line of multi-line reply (e.g. "250 OK", not "250-SIZE")
        if (/^\d{3}-/.test(line)) continue;
        const code = parseInt(line.slice(0, 3), 10);
        if (code >= 400) {
          return finish(new Error(`SMTP ${line}`));
        }
        if (step < cmds.length) {
          const next = cmds[step++];
          socket.write(next + '\r\n');
        } else {
          return finish(null, { provider: 'gmail', messageId: line });
        }
      }
    });
  });
}

async function sendViaBrevo({ apiKey, senderEmail, senderName, to, subject, html, text }) {
  const resp = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: {
      'api-key': apiKey,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      sender: { name: senderName, email: senderEmail },
      to: [{ email: to }],
      subject,
      htmlContent: html,
      textContent: text,
    }),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) throw new Error(data.message || `Brevo HTTP ${resp.status}`);
  return { provider: 'brevo', messageId: data.messageId || 'accepted' };
}

exports.handler = async function (event) {
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers: HEADERS, body: '' };
  }

  const gmailPass = (process.env.GMAIL_APP_PASSWORD || '').trim();
  const gmailUser = (process.env.GMAIL_USER || 'sajidkhanyt77@gmail.com').trim();
  const brevoKey = (process.env.BREVO_API_KEY || '').trim();
  const signingBase = gmailPass || brevoKey;

  if (event.httpMethod === 'GET') {
    return {
      statusCode: 200,
      headers: HEADERS,
      body: JSON.stringify({
        ok: true,
        configured: Boolean(signingBase),
        provider: gmailPass ? 'gmail-smtp' : (brevoKey ? 'brevo' : 'none'),
      }),
    };
  }

  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, headers: HEADERS, body: JSON.stringify({ error: 'Method not allowed' }) };
  }

  if (!signingBase) {
    return {
      statusCode: 500,
      headers: HEADERS,
      body: JSON.stringify({ error: 'Server missing GMAIL_APP_PASSWORD or BREVO_API_KEY in Netlify.' }),
    };
  }

  let body = {};
  try { body = JSON.parse(event.body || '{}'); }
  catch { return { statusCode: 400, headers: HEADERS, body: JSON.stringify({ error: 'Invalid JSON body' }) }; }

  const action = String(body.action || '').trim().toLowerCase();
  const email = String(body.email || '').trim().toLowerCase();
  const purpose = body.purpose === 'reset' ? 'reset' : 'login';

  if (!EMAIL_RE.test(email)) {
    return { statusCode: 400, headers: HEADERS, body: JSON.stringify({ error: 'Sahi email address enter karein.' }) };
  }

  const secret = getSecret(signingBase);

  if (action === 'send') {
    const otp = String(crypto.randomInt(100000, 999999));
    const exp = Date.now() + OTP_TTL_MS;
    const sig = signPayload(secret, email, otp, exp, purpose);
    const token = Buffer.from(JSON.stringify({ exp, sig, purpose })).toString('base64url');
    const title = purpose === 'reset' ? 'Velvet Password Reset Code' : 'Velvet Login Code';
    const subject = `${otp} — ${title}`;
    const text = `${title}: ${otp}\n\nYeh code 10 minutes mein expire hoga. Agar aapne request nahi kiya to ignore karein.`;
    const html = `
      <div style="font-family:system-ui,-apple-system,sans-serif;background:#070b0f;color:#f1f5f9;padding:28px 20px;border-radius:16px;max-width:460px;margin:0 auto;border:1px solid rgba(52,211,153,0.35);">
        <div style="text-align:center;font-size:22px;font-weight:800;letter-spacing:1px;margin-bottom:6px;">Velvet <span style="color:#fbbf24;">S ❤️ M</span></div>
        <h2 style="text-align:center;margin:0 0 12px;color:#34d399;font-size:18px;">${title}</h2>
        <p style="font-size:14px;color:#cbd5e1;text-align:center;margin:0 0 18px;">Aapka 6-digit verification code yeh hai (10 min valid):</p>
        <div style="font-size:34px;font-weight:800;letter-spacing:10px;text-align:center;background:#111b21;color:#6ee7b7;padding:18px;border-radius:14px;border:1px solid rgba(52,211,153,0.4);">${otp}</div>
        <p style="font-size:12px;color:#64748b;text-align:center;margin:18px 0 0;">Agar aapne yeh request nahi ki, to is email ko ignore kar dein.</p>
      </div>`;

    try {
      let info;
      if (gmailPass) {
        info = await sendViaGmailSMTP({ user: gmailUser, appPassword: gmailPass, to: email, subject, html, text });
      } else {
        info = await sendViaBrevo({ apiKey: brevoKey, senderEmail: gmailUser, senderName: 'Velvet App', to: email, subject, html, text });
      }
      return {
        statusCode: 200,
        headers: HEADERS,
        body: JSON.stringify({ ok: true, token, expiresIn: 600, provider: info.provider, messageId: info.messageId }),
      };
    } catch (err) {
      return {
        statusCode: 502,
        headers: HEADERS,
        body: JSON.stringify({ error: 'Email send failed: ' + (err.message || 'SMTP error') }),
      };
    }
  }

  if (action === 'verify') {
    const otp = String(body.otp || '').replace(/\D/g, '').slice(0, 6);
    const tokenRaw = String(body.token || '');
    if (otp.length !== 6 || !tokenRaw) {
      return { statusCode: 400, headers: HEADERS, body: JSON.stringify({ error: '6-digit code enter karein.' }) };
    }
    let parsed;
    try { parsed = JSON.parse(Buffer.from(tokenRaw, 'base64url').toString('utf8')); }
    catch { return { statusCode: 400, headers: HEADERS, body: JSON.stringify({ error: 'Invalid OTP token.' }) }; }
    if (!parsed || !parsed.exp || Date.now() > Number(parsed.exp)) {
      return { statusCode: 400, headers: HEADERS, body: JSON.stringify({ error: 'OTP expire ho gaya hai — naya code bhejein.' }) };
    }
    const expectedSig = signPayload(secret, email, otp, parsed.exp, parsed.purpose || purpose);
    if (!safeEqualHex(expectedSig, parsed.sig)) {
      return { statusCode: 401, headers: HEADERS, body: JSON.stringify({ error: 'Galat OTP code — dobara check karein.' }) };
    }
    return {
      statusCode: 200,
      headers: HEADERS,
      body: JSON.stringify({ ok: true, verified: true, email, purpose: parsed.purpose || purpose }),
    };
  }

  return { statusCode: 400, headers: HEADERS, body: JSON.stringify({ error: 'Unknown action' }) };
};
