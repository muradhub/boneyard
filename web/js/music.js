// Background music for long games, made up as it goes: slow chords on a soft electric piano and a small string
// section bowing long notes around them, over a warm pad, now and then a few notes of a tune, and no beat. It stays in C major, the key of the game's own chimes.
// Each passage is composed and rendered ahead of time on the browser's audio thread, and no two are alike.
import { audio } from './sound.js';

const RATE = 24000; // plenty: nothing here sounds above 3 kHz
const BEAT = 60 / 66, HOLD = 8 * BEAT; // seconds per beat, and per chord
const TAIL = 7; // for the last notes to die away under the next passage
export const LENGTH = 4 * HOLD;
const hz = (note) => 440 * 2 ** ((note - 69) / 12);

// Voicings lie close together, so that going from one to the next moves few fingers. `next` repeats what is likelier.
export const CHORDS = {
  F: { bass: 41, keys: [57, 60, 64, 67], next: ['Em', 'Em', 'C', 'G', 'Am'] }, // F major 9
  Em: { bass: 40, keys: [55, 59, 62, 67], next: ['Am', 'Am', 'F', 'Dm'] }, // E minor 7
  Dm: { bass: 38, keys: [53, 57, 60, 64], next: ['G', 'G', 'Em', 'F'] }, // D minor 9
  G: { bass: 43, keys: [53, 57, 60, 64], next: ['C', 'C', 'Am', 'F'] }, // G 13 sus
  C: { bass: 36, keys: [55, 59, 62, 64], next: ['F', 'F', 'Am', 'Dm'] }, // C major 9
  Am: { bass: 45, keys: [55, 60, 62, 64], next: ['F', 'Dm', 'Dm', 'G'] }, // A minor 11
};
// The strings: violins above the piano's chord, violas inside it, cellos an octave over the bass.
const VIOLINS = [69, 81], VIOLAS = [57, 68];
const TUNE = [67, 69, 72, 74, 76, 79, 81]; // C major pentatonic: at home over every chord above, but for C over E minor

/** The notes of a chord that lie within a range, those that move least from `last` first. */
function near(keys, [low, high], last) {
  const all = [];
  for (let note = low; note <= high; note++) if (keys.some((k) => (note - k) % 12 === 0)) all.push(note);
  return all.sort((a, b) => Math.abs(a - last) - Math.abs(b - last));
}

/** Writes the next passage: { t, note, dur, vel, pan, voice }, t in seconds. `state` carries on from one to the next. */
export function compose(state, random = Math.random) {
  const notes = [], jitter = (s) => (random() - 0.5) * s, pick = (a) => a[Math.floor(random() * a.length)];
  // The mood drifts between hardly any tune and a little of it; every so often there is none at all.
  state.mood = Math.min(0.85, Math.max(0.2, (state.mood ?? 0.35) + jitter(0.3)));
  const tune = (state.count = (state.count ?? 0) + 1) > 1 && random() > 0.2 ? state.mood : 0;
  for (let c = 0; c < 4; c++) {
    const name = (state.chord = state.chord ? pick(CHORDS[state.chord].next) : 'F');
    const { bass, keys } = CHORDS[name], at = 0.15 + c * HOLD;
    notes.push({ voice: 'bass', t: at, note: bass, dur: HOLD, vel: 0.8, pan: 0 });
    for (const note of keys) notes.push({ voice: 'pad', t: at, note, dur: HOLD, vel: 0.7, pan: 0 });
    // One long bow to a chord; the violins often move on to a neighbouring note half way.
    const bow = (note, t, dur, vel, pan) => notes.push({ voice: 'strings', t, note, dur, vel, pan });
    const swell = 0.5 + 0.22 * Math.sin((state.bows = (state.bows ?? 0) + 1) * 0.8); // louder and softer over half a minute
    const high = near(keys, VIOLINS, state.violin ?? 76), inner = near(keys, VIOLAS, state.viola ?? 62);
    const first = high[0] === state.violin && random() < 0.6 ? high[1] : high[0];
    state.viola = inner.find((n) => (first - n) % 12) ?? inner[0];
    state.violin = first;
    bow(state.viola, at, HOLD, swell * 0.8, 0.35);
    if (random() < 0.55) {
      const then = near(keys, VIOLINS, first).find((n) => n !== first);
      bow(first, at, HOLD / 2, swell, -0.4);
      bow((state.violin = then), at + HOLD / 2, HOLD / 2, swell * 0.9, -0.4);
    } else bow(first, at, HOLD, swell, -0.4);
    if (c % 2) bow(bass + 12, at, HOLD, swell * 0.7, 0.1);
    // The chord, rolled gently from below, and often two of its notes once more half way through.
    keys.forEach((note, i) => notes.push({
      voice: 'keys', t: at + i * (0.035 + random() * 0.03), note, dur: 5.5, vel: 0.5 + jitter(0.16), pan: -0.6 + i * 0.4,
    }));
    if (random() < 0.6) {
      const again = at + pick([3.5, 4, 5]) * BEAT + jitter(0.03);
      for (const i of pick([[1, 3], [2, 3], [0, 2]])) {
        notes.push({ voice: 'keys', t: again + i * 0.03, note: keys[i], dur: 4, vel: 0.3 + jitter(0.1), pan: -0.6 + i * 0.4 });
      }
    }
    if (random() > tune) continue;
    // A few notes of a tune, in small steps that lean back to the middle of its range.
    let step = state.step ?? 3, beat = pick([1, 1.5, 2, 2.5]);
    for (let n = 2 + Math.floor(random() * 3); n > 0 && beat < 7; n--) {
      step = Math.min(6, Math.max(0, step + pick([-2, -1, -1, 1, 1, 2]) + (step > 4 ? -1 : step < 2 ? 1 : 0)));
      const note = name === 'Em' && TUNE[step] % 12 === 0 ? TUNE[step] - 1 : TUNE[step];
      notes.push({ voice: 'tune', t: at + beat * BEAT + (beat % 1 ? 0.05 : 0) + jitter(0.03), note, dur: 4, vel: 0.36 + jitter(0.14), pan: 0.25 });
      beat += pick([0.5, 1, 1, 1.5, 2]);
    }
    state.step = step;
  }
  return notes;
}

