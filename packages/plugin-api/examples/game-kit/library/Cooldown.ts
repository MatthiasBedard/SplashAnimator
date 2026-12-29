/**
 * Something that can only happen every so often: a shot, a dash, a spawn. It counts movie time,
 * so it waits while the movie is paused.
 *
 * ```ts
 * const shot = new Cooldown(0.25);
 * on('update', () => {
 *   if (Input.isDown('fire') && shot.use()) fire();
 * });
 * ```
 */
export class Cooldown {
  private readyAt = 0;

  /** `seconds` between uses. */
  constructor(public seconds: number) {}

  /** It can be used now. */
  get ready(): boolean {
    return getTimer() >= this.readyAt;
  }

  /** 1 just after a use, down to 0 when it is ready again: for a cooldown bar. */
  get remaining(): number {
    const left = this.readyAt - getTimer();
    return left > 0 && this.seconds > 0 ? Math.min(1, left / (this.seconds * 1000)) : 0;
  }

  /** Uses it if it is ready, and says whether it was. */
  use(): boolean {
    if (!this.ready) return false;
    this.readyAt = getTimer() + this.seconds * 1000;
    return true;
  }

  /** Makes it ready at once. */
  reset(): void {
    this.readyAt = 0;
  }
}
