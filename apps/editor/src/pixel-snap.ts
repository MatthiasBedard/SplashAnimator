import type { Action } from 'svelte/action';

/** Dialogs centered with `inset: 0; margin: auto` land on half pixels when their
 * width or height is odd, and Chrome then resamples canvases inside them (the Test
 * Movie preview, for one). A transform does not help because the layout position
 * stays fractional, so offset the centering inset instead: moving one inset by 2d
 * moves the centered box by d. Only auto-centered fixed dialogs are adjusted. */
export const snapToPixels: Action<HTMLElement> = (node) => {
  let frame = 0;
  const update = () => {
    frame = 0;
    // A window the user moved or resized keeps the place they gave it.
    if (node.dataset.placed) return;
    node.style.top = '';
    node.style.left = '';
    const style = getComputedStyle(node);
    const centered = (start: string, end: string, before: string, after: string) =>
      parseFloat(start) === 0 && parseFloat(end) === 0 && Math.abs(parseFloat(before) - parseFloat(after)) < 1;
    if (style.position !== 'fixed') return;
    const box = node.getBoundingClientRect();
    if (!box.width && !box.height) return;
    const ratio = window.devicePixelRatio || 1;
    const dx = Math.round(box.left * ratio) / ratio - box.left;
    const dy = Math.round(box.top * ratio) / ratio - box.top;
    if (dy && centered(style.top, style.bottom, style.marginTop, style.marginBottom)) node.style.top = `${2 * dy}px`;
    if (dx && centered(style.left, style.right, style.marginLeft, style.marginRight)) node.style.left = `${2 * dx}px`;
  };
  const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
  const observer = new ResizeObserver(schedule);
  observer.observe(node);
  window.addEventListener('resize', schedule);
  update();
  return {
    destroy() {
      observer.disconnect();
      window.removeEventListener('resize', schedule);
      if (frame) cancelAnimationFrame(frame);
    },
  };
};
