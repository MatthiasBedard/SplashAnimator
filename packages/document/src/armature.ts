import { validateMotionEase, type MotionEase } from './motion-ease';
import type { Vector } from './index';

/**
 * An IK armature (Flash "pose layer"). It lives on one layer and owns that layer's artwork.
 *
 * Only the rest pose, the bindings and one small pose record per pose keyframe are saved here.
 * A pose is just the root position and one angle per bone, so the per-frame rig data stays tiny.
 * The layer's ordinary `keys` hold the posed artwork for every frame of the armature's span; they
 * are regenerated from this record by `bakeArmatureLayer` whenever the rig or a pose changes, so
 * playback, export and every other reader see plain keyframes.
 */
export type Armature = {
  id: string;
  name: string;
  /** Rest (bind) pose, parents before children. Exactly one bone has no parent. */
  bones: ArmatureBone[];
  /** The rigged artwork in its rest pose, in layer coordinates and stacking order. */
  artwork: Vector[];
  /** Artwork that follows one bone rigidly (symbol instances and drawing objects). */
  bindings: ArmatureBinding[];
  /** Drawings that bend with the listed bones (Flash shape armatures). */
  skins?: ArmatureSkin[];
  /** Pose keyframes, by increasing frame. The first one starts the armature's span. */
  poses: ArmaturePose[];
  /** First frame after the span, or the end of the timeline when absent. */
  end?: number;
};

export type ArmatureBone = {
  id: string;
  name: string;
  parentId?: string;
  /** Rest head position, in layer coordinates. */
  x: number;
  y: number;
  /** Rest direction in degrees, clockwise from the +x axis (layer coordinates). */
  angle: number;
  length: number;
  /** Joint rotation switched off (Flash "Joint: Rotation" Enable unchecked). */
  fixed?: true;
  /**
   * Joint rotation limits in degrees, on the bone's own angle: relative to the parent bone for a
   * child, relative to the stage for the root. Both or neither are present and min <= max.
   */
  minAngle?: number;
  maxAngle?: number;
  /** Pinned: while posing other bones, IK keeps this bone's tail where it is (Flash "Pin"). */
  pinned?: true;
  /**
   * Joint translation (Flash "Joint: X/Y Translation"): the head may slide along the parent bone's
   * axes (the stage axes for the root) within these limits, in pixels from its rest place.
   */
  slideX?: { min: number; max: number };
  slideY?: { min: number; max: number };
  /** Spring (Flash "Spring"): 0-100 stiffness and 0-100 damping; the bone lags and settles. */
  spring?: { strength: number; damping: number };
};

export type ArmatureBinding = { shapeId: string; boneId: string };
export type ArmatureSkin = { shapeId: string; boneIds: string[] };

export type ArmaturePose = {
  frame: number;
  /** Root head position. */
  x: number;
  y: number;
  /** One angle per bone, in `bones` order: the root's stage angle, then each bone relative to its parent. */
  angles: number[];
  /** Joint translation per bone, as [x0, y0, x1, y1, ...] along each slide axis. Absent means none. */
  shifts?: number[];
  /** Ease of the span that starts at this pose, -100 (ease in) to 100 (ease out). */
  ease?: number;
  /** Easing curve of the span that starts at this pose, edited in the timeline's easing lane.
   * Replaces `ease` when present. */
  curve?: MotionEase;
};

const ID = /^[a-zA-Z0-9_-]{1,100}$/;
const LIMIT = 1e7;

function fail(what: string): never {
  throw Error(`Invalid armature: ${what}.`);
}
function check(condition: unknown, what: string): asserts condition {
  if (!condition) fail(what);
}
const finite = (value: unknown, limit = LIMIT): value is number =>
  typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= limit;
function plain(value: unknown, keys: readonly string[], optional: readonly string[] = []) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return false;
  const own = Object.keys(value);
  return keys.every(key => own.includes(key)) && own.every(key => keys.includes(key) || optional.includes(key));
}

