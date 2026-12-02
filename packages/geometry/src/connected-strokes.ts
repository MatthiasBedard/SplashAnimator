import { clone, type Point, type Vector } from '../../document/src';
import { validateLiveGraphicData } from '../../document/src/live-motion';
import { connectedPaint } from './connected';
import { contourInkPlan } from './ink-contour';

/** Read-only network selection. Split contour ownership for traversal so a
 * disconnected ring of one object cannot act as a bridge to another line. */
export function connectedStrokeSelection(
  artwork: Vector[],
  seed: string,
  point: Point,
  tolerance = 2,
): string[] {
  validateLiveGraphicData({ artwork, seed, point, tolerance });
  if (
    typeof seed !== 'string' ||
    !seed ||
    ![point.x, point.y, tolerance].every(Number.isFinite) ||
    tolerance < 0
  )
    throw Error('Invalid connected stroke pick.');
  const finite = (value: unknown): void => {
    if (typeof value === 'number' && !Number.isFinite(value))
      throw Error('Connected stroke selection requires finite artwork.');
    if (value && typeof value === 'object') for (const child of Object.values(value)) finite(child);
  };
  finite(artwork);
  if (new Set(artwork.map((s) => s.id)).size !== artwork.length)
    throw Error('Stroke artwork identities must be distinct.');
  const plan = contourInkPlan(symbolStrokeCandidates(artwork, seed), seed, point, tolerance);
  if (!plan.target) return [];
  const connected = connectedPaint(plan.strokes, plan.target);
  return plan.selected(new Set(connected.map((s) => s.id)));
}

/** Stroke-only connectivity cannot cross a protected stack item or use a fill as a bridge. */
export function symbolStrokeCandidates(artwork: Vector[], seed: string): Vector[] {
  const protectedItem = (s: Vector) =>
    s.kind === 'text' || s.kind === 'symbol' || !!s.groups?.length;
  const index = artwork.findIndex((s) => s.id === seed);
  if (index < 0 || protectedItem(artwork[index])) return [];
  let start = index,
    end = index + 1;
  while (start > 0 && !protectedItem(artwork[start - 1])) start--;
  while (end < artwork.length && !protectedItem(artwork[end])) end++;
  return artwork
    .slice(start, end)
    .filter((s) => s.kind !== 'brush' && s.strokeWidth > 0)
    .map((s) => ({ ...clone(s), fillEnabled: false }));
}
