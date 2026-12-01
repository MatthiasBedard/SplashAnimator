import type { Point, Vector } from '@splash/document';
import { matrix, mapPoint } from './affine';
import { boundsIndex, type Bounds } from './bounds-index';
import { splitCubic, type Cubic } from './curve-fit';
import { indexCurveSnapTargets } from './curve-snap';
import { pathCommands } from './drawing';
import { authoringCorners } from './layout';

/** Ordered by preference: exact authored points, then constructed points,
 * then the nearest place on an existing line or curve. */
export type DrawingSnapKind = 'anchor' | 'crossing' | 'tangent' | 'path';
export type DrawingSnap = { kind: DrawingSnapKind; point: Point };
/** pointsOnly limits a query to anchors and crossings (no tangents or on-path). */
export type DrawingSnapResolver = (point: Point, radius: number, anchor?: Point, pointsOnly?: boolean) =>
  DrawingSnap | undefined;
export type DrawingSnapOptions = {
  /** Also offer symbol/text registration points, box corners and centers, and
   * the centers of primitive shapes. Used when moving selections. */
  objectPoints?: boolean;
};

const finitePoint = (p: Point) => Number.isFinite(p.x) && Number.isFinite(p.y);
const boundsOf = (points: Point[]): Bounds => ({
  left: Math.min(...points.map(p => p.x)), right: Math.max(...points.map(p => p.x)),
  top: Math.min(...points.map(p => p.y)), bottom: Math.max(...points.map(p => p.y)),
});
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/** Nearest point of a finite segment. */
export function nearestOnSegment(p: Point, a: Point, b: Point): Point {
  const dx = b.x - a.x, dy = b.y - a.y, length = dx * dx + dy * dy;
  if (!(length > 0)) return { x: a.x, y: a.y };
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length));
  return { x: a.x + dx * t, y: a.y + dy * t };
}

/** Nearest point of a cubic: a coarse scan picks the basin, a bounded
 * golden-section search refines it. Endpoints are included in the scan. */
export function nearestOnCubic(p: Point, curve: Cubic): Point {
  const at = (t: number) => splitCubic(curve, t)[0][3];
  const steps = 32;
  let bestT = 0, best = Infinity;
  for (let i = 0; i <= steps; i++) {
    const d = distance(at(i / steps), p);
    if (d < best) { best = d; bestT = i / steps; }
  }
  let low = Math.max(0, bestT - 1 / steps), high = Math.min(1, bestT + 1 / steps);
  const ratio = (Math.sqrt(5) - 1) / 2;
  let c = high - (high - low) * ratio, d = low + (high - low) * ratio;
  let fc = distance(at(c), p), fd = distance(at(d), p);
  for (let i = 0; i < 48; i++) {
    if (fc < fd) { high = d; d = c; fd = fc; c = high - (high - low) * ratio; fc = distance(at(c), p); }
    else { low = c; c = d; fc = fd; d = low + (high - low) * ratio; fd = distance(at(d), p); }
  }
  const refined = at((low + high) / 2);
  return distance(refined, p) <= best ? refined : at(bestT);
}

/** Proper or touching crossing of two finite segments. */
export function segmentCrossing(a: Point, b: Point, c: Point, d: Point): Point | undefined {
  const rx = b.x - a.x, ry = b.y - a.y, sx = d.x - c.x, sy = d.y - c.y;
  const denominator = rx * sy - ry * sx;
  const scale = Math.hypot(rx, ry) * Math.hypot(sx, sy);
  if (!(scale > 0) || Math.abs(denominator) <= 1e-12 * scale) return;
  const qx = c.x - a.x, qy = c.y - a.y;
  const t = (qx * sy - qy * sx) / denominator, u = (qx * ry - qy * rx) / denominator;
  if (t < 0 || t > 1 || u < 0 || u > 1) return;
  const point = { x: a.x + rx * t, y: a.y + ry * t };
  return finitePoint(point) ? point : undefined;
}

/** Shared point snapping for Line, Pencil and Pen. The index is captured once
 * per artwork source; each query only examines geometry near the pointer.
 * Text, symbols, Brush paint and invisible shapes are not targets. */
