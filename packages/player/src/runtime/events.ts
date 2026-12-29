import { core, guard } from './core';

/** Something that happened. Listeners receive it; `target` is the object it happened to. */
export class Event {
  static readonly ADDED = 'added';
  static readonly ADDED_TO_STAGE = 'addedToStage';
  static readonly REMOVED = 'removed';
  static readonly REMOVED_FROM_STAGE = 'removedFromStage';
  /** Once per timeline tick, before the frame's scripts. */
  static readonly ENTER_FRAME = 'enterFrame';
  static readonly EXIT_FRAME = 'exitFrame';
  /** Once per screen refresh. `event.delta` is the time since the last one, in seconds. */
  static readonly UPDATE = 'update';
  static readonly CHANGE = 'change';
  static readonly COMPLETE = 'complete';
  static readonly SOUND_COMPLETE = 'soundComplete';
  static readonly RESIZE = 'resize';
  static readonly ACTIVATE = 'activate';
  static readonly DEACTIVATE = 'deactivate';
  static readonly FULLSCREEN = 'fullScreen';
  static readonly SCENE = 'sceneChange';

  readonly type: string;
  /** Passes from the target up through its parents. */
  readonly bubbles: boolean;
  readonly cancelable: boolean;
  /** Anything you want to send along. */
  data: any;
  /** The object the event happened to. */
  target: any = null;
  /** The object whose listener is running. */
  currentTarget: any = null;
  /** 1 on the way down to the target, 2 at the target, 3 on the way up. */
  eventPhase = 2;
  /** @internal */
  _stop = 0;
  /** @internal */
  _prevented = false;

  constructor(type: string, bubbles = false, cancelable = false, data?: any) {
    this.type = type;
    this.bubbles = bubbles;
    this.cancelable = cancelable;
    this.data = data;
  }
  /** Keep the event from reaching further objects. */
  stopPropagation(): void {
    if (!this._stop) this._stop = 1;
  }
  /** Also skip this object's remaining listeners. */
  stopImmediatePropagation(): void {
    this._stop = 2;
  }
  preventDefault(): void {
    if (this.cancelable) this._prevented = true;
  }
  isDefaultPrevented(): boolean {
    return this._prevented;
  }
  clone(): Event {
    return new Event(this.type, this.bubbles, this.cancelable, this.data);
  }
  toString(): string {
    return `[Event ${this.type}]`;
  }
}

/** Sent once per screen refresh. */
export class UpdateEvent extends Event {
  /** Seconds since the last update. Multiply speeds by it for the same motion on every screen. */
  delta = 0;
  /** Seconds the movie has been running. */
  time = 0;
}

/** A mouse, pen or first-finger event. */
export class MouseEvent extends Event {
  static readonly CLICK = 'click';
  static readonly DOUBLE_CLICK = 'doubleClick';
  static readonly RIGHT_CLICK = 'rightClick';
  static readonly MOUSE_DOWN = 'mouseDown';
  static readonly MOUSE_UP = 'mouseUp';
  static readonly MOUSE_MOVE = 'mouseMove';
  static readonly MOUSE_OVER = 'mouseOver';
  static readonly MOUSE_OUT = 'mouseOut';
  /** Enters the object or any of its children, once. */
  static readonly ROLL_OVER = 'rollOver';
  static readonly ROLL_OUT = 'rollOut';
  static readonly MOUSE_WHEEL = 'mouseWheel';
  /** The button was pressed on this object and let go somewhere else. */
  static readonly RELEASE_OUTSIDE = 'releaseOutside';
  stageX = 0;
  stageY = 0;
  /** Position in the target's own coordinates. */
  localX = 0;
  localY = 0;
  buttonDown = false;
  /** 0 left, 1 middle, 2 right. */
  button = 0;
  /** Wheel steps: positive scrolls up. */
  delta = 0;
  ctrlKey = false;
  altKey = false;
  shiftKey = false;
  pointerType: 'mouse' | 'pen' | 'touch' = 'mouse';
}

