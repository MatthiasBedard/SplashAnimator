import type { Button } from './button';
import { core } from './core';
import { DisplayObject, DisplayObjectContainer, InteractiveObject } from './display';
import { Event, MouseEvent, TouchEvent } from './events';
import { runScripts } from './movieclip';
import type { Sprite } from './sprite';
import { stage } from './stage';

/** The mouse, or the first finger on a touch screen. */
export const Mouse = {
  get x(): number { return stage.pointerX; },
  get y(): number { return stage.pointerY; },
  /** The left button, or a finger, is down. */
  get isDown(): boolean { return down.size > 0 && downButton === 0; },
  get rightDown(): boolean { return down.size > 0 && downButton === 2; },
  /** Went down since the last update (or the last frame, inside frame events and scripts). */
  get pressed(): boolean { return edges[core.inTick ? 1 : 0].pressed; },
  get released(): boolean { return edges[core.inTick ? 1 : 0].released; },
  /** The last pointer used was a finger. */
  get isTouch(): boolean { return touch; },
  /** Show a cursor of your choice ('crosshair', 'none', ...), or null to let buttons decide. */
  get cursor(): string | null { return cursor; },
  set cursor(v: string | null) { cursor = v === 'auto' ? null : v; showCursor(); },
  hide(): void { Mouse.cursor = 'none'; },
  show(): void { Mouse.cursor = null; },
  /** Hold the pointer for games that look around with it. Read `movementX` and `movementY`. */
  lock(): void { void (stage._canvas?.requestPointerLock?.() as unknown as Promise<void> | undefined)?.catch?.(() => {}); },
  unlock(): void { document.exitPointerLock?.(); },
  /** Movement since the last update in movie pixels, also while locked. */
  movementX: 0,
  movementY: 0,
};
/** Fingers on the screen now. */
export const touches: ReadonlyMap<number, { x: number; y: number; target: DisplayObject }> = new Map();

let touch = false, cursor: string | null = null, downButton = 0, primary = -1, lastClick = 0, lastTarget: DisplayObject | null = null;
let over: DisplayObject[] = [], inside = false, buttonHeld: Button | null = null;
const edges = [{ pressed: false, released: false }, { pressed: false, released: false }];
/** Object under each pressed pointer. */
const down = new Map<number, DisplayObject>();
const fingers = touches as Map<number, { x: number; y: number; target: DisplayObject }>;

