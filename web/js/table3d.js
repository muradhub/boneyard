// The table: lights, tiles, animation and picking. Knows nothing about rules.
import * as T from '../vendor/three.js';
import { TILES } from './tiles.js';
import { fitChain } from './layout.js';
import { LeafShade, TILE_SETS, terrazzo, tileFaces } from './textures.js';

const V = (x, y, z) => new T.Vector3(x, y, z);
const THICK = 0.4, UP = V(0, 1, 0);
// Just enough shine to look like stone; more would wash out the pips where the sun reflects.
const POLISH = { clearcoat: 0.1, clearcoatRoughness: 0.3, specularIntensity: 0.3 };
const ease = (t) => 1 - (1 - t) ** 3;

const LIGHT = {
  noon: { sun: '#fff0d2', power: 3.05, sky: '#c4dcec', ground: '#b9c4b4', fill: 0.62, env: 0.3, back: '#d7e0d9', pos: [-8, 25, -7], angle: 0.6 },
  evening: { sun: '#ffb45e', power: 5.0, sky: '#39517e', ground: '#1f2a3d', fill: 0.75, env: 0.16, back: '#131c2b', pos: [3, 17, -5], angle: 0.6 },
};

function basis(x, y) {
  return new T.Quaternion().setFromRotationMatrix(
    new T.Matrix4().makeBasis(x, y, new T.Vector3().crossVectors(x, y)));
}

export class Table3D {
  constructor(el, { reducedMotion = false } = {}) {
    this.el = el;
    this.calm = reducedMotion;
    this.speed = 1;
    const r = (this.renderer = new T.WebGLRenderer({ canvas: el, antialias: true, powerPreference: 'high-performance' }));
    r.shadowMap.enabled = true;
    r.shadowMap.type = T.PCFShadowMap;
    r.toneMapping = T.NeutralToneMapping;
    this.scene = new T.Scene();
    const pm = new T.PMREMGenerator(r);
    this.scene.environment = pm.fromScene(new T.RoomEnvironment(), 0.04).texture;
    this.camera = new T.PerspectiveCamera(30, 1, 1, 120);

    this.sky = new T.HemisphereLight();
    this.shade = new LeafShade();
    this.sun = new T.SpotLight();
    Object.assign(this.sun, { decay: 0, penumbra: 0.7, castShadow: true, map: this.shade.map });
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.radius = 4;
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.02;
    this.scene.add(this.sky, this.sun, this.sun.target);

    const aniso = r.capabilities.getMaxAnisotropy();
    const top = new T.Mesh(new T.PlaneGeometry(90, 90),
      new T.MeshStandardMaterial({ map: terrazzo(aniso), roughness: 0.62 }));
    top.rotation.x = -Math.PI / 2;
    top.receiveShadow = true;
    this.table = top;
    this.scene.add(top);

    const body = new T.RoundedBoxGeometry(1.96, THICK, 0.96, 4, 0.075);
    const face = new T.PlaneGeometry(1.8, 0.8);
    face.rotateX(-Math.PI / 2);
    face.translate(0, THICK / 2 + 0.0015, 0);
    this.bodyMat = new T.MeshPhysicalMaterial(POLISH);
    this.faces = TILES.map(() => new T.MeshPhysicalMaterial(POLISH));
    // Yellow tab above a hand tile that can be played.
    const tab = new T.RoundedBoxGeometry(0.15, 0.06, 0.66, 2, 0.028);
    const sun = new T.MeshBasicMaterial({ color: '#ffc21a', toneMapped: false });
    this.tiles = TILES.map((_, i) => {
      const g = new T.Group();
      const b = new T.Mesh(body, this.bodyMat), f = new T.Mesh(face, this.faces[i]);
      b.castShadow = b.receiveShadow = f.receiveShadow = true;
      const mark = new T.Mesh(tab, sun);
      mark.position.set(-1.17, THICK / 2 - 0.05, 0);
      mark.visible = false;
      g.add(b, f, mark);
      Object.assign(g.userData, { tile: i, mark, move: null });
      g.position.set(0, -5, 0);
      this.scene.add(g);
      return g;
    });

    this.ghosts = [0, 1].map((side) => {
      const m = new T.Mesh(new T.RoundedBoxGeometry(1.96, 0.1, 0.96, 3, 0.05),
        new T.MeshBasicMaterial({ color: '#ffc21a', transparent: true, opacity: 0.55 }));
      m.visible = false;
      m.userData.side = side;
      this.scene.add(m);
      return m;
    });

    this.chain = { first: null, left: [], right: [] };
    this.hand = [];
    this.racks = [];
    this.yard = [];
    this.playable = new Map();
    this.region = { x0: -0.72, x1: 0.72, y0: -0.4, y1: 0.6 };
    this.view = { scale: 1, ox: 0, oz: 0 };
    this.shift = 0; // where the seats at top and bottom centre themselves (-1..1)
    this.ray = new T.Raycaster();
    this.on = {};
    this.setTiles('ebony');
    this.setTime('noon');
    this.resize();
    this.#pointer();
    let last = 0;
    r.setAnimationLoop((now) => {
      if (document.hidden) return;
      this.#frame(now, Math.min(50, now - last));
      last = now;
    });
  }

