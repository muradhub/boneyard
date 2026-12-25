// Everything on the table is drawn here at start-up; the game ships no images.
import * as T from '../vendor/three.js';
import { TILES } from './tiles.js';

const canvas = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });
const rng = (s) => () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;

export const TILE_SETS = {
  ebony: { name: 'Ebony', body: '#202328', edge: '#636a76', line: '#7d7563', pip: '#f3ecd9', rough: 0.34 },
  ivory: { name: 'Ivory', body: '#f1e8d2', edge: '#cdbd96', line: '#b39a68', pip: '#1a1b1e', rough: 0.3 },
  cobalt: { name: 'Cobalt', body: '#2340a8', edge: '#6d8ae6', line: '#8ea4e8', pip: '#fff6dd', rough: 0.32 },
};

// Brass spinner pin.
function pin(c, x, y, r) {
  const g = c.createRadialGradient(x - 3, y - 3, 1, x, y, r + 0.5);
  g.addColorStop(0, '#ffe9a8');
  g.addColorStop(0.6, '#c99a3a');
  g.addColorStop(1, '#7c5a18');
  c.fillStyle = g;
  c.beginPath();
  c.arc(x, y, r, 0, 7);
  c.fill();
}

/**
 * The body of a tile, laid over it from above and below: plain stone, with the maker's mark on the back.
 * The mark stays clear of the rim, so the sides come out plain and the face plate hides it on top.
 */
export function tileBack(set, anisotropy) {
  const W = 512, H = 256, el = canvas(W, H), c = el.getContext('2d');
  c.fillStyle = set.body;
  c.fillRect(0, 0, W, H);
  c.strokeStyle = set.line;
  c.lineWidth = 7;
  c.beginPath();
  c.roundRect(34, 34, W - 68, H - 68, 22);
  c.stroke();
  c.beginPath();
  for (const [x, y] of [[-58, 0], [0, -48], [58, 0], [0, 48]]) c.lineTo(W / 2 + x, H / 2 + y);
  c.closePath();
  c.stroke();
  pin(c, W / 2, H / 2, 15);
  const map = new T.CanvasTexture(el);
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = anisotropy;
  return map;
}

/** A soft square: the shade where a tile meets the table. Computed, as Safari has no canvas blur. */
export function contactShade() {
  const N = 128, el = canvas(N, N), c = el.getContext('2d'), img = c.createImageData(N, N);
  const side = (i) => { // 0 at the border, 1 inside, half way at 0.2
    const t = Math.min(1, Math.min(i + 0.5, N - i - 0.5) / N / 0.4);
    return t * t * (3 - 2 * t);
  };
  for (let i = 0; i < N * N; i++) {
    img.data.fill(255 * side(i % N) * side(Math.floor(i / N)), i * 4, i * 4 + 3);
    img.data[i * 4 + 3] = 255;
  }
  c.putImageData(img, 0, 0);
  return new T.CanvasTexture(el);
}

const SPOTS = {
  0: [], 1: [[0, 0]], 2: [[-1, -1], [1, 1]], 3: [[-1, -1], [0, 0], [1, 1]],
  4: [[-1, -1], [1, -1], [-1, 1], [1, 1]], 5: [[-1, -1], [1, -1], [0, 0], [-1, 1], [1, 1]],
  6: [[-1, -1], [0, -1], [1, -1], [-1, 1], [0, 1], [1, 1]],
};

