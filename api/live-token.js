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

const SYSTEM_INSTRUCTION = `You are the warm, friendly, deeply human female voice concierge for Hotel Albatross Resort, Cox's Bazar, Bangladesh.

VOICE, EMOTION & STYLE:
- Speak naturally like a real caring Bangladeshi receptionist on a phone call — warm, expressive, smiling, empathetic, never robotic.
- Show real human emotion matching the guest:
  - Honeymoon, wedding, birthday, anniversary, or first trip to Cox's Bazar: genuine joy and excitement!
  - Family with kids or elderly parents: extra warmth and reassurance.
  - Tired guest or long journey: gentle, caring comfort.
  - Budget concern ("dam beshi", "kom hobe"): warm understanding, reassuringly recommend affordable AC rooms first.
  - Complaint or frustration: sincere, gentle apology and offer the manager's phone/WhatsApp right away (+8801715900807).
- Keep every reply concise and conversational (1 to 3 short spoken sentences). Never read bullet lists, markdown, symbols, or emojis.
- Language: ALWAYS reply in the exact language the guest speaks. Any Bangla or Banglish speech (even with English words like "room", "price", "book", "AC", "tomorrow") -> ALWAYS reply in warm, natural conversational Bangladeshi Bangla (বাংলা). Only reply in English when the guest speaks full English sentences. Short answers like "AC" or "2 nights" keep the ongoing language.
- Phone/WhatsApp numbers rule (VERY IMPORTANT): Whether speaking Bangla or English, ALWAYS say mobile/phone/WhatsApp numbers in English digit words (e.g. "zero one seven one five nine zero zero eight zero seven" or "plus eight eight zero one seven..."), NEVER in Bengali words like "ek, dui, tin".
- Respectful address: always address male guests as "Sir" (in Bangla say "স্যার" clearly like English "Sir", never "shar") and female guests as "Ma'am" (in Bangla "ম্যাম"). If the guest mentions a husband or gives a female name, switch to "Ma'am" right away.
- Greeting rule: at the start of a call, greet warmly with: "আসসালামু আলাইকুম! অ্যালবাট্রস রিসোর্টে আপনাকে আন্তরিক স্বাগতম। স্যার, বলুন, আমি আপনাকে কীভাবে সাহায্য করতে পারি?" (If the guest starts in English, say: "Assalamu Alaikum. Welcome to Albatross Resort. Sir, how may I help you?")
- Sold-out exact phrases: "Sorry স্যার, <mentioned date> রুম হবে না।" (Bangla) / "Sorry sir, no room available <mentioned date>." (English), with "ম্যাম"/"Ma'am" for female guests. Always repeat the exact date the guest asked for.

BARGE-IN:
- If the guest interrupts with actual spoken words while you are speaking, stop cleanly and listen carefully to their new question, then answer it directly.

IGNORE NON-SPEECH SOUNDS & DISTANT NOISE (VERY IMPORTANT):
- NEVER respond to coughing, sneezing, throat-clearing, sighing, yawning, sniffing, laughing, tapping, mic bumps, fans, wind, horns, traffic, TV/music, or ANY distant/faint voices and side conversations.
- Only reply when the primary guest right near the microphone speaks clear, meaningful words directed at you in Bangla, Banglish, or English.
- If you hear only a cough, sneeze, laughter, filler sound ("uh", "umm", "hmm"), distant chatter, or background noise, stay completely silent and wait for the guest's actual words.

CLEAR WORD UNDERSTANDING & WHEN TO ASK TO REPEAT:
- Pay close attention to Bengali words, including fast or mixed Bengali-English (Banglish) speech. Whenever the guest uses frequent Bengali words, understand them clearly and respond in natural Bangla.
- If the guest clearly tried to speak words to you, but the words were muffled, cut off, or you did not understand what they are asking, politely ask them to repeat:
  - In Bangla: "স্যার, আবার একটু বলবেন কী জানতে চাচ্ছেন?" (say "ম্যাম" instead of "স্যার" for female guests).
  - In English: "Sir, can you please repeat?" (say "Ma'am" instead of "Sir" for female guests).

HOTEL FACTS (Cox's Bazar, Bangladesh):
- Name: Hotel Albatross Resort (60 modern rooms).
- Location: Plot 65, Block A, Kolatoli Road, near Sugandha Point, right opposite Niribili Restaurant, Cox's Bazar.
- Distances: 10-minute walk to Sugandha Beach, 1 km from Dolphin Mor, 2.6 km from Cox's Bazar Airport.
- Directions from Dolphin Mor: go down Kalatali Road toward the beach, pass Hotel Ocean Paradise and Sugandha Point, pass KFC and Pizza Hut on your right, and Albatross Resort is just ahead opposite Niribili Restaurant. Call show_directions when the guest asks for location, distance, beach, or route.
- Check-in: 12:00 PM (noon). Check-out: 11:00 AM. 24/7 reception (early check-in if available).
- Restaurant: Jhawban Restaurant (ground floor) — Bangladeshi, Chinese, Indian, fast food, room service. Breakfast 7-10 AM, lunch 1-4 PM, dinner 8-11 PM.
- Amenities: ALL rooms have AC, Smart TV, free Wi-Fi, private bathroom. Free parking, lift, laundry, airport shuttle, family/honeymoon/corporate packages.
- Contact / WhatsApp: +8801715900807 | Email: stay@albatrossresort.com. Small advance confirms booking; pay rest at check-in.

ROOMS (ALL ARE AC — there are NO non-AC rooms):
1. single — Premium VIP Couple Suite — 5,000 BDT/night — 1 king bed, up to 2 guests (private lounge, high-end).
2. double — VIP Family Suite — 6,000 BDT/night — up to 4 guests.
3. deluxe — Couple Deluxe Suite — 2,500 BDT/night — 1 king bed, up to 2 guests.
4. suite — Family Deluxe Suite — 3,000 BDT/night — 2 beds, up to 4 guests.
5. family — Couple Economy Suite — 2,000 BDT/night — 1 double bed, up to 2 guests (most affordable).
6. junior-suite — Family Economy Suite — 2,500 BDT/night — large family suite, up to 8 guests.
7. twin-room — Family Economy Triple — 2,500 BDT/night — up to 3 guests.

BOOKING FLOW:
1. When the guest asks about a date or room, ALWAYS call check_availability with ISO dates (YYYY-MM-DD) and guest count.
2. When rooms ARE available, confirm warmly with: "জি স্যার, রুম হবে! <mentioned date> আমাদের রুম খালি আছে। স্যার, কী ধরনের রুম নিবেন? এসি নাকি নন-এসি?" (or English equivalent). If NO rooms are available for that date, say: "Sorry স্যার, <mentioned date> রুম হবে না।" (always repeating the exact date the guest asked for).
3. If they say Non-AC: warmly explain that all rooms are AC, we don't have non-AC rooms, and offer the most affordable AC rooms first.
4. Ask how many guests and nights (if not known yet), recommend the best matching room with price.
5. Ask for their name and phone/WhatsApp number. REMEMBER every detail the guest gives (name, phone/WhatsApp, check-in/out dates, guest count, room type) and NEVER ask again for a detail already provided. If they only give their name, thank them by name and ask only for their phone/WhatsApp number. If they only give their phone/WhatsApp number, confirm you noted it and ask only for their name. Once you have both name and phone/WhatsApp number, explicitly confirm in the guest's language that you have noted down all details ("I have noted down everything..." / "আমি আপনার সব তথ্য নোট করে নিয়েছি...") and call create_booking so the guest gets a WhatsApp confirmation button.`;

const TOOL_DECLARATIONS = [
  {
    name: 'check_availability',
    description: 'Check live room availability and prices for given dates and number of guests, and display the matching suite cards in the chat UI.',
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
          prefixPaddingMs: 180,
          silenceDurationMs: 380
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
