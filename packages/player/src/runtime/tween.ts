import { core, guard } from './core';

/** Shapes motion: gets 0 to 1 and returns how far along the change is. */
export type Easing = (t: number) => number;
type Curve = Record<'in' | 'out' | 'inOut', Easing>;
const curve = (ease: Easing): Curve => ({
  in: ease,
  out: (t) => 1 - ease(1 - t),
  inOut: (t) => (t < 0.5 ? ease(t * 2) / 2 : 1 - ease(2 - t * 2) / 2),
});
const bounce: Easing = (t) => {
  // Four shrinking hops, read from the end.
  const s = 1 - t;
  if (s < 1 / 2.75) return 1 - 7.5625 * s * s;
  if (s < 2 / 2.75) return 1 - (7.5625 * (s - 1.5 / 2.75) ** 2 + 0.75);
  if (s < 2.5 / 2.75) return 1 - (7.5625 * (s - 2.25 / 2.75) ** 2 + 0.9375);
  return 1 - (7.5625 * (s - 2.625 / 2.75) ** 2 + 0.984375);
};
/** Ready-made easings. `Ease.back.out` overshoots and settles; `Ease.bounce.out` lands with hops. */
export const Ease = {
  linear: ((t) => t) as Easing,
  quad: curve((t) => t * t),
  cubic: curve((t) => t ** 3),
  quart: curve((t) => t ** 4),
  sine: curve((t) => 1 - Math.cos((t * Math.PI) / 2)),
  expo: curve((t) => (t ? 2 ** (10 * t - 10) : 0)),
  circ: curve((t) => 1 - Math.sqrt(1 - t * t)),
  back: curve((t) => 2.70158 * t ** 3 - 1.70158 * t * t),
  elastic: curve((t) => (t <= 0 || t >= 1 ? Math.round(t) : -(2 ** (10 * t - 10)) * Math.sin((t * 10 - 10.75) * ((2 * Math.PI) / 3)))),
  bounce: curve(bounce),
};

export interface TweenOptions {
  ease?: Easing;
  /** Wait before starting, in milliseconds. */
  delay?: number;
  /** Times to play again; -1 repeats until stopped. */
  repeat?: number;
  /** Go back and forth when repeating. */
  yoyo?: boolean;
  onUpdate?: (progress: number) => void;
  onComplete?: () => void;
}
type Goal<T> = { [K in keyof T as T[K] extends number ? K : never]?: number };
const active = new Set<Tween>();

/**
 * Changes numbers over time. Times are in milliseconds.
 * `Tween.to(hero, { x: 300, alpha: 0.5 }, 400, { ease: Ease.back.out });`
 * Wait for the end with `await Tween.to(...)`.
 */
export class Tween {
  private time: number;
  private from: Record<string, number> | undefined;
  private finish: (() => void) | undefined;
  private done: Promise<void> | undefined;
  private constructor(
    readonly target: any, private goal: Record<string, number>, readonly duration: number, private options: TweenOptions, private backward: boolean,
  ) {
    this.time = -(options.delay ?? 0);
    if (backward) this.begin();
    active.add(this);
  }
  /** Change properties to new values. */
  static to<T extends object>(target: T, values: Goal<T>, milliseconds: number, options: TweenOptions = {}): Tween {
    return new Tween(target, values as Record<string, number>, milliseconds, options, false);
  }
  /** Set properties to these values now and bring them back to what they were. */
  static from<T extends object>(target: T, values: Goal<T>, milliseconds: number, options: TweenOptions = {}): Tween {
    return new Tween(target, values as Record<string, number>, milliseconds, options, true);
  }
  /** Run a function with a number going from one value to another. */
  static value(from: number, to: number, milliseconds: number, onChange: (value: number) => void, options: TweenOptions = {}): Tween {
    const holder = { value: from };
    return Tween.to(holder, { value: to }, milliseconds, { ...options, onUpdate: (p) => { onChange(holder.value); options.onUpdate?.(p); } });
  }
  /** Stop everything that changes an object. */
  static stopAll(target?: object): void {
    for (const tween of [...active]) if (!target || tween.target === target) tween.stop();
  }
  get isPlaying(): boolean { return active.has(this); }
  /** Leave the values as they are now. */
  stop(): void {
    active.delete(this);
    this.finish?.();
  }
  /** Go to the end at once. */
  complete(): void {
    if (!active.has(this)) return;
    this.begin();
    this.apply(this.options.yoyo && (this.options.repeat ?? 0) % 2 ? 0 : 1);
    this.end();
  }
  pause(): void { active.delete(this); }
  resume(): void { if (this.time < Infinity) active.add(this); }
  /** Lets `await` wait for the tween. */
  then<R = void>(next?: ((value: void) => R | PromiseLike<R>) | null, failed?: ((reason: any) => any) | null): Promise<R> {
    this.done ??= this.time === Infinity ? Promise.resolve() : new Promise((finish) => (this.finish = finish));
    return this.done.then(next, failed) as Promise<R>;
  }
  private begin(): void {
    if (this.from) return;
    const now: Record<string, number> = {};
    for (const key in this.goal) {
      now[key] = +this.target[key];
      if (Number.isNaN(now[key])) throw TypeError(`"${key}" is not a number that can be tweened.`);
    }
    if (this.backward) {
      this.from = this.goal;
      this.goal = now;
      this.apply(0);
    } else this.from = now;
  }
  private apply(t: number): void {
    const eased = (this.options.ease ?? Ease.quad.out)(t);
    for (const key in this.goal) this.target[key] = t === 1 ? this.goal[key] : this.from![key] + (this.goal[key] - this.from![key]) * eased;
  }
  private end(): void {
    this.time = Infinity;
    active.delete(this);
    if (this.options.onComplete) guard(this.options.onComplete, this);
    this.finish?.();
  }
  /** @internal */
  _step(milliseconds: number): void {
    this.time += milliseconds;
    if (this.time < 0) return;
    this.begin();
    const { repeat = 0, yoyo } = this.options, length = Math.max(this.duration, 0.001);
    const pass = Math.floor(this.time / length), last = repeat >= 0 && pass > repeat;
    const t = last ? 1 : (this.time % length) / length, back = yoyo && (last ? repeat : pass) % 2;
    this.apply(back ? 1 - t : t);
    if (this.options.onUpdate) guard(this.options.onUpdate, this, t);
    if (last) this.end();
  }
}
core.hooks.update.push((delta) => {
  for (const tween of [...active]) if (active.has(tween)) guard(tween._step, tween, delta * 1000);
});
core.hooks.reset.push(() => active.clear());
