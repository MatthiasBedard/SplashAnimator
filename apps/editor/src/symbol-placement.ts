import type { Layer, Vector } from '../../../packages/document/src';
import { timelineHeldKey } from './timeline-tween-cell';

/** An instance can change its stack position or playback without leaving the layer.
 * A gap, a different placement ID or a symbol swap ends the run in that direction. */
export function symbolPlacement(
  layer: Layer,
  frame: number,
  instance: Vector,
  respectDepthTweens = false,
): Vector[] {
  const keys = layer.keys;
  const index = keys.indexOf(timelineHeldKey(layer, frame));
  function at(i: number) {
    const key = keys[i];
    if (!key || key.endOfLayer) return;
    return key.shapes.find(
      (shape) =>
        shape.kind === 'symbol' && shape.id === instance.id && shape.symbolId === instance.symbolId,
    );
  }
  const source = at(index);
  if (!source) throw Error('The selected symbol is missing from this keyframe.');
  const targets = [source];
  for (const step of [-1, 1]) {
    for (let i = index + step; i >= 0 && i < keys.length; i += step) {
      // An explicitly tweened Z or rotation needs independent endpoint values.
      if (respectDepthTweens && keys[Math.min(i, i - step)].spatial?.interpolate) break;
      const target = at(i);
      if (!target) break;
      targets.push(target);
    }
  }
  return targets;
}
