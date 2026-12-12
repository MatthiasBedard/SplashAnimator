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
  hasCamera,
  sceneCamera,
  sampleSpatial,
} from '../packages/document/src/camera';
import { cameraRenderer, cameraRig } from '../packages/stage/src/camera-render';
import { paintBoxBlur } from '../packages/stage/src/box-blur';
import { prepareTimelineKeyframe } from '../apps/editor/src/timeline-keyframe';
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
