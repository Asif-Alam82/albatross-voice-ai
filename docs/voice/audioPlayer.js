// @ts-check
/**
 * Dedicated Audio Playback Manager.
 * - Guarantees at most one active TTS playback stream per response
 * - Cancels in-flight TTS requests via AbortController on interruption
 * - Tracks playback completion and errors cleanly
 * - Supports custom adapter for testing and streaming audio elements
 */

/**
 * @typedef {{
 *   url: string;
 *   requestId: string;
 *   sessionId: string;
 *   signal: AbortSignal;
 *   emotion?: string;
 *   lang?: 'bn' | 'en';
 *   text?: string;
 * }} PlaybackRequest
 */

export class AudioPlaybackManager {
  /**
   * @param {{
   *   diagnostics?: import('./diagnostics.js').VoiceDiagnostics;
   *   playAdapter?: (req: PlaybackRequest) => Promise<void>;
   *   onStart?: (requestId: string) => void;
   *   onEnd?: (requestId: string, interrupted: boolean) => void;
   * }} [opts]
   */
  constructor(opts = {}) {
    this.diagnostics = opts.diagnostics || null;
    this.playAdapter = opts.playAdapter || null;
    this.onStart = opts.onStart || null;
    this.onEnd = opts.onEnd || null;
    /** @type {AbortController | null} */
    this.activeAbort = null;
    /** @type {string | null} */
    this.activeRequestId = null;
    /** @type {HTMLAudioElement | null} */
    this.activeAudio = null;
    this.activeUrlToRevoke = null;
  }

  isPlaying() {
    return this.activeRequestId !== null;
  }

  /**
   * Plays a single TTS response. Cancels any prior active playback immediately
   * so two streams can never overlap.
   * @param {{ url: string; sessionId: string; requestId: string; emotion?: string; lang?: 'bn' | 'en'; text?: string }} params
   * @returns {Promise<{ interrupted: boolean }>}
   */
  async play(params) {
    // Prevent duplicate playback for the same requestId
    if (this.activeRequestId === params.requestId) {
      return { interrupted: false };
    }
    if (this.activeRequestId) {
      this.stop('replaced', params.sessionId);
    }

    const abort = new AbortController();
    this.activeAbort = abort;
    this.activeRequestId = params.requestId;

    this.diagnostics?.log('ELEVENLABS_REQUEST_STARTED', params.sessionId, params.requestId, {
      lang: params.lang || 'en',
      emotion: params.emotion || 'warm'
    });

    try {
      this.diagnostics?.log('AUDIO_PLAYBACK_STARTED', params.sessionId, params.requestId, {
        lang: params.lang || 'en'
      });
      this.onStart?.(params.requestId);

      if (this.playAdapter) {
        await this.playAdapter({ ...params, signal: abort.signal });
      } else {
        await this._playHtmlAudio(params.url, abort.signal);
      }

      const interrupted = abort.signal.aborted;
      this._finish(params.sessionId, params.requestId, interrupted);
      return { interrupted };
    } catch (rawErr) {
      if (abort.signal.aborted) {
        this._finish(params.sessionId, params.requestId, true);
        return { interrupted: true };
      }
      const err = rawErr instanceof Error ? rawErr : new Error(String(rawErr));
      this.diagnostics?.log('VOICE_ERROR', params.sessionId, params.requestId, {
        stage: 'tts-playback',
        message: err.message
      });
      this._finish(params.sessionId, params.requestId, false);
      throw err;
    }
  }

  /**
   * @param {string} url
   * @param {AbortSignal} signal
   */
  async _playHtmlAudio(url, signal) {
    const res = await fetch(url, { signal, cache: 'no-store' });
    if (!res.ok) {
      throw new Error(`TTS HTTP ${res.status}`);
    }
    const blob = await res.blob();
    if (signal.aborted) return;

    const objectUrl = URL.createObjectURL(blob);
    this.activeUrlToRevoke = objectUrl;
    const audio = new Audio(objectUrl);
    audio.preload = 'auto';
    this.activeAudio = audio;

    await new Promise((resolve, reject) => {
      const cleanup = () => {
        signal.removeEventListener('abort', onAbort);
        audio.onended = null;
        audio.onerror = null;
      };
      const onAbort = () => {
        cleanup();
        try { audio.pause(); audio.currentTime = 0; } catch {}
        resolve(undefined);
      };
      if (signal.aborted) return onAbort();
      signal.addEventListener('abort', onAbort, { once: true });
      audio.onended = () => { cleanup(); resolve(undefined); };
      audio.onerror = () => { cleanup(); reject(new Error('Audio element playback error')); };
      const p = audio.play();
      if (p && typeof p.catch === 'function') {
        p.catch((err) => { cleanup(); reject(err); });
      }
    });
  }

  /**
   * Stops active playback and aborts any in-flight TTS request immediately.
   * @param {string} [reason]
   * @param {string} [sessionId]
   */
  stop(reason = 'interrupted', sessionId = 'no-session') {
    const reqId = this.activeRequestId;
    if (this.activeAbort && !this.activeAbort.signal.aborted) {
      this.activeAbort.abort();
    }
    if (this.activeAudio) {
      try {
        this.activeAudio.pause();
        this.activeAudio.currentTime = 0;
        this.activeAudio.src = '';
      } catch {}
      this.activeAudio = null;
    }
    if (this.activeUrlToRevoke) {
      try { URL.revokeObjectURL(this.activeUrlToRevoke); } catch {}
      this.activeUrlToRevoke = null;
    }
    if (reqId) {
      this.diagnostics?.log('USER_INTERRUPTION', sessionId, reqId, { reason });
      this._finish(sessionId, reqId, true);
    }
  }

  /**
   * @param {string} sessionId
   * @param {string} requestId
   * @param {boolean} interrupted
   */
  _finish(sessionId, requestId, interrupted) {
    if (this.activeRequestId !== requestId) return;
    this.activeAbort = null;
    this.activeRequestId = null;
    if (this.activeAudio) {
      this.activeAudio = null;
    }
    if (this.activeUrlToRevoke) {
      try { URL.revokeObjectURL(this.activeUrlToRevoke); } catch {}
      this.activeUrlToRevoke = null;
    }
    this.diagnostics?.log('AUDIO_PLAYBACK_ENDED', sessionId, requestId, { interrupted });
    this.onEnd?.(requestId, interrupted);
  }
}
