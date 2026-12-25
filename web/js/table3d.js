// The table: lights, tiles, animation and picking. Knows nothing about rules.
import * as T from '../vendor/three.js';
import { TILES } from './tiles.js';
import { fitChain } from './layout.js';
import { Governor, ratios } from './quality.js';
import { LeafShade, TILE_SETS, contactShade, terrazzo, tileBack, tileFaces } from './textures.js';

const V = (x, y, z) => new T.Vector3(x, y, z);
const THICK = 0.4, UP = V(0, 1, 0);
// Just enough shine to look like stone. The faces take less than the rims: a reflection there washes out pips.
const POLISH = { clearcoat: 0.25, clearcoatRoughness: 0.3, specularIntensity: 0.4 };
const FACE_POLISH = { clearcoat: 0.06, clearcoatRoughness: 0.3, specularIntensity: 0.22 };
const quick = (t) => 1 - (1 - t) ** 3; // sliding: answers at once
const fly = (t) => t * t * (3 - 2 * t); // through the air: starts gently, so that it can be followed by eye

const LIGHT = {
  noon: { sun: '#fff0d2', power: 3.05, sky: '#c4dcec', ground: '#b9c4b4', fill: 0.62, env: 0.3, back: '#d7e0d9', pos: [-8, 25, -7], angle: 0.6 },
  evening: { sun: '#ffb45e', power: 5.0, sky: '#39517e', ground: '#1f2a3d', fill: 0.75, env: 0.16, back: '#131c2b', pos: [3, 17, -5], angle: 0.6 },
};

/** The table fills the window and has no visible shine, so it is lit as a matt surface, which costs far less.
 *  Lights, shadows and surroundings stay the same. Leans on names inside vendor/three.js: check it after an update. */