  // ---------------------------------------------------------------- looks
  setTiles(name) {
    const set = TILE_SETS[name] ?? TILE_SETS.ebony;
    this.bodyMat.color.set(set.body);
    this.bodyMat.roughness = set.rough;
    tileFaces(set, this.renderer.capabilities.getMaxAnisotropy()).forEach((f, i) => {
      const m = this.faces[i];
      m.map?.dispose();
      m.normalMap?.dispose();
      Object.assign(m, f, { roughness: set.rough });
      m.needsUpdate = true;
    });
  }

  setTime(name) {
    const l = LIGHT[name] ?? LIGHT.noon;
    this.sun.color.set(l.sun);
    this.sun.intensity = l.power;
    this.sun.position.set(...l.pos);
    this.sun.angle = l.angle;
    this.sky.color.set(l.sky);
    this.sky.groundColor.set(l.ground);
    this.sky.intensity = l.fill;
    this.scene.environmentIntensity = l.env;
    this.scene.background = new T.Color(l.back);
  }

  // ---------------------------------------------------------------- geometry of the view
  resize() {
    const w = innerWidth, h = innerHeight, aspect = w / h;
    this.portrait = aspect < 0.85;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.setSize(w, h, false);
    const c = this.camera;
    c.aspect = aspect;
    // Keep at least 10.5 table units across on phones and 14 down on desktops.
    const tall = Math.max(14, 10.5 / aspect);
    const dist = tall / 2 / Math.tan(T.MathUtils.degToRad(c.fov / 2));
    const tilt = this.portrait ? 0.22 : 0.42;
    c.position.set(0, Math.cos(tilt) * dist, Math.sin(tilt) * dist);
    c.lookAt(0, 0, 0);
    c.updateProjectionMatrix();
    c.updateMatrixWorld();
    this.tilt = tilt;
    this.arrange(true);
  }

  /** Point on the horizontal plane at height y under a screen position (-1..1). */
  at(nx, ny, y = 0) {
    this.ray.setFromCamera(new T.Vector2(nx, ny), this.camera);
    return this.ray.ray.intersectPlane(new T.Plane(UP, -y), V(0, 0, 0)) ?? V(0, y, 0);
  }

  toScreen(p) {
    const q = p.clone().project(this.camera);
    return { x: ((q.x + 1) / 2) * innerWidth, y: ((1 - q.y) / 2) * innerHeight };
  }

