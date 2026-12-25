// Forward pass of the trained policy in plain JavaScript.
const half = (h) => {
  const s = h & 0x8000 ? -1 : 1, e = (h >> 10) & 31, f = h & 1023;
  if (e === 0) return s * f * 2 ** -24;
  return s * (1 + f / 1024) * 2 ** (e - 15);
};

export class PolicyNet {
  constructor(meta, buffer) {
    this.hidden = meta.hidden;
    this.blocks = meta.blocks;
    this.p = {};
    for (const t of meta.tensors) {
      const size = t.shape.reduce((a, b) => a * b, 1);
      const raw = new Uint16Array(buffer, t.offset, size);
      const w = new Float32Array(size);
      for (let i = 0; i < size; i++) w[i] = half(raw[i]);
      this.p[t.name] = w;
    }
    // Input weights by column: the features are mostly zeros, so we only visit the rest.
    const H = this.hidden, W = this.p['trunk.inp.weight'], D = W.length / H;
    this.inCols = new Float32Array(W.length);
    for (let i = 0; i < H; i++) for (let j = 0; j < D; j++) this.inCols[j * H + i] = W[i * D + j];
    this.h = new Float32Array(H);
    this.z = new Float32Array(H);
    this.logits = new Float32Array(56);
    this.read = new Float32Array(112);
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

  #dense(name, out, add) {
    const W = this.p[`${name}.weight`], B = this.p[`${name}.bias`], z = this.z, H = this.hidden;
    for (let i = 0, k = 0; i < out.length; i++) {
      let s0 = B[i], s1 = 0, s2 = 0, s3 = 0;
      for (let j = 0; j < H; j += 4, k += 4) {
        s0 += W[k] * z[j];
        s1 += W[k + 1] * z[j + 1];
        s2 += W[k + 2] * z[j + 2];
        s3 += W[k + 3] * z[j + 3];
      }
      const s = s0 + s1 + s2 + s3;
      if (!add) out[i] = s;
      else if (s > 0) out[i] += s;
    }
  }

  /** Returns shared buffers: copy them if you need them after the next call. */
  forward(x, wantRead = true) {
    const { h, inCols, hidden: H } = this;
    h.set(this.p['trunk.inp.bias']);
    for (let j = 0; j < x.length; j++) {
      const v = x[j];
      if (v === 0) continue;
      for (let i = 0, k = j * H; i < H; i++, k++) h[i] += v * inCols[k];
    }
    for (let i = 0; i < H; i++) if (h[i] < 0) h[i] = 0;
    for (let k = 0; k < this.blocks; k++) {
      this.#norm(k);
      this.#dense(`trunk.fc.${k}`, h, true);
    }
    this.#norm(this.blocks);
    this.#dense('pi', this.logits, false);
    if (wantRead) this.#dense('read', this.read, false);
    return this;
  }
}

/** Probabilities over the legal actions. */
export function softmaxLegal(logits, legal, temperature = 1) {
  const p = new Float32Array(56);
  let top = -Infinity, sum = 0;
  for (let i = 0; i < 56; i++) if (legal[i] && logits[i] > top) top = logits[i];
  for (let i = 0; i < 56; i++) if (legal[i]) sum += p[i] = Math.exp((logits[i] - top) / temperature);
  for (let i = 0; i < 56; i++) p[i] /= sum;
  return p;
}
