import { core, guard } from './core';
import { EventDispatcher, TimerEvent } from './events';

type Wait = { at: number; every: number; run: () => void };
const waits = new Map<number, Wait>();
let next = 1;

/** Milliseconds the movie has been running. Stands still while it is paused. */
export function getTimer(): number {
  return Math.round(core.time * 1000);
}
/** Run a function once after a delay in milliseconds. Follows the movie: it waits while paused and slows down with `stage.timeScale`. */
export function setTimeout(callback: (...args: any[]) => void, milliseconds = 0, ...args: any[]): number {
  return wait(() => callback(...args), milliseconds, false);
}
/** Run a function again and again. Stop it with `clearInterval`. */
export function setInterval(callback: (...args: any[]) => void, milliseconds: number, ...args: any[]): number {
  return wait(() => callback(...args), Math.max(1, milliseconds), true);
}
export function clearTimeout(id: number): void {
  waits.delete(id);
}
export function clearInterval(id: number): void {
  waits.delete(id);
}
/** Wait inside an `async` function: `await delay(500);` */
export function delay(milliseconds: number): Promise<void> {
  return new Promise((done) => setTimeout(done, milliseconds));
}
function wait(run: () => void, milliseconds: number, repeat: boolean): number {
  const every = milliseconds / 1000;
  waits.set(next, { at: core.time + every, every: repeat ? every : 0, run });
  return next++;
}
core.hooks.update.push(() => {
  if (!waits.size) return;
  // In the order they are due, as separate clocks would fire.
  const due = [...waits].filter(([, w]) => w.at <= core.time + 1e-6).sort((a, b) => a[1].at - b[1].at);
  for (const [id, w] of due) {
    if (!waits.has(id)) continue;
    if (w.every) {
      while (waits.has(id) && w.at <= core.time + 1e-6) {
        w.at += w.every;
        guard(w.run, undefined);
      }
    } else {
      waits.delete(id);
      guard(w.run, undefined);
    }
  }
});
core.hooks.reset.push(() => waits.clear());

/** Sends 'timer' events at a steady pace. A `repeatCount` of 0 never ends. */
export class Timer extends EventDispatcher {
  currentCount = 0;
  private _id = 0;
  constructor(public delay: number, public repeatCount = 0) {
    super();
  }
  get running(): boolean { return this._id > 0; }
  start(): void {
    if (this._id) return;
    this._id = setInterval(() => {
      this.currentCount++;
      const done = this.repeatCount > 0 && this.currentCount >= this.repeatCount;
      if (done) this.stop();
      this.dispatchEvent(new TimerEvent('timer'));
      if (done) this.dispatchEvent(new TimerEvent('timerComplete'));
    }, this.delay);
  }
  stop(): void {
    clearInterval(this._id);
    this._id = 0;
  }
  /** Stop and count from 0 again. */
  reset(): void {
    this.stop();
    this.currentCount = 0;
  }
}
