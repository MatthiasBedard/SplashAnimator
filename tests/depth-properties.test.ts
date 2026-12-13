import { expect, it } from 'vitest';
import { prepareTimelineKeyframe } from '../apps/editor/src/timeline-keyframe';
import { insertKey, newLayer } from '../packages/document/src';
import {
  defaultDepth,
  depthTweenEnabled,
  sampleSpatial,
  validateSpatial,
  type Depth,
} from '../packages/document/src/camera';
import { editLayerDepth, toggleDepthAxis, updateDepth } from '../apps/editor/src/depth-properties';
import { symbolInstance } from '../packages/geometry/src/symbols';
import { liveGraphicFixture, createLiveGraphics } from './live-graphics-fixture';
import { prepareLiveHTMLTimeline } from '../packages/export-web/src/live-timeline';
import { captureLiveMotionTimeline } from '../packages/animation/src/live-motion';
import { copyFrames } from '../packages/animation/src/frame-exposures';

it('defaults to motion Z for symbols and shares layer values without creating keys', () => {
  const layer = newLayer('Art');
  insertKey(layer, 10);
  insertKey(layer, 20, true);
  layer.keys.push({ frame: 30, shapes: [], endOfLayer: true });
  for (const axis of ['z', 'rx', 'ry'] as const) {
    expect(depthTweenEnabled(undefined, axis, false)).toBe(false);
    expect(depthTweenEnabled(undefined, axis, true)).toBe(axis === 'z');
  }
  const pose = (frame: number) => sampleSpatial(layer.keys, frame).depth!;
  editLayerDepth(layer, 5, { ...defaultDepth, z: 50 }, 'z');
  editLayerDepth(layer, 10, { ...pose(10), tilt: true }, 'tilt');
  editLayerDepth(layer, 10, { ...pose(10), ry: 25 }, 'ry');
  editLayerDepth(layer, 5, pose(5), 'rx', true);
  editLayerDepth(layer, 10, { ...pose(10), rx: 80 }, 'rx');
  expect(layer.keys.map((key) => key.frame)).toEqual([0, 10, 20, 30]);
  expect(layer.keys[3].spatial).toBeUndefined();
  for (const frame of [0, 5, 10, 15, 20])
    expect(pose(frame)).toMatchObject({ z: 50, ry: 25, tilt: true });
  expect(pose(5).rx).toBe(40);
  editLayerDepth(layer, 5, pose(5), 'rx', false);
  insertKey(layer, 3);
  for (const frame of [0, 3, 5, 10, 15, 20]) expect(pose(frame).rx).toBe(40);
  editLayerDepth(layer, 5, pose(5), 'rx', true);
  expect(pose(3).rx).toBe(24);
  expect(pose(10).rx).toBe(80);
  editLayerDepth(layer, 5, pose(5), 'rx', false);
  editLayerDepth(layer, 5, { ...pose(5), rx: 10 }, 'rx');
  editLayerDepth(layer, 5, pose(5), 'rx', true);
  for (const frame of [0, 3, 5, 10, 15, 20]) expect(pose(frame).rx).toBe(10);
});

it('edits the end of an old depth tween without flattening its start', () => {
  const layer = newLayer('Legacy');
  layer.keys = [0, 10].map((frame) => ({
    frame,
    shapes: [],
    spatial: { interpolate: frame === 0, depth: { ...defaultDepth, z: frame } },
  }));
  editLayerDepth(layer, 10, { ...defaultDepth, z: 80 }, 'z');
  expect(sampleSpatial(layer.keys, 5).depth!.z).toBe(40);
  editLayerDepth(layer, 5, sampleSpatial(layer.keys, 5).depth!, 'z', false);
  expect(sampleSpatial(layer.keys, 0).depth!.z).toBe(40);
  expect(sampleSpatial(layer.keys, 10).depth!.z).toBe(40);
});

it('samples rotation only on the selected placement, including F6 and copied exposures', () => {
  const layer = newLayer('Cards');
  const a = symbolInstance({ id: 'card', name: 'card', width: 40, height: 40, shapes: [] }, 0, 0);
  const b = { ...a, id: 'other' };
  const depth = { ...defaultDepth, tilt: true };
  layer.keys = [0, 10].map((frame) => ({
    frame,
    shapes: [a, b].map((shape, i) => ({
      ...shape,
      depth: {
        ...depth,
        rx: frame * 6,
        ry: frame * 4,
        ...(i === 0 ? { tweens: { rx: true } } : {}),
      },
    })),
  }));
  const sampled = sampleSpatial(layer.keys, 5);
  expect(sampled.instance(a.id, layer.keys[0].shapes[0].depth)).toMatchObject({ rx: 30, ry: 0 });
  expect(sampled.instance(b.id, layer.keys[0].shapes[1].depth)).toMatchObject({ rx: 0, ry: 0 });
  expect(copyFrames(layer, 5, 6).keys[0].shapes[0].depth?.rx).toBe(30);
  insertKey(layer, 5);
  expect(layer.keys[1].shapes.map((shape) => shape.depth!.rx)).toEqual([30, 0]);
  expect(layer.keys[1].spatial).toBeUndefined();
});

it('uses motion easing for enabled symbol axes in live playback and compiled HTML', () => {
  const { p, span } = liveGraphicFixture();
  const [, first, last] = p.layers[0].keys;
  span.ease = 'in';
  for (const [i, key] of [first, last].entries()) {
    key.spatial = { depth: { ...defaultDepth, z: i * 100, tweens: { z: true } } };
    const source = {
      ...defaultDepth,
      tilt: true,
      z: i * 160,
      rx: i * 80,
      ry: 10,
      tweens: { rx: true },
    };
    key.shapes[0].depth = toggleDepthAxis(source, 'z', false, { ...source, z: 5 });
  }
  const project = createLiveGraphics(p, span);
  const split = prepareTimelineKeyframe(project, project.layers[0].id, 6);
  const promoted = split.layers[0].keys.find((key) => key.frame === 6)!;
  expect(promoted.spatial?.depth?.z).toBe(50);
  expect(promoted.shapes[0].depth).toMatchObject({ z: 5, rx: 20, ry: 10 });
  const live = captureLiveMotionTimeline(() => ({ project, revision: 1 }));
  try {
    const middle = live.sample(6)[0].key;
    expect(middle.spatial?.depth?.z).toBe(50);
    const depth = middle.shapes[0].depth!;
    expect(depth).toMatchObject({ z: 5, rx: 20, ry: 10 });
    expect(toggleDepthAxis(depth, 'z', true, depth).z).toBe(40);
    expect(toggleDepthAxis(updateDepth(depth, 'z', { ...depth, z: 27 }), 'z', true, depth).z).toBe(
      27,
    );
    expect(
      prepareLiveHTMLTimeline(project).layers[0].keys.find((key) => key.frame === 6)!.shapes[0]
        .depth,
    ).toEqual(depth);
  } finally {
    live.dispose();
  }
});

it('rejects invalid depth channels and saved values', () => {
  for (const data of [
    { tweens: { z: 1 } },
    { tweens: { x: true } },
    { tweenValues: { z: 5 } },
    { tweens: { z: false }, tweenValues: { z: NaN } },
  ])
    expect(() => validateSpatial({ ...defaultDepth, ...data } as Depth, false)).toThrow(
      /depth tween/,
    );
});
