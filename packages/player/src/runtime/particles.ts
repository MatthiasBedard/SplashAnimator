import type { Box, Mat } from '../movie';
import { DisplayObject, emptyBox, growBox, type View } from './display';
import { toRgb, type Color } from './geom';
import { Shape } from './graphics';
import { random } from './random';

/** One value, or a range to pick from. */
export type Spread = number | [min: number, max: number];
export interface ParticleOptions {
  /** What a particle looks like: any display object, such as `library.create('Spark')`. A soft dot by default. */
  look?: DisplayObject;
  /** Particles per second while the emitter runs. */
  rate?: number;
  /** Seconds a particle lives. */
  life?: Spread;
  /** Pixels per second. */
  speed?: Spread;
  /** Direction in degrees: 0 is right, 90 is down, -90 is up. */
  angle?: Spread;
  gravityX?: number;
  gravityY?: number;
  /** Speed lost per second: 0 keeps it, 1 stops it in about a second. */
  drag?: number;
  /** Size at birth and at the end. */
  scale?: Spread;
  scaleEnd?: number;
  alpha?: number;
  alphaEnd?: number;
  /** Colors to multiply the look with, picked at random. */
  colors?: Color[];
  /** Degrees per second. */
  spin?: Spread;
  /** Turn each particle the way it flies. */
  align?: boolean;
  /** Start anywhere in this area around the emitter. */
  width?: number;
  height?: number;
  /** Most particles at once; the oldest make room. */
  max?: number;
  /** Keep particles where they were born when the emitter moves. Default true. */
  world?: boolean;
}
const pick = (v: Spread) => (typeof v === 'number' ? v : random.range(v[0], v[1]));
/** Numbers kept per particle. */
const X = 0, Y = 1, VX = 2, VY = 3, AGE = 4, LIFE = 5, SIZE = 6, TURN = 7, SPIN = 8, TINT = 9, N = 10;

/**
 * Thousands of small moving pictures: smoke, sparks, rain, explosions.
 * `const smoke = new ParticleEmitter({ rate: 40, life: 1, speed: [20, 60], angle: -90 }); addChild(smoke);`
 */
export class ParticleEmitter extends DisplayObject {
  options: ParticleOptions;
  /** Make new particles all the time. */
  emitting: boolean;
  private p: Float32Array;
  private n = 0;
  private due = 0;
  private lastX = NaN;
  private lastY = NaN;
  constructor(options: ParticleOptions = {}) {
    super();
    if (!options.look) {
      const dot = new Shape();
      dot.graphics.beginGradientFill('radial', [0xffffff, 0xffffff], [1, 0], [60, 255], undefined).drawCircle(50, 50, 50);
      dot.setScale(0.16);
      dot.moveTo(-8, -8);
      options = { ...options, look: dot };
    }
    this.options = options;
    this.emitting = !!options.rate;
    this.p = new Float32Array((options.max ?? 1000) * N);
  }
  /** Particles alive. */
  get count(): number { return this.n; }
  start(): void { this.emitting = true; }
  stop(): void { this.emitting = false; }
  clear(): void {
    this.n = 0;
    this._touch();
  }
  /** Throw out a number of particles at once, at the emitter or at a point in its coordinates. */
  burst(count: number, x = 0, y = 0): void {
    for (let i = 0; i < count; i++) this.add(x, y);
    this._touch();
  }
  private add(x: number, y: number): void {
    const o = this.options, p = this.p, max = p.length / N;
    if (this.n === max) {
      p.copyWithin(0, N);
      this.n--;
    }
    const at = this.n++ * N, angle = (pick(o.angle ?? [0, 360]) * Math.PI) / 180, speed = pick(o.speed ?? [40, 120]);
    p[at + X] = x + (random.next() - 0.5) * (o.width ?? 0);
    p[at + Y] = y + (random.next() - 0.5) * (o.height ?? 0);
    p[at + VX] = Math.cos(angle) * speed;
    p[at + VY] = Math.sin(angle) * speed;
    p[at + AGE] = 0;
    p[at + LIFE] = Math.max(0.01, pick(o.life ?? 1));
    p[at + SIZE] = pick(o.scale ?? 1);
    p[at + TURN] = o.align ? angle : 0;
    p[at + SPIN] = (pick(o.spin ?? 0) * Math.PI) / 180;
    p[at + TINT] = o.colors?.length ? toRgb(random.pick(o.colors)) : 0xffffff;
  }
  /** Move on by some seconds. Runs by itself while on the stage. */
  advance(delta: number): void {
    const o = this.options, p = this.p, gx = (o.gravityX ?? 0) * delta, gy = (o.gravityY ?? 0) * delta;
    const keep = o.drag ? Math.max(0, 1 - o.drag * delta) : 1, had = this.n;
    let dx = 0, dy = 0;
    if (o.world !== false && this.lastX === this.lastX) {
      dx = this.lastX - this._x;
      dy = this.lastY - this._y;
    }
    this.lastX = this._x;
    this.lastY = this._y;
    let to = 0;
    for (let i = 0; i < this.n; i++) {
      const at = i * N, age = p[at + AGE] + delta;
      if (age >= p[at + LIFE]) continue;
      if (to !== at) p.copyWithin(to, at, at + N);
      p[to + AGE] = age;
      p[to + VX] = (p[to + VX] + gx) * keep;
      p[to + VY] = (p[to + VY] + gy) * keep;
      p[to + X] += p[to + VX] * delta + dx;
      p[to + Y] += p[to + VY] * delta + dy;
      p[to + TURN] = o.align ? Math.atan2(p[to + VY], p[to + VX]) : p[to + TURN] + p[to + SPIN] * delta;
      to += N;
    }
    this.n = to / N;
    if (this.emitting && o.rate) {
      this.due += o.rate * delta;
      for (; this.due >= 1; this.due--) this.add(0, 0);
    }
    if (had || this.n) this._touch();
  }
  onUpdate(delta: number): void { this.advance(delta); }
  /** @internal */
  _grow(into: Box, m: Readonly<Mat>): void {
    const { p } = this, box = emptyBox();
    for (let i = 0; i < this.n; i++) {
      const at = i * N, r = 20 * p[at + SIZE];
      box[0] = Math.min(box[0], p[at] - r);
      box[1] = Math.min(box[1], p[at + 1] - r);
      box[2] = Math.max(box[2], p[at] + r);
      box[3] = Math.max(box[3], p[at + 1] + r);
    }
    if (this.n) growBox(into, box, m);
  }
  /** @internal */
  _render(view: View): void {
    const o = this.options, { p } = this, look = o.look!, l = look._matrix();
    const alpha = o.alpha ?? 1, alphaEnd = o.alphaEnd ?? 0;
    for (let i = 0; i < this.n; i++) {
      const at = i * N, t = p[at + AGE] / p[at + LIFE], s = p[at + SIZE] * (1 + ((o.scaleEnd ?? 1) - 1) * t);
      const c = Math.cos(p[at + TURN]) * s, n = Math.sin(p[at + TURN]) * s;
      view.save(c * l[0] - n * l[1], n * l[0] + c * l[1], c * l[2] - n * l[3], n * l[2] + c * l[3],
        c * l[4] - n * l[5] + p[at], n * l[4] + c * l[5] + p[at + 1], alpha + (alphaEnd - alpha) * t, p[at + TINT]);
      look._render(view);
      view.restore();
    }
  }
}

