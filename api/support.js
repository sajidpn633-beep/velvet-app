// Velvet V36 Vercel — Private Server-Side Support & Reviews Endpoint
// Sends user feedback, bug reports & file reports straight to the owner's Gmail via SMTPS
// WITHOUT ever exposing the owner's email address in the frontend!
const tls = require('tls');

function sanitizeHeader(s) {
  return String(s || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 140);
}

function sendViaGmailSMTP({ user, appPassword, to, replyTo, subject, html, text }) {
  return new Promise((resolve, reject) => {
    const socket = tls.connect(465, 'smtp.gmail.com', { servername: 'smtp.gmail.com' });
    let buffer = '';
    let step = 0;
    let finished = false;
    const done = (err, val) => {
      if (finished) return;
      finished = true;
      try { socket.end(); socket.destroy(); } catch {}
      if (err) reject(err); else resolve(val);
    };
    socket.setTimeout(15000, () => done(new Error('SMTP timeout')));
    socket.on('error', (err) => done(err));
    const send = (cmd) => socket.write(cmd + '\r\n');
    const boundary = 'vlt_sup_' + Date.now().toString(36);
    const encodedSubject = '=?UTF-8?B?' + Buffer.from(subject, 'utf8').toString('base64') + '?=';
    const headers = [
      `From: "Velvet Support Desk" <${user}>`,
      `To: <${to}>`,
      ...(replyTo ? [`Reply-To: <${replyTo}>`] : []),
      `Subject: ${encodedSubject}`,
      'MIME-Version: 1.0',
      `Content-Type: multipart/alternative; boundary="${boundary}"`,
    ];
    const message = [
      ...headers,
      '',
      `--${boundary}`,
      'Content-Type: text/plain; charset=UTF-8',
      'Content-Transfer-Encoding: base64',
      '',
      Buffer.from(text, 'utf8').toString('base64'),
      `--${boundary}`,
      'Content-Type: text/html; charset=UTF-8',
      'Content-Transfer-Encoding: base64',
      '',
      Buffer.from(html, 'utf8').toString('base64'),
      `--${boundary}--`,
      '.',
    ].join('\r\n');

    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || '';
      for (const line of lines) {
        if (!line) continue;
        if (line.length >= 4 && line[3] === '-') continue;
        const code = parseInt(line.slice(0, 3), 10);
        if (code >= 400) return done(new Error(`SMTP ${code}: ${line.slice(0, 120)}`));
        if (step === 0 && code === 220) { step = 1; send('EHLO velvet-app.vercel.app'); }
        else if (step === 1 && code === 250) { step = 2; send('AUTH LOGIN'); }
        else if (step === 2 && code === 334) { step = 3; send(Buffer.from(user, 'utf8').toString('base64')); }
        else if (step === 3 && code === 334) { step = 4; send(Buffer.from(appPassword, 'utf8').toString('base64')); }
        else if (step === 4 && code === 235) { step = 5; send(`MAIL FROM:<${user}>`); }
        else if (step === 5 && code === 250) { step = 6; send(`RCPT TO:<${to}>`); }
        else if (step === 6 && (code === 250 || code === 251)) { step = 7; send('DATA'); }
        else if (step === 7 && code === 354) { step = 8; send(message); }
        else if (step === 8 && code === 250) { step = 9; send('QUIT'); done(null, { ok: true }); }
      }
    });
  });
}

module.exports = async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    return res.end('');
  }

  const gmailUser = (process.env.GMAIL_USER || '').trim();
  const gmailPass = (process.env.GMAIL_APP_PASSWORD || '').replace(/\s+/g, '');
  const targetEmail = (process.env.SUPPORT_EMAIL || gmailUser).trim();

  if (req.method === 'GET') {
    res.statusCode = 200;
    return res.end(JSON.stringify({
      ok: true,
      configured: Boolean(gmailUser && gmailPass && targetEmail),
      service: 'Velvet Private Support Desk',
    }));
  }

  if (req.method !== 'POST') {
    res.statusCode = 405;
    return res.end(JSON.stringify({ ok: false, error: 'Method not allowed' }));
  }

  let body = {};
  try {
    if (typeof req.body === 'string') body = JSON.parse(req.body || '{}');
    else if (req.body && typeof req.body === 'object') body = req.body;
    else {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    }
  } catch {
    res.statusCode = 400;
    return res.end(JSON.stringify({ ok: false, error: 'Invalid JSON request.' }));
  }

  const type = sanitizeHeader(body.type || 'General Help');
  const name = sanitizeHeader(body.name || 'Velvet User');
  const userEmail = String(body.email || '').trim().toLowerCase();
  const safeReplyTo = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(userEmail) ? userEmail : '';
  const rating = Math.max(0, Math.min(5, parseInt(body.rating, 10) || 0));
  const message = String(body.message || '').trim().slice(0, 2000);

  if (!message || message.length < 4) {
    res.statusCode = 400;
    return res.end(JSON.stringify({ ok: false, error: 'Please enter a message (at least 4 characters).' }));
  }

  if (!gmailUser || !gmailPass || !targetEmail) {
    res.statusCode = 500;
    return res.end(JSON.stringify({ ok: false, error: 'Support desk is not configured on the server yet.' }));
  }

  const stars = rating > 0 ? '★'.repeat(rating) + '☆'.repeat(5 - rating) + ` (${rating}/5)` : 'Not rated';
  const subject = `[Velvet ${type}] from ${name}`;
  const esc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const text = `New Velvet Support Submission\n\nCategory: ${type}\nFrom: ${name}\nUser Email: ${safeReplyTo || 'Not provided'}\nRating: ${stars}\n\nMessage:\n${message}`;
  const html = `
    <div style="font-family:Inter,Arial,sans-serif;background:#0b141a;color:#e9edef;padding:24px;border-radius:14px;max-width:560px;">
      <h2 style="margin:0 0 12px;color:#6ee7b7;">Velvet Support &amp; Feedback</h2>
      <p style="margin:4px 0;font-size:14px;"><strong>Category:</strong> ${esc(type)}</p>
      <p style="margin:4px 0;font-size:14px;"><strong>From:</strong> ${esc(name)}</p>
      <p style="margin:4px 0;font-size:14px;"><strong>Reply-To:</strong> ${esc(safeReplyTo || 'Not provided')}</p>
      <p style="margin:4px 0;font-size:14px;"><strong>Rating:</strong> <span style="color:#fde68a;">${esc(stars)}</span></p>
      <div style="margin-top:16px;padding:14px;background:#111b21;border:1px solid rgba(52,211,153,0.28);border-radius:10px;white-space:pre-wrap;font-size:14px;line-height:1.5;">${esc(message)}</div>
    </div>
  `;

  try {
    await sendViaGmailSMTP({
      user: gmailUser,
      appPassword: gmailPass,
      to: targetEmail,
      replyTo: safeReplyTo,
      subject,
      text,
      html,
    });
    res.statusCode = 200;
    return res.end(JSON.stringify({ ok: true, message: 'Message delivered privately to the Velvet team!' }));
  } catch (err) {
    res.statusCode = 502;
    return res.end(JSON.stringify({ ok: false, error: 'Could not send message right now. Please try again.' }));
  }
};
