import { compileMovieClockPlan, type ClockTimeline } from '../../animation/src/movie-clock-plan';
import { createMovieTreeRuntime } from '../../animation/src/movie-tree-clock';
import { createMovieClock } from '../../animation/src/movie-clock';
import { movieLayerView, symbolLayers, type AudioClip, type Project, type Vector } from '../../document/src';
import { skippedTimelineAudioStarts } from './clip-timing';
import { sceneSoundtrackClips } from './graphic-symbol-audio';
import type { PcmExposure } from './pcm';

export function hasPlacedMovieAudio(project: Project) {
  if (project.audioClips?.some(clip => clip.solo)) return false;
  const definitions = new Map(project.symbols?.map(symbol => [symbol.id, symbol]));
  const audible = new Set(project.symbols?.filter(symbol => !symbol.buttonStates &&
    symbol.timeline?.audioClips?.some(clip => clip.gain && !clip.muted)).map(symbol => symbol.id));
  const visited = new Set<string>();
  function usesMovieAudio(shape: Vector): boolean {
    if (shape.kind !== 'symbol' || !shape.symbolId) return false;
    if (shape.symbolPlayback?.mode === 'movie' && audible.has(shape.symbolId)) return true;
    if (visited.has(shape.symbolId)) return false;
    visited.add(shape.symbolId);
    const definition = definitions.get(shape.symbolId);
    return !!definition && !definition.buttonStates && symbolLayers(definition).some(layer =>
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

type MovieAudioCue = { clip: AudioClip; exposure: PcmExposure };
type MovieAudioPass = { clips: AudioClip[]; origin: number; exposure: PcmExposure };

/** Follow the same independent clocks as rendered movies over one complete scene pass. */
export function planMovieSoundtrack(project: Project, signal?: AbortSignal) {
  const result: MovieAudioCue[] = [];
  signal?.throwIfAborted();
  if (!hasPlacedMovieAudio(project)) return result;

  const eligible = new Map<string, AudioClip[]>();
  for (const symbol of project.symbols ?? []) {
    signal?.throwIfAborted();
    if (symbol.buttonStates || !symbol.timeline?.audioClips?.length) continue;
    const { duration, audioClips } = symbol.timeline;
    const skipped = skippedTimelineAudioStarts({ fps: project.fps, duration, audioClips, assets: project.assets });
    const solo = audioClips.some(clip => clip.solo);
    eligible.set(symbol.id, audioClips.filter(clip => clip.gain && !clip.muted && (!solo || clip.solo) && !skipped.has(clip.id)));
  }

  const plan = compileMovieClockPlan(movieLayerView(project), undefined, { excludeButtonStates: true });
  for (const timeline of [plan, ...Object.values(plan.definitions)])
    timeline.layers = timeline.layers.filter(layer => layer.visible && layer.keys.some(key => key.shapes.length));
  // Sampling may scan all the keys for an active clock when checking reentry.
  const clockWork = (timeline: ClockTimeline) => timeline.layers.reduce((sum, layer) => sum + layer.keys.length, 1);
  const rootWork = clockWork(plan);
  const childWork = new Map(Object.entries(plan.definitions).map(([id, timeline]) => [id, clockWork(timeline)]));
  const runtime = createMovieTreeRuntime(plan, createMovieClock, sample);
  const playing = new Map<string, MovieAudioPass>();
  let frame = 0, visits = 0;
  const count = (work = 1) => {
    visits += work;
    if (visits > 2000000) throw Error('Movie Clip audio exceeds the scene mix budget.');
  };
  function finish({ clips, exposure }: MovieAudioPass) {
    const end = exposure.localFrame + exposure.endFrame - exposure.startFrame;
    for (const clip of clips) {
      count();
      if (clip.startFrame >= end) continue;
      if (result.length >= 10000) throw Error('Movie Clip audio exceeds the scene mix budget.');
      result.push({ clip, exposure });
    }
  }
  function sample(identity: string, symbolId: string, localFrame: number, origin: number) {
    count(childWork.get(symbolId));
    const clips = eligible.get(symbolId);
    if (!clips?.length) return;
    const previous = playing.get(identity);
    if (previous) {
      const age = frame - previous.exposure.startFrame;
      if (previous.origin === origin && previous.exposure.localFrame + age === localFrame) {
        previous.exposure.endFrame = frame + 1;
        return;
      }
      finish(previous);
    }
    playing.set(identity, { clips, origin, exposure: { startFrame: frame, endFrame: frame + 1, localFrame } });
  }
  for (; frame < project.duration; frame++) {
    signal?.throwIfAborted();
    count(rootWork);
    runtime.sample(frame, frame / project.fps, frame);
    for (const [identity, pass] of playing) {
      if (pass.exposure.endFrame > frame) continue;
      finish(pass);
      playing.delete(identity);
    }
  }
  for (const pass of playing.values()) finish(pass);
  return result;
}
