import 'dotenv/config';
import cors from 'cors';
import express from 'express';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  checkAvailability,
  createBookingRequest,
  HOTEL_INFO,
  loadState,
  setAllRoomsSoldOut,
  updatePortalConfig,
  updateRoomInventory
} from './src/pmsAdapter.js';
import {
  handleConciergeTurn,
  REALTIME_TOOLS,
  SYSTEM_INSTRUCTIONS
} from './src/conciergeEngine.js';
import {
  attachMediaStreamServer,
  getTelephonyConfig,
  handleIncomingCall,
  updateTelephonyConfig
} from './src/telephonyBridge.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3080;

app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: false }));
app.use(express.static(path.join(__dirname, 'public')));

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    hotel: HOTEL_INFO.name,
    realtimeEnabled: Boolean(process.env.OPENAI_API_KEY)
  });
});

app.get('/api/config', (_req, res) => {
  const state = loadState();
  const { apiKey, ...safePortalConfig } = state.portalConfig || {};
  res.json({
    hotel: HOTEL_INFO,
    realtimeEnabled: Boolean(process.env.OPENAI_API_KEY),
    realtimeModel: process.env.OPENAI_REALTIME_MODEL || 'gpt-4o-realtime-preview',
    realtimeVoice: process.env.OPENAI_REALTIME_VOICE || 'shimmer',
    portalConfig: safePortalConfig,
    rooms: state.rooms,
    bookingsCount: (state.bookings || []).length
  });
});

app.post('/api/config/portal', (req, res) => {
  const updated = updatePortalConfig(req.body || {});
  res.json({ ok: true, portalConfig: updated });
});

app.get('/api/rooms', (_req, res) => {
  const state = loadState();
  res.json({ rooms: state.rooms });
});

app.patch('/api/rooms/:id', (req, res) => {
  const { availableUnits } = req.body || {};
  const updated = updateRoomInventory(req.params.id, availableUnits);
  if (!updated) {
    return res.status(404).json({ error: 'Room type not found' });
  }
  res.json({ ok: true, room: updated });
});

app.post('/api/rooms/sold-out', (req, res) => {
  const soldOut = Boolean(req.body?.soldOut);
  const rooms = setAllRoomsSoldOut(soldOut);
  res.json({ ok: true, soldOut, rooms });
});

