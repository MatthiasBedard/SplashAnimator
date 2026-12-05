import {
  clone,
  symbolAuthoredLayers,
  symbolHasLiveMotion,
  withoutLiveTweenFrames,
  type Keyframe,
  type Layer,
  type Project,
  type SymbolDefinition,
} from '../../document/src';
import { createLiveMotionSpanSampler } from './live-motion';

type Timeline = Pick<Project, 'layers' | 'duration' | 'symbols'>;

/** A live tween's endpoint keys plus every in-between frame it draws. Symbol
 * timelines save these frames so playback, export and scripting read a live
 * tween inside a symbol exactly like any other symbol frames. */
export function bakeLiveTweenFrames(timeline: Timeline, layer: Layer): Keyframe[] {
  const keys = withoutLiveTweenFrames(layer.keys, layer.liveMotionSpans);
  if (!layer.liveMotionSpans?.length) return keys;
  const frames = [...keys];
  for (const span of layer.liveMotionSpans) {
    const sampler = createLiveMotionSpanSampler(timeline, layer.id, span);
    try {
      for (let frame = span.start + 1; frame < span.end; frame++)
        frames.push({ frame, shapes: sampler.sample(frame) });
    } finally {
      sampler.dispose();
    }
  }
  return frames.sort((a, b) => a.frame - b.frame);
}

/** The symbol's timeline with its live tweens, as the editor and samplers read it. */
export function symbolLiveTimeline(symbols: Project['symbols'], definition: SymbolDefinition): Timeline {
  return { layers: symbolAuthoredLayers(definition), duration: definition.timeline?.duration ?? 1, symbols };
}

/** Saves fresh in-between frames for every live tween in `definition`. Nested
 * symbols can change how a tween draws, so the frames are redrawn from the recipe. */
export function rebakeSymbolLiveTweens(symbols: Project['symbols'], definition: SymbolDefinition): SymbolDefinition {
  if (!symbolHasLiveMotion(definition)) return definition;
  const timeline = symbolLiveTimeline(symbols, definition);
  const [base, ...rest] = timeline.layers.map(layer => bakeLiveTweenFrames(timeline, layer));
  const next = clone(definition);
  const saved = next.timeline!;
  next.shapes = base[0].shapes;
  saved.keys = base.slice(1);
  saved.layers = saved.layers?.map((layer, index) => ({ ...layer, keys: rest[index] }));
  return next;
}
