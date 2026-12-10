import type { MultiPolygon } from 'polygon-clipping';
import { clone, id, type BezierNode, type Point, type Vector } from '@splash/document';
import { mapPoint, matrix } from './affine';
import { boundsIndex } from './bounds-index';
import { splitCubic, type Cubic } from './curve-fit';
import { normalizeVector, pathCommands } from './drawing';
import { regionContains } from './paint-region';

/** One piece of a path: a cubic, or a straight line kept as one. */
type Segment = { curve: Cubic; line: boolean };
type Subpath = { segments: Segment[]; closed: boolean };

function subpaths(shape: Vector): Subpath[] {
  const paths: Subpath[] = [];
  let current: Subpath | undefined, start: Point | undefined, at: Point | undefined;
  for (const command of pathCommands(shape)) {
    if (command[0] === 'M') {
      current = { segments: [], closed: false };
      paths.push(current);
      start = at = { x: command[1], y: command[2] };
    } else if (command[0] === 'L' && current && at) {
      const end = { x: command[1], y: command[2] };
      current.segments.push({ curve: line(at, end), line: true });
      at = end;
    } else if (command[0] === 'C' && current && at) {
      const end = { x: command[5], y: command[6] };
      current.segments.push({ curve: [at, { x: command[1], y: command[2] }, { x: command[3], y: command[4] }, end], line: false });
      at = end;
    } else if (command[0] === 'Z' && current && at && start) {
      if (Math.hypot(at.x - start.x, at.y - start.y) > 1e-9) current.segments.push({ curve: line(at, start), line: true });
      current.closed = true;
      at = start;
    }
  }
  return paths.filter(path => path.segments.length);
}
function line(a: Point, b: Point): Cubic {
  return [a, { x: a.x + (b.x - a.x) / 3, y: a.y + (b.y - a.y) / 3 }, { x: a.x + (b.x - a.x) * 2 / 3, y: a.y + (b.y - a.y) * 2 / 3 }, b];
}
function pointAt([a, b, c, d]: Cubic, t: number): Point {
  const u = 1 - t;
  return {
    x: u * u * u * a.x + 3 * u * u * t * b.x + 3 * u * t * t * c.x + t * t * t * d.x,
    y: u * u * u * a.y + 3 * u * u * t * b.y + 3 * u * t * t * c.y + t * t * t * d.y,
  };
}
function piece(curve: Cubic, from: number, to: number): Cubic {
  let result = to >= 1 ? curve : splitCubic(curve, to)[0];
  if (from > 0) result = splitCubic(result, from / to)[1];
  return result;
}
function pointSegment(p: Point, x: number, y: number, u: number, v: number) {
  const dx = u - x, dy = v - y, length = dx * dx + dy * dy;
  const t = length ? Math.max(0, Math.min(1, ((p.x - x) * dx + (p.y - y) * dy) / length)) : 0;
  return Math.hypot(p.x - x - t * dx, p.y - y - t * dy);
}

/**
 * Erase a shape's stroke along its path, as Flash does: the stroke stays a stroke, and only
 * the parts of its path the eraser covers are removed. What remains keeps the original curves,
 * cut where the eraser begins and ends. A cut stops half the stroke width short of the eraser,
 * so the new ends' caps do not paint back into the erased area.
 *
 * Returns undefined when the stroke is untouched.
 */
