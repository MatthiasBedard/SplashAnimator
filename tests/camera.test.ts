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
import { symbolInstance } from '../packages/geometry/src/symbols';
import { cameraRenderer, cameraRig, cameraTargetNames } from '../packages/stage/src/camera-render';
import { paintBoxBlur } from '../packages/stage/src/box-blur';
import { prepareTimelineTween, timelineTweenRange } from '../apps/editor/src/timeline-tween';
import { prepareAutomaticTimelineTween } from '../apps/editor/src/timeline-tween-automatic';
import { centerView, dollyView, orbitView } from '../apps/editor/src/camera-controls';
import { observerPose } from '../apps/editor/src/camera-preview';
import { cameraPath, type PathEdge } from '../apps/editor/src/camera-path';
import {
  beginCurveDrag,
  curveSegments,
  pickCurve,
  previewCurve,
} from '../apps/editor/src/camera-curve-editor';
import { editCameraValues, setCameraFieldMode } from '../apps/editor/src/camera-properties';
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
it('samples a cubic camera path and preserves the shot when F6 splits eased axes', () => {
  const p = scene(),
    layer = p.layers[1],
    timing = layer.keys[0].spatial!;
  timing.cameraCurve = { out: { x: 30, y: -160, z: 40 }, in: { x: -75, y: -80, z: 80 } };
  timing.ease = 'in';
  timing.cameraEases = { y: 'out' };
  const before = Array.from({ length: 11 }, (_, at) => sceneCamera(p, at).camera);
  expect(before[5].y).toBeCloseTo(-56.25);
  expect(before[5].z).toBeGreaterThan(20);
  expect(cameraPath(layer).lines[0][5]).toMatchObject({ y: before[5].y, z: before[5].z });
  insertKey(layer, 4);
  validateProject(p);
  before.forEach((pose, at) => {
    for (const axis of ['x', 'y', 'z'] as const)
      expect(sceneCamera(p, at).camera[axis]).toBeCloseTo(pose[axis], 5);
  });
  timing.cameraCurve.out.x = NaN;
  layer.keys[0].spatial!.cameraCurve = timing.cameraCurve;
  expect(() => validateProject(p)).toThrow(/curve handles/);
});

it('orbits around the sampled 3D curve while preserving the pivot projection and distance', () => {
  const p = scene();
  const key = p.layers[1].keys[0].spatial!;
  key.cameraCurve = { out: { x: 20, y: -180, z: 120 }, in: { x: -20, y: -20, z: 60 } };
  const pivot = sceneCamera(p, 5).camera;
  const start = { ...observerPose(p.width), roll: 15 };
  const prefs = { sensitivity: 0.25, invert: false };
  const moved = orbitView(start, pivot, 180, -60, prefs);
  expect(moved.yaw).toBeCloseTo(start.yaw - 45);
  expect(moved.pitch).toBeCloseTo(start.pitch + 15);
  const rig = cameraRig(p);
  const view = (pose: typeof start) => {
    const lens = cameraRenderer(rig, 5, sampleSpatial, paintBoxBlur, pose);
    return lens.view(p.width / 2 + pivot.x, p.height / 2 + pivot.y, pivot.z - lens.home);
  };
  const original = view(start);
  view(moved).forEach((coordinate, i) => expect(coordinate).toBeCloseTo(original[i], 8));
  const back = orbitView(moved, pivot, -180, 60, prefs);
  for (const axis of ['x', 'y', 'z'] as const) expect(back[axis]).toBeCloseTo(start[axis], 8);
  expect(orbitView(start, pivot, 0, 900, prefs).pitch).toBe(-89.9);
  expect(orbitView(start, pivot, 0, 900, { ...prefs, invert: true }).pitch).toBe(89.9);
  expect(orbitView(start, pivot, 0, 0, prefs)).toBe(start);
});

