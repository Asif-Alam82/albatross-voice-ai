// Vercel serverless function: Nabanita / Neerja Neural TTS proxy for Albatross Voice AI.
// Bangla  -> bn-BD-NabanitaNeural (authentic Bangladeshi female)
// English -> en-IN-NeerjaNeural   (warm South-Asian female)
// Uses official Azure Speech API if AZURE_SPEECH_KEY is set, otherwise uses free Microsoft Edge TTS (no key needed!).
//
// GET /api/tts?lang=bn&emo=warm&text=...   -> audio/mpeg
// GET /api/tts?health=1                    -> {"ok":true,"mode":"edge-free|azure",...}

import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';

const ALLOWED_ORIGINS = [
  'https://asif-alam82.github.io',
  'https://www.albatrossresort.com',
  'https://albatrossresort.com',
  'https://albatross-resort.vercel.app'
];

const VOICES = {
  bn: { locale: 'bn-BD', name: process.env.AZURE_VOICE_BN || 'bn-BD-NabanitaNeural', style: null, rate: '+4%', pitch: '+2%' },
  en: { locale: 'en-IN', name: process.env.AZURE_VOICE_EN || 'en-IN-NeerjaNeural', style: 'cheerful', rate: '+0%', pitch: '+0%' }
};

const MAX_CHARS = 600;

function escapeXml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

// Emotion => small human-like changes in speed and pitch (gives Nabanita warm, expressive tone)
const EMOTIONS = {
  excited: { rate: '+9%', pitch: '+6%' },
  happy: { rate: '+7%', pitch: '+4%' },
  warm: { rate: '+3%', pitch: '+2%' },
  caring: { rate: '-3%', pitch: '-1%' },
  sorry: { rate: '-6%', pitch: '-4%' }
};

function buildSsml(text, v, emo) {
  const e = EMOTIONS[emo] || {};
  // Short natural breath after exclamations and between sentences
  const body = escapeXml(text).replace(/([!।?])\s+/g, '$1<break time="180ms"/> ');
  const prosody = `<prosody rate="${e.rate || v.rate}" pitch="${e.pitch || v.pitch}">${body}</prosody>`;
  const inner = v.style
    ? `<mstts:express-as style="${v.style}" styledegree="1.3">${prosody}</mstts:express-as>`
    : prosody;
  return `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xmlns:mstts="https://www.w3.org/2001/mstts" xml:lang="${v.locale}"><voice name="${v.name}">${inner}</voice></speak>`;
}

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

async function synthesizeEdgeFree(text, v, emo) {
  const e = EMOTIONS[emo] || {};
  const tts = new MsEdgeTTS();
  try {
    await tts.setMetadata(v.name, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
    const { audioStream } = tts.toStream(text, {
      rate: e.rate || v.rate,
      pitch: e.pitch || v.pitch
    });
    const chunks = [];
    for await (const chunk of audioStream) chunks.push(chunk);
    const buf = Buffer.concat(chunks);
    if (!buf.length) throw new Error('empty edge-tts audio');
    return buf;
  } finally {
    try { tts.close(); } catch {}
  }
}

export default async function handler(req, res) {
  setCors(req, res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'GET') return res.status(405).json({ error: 'GET only' });

  const key = process.env.AZURE_SPEECH_KEY;
  const region = process.env.AZURE_SPEECH_REGION || 'southeastasia';
  const q = req.query || {};

  if (q.health) {
    return res.status(200).json({
      ok: true,
      mode: key ? 'azure' : 'edge-free',
      region,
      voices: { bn: VOICES.bn.name, en: VOICES.en.name }
    });
  }

  // <audio> requests don't send Origin, so also check the page that embeds it (Referer) to limit abuse
  const referer = req.headers.referer || '';
  const fromAllowedSite = ALLOWED_ORIGINS.some(o => referer.startsWith(o)) || /^http:\/\/localhost/.test(referer) || !referer;
  if (!fromAllowedSite) return res.status(403).json({ error: 'forbidden' });

  const lang = q.lang === 'en' ? 'en' : 'bn';
  const rawText = String(q.text || '').trim().slice(0, MAX_CHARS);
  if (!rawText) return res.status(400).json({ error: 'text required' });
  const EN_DIGITS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
  const toAsciiDigits = (s) => String(s).replace(/[\u09E6-\u09EF]/g, (d) => String(d.charCodeAt(0) - 0x09E6));
  // Always read mobile/phone/WhatsApp numbers in English digits, even inside Bengali sentences
  const text = toAsciiDigits(rawText).replace(/\+?[\d][\d\s\-()]{8,16}\d/g, (match) => {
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
  const emo = String(q.emo || 'warm');

  try {
    let buf;
    let mode = 'edge-free';
    if (key) {
      mode = 'azure';
      const r = await fetch(`https://${region}.tts.speech.microsoft.com/cognitiveservices/v1`, {
        method: 'POST',
        headers: {
          'Ocp-Apim-Subscription-Key': key,
          'Content-Type': 'application/ssml+xml',
          'X-Microsoft-OutputFormat': 'audio-24khz-48kbitrate-mono-mp3',
          'User-Agent': 'albatross-voice-ai'
        },
        body: buildSsml(text, VOICES[lang], emo)
      });
      if (!r.ok) {
        const detail = await r.text().catch(() => '');
        return res.status(502).json({ error: `azure ${r.status}`, detail: detail.slice(0, 200) });
      }
      buf = Buffer.from(await r.arrayBuffer());
    } else {
      buf = await synthesizeEdgeFree(text, VOICES[lang], emo);
    }
    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('X-TTS-Voice', VOICES[lang].name);
    res.setHeader('X-TTS-Mode', mode);
    // Same sentence => served from Vercel's CDN cache (faster!)
    res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=2592000, immutable');
    return res.status(200).send(buf);
  } catch (err) {
    return res.status(502).json({ error: 'tts failed', detail: String(err.message || err).slice(0, 200) });
  }
}
