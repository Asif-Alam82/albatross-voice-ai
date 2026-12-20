// @ts-check
/**
 * Centralized Gemini Conversation Engine (client adapter to server-side /api/chat).
 * - Maintains conversation history
 * - Uses only the latest finalized transcript
 * - Prevents duplicate submissions
 * - Handles API timeouts, empty responses, and malformed responses
 * - Retries safely only once on transient network/5xx errors
 * - Keeps GEMINI_API_KEY strictly on the server
 */

/**
 * @typedef {{ role: 'user' | 'assistant'; text: string; lang?: 'bn' | 'en' }} HistoryMessage
 */

/**
 * @typedef {{
 *   reply: string;
 *   language: 'bn' | 'en';
 *   emotion: 'warm' | 'happy' | 'excited' | 'caring' | 'sorry';
 * }} GeminiReply
 */

export class GeminiService {
  /**
   * @param {{
   *   endpoint: string;
   *   diagnostics?: import('./diagnostics.js').VoiceDiagnostics;
   *   fetchImpl?: typeof fetch;
   *   timeoutMs?: number;
   *   maxHistory?: number;
   * }} opts
   */
  constructor(opts) {
    this.endpoint = opts.endpoint;
    this.diagnostics = opts.diagnostics || null;
    this.fetchImpl = opts.fetchImpl || (typeof fetch !== 'undefined' ? fetch.bind(globalThis) : undefined);
    this.timeoutMs = opts.timeoutMs ?? 12000;
    this.maxHistory = opts.maxHistory ?? 12;
    /** @type {HistoryMessage[]} */
    this.history = [];
    /** @type {Set<string>} */
    this.inFlightKeys = new Set();
  }

  resetHistory() {
    this.history = [];
    this.inFlightKeys.clear();
  }

  /**
   * @param {HistoryMessage} msg
   */
  pushHistory(msg) {
    if (!msg.text || !msg.text.trim()) return;
    this.history.push({ role: msg.role, text: msg.text.trim(), lang: msg.lang });
    if (this.history.length > this.maxHistory) {
      this.history = this.history.slice(-this.maxHistory);
    }
  }

  /**
   * Sends a finalized guest utterance to server-side Gemini (/api/chat).
   * @param {{
   *   sessionId: string;
   *   requestId: string;
   *   transcript: string;
   *   preferredLang?: string;
   *   availabilityContext?: Record<string, unknown> | null;
   *   draft?: Record<string, unknown> | null;
   *   signal?: AbortSignal;
   * }} params
   * @returns {Promise<GeminiReply>}
   */
  async sendMessage(params) {
    const transcript = String(params.transcript || '').trim();
    if (!transcript) {
      throw new Error('Empty transcript cannot be sent to Gemini');
    }
    if (!this.fetchImpl) {
      throw new Error('fetch unavailable');
    }

    const dedupeKey = `${params.sessionId}:${transcript.toLowerCase()}`;
    if (this.inFlightKeys.has(dedupeKey)) {
      throw Object.assign(new Error('Duplicate Gemini request suppressed'), { code: 'DUPLICATE_REQUEST' });
    }
    this.inFlightKeys.add(dedupeKey);

    this.diagnostics?.log('GEMINI_REQUEST_STARTED', params.sessionId, params.requestId, {
      transcriptLength: transcript.length,
      historyCount: this.history.length
    });

    const maxAttempts = 2; // 1 initial attempt + 1 safe retry on transient 5xx/network error
    try {
      let lastErr = null;
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        if (params.signal?.aborted) {
          throw Object.assign(new Error('Request aborted'), { name: 'AbortError' });
        }
        const timeoutAbort = new AbortController();
        const timer = setTimeout(() => timeoutAbort.abort(), this.timeoutMs);
        const onParentAbort = () => timeoutAbort.abort();
        params.signal?.addEventListener('abort', onParentAbort, { once: true });

        try {
          const res = await this.fetchImpl(this.endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: timeoutAbort.signal,
            body: JSON.stringify({
              message: transcript,
              preferredLang: params.preferredLang || 'auto',
              history: this.history.slice(-this.maxHistory),
              availabilityContext: params.availabilityContext || null,
              draft: params.draft || null
            })
          });

          if (!res.ok) {
            const isTransient = res.status >= 500 && res.status <= 504;
            const err = Object.assign(new Error(`Gemini API HTTP ${res.status}`), {
              status: res.status,
              transient: isTransient
            });
            if (isTransient && attempt < maxAttempts) {
              lastErr = err;
              continue;
            }
            throw err;
          }

          let data;
          try {
            data = await res.json();
          } catch {
            throw new Error('Malformed JSON response from Gemini endpoint');
          }

          const reply = typeof data?.reply === 'string' ? data.reply.trim() : '';
          if (!reply) {
            throw new Error('Empty reply from Gemini endpoint');
          }

          const language = data.language === 'bn' ? 'bn' : 'en';
          const allowedEmotions = ['warm', 'happy', 'excited', 'caring', 'sorry'];
          const emotion = allowedEmotions.includes(data.emotion) ? data.emotion : 'warm';

          this.pushHistory({ role: 'user', text: transcript, lang: language });
          this.pushHistory({ role: 'assistant', text: reply, lang: language });

          this.diagnostics?.log('GEMINI_RESPONSE_RECEIVED', params.sessionId, params.requestId, {
            language,
            emotion,
            replyLength: reply.length
          });
          return { reply, language, emotion };
        } catch (rawErr) {
          const err = rawErr instanceof Error ? rawErr : new Error(String(rawErr));
          if (params.signal?.aborted) {
            throw Object.assign(new Error('Request aborted'), { name: 'AbortError' });
          }
          if (err.name === 'AbortError') {
            lastErr = Object.assign(new Error('Gemini request timed out'), { name: 'TimeoutError' });
            throw lastErr;
          }
          const transient = /** @type {any} */ (err).transient !== false && !(/** @type {any} */ (err).status >= 400 && /** @type {any} */ (err).status < 500);
          if (transient && attempt < maxAttempts && !/Malformed|Empty/.test(err.message)) {
            lastErr = err;
            continue;
          }
          lastErr = err;
          throw err;
        } finally {
          clearTimeout(timer);
          params.signal?.removeEventListener('abort', onParentAbort);
        }
      }
      throw lastErr || new Error('Gemini request failed');
    } catch (rawErr) {
      const err = rawErr instanceof Error ? rawErr : new Error(String(rawErr));
      if (err.name !== 'AbortError') {
        this.diagnostics?.log('VOICE_ERROR', params.sessionId, params.requestId, {
          stage: 'gemini',
          message: err.message
        });
      }
      throw err;
    } finally {
      this.inFlightKeys.delete(dedupeKey);
    }
  }
}
