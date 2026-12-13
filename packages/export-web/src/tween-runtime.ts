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
 * (`graphicPlanLeaf`) or a movie clip view (`placeMovieLeaf`). When the tween moves a
 * symbol instance, the steps continue from the sampled instance with the static artwork
 * it shows (`tweenArt`), placed the same way. On load the page samples
 * the tween with the editor's own sampler (`createLiveMotionSpanSampler`), applies the same
 * placement functions, compiles the shape with `renderData` and rounds it with
 * `compactAnimationPaint`, so each marker becomes exactly the paint a baked export holds.
 *
 * This module is the page runtime: `virtual:splash-tween-runtime` bundles it into one
 * script. The exporter uses the same `createTweenPaint` to check every marker before it
 * writes one.
 */
import { createLiveMotionSpanSampler } from '../../animation/src/live-motion';
import { placeSymbolChild, symbolChildPlacement, type SymbolChildPlacement, type SymbolPlacementOptions } from '../../geometry/src/symbols';
import { graphicPlanEnter, graphicPlanInstance, graphicPlanLeaf, graphicPlanNode, type GraphicPlanContext, type GraphicPlanPlacement } from '../../animation/src/graphic-button-plan';
import { movieLeafPlacement, placeMovieLeaf, type MovieLeafPlacement } from '../../animation/src/movie-leaf';
import { renderData } from '../../stage/src/render-data';
import { selectionSymbolRasterBounds } from '../../stage/src/symbol-mask-painter';
import { compactAnimationPaint } from './compact-paint';
import type { LiveMotionSpan, Project, Vector } from '../../document/src';

export type CompactTween = {
  layerId: string;
  span: LiveMotionSpan;
  /** The tweened layer with only its two authored keys, plus a linked guide's path. */
  project: Pick<Project, 'layers' | 'duration' | 'symbols'>;
};
/** `$cam`: the shape is drawn through the camera, with its id as `cameraId` and its raster bounds as
 * `cameraBounds`, as the exporter writes them. Any other fields are page fields the exporter adds to the
 * compiled shape. */
export type TweenMarker = { $tw: [number, number, number]; $pl?: number; $in?: [number, number, number][]; $cam?: 1; [field: string]: unknown };
type Size = { width: number; height: number };
/**
 * One placement step, in the order the exporter applied them. `s`, `p` and `m` place the
 * current shape with a fixed placement. The others continue from a symbol instance with
 * the artwork `a` (an index into `tweenArt`) of its definition (size `w` by `h`):
 * - `n`: as `expandSymbols` places the instance's layer `l`;
 * - `G`: enter the instance as the graphic plan does at placement `p`;
 * - `g`: in the entered instance, place leaf `a` at path `path`, or with `w`, enter symbol `a`;
 * - `M`: place a movie clip's local leaf `a` from its layer `l`;
 * - `I`: place the current shape, as `expandSymbols` does, into the instance sampled from the
 *   marker's next `$in` tween frame (a tween inside a symbol whose instance a tween moves).
 */
export type TweenPlacementStep =
  | { s: SymbolChildPlacement }
  | { p: GraphicPlanPlacement }
  | { m: MovieLeafPlacement }
  | { n: { a: number; w: number; h: number; l: string; o: SymbolPlacementOptions } }
  | { G: { p: GraphicPlanPlacement; w: number; h: number } }
  | { g: { a: number; path: string; w?: number; h?: number } }
  | { M: { a: number; w: number; h: number; l: string } }
  | { I: { w: number; h: number; l: string; o: SymbolPlacementOptions } };