function matt(material) {
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = '#undef STANDARD\nconst float specularStrength = 1.0;\n' + shader.fragmentShader
      .replace('#define STANDARD', '#define LAMBERT')
      .replace('varying vec3 vViewPosition;', '') // the Lambert part declares it too
      .replace('#include <lights_physical_pars_fragment>', '#include <lights_lambert_pars_fragment>')
      .replace('#include <lights_physical_fragment>', '#include <lights_lambert_fragment>');
  };
  material.customProgramCacheKey = () => 'matt';
  return material;
}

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
    r.shadowMap.autoUpdate = false; // #frame asks for new shadows when a tile that casts one has moved
    r.toneMapping = T.NeutralToneMapping;
    r.debug.checkShaderErrors = false; // asking for the logs blocks until a shader has compiled
    this.scene = new T.Scene();
    this.camera = new T.PerspectiveCamera(30, 1, 1, 120);

    this.sky = new T.HemisphereLight();
    this.shade = new LeafShade();
    // Both live only on the graphics card, so they are made again if the browser takes it away for a while.
    const light = () => {
      this.scene.environment = new T.PMREMGenerator(r).fromScene(new T.RoomEnvironment(), 0.04).texture;
      this.shade.draw(r, 0);
      r.shadowMap.needsUpdate = true;
      this.wake();
    };
    light();
    el.addEventListener('webglcontextrestored', light);
    this.sun = new T.SpotLight();
    Object.assign(this.sun, { decay: 0, penumbra: 0.7, castShadow: true, map: this.shade.map });
    this.sun.shadow.mapSize.set(1024, 1024);
    this.sun.shadow.radius = 2;
    // A tight depth range: with the default 0.5..500 the bias alone lifted shadows 0.4 units off their tiles.
    Object.assign(this.sun.shadow.camera, { near: 8, far: 50 });
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.02;
    this.scene.add(this.sky, this.sun, this.sun.target);

    const aniso = r.capabilities.getMaxAnisotropy();
    const top = new T.Mesh(new T.PlaneGeometry(90, 90),
      matt(new T.MeshStandardMaterial({ map: terrazzo(aniso) })));
    top.rotation.x = -Math.PI / 2;
    top.receiveShadow = true;
    top.renderOrder = 1; // after the tiles, so that nothing is lit twice
    this.table = top;
    this.scene.add(top);

    const body = new T.RoundedBoxGeometry(1.96, THICK, 0.96, 2, 0.075);
    const { position: at, uv, normal } = body.attributes;
    for (let i = 0; i < at.count; i++) uv.setXY(i, at.getX(i) / 1.96 + 0.5, at.getZ(i) / 0.96 + 0.5);
    body.setAttribute('color', normal.clone()); // painted by setTiles
    // How far round the rim each vertex is: 0 on the flats, 1 on the rounded edges.
    this.body = body;
    this.rim = Array.from({ length: at.count }, (_, i) =>
      Math.min(1, 4 * (1 - Math.max(...[normal.getX(i), normal.getY(i), normal.getZ(i)].map(Math.abs)))));
    const face = new T.PlaneGeometry(1.8, 0.8);
    face.rotateX(-Math.PI / 2);
    face.translate(0, THICK / 2 + 0.0015, 0);
    this.bodyMat = new T.MeshPhysicalMaterial({ ...POLISH, vertexColors: true });
    this.faces = TILES.map(() => new T.MeshPhysicalMaterial(FACE_POLISH));
    // Yellow tab above a hand tile that can be played.
    const tab = new T.RoundedBoxGeometry(0.15, 0.06, 0.66, 2, 0.028);
    const sun = new T.MeshBasicMaterial({ color: '#ffc21a', toneMapped: false });
    this.tiles = TILES.map((_, i) => {
      const g = new T.Group();
      const b = new T.Mesh(body, this.bodyMat), f = new T.Mesh(face, this.faces[i]);
      b.castShadow = b.receiveShadow = f.receiveShadow = true;
      const mark = new T.Mesh(tab, sun);
      mark.position.set(-1.17, THICK / 2 - 0.05, 0);
      f.visible = mark.visible = false;
      g.add(b, f, mark);
      Object.assign(g.userData, { tile: i, mark, move: null });
      g.position.set(0, -5, 0);
      this.scene.add(g);
      return g;
    });

    // Contact shade under every tile, all in one draw call. It ties tiles to the table; in the hand,
    // held well above it, this soft patch stands in for the sun's shadow.
    // One strip of quads, re-cut into a separate quad per tile, which #shade moves about.
    const patches = new T.PlaneGeometry(1, 1, TILES.length * 2 - 1, 1);
    patches.setIndex(TILES.flatMap((_, i) => [0, 1, 2, 1, 3, 2].map((k) => i * 4 + k)));
    TILES.forEach((_, i) => [[0, 0], [1, 0], [0, 1], [1, 1]].forEach(([u, v], k) => patches.attributes.uv.setXY(i * 4 + k, u, v)));
    this.contact = new T.Mesh(patches,
      new T.MeshBasicMaterial({ color: '#0b1714', alphaMap: contactShade(), transparent: true, opacity: 0.42, depthWrite: false, side: T.DoubleSide }));
    this.contact.frustumCulled = false;
    this.scene.add(this.contact);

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
    let level = 0;
    try { level = Math.max(0, Number(localStorage.getItem('boneyard.level')) || 0); } catch { /* private mode */ }
    this.gov = new Governor(level);
    this.graphics = 'auto';
    this.streak = 0; // frames in a row with something moving
    this.drawn = 0;
    this.setTiles('ebony');
    this.setTime('noon');
    this.resize();
    this.#pointer();
    this.#warm();
    let last = 0;
    r.setAnimationLoop((now) => {
      if (document.hidden) return;
      this.#govern(now - last); // before drawing: a resized canvas is blank until the next frame
      this.#frame(now, Math.min(50, now - last));
      last = now;
    });
  }

  /** Frames are drawn only when something changed; whatever changes the picture without moving a tile calls this. */
  wake() {
    this.stale = true;
  }

  // ---------------------------------------------------------------- looks
  setTiles(name) {
    const set = TILE_SETS[name] ?? TILE_SETS.ebony;
    if (set === this.set) return;
    this.set = set;
    const aniso = this.renderer.capabilities.getMaxAnisotropy();
    this.bodyMat.map?.dispose();
    Object.assign(this.bodyMat, { map: tileBack(set, aniso), roughness: set.rough });
    this.bodyMat.needsUpdate = true;
    // Rims are a lighter (on ivory, deeper) tone, so a tile has an edge even where no light catches it.
    const flat = new T.Color(set.body), edge = new T.Color(set.edge), colors = this.body.attributes.color;
    this.rim.forEach((k, i) => colors.setXYZ(i,
      1 + k * (edge.r / flat.r - 1), 1 + k * (edge.g / flat.g - 1), 1 + k * (edge.b / flat.b - 1)));
    colors.needsUpdate = true;
    tileFaces(set, aniso).forEach((f, i) => {
      const m = this.faces[i];
      m.map?.dispose();
      m.normalMap?.dispose();
      Object.assign(m, f, { roughness: set.rough });
      m.needsUpdate = true;
      // Now, rather than when the tile is first turned over.
      this.renderer.initTexture(m.map);
      this.renderer.initTexture(m.normalMap);
    });
    this.wake();
  }

  /** Draws everything once, hidden things too, so that no shader is first needed in the middle of a move. */
  #warm() {
    const was = [];
    this.scene.traverse((o) => {
      if (!o.isMesh) return;
      was.push([o, o.visible, o.frustumCulled]);
      o.visible = true;
      o.frustumCulled = false;
    });
    this.renderer.render(this.scene, this.camera); // no tile is on the table yet, and the first frame replaces it
    for (const [o, visible, frustumCulled] of was) Object.assign(o, { visible, frustumCulled });
    this.renderer.shadowMap.needsUpdate = true;
    this.wake();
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
    this.renderer.shadowMap.needsUpdate = true;
    this.wake();
  }

  /** auto: resolution follows the machine. high: always the sharpest. light: the lowest, and no swaying leaves. */
  setGraphics(mode) {
    this.graphics = mode;
    const least = this.ratios.length - 1, level = { high: 0, light: least }[mode] ?? Math.min(this.gov.level, least);
    if (this.renderer.getPixelRatio() !== this.ratios[level]) this.renderer.setPixelRatio(this.ratios[level]);
    this.wake();
  }

  // ---------------------------------------------------------------- geometry of the view
  resize() {
    const w = innerWidth, h = innerHeight, aspect = w / h;
    this.portrait = aspect < 0.85;
    this.ratios = ratios(devicePixelRatio);
    this.renderer.setSize(w, h, false);
    this.setGraphics(this.graphics);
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
    const n = this.hand.length, max = this.portrait ? 8 : 28; // desktops never stack rows: they hid each other
    const rows = Math.ceil(n / max) || 1, per = Math.ceil(n / rows);
    const y = 1.1, edge = this.portrait ? 0.97 : 0.93;
    const left = this.at(-edge, -0.8, y), right = this.at(edge, -0.8, y);
    const room = this.portrait ? right.x - left.x : (right.x - left.x) * (this.shift ? 0.42 : 0.62);
    // Phones pack the tiles closer and let short hands grow: a tile stays at least a fingertip wide.
    const gap = this.portrait ? 1.04 : 1.12;
    const s = Math.min(this.portrait ? (rows > 2 ? 1.1 : 1.4) : 1.3, room / (per * gap));
    const t = this.tilt + 0.12, down = V(0, -Math.sin(t), Math.cos(t)), out = V(0, Math.cos(t), Math.sin(t));
    const q = basis(down, out);
    return this.hand.map((tile, i) => {
      const row = Math.floor(i / per), inRow = Math.min(per, n - row * per);
      const up = rows - 1 - row;
      // On phones rows stack in the plane of the hand, leaving room for the yellow tab between them.
      const p = this.portrait
        ? this.at(this.shift, -0.74, y).addScaledVector(down, -up * 2.45 * s)
        : this.at(this.shift, -0.77, y);
      p.x += (i - row * per - (inRow - 1) / 2) * s * gap;
      return { tile, p, q, s, out, down };
    });
  }

  #placeHand(go) {
    // Over a phone's result sheet your remaining tiles lie on the table like everyone else's.
    if (this.sheet) {
      const c = this.at(0, -1 + (2 * (this.sheet + 34)) / innerHeight), s = Math.min(0.62, 9 / (this.hand.length * 1.1));
      this.hand.forEach((tile, i) => go(tile, {
        p: V(c.x + (i - (this.hand.length - 1) / 2) * s * 1.1, (THICK / 2) * s, c.z),
        q: basis(V(0, 0, 1), UP), s,
      }));
      return;
    }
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
    return { c: this.at(side < 0 ? -0.88 : this.docked ? this.region.x1 + 0.18 : 0.88, 0.12), run: V(0, 0, 1), out: V(side, 0, 0), room: 6.4, s: 0.8 };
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
    const per = this.portrait ? 7 : 5, s = this.portrait ? 0.3 : 0.46;
    let c;
    if (this.portrait) {
      const spot = this.yardSpot();
      c = this.at(spot.x, spot.y);
    } else {
      // Higher on a phone held sideways, where your name plate reaches far up the window.
      const y = innerHeight < 500 ? -0.12 : -0.42;
      c = this.at(this.shift ? 0.86 : -0.85, y);
      // Narrower windows (tablets) would cut the pile off at the edge.
      if (!this.shift) c.x = Math.max(c.x, this.at(-1, y).x + 1.7);
    }
    // A row lower when someone sits on the left, or the pile looks like the end of their hand.
    const above = this.portrait ? 0.5 : this.racks.some((r) => r?.where === 'left') ? 0 : 1;
    this.yard.forEach((tile, i) => {
      const x = (i % per) - (per - 1) / 2, z = Math.floor(i / per);
      const p = V(c.x + x * s * 1.1, (THICK / 2) * s, c.z + (z - above) * s * 2.12);
      // Crooked by place, not by tile: a tilt that belonged to the tile would give it away.
      const wob = new T.Quaternion().setFromAxisAngle(UP, Math.sin(i * 7.3) * 0.05);
      go(tile, { p, q: wob.multiply(flat), s });
    });
  }

  /** Phones keep the boneyard among the seats at the top, clear of the hand and the buttons. */
  yardSpot() {
    const taken = (where) => this.racks.some((r) => r?.where === where);
    if (!taken('right')) return { x: 0.66, y: 0.76, low: false };
    return taken('top') ? { x: 0, y: 0.6, low: true } : { x: 0, y: 0.76, low: false };
  }

  /** A ripple along the chain, for a match won. */
  cheer() {
    if (this.calm) return;
    const order = [...this.chain.left].reverse().concat(this.chain.first, this.chain.right);
    order.forEach((tile, i) => {
      const m = this.tiles[tile];
      this.#move(tile, { p: m.position.clone(), q: m.quaternion.clone(), s: m.scale.x }, { dur: 420 * this.speed, delay: i * 55 * this.speed, arc: 0.9, hop: true }); // same pace at any speed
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
    const heap = (i) => {
      const a = i * 2.4, r = 0.5 + Math.sqrt(i) * 0.62;
      return {
        p: V(mid.x + Math.cos(a) * r * 1.5, 0.2, mid.z + Math.sin(a) * r),
        q: new T.Quaternion().setFromAxisAngle(UP, i * 1.7).multiply(down), s: 0.8,
      };
    };
    const mixed = () => all.map((t) => [Math.random(), t]).sort((x, y) => x[0] - y[0]).map(([, t]) => t);
    await Promise.all(mixed().map((t, i) => this.#move(t, heap(i), { dur: 420, delay: i * 5, arc: 0.4 })));
    // Face down they all look alike, so swapping them unseen is what keeps anyone from following a
    // tile they saw last round into a new hand.
    this.#faces();
    mixed().forEach((t, i) => this.#move(t, heap(i), { instant: true }));
    this.on.sound?.('shuffle');
    this.hand = [...hand];
    racks.forEach((r, i) => { if (r) this.racks[i].tiles = [...r.tiles]; });
    this.yard = [...yard];
    this.#faces();
    let k = 0;
    const jobs = [];
    const go = (tile, target) => jobs.push(this.#move(tile, target, { dur: 480, delay: (k++) * 22, arc: 1.1 }));
    this.#placeHand(go);
    this.#placeRacks(go);
    this.#placeYard(go);
    await Promise.all(jobs);
  }

  /** Draws only the faces a player may see: your hand, the chain and opened hands. */
  #faces() {
    const { hand, chain, racks } = this;
    const open = new Set([...hand, chain.first, ...chain.left, ...chain.right, ...racks.flatMap((r) => (r?.open ? r.tiles : []))]);
    this.tiles.forEach((m, i) => { m.children[1].visible = open.has(i); });
    this.wake();
  }

  async play(tile, side, rackIndex) {
    const from = rackIndex == null ? this.hand : this.racks[rackIndex].tiles;
    from.splice(from.indexOf(tile), 1);
    if (this.chain.first == null) this.chain.first = tile;
    else this.chain[side ? 'right' : 'left'].push(tile);
    this.picked = this.hot = this.drag = null;
    this.playable = new Map();
    this.showGhosts(null);
    this.#faces();
    const jobs = [];
    this.#placeChain((t, target) => jobs.push(t === tile // clicks as it lands, not when the whole chain has settled
      ? this.#move(t, target, { dur: rackIndex == null ? 300 : 460, arc: 1.2 }).then(() => this.on.sound?.('place'))
      : this.#move(t, target, { dur: 380, arc: 0 })));
    this.#placeHand((t, target) => this.#move(t, target, { dur: 300, arc: 0 }));
    this.#placeRacks((t, target) => this.#move(t, target, { dur: 300, arc: 0 }));
    await Promise.all(jobs);
  }

  async draw(tiles, rackIndex) {
    for (const t of tiles) {
      this.yard.splice(this.yard.indexOf(t), 1);
      (rackIndex == null ? this.hand : this.racks[rackIndex].tiles).push(t);
      this.#faces();
      this.on.sound?.('draw');
      await this.arrange(false, { dur: 300, arc: 0 });
    }
  }

  reveal() {
    this.racks.forEach((r) => r && (r.open = true));
    this.#faces();
    this.showGhosts(null);
    return this.arrange(false, { dur: 520, arc: 0.6 });
  }

  // ---------------------------------------------------------------- choosing a tile
  /** playable: Map(tile -> sides). */
  allow(playable) {
    this.playable = playable;
    this.wake();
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
    this.wake();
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

  /** The hand tile under the pointer. A raised tile still counts just below itself: otherwise lifting
   *  it would take it from under the pointer, and it would drop and rise over and over. */
  #under(nx, ny) {
    const t = this.#hitHand(nx, ny);
    return t == null && this.hot != null && this.#hitHand(nx, ny + 0.08) === this.hot ? this.hot : t;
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
        this.dragAt = this.at(x, y, 1.3); // #follow takes the tile there
        this.near = this.#nearGhost(x, y, 2.6);
        return;
      }
      if (e.pointerType === 'touch') return;
      const t = this.#under(x, y), ok = t != null && this.playable.has(t);
      el.style.cursor = ok || this.#nearGhost(x, y, this.view.scale) != null ? 'pointer' : '';
      if (this.picked == null || ok) this.focusTile(ok ? t : null);
    });
    el.addEventListener('pointerdown', (e) => {
      const [x, y] = ndc(e), t = this.#under(x, y);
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
  #move(tile, { p, q, s }, { instant = false, dur = 420, delay = 0, arc = 0.5, hop = false } = {}) {
    const m = this.tiles[tile], old = m.userData.move;
    // Already on its way there: carry on, rather than start again from mid-air.
    if (old && !instant && !hop && !old.hop && old.p.equals(p) && old.s === s && old.q.angleTo(q) < 1e-3) {
      return new Promise((done) => { const first = old.done; old.done = () => { first(); done(); }; });
    }
    old?.done();
    if (instant || document.hidden) {
      m.position.copy(p);
      m.quaternion.copy(q);
      m.scale.setScalar(s);
      m.userData.move = null;
      this.wake();
      this.renderer.shadowMap.needsUpdate = true;
      return Promise.resolve();
    }
    if (!hop && m.position.distanceToSquared(p) < 1e-6 && Math.abs(m.scale.x - s) < 1e-4 && m.quaternion.angleTo(q) < 1e-3) {
      m.userData.move = null;
      return Promise.resolve();
    }
    if (this.calm) [arc, delay] = [0, 0];
    return new Promise((done) => {
      m.userData.move = {
        p0: m.position.clone(), q0: m.quaternion.clone(), s0: m.scale.x, p, q, s, arc, hop, done, fresh: true,
        t: -delay / this.speed, dur: (this.calm ? Math.min(dur, 160) : dur) / this.speed,
      };
    });
  }

  /** Lays each tile's contact shade under its current outline, and stops held tiles casting sun shadows. */
  #shade() {
    const patch = this.contact.geometry.attributes.position, sunward = Math.sign(this.sun.position.x);
    for (let i = 0; i < this.tiles.length; i++) {
      const m = this.tiles[i], body = m.children[0], s = m.scale.x;
      const inHand = !this.sheet && this.drag !== i && this.hand.includes(i);
      if (body.castShadow === inHand) {
        body.castShadow = !inHand;
        this.renderer.shadowMap.needsUpdate = true;
      }
      m.updateMatrix();
      // The tile's three half-axes seen from above; the longest flat one sets the patch's direction.
      const e = m.matrix.elements, { x: px, y: py, z: pz } = m.position;
      const ax = e[0] * 0.98, az = e[2] * 0.98, bx = e[4] * 0.2, bz = e[6] * 0.2, cx = e[8] * 0.48, cz = e[10] * 0.48;
      const la = Math.hypot(ax, az), lc = Math.hypot(cx, cz), l = Math.max(la, lc) || 1;
      const ux = (la > lc ? ax : cx) / l, uz = (la > lc ? az : cz) / l;
      const w = Math.abs(ax * ux + az * uz) + Math.abs(bx * ux + bz * uz) + Math.abs(cx * ux + cz * uz);
      const d = Math.abs(az * ux - ax * uz) + Math.abs(bz * ux - bx * uz) + Math.abs(cz * ux - cx * uz);
      // Away from the sun, and further the higher a held tile floats.
      const off = inHand ? 0.22 * py : 0.05 * s, grow = inHand ? 0.17 * s : 0.1 * s;
      const x = px - sunward * off, z = pz + off * 0.7;
      // The patch is half dark 0.2 of the way in from its edge, hence the 1.3. Undealt tiles get none.
      const a = py < -1 ? 0 : (w + grow) * 1.3, b = py < -1 ? 0 : (d + grow) * 1.3;
      for (let k = 0; k < 4; k++) {
        const u = k & 1 ? a : -a, v = k & 2 ? b : -b;
        patch.setXYZ(i * 4 + k, x + u * ux - v * uz, 0.006, z + u * uz + v * ux);
      }
    }
    patch.needsUpdate = true;
  }

  /** Eases the dragged tile to the pointer, equally fast however often either of them updates. */
  #follow(dt) {
    const m = this.tiles[this.drag], near = 1 - Math.exp(-dt / 21), turn = 1 - Math.exp(-dt / 58);
    m.userData.move?.done(); // nothing else may pull the tile from your fingers
    m.userData.move = null;
    m.position.lerp(this.dragAt, near);
    m.quaternion.slerp(new T.Quaternion(), turn);
    m.scale.setScalar(T.MathUtils.lerp(m.scale.x, this.view.scale * 1.08, turn));
    this.renderer.shadowMap.needsUpdate = true;
  }

  /** Samples frame gaps while tiles move; changes the resolution only once they have stopped. */
  #govern(gap) {
    if (this.drag != null || this.tiles.some((m) => m.userData.move)) {
      // The first two gaps of a movement belong to whatever came before it.
      if (++this.streak > 2) this.gov.moved(gap);
      return;
    }
    this.streak = 0;
    if (this.graphics !== 'auto' || !this.gov.rest(this.ratios.length)) return;
    this.setGraphics('auto');
    try { localStorage.setItem('boneyard.level', this.gov.level); } catch { /* private mode */ }
  }

  #frame(now, dt) {
    let moving = this.drag != null;
    for (const m of this.tiles) {
      m.userData.mark.visible = this.drag !== m.userData.tile && this.playable.has(m.userData.tile);
      const k = m.userData.move;
      if (!k) continue;
      moving = true;
      // Whatever held up the page before the first frame must not swallow the start of the move.
      k.t += k.fresh ? Math.min(dt, 17) : dt;
      k.fresh = false;
      if (k.t < 0) continue;
      const u = Math.min(1, k.t / k.dur), e = (k.arc ? fly : quick)(u);
      m.position.lerpVectors(k.p0, k.p, e);
      m.position.y += Math.sin(Math.PI * e) * k.arc;
      m.quaternion.slerpQuaternions(k.q0, k.q, Math.min(1, e * 1.15));
      m.scale.setScalar(k.s0 + (k.s - k.s0) * e);
      if (m.children[0].castShadow) this.renderer.shadowMap.needsUpdate = true;
      if (u === 1) {
        m.userData.move = null;
        k.done();
      }
    }
    if (this.drag != null) this.#follow(dt);
    for (const g of this.ghosts) {
      if (!g.visible) continue;
      const hot = this.near === g.userData.side;
      g.material.opacity = hot ? 0.95 : 0.5 + (this.calm ? 0 : Math.sin(now / 260) * 0.14);
      g.position.y = hot ? 0.12 : 0.06;
      this.stale ||= !this.calm;
    }
    // The leaves sway slowly: with nothing else going on, twelve frames a second are plenty.
    const breeze = !this.calm && this.graphics !== 'light';
    if (!moving && !this.stale && !(breeze && now - this.drawn > 80)) return;
    this.stale = false;
    this.drawn = now;
    if (breeze) this.shade.draw(this.renderer, now / 1000);
    this.#shade();
    this.renderer.render(this.scene, this.camera);
  }
}
