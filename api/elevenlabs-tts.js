// Vercel serverless function: ElevenLabs streaming Text-to-Speech proxy
// for Albatross Resort Voice AI replies (one expressive female voice for Bangla + English).
// Keeps ELEVENLABS_API_KEY secret on the server.
//
// GET /api/elevenlabs-tts?health=1                    -> { ok, model, voiceId }
// GET /api/elevenlabs-tts?lang=bn&emo=warm&text=...   -> audio/mpeg

const ALLOWED_ORIGINS = [
  'https://asif-alam82.github.io',
  'https://www.albatrossresort.com',
  'https://albatrossresort.com',
  'https://albatross-resort.vercel.app'
];

// Default expressive female voice (override via ELEVENLABS_VOICE_ID env var on Vercel)
const DEFAULT_VOICE_ID = process.env.ELEVENLABS_VOICE_ID || 'EXAVITQu4vr4xnSDxMaL'; // Sarah (warm, expressive female)
// eleven_flash_v2_5 gives lowest latency (~75–300ms) while supporting Bengali + English
const DEFAULT_MODEL_ID = process.env.ELEVENLABS_MODEL_ID || 'eleven_flash_v2_5';
const ALLOWED_MODELS = ['eleven_flash_v2_5', 'eleven_v3', 'eleven_multilingual_v2'];
const MAX_CHARS = 800;

// Emotion-aware ElevenLabs voice settings
const EMO_SETTINGS = {
  excited: { stability: 0.32, similarity_boost: 0.78, style: 0.65, speed: 1.04 },
  happy:   { stability: 0.38, similarity_boost: 0.78, style: 0.50, speed: 1.03 },
  warm:    { stability: 0.48, similarity_boost: 0.80, style: 0.35, speed: 1.00 },
  caring:  { stability: 0.55, similarity_boost: 0.82, style: 0.30, speed: 0.96 },
  sorry:   { stability: 0.60, similarity_boost: 0.82, style: 0.25, speed: 0.94 }
};

function setCors(req, res) {
  const origin = req.headers.origin || '';
  const ok = ALLOWED_ORIGINS.includes(origin) || /^http:\/\/localhost(:\d+)?$/.test(origin);
  if (ok) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  return ok;
}

export default async function handler(req, res) {
  setCors(req, res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'GET') return res.status(405).json({ error: 'GET only' });

  const key = process.env.ELEVENLABS_API_KEY;
  const q = req.query || {};

  if (q.health) {
    return res.status(200).json({
      ok: !!key,
      model: DEFAULT_MODEL_ID,
      voiceId: DEFAULT_VOICE_ID,
      allowedModels: ALLOWED_MODELS
    });
  }
  if (!key) return res.status(500).json({ error: 'ELEVENLABS_API_KEY not configured' });

  const referer = req.headers.referer || '';
  const fromAllowedSite = ALLOWED_ORIGINS.some(o => referer.startsWith(o)) || /^http:\/\/localhost/.test(referer) || !referer;
  if (!fromAllowedSite) return res.status(403).json({ error: 'forbidden' });

  const text = String(q.text || '').trim().slice(0, MAX_CHARS);
  if (!text) return res.status(400).json({ error: 'text required' });

  const emo = String(q.emo || 'warm');
  const voiceSettings = EMO_SETTINGS[emo] || EMO_SETTINGS.warm;
  const reqModel = String(q.model || '');
  const modelId = ALLOWED_MODELS.includes(reqModel) ? reqModel : DEFAULT_MODEL_ID;
  const voiceId = /^[A-Za-z0-9]{10,40}$/.test(String(q.voiceId || '')) ? String(q.voiceId) : DEFAULT_VOICE_ID;

  try {
    const r = await fetch(
      `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}/stream?output_format=mp3_44100_128`,
      {
        method: 'POST',
        headers: {
          'xi-api-key': key,
          'Content-Type': 'application/json',
          Accept: 'audio/mpeg'
        },
        body: JSON.stringify({
          text,
          model_id: modelId,
          voice_settings: {
            stability: voiceSettings.stability,
            similarity_boost: voiceSettings.similarity_boost,
            style: voiceSettings.style,
            use_speaker_boost: true,
            speed: voiceSettings.speed
          }
        })
      }
    );
    if (!r.ok) {
      const detail = await r.text().catch(() => '');
      return res.status(502).json({ error: `elevenlabs ${r.status}`, detail: detail.slice(0, 300) });
    }
    const buf = Buffer.from(await r.arrayBuffer());
    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=86400');
    return res.status(200).send(buf);
  } catch (err) {
    return res.status(502).json({ error: 'elevenlabs tts failed', detail: String(err.message || err).slice(0, 200) });
  }
}
