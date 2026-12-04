import { symbolLayers, type AudioClip, type Layer, type Project, type SymbolDefinition } from '../../document/src';
import { audioClipStopFrame, boundStreamAudioClip, skippedTimelineAudioStarts, timelineClipSamples } from './clip-timing';
import { audioSampleRange, type PcmExposure } from './pcm';

type GraphicTrack = { definition: SymbolDefinition; duration: number; clips: AudioClip[]; children: GraphicPlacement[] };
type GraphicPlacement = { track: GraphicTrack; startFrame: number; endFrame: number; firstFrame: number; loop: boolean };
type GraphicAudioViewport = { first: number; end: number; sampleRate: number; layerIds?: ReadonlySet<string> };
type GraphicPass = { track: GraphicTrack; layerId: string; exposure: PcmExposure };

function graphicGraph(project: Project, signal?: AbortSignal, includeSilent = false) {
  const definitions = new Map(project.symbols?.map(symbol => [symbol.id, symbol]));
  const tracks = new Map<string, GraphicTrack | undefined>();
  const hasAuthoredAudio = project.symbols?.some(symbol => !symbol.buttonStates && symbol.timeline?.audioClips?.length);

  function track(id: string, depth: number): GraphicTrack | undefined {
    if (depth >= 8) return;
    if (tracks.has(id)) return tracks.get(id);
    signal?.throwIfAborted();
    const definition = definitions.get(id);
    const timeline = definition?.timeline;
    tracks.set(id, undefined);
    if (!definition || !timeline || definition.buttonStates) return;

    const { duration } = timeline;
    const layers = symbolLayers(definition);
    const audioClips = timeline.audioClips?.map(clip => boundStreamAudioClip(clip, { layers, duration }));
    const children = layers.flatMap(layer => [...placements(layer, duration, depth + 1)]);
    const skipped = skippedTimelineAudioStarts({ fps: project.fps, duration, audioClips, assets: project.assets });
    const solo = audioClips?.some(clip => clip.solo);
    const clips = (audioClips ?? []).filter(clip => clip.playbackFrames !== 0 && clip.gain && !clip.muted &&
      (!solo || clip.solo) && !skipped.has(clip.id));
    if (!children.length && !clips.length && !(includeSilent && audioClips?.length)) return;
    const result = { definition, duration, clips, children };
    tracks.set(id, result);
    return result;
  }

  function* placements(layer: Layer, duration: number, depth: number): Generator<GraphicPlacement> {
    if (!layer.visible || layer.guideLayer) return;
    for (const [index, key] of layer.keys.entries()) {
      signal?.throwIfAborted();
      const endFrame = Math.min(duration, layer.keys[index + 1]?.frame ?? duration);
      if (endFrame <= key.frame) continue;
      for (const shape of key.shapes) {
        if (shape.kind !== 'symbol') continue;
        const playback = shape.symbolPlayback;
        if (playback?.mode === 'movie' || playback?.mode === 'single') continue;
        const source = track(shape.symbolId!, depth);
        if (source) yield { track: source, startFrame: key.frame, endFrame,
          firstFrame: Math.min(playback?.firstFrame ?? 0, source.duration - 1), loop: playback?.mode !== 'once' };
      }
    }
  }

  return function* (layers: Layer[], duration: number, layerIds?: ReadonlySet<string>) {
    if (!hasAuthoredAudio) return;
    for (const layer of layers) {
      if (layerIds && !layerIds.has(layer.id)) continue;
      for (const placement of placements(layer, duration, 0)) yield { ...placement, layerId: layer.id };
    }
  };
}

function* sceneGraphicPasses(project: Project, signal?: AbortSignal, viewport?: GraphicAudioViewport, distinct = false) {
  const roots = graphicGraph(project, signal)(project.layers, project.duration, viewport?.layerIds);
  yield* graphicPasses(roots, { startFrame: 0, endFrame: project.duration, localFrame: 0 }, signal, viewport, distinct);
}

