import { graphicFrameAtAge } from '../../document/src/graphic-clock';
import type { Keyframe, Layer, LiveMotionSpan, Project, Vector } from '@splash/document';

type Owner = Pick<Project, 'layers' | 'symbols'>;
const shapeTween = (span: LiveMotionSpan) => !!(span.options?.nodes || span.options?.primitives);

/** Pair the artwork of two keys item by item, as Flash pairs the instances of a
 * classic tween. Returns the renames that give `to` the identities of `from`,
 * or nothing when the keys already match or hold different artwork. */
function matchingIdentities(from: readonly Vector[], to: readonly Vector[]) {
  if (!from.length || from.length !== to.length) return;
  const renames = new Map<string, string>();
  const pair = (next: string, previous: string) => {
    const prior = renames.get(next);
    if (prior !== undefined) return prior === previous;
    renames.set(next, previous);
    return true;
  };
  for (const [index, a] of from.entries()) {
    const b = to[index];
    if (a.kind !== b.kind || a.symbolId !== b.symbolId || (a.groups?.length ?? 0) !== (b.groups?.length ?? 0) ||
        !pair(b.id, a.id) || a.groups?.some((group, member) => !pair(b.groups![member], group)))
      return;
  }
  for (const [next, previous] of renames) if (next === previous) renames.delete(next);
  // Every identity of `to` is renamed or already equal, so the result is unique as `from` is.
  return renames.size ? renames : undefined;
}

function renameStrings<T>(value: T, renames: ReadonlyMap<string, string>): T {
  if (typeof value === 'string') return (renames.get(value) ?? value) as T;
  if (Array.isArray(value)) return value.map(item => renameStrings(item, renames)) as T;
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, renameStrings(item, renames)])) as T;
  return value;
}

/** Give `to` the artwork identities of `from`, including the recipes and guide
 * links that name `to`'s artwork. */
function adoptKeyIdentities(project: Owner, layer: Layer, from: Keyframe, to: Keyframe) {
  const renames = matchingIdentities(from.shapes, to.shapes);
  if (!renames) return false;
  for (const shape of to.shapes) {
    shape.id = renames.get(shape.id) ?? shape.id;
    if (shape.groups) shape.groups = shape.groups.map(group => renames.get(group) ?? group);
  }
  if (layer.liveMotionSpans)
    layer.liveMotionSpans = layer.liveMotionSpans.map(span =>
      span.start === to.frame || span.end === to.frame ? renameStrings(span, renames) : span);
  const guided = (span: LiveMotionSpan) => span.guide?.layerId === layer.id && span.guide.frame === to.frame;
  for (const track of project.layers)
    if (track.liveMotionSpans?.some(guided))
      track.liveMotionSpans = track.liveMotionSpans.map(span => guided(span)
        ? { ...span, guide: { ...span.guide!, shapeId: renames.get(span.guide!.shapeId) ?? span.guide!.shapeId } }
        : span);
  return true;
}

/** A graphic tween that now reaches a key authored elsewhere plays its start
 * clock up to that key, where the key's own playback takes over, as in Flash. */
function cutGraphicClocks(project: Owner, span: LiveMotionSpan, from: Keyframe, to: Keyframe) {
  if (span.symbolContinuity !== 'graphics' || from.shapes.length !== to.shapes.length) return;
  for (const [index, a] of from.shapes.entries()) {
    const b = to.shapes[index];
    if (a.kind !== 'symbol' || b.kind !== 'symbol' || a.symbolId !== b.symbolId || b.symbolPlayback?.keyframeCut) continue;
    const definition = project.symbols?.find(symbol => symbol.id === a.symbolId);
    const first = a.symbolPlayback ?? { mode: 'loop' as const, firstFrame: 0 };
    const last = b.symbolPlayback ?? { mode: 'loop' as const, firstFrame: 0 };
    if (!definition || definition.buttonStates || first.mode === 'movie' || last.mode === 'movie') continue;
    const duration = definition.timeline?.duration ?? 1;
    if (first.mode === last.mode &&
        graphicFrameAtAge(duration, first.mode, first.firstFrame, span.end - span.start) === Math.min(last.firstFrame, duration - 1))
      continue;
    b.symbolPlayback = { ...last, keyframeCut: true };
  }
}

/** After keys land on a layer, a motion tween that reaches one of them keeps
 * its instances: the landed key takes the tween's identities, and the renames
 * carry along the tweens that continue from it. Keys the edit did not reach
 * keep their identities. */
export function adoptTweenIdentities(project: Owner, layer: Layer, touched: Iterable<number>) {
  const frames = new Set(touched);
  if (!frames.size) return;
  const ranges = [...(layer.liveMotionSpans ?? [])].sort((a, b) => a.start - b.start).map(({ start, end }) => ({ start, end }));
  for (const { start, end } of ranges) {
    if (!frames.has(start) && !frames.has(end)) continue;
    const first = layer.keys.find(key => key.frame === start), last = layer.keys.find(key => key.frame === end);
    const span = () => layer.liveMotionSpans?.find(item => item.start === start && item.end === end);
    if (!first || !last || !span() || shapeTween(span()!)) continue;
    if (adoptKeyIdentities(project, layer, first, last)) frames.add(end);
    cutGraphicClocks(project, span()!, first, last);
  }
}
