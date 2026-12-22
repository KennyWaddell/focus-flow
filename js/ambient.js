const DEFAULT_VOLUME = 0.25;

function createNoiseBuffer(ctx, mode) {
  const sampleRate = ctx.sampleRate || 44100;
  const durationSec = 4;
  const length = sampleRate * durationSec;
  const buffer = ctx.createBuffer(1, length, sampleRate);
  const data = buffer.getChannelData(0);

  if (mode === 'rain') {
    // Pink-ish noise for softer rain texture
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    for (let i = 0; i < length; i += 1) {
      const white = Math.random() * 2 - 1;
      b0 = 0.997 * b0 + white * 0.029;
      b1 = 0.985 * b1 + white * 0.032;
      b2 = 0.950 * b2 + white * 0.048;
      data[i] = (b0 + b1 + b2 + white * 0.08) * 1.4;
    }
  } else {
    // Brown noise: warm low-frequency focus sound
    let last = 0;
    for (let i = 0; i < length; i += 1) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.02 * white) / 1.02;
      data[i] = last * 3.2;
    }
  }

  return buffer;
}

export function createAmbientPlayer({ initialMode = 'brown', initialVolume = DEFAULT_VOLUME } = {}) {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  let ctx = null;
  let source = null;
  let filter = null;
  let gainNode = null;
  let active = false;
  let mode = initialMode === 'rain' ? 'rain' : 'brown';
  let volume = Math.max(0, Math.min(1, Number(initialVolume) || DEFAULT_VOLUME));

  function isSupported() {
    return typeof AudioCtx === 'function';
  }

  function stopSource() {
    if (source) {
      try {
        source.stop();
        source.disconnect();
      } catch {
        // Ignore already-stopped source
      }
      source = null;
    }
    if (filter) {
      try {
        filter.disconnect();
      } catch {
        // Ignore disconnect error
      }
      filter = null;
    }
  }

  function startGraph() {
    if (!isSupported()) return false;
    if (!ctx) {
      ctx = new AudioCtx();
      gainNode = ctx.createGain();
      gainNode.gain.value = volume * 0.45;
      gainNode.connect(ctx.destination);
    }

    stopSource();

    const noiseSource = ctx.createBufferSource();
    noiseSource.buffer = createNoiseBuffer(ctx, mode);
    noiseSource.loop = true;

    const biquad = ctx.createBiquadFilter();
    if (mode === 'rain') {
      biquad.type = 'lowpass';
      biquad.frequency.value = 1100;
      biquad.Q.value = 0.7;
    } else {
      biquad.type = 'lowpass';
      biquad.frequency.value = 320;
      biquad.Q.value = 0.5;
    }

    noiseSource.connect(biquad);
    biquad.connect(gainNode);
    noiseSource.start();

    source = noiseSource;
    filter = biquad;
    return true;
  }

  async function toggle() {
    if (!isSupported()) return false;
    if (active) {
      active = false;
      stopSource();
      if (ctx && ctx.state === 'running') {
        await ctx.suspend().catch(() => {});
      }
      return false;
    }

    const ok = startGraph();
    if (!ok) return false;
    if (ctx.state === 'suspended') {
      await ctx.resume().catch(() => {});
    }
    active = true;
    return true;
  }

  function setMode(nextMode) {
    mode = nextMode === 'rain' ? 'rain' : 'brown';
    if (active) {
      startGraph();
    }
  }

  function setVolume(nextVol) {
    const num = Number(nextVol);
    if (!Number.isFinite(num)) return;
    volume = Math.max(0, Math.min(1, num));
    if (gainNode && ctx) {
      gainNode.gain.setValueAtTime(volume * 0.45, ctx.currentTime);
    }
  }

  return {
    isSupported,
    isActive: () => active,
    toggle,
    setMode,
    setVolume
  };
}
