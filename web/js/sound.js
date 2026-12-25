// Small synthesised sounds: tiles on stone, a knock, a win. No audio files.
let ctx, hiss, on = true;
export const setSound = (v) => { on = v; };

/**
 * Opens the audio device, or gives the one that is open. That can take a tenth of a second, so main.js asks for it
 * while the page loads. It stays silent until the player has clicked or pressed a key, as browsers demand.
 */
export function audio() {
  if (ctx) return ctx;
  ctx = new AudioContext();
  hiss = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const d = hiss.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  const wake = () => { if (!document.hidden && navigator.userActivation?.hasBeenActive !== false) ctx.resume(); };
  for (const e of ['pointerup', 'keydown']) addEventListener(e, wake);
  // Nothing plays on in a tab nobody is looking at.
  document.addEventListener('visibilitychange', () => (document.hidden ? ctx.suspend() : wake()));
  return ctx;
}

const FADE = Float32Array.from({ length: 24 }, (_, i) => (1 - i / 23) ** 5);
function noise(t, { freq, q, dur, gain }) {
  const src = Object.assign(ctx.createBufferSource(), { buffer: hiss });
  const f = Object.assign(ctx.createBiquadFilter(), { type: 'bandpass' });
  const g = ctx.createGain();
  f.frequency.value = freq * (0.94 + Math.random() * 0.12);
  f.Q.value = q;
  g.gain.setValueCurveAtTime(FADE.map((v) => v * gain), t, dur);
  src.connect(f).connect(g).connect(ctx.destination);
  src.start(t, Math.random() * (1 - dur), dur);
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
    if (audio().state === 'suspended') ctx.resume();
    SOUNDS[name]?.(ctx.currentTime + 0.005);
  } catch { /* no audio device */ }
}
