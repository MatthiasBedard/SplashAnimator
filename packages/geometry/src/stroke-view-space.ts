import { clone, type Point, type Vector } from '@splash/document';
import { scaleVector } from './drawing';

/** View scales outside this range keep the nearest supported finishing precision. */
export const MIN_STROKE_VIEW_SCALE = 1 / 32;
export const MAX_STROKE_VIEW_SCALE = 32;

/** Screen pixels per document unit when the stroke was drawn. A missing value
 * keeps the original document-unit finishing used before zoom was recorded. */
export function strokeViewScale(value: unknown) {
  if (value === undefined) return 1;
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0)
    throw Error('Invalid stroke view scale.');
  return Math.min(MAX_STROKE_VIEW_SCALE, Math.max(MIN_STROKE_VIEW_SCALE, value));
}

function scaledStroke(source: Vector, factor: number, from: Point, to: Point): Vector {
  const shape = clone(source);
  shape.x = (source.x - from.x) * factor + to.x;
  shape.y = (source.y - from.y) * factor + to.y;
  // A uniform scale commutes with each vector's own rotation or transform.
  scaleVector(shape, factor, factor);
  shape.strokeWidth *= factor;
  if (![shape.x, shape.y, shape.width, shape.height, shape.strokeWidth].every(Number.isFinite))
    throw Error('Stroke finishing exceeds finite geometry.');
  return shape;
}

/** Simplify, smoothing and curve allowances describe what the artist sees.
 * Finish a new stroke in view pixels around its own origin, then return its
 * pieces to document units, so the same gesture finishes the same on screen
 * at every zoom. Old artwork never enters this space. */
export function prepareStrokeViewSpace(source: Vector, viewScale: number) {
  const scale = strokeViewScale(viewScale);
  if (scale === 1) return { scale, work: source, toDocument: (shape: Vector) => shape };
  const origin = { x: source.x, y: source.y }, zero = { x: 0, y: 0 };
  return {
    scale,
    work: scaledStroke(source, scale, origin, zero),
    toDocument: (shape: Vector) => scaledStroke(shape, 1 / scale, zero, origin),
  };
}

/** Brush outline allowances follow the view too, but never become coarser
 * than a four-unit-wide brush finished in document units. Thinner brushes
 * keep that allowance so the outline fit can stay inside its own width. */
export function brushOutlineScale(viewScale: number, width: number) {
  const scale = strokeViewScale(viewScale);
  return Number.isFinite(width) && width > 0 ? strokeViewScale(Math.max(scale, Math.min(1, 4 / width))) : scale;
}
