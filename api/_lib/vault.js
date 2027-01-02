// Velvet V36 Final — Supabase Storage Cloud Vault with Owner/Admin Protection (zero dependencies)
// Required Netlify env vars: SUPABASE_URL, SUPABASE_SERVICE_KEY (Secret)
// Buckets: velvet-public (Public ON), velvet-private (Public OFF)

const HEADERS = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
};

const PUBLIC_BUCKET = 'velvet-public';
const PRIVATE_BUCKET = 'velvet-private';
const ADMIN_OWNER = 'sajidkhanyt77_gmail.com';

function sanitizeOwner(raw) {
  const s = String(raw || '').trim().toLowerCase().replace(/[^a-z0-9._-]/g, '_').replace(/_+/g, '_').slice(0, 48);
  return s || 'guest';
}

function sanitizeFileName(raw) {
  const s = String(raw || 'file').trim().replace(/[^a-zA-Z0-9._-]/g, '_').replace(/_+/g, '_').replace(/__/g, '_').slice(0, 72);
  return s || 'file';
}

function parsePublicMeta(name) {
  // Format: <ts>_<owner>__<cleanFileName>  (legacy: <ts>_<cleanFileName>)
  const m = String(name || '').match(/^\d{10,14}_([a-z0-9._-]+)__(.+)$/);
  if (m) return { owner: m[1], displayName: m[2] };
  return { owner: '', displayName: String(name || '').replace(/^\d{10,14}_/, '') };
}