it('centers the orbit point and preserves framing when zooming or changing segments', () => {
  const p = scene();
  const rig = cameraRig(p);
  const start = { ...observerPose(p.width), roll: -15 };
  const pivot = { x: -180, y: 65, z: -90 };
  const next = { x: 420, y: -100, z: 460 };
  const position = (pose: typeof start, point = pivot) => {
    const lens = cameraRenderer(rig, 0, sampleSpatial, paintBoxBlur, pose);
    const view = lens.view(p.width / 2 + point.x, p.height / 2 + point.y, point.z - lens.home);
    return [...lens.screen(view), Math.hypot(...view)];
  };
  const original = position(start);
  const closer = dollyView(start, pivot, -120);
  const zoomed = position(closer);
  expect(zoomed[0]).toBeCloseTo(original[0]);
  expect(zoomed[1]).toBeCloseTo(original[1]);
  expect(zoomed[2]).toBeLessThan(original[2]);
  const back = dollyView(closer, pivot, 120);
  for (const axis of ['x', 'y', 'z'] as const) expect(back[axis]).toBeCloseTo(start[axis]);
  const centered = centerView(closer, pivot);
  const stepped = centerView(centered, next, pivot);
  for (const result of [position(centered), position(stepped, next)]) {
    expect(result[0]).toBeCloseTo(p.width / 2);
    expect(result[1]).toBeCloseTo(p.height / 2);
    expect(result[2]).toBeCloseTo(zoomed[2]);
  }
  let pose = stepped;
  for (let i = 0; i < 30; i++) pose = dollyView(pose, next, -1000);
  expect(position(pose, next)[2]).toBeCloseTo(start.near * 2);
  expect(pose).toMatchObject({
    yaw: start.yaw,
    pitch: start.pitch,
    roll: start.roll,
    zoom: start.zoom,
  });
});

it('picks the nearest projected path span with perspective-correct time and depth', () => {
  const edge: PathEdge = { start: 10, a: [0, 0], b: [100, 0], z0: 100, z1: 300, t0: 0, t1: 1 };
  const edges: PathEdge[] = [{ ...edge, start: 0, a: [0, 5], b: [100, 5] }, edge];
  expect(pickCurve(edges, [50, 1], 7, false)).toEqual({ start: 10, time: 0.25, depth: 150 });
  expect(pickCurve(edges, [50, 1], 7, true)).toEqual({ start: 10, time: 0.5, depth: 200 });
  expect(pickCurve(edges, [50, 14], 7, false)).toBeUndefined();
  expect(pickCurve([{ ...edge, b: edge.a }], [0, 0], 7, false)).toBeUndefined();
});

it('pulls an eased camera segment through the grabbed point without moving its keys', () => {
  const project = scene(),
    layer = project.layers[1];
  const timing = layer.keys[0].spatial!;
  timing.cameraEases = { x: 'in', y: 'out' };
  timing.cameraCurve = { out: { x: 25, y: -80, z: 0 }, in: { x: -55, y: -50, z: 0 } };
  const before = structuredClone(layer);
  const lens = cameraRenderer(cameraRig(project), 0, sampleSpatial, paintBoxBlur, {
    ...defaultCamera,
    orthographic: true,
  });
  const edges: PathEdge[] = [{ start: 0, a: [0, 0], b: [100, 0], z0: 500, z1: 500, t0: 0, t1: 1 }];
  const drawing = { lens, edges, handles: [], start: 0, unit: 1 };
  const segments = curveSegments(layer);
  const drag = beginCurveDrag(drawing, [50, 0], segments, 1, 1)!;
  expect(drag.move([51, 0], false)).toBeUndefined();
  const original = sampleSpatial(layer.keys, 5).camera!;
  const moved = previewCurve(layer, drag.segment, drag.move([57, -21], false)!);
  const pose = sampleSpatial(moved.keys, 5).camera!;
  expect(pose.x).toBeCloseTo(original.x + 7);
  expect(pose.y).toBeCloseTo(original.y - 21);
  expect(pose.z).toBeCloseTo(original.z);
  const shifted = previewCurve(layer, drag.segment, drag.move([57, -21], true)!);
  const deep = sampleSpatial(shifted.keys, 5).camera!;
  expect(deep.z).toBeCloseTo(original.z + 21);
  expect(deep.x).toBeCloseTo(original.x);
  expect(deep.y).toBeCloseTo(original.y);
  expect(moved.keys.map((k) => k.spatial!.camera)).toEqual(
    before.keys.map((k) => k.spatial!.camera),
  );
  expect(layer).toEqual(before);
});

