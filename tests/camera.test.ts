import { it, expect } from 'vitest';
import {
  newProject,
  newLayer,
  validateProject,
  insertKey,
  type Vector,
} from '../packages/document/src';
import { saveProject, loadProject, type DirectoryStore } from '../packages/document/src/storage';
import {
  defaultCamera,
  defaultDepth,
  movementTweens,
  hasCamera,
  sceneCamera,
  sampleSpatial,
} from '../packages/document/src/camera';
import { cameraRenderer, cameraRig } from '../packages/stage/src/camera-render';
import { paintBoxBlur } from '../packages/stage/src/box-blur';
import { prepareTimelineTween, timelineTweenRange } from '../apps/editor/src/timeline-tween';
import { prepareAutomaticTimelineTween } from '../apps/editor/src/timeline-tween-automatic';
import { cameraPath } from '../apps/editor/src/camera-path';
import { cameraSegments, changeCameraEase } from '../apps/editor/src/camera-tween';
import { motionEaseTemplate } from '../packages/document/src/motion-ease-presets';
import {
  prepareTimelineFrameInsertion,
  prepareTimelineKeyframe,
} from '../apps/editor/src/timeline-keyframe';
import { copyFrames } from '../packages/animation/src/frame-exposures';
import { exportHTML } from '../packages/export-web/src';

function scene() {
  const p = newProject();
  const layer = newLayer('Camera');
  layer.cameraLayer = true;
  layer.keys[0].spatial = { camera: { ...defaultCamera, fogColor: '#000000' }, interpolate: true };
  insertKey(layer, 10);
  layer.keys[1].spatial!.camera = {
    ...defaultCamera,
    x: 200,
    focus: 300,
    fogColor: '#ffffff',
    yaw: 60,
  };
  p.layers.push(layer);
  return p;
}
it('uses real camera key positions and per-axis motion without connecting cuts or blanks', () => {
  const p = scene(),
    layer = p.layers[1];
  const start = layer.keys[0].spatial!;
  start.cameraEases = { x: 'in', y: 'out' };
  Object.assign(layer.keys[1].spatial!.camera!, { y: 80, z: 150 });
  layer.keys[1].spatial!.interpolate = false;
  layer.keys.push(
    { frame: 14, shapes: [], spatial: { camera: { ...defaultCamera, x: 40 }, interpolate: true } },
    { frame: 16, shapes: [] },
    { frame: 20, shapes: [], spatial: { camera: { ...defaultCamera, y: 10 } } },
    { frame: 22, shapes: [], endOfLayer: true },
  );
  const path = cameraPath(layer);
  expect(path.dots).toEqual([0, 10, 14, 20].map((frame) => sceneCamera(p, frame).camera));
  expect(path.lines).toHaveLength(1);
  expect(path.lines[0][5]).toEqual({ x: 50, y: 60, z: 75 });
  start.cameraTweens = ['x', 'y'];
  expect(cameraPath(layer).lines[0].at(-1)).toEqual(sceneCamera(p, 9).camera);
  start.cameraTweens = ['yaw'];
  expect(cameraPath(layer).lines).toEqual([]);
});

it('previews a split camera path without mutating the track and bounds long curves', () => {
  const layer = scene().layers[1];
  layer.keys[0].spatial!.ease = 'in';
  const original = structuredClone(layer);
  const draft = { ...defaultCamera, x: 80, z: -200 };
  const path = cameraPath(layer, { frame: 5, camera: draft });
  expect(path.dots).toHaveLength(3);
  expect(path.lines[0].at(-1)).toEqual(draft);
  expect(path.lines[1][0]).toEqual(draft);
  expect(layer).toEqual(original);
  layer.keys[1].frame = 99999;
  layer.keys[0].spatial!.cameraEases = { x: 'out' };
  const long = cameraPath(layer);
  expect(long.lines[0].length).toBeLessThanOrEqual(129);
  expect(long.lines[0].at(-1)).toEqual(layer.keys[1].spatial!.camera);
});

