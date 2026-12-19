import clipping, { UnresolvedPaintContour, withSelectionClipping } from './paint-clipping';
import { id, clone, type BezierNode, type Point, type Vector } from '@splash/document';
import { paintRegionBounds } from './paint-region-transform';
import { mayIntersectPaint, vectorPolygons, contains } from './merge';
import { worldStrokePolygons, polygonVectors } from './strokes';
import { hasRestorableFillCurves, OVERLAY_CURVE_TOLERANCE, restoreClippedFillCurves } from './clip-fill-curves';
import { brushNib, smoothBrushSamples } from './pressure';
import { curveFitWork, fitPolyline, splitCubic, type Cubic } from './curve-fit';
import { expandStrokeMask, isEditableInk, prepareStrokeCut } from './stroke-cut';
import { mergeEditedPieces } from './merge-selection';
import { planarMergeable, planarMergeLayer } from './planar-merge';
import { validateLiveGraphicData } from '../../document/src/live-motion';
import { cutStrokePath } from './stroke-path-cut';
import type { PaintRegion } from './paint-region';

/** A stroke eraser removes editable runs at full width. Expand the eraser in
 * the ink's local basis so even an edge hit can cut a run and the new caps
 * don't paint back over the erased center. */
function eraseInk(shape: Vector, region: PaintRegion): Vector[] {
  if (!clipping.intersection(worldStrokePolygons(shape), region).length) return [shape];
  return prepareStrokeCut(expandStrokeMask(shape, region))(shape, 'outside');
}
/** Fit each ring of the eraser's outline on its own, keeping the sharp inner corners of tight
 * turns as corners. The shared paint fitter proves whole outlines simple and otherwise keeps
 * almost every point, which the inside of a tight turn often caused. The outline only cuts,
 * so a ring that cannot be fitted keeps its points without costing the others their curves.
 * Where a scribble runs back along its own edge, fitting can make the outline touch or cross
 * itself. Merge Drawing could not cut with such an outline and rebuilt every shape it touched
 * as points, so the crossings are resolved the way overlapping paint is: the planar map splits
 * the outline there, keeping its curves, and everything inside either side stays erased. */
function fitEraserOutline(pieces: Vector[]): Vector[] {
  return pieces.flatMap(piece => {
    const fitted = fitEraserPiece(piece, ERASER_FIT_TOLERANCE);
    if (fitted === piece || !crossesItself(fitted)) return [fitted];
    try {
      const resolved = planarMergeLayer([fitted], new Set([0]), {})?.shapes;
      if (resolved?.length && !resolved.some(crossesItself)) return resolved;
    } catch { /* keep the outline's points */ }
    return [piece];
  });
}
function fitEraserPiece(piece: Vector, tolerance: number): Vector {
  let changed = false;
  const contours = piece.contours!.map(ring => {
    if (ring.length < 8) return ring;
    try {
      // A long drag's outline is fitted in windows, within a work budget that grows with it.
      const fit = ring.length <= 1024
        ? fitPolyline(ring, tolerance, true, tolerance)
        : fitPolyline(ring, tolerance, true, tolerance, { workLimit: curveFitWork(ring.length), windowSamples: 256 });
      const nodes = monotoneNodes(fit.curves);
      if (nodes.length >= ring.length) return ring;
      changed = true;
      return nodes;
    } catch {
      return ring;
    }
  });
  return changed ? { ...piece, fillRule: 'nonzero', contours } : piece;
}
/** Whether the outline touches or crosses itself, the way Merge Drawing's planar map sees it. */
function crossesItself(piece: Vector) {
  try {
    return !planarMergeLayer([piece], new Set([0]), { simpleSeeds: true });
  } catch {
    return true;
  }
}
const ERASER_FIT_TOLERANCE = 0.725;
/** Closed-ring nodes for the curves, splitting any curve that turns back along its own chord,
 * such as one going round the eraser's end cap. Restoring curves onto the cut edges only
 * accepts curves that keep moving the same way. */
