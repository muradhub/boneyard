// Everything on the table is drawn here at start-up; the game ships no images.
import * as T from '../vendor/three.js';
import { TILES } from './tiles.js';

const canvas = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });
const rng = (s) => () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;

export const TILE_SETS = {
  ebony: { name: 'Ebony', body: '#1b1d21', pip: '#f3ecd9', rough: 0.34 },
  ivory: { name: 'Ivory', body: '#f1e8d2', pip: '#1a1b1e', rough: 0.3 },
  cobalt: { name: 'Cobalt', body: '#2340a8', pip: '#fff6dd', rough: 0.32 },
};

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
    // Brass spinner pin.
    const g = c.createRadialGradient(W / 2 - 3, H / 2 - 3, 1, W / 2, H / 2, 10);
    g.addColorStop(0, '#ffe9a8');
    g.addColorStop(0.6, '#c99a3a');
    g.addColorStop(1, '#7c5a18');
    c.fillStyle = g;
    c.beginPath();
    c.arc(W / 2, H / 2, 9.5, 0, 7);
    c.fill();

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

/** Light falling through a tree, as a small animated stencil for the sun. */
export class LeafShade {
  constructor() {
    this.S = 320;
    this.el = canvas(this.S, this.S);
    this.ctx = this.el.getContext('2d');
    this.layers = [[11, 26, 5], [23, 34, 9], [5, 20, 3]].map(([seed, count, blur]) => {
      const l = canvas(this.S * 1.5, this.S * 1.5), c = l.getContext('2d'), r = rng(seed);
      c.filter = `blur(${blur}px)`;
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
      return l;
    });
    this.map = new T.CanvasTexture(this.el);
    this.map.colorSpace = T.SRGBColorSpace;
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
