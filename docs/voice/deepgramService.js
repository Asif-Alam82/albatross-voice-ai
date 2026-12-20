// @ts-check
/**
 * Dedicated Deepgram Streaming STT Service.
 * - Managed WebSocket lifecycle (open, close, error, bounded reconnect)
 * - Streams PCM audio without duplicate chunks
 * - Enables interim_results, speech_final, and utterance_end_ms
 * - Accumulates transcript segments cleanly
 * - Never submits empty or duplicate utterances
 * - Keeps permanent DEEPGRAM_API_KEY strictly on the server via /api/deepgram-token
 */

/**
 * @typedef {{
 *   tokenUrl: string;
 *   diagnostics?: import('./diagnostics.js').VoiceDiagnostics;
 *   fetchImpl?: typeof fetch;
 *   WebSocketImpl?: typeof WebSocket;
 *   onInterim?: (text: string) => void;
 *   onFinal?: (text: string) => void;
 *   onSpeechStart?: () => void;
 *   onStatus?: (status: 'connecting' | 'connected' | 'reconnecting' | 'disconnected' | 'error', detail?: string) => void;
 *   isNoiseOnly?: (text: string) => boolean;
 *   isEcho?: (text: string) => boolean;
 *   maxReconnectAttempts?: number;
 *   minConfidence?: number;
 * }} DeepgramServiceOptions
 */

/**
 * Deduplicate consecutive identical words produced across mobile interim/final chunks.
 * @param {string} text
 * @returns {string}
 */
export function dedupeWords(text) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  /** @type {string[]} */
  const out = [];
  for (const w of words) {
    const prev = out[out.length - 1];
    if (prev && prev.toLowerCase() === w.toLowerCase()) continue;
    out.push(w);
  }
  return out.join(' ');
}

/**
 * Merge transcript segments cleanly without cumulative repeats.
 * @param {string} a
 * @param {string} b
 * @returns {string}
 */
export function mergeTranscript(a, b) {
  const left = (a || '').trim();
  const right = (b || '').trim();
  if (!left) return dedupeWords(right);
  if (!right) return dedupeWords(left);
  if (right.startsWith(left)) return dedupeWords(right);
  if (left.endsWith(right)) return dedupeWords(left);
  return dedupeWords(`${left} ${right}`);
}

export class DeepgramService {
  /**
   * @param {DeepgramServiceOptions} opts
   */
  constructor(opts) {
    this.tokenUrl = opts.tokenUrl;
    this.diagnostics = opts.diagnostics || null;
    this.fetchImpl = opts.fetchImpl || (typeof fetch !== 'undefined' ? fetch.bind(globalThis) : undefined);
    this.WebSocketImpl = opts.WebSocketImpl || (typeof WebSocket !== 'undefined' ? WebSocket : undefined);
    this.onInterim = opts.onInterim || null;
    this.onFinal = opts.onFinal || null;
    this.onSpeechStart = opts.onSpeechStart || null;
    this.onStatus = opts.onStatus || null;
    this.isNoiseOnly = opts.isNoiseOnly || (() => false);
    this.isEcho = opts.isEcho || (() => false);
    this.maxReconnectAttempts = opts.maxReconnectAttempts ?? 3;
    this.minConfidence = opts.minConfidence ?? 0.42;

    /** @type {WebSocket | null} */
    this.ws = null;
    this.sessionId = 'no-session';
    this.language = 'multi';
    this.model = 'nova-3';
    this.closedIntentionally = true;
    this.reconnectAttempts = 0;
    /** @type {ReturnType<typeof setTimeout> | null} */
    this.reconnectTimer = null;
    this.accumulated = '';
    this.lastInterim = '';
    this.lastSubmitted = '';
    this.lastSubmittedAt = 0;
    this.lastChunkSeq = -1;
    /** @type {ReturnType<typeof setTimeout> | null} */
    this.silenceFallbackTimer = null;
  }

  /**
   * @param {string} sessionId
   * @param {{ model?: string; language?: string }} [config]
   */
  async connect(sessionId, config = {}) {
    this.sessionId = sessionId;
    this.model = config.model || this.model;
    this.language = config.language || this.language;
    this.closedIntentionally = false;
    this.reconnectAttempts = 0;
    this.resetTurnBuffers();
    await this._openSocket();
  }

