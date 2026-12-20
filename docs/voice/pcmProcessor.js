// @ts-check
/**
 * PCM Audio Pipeline helper for Deepgram linear16 / 16000 Hz / mono streaming.
 * Uses box-averaging downsampling (cleaner consonants than nearest-neighbor)
 * and signed 16-bit integer conversion matching Deepgram query params.
 */

/**
 * Downsample Float32 mono audio to 16 kHz signed 16-bit PCM (little-endian Int16Array).
 * @param {Float32Array} input
 * @param {number} srcSampleRate
 * @returns {Int16Array}
 */
export function float32ToPcm16k(input, srcSampleRate) {
  if (!input || !input.length) return new Int16Array(0);
  if (srcSampleRate === 16000) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const s = Math.max(-1, Math.min(1, input[i]));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  }
  const ratio = srcSampleRate / 16000;
  const outLen = Math.max(1, Math.round(input.length / ratio));
  const out = new Int16Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(input.length, Math.max(start + 1, Math.floor((i + 1) * ratio)));
    let sum = 0;
    for (let j = start; j < end; j++) sum += input[j];
    const s = Math.max(-1, Math.min(1, sum / (end - start)));
    out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return out;
}

/**
 * Compute normalized RMS energy of a Float32 audio frame.
 * @param {Float32Array} input
 * @returns {number}
 */
export function computeRms(input) {
  if (!input || !input.length) return 0;
  let sum = 0;
  for (let i = 0; i < input.length; i++) sum += input[i] * input[i];
  return Math.sqrt(sum / input.length);
}

/**
 * Attach a single MediaStream (from MicrophoneManager) to DeepgramService.sendAudioChunk().
 * Returns a cleanup function that disconnects ONLY the audio processing graph
 * without stopping the MicrophoneManager's MediaStream.
 * @param {MediaStream} stream
 * @param {import('./deepgramService.js').DeepgramService} deepgram
 * @param {{ noiseFilter?: boolean; audioContext?: AudioContext | null; onRms?: (rms: number) => void }} [opts]
 * @returns {() => void}
 */
export function attachMicToDeepgram(stream, deepgram, opts = {}) {
  const AudioCtx = /** @type {any} */ (globalThis.AudioContext || globalThis.webkitAudioContext);
  const ownsCtx = !opts.audioContext;
  /** @type {AudioContext} */
  const ctx = opts.audioContext || new AudioCtx();
  if (ctx.state === 'suspended') {
    ctx.resume().catch(() => {});
  }

  const src = ctx.createMediaStreamSource(stream);
  const noiseFilter = opts.noiseFilter !== false;
  const hp = ctx.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 120;
  const lp = ctx.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 3800;

  const silentGain = ctx.createGain();
  silentGain.gain.value = 0;

  const proc = ctx.createScriptProcessor(4096, 1, 1);
  let seq = 0;
  let noiseFloor = 0.003;
  let gateOpenUntil = 0;

  proc.onaudioprocess = (ev) => {
    const input = ev.inputBuffer.getChannelData(0);
    const rms = computeRms(input);
    opts.onRms?.(rms);

    let pcm;
    if (!noiseFilter) {
      pcm = float32ToPcm16k(input, ctx.sampleRate);
    } else {
      const now = Date.now();
      if (rms < noiseFloor * 1.8) noiseFloor = noiseFloor * 0.95 + rms * 0.05;
      const openThresh = Math.max(0.004, noiseFloor * 2.0);
      if (rms >= openThresh) gateOpenUntil = now + 280;
      if (now <= gateOpenUntil) {
        pcm = float32ToPcm16k(input, ctx.sampleRate);
      } else {
        pcm = new Int16Array(Math.max(1, Math.round(input.length / (ctx.sampleRate / 16000))));
      }
    }
    seq++;
    deepgram.sendAudioChunk(pcm.buffer, seq);
  };

  if (noiseFilter) {
    src.connect(hp);
    hp.connect(lp);
    lp.connect(proc);
  } else {
    src.connect(proc);
  }
  proc.connect(silentGain);
  silentGain.connect(ctx.destination);

  return () => {
    proc.onaudioprocess = null;
    try { src.disconnect(); } catch {}
    try { hp.disconnect(); } catch {}
    try { lp.disconnect(); } catch {}
    try { proc.disconnect(); } catch {}
    try { silentGain.disconnect(); } catch {}
    if (ownsCtx) {
      try { ctx.close(); } catch {}
    }
  };
}
