// The page's side of the table. Tiles are drawn on a thread of their own, so that nothing the page does
// (plates, sounds, settings) can hold up one that is moving. Browsers that cannot do that run the very
// same code in the page.
const CALLS = ['frame', 'deal', 'play', 'draw', 'reveal', 'arrange', 'cheer', 'allow', 'pick', 'setTime', 'setTiles', 'setGraphics'];
const LEVEL = 'boneyard.level';

export class Table {
  on = {};
  #el;
  #calm;
  #speed = 1;
  #id = 0;
  #waiting = new Map();
  #post = () => {};
  #log = []; // everything sent before the table was ready, in case it has to be opened a second time

  /** here: draw in the page even where a thread would do. */
  constructor(el, { calm = false, here = false } = {}) {
    this.#el = el;
    this.#calm = calm;
    if (here || !el.transferControlToOffscreen) this.#openHere();
    else this.#openThread();
    document.addEventListener('visibilitychange', () => this.#call('hide', [document.hidden]));
  }

  get speed() { return this.#speed; }
  set speed(v) { this.#call('pace', [(this.#speed = v)]); }
  /** True while tiles are on their way somewhere. */
  get busy() { return this.#waiting.size > 0; }
  resize() { return this.#call('resize', [this.#size()]); }

  #size() { return { w: innerWidth, h: innerHeight, dpr: devicePixelRatio }; }

  #options() {
    let level = 0;
    try { level = Math.max(0, Number(localStorage.getItem(LEVEL)) || 0); } catch { /* private mode */ }
    return { calm: this.#calm, level, hidden: document.hidden, size: this.#size() };
  }

  #openThread() {
    const worker = new Worker(new URL('./table-worker.js', import.meta.url), { type: 'module' });
    const canvas = this.#el.transferControlToOffscreen();
    const giveUp = () => {
      if (!this.#log) return; // it had been running: a second table would not know the game
      worker.terminate();
      // A canvas that was handed over cannot be taken back.
      const fresh = this.#el.cloneNode();
      this.#el.replaceWith(fresh);
      this.#el = fresh;
      this.#openHere();
    };
    worker.onmessage = ({ data }) => (data.failed ? giveUp() : this.#hear(data));
    worker.onerror = giveUp;
    worker.postMessage({ canvas, options: this.#options() }, [canvas]);
    this.#post = (m) => worker.postMessage(m);
    this.#listen();
  }

  async #openHere() {
    this.#post = () => {};
    this.#listen();
    const { host } = await import('./table-host.js');
    const early = this.#log, send = host((m) => this.#hear(m), (table) => { this.inner = table; });
    send({ canvas: this.#el, options: this.#options() });
    early.forEach(send);
    this.#post = send;
  }

  #listen() {
    const el = this.#el;
    for (const kind of ['move', 'down', 'up', 'cancel']) {
      el.addEventListener(`pointer${kind}`, (e) => {
        if (kind === 'down') el.setPointerCapture(e.pointerId);
        this.#send({ call: 'pointer', args: [kind, e.clientX, e.clientY, e.pointerType === 'touch'] });
      });
    }
  }

  #send(m) {
    this.#log?.push(m);
    this.#post(m);
  }

  #call(call, args) {
    return new Promise((done) => {
      this.#waiting.set(++this.#id, done);
      this.#send({ id: this.#id, call, args });
    });
  }

  #hear({ id, ready, failed, on, args }) {
    if (id) {
      this.#waiting.get(id)?.();
      this.#waiting.delete(id);
    } else if (ready) this.#log = null;
    else if (failed) this.on.failed?.();
    else if (on === 'cursor') this.#el.style.cursor = args[0];
    else if (on === 'level') {
      try { localStorage.setItem(LEVEL, args[0]); } catch { /* private mode */ }
    } else this.on[on]?.(...args);
  }

  static {
    for (const name of CALLS) this.prototype[name] = function (...args) { return this.#call(name, args); };
  }
}