type PlaceState = { shape: Vector; context?: GraphicPlanContext };
const size = (step: { w?: number; h?: number }): Size => ({ width: step.w!, height: step.h! });
function place(art: readonly Vector[]) {
  const piece = (index: number) => {
    const shape = art[index];
    if (!shape) throw Error('Compact tween placement has no artwork.');
    return shape;
  };
  return (state: PlaceState, step: TweenPlacementStep): PlaceState => {
    const { shape, context } = state;
    if ('s' in step) return { shape: placeSymbolChild(shape, step.s) };
    if ('p' in step) return { shape: graphicPlanLeaf(graphicPlanNode(shape), step.p) };
    if ('m' in step) return { shape: placeMovieLeaf(shape, step.m) };
    if ('n' in step)
      return { shape: placeSymbolChild(piece(step.n.a), symbolChildPlacement(shape, size(step.n), step.n.l, step.n.o)) };
    if ('I' in step) throw Error('Compact tween placement has no instance.');
    if ('M' in step) return { shape: placeMovieLeaf(piece(step.M.a), movieLeafPlacement(shape, size(step.M), step.M.l)) };
    if ('G' in step) return { shape, context: graphicPlanEnter(graphicPlanInstance(shape, size(step.G)), step.G.p) };
    if (!context) throw Error('Compact tween placement enters no symbol.');
    const at: GraphicPlanPlacement = { parent: context.parent, opacity: context.opacity, path: step.g.path, groups: context.groups };
    const next = piece(step.g.a);
    return step.g.w === undefined
      ? { shape: graphicPlanLeaf(graphicPlanNode(next), at) }
      : { shape: next, context: graphicPlanEnter(graphicPlanInstance(next, size(step.g)), at) };
  };
}
export type CompactTweenData = {
  tweens?: CompactTween[];
  tweenPlacements?: TweenPlacementStep[][];
  /** Static symbol artwork that tweened instances show. */
  tweenArt?: Vector[];
  /** Coordinate precision of the export; null keeps full precision. */
  tweenDecimals?: number | null;
};

export const isTweenMarker = (value: unknown): value is TweenMarker =>
  !!value && typeof value === 'object' && Array.isArray((value as TweenMarker).$tw);

/** Compile tween shapes as the exporter does; `json` gives a marker's paint as written in a baked page. */
export function createTweenPaint(tweens: readonly CompactTween[], placements: readonly (readonly TweenPlacementStep[])[],
  art: readonly Vector[], decimals: number | undefined) {
  const step = place(art);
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
      const { $tw, $pl, $in = [], $cam, ...fields } = marker;
      const extra = Object.keys(fields).length ? fields : undefined;
      const key = $tw.join(':') + ':' + ($pl ?? '') + ':' + $in.join(';') + ($cam ? ':cam' : '') + (extra ? ':' + JSON.stringify(extra) : '');
      let json = paint.get(key);
      if (json === undefined) {
        const [tween, frame, index] = marker.$tw;
        const source = sample(tween, frame)[index];
        if (!source) throw Error('Compact tween marker has no artwork.');
        let next = 0;
        const { shape, context } = ($pl === undefined ? [] : placements[$pl]).reduce((state: PlaceState, item) => {
          if (!('I' in item)) return step(state, item);
          const ref = $in[next++];
          const instance = ref && sample(ref[0], ref[1])[ref[2]];
          if (!instance || instance.kind !== 'symbol') throw Error('Compact tween placement has no instance.');
          return { shape: placeSymbolChild(state.shape, symbolChildPlacement(instance, size(item.I), item.I.l, item.I.o)) };
        }, { shape: source });
        if (next !== $in.length) throw Error('Compact tween marker has unused instances.');
        if (context || shape.kind === 'symbol') throw Error('Compact tween marker has no artwork.');
        let data: object = renderData(shape);
        if (extra) data = { ...data, ...extra };
        if ($cam) {
          const cameraBounds = selectionSymbolRasterBounds([shape], 3);
          data = { ...data, cameraId: shape.id, ...(cameraBounds ? { cameraBounds } : {}) };
        }
        json = JSON.stringify(compactAnimationPaint(data, { decimals, shareArtwork: false }));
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
  const { tweens, tweenPlacements = [], tweenArt = [], tweenDecimals } = data;
  delete data.tweens;
  delete data.tweenPlacements;
  delete data.tweenArt;
  delete data.tweenDecimals;
  if (!tweens) return;
  const paint = createTweenPaint(tweens, tweenPlacements, tweenArt, tweenDecimals ?? undefined);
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
