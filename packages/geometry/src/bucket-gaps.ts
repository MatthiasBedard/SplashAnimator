import type { Point } from '@splash/document';

/** One traced outline or stroke path: segments[from..to) in drawing order. */
export type GapContour = { from: number; to: number };
type Edge = { a: Point; b: Point };

const TOUCH = 1e-6;

function closest(p: Point, e: Edge) {
  const dx = e.b.x - e.a.x, dy = e.b.y - e.a.y, length = dx * dx + dy * dy;
  const t = length ? Math.max(0, Math.min(1, ((p.x - e.a.x) * dx + (p.y - e.a.y) * dy) / length)) : 0;
  const q = { x: e.a.x + dx * t, y: e.a.y + dy * t };
  return { q, t, distance: Math.hypot(q.x - p.x, q.y - p.y) };
}

function crosses(p: Point, q: Point, e: Edge) {
  const d = (a: Point, b: Point, c: Point) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const d1 = d(p, q, e.a), d2 = d(p, q, e.b), d3 = d(e.a, e.b, p), d4 = d(e.a, e.b, q);
  return (d1 > 0) !== (d2 > 0) && (d3 > 0) !== (d4 > 0) && d1 && d2 && d3 && d4;
}

/**
 * Bridges for the Paint bucket's "Close gaps up to" that endpoint pairing misses:
 * an open path that stops short of another line (or of itself further along), and
 * the rounded end of a filled Brush outline that stops short of another line.
 * Each bridge runs from such an end to the nearest point of other artwork within
 * `gap`, never across a corner the end is already joined to, and reaches just past
 * the far line so the arrangement sees the two meet.
 */