  // ---------------------------------------------------------------- arranging
  /** Moves every tile to where it belongs. */
  arrange(instant = false, opts = {}) {
    const jobs = [];
    const go = (tile, target, o = {}) => jobs.push(this.#move(tile, target, { instant, ...opts, ...o }));
    this.#placeHand(go); // first: its height can change the room left for the chain
    this.#placeChain(go);
    this.#placeRacks(go);
    this.#placeYard(go);
    return Promise.all(jobs);
  }

  #placeChain(go) {
    if (this.chain.first == null) return;
    const g = this.region;
    const tl = this.at(g.x0, g.y1), tr = this.at(g.x1, g.y1), b = this.at(0, g.y0);
    const w = tr.x - tl.x, h = b.z - tl.z;
    const fit = fitChain(this.chain, w, h, this.limit, 1);
    this.limit = fit.limit;
    this.fit = fit;
    const s = fit.scale, { box } = fit;
    this.view = {
      scale: s,
      ox: (tl.x + tr.x) / 2 - (s * (box.x0 + box.x1)) / 2,
      oz: (tl.z + b.z) / 2 - (s * (box.z0 + box.z1)) / 2,
    };
    for (const [tile, spot] of fit.tiles) go(tile, this.#onTable(spot));
  }

  #onTable(spot, lift = 0) {
    const { scale: s, ox, oz } = this.view;
    return {
      p: V(ox + spot.x * s, (THICK / 2) * s + lift, oz + spot.z * s),
      q: new T.Quaternion().setFromAxisAngle(UP, spot.a),
      s,
    };
  }

