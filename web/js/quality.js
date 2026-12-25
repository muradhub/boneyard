// Automatic quality: judges real frame gaps taken while tiles move, and trades resolution for smoothness.
// It only decides when asked, between moves, so the canvas is never rebuilt in the middle of one.

/** Pixel ratios to choose from, sharpest first. 1.75 on a phone looks like 2 and costs a quarter less. */
export function ratios(dpr) {
  const top = Math.min(dpr, 1.75), floor = Math.min(top, dpr >= 2 ? 1.25 : 1);
  return [...new Set([top, 1.5, 1.25, floor])].filter((r) => r >= floor && r <= top);
}

export class Governor {
  constructor(level = 0) {
    Object.assign(this, { level, gaps: [], bad: 0, good: 0, need: 4, was: 0, up: false, stuck: false });
  }

  /** One frame gap (ms) in the middle of a movement. Very long ones are a sleeping tab, not a slow machine. */
  moved(gap) {
    if (gap < 250) this.gaps.push(gap);
  }

  /** Call when nothing moves. True if the level (0 = sharpest of `count`) changed. */
  rest(count) {
    const from = Math.min(this.level, count - 1), n = this.gaps.length;
    this.level = from;
    if (n < 40) return false;
    const mean = this.gaps.reduce((a, b) => a + b, 0) / n;
    const late = this.gaps.filter((g) => g > 20).length / n;
    this.gaps = [];
    if (late > 0.15) {
      this.good = 0;
      if (++this.bad < 2) return false; // a busy moment passes
      this.bad = 0;
      if (this.was && mean > this.was * 0.95) {
        // The last step down bought nothing (slow script, a 30 Hz power saver): take it back and stay.
        this.level--;
        this.was = 0;
        this.stuck = true;
      } else if (!this.stuck && from < count - 1) {
        this.level++;
        this.was = mean;
        if (this.up) this.need = Math.min(100, this.need * 3); // going up was a mistake: wait longer next time
        this.up = false;
      }
    } else {
      this.bad = this.was = 0;
      this.good = late < 0.03 ? this.good + 1 : 0; // between 3% and 15% late, stay as we are
      if (this.good) this.stuck = false;
      if (this.good >= this.need && from > 0) {
        this.level--;
        this.good = 0;
        this.up = true;
      }
    }
    return this.level !== from;
  }
}
