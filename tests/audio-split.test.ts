import { expect, it } from 'vitest';
import type { AudioClip } from '../packages/document/src';
import { mixTimelinePcm } from '../packages/audio/src/pcm';
import { canSplitAudioClip, splitAudioClip } from '../packages/audio/src/split-clip';

const metadata = { frames: 4000, sampleRate: 8000 };
const clip: AudioClip = {
  id: 'clip', assetId: 'audio', layerId: 'layer', startFrame: 1, offsetSamples: 400, endSamples: 3500,
  gain: -0.5, solo: true, fadeInSamples: 80, fadeOutSamples: 240,
  volumeEnvelope: [{ sample: 0, gain: .4 }, { sample: 1900, gain: 1 }, { sample: 2600, gain: .2 }],
  balanceEnvelope: [{ sample: 500, balance: -1 }, { sample: 2000, balance: 1 }],
};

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

it('rejects endpoint, mid-repeat and fade-crossing splits before changing the source', () => {
  expect(() => splitAudioClip(clip, metadata, 24, 1, 'right')).toThrow('inside');
  expect(() => splitAudioClip(clip, metadata, 24, 13, 'right')).toThrow('inside');
  expect(() => splitAudioClip({ ...clip, loopToEnd: true }, metadata, 24, 5, 'right')).toThrow('start of a repeat');
  expect(() => splitAudioClip({ ...clip, repeatCount: 2 }, metadata, 24, 5, 'right')).toThrow('start of a repeat');
  expect(() => splitAudioClip({ ...clip, fadeInSamples: 1500 }, metadata, 24, 5, 'right')).toThrow('outside');
  expect(() => splitAudioClip({ ...clip, fadeOutSamples: 1800 }, metadata, 24, 5, 'right')).toThrow('outside');
  expect(() => splitAudioClip({ ...clip, startMode: 'if-idle' }, metadata, 24, 5, 'right')).toThrow('Allow overlap');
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

it('rejects repeat boundaries that would shift samples at a supported export rate', () => {
  const repeated = { ...clip, endSamples: 1200, repeatCount: 3 };
  expect(canSplitAudioClip(repeated, metadata, 20, 5)).toBe(false);
  expect(() => splitAudioClip(repeated, metadata, 20, 5, 'right')).toThrow('11025 Hz');
  expect(canSplitAudioClip({ ...repeated, repeatCount: 2 }, metadata, 20, 5)).toBe(false);
});
