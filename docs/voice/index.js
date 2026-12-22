// @ts-check
/**
 * Public entry point exporting the unified Albatross Voice Engine.
 */

export { VoiceDiagnostics, createId } from './diagnostics.js';
export { MicrophoneManager } from './micManager.js';
export { DeepgramService, dedupeWords, mergeTranscript } from './deepgramService.js';
export { AudioPlaybackManager } from './audioPlayer.js';
export { GeminiService } from './geminiService.js';
export { ConversationController } from './controller.js';
export { float32ToPcm16k, computeRms, attachMicToDeepgram } from './pcmProcessor.js';
export {
  CallClosingMachine,
  classifyClosingIntent,
  isClosingQuestionText,
  isGoodbyeMessageText,
  getGoodbyeMessage,
  getClosingQuestion,
  CLOSING_QUESTION_BN,
  CLOSING_QUESTION_EN,
  GOODBYE_MESSAGE_BN,
  GOODBYE_MESSAGE_EN,
  CLOSING_SILENCE_TIMEOUT_MS
} from './callClosing.js?v=closing3';
