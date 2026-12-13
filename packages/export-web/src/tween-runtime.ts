/**
 * Compact tweens for HTML export.
 *
 * A baked tween writes one keyframe of compiled paint per in-between frame. A compact
 * tween instead writes the live tween recipe once, with its two authored keys, and the
 * page rebuilds the in-between frames on load with the editor's own sampler
 * (`createLiveMotionSpanSampler`), the same paint compiler and the same rounding as
 * baked frames, so the player receives exactly the keys a baked export would give it.
 *
 * This module is the page runtime: `virtual:splash-tween-runtime` bundles it into one
 * script, and the exporter runs the same functions to check each tween before it
 * stores it compactly. Only plain artwork qualifies (no symbols, groups or camera
 * placement); every other tween stays baked.
 */
import { createLiveMotionSpanSampler } from '../../animation/src/live-motion';
import { groupDrawingPaint } from '../../geometry/src/symbols';
import { renderData } from '../../stage/src/render-data';
import { compactAnimationPaint } from './compact-paint';
import type { LiveMotionSpan, Project, Vector } from '../../document/src';

export type CompactTween = {
  /** Index of the exported layer that receives the in-between keys. */
  layer: number;
  layerId: string;
  span: LiveMotionSpan;
  /** The tweened layer with only its two authored keys, plus a linked guide's path. */
  project: Pick<Project, 'layers' | 'duration' | 'symbols'>;
};
type PaintKey = { frame: number; shapes: unknown[] };
export type CompactTweenData = {
  layers: { keys: PaintKey[] }[];
  tweens?: CompactTween[];
  /** Coordinate precision of the export; null keeps full precision. */
  tweenDecimals?: number | null;
};

/** The in-between keys of one compact tween, as the player receives baked ones. */
export function sampleCompactTween(tween: CompactTween, decimals: number | undefined): PaintKey[] {
  const sampler = createLiveMotionSpanSampler(tween.project, tween.layerId, tween.span);
  const keys: PaintKey[] = [];
  try {
    for (let frame = tween.span.start + 1; frame < tween.span.end; frame++) {
      const items = groupDrawingPaint(sampler.sample(frame));
      const paint = items.map((item) => {
        if (item.kind === 'masked-symbol' || item.kind === 'symbol') throw Error('Compact tweens hold plain artwork only.');
        return renderData(item as Vector);
      });
      // The same rounding as baked frames, then the same JSON a baked page parses.
      keys.push({ frame, shapes: JSON.parse(JSON.stringify(compactAnimationPaint(paint, { decimals, shareArtwork: false }))) });
    }
  } finally {
    sampler.dispose();
  }
  return keys;
}

/** Rebuild every compact tween's in-between keys in place, then drop the recipes. */
export function expandCompactTweens(data: CompactTweenData): void {
  const tweens = data.tweens;
  if (!tweens) return;
  const decimals = data.tweenDecimals ?? undefined;
  const changed = new Set<number>();
  for (const tween of tweens) {
    const keys = sampleCompactTween(tween, decimals);
    // Repeated geometry shares one array, as expanded baked frames do, so painted paths stay cached.
    const shared = new Map<string, unknown>();
    for (const key of keys)
      for (const shape of key.shapes as Record<string, unknown>[])
        for (const field of ['commands', 'pressurePaint']) {
          if (!Array.isArray(shape[field])) continue;
          const json = JSON.stringify(shape[field]);
          const existing = shared.get(json);
          if (existing) shape[field] = existing;
          else shared.set(json, shape[field]);
        }
    data.layers[tween.layer].keys.push(...keys);
    changed.add(tween.layer);
  }
  for (const index of changed) data.layers[index].keys.sort((a, b) => a.frame - b.frame);
  delete data.tweens;
  delete data.tweenDecimals;
}