export function cutStrokePath(shape: Vector, clip: MultiPolygon): Vector[] | undefined {
  const m = matrix(shape);
  const scale = Math.sqrt(Math.max(m[0] * m[0] + m[1] * m[1], m[2] * m[2] + m[3] * m[3]));
  const clearance = (shape.strokeWidth / 2) * scale;
  const edges = clip.flatMap(polygon => polygon.flatMap(ring => ring.map(([x, y], i) => {
    const [u, v] = ring[(i + 1) % ring.length];
    return [x, y, u, v] as [number, number, number, number];
  })));
  const near = boundsIndex(edges.map(([x, y, u, v]) => ({
    left: Math.min(x, u), right: Math.max(x, u), top: Math.min(y, v), bottom: Math.max(y, v),
  })));
  const erased = (local: Point) => {
    const p = mapPoint(m, local);
    if (regionContains(clip, p)) return true;
    for (const index of near({ left: p.x, right: p.x, top: p.y, bottom: p.y }, clearance)) {
      const [x, y, u, v] = edges[index];
      if (pointSegment(p, x, y, u, v) < clearance) return true;
    }
    return false;
  };
  type Part = { segment: Segment; from: number; to: number };
  let changed = false;
  const pieces: { run: Part[]; closed: boolean }[] = [];
  for (const path of subpaths(shape)) {
    let run: Part[] = [];
    const runs: Part[][] = [];
    let cut = false;
    for (const segment of path.segments) {
      const { curve } = segment;
      let length = 0;
      for (let i = 1; i < 4; i++) length += Math.hypot(curve[i].x - curve[i - 1].x, curve[i].y - curve[i - 1].y);
      const steps = Math.max(4, Math.min(2048, Math.ceil(length * scale)));
      let previous = 0, previousErased = erased(curve[0]);
      // The start of this segment's kept part, or -1 while the eraser covers the path.
      let keptFrom = previousErased ? -1 : 0;
      if (previousErased) {
        cut = true;
        if (run.length) runs.push(run);
        run = [];
      }
      for (let step = 1; step <= steps; step++) {
        const t = step / steps, now = erased(pointAt(curve, t));
        if (now !== previousErased) {
          cut = true;
          // The eraser's edge lies between two samples; find it closely.
          let low = previous, high = t;
          for (let i = 0; i < 24; i++) {
            const middle = (low + high) / 2;
            if (erased(pointAt(curve, middle)) === previousErased) low = middle; else high = middle;
          }
          const edge = (low + high) / 2;
          if (now) {
            if (edge > keptFrom) run.push({ segment, from: keptFrom, to: edge });
            if (run.length) runs.push(run);
            run = [];
            keptFrom = -1;
          } else keptFrom = edge;
          previousErased = now;
        }
        previous = t;
      }
      if (keptFrom >= 0 && keptFrom < 1) run.push({ segment, from: keptFrom, to: 1 });
    }
    if (run.length) runs.push(run);
    if (!cut) {
      pieces.push({ run: runs.flat(), closed: path.closed });
      continue;
    }
    changed = true;
    // A closed path kept through its start continues from its end into its start.
    const first = runs[0]?.[0], last = runs.at(-1)?.at(-1);
    if (path.closed && runs.length > 1 && first?.segment === path.segments[0] && first.from === 0 &&
        last?.segment === path.segments.at(-1) && last?.to === 1)
      runs[0] = [...runs.pop()!, ...runs[0]];
    for (const kept of runs) {
      const parts = kept.filter(part => part.to - part.from > 1e-9);
      if (parts.length) pieces.push({ run: parts, closed: false });
    }
  }
  if (!changed) return undefined;
  return pieces.map(({ run, closed }, index) => {
    const nodes: BezierNode[] = [];
    for (const { segment, from, to } of run) {
      const curve = piece(segment.curve, from, to);
      if (!nodes.length) nodes.push({ x: curve[0].x, y: curve[0].y });
      if (!segment.line) nodes.at(-1)!.out = { ...curve[1] };
      nodes.push({ x: curve[3].x, y: curve[3].y, ...(segment.line ? {} : { in: { ...curve[2] } }) });
    }
    // A closed path's last node is its first again.
    if (closed && nodes.length > 1) {
      const end = nodes.pop()!;
      if (end.in) nodes[0].in = end.in;
    }
    const stroke: Vector = {
      ...clone(shape),
      id: index ? id() : shape.id,
      kind: 'bezier',
      nodes,
      closed,
      points: [],
      contours: undefined,
      cornerRadius: undefined,
      fillEnabled: false,
      gradient: undefined,
      bitmap: undefined,
    };
    normalizeVector(stroke);
    return stroke;
  });
}
