// Small synthesised sounds: tiles on stone, a knock, a win. No audio files.
let ctx, on = true;
export const setSound = (v) => { on = v; };

function noise(t, { freq, q, dur, gain }) {
  const len = Math.ceil(ctx.sampleRate * dur), buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 5;
  const src = Object.assign(ctx.createBufferSource(), { buffer: buf });
  const f = Object.assign(ctx.createBiquadFilter(), { type: 'bandpass' });
  const g = ctx.createGain();
  f.frequency.value = freq * (0.94 + Math.random() * 0.12);
  f.Q.value = q;
  g.gain.value = gain;
  src.connect(f).connect(g).connect(ctx.destination);
  src.start(t);
}
function tone(t, freq, dur, gain, type = 'sine') {
  const o = Object.assign(ctx.createOscillator(), { type }), g = ctx.createGain();
  o.frequency.value = freq;
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(gain, t + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(ctx.destination);
  o.start(t);
  o.stop(t + dur);
}

const SOUNDS = {
  place(t) {
    noise(t, { freq: 2600, q: 2.2, dur: 0.07, gain: 1.1 });
    noise(t, { freq: 620, q: 3, dur: 0.1, gain: 0.9 });
  },
  draw: (t) => noise(t, { freq: 3400, q: 1.4, dur: 0.05, gain: 0.35 }),
  shuffle(t) {
    for (let i = 0; i < 16; i++) noise(t + i * 0.028 + Math.random() * 0.02, { freq: 2300 + Math.random() * 1500, q: 2.5, dur: 0.05, gain: 0.3 });
  },
  knock(t) {
    for (const d of [0, 0.13]) { noise(t + d, { freq: 240, q: 5, dur: 0.12, gain: 2.2 }); tone(t + d, 128, 0.09, 0.18); }
  },
  score: (t) => [659, 880].forEach((f, i) => tone(t + i * 0.08, f, 0.28, 0.09, 'triangle')),
  win: (t) => [523, 659, 784, 1047].forEach((f, i) => tone(t + i * 0.1, f, 0.5, 0.09, 'triangle')),
  lose: (t) => [392, 330].forEach((f, i) => tone(t + i * 0.16, f, 0.45, 0.08, 'triangle')),
};

export function sound(name) {
  if (!on || !navigator.userActivation?.hasBeenActive) return;
  try {
    ctx ??= new AudioContext();
    if (ctx.state === 'suspended') ctx.resume();
    SOUNDS[name]?.(ctx.currentTime + 0.005);
  } catch { /* no audio device */ }
}
