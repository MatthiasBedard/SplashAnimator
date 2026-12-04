import type { Layer, Project, Vector } from './index';

export function graphicFrameAtAge(
  duration: number, mode: 'single' | 'once' | 'loop', firstFrame: number, age: number,
): number {
  const first = Math.min(firstFrame, duration - 1);
  if (mode === 'single') return first;
  if (mode === 'once') return Math.min(first + age, duration - 1);
  return (first + age) % duration;
}

// Preserve the authored destination pose only when the timing edit itself
// breaks a formerly continuous clock. Other mismatches still need validation.
export function needsGraphicBoundaryCut(from: Vector, to: Vector | undefined,
  oldDuration: number, oldAge: number, duration: number, age: number) {
  if (from.kind !== 'symbol' || to?.kind !== 'symbol' || from.id !== to.id ||
      from.symbolId !== to.symbolId || to.symbolPlayback?.keyframeCut) return false;
  const mode = from.symbolPlayback?.mode ?? 'loop';
  if (mode === 'movie' || mode !== (to.symbolPlayback?.mode ?? 'loop')) return false;
  const first = from.symbolPlayback?.firstFrame ?? 0, last = to.symbolPlayback?.firstFrame ?? 0;
  const matches = (length: number, elapsed: number) =>
    graphicFrameAtAge(length, mode, first, elapsed) === Math.min(last, length - 1);
  return matches(oldDuration, oldAge) && !matches(duration, age);
}

/**
 * A library edit can change the phase at which a tween reaches its destination.
 * Keep the authored playback on that key and let the outgoing key drive the gap.
 * During load, only infer the former one-frame clock for zero-offset endpoints.
 */
export function preserveGraphicTweenBoundaries(project: Project, previousDurations?: ReadonlyMap<string, number>): Project {
  if (previousDurations?.size === 0) return project;
  const durations = new Map(project.symbols?.map(symbol => [symbol.id, symbol.timeline?.duration ?? 1]));
  function repairLayers(layers: Layer[]): Layer[] {
    let repaired: Layer[] | undefined;
    for (const [index, layer] of layers.entries()) {
      if (!layer.liveMotionSpans?.some(span => span.symbolContinuity === 'graphics')) continue;
      const keys = new Map(layer.keys.map(key => [key.frame, key]));
      const cuts = new Map<number, Set<string>>();
      for (const span of layer.liveMotionSpans) {
        if (span.symbolContinuity !== 'graphics') continue;
        const start = keys.get(span.start), end = keys.get(span.end);
        if (!start || !end) continue;
        for (const [i, from] of start.shapes.entries()) {
          const to = end.shapes[i];
          if (!from.symbolId) continue;
          const duration = durations.get(from.symbolId);
          const previous = previousDurations ? previousDurations.get(from.symbolId) :
            !(from.symbolPlayback?.firstFrame || to?.symbolPlayback?.firstFrame) ? 1 : undefined;
          const age = span.end - span.start;
          if (duration === undefined || previous === undefined || previous === duration ||
              !needsGraphicBoundaryCut(from, to, previous, age, duration, age)) continue;
          if (!cuts.has(end.frame)) cuts.set(end.frame, new Set());
          cuts.get(end.frame)!.add(to.id);
        }
      }
      if (!cuts.size) continue;
      repaired ??= [...layers];
      repaired[index] = { ...layer, keys: layer.keys.map(key => {
        const ids = cuts.get(key.frame);
        return ids ? { ...key, shapes: key.shapes.map(shape => ids.has(shape.id)
          ? { ...shape, symbolPlayback: { ...(shape.symbolPlayback ?? { mode: 'loop', firstFrame: 0 }), keyframeCut: true } }
          : shape) } : key;
      }) };
    }
    return repaired ?? layers;
  }
  const layers = repairLayers(project.layers);
  let scenes = project.scenes;
  if (scenes) {
    const entries = scenes.entries.map(entry => {
      if (!entry.data) return entry;
      const layers = repairLayers(entry.data.layers);
      return layers === entry.data.layers ? entry : { ...entry, data: { ...entry.data, layers } };
    });
    if (entries.some((entry, i) => entry !== project.scenes!.entries[i])) scenes = { ...scenes, entries };
  }
  return layers === project.layers && scenes === project.scenes ? project : { ...project, layers, ...(scenes && { scenes }) };
}
