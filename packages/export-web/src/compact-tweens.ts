import { symbolAuthoredLayers, symbolHasLiveMotion, symbolLayers, type Keyframe, type Layer, type Project, type Vector } from '../../document/src';
import type { SymbolChildPlacement } from '../../geometry/src/symbols';
import type { GraphicPlanPlacement } from '../../animation/src/graphic-button-plan';
import type { MovieLeafPlacement } from '../../animation/src/movie-leaf';
import { renderData } from '../../stage/src/render-data';
import { compactAnimationPaint } from './compact-paint';
import { createTweenPaint, type CompactTween, type TweenMarker, type TweenPlacementStep } from './tween-runtime';

type Tag = [tween: number, frame: number, index: number];
type Source = { tag: Tag; steps: TweenPlacementStep[] };

/** A layer without its tween recipes and with only `keys`. */
function withKeys(layer: Layer, keys: Keyframe[]): Layer {
  const copy: Layer = { ...layer, keys };
  delete copy.liveMotionSpans;
  return copy;
}
/** The tweened layer with only its endpoint keys, plus a linked guide's path. */
function tweenProject(layers: readonly Layer[], layer: Layer, first: Keyframe, last: Keyframe, span: CompactTween['span'], duration: number) {
  const own: Layer[] = [withKeys(layer, [first, last])];
  if (span.guide) {
    const guide = layers.find((item) => item.id === span.guide!.layerId);
    const key = guide?.keys.find((item) => item.frame === span.guide!.frame);
    const shape = key?.shapes.find((item) => item.id === span.guide!.shapeId);
    if (!guide || !key || !shape) return undefined;
    own.push(withKeys(guide, [{ frame: key.frame, shapes: [shape] }]));
  }
  return { duration, symbols: [], layers: own };
}

/**
 * Records which compiled paint came from the in-between frames of live tweens, on the
 * main timeline and inside symbols, so `encode` can write markers for them.
 *
 * `snapshot` holds the main timeline's live tweens; `prepared` is the export document
 * with their in-between keys baked, and the symbols whose saved in-between frames the
 * compiler reads.
 */
