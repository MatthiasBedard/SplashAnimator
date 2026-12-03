import { symbolLayers, type AudioClip, type Layer, type Project } from '../../document/src';

function visibleClips<T extends AudioClip>(clips: T[] | undefined, layers: Layer[]): T[] | undefined {
  if (!clips?.length) return clips;
  const hidden = new Set(layers.filter(layer => !layer.visible).map(layer => layer.id));
  const visible = (clip: T) => clip.layerId === undefined || !hidden.has(clip.layerId);
  return hidden.size && !clips.every(visible) ? clips.filter(visible) : clips;
}

/** Editor playback resolves visibility within the timeline that owns each keyframe. */
export function visibleLayerAudio(project: Project): Project {
  const audioClips = visibleClips(project.audioClips, project.layers);
  const symbols = project.symbols?.map(symbol => {
    const timeline = symbol.timeline;
    if (!timeline?.audioClips?.length) return symbol;
    const clips = visibleClips(timeline.audioClips, symbolLayers(symbol));
    return clips === timeline.audioClips ? symbol : { ...symbol, timeline: { ...timeline, audioClips: clips } };
  });
  if (audioClips === project.audioClips && !symbols?.some((symbol, i) => symbol !== project.symbols![i])) return project;
  return { ...project, audioClips, symbols };
}