export function gapBridges(segments: readonly Edge[], contours: readonly GapContour[], gap: number,
  paired: ReadonlySet<string>): Point[][] {
  if (!(gap > 0) || !segments.length) return [];
  const key = (p: Point) => `${Math.round(p.x * 1e6)},${Math.round(p.y * 1e6)}`;
  const contourOf = new Int32Array(segments.length).fill(-1);
  const arcOf = new Float64Array(segments.length);
  const lengths: number[] = [], closed: boolean[] = [];
  contours.forEach((c, index) => {
    let arc = 0;
    for (let i = c.from; i < c.to; i++) {
      contourOf[i] = index;
      arcOf[i] = arc;
      arc += Math.hypot(segments[i].b.x - segments[i].a.x, segments[i].b.y - segments[i].a.y);
    }
    lengths.push(arc);
    closed.push(c.to > c.from && key(segments[c.from].a) === key(segments[c.to - 1].b));
  });
  // Ends: free ends of open paths, and tips of thin filled outlines.
  const ends = new Map<string, number>();
  for (const s of segments) for (const p of [s.a, s.b]) ends.set(key(p), (ends.get(key(p)) ?? 0) + 1);
  const starts: { point: Point; contour: number; arc: number }[] = [];
  contours.forEach((c, index) => {
    if (c.to <= c.from) return;
    if (!closed[index]) {
      for (const [point, arc] of [[segments[c.from].a, 0], [segments[c.to - 1].b, lengths[index]]] as const)
        if (ends.get(key(point)) === 1 && !paired.has(key(point))) starts.push({ point, contour: index, arc });
      return;
    }
    // A tip: the outline a little way along on both sides comes back within `gap`
    // of itself, as at the end of a Brush stroke narrower than the gap.
    const length = lengths[index], window = Math.min(gap * 1.5, length / 3);
    if (!(window > 0)) return;
    const at = (arc: number) => {
      arc = ((arc % length) + length) % length;
      let lo = c.from, hi = c.to - 1;
      while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (arcOf[mid] <= arc) lo = mid; else hi = mid - 1; }
      const s = segments[lo], span = Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y) || 1, t = Math.min(1, (arc - arcOf[lo]) / span);
      return { x: s.a.x + (s.b.x - s.a.x) * t, y: s.a.y + (s.b.y - s.a.y) * t };
    };
    let run: { point: Point; arc: number; depth: number } | null = null;
    const flush = () => { if (run) starts.push({ point: run.point, contour: index, arc: run.arc }); run = null; };
    for (let i = c.from; i < c.to; i++) {
      const point = segments[i].a, arc = arcOf[i];
      const before = at(arc - window), after = at(arc + window);
      const width = Math.hypot(after.x - before.x, after.y - before.y);
      if (width >= gap) { flush(); continue; }
      const depth = Math.hypot(point.x - (before.x + after.x) / 2, point.y - (before.y + after.y) / 2);
      if (depth < window / 2) { flush(); continue; }
      if (!run || depth > run.depth) run = { point, arc, depth };
    }
    flush();
  });
  if (!starts.length) return [];
  // Spatial grid of segments so each end only looks at artwork near it.
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const s of segments) {
    minX = Math.min(minX, s.a.x, s.b.x); maxX = Math.max(maxX, s.a.x, s.b.x);
    minY = Math.min(minY, s.a.y, s.b.y); maxY = Math.max(maxY, s.a.y, s.b.y);
  }
  const cell = Math.max(gap, Math.hypot(maxX - minX, maxY - minY) / 1024);
  const grid = new Map<string, number[]>();
  segments.forEach((s, i) => {
    for (let x = Math.floor(Math.min(s.a.x, s.b.x) / cell); x <= Math.floor(Math.max(s.a.x, s.b.x) / cell); x++)
      for (let y = Math.floor(Math.min(s.a.y, s.b.y) / cell); y <= Math.floor(Math.max(s.a.y, s.b.y) / cell); y++) {
        const k = `${x},${y}`, list = grid.get(k);
        if (list) list.push(i); else grid.set(k, [i]);
      }
  });
  const reach = Math.ceil(gap / cell);
  const along = (contour: number, a: number, b: number) => {
    const d = Math.abs(a - b);
    return closed[contour] ? Math.min(d, lengths[contour] - d) : d;
  };
  const bridges: Point[][] = [];
  for (const start of starts) {
    const { point, contour } = start;
    const near = new Set<number>();
    const cx = Math.floor(point.x / cell), cy = Math.floor(point.y / cell);
    for (let x = cx - reach; x <= cx + reach; x++)
      for (let y = cy - reach; y <= cy + reach; y++) for (const i of grid.get(`${x},${y}`) ?? []) near.add(i);
    // Artwork of its own path close to this end along the path is where it came from.
    const own = [...near].filter(i => contourOf[i] === contour && along(contour, arcOf[i], start.arc) <= gap * 3);
    let best: { q: Point; distance: number } | null = null, touching = false;
    for (const i of near) {
      if (own.includes(i)) continue;
      const hit = closest(point, segments[i]);
      if (hit.distance > gap) continue;
      if (contourOf[i] === contour) {
        const arc = arcOf[i] + hit.t * Math.hypot(segments[i].b.x - segments[i].a.x, segments[i].b.y - segments[i].a.y);
        if (along(contour, arc, start.arc) <= gap * 3) continue;
      }
      if (hit.distance <= TOUCH) { touching = true; break; }
      // A path that already crosses this line just behind its end is joined to it.
      if (own.some(j => crosses(point, hit.q, segments[j]) || closest(segments[j].a, segments[i]).distance <= TOUCH
        || closest(segments[j].b, segments[i]).distance <= TOUCH)) continue;
      if (!best || hit.distance < best.distance) best = hit;
    }
    if (touching || !best) continue;
    const dx = (best.q.x - point.x) / best.distance, dy = (best.q.y - point.y) / best.distance;
    const past = Math.min(gap * 0.05, 0.05);
    bridges.push([point, { x: best.q.x + dx * past, y: best.q.y + dy * past }]);
  }
  return bridges;
}
