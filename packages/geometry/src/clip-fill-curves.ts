import type { MultiPolygon } from 'polygon-clipping';
import type { Vector } from '@splash/document';
import { boundsIndex } from './bounds-index';
import type { Cubic } from './curve-fit';
import { restorePaintCurves } from './paint-curves';
import { regionContains } from './paint-region';

export function hasRestorableFillCurves(shape: Vector) {
  return shape.kind === 'ellipse' || (shape.kind === 'rectangle' && !!shape.cornerRadius) ||
    shape.contours?.some(ring => ring.some(node => node.in || node.out)) ||
    (shape.kind === 'bezier' && shape.closed && shape.nodes?.some(node => node.in || node.out));
}

export const OVERLAY_CURVE_TOLERANCE = 1 / 64;

type Point = { x: number; y: number };
function pointAt([a, b, c, d]: Cubic, t: number): Point {
  const u = 1 - t;
  return {
    x: u * u * u * a.x + 3 * u * u * t * b.x + 3 * u * t * t * c.x + t * t * t * d.x,
    y: u * u * u * a.y + 3 * u * u * t * b.y + 3 * u * t * t * c.y + t * t * t * d.y,
  };
}
/** The curve as a polyline within about 1/16 px: chords no longer than 1 px. */
function flatten(curve: Cubic): Point[] {
  let length = 0;
  for (let i = 1; i < 4; i++) length += Math.hypot(curve[i].x - curve[i - 1].x, curve[i].y - curve[i - 1].y);
  const steps = Math.max(8, Math.min(512, Math.ceil(length)));
  return Array.from({ length: steps + 1 }, (_, i) => pointAt(curve, i / steps));
}
function pointSegment(p: Point, a: Point, b: Point) {
  const dx = b.x - a.x, dy = b.y - a.y, length = dx * dx + dy * dy;
  const t = length ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / length)) : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}
function segmentDistance(a: Point, b: Point, c: Point, d: Point) {
  const cross = (p: Point, q: Point, r: Point) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const d1 = cross(a, b, c), d2 = cross(a, b, d), d3 = cross(c, d, a), d4 = cross(c, d, b);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return 0;
  return Math.min(pointSegment(a, c, d), pointSegment(b, c, d), pointSegment(c, a, b), pointSegment(d, a, b));
}

/** Restore only the original intervals that still clear the cutter. */
export function restoreClippedFillCurves(artwork: Vector[], owners: ReadonlyMap<Vector, Vector>, clip: MultiPolygon,
  curvedCutters: ReadonlySet<Vector> = new Set(), fineSources?: ReadonlySet<Vector>) {
  if (!owners.size) return artwork;
  const cutterBounds = boundsIndex(clip.map(polygon => {
    const box = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
    for (const [x, y] of polygon[0]) {
      box.left = Math.min(box.left, x);
      box.top = Math.min(box.top, y);
      box.right = Math.max(box.right, x);
      box.bottom = Math.max(box.bottom, y);
    }
    return box;
  }));
  const sizes = clip.map(polygon=>polygon.reduce((count,ring)=>count+ring.length,0));
  const maxWork = 200000;
  let work = sizes.reduce((sum,size)=>sum+size,0);
  let boundaries: ReturnType<typeof boundsIndex> | undefined, edges: [number, number, number, number][] = [];
  function clearsCutter(curve: Cubic) {
    const box = {
      left: Math.min(...curve.map(p => p.x)), top: Math.min(...curve.map(p => p.y)),
      right: Math.max(...curve.map(p => p.x)), bottom: Math.max(...curve.map(p => p.y)),
    };
    const cutters = cutterBounds(box,0.25);
    if (!cutters.length) return true;
    if (work >= maxWork) return false;
    if (!boundaries) {
      edges = clip.flatMap(polygon=>polygon.flatMap(ring=>ring.map(([x,y],i)=>{
        const [u,v] = ring[(i+1)%ring.length];
        return [x,y,u,v] as [number, number, number, number];
      })));
      boundaries = boundsIndex(edges.map(([x,y,u,v])=>({left:Math.min(x,u),right:Math.max(x,u),top:Math.min(y,v),bottom:Math.max(y,v)})));
    }
    const near = boundaries(box,0.25);
    work += 1+near.length;
    if (near.length) {
      // A cutter edge inside the curve's box need not come near the curve itself: an Eraser
      // hole inside a large fill sits within the box of every outline curve around it. Only a
      // cut edge within the clearance of the curve keeps that interval as polygon edges.
      const line = flatten(curve);
      work += line.length * near.length;
      if (work >= maxWork) return false;
      for (const index of near) {
        const [x,y,u,v] = edges[index];
        for (let i = 1; i < line.length; i++)
          if (segmentDistance(line[i-1], line[i], {x,y}, {x:u,y:v}) < 0.25) return false;
      }
    }
    // A curve that meets no cutter boundary is entirely inside or outside each cutter.
    // This admits clear spans inside a concavity or hole while keeping the original
    // clearance at actual cut edges.
    const probe = pointAt(curve, 0.5);
    return cutters.every(i=>(work+=sizes[i])<=maxWork && !regionContains([clip[i]],probe));
  }
  // Only the cut fills are restored; other artwork (such as cut strokes) is left as it is.
  const owned = artwork.filter(shape => owners.has(shape));
  const restored = restorePaintCurves(owned, [...new Set([...curvedCutters, ...owners.values()])], (piece, source, curve) =>
    (curvedCutters.has(source) && owners.has(piece)) || (owners.get(piece) === source && clearsCutter(curve)),
    source => curvedCutters.has(source) || fineSources?.has(source) ? OVERLAY_CURVE_TOLERANCE : 0.25,
  );
  const replaced = new Map(owned.map((shape, index) => [shape, restored[index]]));
  return artwork.map(shape => replaced.get(shape) ?? shape);
}
