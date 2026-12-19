import WebSocket, { WebSocketServer } from 'ws';
import {
  checkAvailability,
  createBookingRequest,
  HOTEL_INFO,
  loadState,
  saveState
} from './pmsAdapter.js';
import { REALTIME_TOOLS, SYSTEM_INSTRUCTIONS } from './conciergeEngine.js';

/**
 * Validates whether a phone number matches a real Bangladesh mobile, IPTSP (096),
 * landline, or international E.164 format.
 */
export function validateBangladeshNumber(raw = '') {
  const cleaned = String(raw).replace(/[\s\-()]/g, '');
  const local = cleaned.startsWith('+880')
    ? `0${cleaned.slice(4)}`
    : cleaned.startsWith('880')
      ? `0${cleaned.slice(3)}`
      : cleaned;

  if (/^01[3-9]\d{8}$/.test(local)) {
    return {
      valid: true,
      type: 'bd-mobile',
      formatted: `+88${local}`,
      message: 'Valid Bangladesh mobile number (can forward calls to a SIP/Twilio AI line).'
    };
  }
  if (/^096\d{8}$/.test(local)) {
    return {
      valid: true,
      type: 'bd-iptsp',
      formatted: `+88${local}`,
      message: 'Valid Bangladesh IPTSP (096) SIP hotline number — ideal for Voice AI.'
    };
  }
  if (/^\+[1-9]\d{9,14}$/.test(cleaned) && !cleaned.startsWith('+880')) {
    return {
      valid: true,
      type: 'international',
      formatted: cleaned,
      message: 'Valid international E.164 number (ready for Twilio / SIP trunk).'
    };
  }

  return {
    valid: false,
    type: 'invalid-or-placeholder',
    formatted: cleaned || raw,
    message:
      local.startsWith('09') && !local.startsWith('096')
        ? `"${raw}" starts with "${local.slice(0, 3)}", which is not a valid Bangladesh prefix. Bangladesh IP Telephony (SIP) hotlines start with 096 (11 digits, e.g. 09612-345678), and mobile numbers start with 013–019 (11 digits).`
        : `"${raw}" is not a recognized Bangladesh mobile (013–019), IPTSP hotline (096), or international E.164 (+...) number.`
  };
}

export function getTelephonyConfig() {
  const state = loadState();
  const hotlineNumber =
    state.telephonyConfig?.hotlineNumber || process.env.HOTEL_HOTLINE_NUMBER || '09345678987';
  const validation = validateBangladeshNumber(hotlineNumber);
  return {
    hotlineNumber,
    validation,
    realtimeReady: Boolean(process.env.OPENAI_API_KEY),
    callLogs: (state.callLogs || []).slice(0, 20)
  };
}

export function updateTelephonyConfig({ hotlineNumber }) {
  const state = loadState();
  state.telephonyConfig = {
    ...(state.telephonyConfig || {}),
    hotlineNumber: String(hotlineNumber || '').trim()
  };
  saveState(state);
  return getTelephonyConfig();
}

export function recordCallLog(entry) {
  const state = loadState();
  if (!Array.isArray(state.callLogs)) state.callLogs = [];
  const item = {
    id: `CALL-${Date.now().toString(36).toUpperCase().slice(-5)}`,
    from: entry.from || 'Unknown Caller',
    to: entry.to || getTelephonyConfig().hotlineNumber,
    status: entry.status || 'answered',
    mode: entry.mode || (process.env.OPENAI_API_KEY ? 'realtime-ai' : 'twiml-fallback'),
    timestamp: new Date().toISOString()
  };
  state.callLogs.unshift(item);
  state.callLogs = state.callLogs.slice(0, 50);
  saveState(state);
  return item;
}

function escapeXml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Express handler for POST /api/voice/incoming (Twilio Voice / SIP Trunk webhook)
 */
export function handleIncomingCall(req, res) {
  const from = req.body?.From || req.query?.From || 'Guest Caller';
  const to = req.body?.To || req.query?.To || getTelephonyConfig().hotlineNumber;
  const host = req.get('x-forwarded-host') || req.get('host');
  const proto = (req.get('x-forwarded-proto') || req.protocol) === 'https' ? 'wss' : 'ws';
  const streamUrl = `${proto}://${host}/api/voice/media-stream`;

  recordCallLog({ from, to, status: 'answered' });

  if (process.env.OPENAI_API_KEY) {
    const twiml = `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Connect>
    <Stream url="${escapeXml(streamUrl)}">
      <Parameter name="caller" value="${escapeXml(from)}" />
      <Parameter name="called" value="${escapeXml(to)}" />
    </Stream>
  </Connect>
</Response>`;
    return res.type('text/xml').send(twiml);
  }

  // Fallback TwiML when OPENAI_API_KEY is not yet configured
  const fallbackTwiml = `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say voice="Polly.Joanna">Assalamu Alaikum. Welcome to Albatross Resort.</Say>
  <Pause length="1"/>
  <Say voice="Polly.Joanna">Our live conversational voice AI is ready to connect once your OpenAI Realtime API key is configured on the server. For immediate front desk assistance, please call plus 8 8 0 1 7 1 5 9 0 0 8 0 7.</Say>
</Response>`;
  return res.type('text/xml').send(fallbackTwiml);
}

