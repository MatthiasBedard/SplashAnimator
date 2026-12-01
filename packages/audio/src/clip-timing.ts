import type { AudioClip, Project } from '../../document/src';

/** Prefer the common source rate or a 48 kHz mix that retains distinct source edits. */
export function automaticProjectAudioSampleRate(project: Pick<Project, 'assets' | 'audioClips'>, commonRateFloor = 0) {
  const standard = 48000;
  const clips = project.audioClips ?? [];
  const assets = new Map(project.assets.map(asset => [asset.id, asset.audio]));
  const rates = new Set(clips.flatMap(clip => {
    const audio = assets.get(clip.assetId);
    return audio ? [audio.sampleRate] : [];
  }));
  const [first] = rates;
  if (rates.size <= 1) return Math.max(commonRateFloor, first ?? standard);
  const highest = Math.max(standard, ...rates);
  if (highest === standard) return standard;
  const needsHigherRate = clips.some(clip => {
    const audio = assets.get(clip.assetId);
    if (!audio || audio.sampleRate <= standard) return false;
    // Match the mixer's rounding of absolute source positions.
    const map = (sample: number) => Math.round(sample * standard / audio.sampleRate);
    const end = map(clip.endSamples ?? audio.frames);
    const collapsed = (points: readonly { sample: number }[] | undefined) =>
      points?.some(({ sample }, index) => {
        const current = map(clip.offsetSamples + sample);
        return current >= end || index > 0 && current === map(clip.offsetSamples + points[index - 1].sample);
      });
    return map(clip.offsetSamples) === end || collapsed(clip.volumeEnvelope) || collapsed(clip.balanceEnvelope);
  });
  return needsHigherRate ? highest : standard;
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

/** Decide starts on the scene's 48 kHz timeline before cropping or converting the mix. */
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
    const { start, end } = timelineClipSamples(clip, audio, project, 48000);
    if (end <= start) continue;
    const activeEnd = activeEnds.get(clip.assetId) ?? 0;
    if (clip.startMode === 'if-idle' && activeEnd > start) skipped.add(clip.id);
    else activeEnds.set(clip.assetId, Math.max(activeEnd, end));
  }
  return skipped;
}
