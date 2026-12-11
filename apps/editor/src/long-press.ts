/** Press and hold with a finger opens the context menu, as a right-click does with a mouse.
 *
 * Mobile WebViews do not all send `contextmenu` for a long press, so the editor makes its own:
 * after `delay` ms without moving more than `slop` px, the press cancels whatever the finger
 * started (a stroke, a pan, a frame scrub) with a `pointercancel`, then sends a `contextmenu`
 * at that point. The rest of that touch, and the click it would end with, are swallowed. */
export type LongPressHost = {
  /** The element a press on `target` should open a menu for, or null when long press is off there. */
  accept(target: Element): Element | null;
  delay?: number;
  slop?: number;
};

export const LONG_PRESS_DELAY = 500;
export const LONG_PRESS_SLOP = 10;

export function installLongPress(root: Window, host: LongPressHost) {
  const delay = host.delay ?? LONG_PRESS_DELAY;
  const slop = host.slop ?? LONG_PRESS_SLOP;
  let press: { pointer: number; x: number; y: number; target: Element; timer: ReturnType<typeof setTimeout> } | null = null;
  /** The touch that opened a menu: its remaining events are swallowed. */
  let fired: number | null = null;
  let swallowClickUntil = 0;

  const clear = () => {
    if (press) clearTimeout(press.timer);
    press = null;
  };

  function fire() {
    if (!press) return;
    const { pointer, x, y, target } = press;
    press = null;
    const init = { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y };
    target.dispatchEvent(new PointerEvent('pointercancel', { ...init, cancelable: false, pointerId: pointer, pointerType: 'touch', isPrimary: true }));
    // Set after the cancel, which must reach the stage or timeline to undo the started gesture.
    fired = pointer;
    target.dispatchEvent(new MouseEvent('contextmenu', { ...init, button: 2, buttons: 0 }));
    navigator.vibrate?.(10);
  }

  const swallow = (event: Event) => { event.preventDefault(); event.stopImmediatePropagation(); };

  function down(event: PointerEvent) {
    if (event.pointerType !== 'touch') return;
    // A second finger is a pinch or a two-finger pan, not a long press.
    if (press || !event.isPrimary) return clear();
    if (!(event.target instanceof Element)) return;
    const target = host.accept(event.target);
    if (!target) return;
    fired = null;
    press = { pointer: event.pointerId, x: event.clientX, y: event.clientY, target, timer: setTimeout(fire, delay) };
  }
  function move(event: PointerEvent) {
    if (event.pointerId === fired) return swallow(event);
    if (press?.pointer === event.pointerId && Math.hypot(event.clientX - press.x, event.clientY - press.y) > slop) clear();
  }
  function up(event: PointerEvent) {
    if (event.pointerId === fired) {
      fired = null;
      swallowClickUntil = performance.now() + 400;
      return swallow(event);
    }
    if (press?.pointer === event.pointerId) clear();
  }
  function click(event: MouseEvent) {
    if (performance.now() < swallowClickUntil) { swallowClickUntil = 0; swallow(event); }
  }
  function nativeMenu(event: MouseEvent) {
    // A WebView that does send its own long-press menu would open a second one.
    if (fired !== null && event.isTrusted) swallow(event);
  }

  const options = { capture: true };
  root.addEventListener('pointerdown', down, options);
  root.addEventListener('pointermove', move, options);
  root.addEventListener('pointerup', up, options);
  root.addEventListener('pointercancel', up, options);
  root.addEventListener('click', click, options);
  root.addEventListener('contextmenu', nativeMenu, options);
  return () => {
    clear();
    root.removeEventListener('pointerdown', down, options);
    root.removeEventListener('pointermove', move, options);
    root.removeEventListener('pointerup', up, options);
    root.removeEventListener('pointercancel', up, options);
    root.removeEventListener('click', click, options);
    root.removeEventListener('contextmenu', nativeMenu, options);
  };
}
