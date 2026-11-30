import type { AudioClip } from '../../document/src';
import { audioSampleRange } from './pcm';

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

function splitOffset(clip: AudioClip, metadata: ClipSource, fps: number, frame: number) {
  if (clip.loopToEnd || (clip.repeatCount ?? 1) > 1)
    return 'Split Audio currently requires a clip that plays once.';
  if (!Number.isSafeInteger(frame) || frame <= clip.startFrame)
    return 'Choose a frame inside the clip to split it.';
  const bounds = audioSampleRange(clip.startFrame, frame, fps, metadata.sampleRate);
  const at = bounds.end - bounds.start;
  const length = (clip.endSamples ?? metadata.frames) - clip.offsetSamples;
  if (at <= 0 || at >= length)
    return 'Choose a frame inside the clip to split it.';
  if (at < (clip.fadeInSamples ?? 0) || length - at < (clip.fadeOutSamples ?? 0))
    return 'Choose a split outside the clip’s fades to preserve their shape.';
  return at;
}

export function canSplitAudioClip(clip: AudioClip, metadata: ClipSource, fps: number, frame: number) {
  return typeof splitOffset(clip, metadata, fps, frame) === 'number';
}

export function splitAudioClip(
  clip: AudioClip, metadata: ClipSource, fps: number, frame: number, rightId: string,
): [AudioClip, AudioClip] {
  const at = splitOffset(clip, metadata, fps, frame);
  if (typeof at !== 'number') throw Error(at);
  const length = (clip.endSamples ?? metadata.frames) - clip.offsetSamples;
  const boundary = clip.offsetSamples + at;
  const left: AudioClip = { ...clip, endSamples: boundary };
  const right: AudioClip = { ...clip, id: rightId, startFrame: frame, offsetSamples: boundary };
  delete left.fadeOutSamples;
  delete right.fadeInSamples;
  for (const [part, first, last] of [[left, 0, at - 1], [right, at, length - 1]] as const) {
    if (clip.volumeEnvelope) part.volumeEnvelope = sliceEnvelope(clip.volumeEnvelope, 'gain', first, last);
    if (clip.balanceEnvelope) part.balanceEnvelope = sliceEnvelope(clip.balanceEnvelope, 'balance', first, last);
  }
  return [left, right];
}