export function indexDrawingSnapTargets(shapes: readonly Vector[], options: DrawingSnapOptions = {}): DrawingSnapResolver {
  const anchors: Point[] = [], lines: [Point, Point][] = [], curves: Cubic[] = [];
  if (options.objectPoints)
    for (const shape of shapes)
      if (['symbol', 'text', 'rectangle', 'ellipse', 'polygon'].includes(shape.kind) && shape.opacity !== 0)
        anchors.push(...objectFeaturePoints(shape));
  for (const shape of shapes) {
    const filled = shape.fillEnabled !== false &&
      (shape.closed || ['rectangle', 'ellipse', 'polygon'].includes(shape.kind));
    if (['brush', 'text', 'symbol'].includes(shape.kind) || shape.opacity === 0 ||
        (!shape.strokeWidth && !filled)) continue;
    const basis = matrix(shape);
    const world = (x: number, y: number) => mapPoint(basis, { x, y });
    let first: Point | undefined, current: Point | undefined;
    for (const command of pathCommands(shape)) {
      if (command[0] === 'M') {
        current = first = world(command[1], command[2]);
        if (finitePoint(current)) anchors.push(current);
      } else if (current) {
        if (command[0] === 'C') {
          const end = world(command[5], command[6]);
          const span: Cubic = [current, world(command[1], command[2]), world(command[3], command[4]), end];
          if (span.every(finitePoint)) {
            curves.push(span);
            anchors.push(end);
          }
          current = end;
        } else {
          const end = command[0] === 'Z' ? first! : world(command[1], command[2]);
          if (finitePoint(current) && finitePoint(end) && (current.x !== end.x || current.y !== end.y)) {
            lines.push([current, end]);
            if (command[0] !== 'Z') anchors.push(end);
          }
          current = end;
        }
      }
    }
  }
  const anchorIndex = boundsIndex(anchors.map(p => boundsOf([p])));
  const lineIndex = boundsIndex(lines.map(boundsOf)), curveIndex = boundsIndex(curves.map(boundsOf));
  const curveTargets = indexCurveSnapTargets(shapes);
  const nearest = (point: Point, radius: number, candidates: Iterable<Point>) => {
    let hit: Point | undefined, best = radius;
    for (const candidate of candidates) {
      const d = distance(candidate, point);
      if (d > best) continue;
      // Ties resolve by coordinate so the same pointer always picks the same target.
      if (!hit || d < best || candidate.x < hit.x || (candidate.x === hit.x && candidate.y < hit.y)) {
        best = d;
        hit = candidate;
      }
    }
    return hit ? { point: { x: hit.x, y: hit.y }, distance: best } : undefined;
  };
  return (point, radius, anchor, pointsOnly = false) => {
    if (!finitePoint(point) || !(radius > 0 && Number.isFinite(radius))) return;
    const query = boundsOf([point]);
    const localLines = lineIndex(query, radius);
    const authored = nearest(point, radius, anchorIndex(query, radius).map(i => anchors[i]));
    // Straight-segment crossings complement the curve index, which needs a curve.
    let straight: ReturnType<typeof nearest>;
    if (localLines.length > 1 && localLines.length * (localLines.length - 1) / 2 <= 4096) {
      const crossings: Point[] = [];
      for (let i = 0; i < localLines.length; i++) for (let j = i + 1; j < localLines.length; j++) {
        const crossing = segmentCrossing(...lines[localLines[i]], ...lines[localLines[j]]);
        if (crossing) crossings.push(crossing);
      }
      straight = nearest(point, radius, crossings);
    }
    const constructed = curveTargets(point, radius, pointsOnly ? undefined : anchor);
    const crossing = [straight, constructed?.kind === 'crossing'
      ? { point: constructed.point, distance: distance(constructed.point, point) } : undefined]
      .filter(Boolean).sort((a, b) => a!.distance - b!.distance)[0];
    if (authored && (!crossing || authored.distance <= crossing.distance))
      return { kind: 'anchor', point: authored.point };
    if (crossing) return { kind: 'crossing', point: crossing.point };
    if (pointsOnly) return;
    if (constructed?.kind === 'tangent') return { kind: 'tangent', point: { ...constructed.point } };
    const localCurves = curveIndex(query, radius);
    if (localLines.length + localCurves.length > 4096) return;
    const onPath = nearest(point, radius, [
      ...localLines.map(i => nearestOnSegment(point, ...lines[i])),
      ...localCurves.map(i => nearestOnCubic(point, curves[i])),
    ]);
    if (onPath) return { kind: 'path', point: onPath.point };
  };
}

