/**
 * Reuses objects instead of making new ones, so a shooter with hundreds of bullets doesn't
 * stutter. `const bullets = new Pool(() => library.create('Bullet'));`
 */
export class Pool<T extends object> {
  private free: T[] = [];
  /** Objects handed out and not given back. */
  readonly used: Set<T> = new Set();
  constructor(private make: () => T, private reset?: (object: T) => void, prepare = 0) {
    for (let i = 0; i < prepare; i++) this.free.push(make());
  }
  /** Take an object, making one when none is free. */
  get(): T {
    const object = this.free.pop() ?? this.make();
    this.reset?.(object);
    this.used.add(object);
    return object;
  }
  /** Give an object back. Display objects are taken off the stage. */
  release(object: T): void {
    if (!this.used.delete(object)) return;
    const shown = object as { parent?: unknown; remove?(): void };
    if (shown.parent) shown.remove?.();
    this.free.push(object);
  }
  releaseAll(): void {
    for (const object of [...this.used]) this.release(object);
  }
}
