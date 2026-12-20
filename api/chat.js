// Vercel serverless function: centralized Gemini conversation endpoint.
// Keeps GEMINI_API_KEY secret on the server so Deepgram + Nabanita/ElevenLabs
// gets a real bilingual AI brain instead of hardcoded regex replies.
//
// GET  /api/chat?health=1  -> { ok, model }
// POST /api/chat           -> { reply, language, emotion }

import fs from 'node:fs';
import path from 'node:path';
import { buildSystemPrompt } from './_shared/systemPrompt.js';

const ALLOWED_ORIGINS = [
  'https://asif-alam82.github.io',
  'https://www.albatrossresort.com',
  'https://albatrossresort.com',
  'https://albatross-resort.vercel.app'
];

const MODEL = process.env.GEMINI_CHAT_MODEL || 'gemini-3.5-flash-lite';
const ALLOWED_EMOTIONS = ['warm', 'happy', 'excited', 'caring', 'sorry'];
const TIMEOUT_MS = 10000;

let cachedSnapshot = null;
let cachedAt = 0;
function loadAuthoritativeAvailability(bdNow) {
  const now = Date.now();
  if (cachedSnapshot && now - cachedAt < 60_000) return cachedSnapshot;
  try {
    const file = path.join(process.cwd(), 'docs', 'availability.json');
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    const nextNights = {};
    const base = new Date(`${bdNow}T00:00:00Z`);
    for (let i = 0; i < 7; i++) {
      const d = new Date(base.getTime() + i * 86400000).toISOString().slice(0, 10);
      if (raw.nights && raw.nights[d]) nextNights[d] = raw.nights[d];
    }
    cachedSnapshot = {
      source: raw.source || 'docs/availability.json',
      updated: raw.updated || null,
      rooms: Array.isArray(raw.rooms) ? raw.rooms : [],
      next7Nights: nextNights
    };
    cachedAt = now;
    return cachedSnapshot;
  } catch {
    return null;
  }
}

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
  const bdNow = new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const availabilityContext = body.availabilityContext && typeof body.availabilityContext === 'object'
    ? body.availabilityContext
    : loadAuthoritativeAvailability(bdNow);
  const draft = body.draft && typeof body.draft === 'object' ? body.draft : null;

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
    ctxLines.push(`Verified availability context: ${JSON.stringify(availabilityContext).slice(0, 2600)}`);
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
            parts: [{
              text: buildSystemPrompt({
                mode: 'chat',
                dateBd: bdNow,
                preferredLang,
                extraContext: ctxLines.join('\n')
              })
            }]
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