it('tracks named placements, script bindings, offsets and switches smoothly back to manual aim', () => {
  const p = scene(),
    layer = p.layers[1];
  p.width = 400;
  p.height = 240;
  const def = { id: 'actor', name: 'Actor', width: 40, height: 40, shapes: [] };
  p.symbols = [def];
  const hero = { ...symbolInstance(def, 80, 100), instanceName: 'Hero' };
  const friend = {
    ...symbolInstance(def, 280, 100),
    instanceName: 'Friend',
    symbolPlayback: { mode: 'movie' as const, firstFrame: 0 },
  };
  p.layers[0].keys[0].shapes = [hero, friend];
  expect(cameraTargetNames(p)).toEqual(['Friend', 'Hero']);
  const a = layer.keys[0].spatial!,
    b = layer.keys[1].spatial!;
  a.camera = { ...defaultCamera, target: { kind: 'instance', name: 'Hero' } };
  b.camera = {
    ...defaultCamera,
    target: { kind: 'instance', name: 'Friend' },
    targetOffsetX: 40,
    targetEase: 100,
  };
  const lens = (frame: number, values?: Record<string, string>) =>
    cameraRenderer(cameraRig(p), frame, sampleSpatial, paintBoxBlur, undefined, undefined, values);
  expect(lens(0).screen(lens(0).view(100, 120, 0))[0]).toBeCloseTo(200);
  expect(lens(5).c.yaw).toBeCloseTo(0);
  expect(lens(5).c.targetOffsetX).toBe(0);
  a.cameraTweens = ['targetOffsetX', 'targetEase'];
  expect(lens(5).c.targetOffsetX).toBe(20);
  expect(lens(5).c.targetEase).toBe(50);
  expect(lens(5).screen(lens(5).view(245, 120, 0))[0]).toBeCloseTo(200);
  a.camera.target = { kind: 'variable', name: 'focusActor' };
  a.camera.yaw = 7;
  expect(lens(0).c.yaw).toBe(7);
  expect(lens(0, { focusActor: 'Hero' }).c.yaw).toBeLessThan(0);
  expect(lens(0, { focusActor: 'Friend' }).c.yaw).toBeGreaterThan(0);
  delete b.camera.target;
  expect(lens(5, { focusActor: 'Hero' }).c.yaw).toBeGreaterThan(
    lens(0, { focusActor: 'Hero' }).c.yaw,
  );
  expect(lens(10).c.yaw).toBe(0);
  insertKey(layer, 3);
  expect(layer.keys[1].spatial!.camera!.target).toEqual(a.camera.target);
  p.layers[0].detached = true;
  expect(lens(0, { focusActor: 'Friend' }).c.yaw).toBe(7);
});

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