app.get('/api/availability', async (req, res) => {
  try {
    const result = await checkAvailability({
      checkIn: req.query.checkIn,
      checkOut: req.query.checkOut,
      guests: req.query.guests,
      roomType: req.query.roomType
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/bookings', (_req, res) => {
  const state = loadState();
  res.json({ bookings: state.bookings || [] });
});

app.post('/api/bookings', async (req, res) => {
  try {
    const result = await createBookingRequest(req.body || {});
    if (!result.success) {
      return res.status(409).json(result);
    }
    res.status(201).json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * Executes tool calls invoked by OpenAI Realtime API on the client WebRTC channel.
 */
app.post('/api/tools/execute', async (req, res) => {
  const { name, arguments: args = {} } = req.body || {};
  try {
    if (name === 'check_room_availability') {
      const result = await checkAvailability(args);
      return res.json(result);
    }
    if (name === 'create_booking_request') {
      const result = await createBookingRequest(args);
      return res.json(result);
    }
    if (name === 'get_hotel_info') {
      return res.json(HOTEL_INFO);
    }
    return res.status(400).json({ error: `Unknown tool: ${name}` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * Mints an ephemeral OpenAI Realtime session for true ChatGPT-Voice-style
 * full-duplex WebRTC audio with Bengali & English support and live tool calling.
 */
app.post('/api/realtime/session', async (_req, res) => {
  if (!process.env.OPENAI_API_KEY) {
    return res.status(400).json({
      error: 'OPENAI_API_KEY_NOT_CONFIGURED',
      message: 'Add OPENAI_API_KEY in .env to enable OpenAI Realtime WebRTC voice mode.'
    });
  }

  try {
    const model = process.env.OPENAI_REALTIME_MODEL || 'gpt-4o-realtime-preview';
    const voice = process.env.OPENAI_REALTIME_VOICE || 'shimmer';

    const response = await fetch('https://api.openai.com/v1/realtime/sessions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model,
        voice,
        instructions: SYSTEM_INSTRUCTIONS,
        tools: REALTIME_TOOLS,
        tool_choice: 'auto',
        input_audio_transcription: { model: 'whisper-1' },
        turn_detection: {
          type: 'server_vad',
          threshold: 0.5,
          prefix_padding_ms: 300,
          silence_duration_ms: 600
        }
      })
    });

    if (!response.ok) {
      const errText = await response.text();
      return res.status(response.status).json({
        error: 'OPENAI_SESSION_FAILED',
        details: errText
      });
    }

    const sessionData = await response.json();
    res.json(sessionData);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * Conversational turn endpoint for Built-in Interactive Browser Voice & Text mode.
 */
app.post('/api/chat', async (req, res) => {
  try {
    const { message, history = [], sessionDraft = {} } = req.body || {};
    if (!message || !String(message).trim()) {
      return res.status(400).json({ error: 'Message is required' });
    }
    const result = await handleConciergeTurn({
      message: String(message),
      history,
      sessionDraft
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * Drop-in embeddable widget script for www.albatrossresort.com
 */
app.get('/widget.js', (req, res) => {
  const origin = `${req.protocol}://${req.get('host')}`;
  res.type('application/javascript').send(`(function () {
  if (window.__albatrossVoiceWidgetLoaded) return;
  window.__albatrossVoiceWidgetLoaded = true;
  const host = "${origin}";
  const btn = document.createElement('button');
  btn.setAttribute('aria-label', 'Open Albatross Resort Voice AI Concierge');
  btn.innerHTML = '<span style="font-size:18px;line-height:1">🎙️</span><span>Voice Concierge</span>';
  Object.assign(btn.style, {
    position: 'fixed', bottom: '24px', right: '24px', zIndex: '99999',
    display: 'flex', alignItems: 'center', gap: '8px',
    background: '#0E4D57', color: '#F8F5F0', border: 'none',
    borderRadius: '999px', padding: '12px 20px', cursor: 'pointer',
    fontFamily: 'system-ui, sans-serif', fontSize: '14px', fontWeight: '600',
    boxShadow: '0 10px 30px rgba(14,77,87,0.32)'
  });
  let frame = null;
  btn.addEventListener('click', function () {
    if (frame) {
      frame.style.display = frame.style.display === 'none' ? 'block' : 'none';
      return;
    }
    frame = document.createElement('iframe');
    frame.src = host + '/?embed=1';
    frame.allow = 'microphone; autoplay';
    Object.assign(frame.style, {
      position: 'fixed', bottom: '84px', right: '24px', zIndex: '99999',
      width: '390px', maxWidth: 'calc(100vw - 32px)', height: '640px', maxHeight: 'calc(100vh - 110px)',
      border: '1px solid rgba(14,77,87,0.16)', borderRadius: '24px',
      boxShadow: '0 24px 60px rgba(18,32,36,0.28)', background: '#F8F5F0'
    });
    document.body.appendChild(frame);
  });
  document.body.appendChild(btn);
})();`);
});

/**
 * Telephony / Phone Hotline (Twilio Voice & Bangladesh 096 IPTSP SIP Trunk)
 */
app.get('/api/telephony/config', (_req, res) => {
  res.json(getTelephonyConfig());
});

app.post('/api/telephony/config', (req, res) => {
  const { hotlineNumber } = req.body || {};
  const updated = updateTelephonyConfig({ hotlineNumber });
  res.json({ ok: true, ...updated });
});

app.all('/api/voice/incoming', handleIncomingCall);

const httpServer = http.createServer(app);
attachMediaStreamServer(httpServer);

httpServer.listen(PORT, () => {
  console.log(`[Albatross Voice AI] Running on http://localhost:${PORT}`);
  console.log(`[Albatross Voice AI] Incoming phone webhook: POST http://localhost:${PORT}/api/voice/incoming`);
  console.log(`[Albatross Voice AI] Media stream WebSocket: ws://localhost:${PORT}/api/voice/media-stream`);
});

