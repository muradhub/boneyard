// The table for browsers that draw 3D on the processor: graphics acceleration is switched off, or there is no chip.
// A lit 3D frame takes a third of a second there. Flat drawing is quick, though, so the table top is lit in 3D once
// and kept as a picture, and tiles are drawn over it as flat shapes, put in perspective by the very same camera.
import * as T from '../vendor/three.js';
import { canvas, contactShade, faceSpot } from './textures.js';

/** True if the browser would draw 3D on the processor. */
export function slowGraphics() {
  const open = (o) => canvas(1, 1).getContext('webgl2', o);
  const close = (gl) => gl.getExtension('WEBGL_lose_context')?.loseContext();
  let gl = open({ failIfMajorPerformanceCaveat: true });
  if (!gl) {
    gl = open(); // no 3D of any kind is for the renderer to report
    if (gl) close(gl);
    return Boolean(gl);
  }
  const x = gl.getExtension('WEBGL_debug_renderer_info');
  const name = x ? gl.getParameter(x.UNMASKED_RENDERER_WEBGL) : '';
  close(gl);
  return /swiftshader|llvmpipe|softpipe|basic render/i.test(name);
}

const HALF = [0.98, 0.2, 0.48], ROUND = 0.07; // half a tile along each axis, and how far its edges are rounded
const CORNERS = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [i & 1 ? 1 : -1, i & 2 ? 1 : -1, i & 4 ? 1 : -1]);
const css = (rgb) => `rgb(${rgb.map((v) => Math.round(Math.min(1, v) * 255))})`;
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);

/** The outline around some points, always turning the same way. */
function hull(points) {
  const p = points.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (list) => {
    const out = [];
    for (const c of list) {
      for (;;) {
        const a = out.at(-2), b = out.at(-1);
        if (!a || (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) > 0) break;
        out.pop();
      }
      out.push(c);
    }
    out.pop();
    return out;
  };
  return [...half(p), ...half(p.reverse())];
}

function trace(c, points) {
  points.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
  c.closePath();
}

export class Painter {
  #at; // where the camera sees a point, in pixels of the canvas

  /** el: the canvas in the page. table: the Table3D whose tiles, lamps and camera are used. */
  constructor(el, table) {
    Object.assign(this, { el, table, c: el.getContext('2d', { alpha: false }), ground: canvas(1, 1), lit: false, baked: null });
    const { image } = contactShade(), c = (this.patch = canvas(image.width, image.height)).getContext('2d');
    const px = image.getContext('2d').getImageData(0, 0, image.width, image.height);
    for (let i = 0; i < px.data.length; i += 4) px.data.set([11, 23, 20, px.data[i] * 0.42], i);
    c.putImageData(px, 0, 0);
  }

  /** Light, view or resolution changed: the table top has to be lit again. */
  relight() {
    this.lit = false;
    this.baked = null;
  }

  /** Tiles got other colours. */
  repaint() {
    this.baked = null;
  }

