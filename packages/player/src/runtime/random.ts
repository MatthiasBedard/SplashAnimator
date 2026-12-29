/**
 * Random numbers that can be repeated: the same seed gives the same game.
 * `const random = new Random(42); random.int(1, 6);`
 */
export class Random {
  private state: number;
  private start: number;
  constructor(seed = (Math.random() * 4294967296) >>> 0) {
    this.start = this.state = seed >>> 0;
  }
  /** The number the sequence starts from. Setting it starts over. */
  get seed(): number { return this.start; }
  set seed(v: number) { this.start = this.state = v >>> 0; }
  /** Start over, with a new seed if given. */
  reset(seed = this.start): void { this.seed = seed; }
  /** 0 up to but not including 1, like `Math.random()`. */
  next(): number {
    let t = (this.state = (this.state + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  /** A number between two others. */
  range(min: number, max: number): number { return min + this.next() * (max - min); }
  /** A whole number from `min` to `max`, both included. */
  int(min: number, max: number): number { return Math.floor(min + this.next() * (max - min + 1)); }
  /** True with a chance of 0 to 1. */
  chance(probability = 0.5): boolean { return this.next() < probability; }
  pick<T>(list: readonly T[]): T { return list[Math.floor(this.next() * list.length)]; }
  /** Mix a list in place. */
  shuffle<T>(list: T[]): T[] {
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
  }
}
/** Shared random numbers. Set `random.seed` to repeat a run. */
export const random: Random = new Random();
