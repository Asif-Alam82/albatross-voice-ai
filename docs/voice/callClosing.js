// @ts-check
/**
 * Intelligent Call Closing & Automatic Voice Disconnection state machine.
 *
 * Lifecycle:
 *   ACTIVE -> CLOSING -> GOODBYE_PLAYING -> DISCONNECTING -> ENDED
 *
 * Safety guarantees:
 * - Never disconnects while the guest is speaking.
 * - Never disconnects on brief silence alone.
 * - Never disconnects while a tool/API request is pending.
 * - Cancels closing/disconnect cleanly if the guest interrupts or asks another question.
 * - Prevents duplicate goodbye messages and duplicate disconnect calls.
 * - Waits for the actual audio playback completion event (never a fixed timeout).
 * - Resets cleanly to ACTIVE when a new call starts.
 */

export const CLOSING_QUESTION_BN =
  'স্যার, আপনার কি আর কিছু জানার আছে? আমি কি আপনাকে আর কোনোভাবে সাহায্য করতে পারি?';

export const CLOSING_QUESTION_EN =
  "Sir, is there anything else you'd like to know? Is there anything more I can help you with?";

export const GOODBYE_MESSAGE_BN =
  'ধন্যবাদ স্যার। Albatross Resort-এর সঙ্গে যোগাযোগ করার জন্য আপনাকে আন্তরিক ধন্যবাদ। আপনার দিনটি সুন্দর কাটুক। আল্লাহ হাফেজ।';

export const GOODBYE_MESSAGE_EN =
  'Thank you for contacting Albatross Resort. We appreciate your time. Have a wonderful day. Goodbye!';

/** @typedef {'ACTIVE' | 'CLOSING' | 'GOODBYE_PLAYING' | 'DISCONNECTING' | 'ENDED'} CallClosingState */
/** @typedef {'end_call' | 'continue' | 'ambiguous'} ClosingIntent */

/**
 * Classifies a guest utterance during a closing exchange (or anytime for explicit goodbye).
 * Returns 'continue' when a question or affirmative follow-up is present, even if preceded
 * by "no thanks" (e.g. "No thanks, but what time is breakfast?").
 *
 * @param {string | null | undefined} rawText
 * @returns {ClosingIntent}
 */
