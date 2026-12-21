/** One state: what happens when it starts, on each update while it lasts, and when it ends. */
export interface MachineState<Owner> {
  enter?(owner: Owner, from: string | null): void;
  update?(owner: Owner, delta: number): void;
  exit?(owner: Owner, to: string): void;
}

/**
 * Keeps one thing in one state at a time: an enemy that patrols, chases or flees, a door that is
 * open or shut, a game that is on its title, playing or over.
 *
 * ```ts
 * const brain = new StateMachine(this, {
 *   patrol: { update: (enemy, delta) => { enemy.x += 40 * delta; if (near(hero)) brain.go('chase'); } },
 *   chase: { enter: (enemy) => enemy.gotoAndPlay('run'), update: (enemy, delta) => follow(enemy, delta) },
 * }, 'patrol');
 * on('update', (e) => brain.update(e.delta));
 * ```
 */
export class StateMachine<Owner, Name extends string = string> {
  private current: Name;
  private time = 0;

  constructor(private owner: Owner, private states: Record<Name, MachineState<Owner>>, start: Name) {
    if (!states[start]) throw new Error(`There is no state '${start}'.`);
    this.current = start;
    states[start].enter?.(owner, null);
  }

  /** The state it is in. */
  get state(): Name {
    return this.current;
  }

  /** Seconds since the state started, counted by `update`. */
  get elapsed(): number {
    return this.time;
  }

  /** True while it is in `name`. */
  is(name: Name): boolean {
    return this.current === name;
  }

  /** Leaves the state it is in for `next`. Going to the state it is in starts that state again. */
  go(next: Name): void {
    const target = this.states[next];
    if (!target) throw new Error(`There is no state '${next}'.`);
    const previous = this.current;
    this.states[previous].exit?.(this.owner, next);
    this.current = next;
    this.time = 0;
    target.enter?.(this.owner, previous);
  }

  /** Runs the state's update. Call it from an 'update' listener with the event's delta. */
  update(delta: number): void {
    this.time += delta;
    this.states[this.current].update?.(this.owner, delta);
  }
}
