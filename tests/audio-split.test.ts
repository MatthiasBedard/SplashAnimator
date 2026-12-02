import { expect, it } from 'vitest';
import type { AudioClip } from '../packages/document/src';
import { boundStreamAudioClip, skippedTimelineAudioStarts } from '../packages/audio/src/clip-timing';
import { mixTimelinePcm } from '../packages/audio/src/pcm';
import { canSplitAudioClip, splitAudioClip } from '../packages/audio/src/split-clip';

const metadata = { frames: 4000, sampleRate: 8000 };
const clip: AudioClip = {
  id: 'clip', assetId: 'audio', layerId: 'layer', startFrame: 1, offsetSamples: 400, endSamples: 3500,
  gain: -0.5, solo: true, fadeInSamples: 80, fadeOutSamples: 240,
  volumeEnvelope: [{ sample: 0, gain: .4 }, { sample: 1900, gain: 1 }, { sample: 2600, gain: .2 }],
  balanceEnvelope: [{ sample: 500, balance: -1 }, { sample: 2000, balance: 1 }],
};

it('splits Stream without changing its phase or turning an authored boundary into a stop', () => {
  const stream: AudioClip = { ...clip, startMode: 'stream', loopToEnd: true };
  const layer = { id: 'layer', name: 'Sound', visible: true, locked: false,
    keys: [{ frame: 0, shapes: [] }, { frame: 8, shapes: [] }] };
  const scope = { duration: 14, layers: [layer] };
  const fps = 29.97;
  expect(canSplitAudioClip(stream, metadata, fps, 8, undefined, scope)).toBe(false);
  const [left, right] = splitAudioClip(stream, metadata, fps, 3, 'right', undefined, scope);
  expect(left).toEqual({ ...stream, playbackWindowFrames: 2 });
  expect(right).toEqual({ ...stream, id: 'right', startFrame: 3, playbackOffsetFrames: 2 });
  const explicitStop = splitAudioClip({ ...stream, playbackFrames: 5 }, metadata, fps, 3, 'stop', undefined, scope)[1];
  expect(explicitStop.playbackFrames).toBe(3);
  for (const rate of [8000, 44100, 48000]) {
    const map = (sample: number) => Math.round(sample * rate / metadata.sampleRate);
    const offset = map(clip.offsetSamples), end = map(clip.endSamples!);
    const channels = [Float32Array.from({ length: map(metadata.frames) }, (_, i) => ((i % 99) - 49) / 100)];
    const mix = (clips: AudioClip[]) => mixTimelinePcm(clips.map(part => ({
      ...boundStreamAudioClip(part, scope), channels, sampleRate: rate,
      offsetSamples: offset, endSamples: end,
      fadeInSamples: map(clip.offsetSamples + clip.fadeInSamples!) - offset,
      fadeOutSamples: end - map(clip.endSamples! - clip.fadeOutSamples!),
      volumeEnvelope: part.volumeEnvelope?.map(point => ({ ...point, sample: map(clip.offsetSamples + point.sample) - offset })),
      balanceEnvelope: part.balanceEnvelope?.map(point => ({ ...point, sample: map(clip.offsetSamples + point.sample) - offset })),
    })), { startFrame: 0, endFrame: scope.duration, fps, sampleRate: rate, channelCount: 2, convertChannels: true }).channels;
    layer.keys[1].frame = 8;
    const beforeMove = mix([left, right]);
    expect(beforeMove).toEqual(mix([stream]));
    layer.keys[1].frame = 10;
    expect(mix([left, right])).toEqual(mix([stream]));
    expect(mix([left, right])).not.toEqual(beforeMove);
  }
});

it('keeps every native-rate PCM sample when splitting a trimmed clip between fades', () => {
  const before = structuredClone(clip);
  const parts = splitAudioClip(clip, metadata, 24, 5, 'right');
  expect(clip).toEqual(before);
  expect(parts[0]).toMatchObject({ id: 'clip', offsetSamples: 400, endSamples: 1734, fadeInSamples: 80 });
  expect(parts[1]).toMatchObject({ id: 'right', layerId: 'layer', startFrame: 5, offsetSamples: 1734, fadeOutSamples: 240, solo: true });
  const channels = [Float32Array.from({ length: metadata.frames }, (_, i) => ((i % 99) - 49) / 100)];
  const mix = (clips: AudioClip[]) => mixTimelinePcm(clips.map(clip => ({
    ...clip, channels, sampleRate: metadata.sampleRate,
  })), { startFrame: 0, endFrame: 16, fps: 24, sampleRate: metadata.sampleRate, channelCount: 2, convertChannels: true });
  expect(mix(parts).channels).toEqual(mix([clip]).channels);
});

it('rejects endpoints and unsupported independent audio cuts before changing the source', () => {
  expect(() => splitAudioClip(clip, metadata, 24, 1, 'right')).toThrow('inside');
  expect(() => splitAudioClip(clip, metadata, 24, 13, 'right')).toThrow('inside');
  expect(() => splitAudioClip({ ...clip, startMode: 'event', repeatCount: 2 }, metadata, 24, 5, 'right')).toThrow('start of a repeat');
  expect(() => splitAudioClip({ ...clip, startMode: 'event', fadeInSamples: 1500 }, metadata, 24, 5, 'right')).toThrow('outside');
  expect(() => splitAudioClip({ ...clip, startMode: 'if-idle' }, metadata, 24, 5, 'right')).toThrow('Allow overlap');
});

