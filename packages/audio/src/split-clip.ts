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

export function splitAudioClip(
  clip: AudioClip, metadata: { sampleRate: number; frames: number }, fps: number, frame: number, rightId: string,
): [AudioClip, AudioClip] {
  if (clip.loopToEnd || (clip.repeatCount ?? 1) > 1)
    throw Error('Split Audio currently requires a clip that plays once.');
  if (!Number.isSafeInteger(frame) || frame <= clip.startFrame)
    throw Error('Move the playhead inside the clip to split it.');
  const bounds = audioSampleRange(clip.startFrame, frame, fps, metadata.sampleRate);
  const at = bounds.end - bounds.start;
  const length = (clip.endSamples ?? metadata.frames) - clip.offsetSamples;
  if (at >= length)
    throw Error('Move the playhead inside the clip to split it.');
  if (at < (clip.fadeInSamples ?? 0) || length - at < (clip.fadeOutSamples ?? 0))
    throw Error('Choose a split outside the clip’s fades to preserve their shape.');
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
