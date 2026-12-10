import clipping, { UnresolvedPaintContour, withSelectionClipping } from './paint-clipping';
import { id, clone, type Point, type Vector } from '@splash/document';
import { paintRegionBounds } from './paint-region-transform';
import { mayIntersectPaint, vectorPolygons, contains } from './merge';
import { worldStrokePolygons, polygonVectors } from './strokes';
import { hasRestorableFillCurves, OVERLAY_CURVE_TOLERANCE, restoreClippedFillCurves } from './clip-fill-curves';
import { smoothBrushSamples } from './pressure';
import { optimizeNewPaint } from './stroke-optimize';
import { expandStrokeMask, isEditableInk, prepareStrokeCut } from './stroke-cut';
import { mergeEditedPieces } from './merge-selection';
import { cutStrokePath } from './stroke-path-cut';
import type { PaintRegion } from './paint-region';

/** A stroke eraser removes editable runs at full width. Expand the eraser in
 * the ink's local basis so even an edge hit can cut a run and the new caps
 * don't paint back over the erased center. */
function eraseInk(shape: Vector, region: PaintRegion): Vector[] {
  if (!clipping.intersection(worldStrokePolygons(shape), region).length) return [shape];
  return prepareStrokeCut(expandStrokeMask(shape, region))(shape, 'outside');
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
};
type EraseFinish = Pick<VectorEraseRequest, 'smoothing' | 'optimize'>;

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
  const { trail, radius, mode, eligible, merge, smoothing, optimize } = request;
  const result = prepareVectorErase(shapes, trail, radius, mode, eligible, { smoothing, optimize });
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
function eraseArtwork(
  shapes: Vector[], trail: Point[], radius: number, mode: VectorEraseRequest['mode'], eligible?: string[],
  finish: EraseFinish = {},
): VectorEraseResult {
  if (!trail.length || !Number.isFinite(radius) || radius <= 0 || radius > 100)
    throw new Error('Invalid eraser geometry');
  const smoothing = finish.smoothing ?? 0;
  if (!Number.isFinite(smoothing) || smoothing < 0 || smoothing > 2) throw new Error('Invalid eraser smoothing');
  // Simplify steadies the path the eraser followed, like the Brush's Simplify.
  if (smoothing > 0 && trail.length > 2) trail = smoothBrushSamples(trail, smoothing);
  const cutter: Vector = {
    id: id(),
    kind: 'brush',
    x: 0,
    y: 0,
    width: 0,
    height: 0,
    rotation: 0,
    fill: '#000000',
    stroke: '#000000',
    strokeWidth: radius * 2,
    points: trail,
    brush: { pressure: false, minimum: 1, aspect: 1, tilt: false, angle: 0 },
  };
  let clip = vectorPolygons(cutter);
  // Optimize fits the eraser's outline with curves. The cut follows those curves, and
  // they are put back on the cut edges afterwards instead of many short polygon edges.
  const curvedCutters = new Set<Vector>();
  if (finish.optimize && clip.length) {
    const paint: Vector = { ...cutter, id: id(), kind: 'polygon', strokeWidth: 0, points: [], brush: undefined };
    const fitted = optimizeNewPaint(polygonVectors(paint, clip, true));
    if (fitted.some(piece => piece.contours?.some(ring => ring.some(node => node.in || node.out)))) {
      const [first, ...rest] = fitted.map(piece => vectorPolygons(piece, OVERLAY_CURVE_TOLERANCE));
      clip = rest.length ? clipping.union(first, ...rest) : first;
      for (const piece of fitted) curvedCutters.add(piece);
    }
  }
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
    const cutFills = fillChanged ? polygonVectors(s, clipping.difference(fills, clip), true) : [];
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
    if (cutFills.length && (curvedCutters.size || hasRestorableFillCurves(s)))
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
