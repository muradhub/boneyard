// Speed and parity of the browser AI. Usage:
//   node scripts/bench_ai.mjs [--before <old js dir>] [--reps 3] [--reach 16] [--parity 336]
// Without --before it only times web/js. With --before it interleaves runs of the two copies
// (before/after) so that load from other processes hits both sides alike. Positions come from
// seeded self-play over all 12 modes; lookahead is timed at a fixed world count so both copies do
// identical work, and "worlds in 1200 ms" is measured separately with the real budget.
import { readFileSync } from 'node:fs';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (name, dflt) => { const i = process.argv.indexOf(name); return i < 0 ? dflt : process.argv[i + 1]; };
const beforeDir = arg('--before', null), reps = +arg('--reps', 3), reachN = +arg('--reach', 16);
const parityN = +arg('--parity', 336), FIXED_WORLDS = +arg('--worlds', 8);

const load = async (dir) => {
  const js = (f) => import(pathToFileURL(join(dir, f)).href);
  const [net, enc, pl, eng, tiles] = await Promise.all(['net.js', 'encoder.js', 'players.js', 'engine.js', 'tiles.js'].map(js));
  const meta = JSON.parse(readFileSync(join(root, 'web/model/policy.json')));
  const bin = readFileSync(join(root, 'web/model/policy.bin'));
  const model = new net.PolicyNet(meta, bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength));
  return { ...net, ...enc, ...pl, ...eng, ...tiles, model, dir };
};
const afterM = await load(join(root, 'web/js'));
const beforeM = beforeDir ? await load(resolve(beforeDir)) : null;

const rng = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

// Positions: views where the mover has at least two legal moves, 28 per mode (12 modes).
function positions(M, perMode = 28) {
  const out = [];
  const random = rng(2024);
  for (let table = 0; table < 4; table++) for (let variant = 0; variant < 3; variant++) {
    const mine = [];
    for (let g = 0; mine.length < 400 && g < 4000; g++) {
      const r = new M.Round({ variant, table, deck: M.shuffledDeck(random), starter: g % M.SEATS[table] });
      for (let steps = 0; !r.over && steps < 3000; steps++) {
        const v = r.view(), legal = M.legalMask(v);
        if (legal.reduce((a, b) => a + b, 0) >= 2) mine.push(v);
        const a = (random() < 0.5 ? M.club : M.rookie)(v, random);
        r.play(a >> 1, a & 1);
      }
    }
    for (let k = 0; k < perMode; k++) out.push(mine[Math.floor(random() * mine.length)]);
  }
  return out;
}
const POS = positions(afterM);

const now = () => performance.now();
const us = (t0, n) => ((now() - t0) * 1000) / n;

/** One measurement pass over the positions for one copy of the code. */
function measure(M) {
  const { model: net, dir } = M;
  const res = {};
  const x = new Float32Array(286);
  // encode: average over all positions, several passes
  const passes = 20;
  let t0 = now();
  for (let p = 0; p < passes; p++) for (const v of POS) M.encode(v, x);
  res.encodeUs = us(t0, passes * POS.length);
  const xs = POS.map((v) => Float32Array.from(M.encode(v)));
  t0 = now();
  for (let p = 0; p < passes; p++) for (const xi of xs) net.forward(xi, true);
  res.fwdReadUs = us(t0, passes * xs.length);
  t0 = now();
  for (let p = 0; p < passes; p++) for (const xi of xs) net.forward(xi, false);
  res.fwdNoReadUs = us(t0, passes * xs.length);
  // one world = a fixed number of imagined deals, each played out once per legal move
  let moves = 0;
  t0 = now();
  for (let i = 0; i < POS.length; i++) {
    M.lookahead(net, POS[i], { worlds: FIXED_WORLDS, budgetMs: Infinity, random: rng(i + 1) });
    moves += M.legalMask(POS[i]).reduce((a, b) => a + b, 0);
  }
  const fixedMs = now() - t0;
  res.worldUs = (fixedMs * 1000) / (POS.length * FIXED_WORLDS);
  res.playoutUs = (fixedMs * 1000) / (POS.length * FIXED_WORLDS * (moves / POS.length));
  // worlds completed in the real 1200 ms budget (timing dependent)
  let worlds = 0;
  for (let i = 0; i < reachN; i++) {
    worlds += M.lookahead(net, POS[(i * 7) % POS.length], { worlds: Infinity, budgetMs: 1200, random: rng(i + 9) }).worlds;
  }
  res.worldsIn1200 = worlds / reachN;
  return res;
}

const show = (name, runs) => {
  const keys = Object.keys(runs[0]);
  const line = keys.map((k) => {
    const v = runs.map((r) => r[k]);
    const mean = v.reduce((a, b) => a + b, 0) / v.length;
    return `${k} ${mean.toFixed(1)} [${Math.min(...v).toFixed(1)}..${Math.max(...v).toFixed(1)}]`;
  });
  console.log(`${name.padEnd(7)} ${line.join('  ')}`);
};

console.log(`positions: ${POS.length}  fixed worlds: ${FIXED_WORLDS}  reach positions: ${reachN}  reps: ${reps}`);
const runsA = [], runsB = [];
for (let r = 0; r < reps; r++) {
  if (beforeM) runsB.push(measure(beforeM));
  runsA.push(measure(afterM));
}
if (beforeM) show('before', runsB);
show('after', runsA);

// Parity: same seed and same fixed worlds must pick the same move, and the same policy numbers.
if (beforeM && parityN > 0) {
  let same = 0, diff = 0, maxProb = 0, maxLogit = 0;
  for (let i = 0; i < parityN; i++) {
    const v = POS[i % POS.length];
    const a = beforeM.lookahead(beforeM.model, v, { worlds: 8, budgetMs: Infinity, random: rng(i + 100) });
    const b = afterM.lookahead(afterM.model, v, { worlds: 8, budgetMs: Infinity, random: rng(i + 100) });
    (a.action === b.action ? same++ : diff++);
    for (let k = 0; k < 56; k++) maxProb = Math.max(maxProb, Math.abs(a.probs[k] - b.probs[k]));
    const la = beforeM.model.forward(beforeM.encode(v)).logits, lb = afterM.model.forward(afterM.encode(v)).logits;
    for (let k = 0; k < 56; k++) maxLogit = Math.max(maxLogit, Math.abs(la[k] - lb[k]));
  }
  console.log(`parity: ${same} same action, ${diff} different, max |dprob| ${maxProb.toExponential(2)}, max |dlogit| ${maxLogit.toExponential(2)}`);
}