export function createCompactTweenRecorder(snapshot: Pick<Project, 'layers' | 'duration'>, prepared: Pick<Project, 'layers' | 'symbols'>) {
  const tweens: CompactTween[] = [];
  const tags = new WeakMap<Vector, Tag>();
  function addTweens(layers: readonly Layer[], layer: Layer, savedKeys: readonly Keyframe[], duration: number) {
    for (const span of layer.liveMotionSpans ?? []) {
      const first = layer.keys.find((key) => key.frame === span.start), last = layer.keys.find((key) => key.frame === span.end);
      if (!first || !last || first.spatial || last.spatial) continue;
      const project = tweenProject(layers, layer, first, last, span, duration);
      if (!project) continue;
      const tween = tweens.length;
      tweens.push({ layerId: layer.id, span, project });
      for (const key of savedKeys)
        if (key.frame > span.start && key.frame < span.end)
          key.shapes.forEach((shape, index) => { if (!tags.has(shape)) tags.set(shape, [tween, key.frame, index]); });
    }
  }
  snapshot.layers.forEach((layer, index) => {
    if (layer.visible) addTweens(snapshot.layers, layer, prepared.layers[index]?.keys ?? [], snapshot.duration);
  });
  for (const definition of prepared.symbols ?? []) {
    if (!symbolHasLiveMotion(definition)) continue;
    const authored = symbolAuthoredLayers(definition), saved = symbolLayers(definition);
    authored.forEach((layer, index) => addTweens(authored, layer, saved[index].keys, definition.timeline!.duration));
  }

  const placed = new WeakMap<Vector, Source>();
  const planNodes = new WeakMap<Vector, Vector>();
  const compiled = new WeakMap<object, Source>();
  const sourceOf = (shape: Vector): Source | undefined => {
    const tag = tags.get(shape);
    return placed.get(shape) ?? (tag ? { tag, steps: [] } : undefined);
  };
  const follow = (shape: Vector, from: Vector | undefined, step: TweenPlacementStep) => {
    const source = from && sourceOf(from);
    if (source) placed.set(shape, { tag: source.tag, steps: [...source.steps, step] });
  };
  return {
    /** `expandSymbols` option: follows tween artwork placed inside a symbol. */
    placedChild(child: Vector, original: Vector, placement: SymbolChildPlacement) {
      follow(child, original, { s: placement });
    },
    /** Graphic plan and movie clip view trace: follows tween artwork through button-aware playback. */
    trace: {
      node(node: Vector, authored: Vector) {
        planNodes.set(node, authored);
      },
      leaf(leaf: Vector, node: Vector, placement: GraphicPlanPlacement) {
        follow(leaf, planNodes.get(node), { p: placement });
      },
      movie(shape: Vector, local: Vector, placement: MovieLeafPlacement) {
        follow(shape, local, { m: placement });
      },
    },
    /** `renderData`, remembering paint compiled from tween artwork. */
    render(shape: Vector) {
      const paint = renderData(shape);
      const source = sourceOf(shape);
      if (source) compiled.set(paint, source);
      return paint;
    },
    /**
     * Copy the compiled data with a marker for each piece of tween paint whose marker
     * rebuilds it exactly after rounding. Returns undefined when no marker qualifies.
     */
    encode<T>(data: T, decimals: number | undefined) {
      const placements: TweenPlacementStep[][] = [], placementIds = new Map<string, number>();
      // Checked as the page reads them, after JSON.
      const paint = createTweenPaint(JSON.parse(JSON.stringify(tweens)), placements, decimals);
      const markers: TweenMarker[] = [];
      const visit = (value: unknown): unknown => {
        if (!value || typeof value !== 'object') return value;
        if (Array.isArray(value)) return value.map(visit);
        const source = compiled.get(value);
        if (source) {
          let place: number | undefined;
          if (source.steps.length) {
            const json = JSON.stringify(source.steps);
            place = placementIds.get(json);
            if (place === undefined) {
              place = placements.length;
              // Checked as the page reads it, after JSON.
              placements.push(JSON.parse(json));
              placementIds.set(json, place);
            }
          }
          const marker: TweenMarker = { $tw: [...source.tag], ...(place === undefined ? {} : { $pl: place }) };
          try {
            if (paint.json(marker) === JSON.stringify(compactAnimationPaint(value, { decimals, shareArtwork: false }))) {
              markers.push(marker);
              return marker;
            }
          } catch {
            // A tween the page cannot rebuild keeps its baked paint.
          }
          return value;
        }
        const fields = value as Record<string, unknown>;
        if (Array.isArray(fields.commands)) return value;
        const out: Record<string, unknown> = {};
        for (const key in fields) out[key] = visit(fields[key]);
        return out;
      };
      let encoded: T;
      try {
        encoded = visit(data) as T;
      } finally {
        paint.dispose();
      }
      if (!markers.length) return undefined;
      // Keep only the tweens and placements that markers use, numbered in order of use.
      const tweenIds = new Map<number, number>(), placementUse = new Map<number, number>();
      for (const marker of markers) {
        const tween = marker.$tw[0];
        if (!tweenIds.has(tween)) tweenIds.set(tween, tweenIds.size);
        marker.$tw[0] = tweenIds.get(tween)!;
        if (marker.$pl !== undefined) {
          if (!placementUse.has(marker.$pl)) placementUse.set(marker.$pl, placementUse.size);
          marker.$pl = placementUse.get(marker.$pl)!;
        }
      }
      return {
        data: encoded,
        tweens: [...tweenIds.keys()].map((tween) => tweens[tween]),
        tweenPlacements: [...placementUse.keys()].map((place) => placements[place]),
      };
    },
  };
}
