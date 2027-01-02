// Lightweight adapter wrapping Netlify-style handlers for Vercel Serverless Functions (req, res)
module.exports = function wrapNetlify(handler) {
  return async function vercelHandler(req, res) {
    try {
      const protocol = req.headers['x-forwarded-proto'] || 'https';
      const host = req.headers['x-forwarded-host'] || req.headers.host || 'localhost';
      const parsedUrl = new URL(req.url || '/', `${protocol}://${host}`);
      const queryStringParameters = {};
      for (const [k, v] of parsedUrl.searchParams.entries()) {
        queryStringParameters[k] = v;
      }

      let rawBody = '';
      if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS') {
        if (typeof req.body === 'string') {
          rawBody = req.body;
        } else if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
          rawBody = JSON.stringify(req.body);
        } else if (Buffer.isBuffer(req.body)) {
          rawBody = req.body.toString('utf8');
        } else {
          const chunks = [];
          for await (const chunk of req) chunks.push(chunk);
          rawBody = Buffer.concat(chunks).toString('utf8');
        }
      }

      const event = {
        httpMethod: req.method || 'GET',
        headers: req.headers || {},
        queryStringParameters,
        body: rawBody,
        path: parsedUrl.pathname,
      };

      const result = await handler(event, {});
      const status = (result && result.statusCode) || 200;
      const headers = (result && result.headers) || { 'Content-Type': 'application/json' };
      for (const [hk, hv] of Object.entries(headers)) {
        if (hv !== undefined) res.setHeader(hk, hv);
      }
      res.statusCode = status;
      res.end(result && result.body !== undefined ? result.body : '');
    } catch (err) {
      res.statusCode = 500;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ ok: false, error: err && err.message ? err.message : 'Server error' }));
    }
  };
};
