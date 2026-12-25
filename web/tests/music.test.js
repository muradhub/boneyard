import test from 'node:test';
import assert from 'node:assert/strict';
import { CHORDS, LENGTH, compose } from '../js/music.js';

const seeded = (s) => () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;

test('music stays in C major, on its chords, and never crowds', () => {
  const state = {}, random = seeded(5), seen = new Set();
  let tunes = 0;
  for (let k = 0; k < 500; k++) {
    const notes = compose(state, random);
    seen.add(JSON.stringify(notes.map((n) => [n.voice, n.note, n.t.toFixed(1)])));
    for (const n of notes) {
      assert.ok([0, 2, 4, 5, 7, 9, 11].includes(n.note % 12), `note ${n.note}`);
      assert.ok(n.t >= 0 && n.t < LENGTH && n.vel > 0 && n.vel < 1);
      if (n.voice !== 'tune') continue;
      const bass = notes.filter((b) => b.voice === 'bass' && b.t <= n.t).at(-1).note;
      assert.ok(!(bass === CHORDS.Em.bass && n.note % 12 === 0), 'C over E minor grates');
    }
    const tune = notes.filter((n) => n.voice === 'tune').length;
    tunes += tune;
    assert.ok(tune <= 16 && notes.length < 80);
  }
  assert.ok(seen.size === 500, 'no two passages alike');
  assert.ok(tunes / 500 > 2 && tunes / 500 < 9, `${tunes / 500} tune notes in half a minute`);
});
