import test from 'node:test';
import assert from 'node:assert/strict';
import {
  VoiceDiagnostics,
  MicrophoneManager,
  DeepgramService,
  AudioPlaybackManager,
  GeminiService,
  ConversationController
} from '../docs/voice/index.js';

function createFakeStream() {
  const listeners = new Map();
  const track = {
    readyState: 'live',
    stopped: false,
    addEventListener(evt, fn) { listeners.set(evt, fn); },
    stop() { this.stopped = true; this.readyState = 'ended'; }
  };
  return {
    track,
    endExternally() {
      track.readyState = 'ended';
      const fn = listeners.get('ended');
      if (fn) fn();
    },
    getAudioTracks: () => [track],
    getTracks: () => [track]
  };
}

class FakeWebSocket {
  static instances = [];
  constructor(url, protocols) {
    this.url = url;
    this.protocols = protocols;
    this.readyState = 0;
    this.sent = [];
    this.listeners = new Map();
    FakeWebSocket.instances.push(this);
    queueMicrotask(() => {
      if (this.shouldFailOpen) {
        this.emit('error', {});
        this.emit('close', { code: 1006, reason: 'connect-failed' });
      } else {
        this.readyState = 1;
        this.emit('open', {});
      }
    });
  }
  addEventListener(evt, fn) {
    if (!this.listeners.has(evt)) this.listeners.set(evt, []);
    this.listeners.get(evt).push(fn);
  }
  emit(evt, data) {
    for (const fn of this.listeners.get(evt) || []) fn(data);
  }
  send(data) { this.sent.push(data); }
  close(code = 1000, reason = '') {
    this.readyState = 3;
    this.emit('close', { code, reason });
  }
}

function createHarness(overrides = {}) {
  FakeWebSocket.instances = [];
  const events = [];
  const messages = [];
  const states = [];
  let getUserMediaCalls = 0;
  const fakeStream = overrides.stream || createFakeStream();

  const diagnostics = new VoiceDiagnostics({
    enabled: false,
    sink: (entry) => events.push(entry)
  });

  const micManager = new MicrophoneManager({
    diagnostics,
    mediaDevices: overrides.mediaDevices || {
      getUserMedia: async () => {
        getUserMediaCalls++;
        return fakeStream;
      }
    }
  });

  const defaultFetch = overrides.fetchImpl || (async (url) => {
    if (String(url).includes('deepgram-token')) {
      return { ok: true, status: 200, json: async () => ({ token: 'tok-test', model: 'nova-3', language: 'multi' }) };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({ reply: 'জি স্যার, রুম হবে!', language: 'bn', emotion: 'warm' })
    };
  });

  let controller = null;
  const deepgram = new DeepgramService({
    tokenUrl: 'https://example.test/api/deepgram-token',
    diagnostics,
    fetchImpl: defaultFetch,
    WebSocketImpl: overrides.WebSocketImpl || FakeWebSocket,
    onFinal: (text) => controller?.handleFinalTranscript(text)
  });

  const gemini = new GeminiService({
    endpoint: 'https://example.test/api/chat',
    diagnostics,
    fetchImpl: defaultFetch,
    timeoutMs: overrides.timeoutMs ?? 2000
  });

  const audioPlayer = new AudioPlaybackManager({
    diagnostics,
    playAdapter: overrides.playAdapter || (async () => {})
  });

  controller = new ConversationController({
    micManager,
    deepgram,
    gemini,
    audioPlayer,
    diagnostics,
    ttsUrlBuilder: (t, l, e) => `https://example.test/tts?lang=${l}&emo=${e}&text=${encodeURIComponent(t)}`,
    onStateChange: (state) => states.push(state),
    onMessage: (role, text, lang) => messages.push({ role, text, lang }),
    fallbackResponder: overrides.fallbackResponder
  });

  return {
    controller,
    micManager,
    deepgram,
    gemini,
    audioPlayer,
    diagnostics,
    events,
    messages,
    states,
    fakeStream,
    getMicCalls: () => getUserMediaCalls
  };
}

