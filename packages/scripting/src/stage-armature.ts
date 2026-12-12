import type { Layer, Project } from '../../document/src';
import type { KernelBone } from '../../geometry/src/armature-kernel';
import { armatureKernel } from '../../geometry/src/armature-kernel';
import { armatureSpan, bakeArmatureLayer, poseAtFrame } from '../../geometry/src/armature';
import type { ScriptState } from './timeline';

/*
 * Armatures in frame scripts: `stage.getArmature(name)` returns the armature layer's pose session
 * (the same kernel API the editor's rig uses), so a script can turn joints, reach with IK or move
 * the whole rig. A scripted pose overrides the timeline's pose for that armature until the script
 * calls `reset()`. Only the pose crosses back to the host, as one state entry per armature:
 * [layerId, x, y, angles, shifts?].
 */

export const armaturePosesKey = '$splashArmaturePoses';
export type ScriptArmature = {
  readonly layerId: string;
  readonly name: string;
  readonly bones: readonly (KernelBone & { readonly name: string })[];
  /** What the timeline shows on this frame. */
  readonly pose: { readonly x: number; readonly y: number; readonly angles: readonly number[]; readonly shifts?: readonly number[] };
};
export type ArmaturePoseEntry = [string, number, number, number[]] | [string, number, number, number[], number[]];

/** Read the scripted pose entries from script state, rejecting anything malformed. */
export function readArmaturePoses(value: unknown): ArmaturePoseEntry[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 1000) throw Error('Invalid scripted armature poses.');
  const seen = new Set<string>();
  const finite = (item: unknown) => typeof item === 'number' && Number.isFinite(item) && Math.abs(item) <= 1e7;
  return value.map(entry => {
    if (!Array.isArray(entry) || (entry.length !== 4 && entry.length !== 5)) throw Error('Invalid scripted armature pose.');
    const [layerId, x, y, angles, shifts] = entry;
    if (typeof layerId !== 'string' || !layerId || layerId.length > 200 || seen.has(layerId) || !finite(x) || !finite(y) ||
        !Array.isArray(angles) || !angles.length || angles.length > 1000 || !angles.every(finite) ||
        (entry.length === 5 && (!Array.isArray(shifts) || shifts.length !== angles.length * 2 || !shifts.every(finite))))
      throw Error('Invalid scripted armature pose.');
    seen.add(layerId);
    return entry.length === 5
      ? [layerId, x, y, [...angles], [...shifts]] as ArmaturePoseEntry
      : [layerId, x, y, [...angles]] as ArmaturePoseEntry;
  });
}

/** The armatures a script can reach on one frame: root-timeline armature layers inside their span. */
export function captureArmatures(layers: readonly Layer[], duration: number) {
  const rigs = layers.flatMap(layer => layer.armature ? [{ layer, armature: layer.armature }] : []);
  const descriptors = rigs.map(({ layer, armature }) => ({
    layerId: layer.id,
    name: armature.name,
    bones: armature.bones.map(bone => ({ ...bone })),
  }));
  return {
    identity: rigs.map(({ layer, armature }) => [layer.id, armature]),
    at(frame: number): ScriptArmature[] {
      return rigs.flatMap(({ armature }, i) => {
        const span = armatureSpan(armature, duration);
        if (frame < span.start || frame >= span.end) return [];
        const { x, y, angles, shifts } = poseAtFrame(armature, frame, duration);
        return [{ ...descriptors[i], bones: descriptors[i].bones.map(bone => ({ ...bone })),
          pose: { x, y, angles: [...angles], ...(shifts ? { shifts: [...shifts] } : {}) } }];
      });
    },
  };
}

/**
 * Embedded in the frame worker with `.toString()`: no outside references. `kernel` is the
 * armature kernel instance; `armatures` are this frame's descriptors.
 */
export function createStageArmatures(armatures: readonly ScriptArmature[], state: ScriptState, stateKey: string,
  kernel: ReturnType<typeof armatureKernel>) {
  const entries = (): ArmaturePoseEntry[] => Array.isArray(state[stateKey]) ? state[stateKey] as unknown as ArmaturePoseEntry[] : [];
  function store(layerId: string, pose?: { x: number; y: number; angles: number[]; shifts?: number[] }) {
    const next = entries().filter(entry => entry[0] !== layerId);
    if (pose) next.push(pose.shifts?.some(value => value !== 0)
      ? [layerId, pose.x, pose.y, [...pose.angles], [...pose.shifts]]
      : [layerId, pose.x, pose.y, [...pose.angles]]);
    if (next.length) state[stateKey] = next as unknown as ScriptState[string];
    else delete state[stateKey];
  }
  return {
    getArmature(name: string, layerId?: string) {
      if (typeof name !== 'string' || !name.trim() || name.length > 200 || (layerId !== undefined && typeof layerId !== 'string'))
        throw Error('Invalid armature lookup.');
      const found = armatures.filter(item => item.name === name && (layerId === undefined || item.layerId === layerId));
      if (found.length > 1) throw Error('Ambiguous armature name: ' + name + '. Supply its layer ID.');
      const armature = found[0];
      if (!armature) return undefined;
      const shown = { frame: 0, x: armature.pose.x, y: armature.pose.y, angles: [...armature.pose.angles],
        ...(armature.pose.shifts ? { shifts: [...armature.pose.shifts] } : {}) };
      // Pick up where an earlier frame's script left the pose; reset() goes back to the timeline.
      const entry = entries().find(item => item[0] === armature.layerId);
      const scripted = entry && entry[3].length === armature.bones.length
        ? { frame: 0, x: entry[1], y: entry[2], angles: [...entry[3]], ...(entry[4] ? { shifts: [...entry[4]] } : {}) }
        : shown;
      const api = kernel.poseSession({ bones: armature.bones }, shown, pose => store(armature.layerId, pose), scripted);
      return Object.freeze(Object.defineProperties(api, {
        name: { value: armature.name, enumerable: true },
        layerId: { value: armature.layerId, enumerable: true },
        bones: { value: Object.freeze(armature.bones.map(bone => bone.name)), enumerable: true },
        scripted: { get: () => entries().some(item => item[0] === armature.layerId), enumerable: true },
      })) as typeof api & { readonly name: string; readonly layerId: string; readonly bones: readonly string[]; readonly scripted: boolean };
    },
  };
}

/** Show scripted poses: each overridden armature layer holds its script pose across its span. */
export function applyStageArmatures(project: Project, state?: ScriptState): Project {
  const poses = readArmaturePoses(state?.[armaturePosesKey]);
  if (!poses.length) return project;
  const byLayer = new Map(poses.map(entry => [entry[0], entry]));
  let matched = 0;
  const layers = project.layers.map(layer => {
    const entry = byLayer.get(layer.id);
    if (!entry || !layer.armature) return layer;
    if (entry[3].length !== layer.armature.bones.length) throw Error('Invalid scripted armature pose.');
    matched++;
    const start = layer.armature.poses[0].frame;
    const pose = { frame: start, x: entry[1], y: entry[2], angles: entry[3], ...(entry[4] ? { shifts: entry[4] } : {}) };
    // Springs follow the timeline; a scripted pose is placed directly.
    const bones = layer.armature.bones.map(bone => {
      const rest = { ...bone };
      delete rest.spring;
      return rest;
    });
    return bakeArmatureLayer({ ...layer, armature: { ...layer.armature, bones, poses: [pose] } }, project.duration);
  });
  if (matched !== byLayer.size) throw Error('Unknown scripted armature.');
  return { ...project, layers };
}
