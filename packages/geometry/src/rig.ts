import type { Armature, ArmaturePose, Point, Vector } from '@splash/document';
import {
  boneIndex, createArmaturePoser, poseAt, restPose, solveAim, solveForward, solveReach, withPoseKey,
  type BoneState, type ReachOptions,
} from './armature';

/*
 * Rig: the code-facing handle on an armature.
 *
 * This is the API the editor's Bone tool uses, and the one scripts are meant to get later: read
 * bones by name, take a pose at a frame, turn joints or reach for a point with IK, and write the
 * result back as a pose keyframe. Nothing here touches editor state; every write returns a new
 * armature, so callers decide how to store it (undo history, a scripted frame, a test).
 *
 *   const rig = createRig(layer.armature!);
 *   const pose = rig.poseAt(12);
 *   pose.reach('hand', { x: 300, y: 120 });
 *   pose.rotate('head', -15);
 *   layer.armature = rig.withPose(pose.toKey(12));
 */

export type RigBoneInfo = {
  id: string;
  name: string;
  parent?: string;
  length: number;
  fixed: boolean;
  limits?: { min: number; max: number };
};

export type Rig = ReturnType<typeof createRig>;
export type RigPose = ReturnType<Rig['rest']>;

export function createRig(armature: Armature) {
  const poser = createArmaturePoser(armature);
  const bones: RigBoneInfo[] = armature.bones.map(bone => ({
    id: bone.id,
    name: bone.name,
    ...(bone.parentId ? { parent: armature.bones.find(item => item.id === bone.parentId)!.name } : {}),
    length: bone.length,
    fixed: !!bone.fixed,
    ...(bone.minAngle !== undefined ? { limits: { min: bone.minAngle, max: bone.maxAngle! } } : {}),
  }));
  const find = (bone: string | number) => {
    const index = typeof bone === 'number' ? bone : boneIndex(armature, bone);
    if (!Number.isInteger(index) || index < 0 || index >= armature.bones.length)
      throw Error(`No bone named ${JSON.stringify(bone)} in armature ${armature.name}.`);
    return index;
  };

  /** A mutable pose session. Reads reflect every change made through it. */
  function session(start: ArmaturePose) {
    let pose: ArmaturePose = { ...start, angles: [...start.angles] };
    let states: BoneState[] | undefined;
    const placed = () => states ??= solveForward(armature, pose);
    const set = (next: ArmaturePose) => { pose = next; states = undefined; return api; };
    const api = {
      /** The bone's own angle: relative to its parent, or to the stage for the root. */
      angle: (bone: string | number) => pose.angles[find(bone)],
      /** The bone's direction on the stage, in degrees. */
      worldAngle: (bone: string | number) => placed()[find(bone)].angle,
      head: (bone: string | number): Point => ({ ...placed()[find(bone)].head }),
      tail: (bone: string | number): Point => ({ ...placed()[find(bone)].tail }),
      position: (): Point => ({ x: pose.x, y: pose.y }),
      setAngle(bone: string | number, degrees: number) {
        if (!Number.isFinite(degrees)) throw Error('Angles must be finite numbers.');
        const angles = [...pose.angles];
        angles[find(bone)] = degrees;
        return set({ ...pose, angles });
      },
      rotate: (bone: string | number, degrees: number) => api.setAngle(bone, api.angle(bone) + degrees),
      /** Move the whole armature by its root joint. */
      moveTo(x: number, y: number) {
        if (![x, y].every(Number.isFinite)) throw Error('Positions must be finite numbers.');
        return set({ ...pose, x, y });
      },
      /** IK: bend the chain above `bone` so its tail (or `options.grip`) reaches the target. */
      reach: (bone: string | number, target: Point, options?: ReachOptions) =>
        set(solveReach(armature, pose, find(bone), target, options)),
      /** Point one bone at a target without moving its parents. */
      aim: (bone: string | number, target: Point) => set(solveAim(armature, pose, find(bone), target)),
      /** The posed artwork for this pose, in the armature's stacking order. */
      artwork: (): Vector[] => poser(pose),
      /** This pose as a pose keyframe record. */
      toKey: (frame: number, ease?: number): ArmaturePose =>
        ({ frame, x: pose.x, y: pose.y, angles: [...pose.angles], ...(ease ? { ease } : {}) }),
    };
    return api;
  }

  return {
    name: armature.name,
    bones,
    bone: (name: string) => bones[find(name)],
    /** A pose session starting from the rest pose. */
    rest: () => session(restPose(armature)),
    /** A pose session starting from what the timeline shows at a frame. */
    poseAt: (frame: number) => session(poseAt(armature, frame)),
    /** Pose keyframes as saved. */
    poseKeys: () => armature.poses.map(pose => ({ ...pose, angles: [...pose.angles] })),
    /** A new armature with this pose keyframe written (replacing one at the same frame). */
    withPose: (key: ArmaturePose): Armature => {
      if (!Number.isSafeInteger(key.frame) || key.frame < armature.poses[0].frame ||
          (armature.end !== undefined && key.frame >= armature.end))
        throw Error('Pose keys must lie inside the armature span.');
      return withPoseKey(armature, key);
    },
  };
}
