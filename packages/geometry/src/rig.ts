import type { Armature, ArmaturePose, Vector } from '@splash/document';
import { armatureKernel, type ReachOptions } from './armature-kernel';
import { boneIndex, createArmaturePoser, poseAt, poseAtFrame, restPose, withPoseKey } from './armature';

/*
 * Rig: the code-facing handle on an armature.
 *
 * The editor's Bone tool and frame scripts (`stage.getArmature`) share one pose API: the
 * `poseSession` of the armature kernel. Read bones by name, take a pose at a frame, turn or slide
 * joints, reach for a point with IK, and write the result back as a pose keyframe. Nothing here
 * touches editor state; every write returns a new armature, so callers decide how to store it.
 *
 *   const rig = createRig(layer.armature!);
 *   const pose = rig.poseAt(12);
 *   pose.reach('hand', { x: 300, y: 120 });
 *   pose.rotate('head', -15);
 *   layer.armature = rig.withPose(pose.toKey(12));
 */

const kernel = armatureKernel();

export type RigBoneInfo = {
  id: string;
  name: string;
  parent?: string;
  length: number;
  fixed: boolean;
  limits?: { min: number; max: number };
  pinned: boolean;
  slideX?: { min: number; max: number };
  slideY?: { min: number; max: number };
  spring?: { strength: number; damping: number };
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
    pinned: !!bone.pinned,
    ...(bone.slideX ? { slideX: { ...bone.slideX } } : {}),
    ...(bone.slideY ? { slideY: { ...bone.slideY } } : {}),
    ...(bone.spring ? { spring: { ...bone.spring } } : {}),
  }));
  const find = (bone: string) => {
    const index = boneIndex(armature, bone);
    if (index < 0) throw Error(`No bone named ${JSON.stringify(bone)} in armature ${armature.name}.`);
    return index;
  };

  /** A mutable pose session. Reads reflect every change made through it; changes chain. */
  function session(start: ArmaturePose) {
    const base = kernel.poseSession(armature, start);
    type Point = { x: number; y: number };
    const api = {
      angle: base.angle, worldAngle: base.worldAngle, head: base.head, tail: base.tail,
      position: base.position, offset: base.offset, pose: base.pose,
      setAngle: (bone: string | number, degrees: number) => (base.setAngle(bone, degrees), api),
      rotate: (bone: string | number, degrees: number) => (base.rotate(bone, degrees), api),
      moveTo: (x: number, y: number) => (base.moveTo(x, y), api),
      slide: (bone: string | number, x: number, y: number) => (base.slide(bone, x, y), api),
      reach: (bone: string | number, target: Point, options?: ReachOptions) => (base.reach(bone, target, options), api),
      aim: (bone: string | number, target: Point) => (base.aim(bone, target), api),
      reset: () => (base.reset(), api),
      /** The posed artwork for this pose, in the armature's stacking order. */
      artwork: (): Vector[] => poser(base.pose()),
      /** This pose as a pose keyframe record. */
      toKey: (frame: number, ease?: number): ArmaturePose => {
        const { x, y, angles, shifts } = base.pose();
        return { frame, x, y, angles, ...(shifts?.some(Boolean) ? { shifts } : {}), ...(ease ? { ease } : {}) };
      },
    };
    return api;
  }

  return {
    name: armature.name,
    bones,
    bone: (name: string) => bones[find(name)],
    /** A pose session starting from the rest pose. */
    rest: () => session(restPose(armature)),
    /** A pose session starting from the pose keys at a frame (without springs). */
    poseAt: (frame: number) => session(poseAt(armature, frame)),
    /** A pose session starting from what the stage shows at a frame, springs included. */
    shownAt: (frame: number, duration: number) => session(poseAtFrame(armature, frame, duration)),
    /** Pose keyframes as saved. */
    poseKeys: () => armature.poses.map(pose => structuredClone(pose)),
    /** A new armature with this pose keyframe written (replacing one at the same frame). */
    withPose: (key: ArmaturePose): Armature => {
      if (!Number.isSafeInteger(key.frame) || key.frame < armature.poses[0].frame ||
          (armature.end !== undefined && key.frame >= armature.end))
        throw Error('Pose keys must lie inside the armature span.');
      return withPoseKey(armature, key);
    },
  };
}