function monotoneNodes(curves: Cubic[]): BezierNode[] {
  const monotone = (c: Cubic) => {
    const chord = { x: c[3].x - c[0].x, y: c[3].y - c[0].y };
    return c.slice(1).every((p, i) => (p.x - c[i].x) * chord.x + (p.y - c[i].y) * chord.y >= 0);
  };
  const pieces: Cubic[] = [];
  const add = (c: Cubic, depth: number) => {
    if (depth >= 4 || monotone(c)) pieces.push(c);
    else for (const half of splitCubic(c, 0.5)) add(half, depth + 1);
  };
  for (const c of curves) add(c, 0);
  return pieces.map((c, i) => ({ x: c[0].x, y: c[0].y, in: { ...pieces[(i + pieces.length - 1) % pieces.length][2] }, out: { ...c[1] } }));
}
function ringArea(ring: [number, number][]) {
  let area = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) area += (ring[j][0] - ring[i][0]) * (ring[j][1] + ring[i][1]);
  return area / 2;
}
export type VectorEraseRequest = {
  trail: Point[];
  radius: number;
  mode: 'all' | 'fills' | 'strokes' | 'inside';
  merge: boolean;
  eligible?: string[];
  /** Brush-style Simplify for the eraser path, 0 to 2 (0 to 200%). */
  smoothing?: number;
  /** Fit the eraser's outline with curves, so cut edges are smooth curves instead of many points. */
  optimize?: boolean;
  /** Pen pressure sets the eraser's size as it sets the Brush's. Absent: the eraser keeps its size. */
  pressure?: ErasePressure;
};
/** The lightest touch erases at `minimum` of the size (0 to 1); `response` bends the curve between, 1 being linear. */
export type ErasePressure = { minimum: number; response: number };
type EraseFinish = Pick<VectorEraseRequest, 'smoothing' | 'optimize' | 'pressure'>;

function eraserNib(radius: number, pressure: ErasePressure | undefined): Pick<Vector, 'strokeWidth' | 'brush'> {
  if (pressure && !(pressure.minimum > 0 && pressure.minimum <= 1 && pressure.response >= 0.25 && pressure.response <= 4))
    throw new Error('Invalid eraser pressure');
  return { strokeWidth: radius * 2, brush: pressure
    ? { pressure: true, minimum: pressure.minimum, response: pressure.response, aspect: 1, tilt: false, angle: 0 }
    : { pressure: false, minimum: 1, aspect: 1, tilt: false, angle: 0 } };
}
/** How far the eraser reaches around one point of its trail. */
export function eraserRadiusAt(point: Point, radius: number, pressure?: ErasePressure): number {
  return pressure ? brushNib(eraserNib(radius, pressure), point).rx : radius;
}

export type VectorEraseResult = { artwork: Vector[]; preserved: number; retainedBoundaries?: true };

export function eraseVectors(
  shapes: Vector[], trail: Point[], radius: number, mode: VectorEraseRequest['mode'], eligible?: string[],
): Vector[] {
  return prepareVectorErase(shapes, trail, radius, mode, eligible).artwork;
}

export function prepareVectorErase(
  shapes: Vector[], trail: Point[], radius: number, mode: VectorEraseRequest['mode'], eligible?: string[],
  finish: EraseFinish = {},
): VectorEraseResult {
  return withSelectionClipping(() => eraseArtwork(shapes, trail, radius, mode, eligible, finish));
}

export function prepareEraseDrawing(shapes: Vector[], request: VectorEraseRequest): VectorEraseResult {
  const { trail, radius, mode, eligible, merge, smoothing, optimize, pressure } = request;
  if (merge && !eligible && (mode === 'all' || mode === 'fills')) {
    const painted = eraseLikeBrush(shapes, request);
    if (painted) return painted;
  }
  const result = prepareVectorErase(shapes, trail, radius, mode, eligible, { smoothing, optimize, pressure });
  // A partial erase already has complete replacement pieces in source order.
  // Rebuilding a connected face could reach a protected original outside the cut.
  if (!merge || result.preserved) return result;
  const originals = new Set(shapes);
  const edited = new Set(result.artwork.filter(piece => !originals.has(piece)));
  try {
    return { ...result, artwork: mergeEditedPieces(result.artwork, edited) };
  } catch (cause) {
    if (!(cause instanceof UnresolvedPaintContour)) throw cause;
    return { ...result, retainedBoundaries: true };
  }
}
/** A color no artwork on the layer uses, so the eraser's paint never joins other paint. */
function unusedColor(shapes: Vector[]) {
  const used = new Set(shapes.flatMap(shape => [shape.fill, shape.stroke].map(color => color?.toLowerCase())));
  for (let value = 0x10fe01; ; value = (value * 7919 + 104729) % 0xffffff) {
    const color = '#' + value.toString(16).padStart(6, '0');
    if (!used.has(color)) return color;
  }
}