test('1. Greeting followed by guest response keeps ONE microphone stream', async () => {
  const h = createHarness();
  const ok = await h.controller.startSession();
  assert.equal(ok, true);
  assert.equal(h.getMicCalls(), 1);
  await h.controller.speakGreeting('আসসালামু আলাইকুম! অ্যালবাট্রস রিসোর্টে স্বাগতম।', 'bn');
  assert.equal(h.controller.state, 'listening');
  await h.controller.handleFinalTranscript('আগামীকাল রুম হবে?');
  assert.equal(h.getMicCalls(), 1);
  assert.equal(h.controller.state, 'listening');
  assert.ok(h.messages.some((m) => m.role === 'user' && m.text === 'আগামীকাল রুম হবে?'));
  assert.ok(h.messages.some((m) => m.role === 'assistant' && m.text.includes('রুম হবে')));
  h.controller.endSession();
});

test('2. Multiple consecutive questions maintain history and prevent duplicates', async () => {
  let chatCalls = 0;
  const h = createHarness({
    fetchImpl: async (url, init) => {
      if (String(url).includes('deepgram-token')) {
        return { ok: true, status: 200, json: async () => ({ token: 'tok', model: 'nova-3', language: 'multi' }) };
      }
      chatCalls++;
      const body = JSON.parse(init.body);
      return {
        ok: true,
        status: 200,
        json: async () => ({ reply: `Reply ${chatCalls} (hist=${body.history.length})`, language: 'en', emotion: 'warm' })
      };
    }
  });
  await h.controller.startSession();
  await h.controller.handleFinalTranscript('Do you have a couple room?');
  await h.controller.handleFinalTranscript('Do you have a couple room?'); // duplicate within 2.5s
  await h.controller.handleFinalTranscript('What about breakfast?');
  assert.equal(chatCalls, 2);
  assert.equal(h.gemini.history.length, 4);
  h.controller.endSession();
});

test('3. Bangla speech transcript & response flow', async () => {
  const h = createHarness();
  await h.controller.startSession({ language: 'bn' });
  h.deepgram.handleMessage(JSON.stringify({
    type: 'Results',
    is_final: true,
    speech_final: true,
    channel: { alternatives: [{ transcript: 'কালকে ২ জনের রুম আছে?', confidence: 0.92 }] }
  }));
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(h.messages[0]?.lang, 'bn');
  assert.equal(h.messages[1]?.lang, 'bn');
  h.controller.endSession();
});

test('4. English speech transcript & response flow', async () => {
  const h = createHarness({
    fetchImpl: async (url) => {
      if (String(url).includes('deepgram-token')) {
        return { ok: true, status: 200, json: async () => ({ token: 'tok', model: 'nova-3', language: 'en' }) };
      }
      return { ok: true, status: 200, json: async () => ({ reply: 'Yes sir, rooms are available!', language: 'en', emotion: 'warm' }) };
    }
  });
  await h.controller.startSession({ language: 'en' });
  await h.controller.handleFinalTranscript('Is a deluxe room available tomorrow?');
  assert.equal(h.messages[0]?.lang, 'en');
  assert.equal(h.messages[1]?.reply || h.messages[1]?.text, 'Yes sir, rooms are available!');
  h.controller.endSession();
});

test('5. Banglish speech accumulation without duplicate words', async () => {
  const h = createHarness();
  await h.controller.startSession();
  h.deepgram.handleMessage(JSON.stringify({
    type: 'Results',
    is_final: false,
    speech_final: false,
    channel: { alternatives: [{ transcript: 'agamikal agamikal room', confidence: 0.9 }] }
  }));
  h.deepgram.handleMessage(JSON.stringify({
    type: 'Results',
    is_final: true,
    speech_final: true,
    channel: { alternatives: [{ transcript: 'agamikal room hobe?', confidence: 0.91 }] }
  }));
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(h.messages[0]?.text, 'agamikal room hobe?');
  h.controller.endSession();
});