/** One finger. Every finger on the screen sends its own events. */
export class TouchEvent extends MouseEvent {
  static readonly TOUCH_BEGIN = 'touchBegin';
  static readonly TOUCH_MOVE = 'touchMove';
  static readonly TOUCH_END = 'touchEnd';
  static readonly TOUCH_TAP = 'touchTap';
  touchPointID = 0;
  pressure = 0;
}

export class KeyboardEvent extends Event {
  static readonly KEY_DOWN = 'keyDown';
  static readonly KEY_UP = 'keyUp';
  /** Key number, as in `Keyboard.LEFT`. */
  keyCode = 0;
  /** The physical key, such as 'KeyA' or 'ArrowLeft', whatever the keyboard layout. */
  code = '';
  /** The character or key name typed, such as 'a' or 'ArrowLeft'. */
  key = '';
  /** The character's number, or 0 for keys that type nothing. */
  charCode = 0;
  /** The key is held and repeating. */
  repeat = false;
  ctrlKey = false;
  altKey = false;
  shiftKey = false;
}

export class TimerEvent extends Event {
  static readonly TIMER = 'timer';
  static readonly TIMER_COMPLETE = 'timerComplete';
}

export class FocusEvent extends Event {
  static readonly FOCUS_IN = 'focusIn';
  static readonly FOCUS_OUT = 'focusOut';
}

/** The events the player sends and what their listeners receive. Add your own with `declare global`. */
export interface EventMap {
  added: Event;
  addedToStage: Event;
  removed: Event;
  removedFromStage: Event;
  enterFrame: Event;
  exitFrame: Event;
  update: UpdateEvent;
  change: Event;
  complete: Event;
  soundComplete: Event;
  resize: Event;
  activate: Event;
  deactivate: Event;
  fullScreen: Event;
  sceneChange: Event;
  click: MouseEvent;
  doubleClick: MouseEvent;
  rightClick: MouseEvent;
  mouseDown: MouseEvent;
  mouseUp: MouseEvent;
  mouseMove: MouseEvent;
  mouseOver: MouseEvent;
  mouseOut: MouseEvent;
  rollOver: MouseEvent;
  rollOut: MouseEvent;
  mouseWheel: MouseEvent;
  releaseOutside: MouseEvent;
  touchBegin: TouchEvent;
  touchMove: TouchEvent;
  touchEnd: TouchEvent;
  touchTap: TouchEvent;
  keyDown: KeyboardEvent;
  keyUp: KeyboardEvent;
  timer: TimerEvent;
  timerComplete: TimerEvent;
  focusIn: FocusEvent;
  focusOut: FocusEvent;
}
export interface ListenerOptions {
  /** Listen on the way down to the target instead of on the way up. */
  capture?: boolean;
  /** Higher numbers run first. */
  priority?: number;
  /** Remove the listener after its first event. */
  once?: boolean;
}
type Listener = { fn: (event: any) => void; capture: boolean; priority: number; once: boolean };

/** Objects listening to events that go to everyone at once. @internal */
export const broadcasts: Record<string, Set<EventDispatcher>> = {
  enterFrame: new Set(), exitFrame: new Set(), update: new Set(), activate: new Set(), deactivate: new Set(),
};

/** Sends events to listeners. Every display object, sound channel and timer is one. */
export class EventDispatcher {
  /** @internal */
  _events: Map<string, Listener[]> | undefined;

