// @ts-check
/**
 * Development-only structured diagnostic logger for the Albatross Voice Engine.
 * Logs exact lifecycle events with timestamps, sessionId, and requestId.
 * Never logs API keys, tokens, phone numbers, or sensitive guest PII.
 */

/**
 * @typedef {
 *   | 'MIC_STARTED'
 *   | 'MIC_STOPPED'
 *   | 'DEEPGRAM_CONNECTED'
 *   | 'DEEPGRAM_DISCONNECTED'
 *   | 'TRANSCRIPT_INTERIM'
 *   | 'TRANSCRIPT_FINAL'
 *   | 'GEMINI_REQUEST_STARTED'
 *   | 'GEMINI_RESPONSE_RECEIVED'
 *   | 'ELEVENLABS_REQUEST_STARTED'
 *   | 'AUDIO_PLAYBACK_STARTED'
 *   | 'AUDIO_PLAYBACK_ENDED'
 *   | 'USER_INTERRUPTION'
 *   | 'VOICE_STATE_CHANGED'
 *   | 'VOICE_ERROR'
 * } VoiceEventName
 */

/**
 * @typedef {{
 *   timestamp: string;
 *   event: VoiceEventName;
 *   sessionId: string;
 *   requestId: string | null;
 *   meta?: Record<string, unknown>;
 * }} VoiceDiagnosticEntry
 */

const SENSITIVE_KEY_RE = /(?:api[_-]?key|token|secret|password|auth|authorization|cookie|phone|mobile|whatsapp|email)/i;
const REDACTED_PHONE_RE = /(?:\+?88)?01\d{9}\b|\+?\d{10,14}\b/g;
const REDACTED_SECRET_RE = /\b(?:sk_[A-Za-z0-9_-]{8,}|AIza[A-Za-z0-9_-]{10,}|Bearer\s+[A-Za-z0-9._-]+)\b/gi;

/**
 * @param {unknown} value
 * @returns {unknown}
 */
function sanitizeValue(value) {
  if (typeof value === 'string') {
    return value
      .replace(REDACTED_SECRET_RE, '[REDACTED_SECRET]')
      .replace(REDACTED_PHONE_RE, '[REDACTED_PHONE]');
  }
  if (Array.isArray(value)) return value.map(sanitizeValue);
  if (value && typeof value === 'object') {
    /** @type {Record<string, unknown>} */
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (SENSITIVE_KEY_RE.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = sanitizeValue(v);
      }
    }
    return out;
  }
  return value;
}

/**
 * @param {string} [prefix]
 * @returns {string}
 */
export function createId(prefix = 'id') {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${Date.now().toString(36)}-${rand}`;
}

export class VoiceDiagnostics {
  /**
   * @param {{ enabled?: boolean; maxEntries?: number; sink?: (entry: VoiceDiagnosticEntry) => void }} [opts]
   */
  constructor(opts = {}) {
    const isBrowser = typeof window !== 'undefined' && typeof location !== 'undefined';
    const isDevHost = isBrowser && (
      location.hostname === 'localhost' ||
      location.hostname === '127.0.0.1' ||
      new URLSearchParams(location.search).get('debug') === '1'
    );
    this.enabled = opts.enabled !== undefined ? opts.enabled : Boolean(isDevHost);
    this.maxEntries = opts.maxEntries || 250;
    this.sink = opts.sink || null;
    /** @type {VoiceDiagnosticEntry[]} */
    this.entries = [];
  }

  /**
   * @param {VoiceEventName} event
   * @param {string} sessionId
   * @param {string | null} [requestId]
   * @param {Record<string, unknown>} [meta]
   * @returns {VoiceDiagnosticEntry}
   */
  log(event, sessionId, requestId = null, meta) {
    /** @type {VoiceDiagnosticEntry} */
    const entry = {
      timestamp: new Date().toISOString(),
      event,
      sessionId: sessionId || 'no-session',
      requestId: requestId || null
    };
    if (meta && Object.keys(meta).length > 0) {
      entry.meta = /** @type {Record<string, unknown>} */ (sanitizeValue(meta));
    }
    this.entries.push(entry);
    if (this.entries.length > this.maxEntries) {
      this.entries.shift();
    }
    if (this.sink) {
      this.sink(entry);
    } else if (this.enabled && typeof console !== 'undefined') {
      const tag = `[VoiceEngine][${entry.timestamp}][${entry.event}]`;
      if (event === 'VOICE_ERROR') {
        console.error(tag, { sessionId: entry.sessionId, requestId: entry.requestId, ...entry.meta });
      } else {
        console.debug(tag, { sessionId: entry.sessionId, requestId: entry.requestId, ...entry.meta });
      }
    }
    return entry;
  }

  clear() {
    this.entries = [];
  }
}