/**
 * Attaches the /api/voice/media-stream WebSocket server to bridge live phone calls
 * (Twilio / SIP g711_ulaw 8kHz audio) directly to OpenAI Realtime API with tool calling.
 */
export function attachMediaStreamServer(httpServer) {
  const wss = new WebSocketServer({ server: httpServer, path: '/api/voice/media-stream' });

  wss.on('connection', (twilioWs) => {
    let streamSid = null;
    let callerPhone = '';
    let openAiWs = null;

    const apiKey = process.env.OPENAI_API_KEY;
    const model = process.env.OPENAI_REALTIME_MODEL || 'gpt-4o-realtime-preview';
    const voice = process.env.OPENAI_REALTIME_VOICE || 'shimmer';

    if (!apiKey) {
      console.warn('[TelephonyBridge] Media stream connected without OPENAI_API_KEY');
      twilioWs.close();
      return;
    }

    openAiWs = new WebSocket(`wss://api.openai.com/v1/realtime?model=${encodeURIComponent(model)}`, {
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'OpenAI-Beta': 'realtime=v1'
      }
    });

    openAiWs.on('open', () => {
      // Configure native telephony g711_ulaw audio + Albatross Resort bilingual instructions & tools
      openAiWs.send(
        JSON.stringify({
          type: 'session.update',
          session: {
            turn_detection: {
              type: 'server_vad',
              threshold: 0.5,
              prefix_padding_ms: 300,
              silence_duration_ms: 550
            },
            input_audio_format: 'g711_ulaw',
            output_audio_format: 'g711_ulaw',
            voice,
            instructions: SYSTEM_INSTRUCTIONS,
            modalities: ['text', 'audio'],
            tools: REALTIME_TOOLS,
            tool_choice: 'auto',
            temperature: 0.6
          }
        })
      );

      // Speak the exact welcome greeting immediately on answer
      openAiWs.send(
        JSON.stringify({
          type: 'response.create',
          response: {
            instructions:
              'Answer the phone warmly right now starting with the exact sentence: "Assalamu Alaikum. Welcome to Albatross Resort." Then ask how you can help them today.'
          }
        })
      );
    });

    openAiWs.on('message', async (rawData) => {
      try {
        const msg = JSON.parse(rawData.toString());

        // Stream AI voice back to the phone caller
        if (msg.type === 'response.audio.delta' && msg.delta && streamSid) {
          twilioWs.send(
            JSON.stringify({
              event: 'media',
              streamSid,
              media: { payload: msg.delta }
            })
          );
        }

        // Barge-in: if caller interrupts while AI is speaking, clear Twilio audio buffer immediately
        if (msg.type === 'input_audio_buffer.speech_started' && streamSid) {
          twilioWs.send(JSON.stringify({ event: 'clear', streamSid }));
        }

        // Execute live PMS / portal availability & booking tools
        if (msg.type === 'response.function_call_arguments.done') {
          const args = JSON.parse(msg.arguments || '{}');
          let toolResult;

          if (msg.name === 'check_room_availability') {
            toolResult = await checkAvailability(args);
          } else if (msg.name === 'create_booking_request') {
            toolResult = await createBookingRequest({
              ...args,
              phone: args.phone || callerPhone || 'Phone Caller'
            });
          } else if (msg.name === 'get_hotel_info') {
            toolResult = HOTEL_INFO;
          } else {
            toolResult = { error: `Unknown tool: ${msg.name}` };
          }

          openAiWs.send(
            JSON.stringify({
              type: 'conversation.item.create',
              item: {
                type: 'function_call_output',
                call_id: msg.call_id,
                output: JSON.stringify(toolResult)
              }
            })
          );
          openAiWs.send(JSON.stringify({ type: 'response.create' }));
        }
      } catch (err) {
        console.error('[TelephonyBridge] OpenAI message error:', err.message);
      }
    });

    twilioWs.on('message', (rawData) => {
      try {
        const data = JSON.parse(rawData.toString());
        if (data.event === 'start') {
          streamSid = data.start?.streamSid;
          callerPhone = data.start?.customParameters?.caller || '';
        } else if (data.event === 'media' && openAiWs?.readyState === WebSocket.OPEN) {
          openAiWs.send(
            JSON.stringify({
              type: 'input_audio_buffer.append',
              audio: data.media.payload
            })
          );
        } else if (data.event === 'stop') {
          if (openAiWs?.readyState === WebSocket.OPEN) openAiWs.close();
        }
      } catch (err) {
        console.error('[TelephonyBridge] Twilio message error:', err.message);
      }
    });

    const cleanup = () => {
      if (openAiWs && openAiWs.readyState === WebSocket.OPEN) openAiWs.close();
    };
    twilioWs.on('close', cleanup);
    twilioWs.on('error', cleanup);
  });

  return wss;
}
