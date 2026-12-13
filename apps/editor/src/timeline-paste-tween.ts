import { layerFrameCount, validateProject, type Project } from '../../../packages/document/src';
import { validateLiveGraphicData } from '../../../packages/document/src/live-motion';
import { prepareCreateLiveMotionSpans } from '../../../packages/animation/src/live-motion';
import { adoptTweenIdentities } from '../../../packages/animation/src/tween-identity';
import { continuationSpan } from './timeline-keyframe';
import { prepareTimelineTween } from './timeline-tween';

/**
 * Pasted keys after a tween behave like a key inserted there (F6), as in Flash:
 * the held endpoint of the preceding tween, or a key with an open motion tween,
 * tweens into the first pasted key, which takes over the tweened instance.
 * A layer whose artwork cannot be tweened into the pasted key keeps the plain paste.
 */
export function continueTweensIntoPaste(
  source: Project,
  pasted: Project,
  at: number,
  tail: number,
  targets: readonly string[],
  validate: () => void = () => {},
  symbolId?: string,
): Project {
  let result = pasted;
  for (const layerId of targets) {
    const original = source.layers.find(layer => layer.id === layerId);
    const target = result.layers.find(layer => layer.id === layerId);
    if (!original || !target || target.locked) continue;
    const index = target.keys.findIndex(key => key.frame >= at && key.frame < tail);
    const first = target.keys[index];
    if (index < 1 || !first.shapes.length) continue;
    // The paste fills frames past the layer end with a blank key. A tween crosses
    // that gap instead, as a key inserted there would.
    const before = target.keys[index - 1];
    const length = layerFrameCount(original, source.duration);
    const gap = !before.shapes.length && before.frame === length &&
      !original.keys.some(key => key.frame === length && !key.endOfLayer);
    const held = gap ? target.keys[index - 2] : before;
    if (!held?.shapes.length || first.frame - held.frame < 2) continue;
    const spans = target.liveMotionSpans ?? [];
    if (spans.some(span => span.start === held.frame)) continue;
    const previous = spans.find(span => span.end === held.frame);
    const open = held.openMotionTween;
    if (!previous && !open) continue;
    try {
      let candidate = structuredClone(result);
      const layer = candidate.layers.find(item => item.id === layerId)!;
      if (gap) layer.keys = layer.keys.filter(key => key.frame !== before.frame);
      const visible = layer.visible;
      layer.visible = true;
      const span = previous ? continuationSpan(previous, first, held.frame, first.frame) : undefined;
      // The pasted keys become the instance the tween reaches.
      layer.liveMotionSpans = [...layer.liveMotionSpans ?? [],
        span ?? { id: 'paste', start: held.frame, end: first.frame, ease: 'linear', symbolContinuity: 'graphics' }];
      adoptTweenIdentities(candidate, layer, [first.frame]);
      layer.liveMotionSpans = layer.liveMotionSpans.filter(item => item.start !== held.frame);
      if (!layer.liveMotionSpans.length) delete layer.liveMotionSpans;
      candidate = span
        ? prepareCreateLiveMotionSpans(candidate, [{ layerId, span }], { validate })
        : prepareTimelineTween(candidate, layerId,
          { start: held.frame, end: first.frame, ...open!, kind: 'motion', createEndpoints: false }, validate, symbolId);
      candidate.layers.find(item => item.id === layerId)!.visible = visible;
      validateProject(candidate);
      validateLiveGraphicData(candidate);
      result = candidate;
    } catch {
      // Artwork that cannot tween into the pasted key keeps the plain paste.
    }
  }
  return result;
}
