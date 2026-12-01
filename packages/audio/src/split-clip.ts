import type { Asset, AudioClip } from '../../document/src';
import { audioExportSampleRates, audioSampleRange } from './pcm';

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

export function audioClipCutRates(assets: readonly Asset[]) {
  const rates = new Set<number>(audioExportSampleRates);
  for (const { audio } of assets) if (audio) rates.add(audio.sampleRate);
  return rates;
}

function splitOffset(
  clip: AudioClip, metadata: ClipSource, fps: number, frame: number, outputRates: Iterable<number>,
) {
  if (clip.startMode === 'if-idle') return 'Allow overlap before splitting or trimming this Start clip.';
  if (!Number.isSafeInteger(frame) || frame <= clip.startFrame ||
      (clip.playbackFrames !== undefined && frame >= clip.startFrame + clip.playbackFrames))
    return 'Choose a frame inside the clip.';
  const bounds = audioSampleRange(clip.startFrame, frame, fps, metadata.sampleRate);
  const at = bounds.end - bounds.start;
  const out = clip.endSamples ?? metadata.frames;
  const length = out - clip.offsetSamples;
  const totalPlays = clip.repeatCount ?? 1;
  if (clip.loopToEnd || totalPlays > 1) {
    const plays = at / length;
    if (!Number.isSafeInteger(plays) || plays < 1)
      return 'Choose a frame at the start of a repeat.';
    if ((!clip.loopToEnd && plays >= totalPlays) || plays > 10000)
      return 'Choose a repeat boundary inside the clip and within the 10,000-play limit.';
    // Match the project mixer's absolute frame boundaries and independently rounded trim points.
    for (const rate of outputRates) {
      if (rate === metadata.sampleRate) continue;
      const { start, end } = audioSampleRange(clip.startFrame, frame, fps, rate);
      const span = Math.round(out * rate / metadata.sampleRate) -
        Math.round(clip.offsetSamples * rate / metadata.sampleRate);
      if (end - start !== plays * span)
        return `This repeat boundary moves at ${rate} Hz. Choose a repeat that starts exactly on a frame at the supported output rates.`;
    }
    return at;
  }
  if (at <= 0 || at >= length)
    return 'Choose a frame inside the clip.';
  if (at < (clip.fadeInSamples ?? 0) || length - at < (clip.fadeOutSamples ?? 0))
    return 'Choose a frame outside the clip’s fades to preserve their shape.';
  return at;
}

export function canSplitAudioClip(
  clip: AudioClip, metadata: ClipSource, fps: number, frame: number,
  outputRates: Iterable<number> = audioExportSampleRates,
) {
  return typeof splitOffset(clip, metadata, fps, frame, outputRates) === 'number';
}

export function splitAudioClip(
  clip: AudioClip, metadata: ClipSource, fps: number, frame: number, rightId: string,
  outputRates: Iterable<number> = audioExportSampleRates,
): [AudioClip, AudioClip] {
  const at = splitOffset(clip, metadata, fps, frame, outputRates);
  if (typeof at !== 'number') throw Error(at);
  const length = (clip.endSamples ?? metadata.frames) - clip.offsetSamples;
  if (clip.loopToEnd || (clip.repeatCount ?? 1) > 1) {
    const played = at / length;
    const left = { ...clip, repeatCount: played };
    delete left.loopToEnd;
    delete left.playbackFrames;
    const right = { ...clip, id: rightId, startFrame: frame };
    if (clip.playbackFrames !== undefined) right.playbackFrames = clip.playbackFrames - (frame - clip.startFrame);
    if (!clip.loopToEnd) right.repeatCount = clip.repeatCount! - played;
    for (const part of [left, right]) {
      if (clip.volumeEnvelope) part.volumeEnvelope = clip.volumeEnvelope.map(point => ({ ...point }));
      if (clip.balanceEnvelope) part.balanceEnvelope = clip.balanceEnvelope.map(point => ({ ...point }));
    }
    return [left, right];
  }
  const boundary = clip.offsetSamples + at;
  const left: AudioClip = { ...clip, endSamples: boundary };
  const right: AudioClip = { ...clip, id: rightId, startFrame: frame, offsetSamples: boundary };
  delete left.playbackFrames;
  if (clip.playbackFrames !== undefined) right.playbackFrames = clip.playbackFrames - (frame - clip.startFrame);
  delete left.fadeOutSamples;
  delete right.fadeInSamples;
  for (const [part, first, last] of [[left, 0, at - 1], [right, at, length - 1]] as const) {
    if (clip.volumeEnvelope) part.volumeEnvelope = sliceEnvelope(clip.volumeEnvelope, 'gain', first, last);
    if (clip.balanceEnvelope) part.balanceEnvelope = sliceEnvelope(clip.balanceEnvelope, 'balance', first, last);
  }
  return [left, right];
}