export function classifyClosingIntent(rawText) {
  const text = String(rawText || '').trim();
  if (!text) return 'ambiguous';
  const norm = text
    .toLowerCase()
    .replace(/[.!।,]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // If the guest asks a question or gives a clear continuation phrase, always continue.
  const hasQuestionMark = /[?？]/.test(text);
  const continueRe =
    /(?:\b(?:yes|yeah|yep|sure|actually|wait|one more|another question|question|room|rooms|price|rate|cost|available|availability|book|booking|restaurant|breakfast|check[\s-]?in|check[\s-]?out|discount|pool|location|address|distance|direction|how|what|when|where|which|who|why|can you|could you|tell me|need|want|also|but)\b|হ্যাঁ|জি\s*(?:আছে|বলুন|আর|একটা)?|আছে|জানতে চাই|বলুন|আরেকটা|আর একটা|আরো|রুম|দাম|(?<![\u0980-\u09FF])কত(?![\u0980-\u09FF])|(?<![\u0980-\u09FF])কবে(?![\u0980-\u09FF])|কোথায়|(?<![\u0980-\u09FF])কী(?![\u0980-\u09FF])|কিভাবে|বুক|বুকিং|রেস্টুরেন্ট|খাবার|লোকেশন|অপেক্ষা|দাঁড়ান)/i;

  // Explicit negated closing ("don't need anything else", "don't want anything", "don't have any more questions")
  const explicitNegatedEndRe =
    /(?:don'?t|do not|dont)\s+(?:need|want|have)\s+(?:anything|any(?:thing)?\s+else|any\s+more|any\s+other\s+questions?)/i;

  const isNegatedEnd = explicitNegatedEndRe.test(norm) && !hasQuestionMark && !/\b(?:but|actually|wait)\b/i.test(norm);
  if ((hasQuestionMark || continueRe.test(norm)) && !isNegatedEnd) {
    // Allow explicit closing phrases even if a substring overlaps
    const strictEndOverride =
      /^(?:না\s+)?(?:ঠিক আছে|থাক|এটুকুই|আর কিছু জানার নেই|আর কিছু লাগবে না|আর কিছু নাই|আর লাগবে না|থাক ধন্যবাদ|ভালো থাকবেন|আর কোনো প্রশ্ন নেই|আর কিছু নেই|না ধন্যবাদ|ধন্যবাদ আর কিছু না|এই পর্যন্তই|na thik ache|na thak|no more questions|nothing else|nothing thanks|no nothing|no thank you|no thanks|no i'?m fine|no i'?m good|no all good|thanks bye|thank you bye|ok bye|okay bye|that'?s all|that is all|that'?s it|all done|goodbye|bye bye|bye)$/i;
    if (!strictEndOverride.test(norm)) {
      return 'continue';
    }
  }

  const endCallRe =
    /(?:না\s*,?\s*আর কিছু জানার নেই|আর কিছু জানার নেই|না\s*,?\s*ধন্যবাদ|না ধন্যবাদ|থাক\s*,?\s*ধন্যবাদ|না\s*,?\s*ঠিক আছে|না ঠিক আছে|না\s*,?\s*থাক|না\s*,?\s*এটুকুই|এটুকুই|না\s*,?\s*লাগবে না|আর কিছু না|আর কিছু নাই|আর কিছু লাগবে না|আর লাগবে না|লাগবে না|আর কোনো প্রশ্ন নেই|আর কিছু নেই|এই পর্যন্তই|থাক আর লাগবে না|বিদায়|আল্লাহ হাফেজ|খোদা হাফেজ|ভালো থাকবেন|আসসালামু আলাইকুম.*আল্লাহ হাফেজ|\bthat'?s all\b|\bthat is all\b|\bthat'?s it\b|\bno[,\s]+thank(?:s| you)\b|\bno thanks\b|\bno[,\s]+nothing\b|\bnothing[,\s]+thank(?:s| you)\b|\bnothing else\b|\bnothing more\b|\bno more questions?\b|\bdon'?t need anything\b|\bdo not need anything\b|\bdon'?t have any (?:more|other) questions?\b|\bno[,\s]+i'?m\s+(?:fine|good|done|okay|ok)\b|\bno[,\s]+all\s+good\b|\ball done\b|\bi'?m (?:good|done)\b|\bi am (?:good|done)\b|\bthank(?:s| you)(?:\s+so\s+much)?[,\s]+(?:good\s?)?bye\b|\bok(?:ay)?[,\s]+(?:good\s?)?bye\b|\bgood\s?bye\b|\bbye\s*bye\b|\bbye\b|\bna\s+dhonnobad\b|\bna\s+thik\s+ache\b|\bna\s+thak\b|\bna\s+lagbe\s+na\b|\bna\s+ar\s+kichu\s+(?:na|nai|nei|janar nei|lagbe na)\b|\bar\s+kichu\s+(?:na|nai|nei|janar nei|lagbe na)\b|\bar\s+lagbe\s+na\b|\bei\s+porjontoi\b|\ballah\s+haf[ei]z\b|\bkhoda\s+haf[ei]z\b)/i;

  if (endCallRe.test(norm)) {
    return 'end_call';
  }

  return 'ambiguous';
}

/**
 * Detects whether an assistant message is asking the closing question.
 * @param {string | null | undefined} text
 * @returns {boolean}
 */
export function isClosingQuestionText(text) {
  const s = String(text || '').toLowerCase();
  if (!s) return false;
  return /আর কিছু জানার আছে|আর কিছু জানতে চান|আর কিছু লাগবে|আর কিছু সাহায্য করতে পারি|আর কোনোভাবে সাহায্য করতে পারি|আর কোনো সাহায্য লাগবে|আর কোনো প্রশ্ন আছে|অন্য কোনো সাহায্য|anything else you'?d like to know|anything else i can help|anything more i can help|anything else needed|anything else for you|anything else today|any other questions|how else may i help|how else can i help/.test(
    s
  );
}

/**
 * Detects whether an assistant message is the final goodbye message.
 * Used as a safe fallback when Gemini Live speaks the goodbye directly without emitting end_call.
 * @param {string | null | undefined} text
 * @returns {boolean}
 */
export function isGoodbyeMessageText(text) {
  const s = String(text || '').toLowerCase();
  if (!s) return false;
  const bnGoodbye =
    /আল্লাহ হাফেজ|খোদা হাফেজ|আপনার দিনটি সুন্দর কাটুক|(?:albatross|অ্যালবাট্রস)\s+রিসোর্ট.{0,20}যোগাযোগ করার জন্য আপনাকে আন্তরিক ধন্যবাদ/;
  const enGoodbye =
    /thank you for contacting albatross resort|we appreciate your time.{0,40}have a wonderful day|have a wonderful day.{0,20}goodbye|have a great day.{0,20}goodbye/;
  return bnGoodbye.test(s) || enGoodbye.test(s);
}

/**
 * Returns the exact required goodbye line for the given language.
 * @param {'bn' | 'en' | string} lang
 * @returns {string}
 */
export function getGoodbyeMessage(lang) {
  return lang === 'en' ? GOODBYE_MESSAGE_EN : GOODBYE_MESSAGE_BN;
}

/**
 * Returns the exact required closing question for the given language.
 * @param {'bn' | 'en' | string} lang
 * @returns {string}
 */
export function getClosingQuestion(lang) {
  return lang === 'en' ? CLOSING_QUESTION_EN : CLOSING_QUESTION_BN;
}

export const CLOSING_SILENCE_TIMEOUT_MS = 15_000;

export class CallClosingMachine {
  /**
   * @param {{
   *   onStateChange?: (state: CallClosingState, prev: CallClosingState, reason?: string) => void;
   *   onDisconnect?: (reason: string) => void;
   *   onClosingSilenceTimeout?: (reason: string) => void;
   *   closingTimeoutMs?: number;
   * }} [opts]
   */
  constructor(opts = {}) {
    this.onStateChange = opts.onStateChange || null;
    this.onDisconnect = opts.onDisconnect || null;
    this.onClosingSilenceTimeout = opts.onClosingSilenceTimeout || null;
    this.closingTimeoutMs = Number.isFinite(opts.closingTimeoutMs)
      ? Math.max(0, Number(opts.closingTimeoutMs))
      : CLOSING_SILENCE_TIMEOUT_MS;
    /** @type {CallClosingState} */
    this.state = 'ACTIVE';
    this.pendingTools = 0;
    this.userSpeaking = false;
    this.goodbyeSent = false;
    this.disconnectStarted = false;
    this.lastClosingPromptAt = 0;
    /** @type {ReturnType<typeof setTimeout> | null} */
    this._closingTimer = null;
  }

  /** @param {CallClosingState} next @param {string} [reason] */
  _transition(next, reason = '') {
    const prev = this.state;
    if (prev === next) return false;
    this.state = next;
    this.onStateChange?.(next, prev, reason);
    return true;
  }

  /** Cancels any armed closing silence auto-disconnect timer. */
  clearClosingSilenceTimer() {
    if (this._closingTimer !== null) {
      clearTimeout(this._closingTimer);
      this._closingTimer = null;
    }
  }

  /**
   * Arms the 1-minute silence timer while in CLOSING state.
   * Should be called only after the AI's closing question audio has finished playing.
   * @returns {boolean}
   */
  startClosingSilenceTimer() {
    this.clearClosingSilenceTimer();
    if (this.state !== 'CLOSING') return false;
    if (this.pendingTools > 0 || this.userSpeaking || this.disconnectStarted) return false;
    if (!this.onClosingSilenceTimeout) return false;
    this._closingTimer = setTimeout(() => {
      this._closingTimer = null;
      if (
        this.state !== 'CLOSING' ||
        this.pendingTools > 0 ||
        this.userSpeaking ||
        this.disconnectStarted
      ) {
        return;
      }
      this.onClosingSilenceTimeout('closing-silence-timeout');
    }, this.closingTimeoutMs);
    return true;
  }

  /** Resets the machine cleanly for a brand-new call. */
  reset() {
    this.clearClosingSilenceTimer();
    this.pendingTools = 0;
    this.userSpeaking = false;
    this.goodbyeSent = false;
    this.disconnectStarted = false;
    this.lastClosingPromptAt = 0;
    this._transition('ACTIVE', 'new-call');
  }

  /** Marks that a tool/API request has started (blocks disconnection). */
  beginToolCall() {
    this.pendingTools += 1;
    this.clearClosingSilenceTimer();
  }

  /** Marks that a tool/API request has finished. */
  endToolCall() {
    this.pendingTools = Math.max(0, this.pendingTools - 1);
  }

  /** @param {boolean} speaking */
  setUserSpeaking(speaking) {
    this.userSpeaking = Boolean(speaking);
    if (this.userSpeaking) {
      this.clearClosingSilenceTimer();
    }
  }

  /** @returns {boolean} */
  canDisconnect() {
    if (this.disconnectStarted) return false;
    if (this.pendingTools > 0) return false;
    if (this.userSpeaking) return false;
    return this.state === 'GOODBYE_PLAYING';
  }

  /**
   * Moves ACTIVE -> CLOSING when the assistant asks if the guest needs anything else.
   * @param {string} [reason]
   * @returns {boolean}
   */
  enterClosing(reason = 'assistant-asked-closing') {
    if (this.state !== 'ACTIVE') return false;
    this.lastClosingPromptAt = Date.now();
    return this._transition('CLOSING', reason);
  }

  /**
   * Cancels closing or goodbye and returns to ACTIVE (e.g., guest interrupts or asks another question).
   * @param {string} [reason]
   * @returns {boolean}
   */
  cancelClosing(reason = 'guest-continued') {
    this.clearClosingSilenceTimer();
    if (this.state === 'DISCONNECTING' || this.state === 'ENDED') return false;
    if (this.state === 'ACTIVE') return false;
    this.goodbyeSent = false;
    return this._transition('ACTIVE', reason);
  }

  /**
   * Attempts to begin final goodbye playback. Prevents duplicate goodbyes and blocks
   * when tools are pending or the guest is actively speaking (unless explicitly invoked
   * for the guest's own verified closing utterance via opts.allowClosingUtterance).
   * @param {string} [reason]
   * @param {{ allowClosingUtterance?: boolean }} [opts]
   * @returns {boolean}
   */
  beginGoodbye(reason = 'explicit-end-intent', opts = {}) {
    if (this.goodbyeSent) return false;
    if (this.state === 'GOODBYE_PLAYING' || this.state === 'DISCONNECTING' || this.state === 'ENDED') {
      return false;
    }
    if (this.pendingTools > 0) return false;
    if (this.userSpeaking && !opts.allowClosingUtterance) return false;
    this.clearClosingSilenceTimer();
    this.userSpeaking = false;
    this.goodbyeSent = true;
    return this._transition('GOODBYE_PLAYING', reason);
  }

  /**
   * Called ONLY when the final goodbye audio has completely finished playing.
   * Transitions GOODBYE_PLAYING -> DISCONNECTING -> ENDED and invokes onDisconnect once.
   * @param {string} [reason]
   * @returns {boolean}
   */
  onGoodbyePlaybackEnded(reason = 'goodbye-audio-ended') {
    if (!this.canDisconnect()) return false;
    this.clearClosingSilenceTimer();
    this.disconnectStarted = true;
    this._transition('DISCONNECTING', reason);
    try {
      this.onDisconnect?.(reason);
    } finally {
      this._transition('ENDED', reason);
    }
    return true;
  }

  /**
   * Marks the call as ENDED when disconnected manually by the user or by socket close.
   * Prevents duplicate onDisconnect callbacks.
   * @param {string} [reason]
   */
  markEnded(reason = 'manual-end') {
    this.clearClosingSilenceTimer();
    this.pendingTools = 0;
    this.userSpeaking = false;
    this.disconnectStarted = true;
    this._transition('ENDED', reason);
  }
}