  addEventListener<K extends keyof EventMap>(type: K, listener: (event: EventMap[K]) => void, useCapture?: boolean, priority?: number): void;
  addEventListener(type: string, listener: (event: any) => void, useCapture?: boolean, priority?: number): void;
  addEventListener(type: string, listener: (event: any) => void, useCapture = false, priority = 0): void {
    this._listen(type, listener, useCapture, priority, false);
  }
  removeEventListener(type: string, listener: (event: any) => void, useCapture = false): void {
    const list = this._events?.get(type);
    const at = list ? list.findIndex((l) => l.fn === listener && l.capture === useCapture) : -1;
    if (at < 0) return;
    if (list!.length === 1) {
      this._events!.delete(type);
      broadcasts[type]?.delete(this);
      // A new list, so a dispatch that is reading the old one carries on undisturbed.
    } else this._events!.set(type, list!.filter((_, i) => i !== at));
  }
  /**
   * Listen and get back a function that stops listening.
   * `const off = hero.on('click', jump); off();`
   */
  on<K extends keyof EventMap>(type: K, listener: (event: EventMap[K]) => void, options?: ListenerOptions): () => void;
  on(type: string, listener: (event: any) => void, options?: ListenerOptions): () => void;
  on(type: string, listener: (event: any) => void, options: ListenerOptions = {}): () => void {
    this._listen(type, listener, !!options.capture, options.priority ?? 0, !!options.once);
    return () => this.removeEventListener(type, listener, !!options.capture);
  }
  /** Listen for one event only. */
  once<K extends keyof EventMap>(type: K, listener: (event: EventMap[K]) => void): () => void;
  once(type: string, listener: (event: any) => void): () => void;
  once(type: string, listener: (event: any) => void): () => void {
    return this.on(type, listener, { once: true });
  }
  off(type: string, listener: (event: any) => void): void {
    this.removeEventListener(type, listener);
    this.removeEventListener(type, listener, true);
  }
  hasEventListener(type: string): boolean {
    return !!this._events?.has(type);
  }
  /** Returns false when a listener called `preventDefault()`. */
  dispatchEvent(event: Event): boolean {
    event.target = this;
    event._stop = 0;
    this._dispatch(event);
    return !event._prevented;
  }
  /** Send an event of your own: `this.emit('scored', 10)` arrives as `event.data`. */
  emit(type: string, data?: any, bubbles = false): void {
    if (bubbles || this._events?.has(type)) this.dispatchEvent(new Event(type, bubbles, false, data));
  }
  /** @internal */
  _dispatch(event: Event): void {
    this._call(event, 2);
  }
  /** Run this object's listeners. Phase 1 runs only capture listeners, phase 3 only the others. @internal */
  _call(event: Event, phase: number): void {
    const list = this._events?.get(event.type);
    if (!list) return;
    event.currentTarget = this;
    event.eventPhase = phase;
    for (let i = 0; i < list.length; i++) {
      const l = list[i];
      if (phase === 1 ? !l.capture : l.capture) continue;
      if (l.once) this.removeEventListener(event.type, l.fn, l.capture);
      guard(l.fn, this, event);
      if (event._stop === 2) return;
    }
  }
  private _listen(type: string, fn: (event: any) => void, capture: boolean, priority: number, once: boolean) {
    if (typeof fn !== 'function') throw TypeError(`The listener for "${type}" is not a function.`);
    const events: Map<string, Listener[]> = (this._events ??= new Map());
    const list: Listener[] = events.get(type) ?? [];
    if (list.some((l) => l.fn === fn && l.capture === capture)) return;
    const next = list.slice();
    let at = next.length;
    while (at > 0 && next[at - 1].priority < priority) at--;
    next.splice(at, 0, { fn, capture, priority, once });
    events.set(type, next);
    if (type in broadcasts && this._hears()) broadcasts[type].add(this);
  }
  /** Display objects hear frame events only while they are on the stage. @internal */
  _hears(): boolean {
    return true;
  }
}

/** @internal */
export function broadcast(event: Event): void {
  const listeners = broadcasts[event.type];
  if (!listeners.size) return;
  for (const object of Array.from(listeners)) {
    if (!listeners.has(object)) continue;
    event.target = object;
    event._stop = 0;
    object._call(event, 2);
  }
}
core.hooks.reset.push(() => {
  for (const set of Object.values(broadcasts)) set.clear();
});
