import type { AudioClip, Project, SymbolDefinition } from '../../document/src';
import { skippedTimelineAudioStarts, timelineClipSamples } from './clip-timing';
import { audioSampleRange, type PcmExposure } from './pcm';

type GraphicPlacement = {
  definition: SymbolDefinition;
  layerId: string;
  startFrame: number;
  endFrame: number;
  firstFrame: number;
  loop: boolean;
};

function* graphicPlacements(project: Project, layerIds?: ReadonlySet<string>): Generator<GraphicPlacement> {
  const definitions = new Map(project.symbols?.filter(symbol =>
    !symbol.buttonStates && symbol.timeline?.audioClips?.length).map(symbol => [symbol.id, symbol]));
  if (!definitions.size) return;
  for (const layer of project.layers) {
    if (!layer.visible || layer.guideLayer || (layerIds && !layerIds.has(layer.id))) continue;
    for (const [index, key] of layer.keys.entries()) {
      const endFrame = Math.min(project.duration, layer.keys[index + 1]?.frame ?? project.duration);
      if (endFrame <= key.frame) continue;
      for (const shape of key.shapes) {
        if (shape.kind !== 'symbol') continue;
        const playback = shape.symbolPlayback;
        if (playback?.mode === 'movie' || playback?.mode === 'single') continue;
        const definition = definitions.get(shape.symbolId!);
        if (definition) yield { definition, layerId: layer.id, startFrame: key.frame, endFrame,
          firstFrame: Math.min(playback?.firstFrame ?? 0, definition.timeline!.duration - 1),
          loop: playback?.mode !== 'once' };
      }
    }
  }
}

function* graphicSoundSources(project: Project, signal?: AbortSignal, layerIds?: ReadonlySet<string>) {
  const eligible = new Map<string, readonly AudioClip[]>();
  for (const placement of graphicPlacements(project, layerIds)) {
    signal?.throwIfAborted();
    const { definition } = placement;
    const { duration, audioClips } = definition.timeline!;
    let clips = eligible.get(definition.id);
    if (!clips) {
      const skipped = skippedTimelineAudioStarts({ fps: project.fps, duration, audioClips, assets: project.assets });
      const solo = audioClips!.some(clip => clip.solo);
      clips = audioClips!.filter(clip => clip.gain && !clip.muted && (!solo || clip.solo) && !skipped.has(clip.id));
      eligible.set(definition.id, clips);
    }
    if (clips.length) yield { ...placement, duration, clips };
  }
}

export function hasSceneGraphicAudio(project: Project): boolean {
  return !graphicPlacements(project).next().done;
}

/** Authored clips needed by a soundtrack, without enumerating repeated placements. */
export function sceneSoundtrackClips(project: Project) {
  const referenced = new Set(project.audioClips);
  if (!project.audioClips?.some(clip => clip.solo)) {
    const furthest = new Map<string, number>();
    for (const { definition, clips, duration, firstFrame, startFrame, endFrame } of graphicSoundSources(project)) {
      const end = Math.min(duration, firstFrame + endFrame - startFrame);
      const previous = furthest.get(definition.id) ?? 0;
      if (end <= previous) continue;
      furthest.set(definition.id, end);
      for (const clip of clips) if (clip.startFrame < end) referenced.add(clip);
    }
  }
  return [...referenced];
}

export function sceneSoundtrackAssets(project: Project) {
  const ids = new Set(sceneSoundtrackClips(project).map(clip => clip.assetId));
  return project.assets.filter(asset => ids.has(asset.id));
}

type GraphicAudioViewport = { first: number; end: number; sampleRate: number; layerIds?: ReadonlySet<string> };
/** The placement belongs to a scene layer and the clip retains its symbol layer. */
export type GraphicCue = { clip: AudioClip; exposure: PcmExposure; symbolName: string; layerId: string };

export function graphicClipSamples({ clip, exposure }: GraphicCue, audio: { frames: number; sampleRate: number },
  fps: number, sampleRate: number) {
  const shifted = clip.startFrame + exposure.startFrame - exposure.localFrame;
  const timing = timelineClipSamples({ ...clip, startFrame: shifted }, audio,
    { fps, duration: exposure.endFrame }, sampleRate);
  return { phaseStart: timing.start, start: Math.max(timing.start, Math.round(exposure.startFrame * sampleRate / fps)),
    end: Math.min(timing.end, Math.round(exposure.endFrame * sampleRate / fps)), passSamples: timing.passSamples };
}

/** Synchronized sound from graphic instances on the containing scene's authored layers. */
export function planSceneGraphicAudio(project: Project, signal?: AbortSignal, viewport?: GraphicAudioViewport) {
  const result: GraphicCue[] = [];
  const assets = viewport && new Map(project.assets.map(asset => [asset.id, asset.audio]));
  const range = viewport && audioSampleRange(viewport.first, viewport.end, project.fps, viewport.sampleRate);
  let visits = 0;
  for (const { definition, layerId, startFrame, endFrame, firstFrame, loop, duration, clips } of graphicSoundSources(project, signal, viewport?.layerIds)) {
    if (viewport && (startFrame >= viewport.end || endFrame <= viewport.first)) continue;
    let localFrame = firstFrame;
    let start = startFrame;
    const firstPassEnd = startFrame + duration - firstFrame;
    if (viewport && loop && viewport.first >= firstPassEnd) {
      start = firstPassEnd + Math.floor((viewport.first - firstPassEnd) / duration) * duration;
      localFrame = 0;
    }
    for (; start < endFrame && (!viewport || start < viewport.end);) {
      const end = Math.min(endFrame, start + duration - localFrame);
      for (const clip of clips) {
        if (++visits > 2000000) throw Error('Graphic symbol audio exceeds the scene mix budget.');
        if (clip.startFrame >= localFrame + end - start) continue;
        const cue = { clip, exposure: { startFrame: start, endFrame: end, localFrame }, symbolName: definition.name, layerId };
        if (viewport && range && assets) {
          const audio = assets.get(clip.assetId);
          if (!audio) continue;
          const timing = graphicClipSamples(cue, audio, project.fps, viewport.sampleRate);
          if (timing.end <= timing.start || timing.start >= range.end || timing.end <= range.start) continue;
        }
        if (result.length >= 10000) throw Error('Graphic symbol audio exceeds the scene mix budget.');
        result.push(cue);
      }
      if (!loop) break;
      localFrame = 0;
      start = end;
    }
  }
  return result;
}
