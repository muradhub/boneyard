// Forward pass of the trained policy. The dense layers run in a small WebAssembly kernel (f32x4 SIMD)
// when the browser has one; the plain JS loops are the fallback. Both read the same arena of weights.
import { FIVES, TILES } from './tiles.js';

// Offsets in the observation assembled by encoder.js.
const ENDS = 168, DOUBLES = 182, EMPTY = 184;
const NEXT_VOID = 242, SECOND_VOID = 249, OWN_SUITS = 264, VARIANT = 279;

const half = (h) => {
  const s = h & 0x8000 ? -1 : 1, e = (h >> 10) & 31, f = h & 1023;
  if (e === 0) return s * f * 2 ** -24;
  return s * (1 + f / 1024) * 2 ** (e - 15);
};

const leb = (n) => { const b = []; do { let x = n & 0x7f; n >>>= 7; if (n) x |= 0x80; b.push(x); } while (n); return b; };
const str = (s) => [s.length, ...[...s].map((c) => c.charCodeAt(0))];
const sec = (id, body) => [id, ...leb(body.length), ...body];
const [I32, F32, V128] = [0x7f, 0x7d, 0x7b];
const sleb = (n) => { const b = []; for (;;) {
  const x = n & 0x7f; n >>= 7;
  if ((n === 0 && !(x & 0x40)) || (n === -1 && (x & 0x40))) return [...b, x];
  b.push(x | 0x80);
} };
const get = (x) => [0x20, x], set = (x) => [0x21, x], c32 = (n) => [0x41, ...sleb(n)];
const [i, p, q, end, acc, s] = [6, 7, 8, 9, 10, 11]; // locals after the six parameters
const ACC = [acc, 12, 13, 14]; // four v128 accumulators
const load = (base, off) => [...get(base), ...c32(off), 0x6a, 0xfd, 0x00, 0, 0]; // v128.load at base + off
const fma = (a, off) => [...get(a), ...load(p, off), ...load(q, off), 0xfd, 0xe6, 0x01, 0xfd, 0xe4, 0x01, ...set(a)];
// The dense kernel, assembled by hand from the wasm binary format so that no build step is needed:
// dense(w, z, out, bias, rows, cols) computes out[i] = bias[i] + dot(row i of w, z) over byte offsets into
// the imported memory "env.mem". cols must be a multiple of 16.
const DENSE_BODY = [
  ...c32(0), ...set(i),
  0x02, 0x40, 0x03, 0x40, // block, loop over rows
  ...get(i), ...get(4), 0x4e, 0x0d, 1, // i >= rows: leave
  ...ACC.flatMap((a) => [0xfd, 0x0c, ...new Array(16).fill(0), ...set(a)]), // accumulators = 0
  ...get(i), ...get(5), 0x6c, ...c32(4), 0x6c, ...get(0), 0x6a, ...set(p), // p = w + 4 * i * cols
  ...get(1), ...get(5), ...c32(4), 0x6c, 0x6a, ...set(end), ...get(1), ...set(q), // q = z .. end
  0x02, 0x40, 0x03, 0x40, // block, loop over columns, 16 at a time
  ...get(q), ...get(end), 0x4f, 0x0d, 1,
  ...ACC.flatMap((a, k) => fma(a, 16 * k)),
  ...get(p), ...c32(64), 0x6a, ...set(p), ...get(q), ...c32(64), 0x6a, ...set(q),
  0x0c, 0x00, 0x0b, 0x0b, // continue; end loop, end block
  ...get(acc), ...ACC.slice(1).flatMap((a) => [...get(a), 0xfd, 0xe4, 0x01]), ...set(acc), // sum the accumulators
  ...get(acc), 0xfd, 0x1f, 0, ...get(acc), 0xfd, 0x1f, 1, 0x92, // horizontal sum of the lanes
  ...get(acc), 0xfd, 0x1f, 2, ...get(acc), 0xfd, 0x1f, 3, 0x92, 0x92, ...set(s),
  ...get(2), ...get(i), ...c32(4), 0x6c, 0x6a, // address out + 4 i
  ...get(3), ...get(i), ...c32(4), 0x6c, 0x6a, 0x2a, 0x02, 0x00, ...get(s), 0x92, // bias[i] + sum
  0x38, 0x02, 0x00,
  ...get(i), ...c32(1), 0x6a, ...set(i),
  0x0c, 0x00, 0x0b, 0x0b, // continue; end loop, end block
  0x0b,
];
const fbody = [4, 4, I32, 1, V128, 1, F32, 3, V128, ...DENSE_BODY]; // local groups, then the code
const DENSE_WASM = new Uint8Array([
  0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
  ...sec(1, [1, 0x60, 6, ...new Array(6).fill(I32), 0]),
  ...sec(2, [1, ...str('env'), ...str('mem'), 0x02, 0x00, 1]),
  ...sec(3, [1, 0]),
  ...sec(7, [1, ...str('dense'), 0x00, 0]),
  ...sec(10, [1, ...leb(fbody.length), ...fbody]),
]);
const KERNEL = globalThis.WebAssembly?.validate(DENSE_WASM) ? new WebAssembly.Module(DENSE_WASM) : null;