  /** Lights the table top and keeps the picture. */
  #light() {
    const { renderer, scene, camera, table: top } = this.table, { width, height } = renderer.domElement;
    for (const o of scene.children) if (o.isMesh) o.visible = o === top;
    renderer.render(scene, camera);
    Object.assign(this.ground, { width, height });
    this.ground.getContext('2d').drawImage(renderer.domElement, 0, 0); // at once: a 3D canvas forgets what it showed
    Object.assign(this.el, { width, height });
    this.lit = true;
  }

  /** The light on a surface that faces `n`, as a factor for red, green and blue. */
  #shine(n, p) {
    const { sun, sky, room } = this.table, up = 0.5 + 0.5 * n[1];
    const to = [sun.position.x - p.x, sun.position.y - p.y, sun.position.z - p.z], far = Math.hypot(...to);
    // The lamp shines at the middle of the table and fades towards the rim of its cone.
    const off = sun.position.dot(new T.Vector3(...to)) / far / sun.position.length();
    const pool = T.MathUtils.smoothstep(off, Math.cos(sun.angle), Math.cos(sun.angle * (1 - sun.penumbra)));
    const facing = Math.max(0, (n[0] * to[0] + n[1] * to[1] + n[2] * to[2]) / far) * 0.85 * sun.intensity * pool;
    return ['r', 'g', 'b'].map((k) => (((sky.groundColor[k] * (1 - up) + sky.color[k] * up) * sky.intensity
      + room.intensity + sun.color[k] * facing) / Math.PI) ** (1 / 2.2));
  }

  /** Faces and backs at full size, half and a quarter, in the light of the middle of the table and in that of your hand. */
  #bake() {
    const { set, faces, bodyMat, tilt } = this.table, turn = tilt + 0.12;
    const lights = [this.#shine([0, 1, 0], { x: 0, y: 0, z: 0 }), this.#shine([0, Math.cos(turn), Math.sin(turn)], this.table.at(0, -0.77, 1.1))];
    const sizes = (image, light) => [1, 2, 4].map((k) => {
      const out = canvas(image.width / k, image.height / k), c = out.getContext('2d');
      c.imageSmoothingQuality = 'high';
      const fill = (how, v) => {
        c.globalCompositeOperation = how;
        c.fillStyle = css(v);
        c.fillRect(0, 0, out.width, out.height);
      };
      c.drawImage(image, 0, 0, out.width, out.height);
      fill('multiply', light);
      fill('color-dodge', light.map((v) => Math.max(0, 1 - 1 / v))); // what is brighter than the drawing itself
      return out;
    });
    const body = rgb(set.body), edge = rgb(set.edge);
    this.baked = { body, rim: body.map((v, i) => v + (edge[i] - v) * 0.3),
      in: lights.map((light) => ({ light, front: sizes(faces.material.map.image, light), back: sizes(bodyMat.map.image, light) })) };
  }

  draw() {
    const { table, c } = this, { camera, tiles, sun } = table;
    if (!this.lit) this.#light();
    if (!this.baked) this.#bake();
    const { width: w, height: h } = this.el;
    const v = new T.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).elements;
    this.#at = (x, y, z) => {
      const d = v[3] * x + v[7] * y + v[11] * z + v[15];
      return [((v[0] * x + v[4] * y + v[8] * z + v[12]) / d + 1) * w / 2, (1 - (v[1] * x + v[5] * y + v[9] * z + v[13]) / d) * h / 2];
    };
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.drawImage(this.ground, 0, 0);
    const held = new Set(table.sheet ? [] : table.hand.filter((i) => i !== table.drag));
    const all = tiles.map((m, i) => {
      m.updateMatrixWorld();
      return { m, i, held: held.has(i), far: camera.position.distanceTo(m.position) };
    }).filter(({ m }) => m.position.y > -1);

    // The sun's shadow: tiles pressed flat, away from the lamp. All in one shape, so that none darkens another.
    c.beginPath();
    for (const { m, held: up } of all) if (!up) {
      const e = m.matrixWorld.elements, s = sun.position;
      trace(c, hull(CORNERS.map(([i, j, k]) => {
        const [x, y, z] = [0, 1, 2].map((r) => e[12 + r] + i * 0.95 * e[r] + j * 0.19 * e[4 + r] + k * 0.45 * e[8 + r]);
        const t = y / (s.y - y);
        return this.#at(x + (x - s.x) * t, 0, z + (z - s.z) * t);
      })));
    }
    c.fillStyle = 'rgba(13, 29, 26, 0.34)';
    c.fill();
    const patches = table.contact.geometry.attributes.position.array;
    for (const { i } of all) this.#image(this.patch, 0, 0, this.patch.width, this.patch.height, ...[0, 1, 2, 3].map((k) => this.#at(...patches.slice((i * 4 + k) * 3, (i * 4 + k) * 3 + 3))));
    for (const g of table.ghosts) if (g.visible) {
      g.updateMatrixWorld();
      this.#plate(g.matrixWorld.elements, 0, 0.05, 0.93, 0.43, 0.05, `rgba(255, 194, 26, ${g.material.opacity})`);
    }
    all.sort((a, b) => a.held - b.held || b.far - a.far);
    for (const { m, i, held: up } of all) {
      this.#tile(m, i, up);
      if (table.playable.has(i) && table.drag !== i) this.#plate(m.matrixWorld.elements, -1.17, 0.18, 0.05, 0.3, 0.028, '#ffc21a');
    }
  }

  /** Stretches part of an image over a spot given by its corners: bottom left, bottom right, top left, top right. */
  #image(image, sx, sy, sw, sh, a, b, d, e) {
    const { c } = this;
    // A flat canvas cannot foreshorten within a picture. On something as small as a tile that does not show.
    const ux = (b[0] - a[0] + e[0] - d[0]) / 2, uy = (b[1] - a[1] + e[1] - d[1]) / 2;
    const vx = (a[0] - d[0] + b[0] - e[0]) / 2, vy = (a[1] - d[1] + b[1] - e[1]) / 2;
    const x = (a[0] + b[0] + d[0] + e[0]) / 4, y = (a[1] + b[1] + d[1] + e[1]) / 4;
    c.setTransform(ux / sw, uy / sw, vx / sh, vy / sh, x - (ux + vx) / 2, y - (uy + vy) / 2);
    c.drawImage(image, sx, sy, sw, sh, 0, 0, sw, sh);
    c.setTransform(1, 0, 0, 1, 0, 0);
  }

  /** Fills a shape and, by a line with round corners around it, whatever is within `r` pixels of it. */
  #round(points, r, color) {
    const { c } = this;
    c.beginPath();
    trace(c, points);
    c.fillStyle = c.strokeStyle = color;
    c.fill();
    if (r < 0.3) return;
    c.lineWidth = 2 * r;
    c.lineJoin = 'round';
    c.stroke();
  }

  /** A flat plate on a tile (elements e of its matrix): x along it, y above its middle, half sizes and rounding. */
  #plate(e, x, y, hx, hz, r, color) {
    const at = (i, k) => this.#at(...[0, 1, 2].map((n) => e[12 + n] + (x + i * hx) * e[n] + y * e[4 + n] + k * hz * e[8 + n]));
    const [a, b, d, f] = [at(-1, -1), at(1, -1), at(1, 1), at(-1, 1)];
    const { c } = this;
    c.beginPath();
    trace(c, [a, b, d, f]);
    c.fillStyle = color;
    if (r >= 0.05) return c.fill(); // see-through: a line over its edge would show
    this.#round([a, b, d, f], (r * Math.hypot(d[0] - b[0], d[1] - b[1])) / (2 * hz), color);
  }

  #tile(m, i, held) {
    const { camera } = this.table, { body, rim } = this.baked, { light, front, back } = this.baked.in[+held], { c } = this;
    const e = m.matrixWorld.elements, p = m.position, s = m.scale.x;
    const point = (q) => this.#at(...[0, 1, 2].map((n) => e[12 + n] + q[0] * e[n] + q[1] * e[4 + n] + q[2] * e[8 + n]));
    const eye = [camera.position.x - p.x, camera.position.y - p.y, camera.position.z - p.z];
    const inner = HALF.map((v) => v - ROUND);
    const spots = CORNERS.map((k) => point(k.map((v, n) => v * inner[n])));
    const long = Math.hypot(spots[1][0] - spots[0][0], spots[1][1] - spots[0][1]), deep = Math.hypot(spots[4][0] - spots[0][0], spots[4][1] - spots[0][1]);
    const px = Math.max(long / (2 * inner[0]), deep / (2 * inner[2])); // pixels per unit, near enough
    const toward = eye.map((v) => v / Math.hypot(...eye));
    const edge = this.#shine([toward[0] * 0.4, 0.9, toward[2] * 0.4], p);
    this.#round(hull(spots), ROUND * px, css(rim.map((v, k) => v * edge[k])));
    // The two or three flat sides that can be seen, each in its own light.
    for (const axis of [0, 2, 1]) {
      const n = [0, 1, 2].map((k) => e[axis * 4 + k] / s), facing = n[0] * eye[0] + n[1] * eye[1] + n[2] * eye[2];
      const side = Math.sign(facing) || 1;
      if (Math.abs(facing) < HALF[axis] * s) continue; // seen from its edge, or not at all
      const glow = this.#shine(n.map((v) => v * side), p), [u, v] = [0, 1, 2].filter((k) => k !== axis);
      const flat = (a, b, grow = 0) => {
        const q = [0, 0, 0];
        q[axis] = side * HALF[axis];
        q[u] = a * (inner[u] + grow);
        q[v] = b * (inner[v] + grow);
        return point(q);
      };
      const shape = [flat(-1, -1), flat(1, -1), flat(1, 1), flat(-1, 1)];
      this.#round(shape, 0, css(body.map((x, k) => x * glow[k])));
      if (axis !== 1) continue;
      // A closed tile shows its back from either side; only faces that everyone may see are ever drawn.
      const open = m.userData.open && side > 0, set = open ? front : back;
      const [hx, hz] = open ? [0.9, 0.4] : [0.93, 0.43], y = side * HALF[1];
      const at = [point([-hx, y, hz]), point([hx, y, hz]), point([-hx, y, -hz]), point([hx, y, -hz])];
      const image = set[Math.max(0, Math.min(2, Math.floor(Math.log2((open ? 384 : 512) / Math.max(1, long)))))];
      const [x0, y0, w0, h0] = open ? faceSpot(i) : [0.0255, 0.052, 0.949, 0.896];
      this.#image(image, x0 * image.width, (open ? 1 - y0 - h0 : y0) * image.height, w0 * image.width, h0 * image.height, ...at);
      const less = glow.map((x, k) => Math.min(1, x / light[k]));
      if (Math.min(...less) > 0.98) continue;
      c.globalCompositeOperation = 'multiply'; // turned away from the lamp
      c.beginPath();
      trace(c, [at[0], at[1], at[3], at[2]]);
      c.fillStyle = css(less);
      c.fill();
      c.globalCompositeOperation = 'source-over';
    }
  }
}
