/**
 * Compact tweens for HTML export.
 *
 * A baked tween writes compiled paint for every in-between frame, on the main timeline
 * and inside symbols, movie clips and buttons. A compact export writes each live tween
 * once instead, as its recipe with its two authored keys, and replaces every compiled
 * shape that came from one of its in-between frames with a marker:
 *
 *   { $tw: [tween, frame, index], $pl?: placement }
 *
 * `index` is the shape's position in the tween's frame, and `placement` (an index into
 * `tweenPlacements`) lists the steps that placed it into the stage when the tween is inside
 * a symbol: `expandSymbols` (`placeSymbolChild`), the button-aware graphic plan
 * (`graphicPlanLeaf`) or a movie clip view (`placeMovieLeaf`). On load the page samples
 * the tween with the editor's own sampler (`createLiveMotionSpanSampler`), applies the same
 * placement functions, compiles the shape with `renderData` and rounds it with
 * `compactAnimationPaint`, so each marker becomes exactly the paint a baked export holds.
 *
 * This module is the page runtime: `virtual:splash-tween-runtime` bundles it into one
 * script. The exporter uses the same `createTweenPaint` to check every marker before it
 * writes one.
 */
import { createLiveMotionSpanSampler } from '../../animation/src/live-motion';
import { placeSymbolChild, type SymbolChildPlacement } from '../../geometry/src/symbols';
import { graphicPlanLeaf, graphicPlanNode, type GraphicPlanPlacement } from '../../animation/src/graphic-button-plan';
import { placeMovieLeaf, type MovieLeafPlacement } from '../../animation/src/movie-leaf';
import { renderData } from '../../stage/src/render-data';
import { compactAnimationPaint } from './compact-paint';
import type { LiveMotionSpan, Project, Vector } from '../../document/src';

export type CompactTween = {
  layerId: string;
  span: LiveMotionSpan;
  /** The tweened layer with only its two authored keys, plus a linked guide's path. */
  project: Pick<Project, 'layers' | 'duration' | 'symbols'>;
};
export type TweenMarker = { $tw: [number, number, number]; $pl?: number };
/** One placement step, in the order the exporter applied them. */
export type TweenPlacementStep = { s: SymbolChildPlacement } | { p: GraphicPlanPlacement } | { m: MovieLeafPlacement };
function place(shape: Vector, step: TweenPlacementStep): Vector {
  if ('s' in step) return placeSymbolChild(shape, step.s);
  if ('p' in step) return graphicPlanLeaf(graphicPlanNode(shape), step.p);
  return placeMovieLeaf(shape, step.m);
}
export type CompactTweenData = {
  tweens?: CompactTween[];
  tweenPlacements?: TweenPlacementStep[][];
  /** Coordinate precision of the export; null keeps full precision. */
  tweenDecimals?: number | null;
};

export const isTweenMarker = (value: unknown): value is TweenMarker =>
  !!value && typeof value === 'object' && Array.isArray((value as TweenMarker).$tw);

/** Compile tween shapes as the exporter does; `json` gives a marker's paint as written in a baked page. */
export function createTweenPaint(tweens: readonly CompactTween[], placements: readonly (readonly TweenPlacementStep[])[], decimals: number | undefined) {
  const samplers = new Map<number, ReturnType<typeof createLiveMotionSpanSampler>>();
  const frames = new Map<string, Vector[]>();
  const paint = new Map<string, string>();
  function sample(tween: number, frame: number) {
    const key = tween + ':' + frame;
    let shapes = frames.get(key);
    if (!shapes) {
      let sampler = samplers.get(tween);
      if (!sampler) {
        const { project, layerId, span } = tweens[tween];
        samplers.set(tween, (sampler = createLiveMotionSpanSampler(project, layerId, span)));
      }
      const { start, end } = tweens[tween].span;
      if (!(frame > start && frame < end)) throw Error('Compact tween frame is outside its tween.');
      frames.set(key, (shapes = sampler.sample(frame)));
    }
    return shapes;
  }
  return {
    json(marker: TweenMarker): string {
      const key = marker.$tw.join(':') + ':' + (marker.$pl ?? '');
      let json = paint.get(key);
      if (json === undefined) {
        const [tween, frame, index] = marker.$tw;
        const source = sample(tween, frame)[index];
        if (!source || source.kind === 'symbol') throw Error('Compact tween marker has no artwork.');
        const shape = (marker.$pl === undefined ? [] : placements[marker.$pl]).reduce(place, source);
        json = JSON.stringify(compactAnimationPaint(renderData(shape), { decimals, shareArtwork: false }));
        paint.set(key, json);
      }
      return json;
    },
    dispose() {
      for (const sampler of samplers.values()) sampler.dispose();
      samplers.clear();
    },
  };
}

/** Replace every tween marker in the page data with its paint, then drop the recipes. */
export function expandCompactTweens(data: CompactTweenData): void {
  const { tweens, tweenPlacements = [], tweenDecimals } = data;
  delete data.tweens;
  delete data.tweenPlacements;
  delete data.tweenDecimals;
  if (!tweens) return;
  const paint = createTweenPaint(tweens, tweenPlacements, tweenDecimals ?? undefined);
  // Repeated geometry shares one array, as expanded baked frames do, so painted paths stay cached.
  const shared = new Map<string, unknown>();
  const build = (marker: TweenMarker) => {
    const shape = JSON.parse(paint.json(marker)) as Record<string, unknown>;
    for (const field of ['commands', 'pressurePaint']) {
      if (!Array.isArray(shape[field])) continue;
      const json = JSON.stringify(shape[field]);
      const existing = shared.get(json);
      if (existing) shape[field] = existing;
      else shared.set(json, shape[field]);
    }
    return shape;
  };
  const visit = (value: unknown): unknown => {
    if (!value || typeof value !== 'object') return value;
    if (Array.isArray(value)) {
      for (let index = 0; index < value.length; index++) value[index] = visit(value[index]);
      return value;
    }
    if (isTweenMarker(value)) return build(value);
    const fields = value as Record<string, unknown>;
    // Compiled paint holds no markers below it.
    if (Array.isArray(fields.commands)) return value;
    for (const key in fields) fields[key] = visit(fields[key]);
    return value;
  };
  try {
    visit(data);
  } finally {
    paint.dispose();
  }
}