test('6. Long pause flushes utterance on UtteranceEnd', async () => {
  const h = createHarness();
  await h.controller.startSession();
  h.deepgram.handleMessage(JSON.stringify({
    type: 'Results',
    is_final: true,
    speech_final: false,
    channel: { alternatives: [{ transcript: 'I need a room for', confidence: 0.88 }] }
  }));
  h.deepgram.handleMessage(JSON.stringify({
    type: 'Results',
    is_final: true,
    speech_final: false,
    channel: { alternatives: [{ transcript: 'two nights', confidence: 0.91 }] }
  }));
  assert.equal(h.messages.length, 0);
  h.deepgram.handleMessage(JSON.stringify({ type: 'UtteranceEnd' }));
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(h.messages[0]?.text, 'I need a room for two nights');
  h.controller.endSession();
});

test('7. Guest interruption cancels active TTS playback and returns to listening', async () => {
  let aborted = false;
  const h = createHarness({
    playAdapter: async ({ signal }) => {
      await new Promise((resolve) => {
        const t = setTimeout(resolve, 500);
        signal.addEventListener('abort', () => { aborted = true; clearTimeout(t); resolve(); }, { once: true });
      });
    }
  });
  await h.controller.startSession();
  const p = h.controller.speakGreeting('Welcome to Albatross Resort, sir!', 'en');
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(h.controller.state, 'speaking');
  h.controller.interrupt('user-spoke');
  await p;
  assert.equal(aborted, true);
  assert.equal(h.controller.state, 'listening');
  assert.ok(h.events.some((e) => e.event === 'USER_INTERRUPTION'));
  h.controller.endSession();
});

test('8. Deepgram disconnection logs event and attempts reconnect', async () => {
  const h = createHarness();
  await h.controller.startSession();
  const ws = FakeWebSocket.instances[0];
  ws.close(1006, 'network-drop');
  assert.ok(h.events.some((e) => e.event === 'DEEPGRAM_DISCONNECTED'));
  await new Promise((r) => setTimeout(r, 600));
  assert.ok(FakeWebSocket.instances.length >= 2);
  h.controller.endSession();
});

test('9. Gemini timeout never leaves state stuck in processing', async () => {
  const h = createHarness({
    timeoutMs: 60,
    fetchImpl: async (url, init) => {
      if (String(url).includes('deepgram-token')) {
        return { ok: true, status: 200, json: async () => ({ token: 'tok', model: 'nova-3', language: 'multi' }) };
      }
      return new Promise((_, reject) => {
        init.signal.addEventListener('abort', () => {
          const e = new Error('Aborted');
          e.name = 'AbortError';
          reject(e);
        }, { once: true });
      });
    }
  });
  await h.controller.startSession();
  await h.controller.handleFinalTranscript('Check room price');
  assert.equal(h.controller.state, 'listening');
  assert.ok(h.events.some((e) => e.event === 'VOICE_ERROR' && e.meta?.stage === 'gemini'));
  h.controller.endSession();
});

test('10. ElevenLabs TTS failure does not crash session or stick state', async () => {
  const h = createHarness({
    playAdapter: async () => { throw new Error('ElevenLabs 502'); }
  });
  await h.controller.startSession();
  await h.controller.handleFinalTranscript('Hello');
  assert.equal(h.controller.state, 'listening');
  assert.ok(h.events.some((e) => e.event === 'VOICE_ERROR' && e.meta?.stage === 'tts-fallback'));
  h.controller.endSession();
});

test('11. Browser microphone permission denied transitions cleanly to error', async () => {
  const h = createHarness({
    mediaDevices: {
      getUserMedia: async () => {
        const err = new Error('Permission denied');
        err.name = 'NotAllowedError';
        throw err;
      }
    }
  });
  const ok = await h.controller.startSession();
  assert.equal(ok, false);
  assert.equal(h.controller.state, 'error');
  assert.ok(h.events.some((e) => e.event === 'VOICE_ERROR' && e.meta?.stage === 'mic'));
});

test('12. Session termination stops mic and clean restart works', async () => {
  const h = createHarness();
  await h.controller.startSession();
  const firstTrack = h.fakeStream.track;
  h.controller.endSession();
  assert.equal(firstTrack.stopped, true);
  assert.equal(h.controller.state, 'idle');
  assert.ok(h.events.some((e) => e.event === 'MIC_STOPPED'));

  const ok = await h.controller.startSession();
  assert.equal(ok, true);
  assert.equal(h.controller.state, 'listening');
  h.controller.endSession();
});