/** Walk contiguous, advancing spans. A parent wrap restarts child exposure age. */
function* graphicPasses(roots: Iterable<GraphicPlacement & { layerId: string }>, parent: PcmExposure,
  signal?: AbortSignal, viewport?: GraphicAudioViewport, distinct = false, countWork?: () => void): Generator<GraphicPass> {
  const seen = new Map<GraphicTrack, Set<number>>();
  let visits = 0;

  function* descend(placement: GraphicPlacement, exposure: PcmExposure, layerId: string): Generator<GraphicPass> {
    countWork?.();
    if (!distinct && ++visits > 2000000) throw Error('Graphic symbol audio exceeds the scene mix budget.');
    const { track, firstFrame, loop } = placement;
    const { duration } = track;
    const localEnd = exposure.localFrame + exposure.endFrame - exposure.startFrame;
    const entry = Math.max(exposure.localFrame, placement.startFrame);
    const exit = Math.min(localEnd, placement.endFrame);
    if (exit <= entry) return;

    const elapsed = firstFrame + entry - placement.startFrame;
    if (!loop && elapsed >= duration) return;
    let localFrame = elapsed % duration;
    let start = exposure.startFrame + entry - exposure.localFrame;
    const endFrame = exposure.startFrame + exit - exposure.localFrame;
    const firstPassEnd = start + duration - localFrame;
    if (viewport && loop && viewport.first >= firstPassEnd) {
      start = firstPassEnd + Math.floor((viewport.first - firstPassEnd) / duration) * duration;
      localFrame = 0;
    }

    for (; start < endFrame && (!viewport || start < viewport.end);) {
      signal?.throwIfAborted();
      const end = Math.min(endFrame, start + duration - localFrame);
      const pass = { startFrame: start, endFrame: end, localFrame };
      if (!viewport || end > viewport.first) {
        if (!distinct || isNewWindow(track, localFrame, end - start)) {
          countWork?.();
          if (!distinct && ++visits > 2000000) throw Error('Graphic symbol audio exceeds the scene mix budget.');
          yield { track, layerId, exposure: pass };
          for (const child of track.children) yield* descend(child, pass, layerId);
        }
      }
      // A complete cycle already covers every later source window in this placement.
      if (!loop || (distinct && end - start === duration)) break;
      localFrame = 0;
      start = end;
    }
  }

  function isNewWindow(track: GraphicTrack, first: number, length: number) {
    let windows = seen.get(track);
    if (!windows) seen.set(track, windows = new Set());
    if (windows.has(track.duration) || windows.has(first * (track.duration + 1) + length)) return false;
    windows.add(first * (track.duration + 1) + length);
    return true;
  }

  for (const placement of roots) yield* descend(placement, parent, placement.layerId);
}

/** Reuse a symbol's Graphic topology for every advancing pass of its Movie Clip clock. */
export function createMovieGraphicAudio(project: Project, signal?: AbortSignal) {
  const roots = graphicGraph(project, signal);
  const cache = new Map<string, (GraphicPlacement & { layerId: string })[]>();

  function placements(symbol: SymbolDefinition) {
    let result = cache.get(symbol.id);
    if (!result) {
      result = [...roots(symbolLayers(symbol), symbol.timeline?.duration ?? 1)];
      cache.set(symbol.id, result);
    }
    return result;
  }

  return {
    hasAudio: (symbol: SymbolDefinition) => placements(symbol).length > 0,
    passes: (symbol: SymbolDefinition, exposure: PcmExposure, count: () => void) =>
      graphicPasses(placements(symbol), exposure, signal, undefined, false, count),
  };
}

export function hasSceneGraphicAudio(project: Project): boolean {
  return !graphicGraph(project, undefined, true)(project.layers, project.duration).next().done;
}

/** Authored clips needed by a soundtrack, without enumerating repeated placements. */
export function sceneSoundtrackClips(project: Project) {
  const referenced = new Set(project.audioClips);
  if (!project.audioClips?.some(clip => clip.solo)) {
    for (const { track, exposure } of sceneGraphicPasses(project, undefined, undefined, true)) {
      const end = exposure.localFrame + exposure.endFrame - exposure.startFrame;
      for (const clip of track.clips) {
        if (clip.startFrame >= end || (isFiniteEvent(clip) && clip.startFrame < exposure.localFrame)) continue;
        referenced.add(clip);
      }
    }
  }
  return [...referenced];
}

export function sceneSoundtrackAssets(project: Project) {
  const ids = new Set(sceneSoundtrackClips(project).map(clip => clip.assetId));
  return project.assets.filter(asset => ids.has(asset.id));
}