function getCfg() {
  const url = (process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const key = (process.env.SUPABASE_SERVICE_KEY || '').trim();
  return { url, key };
}

function authHeaders(key, json = true) {
  const h = { apikey: key, Authorization: `Bearer ${key}` };
  if (json) h['Content-Type'] = 'application/json';
  return h;
}

exports.handler = async function (event) {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: HEADERS, body: '' };

  const { url, key } = getCfg();
  if (!url || !key) {
    return { statusCode: 500, headers: HEADERS, body: JSON.stringify({ error: 'Server missing SUPABASE_URL or SUPABASE_SERVICE_KEY in Netlify.' }) };
  }

  try {
    if (event.httpMethod === 'GET') {
      const qs = event.queryStringParameters || {};
      if (qs.health === '1') {
        return { statusCode: 200, headers: HEADERS, body: JSON.stringify({ ok: true, configured: true, service: 'Supabase Cloud Vault V36' }) };
      }
      const mode = qs.mode === 'private' ? 'private' : 'public';
      const owner = sanitizeOwner(qs.owner);
      const bucket = mode === 'private' ? PRIVATE_BUCKET : PUBLIC_BUCKET;
      const prefix = mode === 'private' ? owner : '';

      const listResp = await fetch(`${url}/storage/v1/object/list/${bucket}`, {
        method: 'POST',
        headers: authHeaders(key),
        body: JSON.stringify({ prefix, limit: 80, offset: 0, sortBy: { column: 'created_at', order: 'desc' } }),
      });

      const listData = await listResp.json().catch(() => []);
      if (!listResp.ok) {
        return { statusCode: 502, headers: HEADERS, body: JSON.stringify({ error: (listData && listData.message) || `Storage HTTP ${listResp.status}` }) };
      }

      const files = (Array.isArray(listData) ? listData : []).filter((f) => f && f.name && f.id !== null && !String(f.name).startsWith('.empty'));
      const items = [];
      for (const f of files) {
        const fullPath = prefix ? `${prefix}/${f.name}` : f.name;
        const meta = mode === 'public' ? parsePublicMeta(f.name) : { owner, displayName: String(f.name).replace(/^\d{10,14}_/, '') };
        let fileUrl = '';
        if (mode === 'public') {
          fileUrl = `${url}/storage/v1/object/public/${bucket}/${fullPath.split('/').map(encodeURIComponent).join('/')}`;
        } else {
          const signResp = await fetch(`${url}/storage/v1/object/sign/${bucket}/${fullPath.split('/').map(encodeURIComponent).join('/')}`, {
            method: 'POST',
            headers: authHeaders(key),
            body: JSON.stringify({ expiresIn: 3600 }),
          });
          const signData = await signResp.json().catch(() => ({}));
          if (signResp.ok && signData.signedURL) {
            fileUrl = signData.signedURL.startsWith('http') ? signData.signedURL : `${url}/storage/v1${signData.signedURL}`;
          }
        }
        items.push({
          name: f.name,
          displayName: meta.displayName,
          owner: meta.owner,
          path: fullPath,
          size: (f.metadata && f.metadata.size) || 0,
          mime: (f.metadata && f.metadata.mimetype) || 'application/octet-stream',
          createdAt: f.created_at || f.updated_at || new Date().toISOString(),
          url: fileUrl,
        });
      }
      return { statusCode: 200, headers: HEADERS, body: JSON.stringify({ ok: true, mode, items }) };
    }

    if (event.httpMethod === 'POST') {
      const body = JSON.parse(event.body || '{}');
      const action = String(body.action || '').trim();
      const mode = body.mode === 'private' ? 'private' : 'public';
      const owner = sanitizeOwner(body.owner);
      const bucket = mode === 'private' ? PRIVATE_BUCKET : PUBLIC_BUCKET;

      if (action === 'sign-upload') {
        const cleanName = sanitizeFileName(body.fileName);
        const stamped = mode === 'public' ? `${Date.now()}_${owner}__${cleanName}` : `${Date.now()}_${cleanName}`;
        const fullPath = mode === 'private' ? `${owner}/${stamped}` : stamped;

        const signResp = await fetch(`${url}/storage/v1/object/upload/sign/${bucket}/${fullPath.split('/').map(encodeURIComponent).join('/')}`, {
          method: 'POST',
          headers: authHeaders(key),
          body: JSON.stringify({ upsert: false }),
        });
        const data = await signResp.json().catch(() => ({}));
        if (!signResp.ok || !data.url) {
          return { statusCode: 502, headers: HEADERS, body: JSON.stringify({ error: data.message || `Sign upload failed (${signResp.status})` }) };
        }
        const uploadUrl = data.url.startsWith('http') ? data.url : `${url}/storage/v1${data.url}`;
        return { statusCode: 200, headers: HEADERS, body: JSON.stringify({ ok: true, bucket, path: fullPath, uploadUrl }) };
      }

      if (action === 'delete') {
        const targetPath = String(body.path || '').replace(/^\/+/, '');
        if (!targetPath || targetPath.includes('..')) {
          return { statusCode: 400, headers: HEADERS, body: JSON.stringify({ error: 'Invalid path' }) };
        }
        const isAdmin = owner === ADMIN_OWNER;
        if (mode === 'private' && !targetPath.startsWith(`${owner}/`) && !isAdmin) {
          return { statusCode: 403, headers: HEADERS, body: JSON.stringify({ error: 'Sirf owner is private file ko delete kar sakta hai.' }) };
        }
        if (mode === 'public' && !isAdmin) {
          const meta = parsePublicMeta(targetPath.split('/').pop());
          if (meta.owner && meta.owner !== owner) {
            return { statusCode: 403, headers: HEADERS, body: JSON.stringify({ error: 'Sirf uploader ya Admin is file ko delete kar sakta hai.' }) };
          }
        }

        const delResp = await fetch(`${url}/storage/v1/object/${bucket}`, {
          method: 'DELETE',
          headers: authHeaders(key),
          body: JSON.stringify({ prefixes: [targetPath] }),
        });
        if (!delResp.ok) {
          const dd = await delResp.json().catch(() => ({}));
          return { statusCode: 502, headers: HEADERS, body: JSON.stringify({ error: dd.message || `Delete HTTP ${delResp.status}` }) };
        }
        return { statusCode: 200, headers: HEADERS, body: JSON.stringify({ ok: true, deleted: targetPath }) };
      }

      return { statusCode: 400, headers: HEADERS, body: JSON.stringify({ error: 'Unknown action' }) };
    }

    return { statusCode: 405, headers: HEADERS, body: JSON.stringify({ error: 'Method not allowed' }) };
  } catch (err) {
    return { statusCode: 500, headers: HEADERS, body: JSON.stringify({ error: err.message || 'Vault server error' }) };
  }
};
