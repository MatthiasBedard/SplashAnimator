import { compileMovieClockPlan, type ClockTimeline } from '../../animation/src/movie-clock-plan';
import { createMovieTreeRuntime } from '../../animation/src/movie-tree-clock';
import { createMovieClock } from '../../animation/src/movie-clock';
import { movieLayerView, symbolLayers, type AudioClip, type Project, type SymbolDefinition, type Vector } from '../../document/src';
import { audioClipStopFrame, boundStreamAudioClip, skippedTimelineAudioStarts, timelinePlaybackSampleRate } from './clip-timing';
import { createMovieGraphicAudio, graphicClipSamples, isFiniteEvent, symbolSoundTrigger, sceneSoundtrackClips, type LayerSymbolAudioCue } from './graphic-symbol-audio';
import { audioSampleRange, type PcmExposure } from './pcm';

export function hasPlacedMovieAudio(project: Project) {
  return findPlacedMovieAudio(project, createMovieGraphicAudio(project));
}

function findPlacedMovieAudio(project: Project, graphics: ReturnType<typeof createMovieGraphicAudio>) {
  if (project.audioClips?.some(clip => clip.solo)) return false;
  const definitions = new Map(project.symbols?.map(symbol => [symbol.id, symbol]));
  const audible = new Set(project.symbols?.filter(symbol => !symbol.buttonStates &&
    symbol.timeline?.audioClips?.some(clip => clip.gain && !clip.muted)).map(symbol => symbol.id));
  const visited = new Set<string>();
  function usesMovieAudio(shape: Vector): boolean {
    if (shape.kind !== 'symbol' || !shape.symbolId) return false;
    const definition = definitions.get(shape.symbolId);
    if (!definition || definition.buttonStates) return false;
    if (shape.symbolPlayback?.mode === 'movie' &&
        (audible.has(shape.symbolId) || graphics.hasAudio(definition))) return true;
    if (visited.has(shape.symbolId)) return false;
    visited.add(shape.symbolId);
    return symbolLayers(definition).some(layer =>
      layer.visible && layer.keys.some(key => key.shapes.some(usesMovieAudio)));
  }
  return audible.size > 0 && project.layers.some(layer => layer.visible && !layer.guideLayer &&
    layer.keys.some(key => key.shapes.some(usesMovieAudio)));
}

/** Authored sources for a deterministic scene export, including independent movie clocks. */
export function offlineSceneSoundtrack(project: Project, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const audioClips = [...sceneSoundtrackClips(project),
    ...new Set(planMovieSoundtrack(project, signal).map(cue => cue.clip))];
  return { assets: project.assets, audioClips };
}

type MovieAudioTrack = { clips: AudioClip[]; symbol: SymbolDefinition; hasGraphics: boolean };
type MovieAudioPass = MovieAudioTrack & { origin: number; exposure: PcmExposure; layerId: string };
export type MovieAudioCue = LayerSymbolAudioCue;

export function movieSoundtrackCuesInRange(project: Pick<Project, 'assets' | 'fps'>, cues: MovieAudioCue[],
  first: number, end: number, sampleRate: number) {
  if (!cues.length || end <= first) return [];
  const assets = new Map(project.assets.map(asset => [asset.id, asset.audio]));
  const range = audioSampleRange(first, end, project.fps, sampleRate);
  return cues.filter(cue => {
    if (cue.exposure.startFrame >= end || cue.exposure.endFrame <= first) return false;
    const audio = assets.get(cue.clip.assetId);
    if (!audio) return false;
    const timing = graphicClipSamples(cue, audio, project.fps, sampleRate);
    return timing.end > timing.start && timing.start < range.end && timing.end > range.start;
  });
}

/** Follow the same independent clocks as rendered movies over one complete scene pass. */
export function planMovieSoundtrack(source: Project, signal?: AbortSignal, layerId?: string) {
  return planMovieAudio(source, signal, layerId).cues;
}

/** Collect triggers on frames the Movie Clip clock actually visits, alongside its synchronized mix. */
export function planMovieSoundtrackWithEvents(source: Project, signal?: AbortSignal, dynamicStarts = false) {
  return planMovieAudio(source, signal, undefined, undefined, { dynamicStarts });
}

export function movieLoopSampleRate(project: Project, baseRate: number) {
  return timelinePlaybackSampleRate({ assets: project.assets, audioClips: [
    ...(project.audioClips ?? []), ...(project.symbols ?? []).flatMap(symbol => symbol.timeline?.audioClips ?? []),
  ] }, baseRate);
}

