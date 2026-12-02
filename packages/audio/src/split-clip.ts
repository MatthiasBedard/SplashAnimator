import { audioChannelEnvelopeFields, hasAudioPlaybackWindow, type Asset, type AudioClip, type Project } from '../../document/src';
import { boundStreamAudioClip } from './clip-timing';
import { audioClipPlaybackBounds, audioExportSampleRates, audioSampleRange } from './pcm';

type Point = { sample: number };

/** Keep the original linear curve on one inclusive sample interval. */
function sliceEnvelope<T extends Point, K extends 'gain' | 'balance'>(
  points: (T & Record<K, number>)[] | undefined, key: K, first: number, last: number,
) {
  if (!points) return undefined;
  const selected = points.filter(point => point.sample >= first && point.sample <= last);
  function boundary(sample: number) {
    const next = points!.findIndex(point => point.sample >= sample);
    if (next < 0) return points!.at(-1)![key];
    const right = points![next], left = points![next - 1];
    return !left || sample === right.sample ? right[key]
      : left[key] + (right[key] - left[key]) * (sample - left.sample) / (right.sample - left.sample);
  }
  // Add a boundary only when the interpolation would otherwise change.
  if (!selected.length || selected[0].sample > first && points[0].sample < first)
    selected.unshift({ sample: first, [key]: boundary(first) } as T & Record<K, number>);
  if (selected.at(-1)!.sample < last && points.at(-1)!.sample > last)
    selected.push({ sample: last, [key]: boundary(last) } as T & Record<K, number>);
  return selected.map(point => ({ ...point, sample: point.sample - first }));
}

type ClipSource = { sampleRate: number; frames: number };
type ClipScope = Pick<Project, 'duration' | 'layers'>;

export function audioClipCutRates(assets: readonly Asset[]) {
  const rates = new Set<number>(audioExportSampleRates);
  for (const { audio } of assets) if (audio) rates.add(audio.sampleRate);
  return rates;
}

type SplitPlan = { offset: number; window?: true } | string;

function splitOffset(
  clip: AudioClip, metadata: ClipSource, fps: number, frame: number, outputRates: Iterable<number>,
  scope?: ClipScope,
): SplitPlan {
  if (clip.startMode === 'if-idle') return 'Allow overlap before splitting or trimming this Start clip.';
  const effectiveClip = scope ? boundStreamAudioClip(clip, scope) : clip;
  if (!Number.isSafeInteger(frame) || frame <= clip.startFrame ||
      (effectiveClip.playbackFrames !== undefined && frame >= clip.startFrame + effectiveClip.playbackFrames))
    return 'Choose a frame inside the clip.';
  const rate = metadata.sampleRate;
  const out = clip.endSamples ?? metadata.frames;
  const length = out - clip.offsetSamples;
  const at = Math.round(frame * rate / fps);
  const { start, end } = audioClipPlaybackBounds(effectiveClip, 0, fps, rate, length, Infinity);
  if (length <= 0 || at <= start || at >= end) return 'Choose a frame inside the clip.';
  const offset = at - start;
  const window = (eventError: string): SplitPlan => {
    if (clip.startMode === 'event') return eventError;
    if ((clip.playbackOffsetFrames ?? 0) + frame - clip.startFrame > 100000)
      return 'The cut exceeds the limit for the retained playback offset.';
    return { offset, window: true };
  };
  // Stream cuts retain source phase when the frame boundary lands between source samples.
  if (clip.startMode === 'stream' || hasAudioPlaybackWindow(clip))
    return window('Choose timeline synchronization before splitting this clip.');
  const totalPlays = clip.repeatCount ?? 1;
  if (clip.loopToEnd || totalPlays > 1) {
    const plays = offset / length;
    if (!Number.isSafeInteger(plays) || plays < 1)
      return window('Choose a frame at the start of a repeat for an Event clip.');
    if (plays > 10000)
      return window('Choose a repeat boundary within the 10,000-play limit.');
    // Match the project mixer's absolute frame boundaries and independently rounded trim points.
    for (const rate of outputRates) {
      if (rate === metadata.sampleRate) continue;
      const { start, end } = audioSampleRange(clip.startFrame, frame, fps, rate);
      const span = Math.round(out * rate / metadata.sampleRate) -
        Math.round(clip.offsetSamples * rate / metadata.sampleRate);
      if (end - start !== plays * span)
        return window(`This repeat boundary moves at ${rate} Hz. Choose a repeat that starts exactly on a frame at the supported output rates for this Event clip.`);
    }
    return { offset };
  }
  if (offset < (clip.fadeInSamples ?? 0) || length - offset < (clip.fadeOutSamples ?? 0))
    return window('Choose a frame outside the Event clip’s fades to preserve their shape.');
  return { offset };
}

