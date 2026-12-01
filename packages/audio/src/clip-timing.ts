import type { Asset, AudioClip, Project } from '../../document/src';

type ProjectAudio = Pick<Project, 'assets' | 'audioClips'>;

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
    needsHigherRate = map(clip.offsetSamples) === end || !!collapsed(clip.volumeEnvelope) || !!collapsed(clip.balanceEnvelope);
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

export function timelineClipSamples(clip: AudioClip, audio: { frames: number; sampleRate: number },
  { fps, duration }: Pick<Project, 'fps' | 'duration'>, sampleRate: number) {
  const start = Math.round(clip.startFrame * sampleRate / fps);
  const passSamples = Math.round((clip.endSamples ?? audio.frames) * sampleRate / audio.sampleRate) -
    Math.round(clip.offsetSamples * sampleRate / audio.sampleRate);
  let end = clip.loopToEnd ? Math.round(duration * sampleRate / fps) : start + passSamples * (clip.repeatCount ?? 1);
  const stopFrame = audioClipStopFrame(clip);
  if (stopFrame !== undefined) end = Math.min(end, Math.round(stopFrame * sampleRate / fps));
  return { start, end, passSamples };
}

/** Decide starts before cropping or converting the mix, retaining trims at the source rate above 48 kHz. */
export function skippedTimelineAudioStarts(project: Pick<Project, 'audioClips' | 'assets' | 'fps' | 'duration'>) {
  const skipped = new Set<string>();
  const clips = project.audioClips ?? [];
  const watched = new Set(clips.filter(clip => clip.startMode === 'if-idle').map(clip => clip.assetId));
  if (!watched.size) return skipped;
  const soloing = clips.some(clip => clip.solo === true);
  const assets = new Map(project.assets.map(asset => [asset.id, asset.audio]));
  const activeEnds = new Map<string, number>();
  // The stable sort gives same-frame starts their document order.
  const ordered = clips.filter(clip => watched.has(clip.assetId) && !clip.muted && (!soloing || clip.solo))
    .sort((a, b) => a.startFrame - b.startFrame);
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
