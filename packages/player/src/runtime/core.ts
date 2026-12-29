import type { MovieData } from '../movie';

/**
 * What the player's modules share. Optional features register themselves in `hooks`, so a
 * movie that doesn't use a feature can be published without its module.
 * @internal
 */
export const core = {
  movie: undefined as MovieData | undefined,
  /** Game clock in seconds: stands still while the movie is paused. */
  time: 0,
  /** Seconds covered by the update that is running. */
  delta: 0,
  /** Timeline ticks played. */
  tick: 0,
  /** Which pass is running: input edges are kept apart for the timeline and for updates. */
  inTick: false,
  /** The stage, set when it is made. */
  stage: undefined as any,
  /** Number of the picture being prepared. Changed objects are stamped with it. */
  paint: 1,
  /** Symbol scripts by symbol index. */
  scripts: {} as Record<number, TimelineCode>,
  /** User classes by symbol index. */
  classes: {} as Record<number, new () => object>,
  /** Report a script error without stopping the movie. */
  report(error: unknown): void {
    if (core.onError) core.onError(error);
    else console.error(error);
  },
  /** Moves the keyboard focus on, in movies with something to press or type in. False: nowhere to go. */
  tab: undefined as ((back: boolean) => boolean) | undefined,
  /** Press an object from the keyboard. */
  press: undefined as ((target: any) => void) | undefined,
  /** Run when the stage is ready, before the movie plays. */
  start: [] as (() => void)[],
  onError: undefined as ((error: unknown) => void) | undefined,
  log: (...args: unknown[]): void => console.log(...args),
  /** Makes the drawing surface of a sprite, when scripts draw. */
  graphics: undefined as any,
  /** Plays the sounds on a clip's timeline, when there are any. Frame -1: the clip left the stage. */
  clipSound: undefined as ((clip: any, frame: number, from: number) => void) | undefined,
  /** Plays a sound of the movie by its number. */
  playIndex: undefined as ((sound: number) => void) | undefined,
  /** The camera layer, in movies that have one. */
  lens: undefined as {
    update(): void;
    render(view: any): boolean;
    /** The scene's children in the order the camera draws them under layer masks, or null without a camera. */
    order(): any[] | null;
    /** Draw some of the scene's children as the camera sees them. */
    paint(view: any, nodes: any[]): void;
    /** Does the camera blur or tilt any of these? */
    soft(nodes: any[]): boolean;
  } | undefined,
  /** Gives an instance the click action set in the editor, in movies that have any. */
  act: undefined as ((node: any, clip: any, act: any) => void) | undefined,
  /** Finds an armature of a clip, when scripts pose them. */
  armature: undefined as any,
  /** Makes a text field of the timeline. */
  text: undefined as any,
  /** Makes filter objects from the timeline's filter settings, when filters are published. */
  filters: undefined as ((data: any) => any) | undefined,
  hooks: {
    /** Compares the outlines of two objects. */
    shapes: undefined as ((a: any, b: any) => boolean) | undefined,
    /** Run every display frame before scripts' updates, and after them. */
    poll: [] as (() => void)[],
    /** Run after a tick or an update, to clear input edges. */
    settle: [] as ((inTick: boolean) => void)[],
    update: [] as ((delta: number) => void)[],
    /** Run when the movie pauses or resumes. */
    pause: [] as ((paused: boolean) => void)[],
    reset: [] as (() => void)[],
  },
};
/** Makes one timeline's frame functions for one clip. @internal */
export type TimelineCode = (clip: object) => Record<number, () => void>;

/** @internal */
export function guard<A extends unknown[]>(fn: (...args: A) => unknown, self: unknown, ...args: A): void {
  try {
    fn.apply(self, args);
  } catch (error) {
    core.report(error);
  }
}

/** Write to the Output panel while testing, and to the browser's console. */
export function trace(...values: unknown[]): void {
  core.log(...values);
}
