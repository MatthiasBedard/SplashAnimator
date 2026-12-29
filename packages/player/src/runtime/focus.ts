import type { Box } from '../movie';
import { core } from './core';
import { DisplayObjectContainer, InteractiveObject, type DisplayObject } from './display';
import { stage } from './stage';

/*
 * The Tab key walks through the buttons and text fields of a movie, and a ring shows which one
 * Enter or Space would press. Tab past the last one leaves the movie, so a page is never stuck in it.
 */
type Stop = InteractiveObject & { buttonMode?: boolean; mouseChildren?: boolean };
const boxOf = (o: DisplayObject): Box | undefined => o._boxIn(o._world());

/** Everything Tab stops at, in order. */
function stops(): Stop[] {
  const found: { o: Stop; box: Box }[] = [];
  const walk = (node: DisplayObject): void => {
    if (!node._visible || node._masks) return;
    const o = node as Stop;
    let stop = false;
    if (node instanceof InteractiveObject && !node._isStage()) {
      stop = o.tabEnabled ?? (o.buttonMode === true && o.mouseEnabled);
      const box = stop ? boxOf(o) : undefined;
      if (box) found.push({ o, box });
    }
    // A button's own artwork is not walked into.
    if (node instanceof DisplayObjectContainer && node.tabChildren && !(stop && o.mouseChildren === false)) for (const child of node._children) walk(child);
  };
  walk(stage);
  // Numbered stops first, by number; the rest as they read: row by row, left to right.
  const numbered = found.filter(({ o }) => o.tabIndex >= 0).sort((a, b) => a.o.tabIndex - b.o.tabIndex);
  const rest = found.filter(({ o }) => o.tabIndex < 0).sort((a, b) => a.box[1] - b.box[1]), rows: (typeof rest)[] = [];
  for (const item of rest) {
    const row = rows.at(-1), first = row?.[0].box;
    if (row && first && item.box[1] < first[1] + (first[3] - first[1]) / 2) row.push(item);
    else rows.push([item]);
  }
  return [...numbered, ...rows.flatMap((row) => row.sort((a, b) => a.box[0] - b.box[0]))].map(({ o }) => o);
}

let ring: HTMLDivElement | undefined;
/** The object the keyboard put the focus on: only that one gets a ring. */
let walked: InteractiveObject | null = null;
function place(): void {
  const o = stage.focus;
  if (o && !o.stage) {
    stage.focus = null;
    return place();
  }
  if (o !== walked) walked = null;
  const box = o && walked && stage.stageFocusRect && o.focusRect !== false ? boxOf(o) : undefined;
  if (!box) {
    ring?.remove();
    ring = undefined;
    return;
  }
  const canvas = stage._canvas!, v = stage._view, r = canvas.clientWidth / canvas.width, l = canvas.clientHeight / canvas.height;
  if (!ring) {
    ring = document.createElement('div');
    // Two tones, so it shows on any artwork.
    Object.assign(ring.style, { position: 'absolute', boxSizing: 'border-box', pointerEvents: 'none', zIndex: '2', border: '2px solid #1a73e8', borderRadius: '4px', boxShadow: '0 0 0 1px #fff, inset 0 0 0 1px #fff' });
    canvas.parentElement!.append(ring);
  }
  const s = ring.style, x = (box[0] * v[0] + v[4]) * r, y = (box[1] * v[3] + v[5]) * l;
  s.left = canvas.offsetLeft + x - 4 + 'px';
  s.top = canvas.offsetTop + y - 4 + 'px';
  s.width = (box[2] - box[0]) * v[0] * r + 8 + 'px';
  s.height = (box[3] - box[1]) * v[3] * l + 8 + 'px';
}

/** Move on from the focused object. False when there is nowhere to go: the key is the page's then. */
core.tab = (back: boolean): boolean => {
  if (!stage.tabChildren) return false;
  const list = stops(), at = stage.focus ? list.indexOf(stage.focus) : -1;
  const next = list[at < 0 ? (back ? list.length - 1 : 0) : at + (back ? -1 : 1)];
  walked = next ?? null;
  stage.focus = next ?? null;
  // A text field being typed in holds the keyboard itself; anything else is reached through the canvas.
  if (!(next as { _editing?: boolean } | undefined)?._editing) stage._canvas!.focus({ preventScroll: true });
  place();
  return !!next;
};
core.hooks.settle.push((inTick) => {
  if (!inTick) place();
});
core.hooks.reset.push(() => {
  walked = null;
  ring?.remove();
  ring = undefined;
});
