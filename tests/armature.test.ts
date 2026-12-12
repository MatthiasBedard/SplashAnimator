import { describe, expect, it } from 'vitest';
import { defaultDepth } from '../packages/document/src/camera';
import { newProject, validateProject, type Layer, type Project, type Vector } from '../packages/document/src';
import { loadProject, saveProject, type DirectoryStore } from '../packages/document/src/storage';
import {
  bakeArmatureLayer, constrainAngle, easeProgress, poseAt, solveForward, solveReach, wrapAngle,
} from '../packages/geometry/src/armature';
import {
  addChildBone, clearPose, createArmature, deleteBone, fitArmatureToDuration, reconcileArmatures, setBoneSettings, setPose, setPoseEase,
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
  it('preserves the pose layer’s depth keys when a bone pose regenerates artwork', () => {
    const p = arm();
    const spatial = { depth: { ...defaultDepth, z: 320, resize: true }, interpolate: true };
    rig(p).keys[0].spatial = structuredClone(spatial);
    rig(p).keys.push({ frame: 12, shapes: structuredClone(rig(p).keys[0].shapes),
      spatial: { depth: { ...defaultDepth, z: 80 } } });
    p.layers = setPose(p.layers, 'rig', { frame: 5, x: 0, y: 0, angles: [90, 0] }, p.duration);
    expect(rig(p).keys[0].spatial).toEqual(spatial);
    expect(rig(p).keys.at(-1)).toMatchObject({ frame: 12, spatial: { depth: { z: 80 } } });
    expect(rig(p).keys.at(-1)!.shapes).toEqual(rig(p).keys[5].shapes);
    expect(reconcileArmatures(p.layers, p.duration)).toBe(p.layers);
    validateProject(p);
  });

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
    expect(rig(p).keys.map(key => [key.frame, !!key.endOfLayer])).toEqual([[0, false], [8, false]]);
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

describe('pins, joint translation, springs and edits', () => {
  it('keeps a pinned bone in place while dragging another', async () => {
    const { solveReach: reach } = await import('../packages/geometry/src/armature');
    const p = arm();
    p.layers = addChildBone(p.layers, { layerId: 'rig', parent: 'upper', head: { x: 100, y: 0 }, tail: { x: 100, y: 60 },
      frame: 0, duration: p.duration, id: 'other' });
    p.layers = setBoneSettings(p.layers, 'rig', 'other', { pinned: true }, p.duration);
    const armature = rig(p).armature!;
    const index = armature.bones.findIndex(bone => bone.id === 'other');
    const before = solveForward(armature, poseAt(armature, 0))[index].tail;
    // Dragging the forearm tail: the shared upper arm may turn, the pinned branch bends to stay.
    const pose = reach(armature, poseAt(armature, 0), 1, { x: 120, y: 80 });
    near(solveForward(armature, pose)[index].tail, before, 1);
    // A pin on the dragged chain holds the bones above it.
    p.layers = setBoneSettings(p.layers, 'rig', 'other', { pinned: false }, p.duration);
    p.layers = setBoneSettings(p.layers, 'rig', 'upper', { pinned: true }, p.duration);
    const held = reach(rig(p).armature!, poseAt(rig(p).armature!, 0), 1, { x: 120, y: 80 });
    expect(held.angles[0]).toBe(0);
  });

  it('slides joints within their limits', () => {
    const p = arm();
    p.layers = setBoneSettings(p.layers, 'rig', 'upper', { fixed: true, slideX: { min: -20, max: 20 }, slideY: { min: 0, max: 0 } }, p.duration);
    const armature = rig(p).armature!;
    // Only sliding is allowed at the root and the elbow is locked out, so the arm moves along x.
    const locked = setBoneSettings(p.layers, 'rig', 'lower', { fixed: true }, p.duration);
    const stiff = locked.find(layer => layer.id === 'rig')!.armature!;
    const pose = solveReach(stiff, poseAt(stiff, 0), 1, { x: 250, y: 0 });
    expect(pose.shifts?.slice(0, 2)).toEqual([20, 0]);
    near(solveForward(stiff, pose)[1].tail, { x: 200, y: 0 });
    p.layers = setPose(p.layers, 'rig', { ...pose, frame: 6 }, p.duration);
    validateProject(p);
    expect(rig(p).armature!.poses[1].shifts).toEqual([20, 0, 0, 0]);
    // Shifts interpolate like angles.
    expect(poseAt(rig(p).armature!, 3).shifts?.[0]).toBeCloseTo(10, 9);
    expect(armature.bones[0].slideX).toEqual({ min: -20, max: 20 });
  });

  it('springs make bones lag and settle after the last pose', async () => {
    const { armatureFramePoses } = await import('../packages/geometry/src/armature');
    const p = arm();
    p.layers = setPose(p.layers, 'rig', { frame: 4, x: 0, y: 0, angles: [90, 0] }, p.duration);
    const stiff = rig(p).keys.length;
    p.layers = setBoneSettings(p.layers, 'rig', 'lower', { spring: { strength: 40, damping: 70 } }, p.duration);
    validateProject(p);
    const poses = armatureFramePoses(rig(p).armature!, p.duration);
    // The forearm trails the upper arm (it lags behind, so its own angle goes negative)...
    expect(poses[2].angles[1]).toBeLessThan(-1);
    // ...and keeps moving after the last pose key until it settles.
    expect(rig(p).keys.length).toBeGreaterThan(stiff);
    expect(Math.abs(poses.at(-1)!.angles[1])).toBeLessThan(0.5);
  });

  it('moves pose keys with inserted and removed frames', async () => {
    const { reconcileArmatures } = await import('../packages/geometry/src/armature-edit');
    const p = arm();
    p.layers = setPose(p.layers, 'rig', { frame: 4, x: 0, y: 0, angles: [90, 0] }, p.duration);
    const before = structuredClone(p.layers);
    // Insert 3 frames at frame 2: keys from 2 on move 3 later.
    const inserted = structuredClone(p.layers);
    const layer = inserted.find(item => item.id === 'rig')!;
    layer.keys = layer.keys.map(key => key.frame >= 2 ? { ...key, frame: key.frame + 3 } : key);
    let fixed = reconcileArmatures(inserted, p.duration, before).find(item => item.id === 'rig')!;
    expect(fixed.armature!.poses.map(pose => pose.frame)).toEqual([0, 7]);
    // Remove frames 1-2: the rest move 2 earlier.
    const removed = structuredClone(p.layers);
    const cut = removed.find(item => item.id === 'rig')!;
    cut.keys = cut.keys.filter(key => key.frame < 1 || key.frame > 2).map(key => key.frame > 2 ? { ...key, frame: key.frame - 2 } : key);
    fixed = reconcileArmatures(removed, p.duration, before).find(item => item.id === 'rig')!;
    expect(fixed.armature!.poses.map(pose => pose.frame)).toEqual([0, 2]);
    expect(fixed.keys.map(key => key.frame)).toEqual([0, 1, 2]);
  });

  it('carries edits made on a posed frame back to the rest artwork', async () => {
    const { absorbArmatureEdits } = await import('../packages/geometry/src/armature-edit');
    const p = arm();
    p.layers = setPose(p.layers, 'rig', { frame: 4, x: 0, y: 0, angles: [90, 0] }, p.duration);
    const before = structuredClone(rig(p));
    const after = structuredClone(before);
    const key = after.keys.find(item => item.frame === 4)!;
    // Recolor A, nudge B, and draw a new box near the forearm tail.
    key.shapes = key.shapes.map(shape => shape.id === 'A' ? { ...shape, fill: '#ff00ff' }
      : shape.id === 'B' ? { ...shape, x: shape.x + 5 } : shape);
    key.shapes.push(box('N', -10, 175, 10));
    const absorbed = absorbArmatureEdits(before, after, p.duration);
    const armature = absorbed.armature!;
    expect(armature.artwork.find(shape => shape.id === 'A')!.fill).toBe('#ff00ff');
    // B follows the forearm, which points down at frame 5, so a +5 x nudge is +5 along -y at rest.
    const restB = armature.artwork.find(shape => shape.id === 'B')!;
    near(restB, { x: 130, y: -15 });
    expect(armature.bindings.find(binding => binding.shapeId === 'N')!.boneId).toBe('lower');
    // The new box shows on every frame now, in the bone's pose.
    expect(absorbed.keys[0].shapes.some(shape => shape.id === 'N')).toBe(true);
    const shown = absorbed.keys.find(item => item.frame === 4)!.shapes.find(shape => shape.id === 'N')!;
    near(shown, { x: -10, y: 175 });
    p.layers = p.layers.map(item => item.id === 'rig' ? absorbed : item);
    validateProject(p);
  });
});

describe('armatures in frame scripts', () => {
  it('poses an armature from embedded script code and shows it in the preview artwork', async () => {
    const { armatureKernel } = await import('../packages/geometry/src/armature-kernel');
    const { armaturePosesKey, createStageArmatures, readArmaturePoses } = await import('../packages/scripting/src/stage-armature');
    const { captureStagePlacements } = await import('../packages/scripting/src/stage-placements');
    const { applyStagePresentation } = await import('../packages/scripting/src/stage-transform');
    const p = arm();
    p.layers = setPose(p.layers, 'rig', { frame: 4, x: 0, y: 0, angles: [90, 0] }, p.duration);
    const capture = (await captureStagePlacements(p.layers, p, false, p.duration))!;
    expect(capture.armaturesAt(4)[0]).toMatchObject({ layerId: 'rig', name: 'Armature', pose: { angles: [90, 0] } });
    // Rebuild both functions from source text, as the sandboxed worker does, to prove they are self-contained.
    const kernel = new Function(`return (${armatureKernel.toString()})()`)();
    const create = new Function(`return (${createStageArmatures.toString()})`)() as typeof createStageArmatures;
    const state: Record<string, never> = {};
    const stage = create(capture.armaturesAt(4), state, armaturePosesKey, kernel);
    expect(stage.getArmature('Nope')).toBeUndefined();
    const armature = stage.getArmature('Armature')!;
    expect(armature.bones).toEqual(['Bone_1', 'Bone_2']);
    expect(armature.scripted).toBe(false);
    armature.setAngle('Bone_1', 0).reach('Bone_2', { x: 120, y: 60 });
    near(armature.tail('Bone_2'), { x: 120, y: 60 }, 2);
    expect(armature.scripted).toBe(true);
    const [entry] = readArmaturePoses(state[armaturePosesKey]);
    expect(entry[0]).toBe('rig');
    // The next frame's script picks up the scripted pose.
    const later = create(capture.armaturesAt(5), state, armaturePosesKey, kernel).getArmature('Armature')!;
    near(later.tail('Bone_2'), { x: 120, y: 60 }, 2);
    // The preview shows the scripted pose on every frame of the armature.
    const shown = applyStagePresentation(p, state).layers.find(layer => layer.id === 'rig')!;
    const forearm = shown.keys.at(-1)!.shapes.find(shape => shape.id === 'C')!;
    const expected = solveForward(rig(p).armature!, { x: 0, y: 0, angles: entry[3] })[1];
    expect(Math.hypot(forearm.x - expected.head.x, forearm.y - expected.head.y)).toBeLessThan(90);
    expect(shown.keys).not.toEqual(rig(p).keys);
    later.reset();
    expect(state[armaturePosesKey]).toBeUndefined();
    expect(() => readArmaturePoses([['rig', 0, 0, [Number.NaN]]])).toThrow(/Invalid/);
    expect(() => applyStagePresentation(p, { [armaturePosesKey]: [['ghost', 0, 0, [0, 0]]] } as never)).toThrow(/Unknown/);
  });
});

describe('scripted armature poses in replays', () => {
  it('compiles each scripted pose once and switches to it on the recorded ticks', async () => {
    const { exportScriptReplayHTML } = await import('../packages/export-web/src');
    const p = arm();
    const entry: [string, number, number, number[]] = ['rig', 0, 0, [90, 0]];
    const poses = [
      { frame: 0, tick: 0 },
      { frame: 1, tick: 1, armaturePoses: [entry] },
      { frame: 2, tick: 2 },
      { frame: 3, tick: 3, armaturePoses: [] },
    ];
    const html = exportScriptReplayHTML(p, poses, []);
    expect(html).toContain('"armatureVariants":[[');
    const recorded = JSON.parse(html.match(/const poses=(\[.*?\]);/)![1]);
    expect(recorded.map((pose: { armatures?: unknown }) => pose.armatures)).toEqual([undefined, [['rig', 0]], undefined, []]);
    expect(() => exportScriptReplayHTML(p, [{ frame: 0, tick: 0 }, { frame: 1, tick: 1, armaturePoses: [['ghost', 0, 0, [0, 0]]] }], []))
      .toThrow(/Unknown replay armature/);
    expect(() => exportScriptReplayHTML(p, [{ frame: 0, tick: 0 }, { frame: 1, tick: 1, armaturePoses: [['rig', 0, 0, [0]]] }], []))
      .toThrow(/Unknown replay armature/);
  });
});

describe('armatures inside symbols', () => {
  it('validates a rig saved on a symbol timeline layer', () => {
    const p = arm();
    const layer = structuredClone(rig(p));
    p.layers = p.layers.filter(item => item.id !== 'rig');
    p.symbols = [{ id: 'puppet', name: 'Puppet', width: 10, height: 10, shapes: [],
      timeline: { duration: p.duration, keys: [], layers: [layer] } }];
    validateProject(p);
    layer.armature!.poses[0].angles = [0];
    expect(() => validateProject(p)).toThrow();
  });
});

describe('duplicating armature layers', () => {
  it('gives the copy its own artwork ids and armature name', async () => {
    const { duplicateLayer } = await import('../packages/animation/src/layers');
    const p = arm();
    const copyId = duplicateLayer(p, 'rig');
    validateProject(p);
    const copy = p.layers.find(layer => layer.id === copyId)!;
    expect(copy.armature!.name).toBe('Armature copy');
    const ids = new Set(copy.armature!.artwork.map(shape => shape.id));
    expect(rig(p).armature!.artwork.some(shape => ids.has(shape.id))).toBe(false);
    expect(copy.armature!.bindings.every(binding => ids.has(binding.shapeId))).toBe(true);
    expect(copy.keys[0].shapes.map(shape => shape.id).sort()).toEqual([...ids].sort());
    // Re-baking the copy keeps the copied ids.
    expect(bakeArmatureLayer(copy, p.duration).keys[0].shapes.map(shape => shape.id).sort()).toEqual([...ids].sort());
  });
});

describe('timeline commands on pose layers', () => {
  const posed = () => {
    const p = arm();
    p.layers = setPose(p.layers, 'rig', { frame: 4, x: 0, y: 0, angles: [90, 0] }, p.duration);
    return p;
  };
  const follow = async (p: Project, command: (q: Project) => Project | void) => {
    const { reconcileArmatures } = await import('../packages/geometry/src/armature-edit');
    const before = structuredClone(p.layers);
    const q = structuredClone(p);
    const out = command(q) ?? q;
    out.layers = reconcileArmatures(out.layers, out.duration, before);
    validateProject(out);
    return out;
  };
  const insert = async (p: Project, at: number, action: 'frame' | 'key' | 'blank') => {
    const { prepareTimelineRowInsertions } = await import('../apps/editor/src/timeline-keyframe');
    return follow(p, q => prepareTimelineRowInsertions(q, ['rig'], at, action, () => {}));
  };
  const poses = (p: Project) => rig(p).armature!.poses.map(pose => pose.frame);

  it('stretches the span with inserted frames and shrinks it with removed ones', async () => {
    const { editLayerFrameRanges } = await import('../packages/animation/src/timeline');
    let p = await insert(posed(), 2, 'frame');
    expect(poses(p)).toEqual([0, 5]);
    expect(rig(p).keys.map(key => key.frame)).toEqual([0, 1, 2, 3, 4, 5]);
    p = await follow(p, q => editLayerFrameRanges(q, ['rig'], 1, 2, 'remove'));
    expect(poses(p)).toEqual([0, 3]);
  });

  it('ends the span at a blank keyframe and shows blank frames after it', async () => {
    let p = await insert(posed(), 8, 'blank');
    expect(poses(p)).toEqual([0, 4]);
    expect(rig(p).armature!.end).toBe(8);
    const last = rig(p).keys.at(-1)!;
    expect([last.frame, last.shapes.length, !!last.endOfLayer]).toEqual([8, 0, false]);
    // Inside the interpolated frames too.
    p = await insert(posed(), 2, 'blank');
    expect(poses(p)).toEqual([0]);
    expect(rig(p).armature!.end).toBe(2);
    expect(rig(p).keys.map(key => [key.frame, key.shapes.length > 0])).toEqual([[0, true], [2, false]]);
    // Frames inserted after the span's end stay blank; frames inserted in the span stretch it.
    p = await insert(p, 1, 'frame');
    expect(rig(p).armature!.end).toBe(3);
  });

  it('turns an inserted keyframe into a pose key', async () => {
    const p = await insert(posed(), 8, 'key');
    expect(poses(p)).toEqual([0, 4, 8]);
    expect(rig(p).armature!.poses[2].angles).toEqual([90, 0]);
  });

  it('moves a pose key dragged along the timeline', async () => {
    const { prepareTimelineFrameMove } = await import('../apps/editor/src/timeline-frame-move');
    const p = await follow(posed(), q => prepareTimelineFrameMove(q, [{ sourceId: 'rig', targetId: 'rig' }], 4, 4, 9));
    expect(poses(p)).toEqual([0, 9]);
    expect(rig(p).keys.at(-1)!.frame).toBe(9);
    // Back over the frames in between.
    const back = await follow(posed(), q => prepareTimelineFrameMove(q, [{ sourceId: 'rig', targetId: 'rig' }], 4, 4, 2));
    expect(poses(back)).toEqual([0, 2]);
    expect(back.layers.find(layer => layer.id === 'rig')!.armature!.poses[1].angles).toEqual([90, 0]);
  });

  it('leaves a consistent layer alone, as undo restores it', async () => {
    const { reconcileArmatures } = await import('../packages/geometry/src/armature-edit');
    const p = posed();
    const other = await insert(p, 2, 'frame');
    // Undo hands back the earlier layers while the last known state is the later one.
    expect(reconcileArmatures(p.layers, p.duration, other.layers)).toBe(p.layers);
  });

  it('moves depth keys on a held pose with inserted frames', async () => {
    const p = posed();
    const held = rig(p).keys.find(key => key.frame === 4)!;
    rig(p).keys.splice(rig(p).keys.indexOf(held) + 1, 0,
      { frame: 7, shapes: structuredClone(held.shapes), spatial: { depth: { ...defaultDepth, z: 80 } } });
    validateProject(p);
    const out = await insert(p, 2, 'frame');
    expect(poses(out)).toEqual([0, 5]);
    expect(rig(out).keys.find(key => key.spatial)).toMatchObject({ frame: 8, spatial: { depth: { z: 80 } } });
  });
});

describe('pose easing curves', () => {
  const posed = () => {
    const p = arm();
    p.layers = setPose(p.layers, 'rig', { frame: 4, x: 0, y: 0, angles: [90, 0] }, p.duration);
    return p;
  };

  it('evaluates every timeline ease template the same way tweens do', async () => {
    const { armatureKernel } = await import('../packages/geometry/src/armature-kernel');
    const { evaluatedMotionProgress } = await import('../packages/document/src/motion-ease');
    const { MOTION_EASE_TEMPLATES, motionEaseTemplate } = await import('../packages/document/src/motion-ease-presets');
    const kernel = armatureKernel();
    for (const template of MOTION_EASE_TEMPLATES) {
      const ease = motionEaseTemplate(template.id as never);
      for (const t of [0.1, 0.25, 0.5, 0.75, 0.9])
        expect(kernel.curveProgress(t, ease as never), template.id).toBeCloseTo(evaluatedMotionProgress(t, ease), 3);
    }
  });

  it('stores a curve on the span start, replaces the numeric ease, and poses with it', async () => {
    const { setPoseCurve, poseSpanEase } = await import('../packages/geometry/src/armature-edit');
    const p = posed();
    p.layers = setPoseEase(p.layers, 'rig', 0, 50, p.duration);
    const numeric = poseSpanEase(rig(p).armature!.poses[0]);
    expect(typeof numeric === 'object' && numeric.kind).toBe('cubic');
    p.layers = setPoseCurve(p.layers, 'rig', 0, 'in', p.duration);
    validateProject(p);
    const first = rig(p).armature!.poses[0];
    expect(first.curve).toBe('in');
    expect(first.ease).toBeUndefined();
    expect(poseAt(rig(p).armature!, 2).angles[0]).toBeCloseTo(90 * 0.25, 4);
    p.layers = setPoseCurve(p.layers, 'rig', 0, 'linear', p.duration);
    expect(rig(p).armature!.poses[0].curve).toBeUndefined();
    expect(() => setPoseCurve(p.layers, 'rig', 4, 'in', p.duration)).toThrow(/pose key after/);
  });

  it('matches the numeric ease with its cubic stand-in', async () => {
    const { poseSpanEase } = await import('../packages/geometry/src/armature-edit');
    const { evaluatedMotionProgress } = await import('../packages/document/src/motion-ease');
    for (const ease of [-100, -40, 30, 100])
      for (const t of [0.2, 0.5, 0.8])
        expect(evaluatedMotionProgress(t, poseSpanEase({ frame: 0, x: 0, y: 0, angles: [], ease })), String(ease)).toBeCloseTo(easeProgress(t, ease), 3);
  });

  it('rejects a pose that has both a curve and an ease', () => {
    const p = posed();
    rig(p).armature!.poses[0] = { ...rig(p).armature!.poses[0], ease: 20, curve: 'in' };
    expect(() => validateProject(p)).toThrow();
  });

  it('shows a Pose easing lane whose spans follow the pose keys', async () => {
    const { timelineLanes, laneSpans } = await import('../apps/editor/src/timeline-lanes');
    const p = posed();
    const lanes = timelineLanes(p, rig(p));
    const lane = lanes.find(item => item.label === 'Pose easing')!;
    expect(lane.kind).toBe('tween');
    expect(laneSpans(rig(p), lane).map(span => [span.id, span.start, span.end])).toEqual([['pose:0', 0, 4]]);
  });
});
