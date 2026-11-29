import { expect, it } from 'vitest';
import { planAudioFrameAnchors, type LayerAudioAnchor } from '../packages/animation/src/audio-frame-anchors';

const clip = (id: string, startFrame: number, layerId?: string): LayerAudioAnchor => ({
  id, startFrame, ...(layerId ? { layerId } : {}), assetId: 'source',
  offsetSamples: 400, endSamples: 900, gain: .5, fadeInSamples: 100, fadeOutSamples: 200,
});

it('inserts time only into selected layer anchors and preserves the exact source edits', () => {
  const source = [clip('before', 1, 'a'), clip('edge', 2, 'a'), clip('other', 3, 'b'), clip('scene', 3)];
  const before = structuredClone(source);
  const result = planAudioFrameAnchors(source, ['a'], 10, 13, { kind: 'insert', at: 2, count: 3 });
  expect(result.map(c => c.startFrame)).toEqual([1, 5, 3, 3]);
  expect(result[1]).toEqual({ ...source[1], startFrame: 5 });
  result[1].gain = 0;
  expect(source).toEqual(before);
});

it('removes selected cue starts and shifts later starts while keeping other layers absolute', () => {
  const source = [clip('before', 1, 'a'), clip('start', 2, 'a'), clip('end', 4, 'a'),
    clip('after', 5, 'a'), clip('other', 4, 'b'), clip('scene', 4)];
  const removed = planAudioFrameAnchors(source, ['a'], 10, 10, { kind: 'remove', start: 2, end: 4 });
  expect(removed).toEqual([source[0], { ...source[3], startFrame: 2 }, source[4], source[5]]);
  const cleared = planAudioFrameAnchors(source, ['a'], 10, 10, { kind: 'clear', start: 2, end: 4 });
  expect(cleared).toEqual([source[0], source[3], source[4], source[5]]);
});

it('rejects invalid original anchors, ranges and truncated unaffected cues without mutation', () => {
  const source = [clip('selected', 7, 'a'), clip('other', 9, 'b')], before = structuredClone(source);
  expect(() => planAudioFrameAnchors(source, ['a'], 10, 10, { kind: 'insert', at: 2, count: 4 })).toThrow(/outside/);
  expect(() => planAudioFrameAnchors(source, ['a'], 10, 8, { kind: 'remove', start: 1, end: 2 })).toThrow(/outside/);
  for (const count of [0, -1, .5, NaN, Infinity])
    expect(() => planAudioFrameAnchors(source, ['a'], 10, 10, { kind: 'insert', at: 2, count })).toThrow();
  expect(() => planAudioFrameAnchors(source, ['a'], 10, 10, { kind: 'clear', start: 2, end: 10 })).toThrow();
  expect(() => planAudioFrameAnchors([...source, { ...source[1] }], ['a'], 10, 10, { kind: 'clear', start: 0, end: 9 })).toThrow(/original/);
  expect(() => planAudioFrameAnchors([clip('invalid', NaN, 'other')], ['a'], 10, 10, { kind: 'clear', start: 0, end: 9 })).toThrow(/original/);
  expect(source).toEqual(before);
});
