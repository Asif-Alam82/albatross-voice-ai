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

// Default female voices (override via Vercel env vars)
const DEFAULT_VOICE_ID = process.env.ELEVENLABS_VOICE_ID || 'EXAVITQu4vr4xnSDxMaL'; // Sarah (fallback English/multilingual)
// Native warm Bengali female voice ("Israt") for authentic Bangladeshi/Bengali pronunciation
const DEFAULT_BN_VOICE_ID = process.env.ELEVENLABS_BN_VOICE_ID || process.env.ELEVENLABS_VOICE_ID || 'bAflOx3qWJ0dSskWpOUH';
// eleven_v3 natively supports Bengali (70+ languages) with rich emotion tags; flash_v2_5 sounded Banglish
const DEFAULT_MODEL_ID = process.env.ELEVENLABS_MODEL_ID || 'eleven_v3';
const ALLOWED_MODELS = ['eleven_v3', 'eleven_v3_conversational', 'eleven_multilingual_v2', 'eleven_flash_v2_5'];
const MAX_CHARS = 800;

// Emotion-aware ElevenLabs voice settings + v3 audio emotion tags
const EMO_SETTINGS = {
  excited: { stability: 0.30, similarity_boost: 0.78, style: 0.70, speed: 1.04, tag: '[excited] ' },
  happy:   { stability: 0.35, similarity_boost: 0.80, style: 0.55, speed: 1.02, tag: '[happily] ' },
  warm:    { stability: 0.45, similarity_boost: 0.82, style: 0.40, speed: 0.99, tag: '[warmly] ' },
  caring:  { stability: 0.50, similarity_boost: 0.82, style: 0.35, speed: 0.96, tag: '[gently] ' },
  sorry:   { stability: 0.50, similarity_boost: 0.82, style: 0.35, speed: 0.94, tag: '[apologetically] ' }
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

async function synthesize({ key, voiceId, modelId, text, langCode, voiceSettings }) {
  const body = {
    text,
    model_id: modelId,
    voice_settings: {
      stability: voiceSettings.stability,
      similarity_boost: voiceSettings.similarity_boost,
      style: voiceSettings.style,
      use_speaker_boost: true,
      speed: voiceSettings.speed
    }
  };
  // Explicitly lock language so Bengali is NEVER read with an English/Banglish accent
  if (langCode && modelId !== 'eleven_multilingual_v2') {
    body.language_code = langCode;
  }
  return fetch(
    `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}/stream?output_format=mp3_44100_128`,
    {
      method: 'POST',
      headers: {
        'xi-api-key': key,
        'Content-Type': 'application/json',
        Accept: 'audio/mpeg'
      },
      body: JSON.stringify(body)
    }
  );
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
      bnVoiceId: DEFAULT_BN_VOICE_ID,
      allowedModels: ALLOWED_MODELS
    });
  }
  if (!key) return res.status(500).json({ error: 'ELEVENLABS_API_KEY not configured' });

  const referer = req.headers.referer || '';
  const fromAllowedSite = ALLOWED_ORIGINS.some(o => referer.startsWith(o)) || /^http:\/\/localhost/.test(referer) || !referer;
  if (!fromAllowedSite) return res.status(403).json({ error: 'forbidden' });

  const rawInputText = String(q.text || '').trim().slice(0, MAX_CHARS);
  if (!rawInputText) return res.status(400).json({ error: 'text required' });
  const EN_DIGITS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
  const toAsciiDigits = (s) => String(s).replace(/[\u09E6-\u09EF]/g, (d) => String(d.charCodeAt(0) - 0x09E6));
  const rawText = toAsciiDigits(rawInputText).replace(/\+?[\d][\d\s\-()]{8,16}\d/g, (match) => {
    const clean = match.replace(/[^\d+]/g, '');
    const digitCount = clean.replace(/\+/g, '').length;
    if (digitCount < 8 || digitCount > 15) return match;
    const words = [];
    for (const ch of clean) {
      if (ch === '+') words.push('plus');
      else if (ch >= '0' && ch <= '9') words.push(EN_DIGITS[ch.charCodeAt(0) - 48]);
    }
    return words.join(' ');
  });

  const hasBengali = /[\u0980-\u09FF]/.test(rawText);
  const langCode = q.lang === 'bn' || hasBengali ? 'bn' : 'en';
  const emo = String(q.emo || 'warm');
  const voiceSettings = EMO_SETTINGS[emo] || EMO_SETTINGS.warm;
  const reqModel = String(q.model || '');
  // Always use eleven_v3 for Bengali so it speaks real expressive Bangla (not Banglish)
  const modelId = ALLOWED_MODELS.includes(reqModel)
    ? (langCode === 'bn' && reqModel === 'eleven_flash_v2_5' ? 'eleven_v3' : reqModel)
    : DEFAULT_MODEL_ID;
  const primaryVoiceId = /^[A-Za-z0-9]{10,40}$/.test(String(q.voiceId || ''))
    ? String(q.voiceId)
    : (langCode === 'bn' ? DEFAULT_BN_VOICE_ID : DEFAULT_VOICE_ID);
  // Prepend emotion audio tag for v3 expressive models
  const text = (modelId === 'eleven_v3' || modelId === 'eleven_v3_conversational') && !rawText.startsWith('[')
    ? `${voiceSettings.tag || ''}${rawText}`
    : rawText;

  try {
    let r = await synthesize({ key, voiceId: primaryVoiceId, modelId, text, langCode, voiceSettings });
    let usedVoice = primaryVoiceId;
    // If Bengali library voice isn't added to the user's ElevenLabs account yet, fall back cleanly to DEFAULT_VOICE_ID (still with eleven_v3 + language_code:'bn'!)
    if (!r.ok && primaryVoiceId !== DEFAULT_VOICE_ID) {
      r = await synthesize({ key, voiceId: DEFAULT_VOICE_ID, modelId, text, langCode, voiceSettings });
      usedVoice = DEFAULT_VOICE_ID;
    }
    if (!r.ok) {
      const detail = await r.text().catch(() => '');
      return res.status(502).json({ error: `elevenlabs ${r.status}`, detail: detail.slice(0, 300) });
    }
    const buf = Buffer.from(await r.arrayBuffer());
    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('X-ElevenLabs-Voice', usedVoice);
    res.setHeader('X-ElevenLabs-Model', modelId);
    res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=86400');
    return res.status(200).send(buf);
  } catch (err) {
    return res.status(502).json({ error: 'elevenlabs tts failed', detail: String(err.message || err).slice(0, 200) });
  }
}
