import { clone, newProject, symbolLayers, type Project, type SymbolDefinition } from '../../../packages/document/src';

/** An isolated mix for audition and visualizing symbol-local time. */
export function symbolAudioProject(definition: SymbolDefinition, fps: number, assets: Project['assets']): Project | undefined {
  const clips = definition.timeline?.audioClips;
  if (!clips?.length) return;
  const project = newProject(definition.name);
  project.id = definition.id;
  project.schemaVersion = 77;
  project.fps = fps;
  project.duration = definition.timeline!.duration;
  project.layers = symbolLayers(definition).map(({ id, name, visible, locked }) => ({
    id, name, visible, locked, keys: [{ frame: 0, shapes: [] }],
  }));
  project.audioClips = clone(clips);
  const ids = new Set(clips.map(clip => clip.assetId));
  project.assets = clone(assets.filter(asset => ids.has(asset.id)));
  return project;
}
