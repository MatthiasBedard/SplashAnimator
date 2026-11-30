import { frameAnnotationKeyLayer } from '../../document/src/frame-annotation-owner';
import type { Project } from '../../document/src';

type Position = { frame: number; layerId?: string };
type AnnotationTables = Pick<Project, 'frameLabels' | 'frameScripts'>;

export function mapFrameAnnotations(
  source: AnnotationTables, output: AnnotationTables, map: (entry: Position) => Position | null,
) {
  function mapped<T extends Position>(entries: T[] | undefined, kind: string) {
    const positions = new Set<number>();
    return (entries ?? []).flatMap(entry => {
      const position = map(entry);
      if (!position) return [];
      if (positions.has(position.frame))
        throw Error(`The destination already has a frame ${kind}. Choose a different frame.`);
      positions.add(position.frame);
      return [{ ...entry, ...position }];
    }).sort((a, b) => a.frame - b.frame);
  }
  const labels = mapped(source.frameLabels, 'label');
  const scripts = mapped(source.frameScripts, 'script');
  publishFrameAnnotations(output, { frameLabels: labels, frameScripts: scripts });
}

export function publishFrameAnnotations(output: AnnotationTables, prepared: AnnotationTables) {
  if (prepared.frameLabels?.length) output.frameLabels = prepared.frameLabels;
  else delete output.frameLabels;
  if (prepared.frameScripts?.length) output.frameScripts = prepared.frameScripts;
  else delete output.frameScripts;
}

export function moveFrameAnnotations(
  source: Project, output: AnnotationTables, mappings: readonly { sourceId: string; targetId: string }[],
  start: number, end: number, at: number,
) {
  if (!source.frameLabels?.length && !source.frameScripts?.length) return;
  const routes = new Map(mappings.map(({ sourceId, targetId }) => [sourceId, targetId]));
  mapFrameAnnotations(source, output, entry => {
    if (entry.frame < start || entry.frame > end) return entry;
    const layer = frameAnnotationKeyLayer(source.layers, entry);
    const target = layer && routes.get(layer.id);
    return target === undefined ? entry : { frame: entry.frame + at - start, layerId: target };
  });
}