export class PolicyNet {
  constructor(meta, buffer) {
    this.hidden = meta.hidden;
    this.blocks = meta.blocks;
    const H = this.hidden, sizes = meta.tensors.map((t) => t.shape.reduce((a, b) => a * b, 1));
    const inW = meta.tensors.find((t) => t.name === 'trunk.inp.weight');
    const C = Math.ceil(inW.shape[1] / 16) * 16; // input width, padded to a multiple of 16
    const floats = sizes.reduce((a, b) => a + b, 0) + H * C + C + 3 * H + 56 + 112 + 8;
    this.useKernel = KERNEL !== null && H % 16 === 0;
    this.mem = this.useKernel ? new WebAssembly.Memory({ initial: Math.ceil((floats * 4) / 65536) }) : null;
    const arena = new Float32Array(this.mem ? this.mem.buffer : floats);
    // All weights and scratch live in one arena, so the kernel can address any of them by offset.
    let top = 0;
    const region = (n) => { const r = arena.subarray(top, top + n); top += n; return r; };
    this.p = {};
    meta.tensors.forEach((t, k) => {
      const raw = new Uint16Array(buffer, t.offset, sizes[k]), w = region(sizes[k]);
      for (let i = 0; i < w.length; i++) w[i] = half(raw[i]);
      this.p[t.name] = w;
    });
    // Input layer rows padded with zeros to C columns, so that it is a plain dense layer too.
    const W = this.p['trunk.inp.weight'], D = W.length / H, Wp = region(H * C);
    for (let i = 0; i < H; i++) Wp.set(W.subarray(i * D, (i + 1) * D), i * C);
    this.p['trunk.inp.weight'] = Wp;
    this.xin = region(C);
    this.h = region(H);
    this.z = region(H);
    this.tmp = region(H);
    this.logits = region(56);
    this.read = region(112);
    this.move = region(8);
    this.kernel = this.useKernel ? new WebAssembly.Instance(KERNEL, { env: { mem: this.mem } }).exports.dense : null;
  }

  static async load(base) {
    const [meta, bin] = await Promise.all([
      fetch(`${base}/policy.json`).then((r) => r.json()),
      fetch(`${base}/policy.bin`).then((r) => r.arrayBuffer()),
    ]);
    return new PolicyNet(meta, bin);
  }