/** The placement belongs to a scene layer and the clip retains its symbol layer. */
export type SymbolAudioCue = { clip: AudioClip; exposure: PcmExposure; symbolName: string };
export type LayerSymbolAudioCue = SymbolAudioCue & { layerId: string };
export type GraphicCue = LayerSymbolAudioCue;

export function graphicClipSamples({ clip, exposure }: Pick<SymbolAudioCue, 'clip' | 'exposure'>, audio: { frames: number; sampleRate: number },
  fps: number, sampleRate: number) {
  const shifted = clip.startFrame + exposure.startFrame - exposure.localFrame;
  const timing = timelineClipSamples({ ...clip, startFrame: shifted }, audio,
    { fps, duration: exposure.endFrame }, sampleRate);
  return { phaseStart: timing.phaseStart, start: Math.max(timing.start, Math.round(exposure.startFrame * sampleRate / fps)),
    end: Math.min(timing.end, Math.round(exposure.endFrame * sampleRate / fps)), passSamples: timing.passSamples };
}

/** An Event starts only when its frame is visited. A Stop applies only if this
 * placement subsequently reaches it. Neither a wrap nor removal stops a voice. */
export function symbolSoundTrigger(clip: AudioClip, exposure: PcmExposure,
  visitedEnd = exposure.localFrame + exposure.endFrame - exposure.startFrame): AudioClip | undefined {
  if (clip.startFrame < exposure.localFrame || clip.startFrame >= exposure.localFrame + exposure.endFrame - exposure.startFrame) return;
  const stop = audioClipStopFrame(clip);
  return { ...clip, startFrame: clip.startFrame + exposure.startFrame - exposure.localFrame,
    playbackFrames: stop !== undefined && stop < visitedEnd ? clip.playbackFrames : undefined };
}

export function isFiniteEvent(clip: AudioClip) {
  return clip.startMode === 'event' && !clip.loopToEnd;
}

/** Synchronized sound from graphic instances on the containing scene's authored layers. */
export function planSceneGraphicAudio(project: Project, signal?: AbortSignal, viewport?: GraphicAudioViewport) {
  const result: GraphicCue[] = [];
  const assets = viewport && new Map(project.assets.map(asset => [asset.id, asset.audio]));
  const range = viewport && audioSampleRange(viewport.first, viewport.end, project.fps, viewport.sampleRate);
  let visits = 0;
  // An Event triggered before the viewport can still be audible inside it.
  let lookback = 0;
  if (viewport && assets) for (const symbol of project.symbols ?? []) for (const clip of symbol.timeline?.audioClips ?? []) {
    const audio = assets.get(clip.assetId);
    if (isFiniteEvent(clip) && audio) {
      const { passSamples } = timelineClipSamples(clip, audio, project, viewport.sampleRate);
      lookback = Math.max(lookback, Math.ceil(passSamples * (clip.repeatCount ?? 1) * project.fps / viewport.sampleRate) + 1);
    }
  }
  const search = viewport && lookback ? { ...viewport, first: Math.max(0, viewport.first - lookback) } : viewport;
  for (const { track, layerId, exposure } of sceneGraphicPasses(project, signal, search)) {
    for (const clip of track.clips) {
      if (++visits > 2000000) throw Error('Graphic symbol audio exceeds the scene mix budget.');
      if (clip.startFrame >= exposure.localFrame + exposure.endFrame - exposure.startFrame) continue;
      let cue: GraphicCue = { clip, exposure, symbolName: track.definition.name, layerId };
      if (isFiniteEvent(clip)) {
        const trigger = symbolSoundTrigger(clip, exposure);
        if (!trigger) continue;
        cue = { ...cue, clip: trigger, exposure: { startFrame: 0, localFrame: 0, endFrame: project.duration } };
      }
      if (viewport && range && assets) {
        const audio = assets.get(clip.assetId);
        if (!audio) continue;
        const timing = graphicClipSamples(cue, audio, project.fps, viewport.sampleRate);
        if (timing.end <= timing.start || timing.start >= range.end || timing.end <= range.start) continue;
      }
      if (result.length >= 10000) throw Error('Graphic symbol audio exceeds the scene mix budget.');
      result.push(cue);
    }
  }
  return result;
}