it('holds unchecked properties, restores their curves and keeps switches aligned on F6', () => {
  const p = scene(),
    layer = p.layers[1],
    start = layer.keys[0].spatial!,
    end = layer.keys[1].spatial!.camera!;
  start.cameraTweens = [...movementTweens];
  Object.assign(end, {
    zoom: 200,
    depthScale: 3,
    fog: true,
    fogStrength: 100,
    dof: true,
    shake: true,
  });
  changeCameraEase(start, 'out', 'focus');
  expect(sceneCamera(p, 5).camera).toMatchObject({
    x: 100,
    yaw: 30,
    zoom: 100,
    depthScale: 1,
    focus: 0,
    fog: false,
    fogColor: '#000000',
    fogStrength: 50,
    dof: false,
    shake: false,
  });
  expect(sceneCamera(p, 10).camera).toEqual(end);
  expect(cameraSegments(layer.keys, 'focus')).toHaveLength(0);
  start.cameraTweens = ['focus', 'fog', 'fogColor', 'zoom', 'depthScale'];
  expect(cameraSegments(layer.keys, 'focus')[0].ease).toBe('out');
  expect(sceneCamera(p, 4).camera.fog).toBe(false);
  expect(sceneCamera(p, 5).camera).toMatchObject({
    x: 0,
    yaw: 0,
    focus: 225,
    fog: true,
    fogColor: '#808080',
    zoom: 150,
    depthScale: 2,
  });
  for (const at of [3, 5, 7]) {
    const split = prepareTimelineKeyframe(p, layer.id, at);
    for (let i = 0; i <= 10; i++) {
      const camera = sceneCamera(split, i).camera;
      expect(camera.fog).toBe(i >= 5);
      expect(camera.focus).toBeCloseTo(sceneCamera(p, i).camera.focus);
      expect(camera.x).toBe(i === 10 ? 200 : 0);
    }
  }
  start.cameraTweens = [];
  expect(sceneCamera(p, 9).camera).toEqual(start.camera);
  start.cameraTweens = ['x', 'x'];
  expect(() => validateProject(p)).toThrow(/camera tween properties/);
});
it('uses shared and per-property camera easing across key splits and holds', () => {
  const p = scene(),
    layer = p.layers[1];
  const range = timelineTweenRange(p, layer.id, 4);
  expect(range).toEqual({ start: 0, end: 10 });
  const eased = prepareTimelineTween(p, layer.id, {
    ...range,
    kind: 'motion',
    affine: false,
    createEndpoints: false,
    ease: 'in',
  });
  const keys = eased.layers[1].keys;
  changeCameraEase(keys[0].spatial!, 'out', 'focus');
  keys[0].spatial!.rollRotation = { direction: 'clockwise', turns: 2 };
  changeCameraEase(keys[0].spatial!, motionEaseTemplate('sine-in'), 'yaw');
  expect(cameraSegments(keys, 'focus')[0]).toMatchObject({ ease: 'out', inherited: false });
  expect(cameraSegments(keys, 'x')[0]).toMatchObject({ ease: 'in', inherited: true });
  expect(sceneCamera(eased, 5).camera).toMatchObject({
    x: 50,
    focus: 225,
    fogColor: '#404040',
    roll: 180,
  });
  expect(sceneCamera(p, 5).camera.x).toBe(100);
  const split = prepareTimelineKeyframe(eased, layer.id, 5);
  for (let frame = 0; frame <= 10; frame++) {
    for (const name of ['x', 'focus', 'yaw', 'roll'] as const)
      expect(sceneCamera(split, frame).camera[name]).toBeCloseTo(
        sceneCamera(eased, frame).camera[name],
        6,
      );
  }
  const held = prepareTimelineFrameInsertion(eased, layer.id, 3, 'remove-motion');
  expect(sceneCamera(held, 5).camera.x).toBe(0);
  expect(sceneCamera(held, 10).camera.x).toBe(200);
  expect(cameraSegments(held.layers[1].keys)).toEqual([]);
  const restored = prepareAutomaticTimelineTween(held, layer.id, 3, 'motion');
  expect(sceneCamera(restored, 5).camera.x).toBe(100);
  expect(restored.layers[1].keys.every((key) => key.shapes.length === 0)).toBe(true);
});
it('protects camera keys, cuts, locks and timing channel names', () => {
  const p = scene(),
    layer = p.layers[1];
  const apply = () =>
    prepareTimelineTween(p, layer.id, {
      start: 0,
      end: 10,
      kind: 'motion',
      affine: false,
      createEndpoints: true,
      ease: 'in-out',
    });
  layer.locked = true;
  expect(apply).toThrow(/unlocked/);
  layer.locked = false;
  insertKey(layer, 6, true);
  expect(apply).toThrow(/adjacent/);
  Object.assign(layer.keys[0].spatial!, { cameraEases: { fog: 'out' } });
  expect(() => validateProject(p)).toThrow(/channel/);
});
it('leaves flat exports on the normal path', () => {
  const p = newProject();
  expect(hasCamera(p)).toBe(false);
  expect(exportHTML(p)).not.toContain('cameraRenderer');
});
it('inserts a sampled pose without shifting the shot and retains depth on copy', () => {
  const p = scene(),
    l = p.layers[1];
  const next = prepareTimelineKeyframe(p, l.id, 5);
  expect(next.layers[1].keys[1].spatial?.camera).toMatchObject({
    x: 100,
    yaw: 30,
    focus: 150,
    fogColor: '#808080',
  });
  expect(sceneCamera(next, 7).camera.x).toBeCloseTo(140);
  expect(copyFrames(l, 4, 8).keys[0].spatial?.camera?.yaw).toBe(24);
  expect(l.keys.length).toBe(2);
});
it('uses the top visible camera, blank keys cut through and a hidden camera falls back', () => {
  const p = scene(),
    l = newLayer('Cut');
  l.cameraLayer = true;
  l.keys[0].spatial = { camera: { ...defaultCamera, z: 400 } };
  p.layers.push(l);
  insertKey(l, 6, true);
  expect(sceneCamera(p, 4).camera.z).toBe(400);
  expect(sceneCamera(p, 6).camera.x).toBe(120);
  p.layers[1].visible = false;
  expect(sceneCamera(p, 7).camera).toEqual(defaultCamera);
});
it('persists spatial keys and attachment and rejects invalid camera data', async () => {
  const p = scene();
  p.camera = { ...defaultCamera, roll: 20 };
  p.cameraTweenDefaults = ['x', 'zoom'];
  p.layers[1].keys[0].spatial!.cameraTweens = ['z', 'focus'];
  changeCameraEase(p.layers[1].keys[0].spatial!, 'in');
  changeCameraEase(p.layers[1].keys[0].spatial!, motionEaseTemplate('back-out'), 'zoom');
  p.layers[0].keys[0].spatial = { depth: { ...defaultDepth, z: 400, resize: true } };
  p.layers[0].detached = true;
  const files = new Map<string, string>();
  const store: DirectoryStore = {
    read: async (path) => files.get(path)!,
    exists: async (path) => files.has(path),
    writeNew: async (k, v) => {
      files.set(k, v);
    },
    commit: async (k, v) => {
      files.set(k, v);
    },
  };
  await saveProject(store, p, null);
  expect((await loadProject(store)).project).toEqual(p);
  p.layers[1].keys[0].spatial!.camera!.near = NaN;
  expect(() => validateProject(p)).toThrow();
});
it('composes instance and layer depth, leaves HUD slots fixed and respects opt-in order', () => {
  const p = newProject();
  const shape: Vector = {
    id: 'v',
    kind: 'rectangle',
    x: 100,
    y: 20,
    width: 40,
    height: 40,
    rotation: 0,
    fill: '#ff0000',
    stroke: '#ffffff',
    strokeWidth: 0,
    points: [],
    depth: { ...defaultDepth, z: -80, sort: true },
  };
  const layer = p.layers[0],
    hud = newLayer('HUD'),
    far = newLayer('far');
  layer.keys[0].shapes = [shape];
  layer.keys[0].spatial = { depth: { ...defaultDepth, z: 30 }, interpolate: true };
  insertKey(layer, 10);
  layer.keys[1].shapes[0].depth!.z = -100;
  hud.detached = true;
  p.layers.push(hud, far);
  const lens = cameraRenderer(cameraRig(p), 5, sampleSpatial, paintBoxBlur);
  const batches = lens.batches(
    p.layers.map((l) => ({ id: l.id, shapes: [{ id: 'v' }] })),
    false,
  );
  expect(batches.map((b) => b.id)).toEqual([far.id, hud.id, layer.id]);
  expect(batches[1].plane).toBeUndefined();
  expect(batches[2].plane?.depth).toBeCloseTo(lens.home - 60);
});
