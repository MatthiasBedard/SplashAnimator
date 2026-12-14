import { clone, type Point, type Vector } from '../../document/src';
import { validateLiveGraphicData } from '../../document/src/live-motion';
import { connectedPaint } from './connected';
import { contourInkPlan } from './ink-contour';
import { hasVectorFill } from './merge';

const sameStrokeColor = (a: Vector, b: Vector) =>
  a.stroke.toLowerCase() === b.stroke.toLowerCase() &&
  JSON.stringify(a.strokeGradient ?? null) === JSON.stringify(b.strokeGradient ?? null);
const distinct = (artwork: Vector[]) => {
  if (new Set(artwork.map((s) => s.id)).size !== artwork.length)
    throw Error('Stroke artwork identities must be distinct.');
};

/** Read-only network selection: the lines joined to the picked line through lines of its
 * own color. A line of another color is left out and does not join the lines beyond it.
 * Split contour ownership for traversal so a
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
  distinct(artwork);
  const picked = artwork.find((s) => s.id === seed);
  if (!picked) return [];
  const lines = symbolStrokeCandidates(artwork, seed).filter((s) => sameStrokeColor(s, picked));
  const plan = contourInkPlan(lines, seed, point, tolerance);
  if (!plan.target) return [];
  const connected = connectedPaint(plan.strokes, plan.target);
  return plan.selected(new Set(connected.map((s) => s.id)));
}

/** A fill or a brush stroke together with the lines that touch it. Other fills stay out, and
 * so does a line that only reaches the paint through another line. The caller offers only the
 * artwork that may be selected. */
export function touchingLineSelection(artwork: Vector[], seed: string): string[] {
  validateLiveGraphicData({ artwork, seed });
  if (typeof seed !== 'string' || !seed) throw Error('Invalid touching line pick.');
  distinct(artwork);
  const picked = artwork.find((s) => s.id === seed);
  if (!picked || !hasVectorFill(picked)) return [];
  const lines = artwork.filter(
    (s) =>
      s.id !== seed &&
      s.kind !== 'brush' &&
      s.kind !== 'text' &&
      s.kind !== 'symbol' &&
      s.strokeWidth > 0 &&
      !hasVectorFill(s),
  );
  const touching = new Set(connectedPaint([picked, ...lines], seed, true).map((s) => s.id));
  return artwork.filter((s) => touching.has(s.id)).map((s) => s.id);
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
