// @ts-check
/**
 * Centralized Conversation Controller & VoiceState machine.
 *
 * Allowed states:
 *   'idle' | 'connecting' | 'listening' | 'processing' | 'speaking' | 'error'
 *
 * Guarantees:
 * - Single state transition controller
 * - Never allows simultaneous Gemini requests for the same utterance
 * - Never allows multiple TTS playback streams for the same response
 * - Never gets stuck in 'processing'
 * - Always returns to 'listening' after TTS ends (while session is active)
 * - Uses AbortController to cancel outdated requests on interruption
 * - Maintains one MicrophoneManager session across the entire conversation
 */

import { createId } from './diagnostics.js';

/** @typedef {'idle' | 'connecting' | 'listening' | 'processing' | 'speaking' | 'error'} VoiceState */

/** @type {Record<VoiceState, VoiceState[]>} */
const ALLOWED_TRANSITIONS = {
  idle: ['connecting', 'error'],
  connecting: ['listening', 'speaking', 'error', 'idle'],
  listening: ['processing', 'speaking', 'error', 'idle', 'connecting'],
  processing: ['speaking', 'listening', 'error', 'idle'],
  speaking: ['listening', 'processing', 'error', 'idle'],
  error: ['idle', 'connecting', 'listening']
};

export class ConversationController {
  /**
   * @param {{
   *   micManager: import('./micManager.js').MicrophoneManager;
   *   deepgram: import('./deepgramService.js').DeepgramService;
   *   gemini: import('./geminiService.js').GeminiService;
   *   audioPlayer: import('./audioPlayer.js').AudioPlaybackManager;
   *   diagnostics: import('./diagnostics.js').VoiceDiagnostics;
   *   ttsUrlBuilder: (text: string, lang: 'bn' | 'en', emotion: string) => string;
   *   fallbackResponder?: (text: string) => Promise<{ reply: string; language: 'bn' | 'en'; emotion: string }>;
   *   onStateChange?: (state: VoiceState, prev: VoiceState, detail?: string) => void;
   *   onMessage?: (role: 'user' | 'assistant', text: string, lang: 'bn' | 'en') => void;
   *   getContext?: () => { preferredLang?: string; availabilityContext?: Record<string, unknown> | null; draft?: Record<string, unknown> | null };
   * }} opts
   */
  constructor(opts) {
    this.micManager = opts.micManager;
    this.deepgram = opts.deepgram;
    this.gemini = opts.gemini;
    this.audioPlayer = opts.audioPlayer;
    this.diagnostics = opts.diagnostics;
    this.ttsUrlBuilder = opts.ttsUrlBuilder;
    this.fallbackResponder = opts.fallbackResponder || null;
    this.onStateChange = opts.onStateChange || null;
    this.onMessage = opts.onMessage || null;
    this.getContext = opts.getContext || (() => ({}));

    /** @type {VoiceState} */
    this.state = 'idle';
    this.sessionId = 'no-session';
    this.sessionActive = false;
    /** @type {AbortController | null} */
    this.activeRequestAbort = null;
    /** @type {string | null} */
    this.activeRequestId = null;
    this.lastUtteranceText = '';
    this.lastUtteranceAt = 0;
    this.activeSpokenText = '';
  }

  /**
   * Single controlled state transition gateway.
   * @param {VoiceState} next
   * @param {string} [detail]
   * @returns {boolean}
   */
  transition(next, detail) {
    const prev = this.state;
    if (prev === next) return true;
    const allowed = ALLOWED_TRANSITIONS[prev] || [];
    if (!allowed.includes(next)) {
      this.diagnostics.log('VOICE_ERROR', this.sessionId, this.activeRequestId, {
        stage: 'state-transition',
        message: `Blocked invalid transition ${prev} -> ${next}`
      });
      return false;
    }
    this.state = next;
    this.diagnostics.log('VOICE_STATE_CHANGED', this.sessionId, this.activeRequestId, {
      from: prev,
      to: next,
      detail: detail || ''
    });
    this.onStateChange?.(next, prev, detail);
    return true;
  }

  /**
   * Starts a new voice session with ONE microphone capture session.
   * @param {{ model?: string; language?: string }} [config]
   * @returns {Promise<boolean>}
   */
  async startSession(config = {}) {
    if (this.sessionActive) {
      return true;
    }
    this.sessionId = createId('sess');
    this.sessionActive = true;
    this.lastUtteranceText = '';
    this.lastUtteranceAt = 0;
    this.gemini.resetHistory();
    this.transition('connecting', 'Starting voice session');

    try {
      await this.micManager.start(this.sessionId);
      await this.deepgram.connect(this.sessionId, config);
      if (!this.sessionActive) {
        this.endSession('cancelled-during-connect');
        return false;
      }
      this.transition('listening', 'Listening');
      return true;
    } catch (rawErr) {
      const err = rawErr instanceof Error ? rawErr : new Error(String(rawErr));
      const msg = /** @type {any} */ (err).friendlyMessage || err.message;
      this.diagnostics.log('VOICE_ERROR', this.sessionId, null, { stage: 'start-session', message: msg });
      this.sessionActive = false;
      this.deepgram.disconnect();
      this.micManager.stop('start-failed');
      this.transition('error', msg);
      return false;
    }
  }

