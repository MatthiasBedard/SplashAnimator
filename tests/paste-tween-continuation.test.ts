import { expect, it } from 'vitest';
import type { Project } from '../packages/document/src';
import { captureAnimatedFrameClipboard, prepareAnimatedFramePaste } from '../packages/animation/src/animated-frame-clipboard';
import { prepareTimelineFrameMove } from '../apps/editor/src/timeline-frame-move';
import { continueTweensIntoPaste } from '../apps/editor/src/timeline-paste-tween';
import { createLiveGraphics, liveGraphicFixture } from './live-graphics-fixture';
import { liveSplitFixture } from './live-motion-split-fixture';

/** A graphic tweened from frame 2 to frame 10, the last key of its layer. */
function source() {
  const { p, span } = liveGraphicFixture('loop');
  p.layers[0].keys = p.layers[0].keys.filter(key => key.frame !== 12);
  return createLiveGraphics(p, span);
}

function paste(project: Project, at: number) {
  const { clipboard } = captureAnimatedFrameClipboard(project, ['track'], 2, 10, false);
  const pasted = prepareAnimatedFramePaste(project, at, ['track'], clipboard);
  return continueTweensIntoPaste(project, pasted, at, at + clipboard.duration, ['track']);
}

const frames = (project: Project) => project.layers[0].keys.map(key => key.frame);
const ranges = (project: Project) => project.layers[0].liveMotionSpans!.map(span => [span.start, span.end]);
const ids = (project: Project) => project.layers[0].keys.map(key => key.shapes.map(shape => shape.id));

it('tweens the last key into keys pasted after the end of the layer', () => {
  const p = source(), before = structuredClone(p);
  const out = paste(p, 16);
  expect(p).toEqual(before);
  // The blank gap is gone: frame 10 tweens across it into the pasted frame 16.
  expect(frames(out)).toEqual([0, 2, 10, 16, 24]);
  expect(ranges(out)).toEqual([[2, 10], [10, 16], [16, 24]]);
  expect(ids(out).slice(1)).toEqual([['instance'], ['instance'], ['instance'], ['instance']]);
  expect(out.layers[0].liveMotionSpans![1].symbolContinuity).toBe('graphics');
});

it('tweens the last key into keys pasted inside the held frames', () => {
  const out = paste(source(), 12);
  expect(frames(out)).toEqual([0, 2, 10, 12, 20]);
  expect(ranges(out)).toEqual([[2, 10], [10, 12], [12, 20]]);
});

it('does not tween across a blank keyframe that was authored before the paste', () => {
  const { p, span } = liveGraphicFixture('loop');
  const out = paste(createLiveGraphics(p, span), 16);
  expect(frames(out)).toEqual([0, 2, 10, 12, 16, 24]);
  expect(ranges(out)).toEqual([[2, 10], [16, 24]]);
});

it('replaces the last tween key with a pasted key dragged onto it', () => {
  const p = source();
  const { clipboard } = captureAnimatedFrameClipboard(p, ['track'], 2, 10, false);
  // The plain paste, without the continuation, still lets the dropped key replace the endpoint.
  const pasted = prepareAnimatedFramePaste(p, 12, ['track'], clipboard);
  expect(ranges(pasted)).toEqual([[2, 10], [12, 20]]);
  const moved = prepareTimelineFrameMove(pasted, [{ sourceId: 'track', targetId: 'track' }], 12, 12, 10);
  expect(frames(moved)).toEqual([0, 2, 10, 20]);
  expect(ranges(moved)).toEqual([[2, 10], [10, 20]]);
  expect(ids(moved).slice(1)).toEqual([['instance'], ['instance'], ['instance']]);
  // The dropped key keeps its own graphic playback from that key on, as in Flash.
  expect(moved.layers[0].keys[2].shapes[0].symbolPlayback).toMatchObject({ firstFrame: 1, keyframeCut: true });
});

it('replaces the last tween key when the continued paste is dragged onto it', () => {
  const out = paste(source(), 16);
  const moved = prepareTimelineFrameMove(out, [{ sourceId: 'track', targetId: 'track' }], 16, 16, 10);
  expect(frames(moved)).toEqual([0, 2, 10, 24]);
  expect(ranges(moved)).toEqual([[2, 10], [10, 24]]);
});

it('continues plain motion tweens into pasted artwork too', () => {
  const p = liveSplitFixture();
  p.layers[0].keys = p.layers[0].keys.filter(key => key.frame !== 10);
  const { clipboard } = captureAnimatedFrameClipboard(p, ['track'], 0, 8, false);
  const out = continueTweensIntoPaste(p, prepareAnimatedFramePaste(p, 14, ['track'], clipboard), 14, 23, ['track']);
  expect(frames(out)).toEqual([0, 8, 14, 22]);
  expect(ranges(out)).toEqual([[0, 8], [8, 14], [14, 22]]);
  expect(ids(out)).toEqual([['art'], ['art'], ['art'], ['art']]);
});
