import { MOTION_CURVE_MAX_Y, MOTION_CURVE_MIN_Y, type MotionCurvePoint } from '../../../packages/document/src/motion-ease';

/** Pure edits for the timeline easing lane. Every result keeps the saved curve
 * rules: fixed ends, forward time, handles inside their neighbors' interval. */
const GAP = 0.005;
const clampY = (y: number) => Math.max(MOTION_CURVE_MIN_Y, Math.min(MOTION_CURVE_MAX_Y, y));

/** Scale a handle down (keeping its direction) so its time stays in [min,max]
 * and its progress stays editable. */
function fitHandle(dx: number, dy: number, minDx: number, maxDx: number, y: number) {
  let scale = 1;
  if (dx > maxDx && dx > 0) scale = Math.min(scale, maxDx / dx);
  if (dx < minDx && dx < 0) scale = Math.min(scale, minDx / dx);
  if (y + dy > MOTION_CURVE_MAX_Y && dy > 0) scale = Math.min(scale, (MOTION_CURVE_MAX_Y - y) / dy);
  if (y + dy < MOTION_CURVE_MIN_Y && dy < 0) scale = Math.min(scale, (MOTION_CURVE_MIN_Y - y) / dy);
  scale = Math.max(0, scale);
  return [dx * scale, dy * scale] as const;
}

function fitNeighbors(points: MotionCurvePoint[], index: number) {
  for (const at of [index - 1, index, index + 1]) {
    const p = points[at];
    if (!p) continue;
    const prev = points[at - 1], next = points[at + 1];
    if (prev) [p.ix, p.iy] = fitHandle(p.ix, p.iy, prev.x - p.x, 0, p.y);
    if (next) [p.ox, p.oy] = fitHandle(p.ox, p.oy, 0, next.x - p.x, p.y);
  }
}

export function moveCurvePoint(source: readonly MotionCurvePoint[], index: number, x: number, y: number) {
  const points = source.map(p => ({ ...p }));
  const p = points[index];
  if (!p) return points;
  const last = index === points.length - 1;
  if (index === 0 || last) return points; // ends are fixed at 0% and 100%
  p.x = Math.max(points[index - 1].x + GAP, Math.min(points[index + 1].x - GAP, x));
  p.y = clampY(y);
  fitNeighbors(points, index);
  return points;
}

/** Drag one handle. Unless `broken`, the opposite handle stays in line with it
 * (keeping its own length) so the curve stays smooth through the point. */
export function moveCurveHandle(source: readonly MotionCurvePoint[], index: number, side: 'in' | 'out', dx: number, dy: number, broken = false) {
  const points = source.map(p => ({ ...p }));
  const p = points[index], prev = points[index - 1], next = points[index + 1];
  if (!p || (side === 'in' && !prev) || (side === 'out' && !next)) return points;
  if (side === 'out') [p.ox, p.oy] = fitHandle(Math.max(0, dx), dy, 0, next!.x - p.x, p.y);
  else [p.ix, p.iy] = fitHandle(Math.min(0, dx), dy, prev!.x - p.x, 0, p.y);
  const otherExists = side === 'out' ? !!prev : !!next;
  if (!broken && otherExists) {
    const [ax, ay] = side === 'out' ? [p.ox, p.oy] : [p.ix, p.iy];
    const length = Math.hypot(ax, ay);
    const otherLength = side === 'out' ? Math.hypot(p.ix, p.iy) : Math.hypot(p.ox, p.oy);
    if (length > 1e-9 && otherLength > 1e-9) {
      const k = -otherLength / length;
      if (side === 'out') [p.ix, p.iy] = fitHandle(ax * k, ay * k, prev!.x - p.x, 0, p.y);
      else [p.ox, p.oy] = fitHandle(ax * k, ay * k, 0, next!.x - p.x, p.y);
    }
  }
  return points;
}

export function removeCurvePoint(source: readonly MotionCurvePoint[], index: number) {
  if (index <= 0 || index >= source.length - 1) return source.map(p => ({ ...p }));
  const points = source.filter((_, at) => at !== index).map(p => ({ ...p }));
  fitNeighbors(points, index - 1);
  fitNeighbors(points, index);
  return points;
}

/** One tween's curve placed in a lane, in lane pixels. */
export type CurveSegment = { id: string; left: number; right: number; points: MotionCurvePoint[]; label: string };