  #norm(k) {
    const { h, z, hidden: H } = this;
    const g = this.p[`trunk.norms.${k}.weight`], b = this.p[`trunk.norms.${k}.bias`];
    let mean = 0, varr = 0;
    for (let i = 0; i < H; i++) mean += h[i];
    mean /= H;
    for (let i = 0; i < H; i++) varr += (h[i] - mean) ** 2;
    const inv = 1 / Math.sqrt(varr / H + 1e-5);
    for (let i = 0; i < H; i++) z[i] = (h[i] - mean) * inv * g[i] + b[i];
  }

  /** out = W input + b for the named layer. */
  #dense(name, out, input = this.z) {
    const W = this.p[`${name}.weight`], B = this.p[`${name}.bias`], n = input.length;
    if (this.kernel) {
      this.kernel(W.byteOffset, input.byteOffset, out.byteOffset, B.byteOffset, out.length, n);
      return;
    }
    for (let i = 0, k = 0; i < out.length; i++) {
      let s0 = B[i], s1 = 0, s2 = 0, s3 = 0;
      for (let j = 0; j < n; j += 4, k += 4) {
        s0 += W[k] * input[j];
        s1 += W[k + 1] * input[j + 1];
        s2 += W[k + 2] * input[j + 2];
        s3 += W[k + 3] * input[j + 3];
      }
      out[i] = s0 + s1 + s2 + s3;
    }
  }

  /** Residual block: h += relu(W z + b). */
  #residual(name) {
    const { h, tmp, hidden: H } = this;
    this.#dense(name, tmp);
    for (let i = 0; i < H; i++) if (tmp[i] > 0) h[i] += tmp[i];
  }

  #scoreMoves(x) {
    const empty = x[EMPTY] === 1, fives = x[VARIANT + FIVES] === 1;
    const left = empty ? 0 : x.indexOf(1, ENDS) - ENDS;
    const right = empty ? 0 : x.indexOf(1, ENDS + 7) - ENDS - 7;
    const ld = x[DOUBLES], rd = x[DOUBLES + 1];
    const same = left === right && (!fives || ld === rd);
    const w = this.move;
    for (let t = 0; t < 28; t++) {
      if (!x[t]) continue;
      const [a, b] = TILES[t], dbl = +(a === b);
      for (let side = 0; side < 2; side++) {
        const here = side ? right : left, other = empty ? a : side ? left : right;
        if ((side && (empty || same)) || (!empty && here !== a && here !== b)) continue;
        const next = empty || here === a ? b : a;
        const total = empty ? a + b : next * (1 + dbl) + other * (1 + (side ? ld : rd));
        const pts = fives && total % 5 === 0 ? total : 0;
        const ownNext = x[OWN_SUITS + next] - 1 / 7;
        const ownOther = next === other ? 0 : x[OWN_SUITS + other] - +(other === a || other === b) / 7;
        this.logits[t * 2 + side] +=
          w[0] * (next / 6) + w[1] * (other / 6) + w[2] * ownNext + w[3] * ownOther +
          w[4] * (pts / 24) + w[5] * x[NEXT_VOID + next] * x[NEXT_VOID + other] +
          w[6] * x[SECOND_VOID + next] * x[SECOND_VOID + other] + w[7] * dbl;
      }
    }
  }

  /** Returns shared buffers: copy them if you need them after the next call. */
  forward(x, wantRead = true) {
    const { h, xin, hidden: H } = this;
    xin.set(x);
    let pip = 0;
    while (pip < 7 && xin[ENDS + pip] === xin[ENDS + 7 + pip]) pip++;
    const swapEnds = pip < 7 ? xin[ENDS + 7 + pip] === 1 : xin[DOUBLES] > xin[DOUBLES + 1];
    if (swapEnds) {
      for (let i = ENDS; i < ENDS + 7; i++) {
        const a = xin[i];
        xin[i] = xin[i + 7];
        xin[i + 7] = a;
      }
      const d = xin[DOUBLES];
      xin[DOUBLES] = xin[DOUBLES + 1];
      xin[DOUBLES + 1] = d;
    }
    // The engine keeps interchangeable moves on physical side 0.
    const swapAction = swapEnds && (pip < 7 || xin[VARIANT + FIVES] === 1);
    this.#dense('trunk.inp', h, xin);
    for (let i = 0; i < H; i++) if (h[i] < 0) h[i] = 0;
    for (let k = 0; k < this.blocks; k++) {
      this.#norm(k);
      this.#residual(`trunk.fc.${k}`);
    }
    this.#norm(this.blocks);
    this.#dense('pi', this.logits);
    this.#dense('move', this.move);
    this.#scoreMoves(xin);
    if (swapAction) {
      for (let i = 0; i < 56; i += 2) {
        const a = this.logits[i];
        this.logits[i] = this.logits[i + 1];
        this.logits[i + 1] = a;
      }
    }
    if (wantRead) this.#dense('read', this.read);
    return this;
  }
}

/** Probabilities over the legal actions. */
export function softmaxLegal(logits, legal, temperature = 1) {
  const n = legal.length, p = new Float32Array(n);
  let top = -Infinity, sum = 0;
  for (let i = 0; i < n; i++) if (legal[i] && logits[i] > top) top = logits[i];
  for (let i = 0; i < n; i++) if (legal[i]) sum += p[i] = Math.exp((logits[i] - top) / temperature);
  for (let i = 0; i < n; i++) p[i] /= sum;
  return p;
}