/**
 * Merge Drawing erases the way a Brush stroke paints: the eraser's outline (with its Simplify
 * and Optimize) is painted in a color nobody uses and merged into the layer's planar map of
 * exact curves, like Brush paint. It cuts every fill it covers there; touching colors keep their
 * shared curves, and edges away from the cut are not rebuilt. Then that paint is removed, leaving
 * the hole. Lines stay over the paint and are cut along their paths afterwards. Undefined when the
 * planar merge declines; the caller then cuts each shape on its own.
 */
/** The eraser's outline as paint in a color no artwork uses, so it never joins other paint. */
function footprintPaint(pieces: Vector[], shapes: Vector[]) {
  if (!pieces.length) return undefined;
  const color = unusedColor(shapes);
  return {
    color,
    paint: pieces.map(piece => ({
      ...piece, id: id(), fill: color, stroke: color, gradient: undefined, bitmap: undefined, strokeWidth: 0,
      fillEnabled: true, fillRule: 'evenodd' as const, drawingMode: 'merge' as const,
    })),
  };
}
type EraserPaint = NonNullable<ReturnType<typeof footprintPaint>>;
const objectFields = ['drawingMode', 'groups', 'blendMode', 'tint', 'blurRadius', 'groupBlur', 'bone', 'boneAttachment'] as const;
/**
 * Cut one shape's fill as Brush paint cuts it: the shape and the eraser's paint go through the
 * planar map of exact curves on their own, and the shape's pieces come back. The outline away
 * from the cut keeps its curves as they were, and the cut edges follow the eraser's outline
 * (curves with Optimize). Object settings (Object Drawing, groups, effects) carry over to every
 * piece. Undefined when the planar map declines; the caller then clips polygons.
 */
