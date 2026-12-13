import { symbolAuthoredLayers, symbolHasLiveMotion, symbolLayers, type Keyframe, type Layer, type Project, type SymbolDefinition, type Vector } from '../../document/src';
import type { SymbolChildPlacement, SymbolChildSource } from '../../geometry/src/symbols';
import type { Matrix } from '../../geometry/src/affine';
import type { GraphicPlanPlacement } from '../../animation/src/graphic-button-plan';
import type { MovieLeafPlacement } from '../../animation/src/movie-leaf';
import { renderData } from '../../stage/src/render-data';
import { compactAnimationPaint } from './compact-paint';
import { createTweenPaint, type CompactTween, type TweenMarker, type TweenPlacementStep } from './tween-runtime';

type Tag = [tween: number, frame: number, index: number];
/** `base`: the compiled paint a page shape was made from by adding fields. */
type Source = { tag: Tag; steps: TweenPlacementStep[]; refs?: Tag[]; base?: Record<string, unknown> };

/** A layer without its tween recipes and with only `keys`. */
function withKeys(layer: Layer, keys: Keyframe[]): Layer {
  const copy: Layer = { ...layer, keys };
  delete copy.liveMotionSpans;
  return copy;
}
/**
 * The definitions a tween of symbol instances checks, without their artwork: the tween
 * moves each instance by its definition's size and clock, and the page draws the artwork
 * it shows from `tweenArt`.
 */