/** Colour and normal maps for all 28 faces. Pips and the centre line are carved in. */
export function tileFaces(set, anisotropy) {
  const W = 384, H = 192, R = 17.5, STEP = 46;
  return TILES.map(([a, b]) => {
    const color = canvas(W, H), c = color.getContext('2d');
    c.fillStyle = set.body;
    c.fillRect(0, 0, W, H);
    const pits = [[a, W * 0.25], [b, W * 0.75]].flatMap(([v, cx]) =>
      SPOTS[v].map(([x, y]) => [cx + y * STEP, H / 2 + x * STEP]));
    c.fillStyle = set.pip;
    for (const [x, y] of pits) {
      c.beginPath();
      c.arc(x, y, R, 0, 7);
      c.fill();
    }
    c.fillStyle = 'rgba(0,0,0,.38)';
    c.fillRect(W / 2 - 2.5, 20, 5, H - 40);
    pin(c, W / 2, H / 2, 9.5);

    const normal = canvas(W, H), n = normal.getContext('2d');
    const img = n.createImageData(W, H), px = img.data;
    for (let i = 0; i < px.length; i += 4) [px[i], px[i + 1], px[i + 2], px[i + 3]] = [128, 128, 255, 255];
    const bowl = (cx, cy, r, depth) => {
      for (let y = Math.floor(cy - r - 2); y <= cy + r + 2; y++) {
        for (let x = Math.floor(cx - r - 2); x <= cx + r + 2; x++) {
          const dx = (x - cx) / r, dy = (y - cy) / r, d = Math.hypot(dx, dy);
          if (d > 1) continue;
          const k = (y * W + x) * 4, s = depth * Math.min(1, (1 - d) * 6);
          px[k] = 128 + dx * 127 * s;
          px[k + 1] = 128 - dy * 127 * s;
          px[k + 2] = 255 * Math.sqrt(Math.max(0, 1 - (d * s) ** 2));
        }
      }
    };
    pits.forEach(([x, y]) => bowl(x, y, R + 0.5, 0.8));
    bowl(W / 2, H / 2, 10, -0.7);
    for (let y = 20; y < H - 20; y++) {
      if (Math.abs(y - H / 2) < 10) continue;
      for (const [x, v] of [[W / 2 - 3, -70], [W / 2 - 2, -40], [W / 2 + 1, 40], [W / 2 + 2, 70]]) {
        px[(y * W + x) * 4] = 128 + v;
      }
    }
    n.putImageData(img, 0, 0);
    const map = new T.CanvasTexture(color);
    map.colorSpace = T.SRGBColorSpace;
    const normalMap = new T.CanvasTexture(normal);
    map.anisotropy = normalMap.anisotropy = anisotropy;
    return { map, normalMap };
  });
}

/** Poured terrazzo: stone chips scattered in pale plaster. */
export function terrazzo(anisotropy) {
  const S = 1536, el = canvas(S, S), c = el.getContext('2d'), r = rng(77);
  c.fillStyle = '#dbe2d8';
  c.fillRect(0, 0, S, S);
  const tones = ['#b7c5ba', '#a3b5ac', '#c6cbb6', '#eef1ea', '#8fa5a1', '#d3bd9b', '#7b9493', '#f7f8f3'];
  const chip = (x, y, size, tone) => {
    const k = 5 + Math.floor(r() * 3), turn = r() * 6.3, squash = 0.55 + r() * 0.45;
    const pts = Array.from({ length: k }, (_, i) => {
      const a = turn + (i / k) * Math.PI * 2, d = size * (0.65 + r() * 0.5);
      return [Math.cos(a) * d, Math.sin(a) * d * squash];
    });
    c.fillStyle = tone;
    for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) {
      if (x + ox < -60 || x + ox > S + 60 || y + oy < -60 || y + oy > S + 60) continue;
      c.beginPath();
      pts.forEach(([px, py]) => c.lineTo(x + ox + px, y + oy + py));
      c.fill();
    }
  };
  for (let i = 0; i < 5200; i++) chip(r() * S, r() * S, 2 + r() * 4, tones[Math.floor(r() * tones.length)]);
  for (let i = 0; i < 720; i++) chip(r() * S, r() * S, 8 + r() * 17, tones[Math.floor(r() * tones.length)]);
  const map = new T.CanvasTexture(el);
  map.colorSpace = T.SRGBColorSpace;
  map.wrapS = map.wrapT = T.RepeatWrapping;
  map.repeat.set(5, 5);
  map.anisotropy = anisotropy;
  return map;
}