it('shares unchecked camera edits across cuts without adding keys or changing other channels', () => {
  const p = scene(),
    layer = p.layers[1];
  layer.keys[0].spatial!.cameraTweens = ['x', 'yaw'];
  insertKey(layer, 14, true);
  layer.keys.push({ frame: 17, shapes: [], spatial: { camera: { ...defaultCamera, x: 700 } } });
  layer.keys.push({ frame: 19, shapes: [], endOfLayer: true });
  const shared = {
    zoom: 145,
    depthScale: 1.05,
    fog: true,
    fogColor: '#442211',
    dof: true,
    targetOffsetX: 33,
    targetEase: 50,
    shake: true,
    orthographic: true,
  };
  const edit = (frame: number, patch: Partial<typeof defaultCamera>) =>
    editCameraValues(
      layer,
      frame,
      { ...sceneCamera(p, frame).camera, ...patch },
      defaultCamera,
      movementTweens,
    );
  edit(5, shared);
  expect(layer.keys.map((key) => key.frame)).toEqual([0, 10, 14, 17, 19]);
  for (const frame of [0, 5, 10, 13, 17, 18])
    expect(sceneCamera(p, frame).camera).toMatchObject(shared);
  expect(sceneCamera(p, 5).camera.x).toBe(100);
  expect(sceneCamera(p, 17).camera.x).toBe(700);
  for (const frame of [14, 19]) expect(sceneCamera(p, frame).layer).toBeUndefined();
  editCameraValues(
    layer,
    15,
    { ...sceneCamera(p, 0).camera, blur: 24 },
    defaultCamera,
    movementTweens,
  );
  expect(sceneCamera(p, 17).camera.blur).toBe(24);
  expect(sceneCamera(p, 15).layer).toBeUndefined();
  edit(4, { x: 42, zoom: 135 });
  expect(layer.keys.map((key) => key.frame)).toEqual([0, 4, 10, 14, 17, 19]);
  expect(sceneCamera(p, 4).camera).toMatchObject({ x: 42, yaw: 24 });
  for (const frame of [0, 4, 10, 17]) expect(sceneCamera(p, frame).camera.zoom).toBe(135);
  validateProject(p);
});

it('freezes the displayed value, preserves muted curves across F6 and replaces them on a shared edit', () => {
  const p = scene(),
    layer = p.layers[1],
    start = layer.keys[0].spatial!;
  start.cameraCurve = { out: { x: 300, y: 20, z: 10 }, in: { x: -25, y: 30, z: 0 } };
  start.cameraEases = { x: 'in' };
  layer.keys[1].spatial!.camera!.zoom = 200;
  const poses = Array.from({ length: 11 }, (_, frame) => sceneCamera(p, frame).camera);
  setCameraFieldMode(layer, 'x', false, poses[5]);
  setCameraFieldMode(layer, 'zoom', false, poses[5]);
  insertKey(layer, 4);
  validateProject(p);
  for (let frame = 0; frame <= 10; frame++) {
    const camera = sceneCamera(p, frame).camera;
    expect(camera.x).toBe(poses[5].x);
    expect(camera.zoom).toBe(150);
    expect(camera.y).toBeCloseTo(poses[frame].y);
  }
  editCameraValues(
    layer,
    6,
    { ...sceneCamera(p, 6).camera, zoom: 75 },
    defaultCamera,
    movementTweens,
  );
  setCameraFieldMode(layer, 'x', true, poses[5]);
  setCameraFieldMode(layer, 'zoom', true, poses[5]);
  expect(layer.keys.every((key) => !key.spatial?.cameraTweenValues)).toBe(true);
  for (let frame = 0; frame <= 10; frame++) {
    expect(sceneCamera(p, frame).camera.x).toBeCloseTo(poses[frame].x);
    expect(sceneCamera(p, frame).camera.zoom).toBe(75);
  }
  editCameraValues(
    layer,
    10,
    { ...sceneCamera(p, 10).camera, zoom: 135 },
    defaultCamera,
    movementTweens,
  );
  expect(sceneCamera(p, 7).camera.zoom).toBeCloseTo(105);
  validateProject(p);
});

it('reads legacy per-key settings and keeps switches aligned on F6', () => {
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
  setCameraFieldMode(p.layers[1], 'focus', false, sceneCamera(p, 5).camera);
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
  const loaded = (await loadProject(store)).project;
  expect(loaded).toEqual(p);
  setCameraFieldMode(loaded.layers[1], 'focus', true, sceneCamera(loaded, 5).camera);
  expect(sceneCamera(loaded, 10).camera.focus).toBe(300);
  loaded.layers[1].keys[0].spatial!.cameraTweenValues = { zoom: -5 };
  expect(() => validateProject(loaded)).toThrow(/Invalid camera lens/);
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
