// Vercel serverless function: mints a short-lived ephemeral token for Gemini Live API.
// Keeps GEMINI_API_KEY secret on the server so the browser can stream real-time
// emotional audio directly over WebSocket with instant barge-in.
//
// GET  /api/live-token?health=1  -> { ok, model, voice }
// POST /api/live-token           -> { token, model, voice, expireTime }

import { buildSystemPrompt } from './_shared/systemPrompt.js';

const ALLOWED_ORIGINS = [
  'https://asif-alam82.github.io',
  'https://www.albatrossresort.com',
  'https://albatrossresort.com',
  'https://albatross-resort.vercel.app'
];

const MODEL = process.env.GEMINI_LIVE_MODEL || 'gemini-live-1';
const VOICE = process.env.GEMINI_LIVE_VOICE || 'Aoede';
const ALLOWED_MODELS = ['gemini-live-1', 'gemini-4-live'];
const ALLOWED_VOICES = ['Aoede', 'Kore', 'Leda', 'Zephyr'];

const TOOL_DECLARATIONS = [
  {
    name: 'check_room_availability',
    description: 'Perform a fresh real-time room availability and price check against the resort backend for exact dates, adults, children, room category, and number of rooms requested. Call on every availability question and right before create_booking.',
    parameters: {
      type: 'OBJECT',
      properties: {
        check_in: { type: 'STRING', description: 'Check-in date in YYYY-MM-DD format.' },
        check_out: { type: 'STRING', description: 'Check-out date in YYYY-MM-DD format.' },
        adults: { type: 'INTEGER', description: 'Number of adult guests (default 2).' },
        children: { type: 'INTEGER', description: 'Number of child guests (default 0).' },
        room_type: { type: 'STRING', description: 'Optional room category or slug: single, double, deluxe, suite, family, junior-suite, twin-room.' },
        quantity: { type: 'INTEGER', description: 'Number of rooms requested (default 1).' }
      },
      required: ['check_in', 'check_out']
    }
  },
  {
    name: 'check_availability',
    description: 'Legacy alias for check_room_availability. Prefer check_room_availability.',
    parameters: {
      type: 'OBJECT',
      properties: {
        checkIn: { type: 'STRING', description: 'Check-in date in YYYY-MM-DD format if known.' },
        checkOut: { type: 'STRING', description: 'Check-out date in YYYY-MM-DD format if known.' },
        guests: { type: 'INTEGER', description: 'Number of guests if known.' },
        preferBudget: { type: 'BOOLEAN', description: 'True if the guest asked for cheaper/economy/non-AC rooms.' }
      }
    }
  },
  {
    name: 'show_directions',
    description: 'Display a Google Maps directions card and hotel route link in the chat UI when the guest asks about location, distance, beach, or how to get there.',
    parameters: {
      type: 'OBJECT',
      properties: {
        lang: { type: 'STRING', description: 'Language code: bn or en.' }
      }
    }
  },
  {
    name: 'create_booking',
    description: 'Create a booking request summary with a WhatsApp confirmation link after the guest provides their name and phone number.',
    parameters: {
      type: 'OBJECT',
      properties: {
        guestName: { type: 'STRING', description: 'Guest full name.' },
        phone: { type: 'STRING', description: 'Guest phone or WhatsApp number.' },
        roomSlug: { type: 'STRING', description: 'One of: single, double, deluxe, suite, family, junior-suite, twin-room.' },
        checkIn: { type: 'STRING', description: 'Check-in date YYYY-MM-DD if known.' },
        checkOut: { type: 'STRING', description: 'Check-out date YYYY-MM-DD if known.' },
        guests: { type: 'INTEGER', description: 'Number of guests if known.' }
      },
      required: ['guestName', 'phone']
    }
  },
  {
    name: 'end_call',
    description: 'Initiate graceful automatic call disconnection ONLY after the guest explicitly confirms they have no more questions or says goodbye. After calling this tool, speak the exact final goodbye message once; the client waits until goodbye audio finishes playing before disconnecting.',
    parameters: {
      type: 'OBJECT',
      properties: {
        language: { type: 'STRING', description: 'Conversation language for goodbye: bn or en.' },
        reason: { type: 'STRING', description: 'Short reason such as guest_said_goodbye or no_further_questions.' }
      },
      required: ['language']
    }
  }
];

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

  const key = process.env.GEMINI_API_KEY;
  const q = req.query || {};

  if (q.health) {
    return res.status(200).json({
      ok: !!key,
      model: MODEL,
      voice: VOICE,
      allowedModels: ALLOWED_MODELS,
      allowedVoices: ALLOWED_VOICES
    });
  }
  if (!key) {
    return res.status(500).json({ error: 'GEMINI_API_KEY not configured' });
  }

  const referer = req.headers.referer || '';
  const origin = req.headers.origin || '';
  const allowed = (val) => ALLOWED_ORIGINS.some(o => val.startsWith(o)) || /^http:\/\/localhost/.test(val);
  if ((origin && !allowed(origin)) || (referer && !allowed(referer))) {
    return res.status(403).json({ error: 'forbidden' });
  }

  const reqBody = typeof req.body === 'object' && req.body ? req.body : {};
  const reqModel = String(q.model || reqBody.model || '');
  const reqVoice = String(q.voice || reqBody.voice || '');
  const selectedModel = ALLOWED_MODELS.includes(reqModel) ? reqModel : MODEL;
  const selectedVoice = ALLOWED_VOICES.includes(reqVoice) ? reqVoice : VOICE;

  const now = Date.now();
  const expireTime = new Date(now + 30 * 60 * 1000).toISOString();
  const newSessionExpireTime = new Date(now + 2 * 60 * 1000).toISOString();

  // Pass current date in Bangladesh (UTC+6) so relative dates like "ajke"/"kalke" are exact
  const bdNow = new Date(now + 6 * 60 * 60 * 1000).toISOString().slice(0, 10);

  const body = {
    uses: 1,
    expireTime,
    newSessionExpireTime,
    bidiGenerateContentSetup: {
      model: `models/${selectedModel}`,
      generationConfig: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName: selectedVoice }
          }
        }
      },
      inputAudioTranscription: {},
      outputAudioTranscription: {},
      realtimeInputConfig: {
        automaticActivityDetection: {
          disabled: false,
          startOfSpeechSensitivity: 'START_SENSITIVITY_HIGH',
          endOfSpeechSensitivity: 'END_SENSITIVITY_HIGH',
          prefixPaddingMs: 160,
          silenceDurationMs: 300
        }
      },
      systemInstruction: {
        parts: [{ text: buildSystemPrompt({ mode: 'live', dateBd: bdNow }) }]
      },
      tools: [{ functionDeclarations: TOOL_DECLARATIONS }]
    }
  };

  try {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/auth_tokens?key=${encodeURIComponent(key)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    if (!r.ok) {
      const detail = await r.text().catch(() => '');
      return res.status(502).json({ error: `gemini ${r.status}`, detail: detail.slice(0, 300) });
    }
    const data = await r.json();
    const token = data.name || data.token || '';
    if (!token) {
      return res.status(502).json({ error: 'no token returned' });
    }
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json({ token, model: selectedModel, voice: selectedVoice, expireTime });
  } catch (err) {
    return res.status(502).json({ error: 'token failed', detail: String(err.message || err).slice(0, 200) });
  }
}
