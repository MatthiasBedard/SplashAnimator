import type { Keyframe, Layer } from '../../document/src';

type Span = { readonly start: number; readonly end: number };
/** Live tween ranges of root layers whose in-between frames were baked for playback. */
export type BakedTweens = ReadonlyMap<string, readonly Span[]>;

function tweenSpans(layer: Pick<Layer, 'id' | 'liveMotionSpans' | 'motionSpans'>, baked?: BakedTweens): Span[] {
  return [...(layer.liveMotionSpans ?? []), ...(layer.motionSpans ?? []), ...(baked?.get(layer.id) ?? [])];
}

/** Like Flash, a tween keeps the instance that starts it: its in-between frames
 * continue the exposure of the tween's first key instead of starting new ones. */
export function exposureFrame(layer: Pick<Layer, 'id' | 'liveMotionSpans' | 'motionSpans'>, frame: number, baked?: BakedTweens): number {
  for (const span of tweenSpans(layer, baked)) if (span.start < frame && frame < span.end) return span.start;
  return frame;
}

/** The keys that begin exposures, with tween in-between frames left out. */
export function exposureKeys(layer: Pick<Layer, 'id' | 'keys' | 'liveMotionSpans' | 'motionSpans'>, baked?: BakedTweens): Keyframe[] {
  const spans = tweenSpans(layer, baked);
  return spans.length ? layer.keys.filter(key => !spans.some(span => span.start < key.frame && key.frame < span.end)) : layer.keys;
}

/** Live tween ranges, captured before a timeline's live tweens are baked into keys. */
export function liveTweenRanges(layers: readonly Pick<Layer, 'id' | 'liveMotionSpans'>[]): BakedTweens {
  return new Map(layers.filter(layer => layer.liveMotionSpans?.length)
    .map(layer => [layer.id, layer.liveMotionSpans!.map(({ start, end }) => ({ start, end }))]));
}