  resetTurnBuffers() {
    this.accumulated = '';
    this.lastInterim = '';
    if (this.silenceFallbackTimer) {
      clearTimeout(this.silenceFallbackTimer);
      this.silenceFallbackTimer = null;
    }
  }

  async _openSocket() {
    if (this.closedIntentionally) return;
    if (!this.fetchImpl || !this.WebSocketImpl) {
      throw new Error('WebSocket or fetch unavailable');
    }

    this.onStatus?.(this.reconnectAttempts > 0 ? 'reconnecting' : 'connecting');

    const tr = await this.fetchImpl(this.tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: this.model, language: this.language }),
      cache: 'no-store'
    });
    if (!tr.ok) {
      throw new Error(`Deepgram token HTTP ${tr.status}`);
    }
    const tokenData = await tr.json();
    const token = tokenData?.token;
    if (!token) throw new Error('Deepgram token missing');
    if (this.closedIntentionally) return;

    const params = new URLSearchParams({
      encoding: 'linear16',
      sample_rate: '16000',
      channels: '1',
      model: tokenData.model || this.model,
      language: tokenData.language || this.language,
      interim_results: 'true',
      endpointing: '450',
      utterance_end_ms: '1000',
      smart_format: 'true',
      vad_events: 'true'
    });

    const wsUrl = `wss://api.deepgram.com/v1/listen?${params.toString()}`;
    const ws = new this.WebSocketImpl(wsUrl, ['bearer', token]);
    this.ws = ws;

    await new Promise((resolve, reject) => {
      let settled = false;
      const done = (ok, err) => {
        if (settled) return;
        settled = true;
        if (ok) resolve(undefined);
        else reject(err);
      };

      const onOpen = () => {
        if (this.ws !== ws) return done(false, new Error('stale-socket'));
        this.reconnectAttempts = 0;
        this.diagnostics?.log('DEEPGRAM_CONNECTED', this.sessionId, null, {
          model: tokenData.model || this.model,
          language: tokenData.language || this.language
        });
        this.onStatus?.('connected');
        done(true);
      };

      const onMessage = (/** @type {{ data: string }} */ ev) => {
        if (this.ws !== ws || this.closedIntentionally) return;
        this.handleMessage(ev.data);
      };

      const onError = () => {
        if (this.ws !== ws) return;
        this.diagnostics?.log('VOICE_ERROR', this.sessionId, null, { stage: 'deepgram', message: 'WebSocket error' });
        this.onStatus?.('error', 'Deepgram connection error');
        done(false, new Error('Deepgram WebSocket error'));
      };

      const onClose = (/** @type {{ code?: number; reason?: string }} */ ev) => {
        if (this.ws !== ws) return;
        this.ws = null;
        this.diagnostics?.log('DEEPGRAM_DISCONNECTED', this.sessionId, null, {
          code: ev?.code ?? 1000,
          intentional: this.closedIntentionally
        });
        this.onStatus?.('disconnected', ev?.reason || '');
        if (!this.closedIntentionally) {
          this._scheduleReconnect();
        }
        done(false, new Error(`Deepgram closed (${ev?.code ?? 0})`));
      };

      if (typeof ws.addEventListener === 'function') {
        ws.addEventListener('open', onOpen);
        ws.addEventListener('message', onMessage);
        ws.addEventListener('error', onError);
        ws.addEventListener('close', onClose);
      } else {
        ws.onopen = onOpen;
        ws.onmessage = onMessage;
        ws.onerror = onError;
        ws.onclose = onClose;
      }
    });
  }

  _scheduleReconnect() {
    if (this.closedIntentionally || this.reconnectTimer) return;
    if (this.reconnectAttempts >= this.maxReconnectAttempts) {
      this.diagnostics?.log('VOICE_ERROR', this.sessionId, null, {
        stage: 'deepgram',
        message: 'Max reconnect attempts reached'
      });
      this.onStatus?.('error', 'Deepgram reconnect exhausted');
      return;
    }
    this.reconnectAttempts++;
    const delayMs = Math.min(4000, 500 * Math.pow(2, this.reconnectAttempts - 1));
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this._openSocket().catch((err) => {
        this.diagnostics?.log('VOICE_ERROR', this.sessionId, null, {
          stage: 'deepgram-reconnect',
          message: err?.message || String(err)
        });
        if (!this.closedIntentionally) this._scheduleReconnect();
      });
    }, delayMs);
  }

  /**
   * Streams one PCM audio buffer without sending duplicate chunks.
   * @param {ArrayBuffer | ArrayBufferView} buffer
   * @param {number} [seq]
   * @returns {boolean}
   */
  sendAudioChunk(buffer, seq) {
    if (!this.ws || this.ws.readyState !== 1 || this.closedIntentionally) return false;
    if (typeof seq === 'number') {
      if (seq <= this.lastChunkSeq) return false;
      this.lastChunkSeq = seq;
    }
    this.ws.send(buffer);
    return true;
  }

  /**
   * Handles incoming Deepgram JSON message payloads.
   * Public for deterministic unit testing.
   * @param {string} raw
   */
  handleMessage(raw) {
    /** @type {any} */
    let msg;
    try {
      msg = typeof raw === 'string' ? JSON.parse(raw) : raw;
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'SpeechStarted') {
      this.onSpeechStart?.();
      return;
    }

    if (msg.type === 'UtteranceEnd') {
      this.flushUtterance('utterance_end');
      return;
    }

    if (msg.type !== 'Results') return;
    const alt = msg.channel?.alternatives?.[0];
    if (!alt) return;
    const text = String(alt.transcript || '').trim();
    const confidence = typeof alt.confidence === 'number' ? alt.confidence : 0;

    if (!text || this.isNoiseOnly(text)) return;
    if (msg.is_final && confidence > 0 && confidence < this.minConfidence) return;
    if (this.isEcho(text)) return;

    if (msg.is_final) {
      this.accumulated = mergeTranscript(this.accumulated, text);
      this.lastInterim = '';
    } else {
      this.lastInterim = dedupeWords(text);
    }

    const preview = mergeTranscript(this.accumulated, this.lastInterim);
    if (preview) {
      this.diagnostics?.log('TRANSCRIPT_INTERIM', this.sessionId, null, {
        length: preview.length,
        isFinalSegment: Boolean(msg.is_final)
      });
      this.onInterim?.(preview);
    }

    if (msg.speech_final) {
      this.flushUtterance('speech_final');
    } else {
      // Safety timer for long pauses where UtteranceEnd is delayed
      if (this.silenceFallbackTimer) clearTimeout(this.silenceFallbackTimer);
      this.silenceFallbackTimer = setTimeout(() => {
        this.flushUtterance('silence_timeout');
      }, 1600);
    }
  }

  /**
   * Emits the accumulated complete utterance once, preventing empty or duplicate submissions.
   * @param {string} [trigger]
   * @returns {string | null}
   */
  flushUtterance(trigger = 'manual') {
    if (this.silenceFallbackTimer) {
      clearTimeout(this.silenceFallbackTimer);
      this.silenceFallbackTimer = null;
    }
    const finalText = mergeTranscript(this.accumulated, this.lastInterim).trim();
    this.accumulated = '';
    this.lastInterim = '';
    if (!finalText || this.isNoiseOnly(finalText)) return null;

    const now = Date.now();
    const normalized = finalText.toLowerCase();
    // Prevent duplicate submission of the exact same utterance within 2.5 seconds
    if (normalized === this.lastSubmitted && now - this.lastSubmittedAt < 2500) {
      return null;
    }
    this.lastSubmitted = normalized;
    this.lastSubmittedAt = now;

    this.diagnostics?.log('TRANSCRIPT_FINAL', this.sessionId, null, {
      trigger,
      length: finalText.length
    });
    this.onFinal?.(finalText);
    return finalText;
  }

  disconnect() {
    this.closedIntentionally = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.resetTurnBuffers();
    this.lastChunkSeq = -1;
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      try { ws.close(1000, 'session-end'); } catch {}
    }
  }
}