const isButton = (o: DisplayObject): o is Button => '_now' in o;
function showCursor() {
  if (!stage._canvas) return;
  const hand = over.some((o) => (o as Sprite).buttonMode && (o as Sprite).useHandCursor !== false);
  stage._canvas.style.cursor = cursor ?? (hand ? 'pointer' : 'default');
}
function pick(): DisplayObject {
  return (inside ? stage._pick(stage.pointerX, stage.pointerY) : null) ?? stage;
}
function send(target: DisplayObject, type: string, e: PointerEvent | undefined, options: Partial<MouseEvent> = {}, bubbles = true): void {
  if (!target._events && !bubbles) return;
  const event = type.startsWith('touch') ? new TouchEvent(type, bubbles) : new MouseEvent(type, bubbles);
  event.stageX = stage.pointerX;
  event.stageY = stage.pointerY;
  const p = target === stage ? { x: event.stageX, y: event.stageY } : target._toLocal(event.stageX, event.stageY);
  event.localX = p.x;
  event.localY = p.y;
  event.buttonDown = down.size > 0;
  if (e) {
    event.button = Math.max(0, e.button);
    event.ctrlKey = e.ctrlKey || e.metaKey;
    event.altKey = e.altKey;
    event.shiftKey = e.shiftKey;
    event.pointerType = e.pointerType as MouseEvent['pointerType'];
    if (event instanceof TouchEvent) {
      event.touchPointID = e.pointerId;
      event.pressure = e.pressure;
    }
  }
  Object.assign(event, options);
  target.dispatchEvent(event);
}
/** Send rolls in and out for what the pointer is over now. */
function hover(target: DisplayObject, e?: PointerEvent): void {
  const path: DisplayObject[] = [];
  for (let o: DisplayObject | null = target; o && o !== stage; o = o.parent) path.push(o);
  const was = over;
  if (was[0] === path[0] && was.length === path.length) return;
  over = path;
  if (was[0]) send(was[0], 'mouseOut', e);
  for (const o of was) if (!path.includes(o)) {
    if (isButton(o)) o._state(0);
    send(o, 'rollOut', e, {}, false);
  }
  if (path[0]) send(path[0], 'mouseOver', e);
  for (const o of path.slice().reverse()) if (!was.includes(o)) {
    if (isButton(o) && o.enabled !== false) o._state(buttonHeld === o ? 2 : down.size ? 0 : 1);
    send(o, 'rollOver', e, {}, false);
  }
  showCursor();
}
/** Where a browser event is on the stage. */
function locate(e: { clientX: number; clientY: number }): { x: number; y: number } {
  const box = stage._canvas!.getBoundingClientRect(), v = stage._view, c = stage._canvas!;
  return { x: ((e.clientX - box.left) * (c.width / box.width) - v[4]) / v[0], y: ((e.clientY - box.top) * (c.height / box.height) - v[5]) / v[3] };
}
function onPointer(e: PointerEvent): void {
  const type = e.type, at = locate(e);
  touch = e.pointerType === 'touch';
  if (touch) touchEvent(e, at);
  // Only the first finger acts as the mouse.
  if (primary >= 0 && e.pointerId !== primary && down.size) return;
  inside = type !== 'pointerleave' && type !== 'pointercancel';
  if (document.pointerLockElement !== stage._canvas) {
    Mouse.movementX += at.x - stage.pointerX;
    Mouse.movementY += at.y - stage.pointerY;
    stage.pointerX = at.x;
    stage.pointerY = at.y;
  } else {
    Mouse.movementX += e.movementX;
    Mouse.movementY += e.movementY;
  }
  stage.dragged?._drag?.(stage.pointerX, stage.pointerY);
  const target = pick();
  hover(target, e);
  if (type === 'pointerdown') {
    e.preventDefault();
    stage._canvas!.focus({ preventScroll: true });
    try { stage._canvas!.setPointerCapture(e.pointerId); } catch { /* A made-up event has no pointer to capture. */ }
    primary = e.pointerId;
    downButton = e.button;
    down.set(e.pointerId, target);
    for (const edge of edges) edge.pressed = true;
    buttonHeld = e.button === 0 ? (over.find(isButton) ?? null) : null;
    if (buttonHeld?.enabled) buttonHeld._state(2);
    const focusable = over.find((o) => o instanceof InteractiveObject && (o.tabEnabled || '_input' in o)) as InteractiveObject | undefined;
    stage.focus = focusable ?? null;
    send(target, e.button === 2 ? 'rightMouseDown' : 'mouseDown', e);
  } else if (type === 'pointerup' || type === 'pointercancel') {
    const pressed = down.get(e.pointerId);
    if (!pressed) return;
    down.delete(e.pointerId);
    primary = -1;
    for (const edge of edges) edge.released = true;
    const held = buttonHeld;
    buttonHeld = null;
    if (held?.enabled) held._state(over.includes(held) ? (touch ? 0 : 1) : 0);
    const right = e.button === 2;
    if (type === 'pointerup') {
      send(target, right ? 'rightMouseUp' : 'mouseUp', e);
      // A press and release inside the same object is a click, even across its children.
      const clicked = common(pressed, target);
      if (clicked && e.button === 1) send(clicked, 'middleClick', e);
      else if (clicked && right) send(clicked, 'rightClick', e);
      else if (clicked) {
        send(clicked, 'click', e);
        if (clicked === lastTarget && e.timeStamp - lastClick < 400) {
          send(clicked, 'doubleClick', e);
          lastTarget = null;
        } else {
          lastTarget = clicked;
          lastClick = e.timeStamp;
        }
      }
    }
    for (let o: DisplayObject | null = pressed; o && o !== stage; o = o.parent) if (!over.includes(o)) send(o, 'releaseOutside', e, {}, false);
    if (touch) {
      inside = false;
      hover(stage, e);
    }
  } else if (type === 'pointermove') send(target, 'mouseMove', e);
}
function common(a: DisplayObject, b: DisplayObject): DisplayObject | null {
  if (a === b) return a;
  for (let o: DisplayObject | null = a; o && o !== stage; o = o.parent)
    if (o instanceof DisplayObjectContainer && o.contains(b)) return o;
  return null;
}
function touchEvent(e: PointerEvent, at: { x: number; y: number }): void {
  const id = e.pointerId, begin = e.type === 'pointerdown';
  const finger = fingers.get(id);
  const saved = [stage.pointerX, stage.pointerY];
  stage.pointerX = at.x;
  stage.pointerY = at.y;
  if (begin) {
    const target = stage._pick(at.x, at.y) ?? stage;
    fingers.set(id, { ...at, target });
    send(target, 'touchBegin', e);
  } else if (finger) {
    finger.x = at.x;
    finger.y = at.y;
    if (e.type === 'pointermove') send(finger.target, 'touchMove', e);
    else {
      fingers.delete(id);
      send(finger.target, 'touchEnd', e);
      if (e.type === 'pointerup' && (stage._pick(at.x, at.y) ?? stage) === finger.target) send(finger.target, 'touchTap', e);
    }
  }
  [stage.pointerX, stage.pointerY] = saved;
}
function onWheel(e: WheelEvent): void {
  const target = pick();
  if (!target._events && !stage.hasEventListener('mouseWheel') && !over.some((o) => o.hasEventListener('mouseWheel'))) return;
  e.preventDefault();
  send(target, 'mouseWheel', e as unknown as PointerEvent, { delta: -Math.sign(e.deltaY) * Math.max(1, Math.round(Math.abs(e.deltaY) / (e.deltaMode ? 3 : 100) * 3)) });
  runScripts();
}
const types = ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'pointerleave'] as const;
const listen = (e: globalThis.Event) => {
  if (stage.paused && e.type !== 'pointerup') return;
  onPointer(e as PointerEvent);
  runScripts();
};
const menu = (e: globalThis.Event) => e.preventDefault();
/** @internal */
export function startPointer(): void {
  const canvas = stage._canvas!;
  for (const type of types) canvas.addEventListener(type, listen);
  canvas.addEventListener('wheel', onWheel, { passive: false });
  canvas.addEventListener('contextmenu', menu);
  canvas.style.touchAction = 'none';
}
core.start.push(startPointer);
// Objects move under a still pointer too.
core.hooks.settle.push((inTick) => {
  const edge = edges[inTick ? 1 : 0];
  edge.pressed = edge.released = false;
  if (inTick) return;
  Mouse.movementX = Mouse.movementY = 0;
  if (inside && !touch && stage._changed === core.paint) hover(pick());
});
core.hooks.reset.push(() => {
  down.clear();
  fingers.clear();
  over = [];
  buttonHeld = lastTarget = null;
  primary = -1;
  inside = false;
  cursor = null;
});
/** @internal */
export type { Event };
core.press = (target: DisplayObject) => {
  if (isButton(target)) {
    target._state(2);
    target._state(over.includes(target) ? 1 : 0);
  }
  send(target, 'click', undefined);
};