let room;
/** A large soft room: noise that dies away, its highs first. */
function reverb(o) {
  if (!room) {
    const n = Math.floor(RATE * 3.2);
    room = new AudioBuffer({ length: n, numberOfChannels: 2, sampleRate: RATE });
    for (let ch = 0; ch < 2; ch++) {
      const d = room.getChannelData(ch);
      let low = 0;
      for (let i = 0; i < n; i++) {
        const t = i / n;
        low += ((Math.random() * 2 - 1) - low) * (0.5 - 0.42 * t);
        d[i] = low * Math.min(1, i / 400) * Math.exp(-5.5 * t);
      }
    }
  }
  return new ConvolverNode(o, { buffer: room });
}

/** Turns notes into sound. o: an AudioContext of any kind. */
export function perform(o, notes, out) {
  const gain = (v) => new GainNode(o, { gain: v });
  const pass = (type, frequency, Q = 0.5) => new BiquadFilterNode(o, { type, frequency, Q });
  const dry = pass('lowpass', 3000), hall = reverb(o);
  // A slow waver in pitch, like an old tape: everything runs through a delay that breathes.
  const tape = new DelayNode(o, { delayTime: 0.01, maxDelayTime: 0.05 }), waver = new OscillatorNode(o, { frequency: 0.27 });
  waver.connect(gain(0.0014)).connect(tape.delayTime);
  waver.start();
  dry.connect(pass('highpass', 60)).connect(tape).connect(out);
  hall.connect(gain(0.9)).connect(tape);
  // The pad: two slightly mistuned voices, one to each side.
  const warm = [-0.6, 0.6].map((pan) => {
    const w = pass('lowpass', 700), side = new StereoPannerNode(o, { pan });
    w.connect(side).connect(dry);
    side.connect(gain(0.25)).connect(hall);
    return w;
  });
  // The strings share a room and the rounded top of a wooden box; their own bows are below.
  const wood = pass('peaking', 480, 0.8), bright = pass('lowpass', 1900, 0.3);
  wood.gain.value = 4;
  wood.connect(bright).connect(gain(0.6)).connect(dry);
  bright.connect(gain(0.75)).connect(hall);
  const osc = (type, frequency, t, end, detune = 0) => {
    const x = new OscillatorNode(o, { type, frequency, detune });
    x.start(t);
    x.stop(end);
    return x;
  };
  for (const { voice, t, note, dur, vel, pan } of notes) {
    const f = hz(note), g = gain(0);
    if (voice === 'pad') {
      const end = t + dur + 3;
      [-6, 5].forEach((cents, i) => {
        const swell = gain(0);
        swell.gain.setValueAtTime(0, t);
        swell.gain.linearRampToValueAtTime(vel * 0.04, t + 2.8);
        swell.gain.setValueAtTime(vel * 0.04, t + dur - 0.5);
        swell.gain.linearRampToValueAtTime(0, end);
        osc('triangle', f, t, end, cents).connect(swell).connect(warm[i]);
      });
    } else if (voice === 'strings') {
      // Three players on one note, never quite together, who lean into the vibrato once the note is there.
      const end = t + dur + 1.9, rise = Math.min(2.4, dur * 0.45), side = new StereoPannerNode(o, { pan });
      const shake = osc('sine', 4.7 + (note % 5) * 0.12, t, end), depth = gain(0);
      depth.gain.setValueAtTime(0, t + 0.5);
      depth.gain.linearRampToValueAtTime(7, t + rise + 0.6); // cents
      shake.connect(depth);
      for (const cents of [-9, 1, 8]) {
        const player = osc('sawtooth', f, t + (cents + 9) * 0.004, end, cents);
        depth.connect(player.detune);
        player.connect(g);
      }
      const loud = vel * 0.05;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(loud * 0.7, t + rise * 0.6);
      g.gain.linearRampToValueAtTime(loud, t + rise + 0.4);
      g.gain.setValueAtTime(loud, t + dur - 0.3);
      g.gain.linearRampToValueAtTime(0, end);
      g.connect(side).connect(wood);
    } else if (voice === 'bass') {
      const end = t + dur + 0.6;
      osc('sine', f, t, end).connect(g);
      osc('triangle', f * 2, t, end).connect(gain(0.35)).connect(g); // so that small speakers have something to play
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(vel * 0.065, t + 0.12);
      g.gain.setTargetAtTime(vel * 0.035, t + 0.2, 1.6);
      g.gain.setTargetAtTime(0, t + dur - 0.3, 0.2);
      g.connect(dry);
    } else {
      // Electric piano: one sine bends another, brightly at the touch and then hardly at all.
      const end = t + dur, carrier = osc('sine', f, t, end), bend = gain(0), side = new StereoPannerNode(o, { pan });
      osc('sine', f, t, end).connect(bend).connect(carrier.frequency);
      bend.gain.setValueAtTime(f * (0.7 + 1.8 * vel), t);
      bend.gain.setTargetAtTime(f * 0.35, t, 0.4);
      carrier.connect(g).connect(side);
      const loud = vel * (voice === 'tune' ? 0.17 : 0.16);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(loud, t + 0.014);
      g.gain.setTargetAtTime(0, t + 0.014, voice === 'tune' ? 0.9 : 1.3);
      side.connect(dry);
      side.connect(gain(voice === 'tune' ? 0.55 : 0.3)).connect(hall);
    }
  }
}