export function canSplitAudioClip(
  clip: AudioClip, metadata: ClipSource, fps: number, frame: number,
  outputRates: Iterable<number> = audioExportSampleRates, scope?: ClipScope,
) {
  return typeof splitOffset(clip, metadata, fps, frame, outputRates, scope) !== 'string';
}

function copySplitEnvelopes(clip: AudioClip, left: AudioClip, right: AudioClip): [AudioClip, AudioClip] {
  for (const part of [left, right]) {
    for (const field of ['volumeEnvelope', ...audioChannelEnvelopeFields] as const)
      if (clip[field]) part[field] = clip[field].map(point => ({ ...point }));
    if (clip.balanceEnvelope) part.balanceEnvelope = clip.balanceEnvelope.map(point => ({ ...point }));
  }
  return [left, right];
}

export function splitAudioClip(
  clip: AudioClip, metadata: ClipSource, fps: number, frame: number, rightId: string,
  outputRates: Iterable<number> = audioExportSampleRates, scope?: ClipScope,
): [AudioClip, AudioClip] {
  const plan = splitOffset(clip, metadata, fps, frame, outputRates, scope);
  if (typeof plan === 'string') throw Error(plan);
  const { offset: at } = plan;
  if (plan.window) {
    const delta = frame - clip.startFrame;
    const left: AudioClip = { ...clip, playbackWindowFrames: delta };
    const right: AudioClip = {
      ...clip, id: rightId, startFrame: frame, playbackOffsetFrames: (clip.playbackOffsetFrames ?? 0) + delta,
    };
    delete left.playbackFrames;
    if (clip.playbackFrames !== undefined) right.playbackFrames = clip.playbackFrames - delta;
    if (clip.playbackWindowFrames !== undefined) right.playbackWindowFrames = clip.playbackWindowFrames - delta;
    return copySplitEnvelopes(clip, left, right);
  }
  const length = (clip.endSamples ?? metadata.frames) - clip.offsetSamples;
  if (clip.loopToEnd || (clip.repeatCount ?? 1) > 1) {
    const played = at / length;
    const left = { ...clip, repeatCount: played };
    delete left.loopToEnd;
    delete left.playbackFrames;
    const right = { ...clip, id: rightId, startFrame: frame };
    if (clip.playbackFrames !== undefined) right.playbackFrames = clip.playbackFrames - (frame - clip.startFrame);
    if (!clip.loopToEnd) right.repeatCount = clip.repeatCount! - played;
    return copySplitEnvelopes(clip, left, right);
  }
  const boundary = clip.offsetSamples + at;
  const left: AudioClip = { ...clip, endSamples: boundary };
  const right: AudioClip = { ...clip, id: rightId, startFrame: frame, offsetSamples: boundary };
  delete left.playbackFrames;
  if (clip.playbackFrames !== undefined) right.playbackFrames = clip.playbackFrames - (frame - clip.startFrame);
  delete left.fadeOutSamples;
  delete right.fadeInSamples;
  for (const [part, first, last] of [[left, 0, at - 1], [right, at, length - 1]] as const) {
    for (const field of ['volumeEnvelope', ...audioChannelEnvelopeFields] as const)
      if (clip[field]) part[field] = sliceEnvelope(clip[field], 'gain', first, last);
    if (clip.balanceEnvelope) part.balanceEnvelope = sliceEnvelope(clip.balanceEnvelope, 'balance', first, last);
  }
  return [left, right];
}