  /**
   * Speaks an initial greeting without restarting or duplicating the microphone session.
   * @param {string} text
   * @param {'bn' | 'en'} lang
   * @param {string} [emotion]
   */
  async speakGreeting(text, lang = 'bn', emotion = 'warm') {
    if (!this.sessionActive) return;
    const reqId = createId('greet');
    this.activeRequestId = reqId;
    this.activeSpokenText = text;
    this.onMessage?.('assistant', text, lang);
    this.transition('speaking', 'Greeting');
    try {
      await this.audioPlayer.play({
        url: this.ttsUrlBuilder(text, lang, emotion),
        sessionId: this.sessionId,
        requestId: reqId,
        lang,
        emotion,
        text
      });
    } catch (rawErr) {
      const err = rawErr instanceof Error ? rawErr : new Error(String(rawErr));
      this.diagnostics.log('VOICE_ERROR', this.sessionId, reqId, { stage: 'greeting-tts', message: err.message });
    } finally {
      this.activeSpokenText = '';
      if (this.activeRequestId === reqId) this.activeRequestId = null;
      if (this.sessionActive) this.transition('listening', 'Listening');
    }
  }

  /**
   * Immediately interrupts any active Gemini request or TTS playback.
   * Keeps the single microphone stream open and transitions to listening.
   * @param {string} [reason]
   */
  interrupt(reason = 'user-barge-in') {
    if (this.state !== 'speaking' && this.state !== 'processing') return;
    const reqId = this.activeRequestId;
    if (this.activeRequestAbort && !this.activeRequestAbort.signal.aborted) {
      this.activeRequestAbort.abort();
    }
    this.activeRequestAbort = null;
    this.audioPlayer.stop(reason, this.sessionId);
    this.activeSpokenText = '';
    this.diagnostics.log('USER_INTERRUPTION', this.sessionId, reqId, { reason });
    this.activeRequestId = null;
    if (this.sessionActive) {
      this.transition('listening', 'Interrupted — listening');
    }
  }

  /**
   * Handles a single finalized guest utterance end-to-end.
   * @param {string} rawText
   * @returns {Promise<void>}
   */
  async handleFinalTranscript(rawText) {
    if (!this.sessionActive) return;
    const text = String(rawText || '').trim();
    if (!text) return;

    const now = Date.now();
    const norm = text.toLowerCase();
    // Guard against duplicate submission of the same utterance
    if (norm === this.lastUtteranceText && now - this.lastUtteranceAt < 2500) {
      return;
    }

    // If user spoke while assistant was speaking/processing, interrupt previous turn cleanly
    if (this.state === 'speaking' || this.state === 'processing') {
      this.interrupt('new-utterance');
    }

    this.lastUtteranceText = norm;
    this.lastUtteranceAt = now;

    const reqId = createId('req');
    const abort = new AbortController();
    this.activeRequestId = reqId;
    this.activeRequestAbort = abort;

    const guessedLang = /[\u0980-\u09FF]/.test(text) ? 'bn' : 'en';
    this.onMessage?.('user', text, guessedLang);
    this.transition('processing', 'Thinking');

    /** @type {{ reply: string; language: 'bn' | 'en'; emotion: string } | null} */
    let response = null;
    try {
      const ctx = this.getContext();
      try {
        response = await this.gemini.sendMessage({
          sessionId: this.sessionId,
          requestId: reqId,
          transcript: text,
          preferredLang: ctx.preferredLang,
          availabilityContext: ctx.availabilityContext,
          draft: ctx.draft,
          signal: abort.signal
        });
      } catch (rawErr) {
        if (abort.signal.aborted) return;
        if (this.fallbackResponder) {
          response = await this.fallbackResponder(text);
        } else {
          throw rawErr;
        }
      }

      if (abort.signal.aborted || !this.sessionActive || this.activeRequestId !== reqId) {
        return;
      }

      this.onMessage?.('assistant', response.reply, response.language);
      this.activeSpokenText = response.reply;
      this.transition('speaking', 'Speaking');

      try {
        await this.audioPlayer.play({
          url: this.ttsUrlBuilder(response.reply, response.language, response.emotion),
          sessionId: this.sessionId,
          requestId: reqId,
          lang: response.language,
          emotion: response.emotion,
          text: response.reply
        });
      } catch (ttsErr) {
        // TTS failure must NEVER break the conversation or leave state stuck
        const err = ttsErr instanceof Error ? ttsErr : new Error(String(ttsErr));
        this.diagnostics.log('VOICE_ERROR', this.sessionId, reqId, {
          stage: 'tts-fallback',
          message: err.message
        });
      }
    } catch (rawErr) {
      if (abort.signal.aborted) return;
      const err = rawErr instanceof Error ? rawErr : new Error(String(rawErr));
      this.diagnostics.log('VOICE_ERROR', this.sessionId, reqId, {
        stage: 'turn',
        message: err.message
      });
    } finally {
      this.activeSpokenText = '';
      if (this.activeRequestId === reqId) {
        this.activeRequestId = null;
        this.activeRequestAbort = null;
        if (this.sessionActive) {
          // Always return cleanly to listening — never stay stuck in processing/speaking
          this.transition('listening', 'Listening');
        }
      }
    }
  }

  /**
   * Ends the active conversation session and cleans up all resources.
   * @param {string} [reason]
   */
  endSession(reason = 'user-ended') {
    this.sessionActive = false;
    if (this.activeRequestAbort && !this.activeRequestAbort.signal.aborted) {
      this.activeRequestAbort.abort();
    }
    this.activeRequestAbort = null;
    this.activeRequestId = null;
    this.activeSpokenText = '';
    this.audioPlayer.stop(reason, this.sessionId);
    this.deepgram.disconnect();
    this.micManager.stop(reason);
    if (this.state !== 'idle') {
      this.transition('idle', reason);
    }
  }
}