/** Registration point (symbols), rotated authoring-box corners and center. */
export function objectFeaturePoints(shape: Vector): Point[] {
  const corners = authoringCorners(shape);
  const center = {
    x: corners.reduce((sum, p) => sum + p.x, 0) / 4,
    y: corners.reduce((sum, p) => sum + p.y, 0) / 4,
  };
  const points = shape.kind === 'symbol' || shape.kind === 'text' || shape.kind === 'brush'
    ? [...corners, center] : [center];
  if (shape.kind === 'symbol') points.push(mapPoint(matrix(shape), { x: 0, y: 0 }));
  return points.filter(finitePoint);
}

/** Authored anchors of a stroke or fill in document space. */
export function pathAnchors(shape: Vector): Point[] {
  const basis = matrix(shape), points: Point[] = [];
  for (const command of pathCommands(shape)) {
    const point = command[0] === 'M' || command[0] === 'L' ? mapPoint(basis, { x: command[1], y: command[2] })
      : command[0] === 'C' ? mapPoint(basis, { x: command[5], y: command[6] }) : undefined;
    if (point && finitePoint(point)) points.push(point);
  }
  return points;
}

/** The points of a moving selection that may snap: anchors of lines and fills,
 * plus registration points, corners and centers of symbols, text and Brush
 * paint (whose outline anchors are not meaningful targets). */
export function selectionFeaturePoints(shapes: readonly Vector[]): Point[] {
  const seen = new Set<string>(), points: Point[] = [];
  for (const shape of shapes) {
    const own = ['symbol', 'text', 'brush'].includes(shape.kind)
      ? objectFeaturePoints(shape)
      : [...pathAnchors(shape), ...(['rectangle', 'ellipse', 'polygon'].includes(shape.kind) ? objectFeaturePoints(shape) : [])];
    for (const point of own) {
      const key = `${point.x},${point.y}`;
      if (!seen.has(key)) { seen.add(key); points.push(point); }
    }
  }
  return points;
}

/** Order snap sources nearest the grab point first, keeping at most limit. */
export function planSelectionSnap(sources: readonly Point[], grab: Point, limit = 256): Point[] {
  return sources
    .map(point => ({ point, d: distance(point, grab) }))
    .sort((a, b) => a.d - b.d || a.point.x - b.point.x || a.point.y - b.point.y)
    .slice(0, limit)
    .map(entry => entry.point);
}

export type SelectionSnap = { delta: Point; source: Point; target: DrawingSnap };

/** Snap a selection move. The feature point under the pointer (within radius of
 * where the drag began) may land on any target, including a line. Otherwise
 * the planned feature point with the smallest correction lands on an anchor or
 * crossing. Returns the corrected offset, or nothing when no point is in range. */
export function snapSelectionMove(
  resolver: DrawingSnapResolver, planned: readonly Point[], grab: Point, offset: Point, radius: number,
): SelectionSnap | undefined {
  if (![offset.x, offset.y, grab.x, grab.y].every(Number.isFinite) || !(radius > 0)) return;
  const grabbed = planned[0] && distance(planned[0], grab) <= radius ? planned[0] : undefined;
  if (grabbed) {
    const target = resolver({ x: grabbed.x + offset.x, y: grabbed.y + offset.y }, radius);
    if (target)
      return { delta: { x: target.point.x - grabbed.x, y: target.point.y - grabbed.y }, source: grabbed, target };
  }
  let best: SelectionSnap | undefined, bestDistance = Infinity;
  for (const source of planned) {
    if (source === grabbed) continue;
    const moved = { x: source.x + offset.x, y: source.y + offset.y };
    const target = resolver(moved, radius, undefined, true);
    if (!target) continue;
    const d = distance(target.point, moved);
    if (d < bestDistance) {
      bestDistance = d;
      best = { delta: { x: target.point.x - source.x, y: target.point.y - source.y }, source, target };
    }
  }
  return best;
}