  #handSpots() {
    const n = this.hand.length, max = this.portrait ? 8 : 14;
    const rows = Math.ceil(n / max) || 1, per = Math.ceil(n / rows);
    const y = 1.1, left = this.at(-0.93, -0.8, y), right = this.at(0.93, -0.8, y);
    const room = this.portrait ? right.x - left.x : (right.x - left.x) * (this.shift ? 0.42 : 0.62);
    const s = Math.min(this.portrait ? 1.25 : 1.3, room / (per * 1.12));
    this.handScale = s;
    const t = this.tilt + 0.12, down = V(0, -Math.sin(t), Math.cos(t)), out = V(0, Math.cos(t), Math.sin(t));
    const q = basis(down, out);
    return this.hand.map((tile, i) => {
      const row = Math.floor(i / per), inRow = Math.min(per, n - row * per);
      const base = this.at(this.shift, (this.portrait ? -0.72 : -0.77) + (rows - 1 - row) * 0.25 - (rows - 1) * 0.06, y);
      return { tile, p: V(base.x + (i - row * per - (inRow - 1) / 2) * s * 1.12, base.y, base.z), q, s, out, down };
    });
  }

  #placeHand(go) {
    const spots = this.#handSpots();
    // How far the hand reaches up from the bottom of the window, so controls can stay clear of it.
    if (spots.length) {
      const reach = Math.max(...spots.map((h) =>
        innerHeight - this.toScreen(h.p.clone().addScaledVector(h.down, -1.3 * h.s)).y));
      if (Math.abs(reach - (this.reach ?? 0)) > 2) this.on.reach?.((this.reach = reach));
    }
    for (const h of spots) {
      const live = this.playable.has(h.tile), hot = this.hot === h.tile || this.picked === h.tile;
      const p = h.p.clone().addScaledVector(h.down, hot ? -0.42 * h.s : live ? -0.13 * h.s : 0.04);
      if (hot) p.addScaledVector(h.out, 0.35);
      go(h.tile, { p, q: h.q, s: h.s }, this.quick ? { dur: 160, arc: 0 } : {});
    }
  }

  /** Screen anchor of a rack: top, left or right edge. */
  #rackFrame(where) {
    if (this.portrait) {
      const x = { left: -0.62, top: 0, right: 0.62 }[where];
      return { c: this.at(x, 0.76), run: V(1, 0, 0), out: V(0, 0, -1), room: 2.9, s: 0.62 };
    }
    if (where === 'top') return { c: this.at(this.shift, 0.8), run: V(1, 0, 0), out: V(0, 0, -1), room: 9, s: 0.86 };
    const side = where === 'left' ? -1 : 1;
    return { c: this.at(side * 0.88, 0.12), run: V(0, 0, 1), out: V(side, 0, 0), room: 6.4, s: 0.8 };
  }

  #placeRacks(go) {
    this.racks.forEach((rack) => {
      if (!rack) return;
      const f = this.#rackFrame(rack.where), n = rack.tiles.length;
      const step = Math.min(f.s * 1.1, f.room / Math.max(1, n));
      rack.tiles.forEach((tile, i) => {
        const off = (i - (n - 1) / 2) * step;
        if (rack.open) {
          // Hands are shown at the end of the round: tiles lie face up in front of the seat.
          const p = f.c.clone().addScaledVector(f.run, off).addScaledVector(f.out, -0.4);
          p.y = (THICK / 2) * f.s;
          go(tile, { p, q: basis(f.out.clone().negate(), UP), s: f.s });
        } else {
          const lean = 0.22, up = UP.clone().multiplyScalar(Math.cos(lean)).addScaledVector(f.out, -Math.sin(lean));
          const normal = f.out.clone().multiplyScalar(Math.cos(lean)).addScaledVector(UP, Math.sin(lean));
          const p = f.c.clone().addScaledVector(f.run, off);
          p.y = f.s * 0.98;
          go(tile, { p, q: basis(up.negate(), normal), s: f.s });
        }
      });
    });
  }

  #placeYard(go) {
    const flat = basis(V(0, 0, 1), V(0, -1, 0));
    const c = this.portrait ? this.at(0.8, -0.44) : this.at(this.shift ? 0.86 : -0.85, -0.42);
    this.yard.forEach((tile, i) => {
      const per = this.portrait ? 7 : 5, s = this.portrait ? 0.3 : 0.46;
      const x = (i % per) - (per - 1) / 2, z = Math.floor(i / per);
      const p = V(c.x + x * s * 1.1, (THICK / 2) * s, c.z + (z - 1) * s * 2.12);
      if (this.portrait) p.x -= 0.6;
      const wob = new T.Quaternion().setFromAxisAngle(UP, Math.sin(tile * 7.3) * 0.05);
      go(tile, { p, q: wob.multiply(flat), s });
    });
  }

  // ---------------------------------------------------------------- game events
  async deal({ hand, racks, yard }) {
    this.chain = { first: null, left: [], right: [] };
    this.limit = undefined;
    this.playable = new Map();
    this.picked = this.hot = null;
    this.showGhosts(null);
    this.hand = [];
    this.racks = racks.map((r) => r && { where: r.where, tiles: [], open: false });
    // Shuffle face down in the middle, then hand out.
    const all = [...hand, ...racks.flatMap((r) => r?.tiles ?? []), ...yard];
    const down = basis(V(1, 0, 0), V(0, -1, 0)), mid = this.at((this.region.x0 + this.region.x1) / 2, 0.12);
    await Promise.all(all.map((t, i) => {
      const a = i * 2.4, r = 0.5 + Math.sqrt(i) * 0.62;
      return this.#move(t, {
        p: V(mid.x + Math.cos(a) * r * 1.5, 0.2, mid.z + Math.sin(a) * r),
        q: new T.Quaternion().setFromAxisAngle(UP, i * 1.7).multiply(down), s: 0.8,
      }, { dur: 420, delay: i * 5, arc: 0.4 });
    }));
    this.on.sound?.('shuffle');
    this.hand = [...hand];
    racks.forEach((r, i) => { if (r) this.racks[i].tiles = [...r.tiles]; });
    this.yard = [...yard];
    let k = 0;
    const jobs = [];
    const go = (tile, target) => jobs.push(this.#move(tile, target, { dur: 480, delay: (k++) * 22, arc: 1.1 }));
    this.#placeHand(go);
    this.#placeRacks(go);
    this.#placeYard(go);
    await Promise.all(jobs);
  }

  async play(tile, side, rackIndex) {
    const from = rackIndex == null ? this.hand : this.racks[rackIndex].tiles;
    from.splice(from.indexOf(tile), 1);
    if (this.chain.first == null) this.chain.first = tile;
    else this.chain[side ? 'right' : 'left'].push(tile);
    this.picked = this.hot = this.drag = null;
    this.playable = new Map();
    this.showGhosts(null);
    const jobs = [];
    this.#placeChain((t, target) => jobs.push(t === tile
      ? this.#move(t, target, { dur: rackIndex == null ? 300 : 460, arc: 1.2, drop: true })
      : this.#move(t, target, { dur: 380, arc: 0 })));
    this.#placeHand((t, target) => this.#move(t, target, { dur: 300, arc: 0 }));
    this.#placeRacks((t, target) => this.#move(t, target, { dur: 300, arc: 0 }));
    await Promise.all(jobs);
    this.on.sound?.('place');
  }

  async draw(tiles, rackIndex) {
    for (const t of tiles) {
      this.yard.splice(this.yard.indexOf(t), 1);
      (rackIndex == null ? this.hand : this.racks[rackIndex].tiles).push(t);
      this.on.sound?.('draw');
      await this.arrange(false, { dur: 300, arc: 0 });
    }
  }

  reveal() {
    this.racks.forEach((r) => r && (r.open = true));
    this.showGhosts(null);
    return this.arrange(false, { dur: 520, arc: 0.6 });
  }

  // ---------------------------------------------------------------- choosing a tile
  /** playable: Map(tile -> sides). */
  allow(playable) {
    this.playable = playable;
    this.picked = this.hot = null;
    this.arrange(false, { dur: 220, arc: 0 });
  }

  focusTile(tile) {
    if (this.hot === tile || this.drag != null) return;
    this.hot = tile;
    this.quick = true;
    this.#placeHand((t, target, o) => this.#move(t, target, o));
    this.quick = false;
    this.showGhosts(tile ?? this.picked);
  }

  pick(tile) {
    this.picked = tile;
    this.quick = true;
    this.#placeHand((t, target, o) => this.#move(t, target, o));
    this.quick = false;
    this.showGhosts(tile);
    if (this.playable.get(tile)?.length > 1) this.on.choose?.();
  }

  showGhosts(tile) {
    const sides = tile == null ? null : this.playable.get(tile);
    this.ghostTile = sides ? tile : null;
    for (const g of this.ghosts) {
      g.visible = Boolean(sides?.includes(g.userData.side));
      if (!g.visible) continue;
      let spot = { x: 0, z: 0, a: TILES[tile][0] === TILES[tile][1] ? Math.PI / 2 : 0 };
      if (this.chain.first != null) spot = this.fit.next(tile, g.userData.side);
      else {
        const g0 = this.region, mid = this.at((g0.x0 + g0.x1) / 2, (g0.y0 + g0.y1) / 2);
        this.view = { scale: 1, ox: mid.x, oz: mid.z };
      }
      const t = this.#onTable(spot);
      g.position.set(t.p.x, 0.06, t.p.z);
      g.quaternion.copy(t.q);
      g.scale.setScalar(t.s);
    }
  }

  #nearGhost(nx, ny, reach) {
    const p = this.at(nx, ny);
    let best = null, d = reach;
    for (const g of this.ghosts) {
      const far = Math.hypot(g.position.x - p.x, g.position.z - p.z);
      if (g.visible && far < d) [best, d] = [g.userData.side, far];
    }
    return best;
  }

  #hitHand(nx, ny) {
    this.ray.setFromCamera(new T.Vector2(nx, ny), this.camera);
    const hits = this.ray.intersectObjects(this.hand.map((t) => this.tiles[t]), true);
    return hits.length ? hits[0].object.parent.userData.tile : null;
  }

  #pointer() {
    const el = this.el;
    const ndc = (e) => [(e.clientX / innerWidth) * 2 - 1, 1 - (e.clientY / innerHeight) * 2];
    el.addEventListener('pointermove', (e) => {
      const [x, y] = ndc(e);
      if (this.press && this.drag == null && Math.hypot(e.clientX - this.press.x, e.clientY - this.press.y) > 9) {
        this.drag = this.press.tile;
        this.showGhosts(this.drag);
      }
      if (this.drag != null) {
        const m = this.tiles[this.drag], p = this.at(x, y, 1.3);
        m.userData.move = null;
        m.position.lerp(p, 0.55);
        m.quaternion.slerp(new T.Quaternion(), 0.25);
        const s = T.MathUtils.lerp(m.scale.x, this.view.scale * 1.08, 0.25);
        m.scale.setScalar(s);
        this.near = this.#nearGhost(x, y, 2.6);
        return;
      }
      if (e.pointerType === 'touch') return;
      const t = this.#hitHand(x, y), ok = t != null && this.playable.has(t);
      el.style.cursor = ok || this.#nearGhost(x, y, this.view.scale) != null ? 'pointer' : '';
      if (this.picked == null || ok) this.focusTile(ok ? t : null);
    });
    el.addEventListener('pointerdown', (e) => {
      const [x, y] = ndc(e), t = this.#hitHand(x, y);
      if (t != null && this.playable.has(t)) {
        this.press = { tile: t, x: e.clientX, y: e.clientY };
        el.setPointerCapture(e.pointerId);
      } else if (this.picked != null) {
        const side = this.#nearGhost(x, y, Math.max(1.2, this.view.scale * 1.5));
        if (side != null) this.on.play?.(this.picked, side);
        else this.pick(null);
      } else if (t != null && this.playable.size) this.on.refused?.(t);
    });
    const up = (e) => {
      const { press, drag } = this;
      this.press = this.drag = null;
      if (drag != null) {
        const [x, y] = ndc(e), side = this.#nearGhost(x, y, 2.6);
        this.near = null;
        if (side != null && e.type === 'pointerup') this.on.play?.(drag, side);
        else this.allow(this.playable);
      } else if (press && e.type === 'pointerup') {
        const sides = this.playable.get(press.tile);
        if (sides?.length === 1) this.on.play?.(press.tile, sides[0]);
        else this.pick(press.tile);
      }
    };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  }

  // ---------------------------------------------------------------- motion
  #move(tile, { p, q, s }, { instant = false, dur = 420, delay = 0, arc = 0.5, drop = false } = {}) {
    const m = this.tiles[tile], old = m.userData.move;
    old?.done();
    if (instant || document.hidden) {
      m.position.copy(p);
      m.quaternion.copy(q);
      m.scale.setScalar(s);
      m.userData.move = null;
      return Promise.resolve();
    }
    if (m.position.distanceToSquared(p) < 1e-6 && Math.abs(m.scale.x - s) < 1e-4 && m.quaternion.angleTo(q) < 1e-3) {
      m.userData.move = null;
      return Promise.resolve();
    }
    if (this.calm) [arc, delay] = [0, 0];
    return new Promise((done) => {
      m.userData.move = {
        p0: m.position.clone(), q0: m.quaternion.clone(), s0: m.scale.x, p, q, s, arc, drop, done,
        t: -delay / this.speed, dur: (this.calm ? Math.min(dur, 160) : dur) / this.speed,
      };
    });
  }

  #frame(now, dt) {
    for (const m of this.tiles) {
      m.userData.mark.visible = this.drag !== m.userData.tile && this.playable.has(m.userData.tile);
      const k = m.userData.move;
      if (!k) continue;
      k.t += dt;
      if (k.t < 0) continue;
      const u = Math.min(1, k.t / k.dur), e = k.drop ? u * u * (3 - 2 * u) : ease(u);
      m.position.lerpVectors(k.p0, k.p, e);
      m.position.y += Math.sin(Math.PI * e) * k.arc;
      m.quaternion.slerpQuaternions(k.q0, k.q, Math.min(1, e * 1.15));
      m.scale.setScalar(k.s0 + (k.s - k.s0) * e);
      if (u === 1) {
        m.userData.move = null;
        k.done();
      }
    }
    for (const g of this.ghosts) {
      if (!g.visible) continue;
      const hot = this.near === g.userData.side;
      g.material.opacity = hot ? 0.95 : 0.5 + (this.calm ? 0 : Math.sin(now / 260) * 0.14);
      g.position.y = hot ? 0.12 : 0.06;
    }
    if (!this.calm && now - (this.shaded ?? 0) > 50) {
      this.shaded = now;
      this.shade.draw(now / 1000);
    }
    this.renderer.render(this.scene, this.camera);
  }
}