test('Bonus: Diagnostics redacts API keys and phone numbers', () => {
  const captured = [];
  const diag = new VoiceDiagnostics({ enabled: false, sink: (e) => captured.push(e) });
  diag.log('VOICE_ERROR', 'sess-1', 'req-1', {
    apiKey: 'sk_1234567890abcdef',
    message: 'Call 01715900807 with key AIzaSySecretKey12345'
  });
  assert.equal(captured[0].meta.apiKey, '[REDACTED]');
  assert.ok(!JSON.stringify(captured[0]).includes('01715900807'));
  assert.ok(!JSON.stringify(captured[0]).includes('AIzaSySecretKey12345'));
});

test('Bonus: Deepgram never sends duplicate audio chunk seq or empty transcripts', async () => {
  const h = createHarness();
  await h.controller.startSession();
  const ws = FakeWebSocket.instances[0];
  const pcm = new Uint8Array([1, 2, 3, 4]);
  assert.equal(h.deepgram.sendAudioChunk(pcm, 1), true);
  assert.equal(h.deepgram.sendAudioChunk(pcm, 1), false);
  assert.equal(ws.sent.length, 1);
  assert.equal(h.deepgram.flushUtterance('manual'), null);
  h.controller.endSession();
});

test('15. PCM pipeline downsamples 48kHz Float32 to 16kHz signed Int16 mono accurately', async () => {
  const { float32ToPcm16k, computeRms } = await import('../docs/voice/pcmProcessor.js');
  const src = new Float32Array(4800); // 100ms @ 48kHz
  for (let i = 0; i < src.length; i++) {
    src[i] = Math.sin((2 * Math.PI * 440 * i) / 48000) * 0.5;
  }
  const pcm = float32ToPcm16k(src, 48000);
  assert.equal(pcm.length, 1600); // 100ms @ 16kHz
  assert.ok(pcm instanceof Int16Array);
  let maxAbs = 0;
  for (let i = 0; i < pcm.length; i++) {
    assert.ok(pcm[i] >= -32768 && pcm[i] <= 32767);
    if (Math.abs(pcm[i]) > maxAbs) maxAbs = Math.abs(pcm[i]);
  }
  assert.ok(maxAbs > 10000 && maxAbs < 20000, `expected amplitude ~16383, got ${maxAbs}`);
  assert.ok(computeRms(src) > 0.3);
});

test('16. Integration: attachMicToDeepgram streams actual PCM buffers to DeepgramService.sendAudioChunk', async () => {
  const { attachMicToDeepgram } = await import('../docs/voice/pcmProcessor.js');
  const h = createHarness();
  await h.controller.startSession();
  const ws = FakeWebSocket.instances[0];
  let capturedHandler = null;
  const fakeAudioCtx = {
    sampleRate: 48000,
    state: 'running',
    resume: async () => {},
    close: async () => {},
    destination: {},
    createMediaStreamSource: () => ({ connect() {}, disconnect() {} }),
    createBiquadFilter: () => ({ type: '', frequency: { value: 0 }, connect() {}, disconnect() {} }),
    createGain: () => ({ gain: { value: 1 }, connect() {}, disconnect() {} }),
    createScriptProcessor: () => ({
      connect() {},
      disconnect() {},
      set onaudioprocess(fn) { capturedHandler = fn; },
      get onaudioprocess() { return capturedHandler; }
    })
  };
  const detach = attachMicToDeepgram(h.fakeStream, h.deepgram, {
    noiseFilter: true,
    audioContext: fakeAudioCtx
  });
  const loud = new Float32Array(4096);
  for (let i = 0; i < loud.length; i++) loud[i] = Math.sin(i * 0.1) * 0.4;
  capturedHandler({ inputBuffer: { getChannelData: () => loud } });
  assert.equal(ws.sent.length, 1);
  assert.ok(ws.sent[0] instanceof ArrayBuffer);
  assert.equal(ws.sent[0].byteLength, Math.round(4096 / 3) * 2); // 16-bit mono @ 16kHz
  detach();
  h.controller.endSession();
});
