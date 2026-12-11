import type { Action } from 'svelte/action';

/** How small a resized popup window may get, in CSS pixels. */
export const MIN_WINDOW_WIDTH = 240;
export const MIN_WINDOW_HEIGHT = 140;
/** How much of a moved window stays on screen, so its title bar can always be grabbed again. */
const KEEP_VISIBLE = 48;

/** Pins a centered popup window where it is, so it can be moved and resized from there. */
function pin(node: HTMLElement) {
  if (node.dataset.placed) return;
  const box = node.getBoundingClientRect();
  node.dataset.placed = 'true';
  node.style.margin = '0';
  node.style.inset = 'auto';
  node.style.left = `${box.left}px`;
  node.style.top = `${box.top}px`;
}

/** Puts a moved or resized popup window back to its own centered size and place. */
export function resetWindow(node: HTMLElement) {
  delete node.dataset.placed;
  for (const property of ['margin', 'inset', 'left', 'top', 'width', 'height', 'max-width', 'max-height'])
    node.style.removeProperty(property);
}

function drag(event: PointerEvent, node: HTMLElement, move: (dx: number, dy: number) => void) {
  if (event.button !== 0) return;
  event.preventDefault();
  pin(node);
  const handle = event.currentTarget as HTMLElement, startX = event.clientX, startY = event.clientY;
  handle.setPointerCapture(event.pointerId);
  const onMove = (e: PointerEvent) => move(e.clientX - startX, e.clientY - startY);
  const onEnd = () => {
    handle.removeEventListener('pointermove', onMove);
    handle.removeEventListener('pointerup', onEnd);
    handle.removeEventListener('pointercancel', onEnd);
  };
  handle.addEventListener('pointermove', onMove);
  handle.addEventListener('pointerup', onEnd);
  handle.addEventListener('pointercancel', onEnd);
}

/** Moves a popup window by dragging its title bar, like a desktop window. Double-clicking the
 * title bar puts it back in the middle at its own size. Buttons in the title bar still work. */
export const movableWindow: Action<HTMLElement, string | undefined> = (node, headerSelector = '.popup-header') => {
  const header = () => node.querySelector<HTMLElement>(`:scope > ${headerSelector}`);
  const grabbable = (event: Event) =>
    !(event.target as Element).closest('button, input, select, textarea, a, [contenteditable]');
  const onDown = (event: PointerEvent) => {
    if (!grabbable(event)) return;
    const box = node.getBoundingClientRect();
    drag(event, node, (dx, dy) => {
      const left = Math.min(Math.max(box.left + dx, KEEP_VISIBLE - box.width), innerWidth - KEEP_VISIBLE);
      const top = Math.min(Math.max(box.top + dy, 0), innerHeight - KEEP_VISIBLE);
      node.style.left = `${Math.round(left)}px`;
      node.style.top = `${Math.round(top)}px`;
    });
  };
  const onDouble = (event: MouseEvent) => { if (grabbable(event)) resetWindow(node); };
  let bound: HTMLElement | null = null;
  const bind = () => {
    const next = header();
    if (next === bound) return;
    bound?.removeEventListener('pointerdown', onDown);
    bound?.removeEventListener('dblclick', onDouble);
    bound = next;
    bound?.addEventListener('pointerdown', onDown);
    bound?.addEventListener('dblclick', onDouble);
    bound?.classList.add('movable');
  };
  bind();
  const observer = new MutationObserver(bind);
  observer.observe(node, { childList: true });
  return { destroy() { observer.disconnect(); bound?.removeEventListener('pointerdown', onDown); bound?.removeEventListener('dblclick', onDouble); } };
};

/** Resizes a popup window by dragging a grip in its lower right corner. */
export function startWindowResize(event: PointerEvent, node: HTMLElement) {
  const box = node.getBoundingClientRect();
  drag(event, node, (dx, dy) => {
    node.style.maxWidth = 'none';
    node.style.maxHeight = 'none';
    node.style.width = `${Math.round(Math.min(Math.max(box.width + dx, MIN_WINDOW_WIDTH), innerWidth - box.left))}px`;
    node.style.height = `${Math.round(Math.min(Math.max(box.height + dy, MIN_WINDOW_HEIGHT), innerHeight - box.top))}px`;
  });
}
