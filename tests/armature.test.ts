import { describe, expect, it } from 'vitest';
import { newProject, validateProject, type Layer, type Project, type Vector } from '../packages/document/src';
import { loadProject, saveProject, type DirectoryStore } from '../packages/document/src/storage';
import {
  bakeArmatureLayer, constrainAngle, easeProgress, poseAt, solveForward, solveReach, wrapAngle,
} from '../packages/geometry/src/armature';
import {
  addChildBone, clearPose, createArmature, deleteBone, fitArmatureToDuration, setBoneSettings, setPose, setPoseEase,
} from '../packages/geometry/src/armature-edit';
import { createRig } from '../packages/geometry/src/rig';

function box(id: string, x: number, y: number, size = 20): Vector {
  return { id, kind: 'rectangle', x, y, width: size, height: size, rotation: 0, fill: '#336699', stroke: '#000000',
    strokeWidth: 1, points: [] };
}
function stroke(id: string): Vector {
  // A horizontal pencil stroke from (0,100) to (200,100).
  const points = Array.from({ length: 21 }, (_, i) => ({ x: i * 10, y: 0 }));
  return { id, kind: 'path', x: 0, y: 100, width: 200, height: 0, rotation: 0, fill: '#000000', fillEnabled: false,
    stroke: '#000000', strokeWidth: 4, points };
}
function project(shapes: Vector[], duration = 20): Project {
  const p = newProject();
  p.duration = duration;
  p.layers[0].drawingMode = 'object';
  p.layers[0].keys[0].shapes = shapes;
  return p;
}
const near = (a: { x: number; y: number }, b: { x: number; y: number }, digits = 6) => {
  expect(a.x).toBeCloseTo(b.x, digits);
  expect(a.y).toBeCloseTo(b.y, digits);
};

/** Upper arm A (0..100 on x) and forearm B (100..180), joined at the elbow. */
function arm() {
  const p = project([box('A', 40, -10), box('B', 130, -10), box('C', 170, -10)]);
  const first = createArmature(p.layers, {
    head: { x: 0, y: 0 }, tail: { x: 100, y: 0 },
    from: { layerId: p.layers[0].id, shapeId: 'A' }, to: { layerId: p.layers[0].id, shapeId: 'B' },
    frame: 0, duration: p.duration, ids: { layer: 'rig', armature: 'arm', bone: 'upper' },
  });
  p.layers = addChildBone(first.layers, {
    layerId: 'rig', parent: 'upper', head: { x: 100, y: 0 }, tail: { x: 180, y: 0 }, frame: 0,
    duration: p.duration, id: 'lower', pressed: 'B', to: { layerId: p.layers[0].id, shapeId: 'C' },
  });
  return p;
}
const rig = (p: Project) => p.layers.find(layer => layer.id === 'rig')!;