export async function render(notes) {
  const o = new OfflineAudioContext(2, Math.ceil(RATE * (LENGTH + TAIL)), RATE);
  perform(o, notes, o.destination);
  return o.startRendering();
}

const LOUD = { on: 0.42, quiet: 0.17 }; // on: about 30 dB below full scale, well under the click of a tile
let out, playing = null;

/** mode: on, quiet or off. */
export function setMusic(mode) {
  const level = LOUD[mode] ?? 0;
  if (!level && !playing) return;
  try {
    const c = audio();
    if (!playing) {
      out = new GainNode(c, { gain: 0 });
      out.connect(c.destination);
      out.gain.setTargetAtTime(level, c.currentTime, 2.5);
      play(c, out, (playing = {})).catch(() => { playing = null; });
    } else out.gain.setTargetAtTime(level, c.currentTime, 0.3);
    if (!level) {
      const old = out;
      playing = null;
      setTimeout(() => old.disconnect(), 2000);
    }
  } catch { /* no audio device */ }
}

async function play(c, to, me) {
  const state = {};
  let at = 0, before = null;
  while (playing === me) {
    const buffer = await render(compose(state));
    if (playing !== me) return;
    const src = new AudioBufferSourceNode(c, { buffer });
    at = Math.max(at, c.currentTime + 0.1);
    src.connect(to);
    src.start(at);
    at += LENGTH;
    const ended = new Promise((done) => { src.onended = done; });
    await before; // one passage is playing and the next is ready: wait until this one is over
    before = ended;
  }
}
