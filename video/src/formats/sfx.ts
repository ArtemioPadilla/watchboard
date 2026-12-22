/**
 * The two sounds of the formats, computed here instead of downloaded: no
 * licence to track, no file that can disappear, the same bytes every run.
 *
 *   - tick: a pin landing, ~0.12 s, a soft low knock;
 *   - pass: the camera leaving for the next story, ~0.55 s of filtered air.
 *
 * Both are quiet by design (SFX_VOLUME): most of these stories are about
 * people killed, so the sound marks the movement and never dramatises it.
 * None on the closing card.
 */
export const SFX = { rate: 48000, tick: 'sfx-tick.wav', pass: 'sfx-pass.wav' } as const;
export const SFX_VOLUME = { tick: 0.22, pass: 0.16 } as const;

/** A small seeded generator: the same noise on every machine. */
function noise(seed: number): () => number {
  let x = seed >>> 0;
  return () => {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    return x / 0x80000000 - 1;
  };
}

export function tickSamples(rate: number = SFX.rate): Float32Array {
  const n = Math.round(rate * 0.12);
  const rnd = noise(7);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    const attack = Math.min(1, t / 0.002);
    const tone = 0.7 * Math.sin(2 * Math.PI * 520 * t) * Math.exp(-t * 48) + 0.35 * Math.sin(2 * Math.PI * 1040 * t) * Math.exp(-t * 90);
    out[i] = attack * (tone + 0.12 * rnd() * Math.exp(-t * 300));
  }
  return normalise(out);
}

export function passSamples(rate: number = SFX.rate): Float32Array {
  const n = Math.round(rate * 0.55);
  const rnd = noise(11);
  const out = new Float32Array(n);
  let low = 0;
  let band = 0;
  for (let i = 0; i < n; i++) {
    const p = i / n;
    // A state-variable band-pass whose centre rises and falls with the hop.
    const f = 2 * Math.sin((Math.PI * (300 + 900 * Math.sin(Math.PI * p))) / rate);
    low += f * band;
    band += f * (rnd() - low - 0.9 * band);
    out[i] = band * Math.sin(Math.PI * p) ** 2;
  }
  return normalise(out);
}

function normalise(x: Float32Array, peak = 0.9): Float32Array {
  const max = x.reduce((m, v) => Math.max(m, Math.abs(v)), 0) || 1;
  // The last 5 ms fade to zero, so a cut never clicks.
  const fade = Math.min(x.length, Math.round(SFX.rate * 0.005));
  return x.map((v, i) => (v / max) * peak * Math.min(1, (x.length - 1 - i) / fade));
}

/** 16-bit mono WAV. */
export function wav(samples: Float32Array, rate: number = SFX.rate): Uint8Array {
  const b = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const str = (o: number, s: string) => [...s].forEach((c, i) => b.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF');
  b.setUint32(4, 36 + samples.length * 2, true);
  str(8, 'WAVEfmt ');
  b.setUint32(16, 16, true);
  b.setUint16(20, 1, true);
  b.setUint16(22, 1, true);
  b.setUint32(24, rate, true);
  b.setUint32(28, rate * 2, true);
  b.setUint16(32, 2, true);
  b.setUint16(34, 16, true);
  str(36, 'data');
  b.setUint32(40, samples.length * 2, true);
  samples.forEach((v, i) => b.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, v)) * 32767), true));
  return new Uint8Array(b.buffer);
}
