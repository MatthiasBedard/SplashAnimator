import { type Layer, type LiveMotionSpan } from '../../../packages/document/src';

export function tweenCellKind(span: LiveMotionSpan) {
  return span.options?.nodes || span.options?.primitives ? 'shape' : 'motion';
}

export function openMotionAt(layer: Layer, frame: number) {
  const held = timelineHeldKey(layer, frame);
  return held.shapes.length ? held.openMotionTween : undefined;
}

/** On a shared endpoint the outgoing span owns the cell. After an endpoint the
 * tween holds until the next authored key, including a blank key. */
export function timelineTweenCell(
  layer: Layer,
  frame: number,
  heldFrame = timelineHeldKey(layer, frame).frame,
) {
  const live = layer.liveMotionSpans ?? [];
  const span = live.find(span => span.start <= frame && frame < span.end) ??
    live.find(span => span.end === heldFrame);
  return span && { live: span, span };
}

export function timelineHeldKey(layer: Layer, frame: number) {
  let low = 1;
  let high = layer.keys.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (layer.keys[mid].frame <= frame) low = mid + 1;
    else high = mid;
  }
  return layer.keys[low - 1];
}
