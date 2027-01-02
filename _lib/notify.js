// Zero-dependency FCM HTTP v1 Push Function for Netlify
// Set FIREBASE_SERVICE_ACCOUNT in Netlify -> Site configuration -> Environment variables
const crypto = require('crypto');

function b64u(input) {
  return Buffer.from(input).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

async function getAccessToken(sa) {
  const now = Math.floor(Date.now() / 1000);
  const header = b64u(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = b64u(JSON.stringify({
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: sa.token_uri || 'https://oauth2.googleapis.com/token',
    exp: now + 3600,
    iat: now
  }));
  const unsigned = header + '.' + claim;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(unsigned);
  const sig = signer.sign(sa.private_key).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
  const jwt = unsigned + '.' + sig;

  const res = await fetch(sa.token_uri || 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: jwt
    })
  });
  const data = await res.json();
  if (!res.ok || !data.access_token) throw new Error(data.error_description || 'OAuth token failed');
  return data.access_token;
}

exports.handler = async function (event) {
  const headers = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS'
  };
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers, body: '' };
  const rawSa = process.env.FIREBASE_SERVICE_ACCOUNT || '';
  if (event.httpMethod === 'GET') {
    return { statusCode: 200, headers, body: JSON.stringify({ ok: true, configured: Boolean(rawSa), service: 'Velvet FCM Push' }) };
  }
  if (event.httpMethod !== 'POST') return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method not allowed' }) };
  if (!rawSa) return { statusCode: 500, headers, body: JSON.stringify({ error: 'Missing FIREBASE_SERVICE_ACCOUNT env var' }) };

  let sa, body;
  try { sa = JSON.parse(rawSa); } catch { return { statusCode: 500, headers, body: JSON.stringify({ error: 'Invalid FIREBASE_SERVICE_ACCOUNT JSON' }) }; }
  try { body = JSON.parse(event.body || '{}'); } catch { return { statusCode: 400, headers, body: JSON.stringify({ error: 'Invalid JSON body' }) }; }

  const token = String(body.token || '').trim();
  const title = String(body.title || 'Velvet').slice(0, 80);
  const text = String(body.body || 'New message').slice(0, 180);
  if (!token) return { statusCode: 400, headers, body: JSON.stringify({ error: 'Missing FCM token' }) };

  try {
    const accessToken = await getAccessToken(sa);
    const fcmUrl = `https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`;
    const r = await fetch(fcmUrl, {
      method: 'POST',
      headers: {
        'Authorization': 'Bearer ' + accessToken,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        message: {
          token,
          notification: { title, body: text },
          webpush: {
            headers: { Urgency: 'high' },
            notification: { title, body: text, tag: body.tag || 'velvet-push', renotify: true }
          }
        }
      })
    });
    const out = await r.json();
    if (!r.ok) return { statusCode: r.status, headers, body: JSON.stringify({ error: out?.error?.message || 'FCM send failed' }) };
    return { statusCode: 200, headers, body: JSON.stringify({ ok: true, id: out.name || '' }) };
  } catch (e) {
    return { statusCode: 500, headers, body: JSON.stringify({ error: e.message || 'Push error' }) };
  }
};
