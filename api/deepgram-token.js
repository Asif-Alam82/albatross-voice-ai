// Vercel serverless function: mints a short-lived (30s TTL) Deepgram JWT token
// for browser WebSocket streaming Speech-to-Text (incoming caller audio).
// Keeps DEEPGRAM_API_KEY secret on the server.
//
// GET  /api/deepgram-token?health=1  -> { ok, model, language }
// POST /api/deepgram-token           -> { token, model, language, expires_in }

const ALLOWED_ORIGINS = [
  'https://asif-alam82.github.io',
  'https://www.albatrossresort.com',
  'https://albatrossresort.com',
  'https://albatross-resort.vercel.app'
];

const DEFAULT_MODEL = process.env.DEEPGRAM_MODEL || 'nova-3';
const DEFAULT_LANGUAGE = process.env.DEEPGRAM_LANGUAGE || 'multi';
const ALLOWED_MODELS = ['nova-3', 'nova-2'];

function setCors(req, res) {
  const origin = req.headers.origin || '';
  const ok = ALLOWED_ORIGINS.includes(origin) || /^http:\/\/localhost(:\d+)?$/.test(origin);
  if (ok) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  return ok;
}

export default async function handler(req, res) {
  setCors(req, res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'GET' && req.method !== 'POST') {
    return res.status(405).json({ error: 'GET or POST only' });
  }

  const key = process.env.DEEPGRAM_API_KEY;
  const q = req.query || {};

  if (q.health) {
    return res.status(200).json({
      ok: !!key,
      model: DEFAULT_MODEL,
      language: DEFAULT_LANGUAGE,
      allowedModels: ALLOWED_MODELS
    });
  }
  if (!key) {
    return res.status(500).json({ error: 'DEEPGRAM_API_KEY not configured' });
  }

  const referer = req.headers.referer || '';
  const origin = req.headers.origin || '';
  const allowed = (val) => ALLOWED_ORIGINS.some(o => val.startsWith(o)) || /^http:\/\/localhost/.test(val);
  if ((origin && !allowed(origin)) || (referer && !allowed(referer))) {
    return res.status(403).json({ error: 'forbidden' });
  }

  const reqBody = typeof req.body === 'object' && req.body ? req.body : {};
  const reqModel = String(q.model || reqBody.model || '');
  const model = ALLOWED_MODELS.includes(reqModel) ? reqModel : DEFAULT_MODEL;
  const reqLang = String(q.language || reqBody.language || '').trim();
  const language = /^[a-z]{2}(-[A-Z]{2})?$/.test(reqLang) || reqLang === 'multi' ? reqLang : DEFAULT_LANGUAGE;

  try {
    // Deepgram temporary JWT grant (30s TTL — plenty to open the WebSocket securely)
    const r = await fetch('https://api.deepgram.com/v1/auth/grant', {
      method: 'POST',
      headers: {
        Authorization: `Token ${key}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ ttl_seconds: 30 })
    });
    if (!r.ok) {
      const detail = await r.text().catch(() => '');
      return res.status(502).json({ error: `deepgram ${r.status}`, detail: detail.slice(0, 300) });
    }
    const data = await r.json();
    const token = data.access_token || data.token || '';
    if (!token) {
      return res.status(502).json({ error: 'no token returned' });
    }
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json({
      token,
      model,
      language,
      expires_in: data.expires_in || 30
    });
  } catch (err) {
    return res.status(502).json({ error: 'deepgram token failed', detail: String(err.message || err).slice(0, 200) });
  }
}