describe('armature kinematics', () => {
  it('wraps, constrains and eases angles', () => {
    expect(wrapAngle(190)).toBe(-170);
    expect(wrapAngle(-180)).toBe(180);
    expect(constrainAngle({ minAngle: -45, maxAngle: 45 }, 80)).toBe(45);
    expect(constrainAngle({ minAngle: -45, maxAngle: 45 }, 350)).toBe(-10);
    expect(easeProgress(0.5, 100)).toBe(0.75);
    expect(easeProgress(0.5, -100)).toBe(0.25);
  });

  it('builds an instance armature on a new pose layer above the source', () => {
    const p = arm();
    validateProject(p);
    expect(p.layers.map(layer => layer.id)).toEqual([p.layers[0].id, 'rig']);
    expect(p.layers[0].keys[0].shapes).toEqual([]);
    const armature = rig(p).armature!;
    expect(armature.bones.map(bone => [bone.name, bone.parentId])).toEqual([['Bone_1', undefined], ['Bone_2', 'upper']]);
    // B had its head on the new bone, so it now follows the forearm; C follows the forearm's tail.
    expect(armature.bindings).toEqual([
      { shapeId: 'A', boneId: 'upper' }, { shapeId: 'B', boneId: 'lower' }, { shapeId: 'C', boneId: 'lower' },
    ]);
    expect(rig(p).keys.map(key => key.frame)).toEqual([0]);
  });

  it('reaches a target with IK and keeps the root pinned', () => {
    const p = arm();
    const armature = rig(p).armature!;
    const target = { x: 60, y: 120 };
    const pose = solveReach(armature, poseAt(armature, 0), 1, target);
    const states = solveForward(armature, pose);
    near(states[1].tail, target, 2);
    near(states[0].head, { x: 0, y: 0 });
    // Bones keep their lengths.
    expect(Math.hypot(states[0].tail.x, states[0].tail.y)).toBeCloseTo(100, 6);
  });

  it('respects joint limits and switched-off joints', () => {
    const p = arm();
    p.layers = setBoneSettings(p.layers, 'rig', 'lower', { limits: { min: -30, max: 30 } }, p.duration);
    let armature = rig(p).armature!;
    const bent = solveReach(armature, poseAt(armature, 0), 1, { x: 0, y: 60 });
    expect(Math.abs(bent.angles[1])).toBeLessThanOrEqual(30 + 1e-9);
    p.layers = setBoneSettings(p.layers, 'rig', 'upper', { fixed: true }, p.duration);
    armature = rig(p).armature!;
    const still = solveReach(armature, poseAt(armature, 0), 1, { x: 0, y: 60 });
    expect(still.angles[0]).toBe(0);
  });

  it('bakes pose keys into ordinary keys and turns joints between them', () => {
    const p = arm();
    const armature = rig(p).armature!;
    p.layers = setPose(p.layers, 'rig', { frame: 10, x: 0, y: 0, angles: [90, 0] }, p.duration);
    validateProject(p);
    const layer = rig(p);
    expect(layer.keys.map(key => key.frame)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    // Halfway the upper arm has turned 45 degrees: A rotated about the shoulder, not slid.
    const a = layer.keys[5].shapes.find(shape => shape.id === 'A')!;
    expect(a.rotation).toBeCloseTo(45, 9);
    near(a, { x: 40 * Math.SQRT1_2 + 10 * Math.SQRT1_2, y: 40 * Math.SQRT1_2 - 10 * Math.SQRT1_2 });
    // Rest artwork is untouched.
    expect(layer.armature!.artwork).toEqual(armature.artwork);
    p.layers = setPoseEase(p.layers, 'rig', 4, 100, p.duration);
    expect(rig(p).keys[5].shapes.find(shape => shape.id === 'A')!.rotation).toBeCloseTo(90 * 0.75, 9);
    p.layers = clearPose(p.layers, 'rig', 10, p.duration);
    expect(rig(p).keys.map(key => key.frame)).toEqual([0]);
    expect(() => clearPose(p.layers, 'rig', 0, p.duration)).toThrow(/first pose/);
  });

  it('adds bones drawn in a posed frame in the right rest place', () => {
    const p = arm();
    p.layers = setPose(p.layers, 'rig', { frame: 5, x: 0, y: 0, angles: [90, 0] }, p.duration);
    // At frame 5 the arm points down; draw a finger from the forearm tail (0,180) to (0,220).
    p.layers = addChildBone(p.layers, { layerId: 'rig', parent: 'lower', head: { x: 0, y: 180 },
      tail: { x: 0, y: 220 }, frame: 5, duration: p.duration, id: 'finger' });
    const armature = rig(p).armature!;
    const finger = armature.bones.find(bone => bone.id === 'finger')!;
    near(finger, { x: 180, y: 0 });
    expect(finger.angle).toBeCloseTo(0, 9);
    const states = solveForward(armature, poseAt(armature, 5));
    near(states[2].tail, { x: 0, y: 220 });
  });

  it('bends a drawing with shape bones', () => {
    const p = project([stroke('S')]);
    const made = createArmature(p.layers, {
      head: { x: 0, y: 100 }, tail: { x: 100, y: 100 }, from: { layerId: p.layers[0].id, shapeId: 'S' },
      frame: 0, duration: p.duration, ids: { layer: 'rig', armature: 'snake', bone: 'b1' },
    });
    p.layers = addChildBone(made.layers, { layerId: 'rig', parent: 'b1', head: { x: 100, y: 100 },
      tail: { x: 200, y: 100 }, frame: 0, duration: p.duration, id: 'b2', pressed: 'S' });
    expect(rig(p).armature!.skins).toEqual([{ shapeId: 'S', boneIds: ['b1', 'b2'] }]);
    p.layers = setPose(p.layers, 'rig', { frame: 4, x: 0, y: 100, angles: [0, 90] }, p.duration);
    validateProject(p);
    const bent = rig(p).keys.find(key => key.frame === 4)!.shapes[0];
    const world = bent.points.map(point => ({ x: point.x + bent.x, y: point.y + bent.y }));
    // The first half stays put, the far end swings down around the joint at (100,100).
    near(world[0], { x: 0, y: 100 }, 3);
    near(world.at(-1)!, { x: 100, y: 200 }, 3);
  });

  it('deletes bones and dissolves the armature with the root', () => {
    const p = arm();
    p.layers = deleteBone(p.layers, 'rig', 'lower', p.duration);
    expect(rig(p).armature!.bindings.every(binding => binding.boneId === 'upper')).toBe(true);
    p.layers = deleteBone(p.layers, 'rig', 'upper', p.duration);
    expect(rig(p).armature).toBeUndefined();
    expect(rig(p).keys[0].shapes.map(shape => shape.id)).toEqual(['A', 'B', 'C']);
    validateProject(p);
  });

  it('keeps a span that ends at the next source key', () => {
    const p = project([box('A', 0, 0), box('B', 50, 0)]);
    p.layers[0].keys.push({ frame: 8, shapes: [box('Z', 0, 0)] });
    const made = createArmature(p.layers, {
      head: { x: 10, y: 10 }, tail: { x: 60, y: 10 }, from: { layerId: p.layers[0].id, shapeId: 'A' },
      to: { layerId: p.layers[0].id, shapeId: 'B' }, frame: 3, duration: p.duration,
      ids: { layer: 'rig', armature: 'a', bone: 'b' },
    });
    p.layers = made.layers;
    validateProject(p);
    expect(rig(p).keys.map(key => [key.frame, !!key.endOfLayer])).toEqual([[0, false], [8, true]]);
    expect(() => setPose(p.layers, 'rig', { frame: 9, x: 10, y: 10, angles: [0] }, p.duration)).toThrow(/span/);
    const short = fitArmatureToDuration(rig(p), 6);
    expect(short.keys.map(key => key.frame)).toEqual([0]);
  });

  it('rejects broken armature records', () => {
    const p = arm();
    const broken = structuredClone(p);
    rig(broken).armature!.poses[0].angles.pop();
    expect(() => validateProject(broken)).toThrow(/pose angles/);
    const orphan = structuredClone(p);
    rig(orphan).armature!.bones[1].parentId = 'nobody';
    expect(() => validateProject(orphan)).toThrow(/parent/);
  });

  it('saves and loads an armature layer', async () => {
    const p = arm();
    const files = new Map<string, string>();
    const store: DirectoryStore = {
      exists: async path => files.has(path),
      read: async path => {
        const file = files.get(path);
        if (file === undefined) throw Error('Missing directory entry.');
        return file;
      },
      writeNew: async (path, contents) => { files.set(path, contents); },
      commit: async (path, contents) => { files.set(path, contents); },
    };
    await saveProject(store, p, null);
    const loaded = (await loadProject(store)).project;
    expect(rig(loaded).armature).toEqual(rig(p).armature);
  });
});

describe('rig scripting API', () => {
  it('reads bones, poses by name and writes pose keys', () => {
    const p = arm();
    const r = createRig(rig(p).armature!);
    expect(r.bones.map(bone => bone.name)).toEqual(['Bone_1', 'Bone_2']);
    expect(r.bone('Bone_2').parent).toBe('Bone_1');
    const pose = r.poseAt(0).rotate('Bone_1', 90);
    near(pose.tail('Bone_2'), { x: 0, y: 180 });
    pose.reach('Bone_2', { x: 120, y: 60 });
    near(pose.tail('Bone_2'), { x: 120, y: 60 }, 2);
    const armature = r.withPose(pose.toKey(6, 50));
    expect(armature.poses.map(key => [key.frame, key.ease])).toEqual([[0, undefined], [6, 50]]);
    const layer: Layer = bakeArmatureLayer({ ...rig(p), armature }, p.duration);
    near(createRig(armature).poseAt(6).tail('Bone_2'), { x: 120, y: 60 }, 2);
    expect(layer.keys.length).toBe(7);
    expect(() => r.bone('Nope')).toThrow(/No bone/);
  });
});

describe('armature upkeep', () => {
  it('trims poses past a shortened timeline and repairs moved keys', async () => {
    const { reconcileArmatures } = await import('../packages/geometry/src/armature-edit');
    let p = arm();
    p.layers = setPose(p.layers, 'rig', { frame: 12, x: 0, y: 0, angles: [45, 10] }, p.duration);
    // A timeline command shortens the scene to 8 frames and trims keys, but not poses.
    p.duration = 8;
    rig(p).keys = rig(p).keys.filter(key => key.frame < 8);
    validateProject(p);
    p.layers = reconcileArmatures(p.layers, p.duration);
    expect(rig(p).armature!.poses.map(pose => pose.frame)).toEqual([0]);
    expect(rig(p).keys.map(key => key.frame)).toEqual([0]);
    // An inserted frame shifted the keys: they are re-baked from the rig.
    p = arm();
    p.layers = setPose(p.layers, 'rig', { frame: 4, x: 0, y: 0, angles: [45, 10] }, p.duration);
    rig(p).keys = rig(p).keys.map(key => key.frame >= 2 ? { ...key, frame: key.frame + 1 } : key);
    const fixed = reconcileArmatures(p.layers, p.duration);
    expect(fixed.find(layer => layer.id === 'rig')!.keys.map(key => key.frame)).toEqual([0, 1, 2, 3, 4]);
    expect(reconcileArmatures(fixed, p.duration)).toBe(fixed);
  });

  it('gives a whole Merge Drawing frame shape bones', () => {
    const p = project([stroke('S1'), { ...stroke('S2'), y: 110 }]);
    p.layers[0].drawingMode = 'merge';
    const made = createArmature(p.layers, {
      head: { x: 0, y: 100 }, tail: { x: 100, y: 100 }, from: { layerId: p.layers[0].id, shapeId: 'S1' },
      frame: 0, duration: p.duration, ids: { layer: 'rig', armature: 'a', bone: 'b1' },
    });
    p.layers = made.layers;
    validateProject(p);
    expect(rig(p).armature!.skins!.map(skin => skin.shapeId)).toEqual(['S1', 'S2']);
    expect(p.layers[0].keys[0].shapes).toEqual([]);
    expect(rig(p).drawingMode).toBe('object');
  });
});