function planarFillCut(s: Vector, { color, paint }: EraserPaint): Vector[] | undefined {
  if (s.brush?.opacityProfile || s.kind === 'text' || s.kind === 'symbol') return undefined;
  const fill: Vector = { ...clone(s), strokeWidth: s.kind === 'brush' ? s.strokeWidth : 0 };
  for (const field of objectFields) delete fill[field];
  if (!planarMergeable(fill)) return undefined;
  const seeds = new Set(paint.map((_, i) => 1 + i));
  let settled;
  try {
    settled = planarMergeLayer([fill, ...paint], seeds, { simpleSeeds: true });
  } catch (cause) {
    if (cause instanceof UnresolvedPaintContour) return undefined;
    throw cause;
  }
  if (!settled) return undefined;
  const pieces = settled.shapes.filter(shape => shape.fill !== color || shape.fillEnabled === false);
  if (pieces.some(piece => piece.fill === color || piece.stroke === color || piece.strokeWidth)) return undefined;
  const kept = pieces.map((piece, index) => {
    const result: Vector = { ...piece, id: index ? id() : s.id };
    for (const field of objectFields) {
      if (s[field] === undefined) delete result[field];
      else (result as Record<string, unknown>)[field] = clone(s[field]);
    }
    return result;
  });
  try {
    validateLiveGraphicData(kept);
  } catch {
    return undefined;
  }
  return kept;
}
function eraseLikeBrush(shapes: Vector[], request: VectorEraseRequest): VectorEraseResult | undefined {
  const { trail, radius, mode, smoothing, optimize, pressure } = request;
  const footprint = eraserFootprint(trail, radius, { smoothing, optimize, pressure });
  const eraser = footprintPaint(footprint.pieces, shapes);
  if (!eraser) return { artwork: shapes, preserved: 0 };
  const { color, paint } = eraser;
  const seeds = new Set(paint.map((_, i) => shapes.length + i));
  const settled = planarMergeLayer([...shapes, ...paint], seeds, { keepCoveredLines: true, simpleSeeds: true });
  if (!settled) return undefined;
  let artwork = settled.shapes.filter(shape => !(shape.fill === color && shape.fillEnabled !== false && !shape.strokeWidth));
  if (artwork.some(shape => shape.fill === color || shape.stroke === color)) return undefined;
  try {
    validateLiveGraphicData(artwork);
  } catch {
    return undefined;
  }
  // Objects (Object Drawing shapes, groups, effects) stay out of the merge; they are cut on
  // their own. Lines stay over the eraser's paint and are cut along their paths.
  const objects = shapes.filter(shape => !planarMergeable(shape) && artwork.includes(shape)).map(shape => shape.id);
  const objectIds = new Set(objects);
  let preserved = 0;
  if (objects.length) {
    const cut = prepareVectorErase(artwork, trail, radius, mode, objects, { smoothing, optimize, pressure });
    preserved += cut.preserved;
    artwork = cut.artwork;
  }
  if (mode === 'all') {
    const lines = artwork.filter(shape => shape.strokeWidth > 0 && !objectIds.has(shape.id)).map(shape => shape.id);
    if (lines.length) {
      const cut = prepareVectorErase(artwork, trail, radius, 'strokes', lines, { smoothing, optimize, pressure });
      preserved += cut.preserved;
      artwork = cut.artwork;
    }
  }
  return { artwork, preserved };
}
function eraserFootprint(trail: Point[], radius: number, finish: EraseFinish) {
  if (!trail.length || !Number.isFinite(radius) || radius <= 0 || radius > 100)
    throw new Error('Invalid eraser geometry');
  const smoothing = finish.smoothing ?? 0;
  if (!Number.isFinite(smoothing) || smoothing < 0 || smoothing > 2) throw new Error('Invalid eraser smoothing');
  // Simplify steadies the path the eraser followed, like the Brush's Simplify.
  if (smoothing > 0 && trail.length > 2) trail = smoothBrushSamples(trail, smoothing);
  const cutter: Vector = {
    id: id(), kind: 'brush', x: 0, y: 0, width: 0, height: 0, rotation: 0,
    fill: '#000000', stroke: '#000000', points: trail, ...eraserNib(radius, finish.pressure),
  };
  // A drag that wobbles back over itself leaves specks inside its outline, smaller than the
  // eraser. They are not islands anyone meant to keep, and fitting curves around them fails,
  // which left the outline as hundreds of points, so the eraser removes them too.
  // With pen pressure the eraser is as small as its lightest touch.
  let narrowest = radius;
  if (finish.pressure) for (const point of trail) narrowest = Math.min(narrowest, eraserRadiusAt(point, radius, finish.pressure));
  const speck = narrowest * narrowest;
  let clip = vectorPolygons(cutter).map(([outer, ...holes]) => [outer, ...holes.filter(hole => Math.abs(ringArea(hole)) >= speck)]);
  const paint: Vector = { ...cutter, id: id(), kind: 'polygon', strokeWidth: 0, points: [], brush: undefined };
  let pieces = clip.length ? polygonVectors(paint, clip, true) : [];
  let curved = false;
  if (finish.optimize && pieces.length) {
    const fitted = fitEraserOutline(pieces);
    if (fitted.some(piece => piece.contours?.some(ring => ring.some(node => node.in || node.out)))) {
      const [first, ...rest] = fitted.map(piece => vectorPolygons(piece, OVERLAY_CURVE_TOLERANCE));
      clip = rest.length ? clipping.union(first, ...rest) : first;
      pieces = fitted;
      curved = true;
    }
  }
  return { trail, clip, pieces, curved };
}
function eraseArtwork(
  shapes: Vector[], trail: Point[], radius: number, mode: VectorEraseRequest['mode'], eligible?: string[],
  finish: EraseFinish = {},
): VectorEraseResult {
  const footprint = eraserFootprint(trail, radius, finish);
  trail = footprint.trail;
  let clip = footprint.clip;
  const curvedCutters = new Set<Vector>(footprint.curved ? footprint.pieces : []);
  const bounds=paintRegionBounds(clip);
  if (!bounds) return { artwork: shapes, preserved: 0 };
  let target: Vector | undefined;
  const allowed = eligible ? new Set(eligible) : undefined;
  const reached = (s: Vector) => (!allowed || allowed.has(s.id)) && s.kind !== 'text' &&
    mayIntersectPaint(s,bounds);
  if (mode === 'inside') {
    // A finer upper contour can own the starting point. When its owner is
    // uncertain, keep the layer intact instead of erasing through it.
    try {
      for (let i = shapes.length - 1; i >= 0; i--) {
        const shape = shapes[i];
        if (!reached(shape)) continue;
        const region = vectorPolygons(shape).find(poly => contains([poly], trail[0]));
        if (!region) continue;
        target = shape;
        clip = clipping.intersection(clip, [region]);
        break;
      }
    } catch (cause) {
      if (!(cause instanceof UnresolvedPaintContour)) throw cause;
      return { artwork: shapes, preserved: 1 };
    }
    if (!target) return { artwork: shapes, preserved: 0 };
  }
  const cutFillOwners = new Map<Vector, Vector>();
  // Outside Inside mode, fills are cut the way Brush paint cuts them (see planarFillCut).
  const eraserPaint = mode === 'inside' ? undefined : footprintPaint(footprint.pieces, shapes);
  const erase = (s: Vector): Vector[] => {
    if ((target && s !== target) || !reached(s) || (mode === 'strokes' && !s.strokeWidth)) return [s];
    if (isEditableInk(s)) {
      if (mode === 'fills' || mode === 'inside') return [s];
      return eraseInk(s, clip);
    }
    const fills = vectorPolygons(s);
    const stroke = mode === 'fills' || mode === 'inside' ? [] : worldStrokePolygons(s);
    const fillChanged =
      mode !== 'strokes' && fills.length > 0 && clipping.intersection(fills, clip).length > 0;
    const strokeChanged = stroke.length > 0 && clipping.intersection(stroke, clip).length > 0;
    if (!fillChanged && !strokeChanged) return [s];
    const result: Vector[] = [];
    const exactFills = fillChanged && eraserPaint ? planarFillCut(s, eraserPaint) : undefined;
    // A Brush stroke is all paint: its exact cut is complete.
    if (exactFills && s.kind === 'brush') return exactFills;
    const cutFills = exactFills ?? (fillChanged ? polygonVectors(s, clipping.difference(fills, clip), true) : []);
    if (fillChanged) result.push(...cutFills);
    else if (fills.length)
      result.push({ ...clone(s), strokeWidth: s.kind === 'brush' ? s.strokeWidth : 0 });
    // A shape's stroke stays a stroke: its path is cut where the eraser covers it, and the
    // rest keeps its curves. A Brush stroke is paint, so it is cut as a fill.
    const strokePieces = strokeChanged && s.kind !== 'brush' ? cutStrokePath(s, clip) : undefined;
    if (strokePieces) {
      const first = result.length;
      result.push(...strokePieces.map((piece, index) => ({ ...piece, id: first + index ? id() : s.id })));
    } else if (strokeChanged && s.kind !== 'brush') {
      result.push({ ...clone(s), id: result.length ? id() : s.id, fillEnabled: false });
    } else if (strokeChanged) {
      const paint: Vector = {
        ...clone(s),
        id: result.length ? id() : s.id,
        fill: s.stroke,
        bitmap: undefined,
        gradient: s.strokeGradient ? clone(s.strokeGradient) : undefined,
        strokeGradient: undefined,
      };
      result.push(...polygonVectors(paint, clipping.difference(stroke, clip), true));
    } else if (s.kind !== 'brush' && s.strokeWidth > 0)
      result.push({ ...clone(s), id: result.length ? id() : s.id, fillEnabled: false });
    if (!exactFills && cutFills.length && (curvedCutters.size || hasRestorableFillCurves(s)))
      for (const piece of cutFills) cutFillOwners.set(piece, s);
    return result;
  };
  let preserved = 0;
  const artwork = shapes.flatMap(s => {
    try {
      return erase(s);
    } catch (cause) {
      if (!(cause instanceof UnresolvedPaintContour)) throw cause;
      preserved++;
      return [s];
    }
  });
  return { artwork: restoreClippedFillCurves(artwork, cutFillOwners, clip, curvedCutters), preserved };
}
