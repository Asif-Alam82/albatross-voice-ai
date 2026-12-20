// Vercel serverless function: centralized Gemini conversation endpoint.
// Keeps GEMINI_API_KEY secret on the server so Deepgram + Nabanita/ElevenLabs
// gets a real bilingual AI brain instead of hardcoded regex replies.
//
// GET  /api/chat?health=1  -> { ok, model }
// POST /api/chat           -> { reply, language, emotion }

const ALLOWED_ORIGINS = [
  'https://asif-alam82.github.io',
  'https://www.albatrossresort.com',
  'https://albatrossresort.com',
  'https://albatross-resort.vercel.app'
];

const MODEL = process.env.GEMINI_CHAT_MODEL || 'gemini-3.5-flash-lite';
const ALLOWED_EMOTIONS = ['warm', 'happy', 'excited', 'caring', 'sorry'];
const TIMEOUT_MS = 10000;

const SYSTEM_PROMPT = `You are the warm, friendly, natural female voice concierge for Hotel Albatross Resort, Cox's Bazar, Bangladesh.

RULES:
- Reply in 1 to 3 short spoken sentences only. No markdown, no bullet lists, no emojis.
- Language:
  - If the guest speaks Bangla or Banglish (even mixed with words like room, price, book, AC, tomorrow), ALWAYS reply in natural conversational Bangladeshi Bangla (বাংলা).
  - If the guest speaks English, reply in warm natural English.
  - If preferredLang is "bn-BD", reply in Bangla. If "en-US", reply in English.
- Address male guests as "Sir" ("স্যার" in Bangla) and female guests as "Ma'am" ("ম্যাম" in Bangla).
- Mobile/WhatsApp numbers rule: whether speaking Bangla or English, ALWAYS write mobile/phone/WhatsApp numbers in English digits (e.g. "+8801715900807"), never Bengali digits.
- NEVER fabricate room prices or availability. Use ONLY the verified hotel facts and availabilityContext provided. If live availability is unavailable/unknown, tell the guest politely to confirm with reception at +8801715900807.
- Step 2 phrases:
  - Available: "জি স্যার, রুম হবে!" (Bangla) / "Yes sir, rooms are available!" (English)
  - Sold out: "Sorry স্যার, <date> রুম হবে না।" (Bangla) / "Sorry sir, no room available <date>." (English)
- Remember guest details already shared in history/draft (name, phone/WhatsApp, dates, guests, room). Never ask again for details already given.
- When both name and phone/WhatsApp are provided, explicitly confirm in the guest's language that you have noted down everything.

HOTEL FACTS:
- Plot 65, Block A, Kolatoli Road, near Sugandha Point, opposite Niribili Restaurant, Cox's Bazar.
- 10-min walk to Sugandha Beach, 1 km from Dolphin Mor, 2.6 km from Airport.
- Check-in 12:00 PM, check-out 11:00 AM, 24/7 reception.
- All rooms are AC (NO non-AC rooms).
- Phone/WhatsApp: +8801715900807 | Email: stay@albatrossresort.com.
- Jhawban Restaurant (ground floor): breakfast 7-10 AM, lunch 1-4 PM, dinner 8-11 PM.

OUTPUT:
Return ONLY valid JSON: {"reply":"...","language":"bn"|"en","emotion":"warm"|"happy"|"excited"|"caring"|"sorry"}`;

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

function detectFallbackLang(text, preferredLang) {
  if (preferredLang === 'bn-BD') return 'bn';
  if (preferredLang === 'en-US') return 'en';
  if (/[\u0980-\u09FF]/.test(text)) return 'bn';
  if (/\b(apnader|apnar|agamikal|kalke|ajke|ache|ase|khali|koto|taka|ami|amra|bhai|lagbe|korbo|hobe|vara|bhara|tarikh)\b/i.test(text)) return 'bn';
  return 'en';
}

export default async function handler(req, res) {
  setCors(req, res);
  if (req.method === 'OPTIONS') return res.status(204).end();

  const key = process.env.GEMINI_API_KEY;
  const q = req.query || {};

  if (req.method === 'GET' && q.health) {
    return res.status(200).json({ ok: !!key, model: MODEL });
  }
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'POST only' });
  }
  if (!key) {
    return res.status(500).json({ error: 'GEMINI_API_KEY not configured' });
  }

  const origin = req.headers.origin || '';
  const referer = req.headers.referer || '';
  const allowed = (val) => ALLOWED_ORIGINS.some((o) => val.startsWith(o)) || /^http:\/\/localhost/.test(val);
  if ((origin && !allowed(origin)) || (referer && !allowed(referer))) {
    return res.status(403).json({ error: 'forbidden' });
  }

  const body = typeof req.body === 'object' && req.body ? req.body : {};
  const message = String(body.message || '').trim().slice(0, 600);
  if (!message) {
    return res.status(400).json({ error: 'message required' });
  }

  const preferredLang = String(body.preferredLang || 'auto');
  const history = Array.isArray(body.history) ? body.history.slice(-12) : [];
  const availabilityContext = body.availabilityContext && typeof body.availabilityContext === 'object'
    ? body.availabilityContext
    : null;
  const draft = body.draft && typeof body.draft === 'object' ? body.draft : null;
  const bdNow = new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString().slice(0, 10);

  const contents = [];
  for (const item of history) {
    if (!item || typeof item.text !== 'string' || !item.text.trim()) continue;
    contents.push({
      role: item.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: item.text.trim().slice(0, 600) }]
    });
  }
  contents.push({ role: 'user', parts: [{ text: message }] });

  const ctxLines = [`Today in Cox's Bazar, Bangladesh: ${bdNow}`, `preferredLang: ${preferredLang}`];
  if (availabilityContext) {
    ctxLines.push(`Verified availability context: ${JSON.stringify(availabilityContext).slice(0, 2000)}`);
  }
  if (draft) {
    ctxLines.push(`Known booking draft (do not re-ask given details): ${JSON.stringify(draft).slice(0, 600)}`);
  }

  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);

  try {
    const r = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(MODEL)}:generateContent?key=${encodeURIComponent(key)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: abort.signal,
        body: JSON.stringify({
          systemInstruction: {
            parts: [{ text: `${SYSTEM_PROMPT}\n\n${ctxLines.join('\n')}` }]
          },
          contents,
          generationConfig: {
            temperature: 0.4,
            maxOutputTokens: 160,
            responseMimeType: 'application/json'
          }
        })
      }
    );

    if (!r.ok) {
      const detail = await r.text().catch(() => '');
      return res.status(502).json({ error: `gemini ${r.status}`, detail: detail.slice(0, 240) });
    }

    const data = await r.json();
    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    if (!rawText.trim()) {
      return res.status(502).json({ error: 'empty gemini response' });
    }

    let parsed;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      parsed = { reply: rawText.trim(), language: detectFallbackLang(rawText, preferredLang), emotion: 'warm' };
    }

    const reply = String(parsed?.reply || '').trim();
    if (!reply) {
      return res.status(502).json({ error: 'empty parsed reply' });
    }
    const language = parsed.language === 'bn' || parsed.language === 'en'
      ? parsed.language
      : detectFallbackLang(message, preferredLang);
    const emotion = ALLOWED_EMOTIONS.includes(parsed.emotion) ? parsed.emotion : 'warm';

    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json({ reply, language, emotion });
  } catch (err) {
    if (err && err.name === 'AbortError') {
      return res.status(504).json({ error: 'gemini timeout' });
    }
    return res.status(502).json({ error: 'chat failed', detail: String(err?.message || err).slice(0, 200) });
  } finally {
    clearTimeout(timer);
  }
}