/** Structural checks for a saved armature. Keys are checked as ordinary layer keys elsewhere. */
export function validateArmature(armature: unknown, duration: number): asserts armature is Armature {
  check(plain(armature, ['id', 'name', 'bones', 'artwork', 'bindings', 'poses'], ['skins', 'end']), 'fields');
  const a = armature as Armature;
  check(typeof a.id === 'string' && ID.test(a.id), 'id');
  check(typeof a.name === 'string' && a.name.length <= 200, 'name');
  check(Array.isArray(a.bones) && a.bones.length > 0 && a.bones.length <= 500, 'bone count');
  const bones = new Map<string, number>();
  a.bones.forEach((bone, index) => {
    check(plain(bone, ['id', 'name', 'x', 'y', 'angle', 'length'],
      ['parentId', 'fixed', 'minAngle', 'maxAngle', 'pinned', 'slideX', 'slideY', 'spring']), 'bone fields');
    check(typeof bone.id === 'string' && ID.test(bone.id) && !bones.has(bone.id), 'bone id');
    check(typeof bone.name === 'string' && bone.name.length <= 200, 'bone name');
    check(finite(bone.x) && finite(bone.y) && finite(bone.angle, 1e6) && finite(bone.length) && bone.length > 1e-6, 'bone geometry');
    if (index === 0) check(bone.parentId === undefined, 'the first bone must be the root');
    else check(typeof bone.parentId === 'string' && bones.has(bone.parentId), 'bone parent must come first');
    check(bone.fixed === undefined || bone.fixed === true, 'bone rotation switch');
    check((bone.minAngle === undefined) === (bone.maxAngle === undefined), 'bone limits come in pairs');
    if (bone.minAngle !== undefined)
      check(finite(bone.minAngle, 1e6) && finite(bone.maxAngle, 1e6) && bone.minAngle <= bone.maxAngle!, 'bone limits');
    check(bone.pinned === undefined || bone.pinned === true, 'bone pin');
    for (const slide of [bone.slideX, bone.slideY])
      if (slide !== undefined)
        check(plain(slide, ['min', 'max']) && finite(slide.min, 1e6) && finite(slide.max, 1e6) && slide.min <= slide.max, 'joint translation');
    if (bone.spring !== undefined)
      check(plain(bone.spring, ['strength', 'damping']) && finite(bone.spring.strength, 100) && bone.spring.strength >= 0 &&
        finite(bone.spring.damping, 100) && bone.spring.damping >= 0, 'spring');
    bones.set(bone.id, index);
  });
  check(Array.isArray(a.artwork) && a.artwork.length <= 100000, 'artwork');
  const shapes = new Set<string>();
  for (const shape of a.artwork) {
    check(shape && typeof shape === 'object' && typeof shape.id === 'string' && !shapes.has(shape.id), 'artwork identity');
    shapes.add(shape.id);
  }
  const owned = new Set<string>();
  check(Array.isArray(a.bindings), 'bindings');
  for (const binding of a.bindings) {
    check(plain(binding, ['shapeId', 'boneId']) && shapes.has(binding.shapeId) && bones.has(binding.boneId) &&
      !owned.has(binding.shapeId), 'binding');
    owned.add(binding.shapeId);
  }
  if (a.skins !== undefined) {
    check(Array.isArray(a.skins), 'skins');
    for (const skin of a.skins) {
      check(plain(skin, ['shapeId', 'boneIds']) && shapes.has(skin.shapeId) && !owned.has(skin.shapeId) &&
        Array.isArray(skin.boneIds) && skin.boneIds.length > 0 &&
        new Set(skin.boneIds).size === skin.boneIds.length && skin.boneIds.every(id => bones.has(id)), 'skin');
      const shape = a.artwork.find(item => item.id === skin.shapeId)!;
      check(shape.kind !== 'symbol' && shape.kind !== 'text', 'only drawings can bend with bones');
      owned.add(skin.shapeId);
    }
  }
  check(Array.isArray(a.poses) && a.poses.length > 0, 'poses');
  let previous = -1;
  for (const pose of a.poses) {
    check(plain(pose, ['frame', 'x', 'y', 'angles'], ['ease', 'shifts', 'curve']), 'pose fields');
    // Frames past the timeline's end are tolerated (they are trimmed when the change is recorded),
    // so shortening the timeline never leaves a project that cannot open.
    check(Number.isSafeInteger(pose.frame) && pose.frame > previous && pose.frame < Math.max(duration, 100000), 'pose frames');
    previous = pose.frame;
    check(finite(pose.x) && finite(pose.y), 'pose position');
    check(Array.isArray(pose.angles) && pose.angles.length === a.bones.length &&
      pose.angles.every(angle => finite(angle, 1e6)), 'pose angles');
    check(pose.shifts === undefined || (Array.isArray(pose.shifts) && pose.shifts.length === a.bones.length * 2 &&
      pose.shifts.every(shift => finite(shift))), 'pose shifts');
    check(pose.ease === undefined || (finite(pose.ease, 100)), 'pose ease');
    if (pose.curve !== undefined) {
      check(pose.ease === undefined, 'pose ease or curve');
      try { validateMotionEase(pose.curve); } catch { check(false, 'pose easing curve'); }
    }
  }
  if (a.end !== undefined)
    check(Number.isSafeInteger(a.end) && a.end > a.poses.at(-1)!.frame && a.end <= Math.max(duration, 100000), 'span end');
}