export function planLoopingMovieSoundtrack(source: Project, sampleRate: number, signal?: AbortSignal,
  independent?: { dynamicStarts: boolean }) {
  const plan = findLoopingMovieSoundtrack(source, sampleRate, signal, independent);
  if (!plan) throw Error('Could not prepare a repeating Movie Clip soundtrack. Use Play once with Movie Clip audio.');
  return plan;
}

/** Ordinary timeline playback can use the scene pass when there is no repeating movie mix. */
export function findLoopingMovieSoundtrack(source: Project, sampleRate: number, signal?: AbortSignal,
  independent?: { dynamicStarts: boolean }) {
  const { cues, events, loopStart, endFrame } = planMovieAudio(source, signal, undefined, sampleRate, independent);
  if (loopStart === undefined || (!cues.length && !events.length)) return;
  return { cues, events, startFrame: loopStart, endFrame };
}

function planMovieAudio(source: Project, signal?: AbortSignal, layerId?: string, loopRate?: number,
  independent?: { dynamicStarts: boolean }) {
  const result: MovieAudioCue[] = [];
  const events: AudioClip[] = [];
  signal?.throwIfAborted();
  const project = layerId === undefined ? source : { ...source, layers: source.layers.filter(layer => layer.id === layerId) };
  const graphics = createMovieGraphicAudio(project, signal);
  if (!findPlacedMovieAudio(project, graphics)) return { cues: result, events, endFrame: project.duration, loopStart: undefined };

  const plan = compileMovieClockPlan(movieLayerView(project), undefined, { excludeButtonStates: true });
  const eligible = new Map<string, MovieAudioTrack>();
  const liveStart = (clip: AudioClip) => !!independent?.dynamicStarts && clip.startMode === 'if-idle' && !clip.loopToEnd;
  const separates = (clip: AudioClip) => !!independent && !clip.loopToEnd && (clip.startMode === 'event' || liveStart(clip));
  for (const symbol of project.symbols ?? []) {
    signal?.throwIfAborted();
    if (!plan.definitions[symbol.id] || !symbol.timeline) continue;
    const { duration } = symbol.timeline;
    const layers = symbolLayers(symbol);
    const audioClips = (symbol.timeline.audioClips ?? []).map(clip => boundStreamAudioClip(clip, { layers, duration }));
    const skipped = skippedTimelineAudioStarts({ fps: project.fps, duration, audioClips, assets: project.assets });
    const solo = audioClips.some(clip => clip.solo);
    const clips = audioClips.filter(clip => clip.playbackFrames !== 0 && clip.gain && !clip.muted &&
      (!solo || clip.solo) && (liveStart(clip) || !skipped.has(clip.id)));
    const hasGraphics = graphics.hasAudio(symbol);
    if (clips.length || hasGraphics) eligible.set(symbol.id, { symbol, clips, hasGraphics });
  }

  for (const timeline of [plan, ...Object.values(plan.definitions)])
    timeline.layers = timeline.layers.filter(layer => layer.visible && layer.keys.some(key => key.shapes.length));
  // Sampling may scan all the keys for an active clock when checking reentry.
  const clockWork = (timeline: ClockTimeline) => timeline.layers.reduce((sum, layer) => sum + layer.keys.length, 1);
  const rootWork = clockWork(plan);
  const childWork = new Map(Object.entries(plan.definitions).map(([id, timeline]) => [id, clockWork(timeline)]));
  const runtime = createMovieTreeRuntime(plan, createMovieClock, sample);
  const playing = new Map<string, MovieAudioPass>();
  let frame = 0, visits = 0, loopStart: number | undefined;
  let soundtrackEnd = Infinity;
  const boundaryStates = new Map<string, number>();
  let boundary: [string, number][] | undefined;
  const count = (work = 1) => {
    visits += work;
    if (visits > 2000000) throw Error('Movie Clip audio exceeds the scene mix budget.');
  };
  function addClips(clips: AudioClip[], exposure: PcmExposure, symbolName: string, layerId: string, visitedEnd?: number) {
    const end = exposure.localFrame + exposure.endFrame - exposure.startFrame;
    for (const clip of clips) {
      count();
      if (clip.startFrame >= end) continue;
      if (result.length + events.length >= 10000) throw Error('Movie Clip audio exceeds the scene mix budget.');
      const independentStart = visitedEnd !== undefined && separates(clip);
      if (isFiniteEvent(clip) || independentStart) {
        const trigger = symbolSoundTrigger(clip, exposure, visitedEnd);
        if (!trigger) continue;
        if (independent) events.push(trigger);
        else result.push({ clip: trigger, symbolName, layerId, exposure: {
          startFrame: 0, localFrame: 0, endFrame: exposure.endFrame,
        } });
      } else {
        result.push({ clip, exposure, symbolName, layerId });
      }
    }
  }
  function finish({ clips, exposure, symbol, layerId, hasGraphics }: MovieAudioPass) {
    const endFrame = Math.min(soundtrackEnd, exposure.endFrame);
    if (exposure.startFrame >= endFrame) return;
    const bounded = { ...exposure, endFrame };
    const traversedEnd = loopStart === undefined ? endFrame : exposure.endFrame;
    const visitedEnd = exposure.localFrame + traversedEnd - exposure.startFrame;
    addClips(clips, bounded, symbol.name, layerId, visitedEnd);
    if (hasGraphics) {
      for (const pass of graphics.passes(symbol, bounded, count))
        addClips(pass.track.clips, pass.exposure, pass.track.definition.name, layerId);
    }
  }
  function sample(identity: string, symbolId: string, localFrame: number, origin: number, layerId: string) {
    count(childWork.get(symbolId));
    boundary?.push([identity, localFrame]);
    const track = eligible.get(symbolId);
    if (!track) return;
    const previous = playing.get(identity);
    if (previous) {
      const age = frame - previous.exposure.startFrame;
      if (previous.origin === origin && previous.exposure.localFrame + age === localFrame) {
        previous.exposure.endFrame = frame + 1;
        return;
      }
      finish(previous);
      playing.delete(identity);
    }
    if (frame >= soundtrackEnd) return;
    playing.set(identity, { ...track, origin, layerId, exposure: { startFrame: frame, endFrame: frame + 1, localFrame } });
  }
  // Match complete Movie Clip state at scene boundaries. Including every
  // visible clock preserves the phase and lifetime of audible descendants.
  const limit = loopRate === undefined ? project.duration : Math.min(20000, Math.ceil(120 * project.fps));
  for (; frame < limit || (loopRate !== undefined && frame === limit); frame++) {
    signal?.throwIfAborted();
    count(rootWork);
    const sceneFrame = frame % project.duration;
    boundary = loopRate !== undefined && sceneFrame === 0 ? [] : undefined;
    runtime.sample(sceneFrame, frame / project.fps, frame);
    if (boundary && loopRate !== undefined) {
      const key = JSON.stringify(boundary);
      const first = boundaryStates.get(key);
      if (first === undefined) boundaryStates.set(key, frame);
      else {
        const samples = (frame - first) * loopRate / project.fps;
        // Repeat only on the same sample grid, so rounding cannot drift at seams.
        if (Math.abs(Math.round(samples) - samples) < 1e-7) {
          loopStart = first;
          break;
        }
      }
    }
    finishMissingPasses();
  }
  function finishMissingPasses() {
    for (const [identity, pass] of playing) {
      if (pass.exposure.endFrame > frame) continue;
      finish(pass);
      playing.delete(identity);
    }
  }
  soundtrackEnd = frame;
  if (loopStart !== undefined && independent) {
    // Observe an authored Stop after the seam only while the original
    // instance still traverses the same local frame sequence.
    let lastStop = frame;
    for (const [identity, pass] of playing) {
      const { exposure, clips } = pass;
      const shift = exposure.startFrame - exposure.localFrame;
      const pending = clips.reduce((latest, clip) => {
        count();
        const stop = audioClipStopFrame(clip);
        return separates(clip) && stop !== undefined && clip.startFrame >= exposure.localFrame &&
          clip.startFrame + shift < soundtrackEnd ? Math.max(latest, stop + shift) : latest;
      }, frame);
      if (pending === frame || exposure.endFrame <= frame) {
        finish(pass);
        playing.delete(identity);
      } else {
        lastStop = Math.max(lastStop, pending);
      }
    }
    boundary = undefined;
    for (frame++; playing.size && frame <= lastStop; frame++) {
      signal?.throwIfAborted();
      count(rootWork);
      runtime.sample(frame % project.duration, frame / project.fps, frame);
      finishMissingPasses();
    }
  }
  for (const pass of playing.values()) finish(pass);
  for (const cue of result) if (isFiniteEvent(cue.clip)) cue.exposure.endFrame = soundtrackEnd;
  return { cues: result, events, endFrame: soundtrackEnd, loopStart };
}
