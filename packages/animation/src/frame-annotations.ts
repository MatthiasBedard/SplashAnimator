import { hasAnnotationKey } from '../../document/src/frame-annotation-owner';
import type { Project } from '../../document/src';

type Position = { frame: number; layerId?: string };
type AnnotationTables = Pick<Project, 'frameLabels' | 'frameScripts' | 'frameComments'>;

export function mapFrameAnnotations(
  source: AnnotationTables, output: AnnotationTables, map: (entry: Position) => Position | null,
) {
  function mapped<T extends Position>(entries: T[] | undefined, kind: string, perLayer = false) {
    const positions = new Set<string | number>();
    return (entries ?? []).flatMap(entry => {
      const position = map(entry);
      if (!position) return [];
      const key = perLayer ? JSON.stringify([position.frame, position.layerId]) : position.frame;
      if (positions.has(key))
        throw Error(`The destination already has a frame ${kind}. Choose a different frame.`);
      positions.add(key);
      return [{ ...entry, ...position }];
    }).sort((a, b) => a.frame - b.frame);
  }
  const labels = mapped(source.frameLabels, 'label');
  const scripts = mapped(source.frameScripts, 'script');
  const comments = mapped(source.frameComments, 'comment', true);
  publishFrameAnnotations(output, { frameLabels: labels, frameScripts: scripts, frameComments: comments });
}

export function publishFrameAnnotations(output: AnnotationTables, prepared: AnnotationTables) {
  if (prepared.frameLabels?.length) output.frameLabels = prepared.frameLabels;
  else delete output.frameLabels;
  if (prepared.frameScripts?.length) output.frameScripts = prepared.frameScripts;
  else delete output.frameScripts;
  if (prepared.frameComments?.length) output.frameComments = prepared.frameComments;
  else delete output.frameComments;
}

/** Apply the same time mapping used to place keys, before publishing the edit. */
export function retimeFrameAnnotations(
  source: Project, output: Project, times: ReadonlyMap<string, (frame: number) => number | undefined>,
) {
  if (!source.frameLabels?.length && !source.frameScripts?.length && !source.frameComments?.length) return;
  const before = new Map(source.layers.map(layer => [layer.id, layer]));
  const after = new Map(output.layers.map(layer => [layer.id, layer]));
  mapFrameAnnotations(source, output, entry => {
    if (entry.layerId === undefined) return entry;
    const time = times.get(entry.layerId), owner = before.get(entry.layerId);
    if (!time || !owner || !hasAnnotationKey(owner, entry.frame)) return entry;
    const frame = time(entry.frame), destination = after.get(entry.layerId);
    if (frame === undefined || !destination || !hasAnnotationKey(destination, frame))
      throw Error('This time edit would discard a keyframe annotation.');
    return { ...entry, frame };
  });
}

export function moveFrameAnnotations(
  source: AnnotationTables & Pick<Project, 'layers'>,
  output: AnnotationTables, mappings: readonly { sourceId: string; targetId: string }[],
  start: number, end: number, at: number,
) {
  if (!source.frameLabels?.length && !source.frameScripts?.length && !source.frameComments?.length) return;
  const routes = new Map(mappings.map(({ sourceId, targetId }) => [sourceId, targetId]));
  const layers = new Map(source.layers.map(layer => [layer.id, layer]));
  mapFrameAnnotations(source, output, entry => {
    if (entry.layerId === undefined || entry.frame < start || entry.frame > end) return entry;
    const target = routes.get(entry.layerId), layer = layers.get(entry.layerId);
    if (target === undefined || !layer || !hasAnnotationKey(layer, entry.frame)) return entry;
    return { frame: entry.frame + at - start, layerId: target };
  });
}
