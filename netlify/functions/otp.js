// Velvet V31 — Real 6-Digit Email OTP via Brevo API (zero dependencies)
// Required Netlify env var: BREVO_API_KEY (Secret)
// Optional Netlify env var: BREVO_SENDER_EMAIL (defaults to sajidkhanyt77@gmail.com)

const crypto = require('crypto');

const HEADERS = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const OTP_TTL_MS = 10 * 60 * 1000; // 10 minutes

function getSecret() {
  const base = (process.env.BREVO_API_KEY || '').trim();
  return base ? crypto.createHash('sha256').update('velvet-otp-v31:' + base).digest() : null;
}

function signPayload(secret, email, otp, exp, purpose) {
  const msg = `${email.toLowerCase()}|${otp}|${exp}|${purpose}`;
  return crypto.createHmac('sha256', secret).update(msg).digest('hex');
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

exports.handler = async function (event) {
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 204, headers: HEADERS, body: '' };
  }

  const apiKey = (process.env.BREVO_API_KEY || '').trim();
  const senderEmail = (process.env.BREVO_SENDER_EMAIL || 'sajidkhanyt77@gmail.com').trim();
  const senderName = (process.env.BREVO_SENDER_NAME || 'Velvet App').trim();

  if (event.httpMethod === 'GET') {
    return {
      statusCode: 200,
      headers: HEADERS,
      body: JSON.stringify({
        ok: true,
        configured: Boolean(apiKey),
        service: 'Velvet Email OTP (Brevo)',
      }),
    };
  }

  if (event.httpMethod !== 'POST') {
    return { statusCode: 405, headers: HEADERS, body: JSON.stringify({ error: 'Method not allowed' }) };
  }

  if (!apiKey) {
    return {
      statusCode: 500,
      headers: HEADERS,
      body: JSON.stringify({ error: 'Server is missing BREVO_API_KEY secret in Netlify.' }),
    };
  }

  let body = {};
  try {
    body = JSON.parse(event.body || '{}');
  } catch {
    return { statusCode: 400, headers: HEADERS, body: JSON.stringify({ error: 'Invalid JSON body' }) };
  }

  const action = String(body.action || '').trim().toLowerCase();
  const email = String(body.email || '').trim().toLowerCase();
  const purpose = body.purpose === 'reset' ? 'reset' : 'login';

  if (!EMAIL_RE.test(email)) {
    return { statusCode: 400, headers: HEADERS, body: JSON.stringify({ error: 'Valid email address enter karein.' }) };
  }

  const secret = getSecret();

  if (action === 'send') {
    const otp = String(crypto.randomInt(100000, 999999));
    const exp = Date.now() + OTP_TTL_MS;
    const sig = signPayload(secret, email, otp, exp, purpose);
    const token = Buffer.from(JSON.stringify({ exp, sig, purpose })).toString('base64url');

    const title = purpose === 'reset' ? 'Velvet Password Reset Code' : 'Velvet Login Verification Code';
    const htmlContent = `
      <div style="font-family:system-ui,-apple-system,sans-serif;background:#0b1014;color:#e9edef;padding:24px;border-radius:14px;max-width:460px;margin:0 auto;">
        <h2 style="margin:0 0 8px;color:#34d399;">${title}</h2>
        <p style="font-size:14px;color:#cbd5e1;margin:0 0 18px;">Aapka 6-digit verification code yeh hai (10 minutes mein expire hoga):</p>
        <div style="font-size:32px;font-weight:800;letter-spacing:8px;text-align:center;background:#111b21;color:#6ee7b7;padding:16px;border-radius:12px;border:1px solid rgba(52,211,153,0.35);">${otp}</div>
        <p style="font-size:12px;color:#8696a0;margin:16px 0 0;">Agar aapne yeh code request nahi kiya, toh is email ko ignore kar dein.</p>
      </div>
    `;

    try {
      const resp = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
          'api-key': apiKey,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          sender: { name: senderName, email: senderEmail },
          to: [{ email }],
          subject: `${otp} — ${title}`,
          htmlContent,
          textContent: `${title}: ${otp} (Valid for 10 minutes)`,
        }),
      });

      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        return {
          statusCode: 502,
          headers: HEADERS,
          body: JSON.stringify({ error: data.message || `Brevo HTTP ${resp.status}` }),
        };
      }

      return {
        statusCode: 200,
        headers: HEADERS,
        body: JSON.stringify({ ok: true, token, expiresIn: 600 }),
      };
    } catch (err) {
      return {
        statusCode: 502,
        headers: HEADERS,
        body: JSON.stringify({ error: 'Email send failed: ' + (err.message || 'network error') }),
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
    try {
      parsed = JSON.parse(Buffer.from(tokenRaw, 'base64url').toString('utf8'));
    } catch {
      return { statusCode: 400, headers: HEADERS, body: JSON.stringify({ error: 'Invalid or expired OTP token.' }) };
    }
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
