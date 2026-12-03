import { audioChannelEnvelopeFields, hasAudioChannelEnvelopes, layerFrameCount, type Asset, type AudioClip, type Layer, type Project } from '../../document/src';

import { audioClipPlaybackBounds } from './pcm';

type ProjectAudio = Pick<Project, 'assets' | 'audioClips'>;

export function needsStereoClipMix(clip: Pick<AudioClip, 'balance' | 'balanceEnvelope' | typeof audioChannelEnvelopeFields[number]>) {
  return (clip.balance ?? 0) !== 0 || clip.balanceEnvelope !== undefined || hasAudioChannelEnvelopes(clip);
}

function rateForEdits(clips: readonly AudioClip[], assets: ReadonlyMap<string, Asset['audio']>, rate: number) {
  let highest = rate;
  let needsHigherRate = false;
  for (const clip of clips) {
    const audio = assets.get(clip.assetId);
    if (!audio || audio.sampleRate <= rate) continue;
    highest = Math.max(highest, audio.sampleRate);
    if (needsHigherRate) continue;
    // Match the mixer's rounding of absolute source positions.
    const sourceEnd = clip.endSamples ?? audio.frames;
    if (sourceEnd === clip.offsetSamples) continue;
    const map = (sample: number) => Math.round(sample * rate / audio.sampleRate);
    const end = map(sourceEnd);
    const collapsed = (points: readonly { sample: number }[] | undefined) =>
      points?.some(({ sample }, index) => {
        const current = map(clip.offsetSamples + sample);
        return current >= end || index > 0 && current === map(clip.offsetSamples + points[index - 1].sample);
      });
    needsHigherRate = map(clip.offsetSamples) === end || !!collapsed(clip.volumeEnvelope) || !!collapsed(clip.balanceEnvelope) ||
      audioChannelEnvelopeFields.some(field => collapsed(clip[field]));
  }
  return needsHigherRate ? highest : rate;
}

/** Keep the output device rate when it can represent the authored edits. */
export function timelinePlaybackSampleRate(project: ProjectAudio, deviceRate: number) {
  return rateForEdits(project.audioClips ?? [], new Map(project.assets.map(asset => [asset.id, asset.audio])), deviceRate);
}

/** Prefer the common source rate or a 48 kHz mix that retains distinct source edits. */
export function automaticProjectAudioSampleRate(project: ProjectAudio, commonRateFloor = 0) {
  const clips = project.audioClips ?? [];
  const assets = new Map(project.assets.map(asset => [asset.id, asset.audio]));
  const rates = new Set(clips.flatMap(clip => {
    const audio = assets.get(clip.assetId);
    return audio ? [audio.sampleRate] : [];
  }));
  const [first] = rates;
  return rates.size <= 1 ? Math.max(commonRateFloor, first ?? 48000) : rateForEdits(clips, assets, 48000);
}

export function hasIndependentSceneAudio(project: ProjectAudio) {
  return project.audioClips?.some(clip => !clip.muted && clip.gain > 0 && !clip.loopToEnd &&
    (clip.startMode === 'event' || clip.startMode === 'if-idle')) ?? false;
}

export function audioClipStopFrame(clip: AudioClip) {
  return clip.playbackFrames === undefined ? undefined : clip.startFrame + clip.playbackFrames;
}

export function audioLayerExposureEnd(layer: Layer, duration: number, startFrame: number) {
  const end = layerFrameCount(layer, duration);
  if (startFrame >= end) return end;
  let first = 0, last = layer.keys.length;
  while (first < last) {
    const mid = Math.floor((first + last) / 2);
    if (layer.keys[mid].frame <= startFrame) first = mid + 1;
    else last = mid;
  }
  for (let i = first; i < layer.keys.length; i++) {
    const key = layer.keys[i];
    if (key.endOfLayer || !layer.motionSpans?.some(span => span.autoRefresh && span.start < key.frame && key.frame < span.end))
      return key.frame;
  }
  return end;
}

/** Resolve a Stream clip against the authored exposure without changing its saved trim. */
export function boundStreamAudioClip(clip: AudioClip, scope: Pick<Project, 'duration' | 'layers'>): AudioClip {
  if (clip.startMode !== 'stream') return clip;
  const layer = scope.layers.find(candidate => candidate.id === clip.layerId);
  const end = layer ? audioLayerExposureEnd(layer, scope.duration, clip.startFrame) : scope.duration;
  // Zero marks a clip with no exposure in the prepared mix. It is never saved.
  const length = Math.max(0, end - clip.startFrame);
  return { ...clip, playbackFrames: Math.min(length, clip.playbackFrames ?? length) };
}

type TimelineAudioTiming = Pick<Project, 'fps' | 'duration'> & Partial<Pick<Project, 'layers'>>;

export function timelineClipSamples(clip: AudioClip, audio: { frames: number; sampleRate: number },
  { fps, duration, layers }: TimelineAudioTiming, sampleRate: number) {
  const passSamples = Math.round((clip.endSamples ?? audio.frames) * sampleRate / audio.sampleRate) -
    Math.round(clip.offsetSamples * sampleRate / audio.sampleRate);
  const bounded = layers ? boundStreamAudioClip(clip, { layers, duration }) : clip;
  return { ...audioClipPlaybackBounds(bounded, 0, fps, sampleRate, passSamples, Math.round(duration * sampleRate / fps)), passSamples };
}

/** Decide starts before cropping or converting the mix, retaining trims at the source rate above 48 kHz. */
export function skippedTimelineAudioStarts(project: ProjectAudio & TimelineAudioTiming) {
  const skipped = new Set<string>();
  const clips = project.audioClips ?? [];
  const watched = new Set(clips.filter(clip => clip.startMode === 'if-idle').map(clip => clip.assetId));
  if (!watched.size) return skipped;
  const soloing = clips.some(clip => clip.solo === true);
  const assets = new Map(project.assets.map(asset => [asset.id, asset.audio]));
  const activeEnds = new Map<string, number>();
  // A split continuation was already playing at its boundary. Other ties keep document order.
  const ordered = clips.filter(clip => watched.has(clip.assetId) && !clip.muted && (!soloing || clip.solo))
    .sort((a, b) => a.startFrame - b.startFrame ||
      Number(b.playbackOffsetFrames !== undefined) - Number(a.playbackOffsetFrames !== undefined));
  for (const clip of ordered) {
    const audio = assets.get(clip.assetId);
    if (!audio) continue;
    const { start, end } = timelineClipSamples(clip, audio, project, Math.max(48000, audio.sampleRate));
    if (end <= start) continue;
    const activeEnd = activeEnds.get(clip.assetId) ?? 0;
    if (clip.startMode === 'if-idle' && activeEnd > start) skipped.add(clip.id);
    else activeEnds.set(clip.assetId, Math.max(activeEnd, end));
  }
  return skipped;
}
