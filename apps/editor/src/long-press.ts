/** Press and hold with a finger or a pen opens the context menu, as a right-click does with a mouse.
 *
 * WebViews do not all send `contextmenu` for a long press (and a pen's is a system setting many
 * turn off), so the editor makes its own: after `delay` ms without moving more than `slop` px a
 * `contextmenu` goes to the pressed element. The rest of that press, and the click it would end
 * with, are swallowed.
 *
 * On a surface where the press has already started something (a stroke, a pan, a frame scrub),
 * a `pointercancel` undoes that first (`'gesture'`). Anywhere else (`'menu'`) the press is only
 * taken over when something answered the `contextmenu`; a slow tap on a button stays a tap. */
export type LongPressPointer = 'touch' | 'pen';
export type LongPressHost = {
  /** How a held press on `target` opens its menu, or null when it does not there. */
  accept(target: Element, pointer: LongPressPointer): 'gesture' | 'menu' | null;
  delay?: number;
  slop?: number;
};

export const LONG_PRESS_DELAY = 500;
export const LONG_PRESS_SLOP = 10;

export function installLongPress(root: Window, host: LongPressHost) {
  const delay = host.delay ?? LONG_PRESS_DELAY;
  const slop = host.slop ?? LONG_PRESS_SLOP;
  type Press = { pointer: number; type: LongPressPointer; kind: 'gesture' | 'menu'; x: number; y: number; target: Element; timer: ReturnType<typeof setTimeout> };
  let press: Press | null = null;
  /** The press that opened a menu: its remaining events are swallowed. */
  let fired: number | null = null;
  let endingClick: { pointer: number; until: number } | null = null;

  const clear = () => {
    if (press) clearTimeout(press.timer);
    press = null;
  };

  function fire() {
    if (!press) return;
    const { pointer, type, kind, x, y, target } = press;
    press = null;
    if (!target.isConnected) return;
    const init = { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y };
    const cancel = () => target.dispatchEvent(new PointerEvent('pointercancel', { ...init, cancelable: false, pointerId: pointer, pointerType: type, isPrimary: true }));
    const menu = () => !target.dispatchEvent(new MouseEvent('contextmenu', { ...init, button: 2, buttons: 0 }));
    if (kind === 'gesture') {
      cancel();
      // Set after the cancel, which must reach the stage or timeline to undo the started gesture.
      fired = pointer;
      menu();
    } else {
      // Nothing has a menu here: the press goes on as it was.
      if (!menu()) return;
      // Whatever the press had begun (carrying a color, reordering a swatch) ends with the menu.
      if (target.isConnected) cancel();
      fired = pointer;
    }
    navigator.vibrate?.(10);
  }

  const swallow = (event: Event) => { event.preventDefault(); event.stopImmediatePropagation(); };

  function down(event: PointerEvent) {
    const type = event.pointerType;
    if (type !== 'touch' && type !== 'pen') return;
    // A second finger is a pinch or a two-finger pan, not a long press.
    if (press || !event.isPrimary) return clear();
    // A pen's side button is its own right-click, and its other end erases.
    if (event.button !== 0 || !(event.target instanceof Element)) return;
    const kind = host.accept(event.target, type);
    if (!kind) return;
    fired = null;
    press = { pointer: event.pointerId, type, kind, x: event.clientX, y: event.clientY, target: event.target, timer: setTimeout(fire, delay) };
  }
  function move(event: PointerEvent) {
    if (event.pointerId === fired) return swallow(event);
    if (press?.pointer === event.pointerId && Math.hypot(event.clientX - press.x, event.clientY - press.y) > slop) clear();
  }
  function up(event: PointerEvent) {
    if (event.pointerId === fired) {
      fired = null;
      endingClick = { pointer: event.pointerId, until: performance.now() + 400 };
      return swallow(event);
    }
    if (press?.pointer === event.pointerId) clear();
  }
  function click(event: MouseEvent) {
    if (!endingClick) return;
    const { pointer, until } = endingClick;
    if (performance.now() >= until) { endingClick = null; return; }
    // Only the click the held press ends with: a quick tap on the menu it opened is a new press.
    const id = (event as PointerEvent).pointerId;
    const other = typeof id === 'number' && id >= 0 ? id !== pointer
      : event.target instanceof Element && !!event.target.closest('[role="menu"]');
    if (other) return;
    endingClick = null;
    swallow(event);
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
