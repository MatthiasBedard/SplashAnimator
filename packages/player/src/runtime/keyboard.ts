import { core } from './core';
import { KeyboardEvent } from './events';
import { runScripts } from './movieclip';
import { stage } from './stage';

/** Keys by position on the keyboard, so WASD stays in place on every layout. */
export type KeyName =
  | 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown' | 'Space' | 'Enter' | 'Escape' | 'Tab' | 'Backspace' | 'Delete'
  | 'ShiftLeft' | 'ShiftRight' | 'ControlLeft' | 'ControlRight' | 'AltLeft' | 'AltRight' | 'Home' | 'End' | 'PageUp' | 'PageDown'
  | `Key${'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G' | 'H' | 'I' | 'J' | 'K' | 'L' | 'M' | 'N' | 'O' | 'P' | 'Q' | 'R' | 'S' | 'T' | 'U' | 'V' | 'W' | 'X' | 'Y' | 'Z'}`
  | `Digit${0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9}` | `F${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12}`
  | `Numpad${0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9}` | (string & {});
/** A key number such as `Keyboard.LEFT`, a position such as 'KeyA', or the character on the key such as 'a'. */
export type Key = number | KeyName;

const held = new Map<string, { number: number; key: string }>();
const edges = [{ down: new Map(held), up: new Map(held) }, { down: new Map(held), up: new Map(held) }];
const matches = (code: string, info: { number: number; key: string }, key: Key) =>
  typeof key === 'number' ? info.number === key : code === key || info.key === key.toLowerCase();
const has = (keys: Map<string, { number: number; key: string }>, key: Key) => {
  for (const [code, info] of keys) if (matches(code, info, key)) return true;
  return false;
};

/** The keyboard now. For key events, listen to 'keyDown' and 'keyUp' on the stage. */
export const Keyboard = {
  /** Is the key held? `if (Keyboard.isDown(Keyboard.LEFT)) this.x -= 5;` */
  isDown: (key: Key): boolean => has(held, key),
  /** Did the key go down since the last update (or the last frame, inside frame events and scripts)? */
  pressed: (key: Key): boolean => has(edges[core.inTick ? 1 : 0].down, key),
  /** Was the key let go since the last update or frame? */
  released: (key: Key): boolean => has(edges[core.inTick ? 1 : 0].up, key),
  /** True while any key is held. */
  get anyDown(): boolean { return held.size > 0; },
  /** Keep the browser from scrolling on arrow keys and space. */
  preventDefault: true,
  LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40, SPACE: 32, ENTER: 13, ESCAPE: 27, TAB: 9, BACKSPACE: 8, DELETE: 46, INSERT: 45,
  SHIFT: 16, CONTROL: 17, ALTERNATE: 18, HOME: 36, END: 35, PAGE_UP: 33, PAGE_DOWN: 34, CAPS_LOCK: 20,
  A: 65, B: 66, C: 67, D: 68, E: 69, F: 70, G: 71, H: 72, I: 73, J: 74, K: 75, L: 76, M: 77, N: 78, O: 79, P: 80, Q: 81, R: 82, S: 83,
  T: 84, U: 85, V: 86, W: 87, X: 88, Y: 89, Z: 90,
  NUMBER_0: 48, NUMBER_1: 49, NUMBER_2: 50, NUMBER_3: 51, NUMBER_4: 52, NUMBER_5: 53, NUMBER_6: 54, NUMBER_7: 55, NUMBER_8: 56, NUMBER_9: 57,
  NUMPAD_0: 96, NUMPAD_1: 97, NUMPAD_2: 98, NUMPAD_3: 99, NUMPAD_4: 100, NUMPAD_5: 101, NUMPAD_6: 102, NUMPAD_7: 103, NUMPAD_8: 104, NUMPAD_9: 105,
  F1: 112, F2: 113, F3: 114, F4: 115, F5: 116, F6: 117, F7: 118, F8: 119, F9: 120, F10: 121, F11: 122, F12: 123,
};

const typing = (target: EventTarget | null) => target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
function onKey(e: globalThis.KeyboardEvent): void {
  const down = e.type === 'keydown', field = typing(e.target);
  if (stage.paused && down) return;
  const info = { number: e.keyCode, key: e.key.toLowerCase() };
  if (!field) {
    if (down) {
      if (!held.has(e.code)) for (const edge of edges) edge.down.set(e.code, info);
      held.set(e.code, info);
      if (Keyboard.preventDefault && !e.ctrlKey && !e.metaKey && /^(Arrow|Space|Page|Home|End)/.test(e.code)) e.preventDefault();
    } else if (held.delete(e.code)) for (const edge of edges) edge.up.set(e.code, info);
  }
  const event = new KeyboardEvent(down ? 'keyDown' : 'keyUp', true, true);
  event.keyCode = e.keyCode;
  event.code = e.code;
  event.key = e.key;
  event.charCode = e.key.length === 1 ? e.key.charCodeAt(0) : 0;
  event.repeat = e.repeat;
  event.ctrlKey = e.ctrlKey || e.metaKey;
  event.altKey = e.altKey;
  event.shiftKey = e.shiftKey;
  const target = stage.focus?.stage ? stage.focus : stage;
  // Enter and Space press a focused button.
  if (down && !e.repeat && !field && target !== stage && 'buttonMode' in target && (target as { buttonMode: boolean }).buttonMode && /^(Enter|Space)$/.test(e.code))
    core.press?.(target);
  if (!target.dispatchEvent(event)) e.preventDefault();
  // Tab walks through the buttons and text fields, unless a script took the key or the keyboard is elsewhere on the page.
  else if (down && e.code === 'Tab' && !e.ctrlKey && !e.altKey && !e.metaKey && core.tab
    && (e.target === stage._canvas || (field && (stage.focus as { _editing?: boolean } | null)?._editing)) && core.tab(e.shiftKey)) e.preventDefault();
  runScripts();
}
const release = () => {
  for (const [code, info] of held) for (const edge of edges) edge.up.set(code, info);
  held.clear();
};
/** @internal */
export function startKeyboard(): void {
  window.addEventListener('keydown', onKey);
  window.addEventListener('keyup', onKey);
  // Keys let go in another window send nothing here.
  window.addEventListener('blur', release);
  stage._canvas!.tabIndex = 0;
  stage._canvas!.style.outline = 'none';
  stage._canvas!.focus({ preventScroll: true });
}
core.start.push(startKeyboard);
core.hooks.settle.push((inTick) => {
  const edge = edges[inTick ? 1 : 0];
  edge.down.clear();
  edge.up.clear();
});
core.hooks.reset.push(() => {
  held.clear();
  for (const edge of edges) { edge.down.clear(); edge.up.clear(); }
});