it('splits across overlapping fades and repeat seams with exact PCM in a selected, shifted exposure', () => {
  const repeated = { ...clip, repeatCount: 3, fadeInSamples: 1800, fadeOutSamples: 2050 };
  const fps = 23.976;
  const variants = [
    repeated, { ...repeated, loopToEnd: true }, { ...repeated, playbackFrames: 12 }, { ...repeated, repeatCount: 1 },
  ];
  for (const original of variants) {
    const [left, right] = splitAudioClip(original, metadata, fps, 5, 'right');
    expect(left.playbackWindowFrames).toBe(4);
    expect(right.playbackOffsetFrames).toBe(4);
    expect(left.offsetSamples).toBe(original.offsetSamples);
    expect(right.fadeOutSamples).toBe(original.fadeOutSamples);
    const [middle, tail] = splitAudioClip(right, metadata, fps, 8, 'tail');
    expect(middle.playbackWindowFrames).toBe(3);
    expect(tail.playbackOffsetFrames).toBe(7);
    for (const rate of [8000, 11025, 44100, 48000]) {
      const map = (sample: number) => Math.round(sample * rate / metadata.sampleRate);
      const start = map(clip.offsetSamples);
      const end = map(clip.endSamples!);
      const channels = [Float32Array.from({ length: map(metadata.frames) }, (_, i) => ((i % 99) - 49) / 100)];
      const mix = (clips: AudioClip[]) => mixTimelinePcm(clips.map(part => ({
        ...part, channels, sampleRate: rate, offsetSamples: start, endSamples: end,
        fadeInSamples: map(clip.offsetSamples + original.fadeInSamples) - start,
        fadeOutSamples: end - map(clip.endSamples! - original.fadeOutSamples),
        volumeEnvelope: part.volumeEnvelope?.map(point => ({ ...point, sample: map(clip.offsetSamples + point.sample) - start })),
        balanceEnvelope: part.balanceEnvelope?.map(point => ({ ...point, sample: map(clip.offsetSamples + point.sample) - start })),
        exposure: { startFrame: 7, endFrame: 25, localFrame: 2 },
      })), { startFrame: 8, endFrame: 25, fps, sampleRate: rate, channelCount: 2, convertChannels: true });
      const before = mix([original]);
      expect(before.channels[0].some(sample => sample !== 0)).toBe(true);
      expect(mix([left, middle, tail]).channels).toEqual(before.channels);
    }
  }
});

it('splits finite repeats and scene-end loops without changing their native mix', () => {
  const repeated = {
    ...clip, endSamples: 2000, repeatCount: 3,
    volumeEnvelope: [{ sample: 25, gain: .4 }, { sample: 1200, gain: 1 }],
    balanceEnvelope: [{ sample: 30, balance: -1 }, { sample: 1300, balance: 1 }],
  };
  const channels = [Float32Array.from({ length: metadata.frames }, (_, i) => ((i % 99) - 49) / 100)];
  const mix = (clips: AudioClip[]) => mixTimelinePcm(clips.map(cue => ({
    ...cue, channels, sampleRate: metadata.sampleRate,
  })), { startFrame: 0, endFrame: 20, fps: 20, sampleRate: metadata.sampleRate, channelCount: 2, convertChannels: true });
  const variants: AudioClip[] = [repeated, { ...repeated, loopToEnd: true },
    { ...repeated, loopToEnd: true, playbackFrames: 6 }];
  for (const cue of variants) {
    expect(canSplitAudioClip(cue, metadata, 20, 5)).toBe(true);
    const [left, right] = splitAudioClip(cue, metadata, 20, 5, 'right');
    expect(left).toEqual({ ...repeated, repeatCount: 1 });
    expect(right).toEqual({ ...cue, id: 'right', startFrame: 5, repeatCount: cue.loopToEnd ? 3 : 2,
      ...(cue.playbackFrames === undefined ? {} : { playbackFrames: 2 }) });
    expect(mix([left, right]).channels).toEqual(mix([cue]).channels);
    expect(left.volumeEnvelope).not.toBe(right.volumeEnvelope);
    expect(left.balanceEnvelope?.[0]).not.toBe(right.balanceEnvelope?.[0]);
  }
  expect(canSplitAudioClip({ ...repeated, playbackFrames: 4 }, metadata, 20, 5)).toBe(false);
});

it('does not let a Start cue retrigger at the split boundary of playing audio', () => {
  const original = { ...clip, repeatCount: 2 };
  const start: AudioClip = { ...clip, id: 'start', startFrame: 5, startMode: 'if-idle' };
  const parts = splitAudioClip(original, metadata, 24, 5, 'right');
  const assets = [{ id: 'audio', path: 'assets/audio/tone.wav', audio: {
    ...metadata, name: 'Tone', format: 'pcm16-wav' as const, channels: 1 as const,
  } }];
  const skipped = (audioClips: AudioClip[]) => skippedTimelineAudioStarts({ audioClips, assets, fps: 24, duration: 30 });
  expect(skipped([start, original])).toEqual(new Set(['start']));
  expect(skipped([start, ...parts])).toEqual(new Set(['start']));
});

it('retains the original repeat phase when the repeat boundary moves at an export rate', () => {
  const repeated = { ...clip, endSamples: 1200, repeatCount: 3, volumeEnvelope: undefined, balanceEnvelope: undefined };
  expect(canSplitAudioClip(repeated, metadata, 20, 5)).toBe(true);
  const [left, right] = splitAudioClip(repeated, metadata, 20, 5, 'right');
  expect(left.playbackWindowFrames).toBe(4);
  expect(right.playbackOffsetFrames).toBe(4);
  expect(right.repeatCount).toBe(3);
  expect(canSplitAudioClip({ ...repeated, repeatCount: 2 }, metadata, 20, 5)).toBe(false);
});
