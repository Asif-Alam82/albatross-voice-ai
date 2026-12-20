// @ts-check
/**
 * Single Microphone Manager.
 * Guarantees at most ONE MediaStream instance per active conversation.
 * Handles permission errors, track termination, and clean teardown.
 */

/**
 * @typedef {{
 *   echoCancellation?: boolean;
 *   noiseSuppression?: boolean;
 *   autoGainControl?: boolean;
 * }} MicConstraintsOptions
 */

export class MicrophoneManager {
  /**
   * @param {{
   *   diagnostics?: import('./diagnostics.js').VoiceDiagnostics;
   *   mediaDevices?: { getUserMedia: (c: MediaStreamConstraints) => Promise<MediaStream> };
   *   onTrackEnded?: (reason: string) => void;
   * }} [opts]
   */
  constructor(opts = {}) {
    this.diagnostics = opts.diagnostics || null;
    this.mediaDevices = opts.mediaDevices || (typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined);
    this.onTrackEnded = opts.onTrackEnded || null;
    /** @type {MediaStream | null} */
    this.stream = null;
    /** @type {Promise<MediaStream> | null} */
    this.pendingPromise = null;
    this.sessionId = 'no-session';
  }

  /**
   * Returns true if a live audio track is currently active.
   * @returns {boolean}
   */
  isActive() {
    if (!this.stream) return false;
    const tracks = typeof this.stream.getAudioTracks === 'function' ? this.stream.getAudioTracks() : [];
    return tracks.some((t) => t.readyState === 'live');
  }

  /**
   * Starts (or reuses!) the single microphone MediaStream for the active session.
   * Never creates duplicate microphone streams.
   * @param {string} sessionId
   * @param {MicConstraintsOptions} [constraints]
   * @returns {Promise<MediaStream>}
   */
  async start(sessionId, constraints = {}) {
    this.sessionId = sessionId;
    if (this.isActive() && this.stream) {
      return this.stream;
    }
    if (this.pendingPromise) {
      return this.pendingPromise;
    }
    if (!this.mediaDevices || typeof this.mediaDevices.getUserMedia !== 'function') {
      const err = new Error('Microphone API unavailable in this browser');
      err.name = 'NotSupportedError';
      this.diagnostics?.log('VOICE_ERROR', sessionId, null, { stage: 'mic', errorName: err.name, message: err.message });
      throw err;
    }

    const audioConstraints = {
      echoCancellation: constraints.echoCancellation !== false,
      noiseSuppression: constraints.noiseSuppression !== false,
      autoGainControl: constraints.autoGainControl !== false,
      channelCount: 1
    };

    this.pendingPromise = (async () => {
      try {
        const stream = await this.mediaDevices.getUserMedia({ audio: audioConstraints });
        this.stream = stream;
        const tracks = typeof stream.getAudioTracks === 'function' ? stream.getAudioTracks() : [];
        for (const track of tracks) {
          const handleEnded = () => {
            if (this.stream === stream) {
              this.diagnostics?.log('MIC_STOPPED', this.sessionId, null, { reason: 'track-ended' });
              this.stream = null;
              if (this.onTrackEnded) this.onTrackEnded('track-ended');
            }
          };
          if (typeof track.addEventListener === 'function') {
            track.addEventListener('ended', handleEnded, { once: true });
          } else {
            track.onended = handleEnded;
          }
        }
        this.diagnostics?.log('MIC_STARTED', sessionId, null, {
          tracks: tracks.length,
          echoCancellation: audioConstraints.echoCancellation,
          noiseSuppression: audioConstraints.noiseSuppression,
          autoGainControl: audioConstraints.autoGainControl
        });
        return stream;
      } catch (rawErr) {
        const err = rawErr instanceof Error ? rawErr : new Error(String(rawErr));
        const friendly = MicrophoneManager.describeError(err);
        this.diagnostics?.log('VOICE_ERROR', sessionId, null, {
          stage: 'mic',
          errorName: err.name || 'MicError',
          message: friendly
        });
        throw Object.assign(err, { friendlyMessage: friendly });
      } finally {
        this.pendingPromise = null;
      }
    })();

    return this.pendingPromise;
  }

  /**
   * Cleanly stops and releases the active microphone stream.
   * Call ONLY when the conversation session ends.
   * @param {string} [reason]
   */
  stop(reason = 'session-end') {
    if (!this.stream) return;
    const stream = this.stream;
    this.stream = null;
    try {
      const tracks = typeof stream.getTracks === 'function' ? stream.getTracks() : [];
      for (const track of tracks) {
        try { track.stop(); } catch {}
      }
    } finally {
      this.diagnostics?.log('MIC_STOPPED', this.sessionId, null, { reason });
    }
  }

  /**
   * @param {Error} err
   * @returns {string}
   */
  static describeError(err) {
    const name = err?.name || '';
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
      return 'Microphone permission denied. Please allow microphone access in your browser settings.';
    }
    if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      return 'No microphone detected on this device.';
    }
    if (name === 'NotReadableError' || name === 'TrackStartError') {
      return 'Microphone is busy in another app. Close other apps using the mic and try again.';
    }
    return err?.message || 'Unable to access microphone.';
  }
}