function outlines(keys: readonly Keyframe[], symbols: readonly SymbolDefinition[]): SymbolDefinition[] {
  const ids = new Set(keys.flatMap((key) => key.shapes.filter((shape) => shape.kind === 'symbol').map((shape) => shape.symbolId!)));
  return symbols.filter((definition) => ids.has(definition.id)).map(({ id, name, width, height, buttonStates, timeline }) => ({
    id, name, width, height, shapes: [], ...(buttonStates ? { buttonStates } : {}),
    ...(timeline ? { timeline: { duration: timeline.duration, keys: [] } } : {}),
  }));
}
/** The tweened layer with only its endpoint keys, plus a linked guide's path. */
function tweenProject(layers: readonly Layer[], layer: Layer, first: Keyframe, last: Keyframe, span: CompactTween['span'], duration: number,
  symbols: readonly SymbolDefinition[]) {
  const own: Layer[] = [withKeys(layer, [first, last])];
  if (span.guide) {
    const guide = layers.find((item) => item.id === span.guide!.layerId);
    const key = guide?.keys.find((item) => item.frame === span.guide!.frame);
    const shape = key?.shapes.find((item) => item.id === span.guide!.shapeId);
    if (!guide || !key || !shape) return undefined;
    own.push(withKeys(guide, [{ frame: key.frame, shapes: [shape] }]));
  }
  return { duration, symbols: outlines([first, last], symbols), layers: own };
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
      if (!first || !last) continue;
      const project = tweenProject(layers, layer, first, last, span, duration, prepared.symbols ?? []);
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

  const definitions = new Map(prepared.symbols?.map((definition) => [definition.id, definition]));
  // Static artwork that tweened instances show, stored once each.
  const art: Vector[] = [], artIds = new Map<string, number>(), artOf = new WeakMap<Vector, number>();
  const artIndex = (shape: Vector) => {
    let index = artOf.get(shape);
    if (index === undefined) {
      const json = JSON.stringify(shape);
      index = artIds.get(json);
      if (index === undefined) {
        index = art.length;
        art.push(shape);
        artIds.set(json, index);
      }
      artOf.set(shape, index);
    }
    return index;
  };
  const extend = (shape: Vector, source: Source | undefined, step: TweenPlacementStep) => {
    if (source) placed.set(shape, { ...source, steps: [...source.steps, step] });
  };
  // Graphic plan: what a tweened symbol node (or a node inside one) passes to its children, by their parent matrix.
  const contexts = new WeakMap<Matrix, Source>();
  const placed = new WeakMap<Vector, Source>();
  const planNodes = new WeakMap<Vector, Vector>();
  const compiled = new WeakMap<object, Source>();
  const sourceOf = (shape: Vector): Source | undefined => {
    const tag = tags.get(shape);
    return placed.get(shape) ?? (tag ? { tag, steps: [] } : undefined);
  };
  const follow = (shape: Vector, from: Vector | undefined, step: TweenPlacementStep) => {
    const source = from && sourceOf(from);
    if (source) placed.set(shape, { ...source, steps: [...source.steps, step] });
  };
  return {
    /** `expandSymbols` option: follows tween artwork placed inside a symbol. */
    placedChild(child: Vector, original: Vector, placement: SymbolChildPlacement, from: SymbolChildSource) {
      const own = sourceOf(original), instance = sourceOf(from.source);
      if (own && instance && !instance.steps.length && !instance.refs) {
        // Tween artwork inside an instance that a tween moves: the page samples both.
        placed.set(child, { ...own, steps: [...own.steps, { I: { w: from.definition.width, h: from.definition.height, l: from.layerId, o: from.options } }],
          refs: [...(own.refs ?? []), instance.tag] });
      } else if (own) follow(child, original, { s: placement });
      else extend(child, sourceOf(from.source),
        { n: { a: artIndex(original), w: from.definition.width, h: from.definition.height, l: from.layerId, o: from.options } });
    },
    /** Graphic plan and movie clip view trace: follows tween artwork through button-aware playback. */
    trace: {
      node(node: Vector, authored: Vector) {
        planNodes.set(node, authored);
      },
      enter(node: Vector, placement: GraphicPlanPlacement, inner: Matrix) {
        const authored = planNodes.get(node), definition = definitions.get(node.symbolId!);
        if (!authored || !definition) return;
        const own = sourceOf(authored), outer = contexts.get(placement.parent);
        const size = { w: definition.width, h: definition.height };
        if (own) contexts.set(inner, { tag: own.tag, steps: [...own.steps, { G: { p: placement, ...size } }] });
        else if (outer) contexts.set(inner, { tag: outer.tag, steps: [...outer.steps, { g: { a: artIndex(authored), path: placement.path, ...size } }] });
      },
      leaf(leaf: Vector, node: Vector, placement: GraphicPlanPlacement) {
        const authored = planNodes.get(node);
        if (!authored) return;
        if (sourceOf(authored)) follow(leaf, authored, { p: placement });
        else extend(leaf, contexts.get(placement.parent), { g: { a: artIndex(authored), path: placement.path } });
      },
      movie(shape: Vector, local: Vector, placement: MovieLeafPlacement, instance: Vector, localLayer: string) {
        const definition = definitions.get(instance.symbolId!);
        if (sourceOf(local)) follow(shape, local, { m: placement });
        else if (definition)
          extend(shape, sourceOf(instance), { M: { a: artIndex(local), w: definition.width, h: definition.height, l: localLayer } });
      },
    },
    /** `renderData`, remembering paint compiled from tween artwork. */
    /** Remember that `shape` is compiled tween paint `base` with page fields added (such as `cameraId`). */
    derive<T extends object>(shape: T, base: object): T {
      const source = compiled.get(base);
      if (source && !source.base) compiled.set(shape, { ...source, base: base as Record<string, unknown> });
      return shape;
    },
    render(shape: Vector) {
      const paint = renderData(shape);
      const source = sourceOf(shape);
      if (source) compiled.set(paint, source);
      return paint;
    },
    /**
     * Copy the compiled data with a marker for each piece of tween paint whose marker
     * rebuilds it exactly after rounding. Returns undefined when no marker qualifies.
     *
     * The stored recipes, artwork and placements are rounded to three more decimals than
     * the export (they feed the tween, so they keep more precision than the paint), when
     * every piece of tween paint still rebuilds exactly; otherwise whichever of that and
     * full precision rebuilds more of it.
     */
    encode<T>(data: T, decimals: number | undefined) {
      if (decimals === undefined) return this.encodeAt(data, undefined, undefined).result;
      const rounded = this.encodeAt(data, decimals, decimals + 3);
      if (!rounded.missed) return rounded.result;
      const exact = this.encodeAt(data, decimals, undefined);
      return exact.markers > rounded.markers ? exact.result : rounded.result;
    },
    encodeAt<T>(data: T, decimals: number | undefined, digits: number | undefined) {
      const placements: TweenPlacementStep[][] = [], placementIds = new Map<string, number>();
      let missed = 0;
      const store = <V>(value: V): V => JSON.parse(JSON.stringify(value, digits === undefined ? undefined
        : (_key, item) => (typeof item === 'number' && !Number.isInteger(item) ? Number(item.toFixed(digits)) : item)));
      // Checked as the page reads them, after JSON.
      const storedTweens = store(tweens), storedArt = store(art);
      const paint = createTweenPaint(storedTweens, placements, storedArt, decimals);
      const markers: TweenMarker[] = [];
      const visit = (value: unknown): unknown => {
        if (!value || typeof value !== 'object') return value;
        if (Array.isArray(value)) return value.map(visit);
        const source = compiled.get(value);
        if (source) {
          let place: number | undefined;
          if (source.steps.length) {
            const json = JSON.stringify(store(source.steps));
            place = placementIds.get(json);
            if (place === undefined) {
              place = placements.length;
              // Checked as the page reads it, after JSON.
              placements.push(JSON.parse(json));
              placementIds.set(json, place);
            }
          }
          const marker: TweenMarker = { $tw: [...source.tag], ...(place === undefined ? {} : { $pl: place }),
            ...(source.refs ? { $in: source.refs.map((tag): Tag => [...tag]) } : {}) };
          if (source.base) {
            const fields = value as Record<string, unknown>, base = source.base;
            if (Object.keys(base).some((key) => base[key] !== undefined && fields[key] !== base[key])) return value;
            for (const key in fields)
              if (fields[key] !== undefined && fields[key] !== base[key]) {
                if (key === '$tw' || key === '$pl') return value;
                marker[key] = fields[key];
              }
          }
          try {
            const expected = JSON.stringify(compactAnimationPaint(value, { decimals, shareArtwork: false }));
            // Camera fields the page can work out from the shape itself.
            if (marker.cameraId !== undefined) {
              const camera: TweenMarker = { ...marker, $cam: 1 };
              delete camera.cameraId;
              delete camera.cameraBounds;
              if (paint.json(camera) === expected) {
                markers.push(camera);
                return camera;
              }
            }
            if (paint.json(marker) === expected) {
              markers.push(marker);
              return marker;
            }
          } catch {
            // A tween the page cannot rebuild keeps its baked paint.
          }
          missed++;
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
      if (!markers.length) return { markers: 0, missed, result: undefined };
      // Keep only the tweens and placements that markers use, numbered in order of use.
      const tweenIds = new Map<number, number>(), placementUse = new Map<number, number>();
      const renumber = (tag: Tag) => {
        if (!tweenIds.has(tag[0])) tweenIds.set(tag[0], tweenIds.size);
        tag[0] = tweenIds.get(tag[0])!;
      };
      for (const marker of markers) {
        renumber(marker.$tw);
        marker.$in?.forEach(renumber);
        if (marker.$pl !== undefined) {
          if (!placementUse.has(marker.$pl)) placementUse.set(marker.$pl, placementUse.size);
          marker.$pl = placementUse.get(marker.$pl)!;
        }
      }
      // Likewise the artwork those placements use.
      const artUse = new Map<number, number>();
      const tweenPlacements = [...placementUse.keys()].map((place) => placements[place].map((step) => {
        const piece = 'n' in step ? step.n : 'g' in step ? step.g : 'M' in step ? step.M : undefined;
        if (!piece) return step;
        if (!artUse.has(piece.a)) artUse.set(piece.a, artUse.size);
        const key = Object.keys(step)[0] as 'n' | 'g' | 'M';
        return { [key]: { ...piece, a: artUse.get(piece.a)! } } as TweenPlacementStep;
      }));
      return { markers: markers.length, missed, result: {
        data: encoded,
        tweens: [...tweenIds.keys()].map((tween) => storedTweens[tween]),
        tweenPlacements,
        tweenArt: [...artUse.keys()].map((index) => storedArt[index]),
      } };
    },
  };
}
