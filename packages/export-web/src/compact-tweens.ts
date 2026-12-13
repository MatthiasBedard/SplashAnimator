import type { Layer, Project } from '../../document/src';
import { compactAnimationPaint } from './compact-paint';
import { sampleCompactTween, type CompactTween } from './tween-runtime';

type PaintKey = { frame: number; shapes: unknown[] };
// Fields the exporter adds to paint that only it can compute (buttons, movies, shared
// symbols, masks, replay owners, text owners, camera culling).
const EXPORT_ONLY = ['button', 'movie', 'sharedSymbol', 'maskLayers', 'visibilityOwner', 'transformOwner', 'textInstance', 'cameraId', 'cameraBounds'];
function plainPaint(shape: unknown) {
  if (!shape || typeof shape !== 'object' || Array.isArray(shape)) return false;
  const fields = shape as Record<string, unknown>;
  return Array.isArray(fields.commands) && typeof fields.kind === 'string' && fields.kind !== 'symbol' &&
    EXPORT_ONLY.every((key) => !Object.hasOwn(fields, key));
}

/**
 * Pick the live tweens of an export whose baked in-between keys the page can rebuild
 * exactly. Each candidate is sampled here with the page runtime and kept only when
 * its keys match the baked keys after rounding, value for value.
 */
export function findCompactTweens(
  snapshot: Pick<Project, 'layers' | 'duration'>,
  compiledLayers: readonly { keys: readonly PaintKey[] }[],
  decimals: number | undefined,
): CompactTween[] {
  const tweens: CompactTween[] = [];
  snapshot.layers.forEach((layer, index) => {
    if (!layer.visible || !layer.liveMotionSpans?.length) return;
    const { liveMotionSpans, keys, ...fields } = layer;
    for (const span of liveMotionSpans) {
      const first = keys.find((key) => key.frame === span.start), last = keys.find((key) => key.frame === span.end);
      if (!first || !last || first.spatial || last.spatial || span.symbolContinuity || span.nestedGraphicMovies) continue;
      if ([first, last].some((key) => key.shapes.some((shape) => shape.kind === 'symbol' || shape.symbolId || shape.groupBlur))) continue;
      const baked = compiledLayers[index].keys.filter((key) => key.frame > span.start && key.frame < span.end);
      if (baked.length !== span.end - span.start - 1 || baked.some((key) => !key.shapes.every(plainPaint))) continue;
      const layers: Layer[] = [{ ...fields, keys: [first, last] } as Layer];
      if (span.guide) {
        const guide = snapshot.layers.find((item) => item.id === span.guide!.layerId);
        const key = guide?.keys.find((item) => item.frame === span.guide!.frame);
        const shape = key?.shapes.find((item) => item.id === span.guide!.shapeId);
        if (!guide || !key || !shape) continue;
        layers.push({ ...guide, liveMotionSpans: undefined, keys: [{ frame: key.frame, shapes: [shape] }] });
      }
      const tween: CompactTween = { layer: index, layerId: layer.id, span, project: { duration: snapshot.duration, symbols: [], layers } };
      let rebuilt: PaintKey[];
      try {
        rebuilt = sampleCompactTween(tween, decimals);
      } catch {
        continue;
      }
      const expected = baked.map((key) => ({
        frame: key.frame,
        shapes: compactAnimationPaint(key.shapes, { decimals, shareArtwork: false }),
      }));
      if (JSON.stringify(rebuilt) === JSON.stringify(expected)) tweens.push(tween);
    }
  });
  return tweens;
}

/** The compiled layers without the in-between keys the compact tweens rebuild. */
export function withoutCompactFrames<L extends { keys: readonly PaintKey[] }>(layers: readonly L[], tweens: readonly CompactTween[]): L[] {
  return layers.map((layer, index) => {
    const spans = tweens.filter((tween) => tween.layer === index).map((tween) => tween.span);
    if (!spans.length) return layer;
    return { ...layer, keys: layer.keys.filter((key) => !spans.some((span) => key.frame > span.start && key.frame < span.end)) };
  });
}