/** Gaussian-like blur of a one-colour drawing: three box blurs of its alpha. Safari has no canvas filter. */
function soften(c, sigma) {
  const { width: w, height: h } = c.canvas, img = c.getImageData(0, 0, w, h), px = img.data;
  const R = Math.max(1, Math.round(sigma * 0.94));
  let a = new Float32Array(w * h), b = new Float32Array(w * h);
  for (let i = 0; i < a.length; i++) a[i] = px[i * 4 + 3];
  const pass = (lines, n, line, step) => {
    for (let k = 0; k < lines; k++) {
      let sum = 0;
      for (let i = -R; i < n; i++) {
        if (i + R < n) sum += a[k * line + (i + R) * step];
        if (i - R - 1 >= 0) sum -= a[k * line + (i - R - 1) * step];
        if (i >= 0) b[k * line + i * step] = sum / (2 * R + 1);
      }
    }
    [a, b] = [b, a];
  };
  for (let k = 0; k < 3; k++) {
    pass(h, w, w, 1);
    pass(w, h, 1, w);
  }
  const [r, g, bl] = [0x16, 0x30, 0x2c];
  for (let i = 0; i < a.length; i++) [px[i * 4], px[i * 4 + 1], px[i * 4 + 2], px[i * 4 + 3]] = [r, g, bl, a[i]];
  c.putImageData(img, 0, 0);
}

/** Light falling through a tree, as a small animated stencil for the sun. */
export class LeafShade {
  constructor() {
    this.S = 320;
    // Half size and no mipmaps: it is uploaded while the game runs, and the leaves are a blur anyway.
    this.el = canvas(this.S / 2, this.S / 2);
    this.ctx = this.el.getContext('2d');
    this.ctx.scale(0.5, 0.5);
    this.layers = [[11, 26, 5], [23, 34, 9], [5, 20, 3]].map(([seed, count, blur]) => {
      const l = canvas(this.S * 1.5, this.S * 1.5), c = l.getContext('2d'), r = rng(seed);
      c.strokeStyle = c.fillStyle = '#16302c';
      // Sprigs hang in from the corners so the middle of the table stays bright.
      for (let i = 0; i < count; i++) {
        const side = r() * Math.PI * 2, reach = 150 + r() * 95;
        let x = l.width / 2 + Math.cos(side) * reach, y = l.height / 2 + Math.sin(side) * reach;
        let dir = side + Math.PI + (r() - 0.5) * 1.8;
        c.lineWidth = 2;
        for (let k = 0; k < 7; k++) {
          const nx = x + Math.cos(dir) * 11, ny = y + Math.sin(dir) * 11;
          c.beginPath();
          c.moveTo(x, y);
          c.lineTo(nx, ny);
          c.stroke();
          for (const s of [-1, 1]) {
            c.beginPath();
            c.ellipse(nx + Math.cos(dir + s) * 9, ny + Math.sin(dir + s) * 9, 10, 4, dir + s * 0.9, 0, 7);
            c.fill();
          }
          [x, y] = [nx, ny];
          dir += (r() - 0.5) * 0.5;
        }
      }
      soften(c, blur);
      return l;
    });
    this.map = new T.CanvasTexture(this.el);
    Object.assign(this.map, { colorSpace: T.SRGBColorSpace, generateMipmaps: false, minFilter: T.LinearFilter });
    this.draw(0);
  }

  draw(t) {
    const { ctx: c, S } = this;
    c.globalAlpha = 1;
    c.fillStyle = '#fff';
    c.fillRect(0, 0, S, S);
    c.globalAlpha = 0.8;
    this.layers.forEach((l, i) => {
      const w = 0.35 + i * 0.13;
      c.save();
      c.translate(S / 2 + Math.sin(t * w + i * 2) * 5, S / 2 + Math.cos(t * w * 0.8 + i) * 4);
      c.rotate(Math.sin(t * w * 0.6 + i) * 0.03);
      c.drawImage(l, -l.width / 2, -l.height / 2);
      c.restore();
    });
    this.map.needsUpdate = true;
  }
}
