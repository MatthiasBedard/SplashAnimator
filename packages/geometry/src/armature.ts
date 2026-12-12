import type { Armature, ArmatureBone, ArmaturePose, BezierNode, Keyframe, Layer, Point, Vector } from '@splash/document';
import { mapPoint, matrix, multiply, type Matrix } from './affine';
import { normalizeVector } from './drawing';
import { objectBounds } from './layout';
import { symbolLocalPivot } from './symbols';

/*
 * Kinematics for IK armatures (Flash bone tool / pose layers).
 *
 * Everything here is pure: functions take an armature and a pose and return new values, so the
 * editor, tests and a future scripting API all drive rigs the same way. Angles are in degrees,
 * clockwise from +x in layer coordinates (y points down), like `Vector.rotation`.
 */

const RAD = Math.PI / 180;
const DEG = 180 / Math.PI;

/** A bone's placement in a pose: head point, absolute angle and the bone-to-layer matrix. */
export type BoneState = { head: Point; tail: Point; angle: number; matrix: Matrix };

/** Wrap an angle to (-180, 180]. */
export function wrapAngle(degrees: number) {
  const wrapped = ((degrees % 360) + 540) % 360 - 180;
  return wrapped === -180 ? 180 : wrapped;
}

const boneMatrix = (head: Point, angle: number): Matrix => {
  const c = Math.cos(angle * RAD), s = Math.sin(angle * RAD);
  return [c, s, -s, c, head.x, head.y];
};
function invertRigid(m: Matrix): Matrix {
  const [c, s] = m;
  return [c, -s, s, c, -(c * m[4] + s * m[5]), s * m[4] - c * m[5]];
}

export function boneIndex(armature: Pick<Armature, 'bones'>, idOrName: string) {
  const byId = armature.bones.findIndex(bone => bone.id === idOrName);
  return byId >= 0 ? byId : armature.bones.findIndex(bone => bone.name === idOrName);
}
const parentIndex = (armature: Pick<Armature, 'bones'>, bone: ArmatureBone) =>
  bone.parentId === undefined ? -1 : armature.bones.findIndex(item => item.id === bone.parentId);

/** The rest pose as a pose record: root position and each bone's own (parent-relative) angle. */
export function restPose(armature: Pick<Armature, 'bones'>, frame = 0): ArmaturePose {
  const root = armature.bones[0];
  return {
    frame,
    x: root.x,
    y: root.y,
    angles: armature.bones.map(bone => {
      const parent = parentIndex(armature, bone);
      return parent < 0 ? bone.angle : wrapAngle(bone.angle - armature.bones[parent].angle);
    }),
  };
}

/** Where each child's head sits in its parent's bone space, measured in the rest pose. */
function restOffsets(armature: Pick<Armature, 'bones'>) {
  return armature.bones.map(bone => {
    const parent = parentIndex(armature, bone);
    if (parent < 0) return { x: 0, y: 0 };
    const p = armature.bones[parent];
    return mapPoint(invertRigid(boneMatrix(p, p.angle)), bone);
  });
}

/** Forward kinematics: every bone's placement for a pose. */
export function solveForward(armature: Pick<Armature, 'bones'>, pose: Pick<ArmaturePose, 'x' | 'y' | 'angles'>,
  offsets = restOffsets(armature)): BoneState[] {
  const states: BoneState[] = [];
  armature.bones.forEach((bone, index) => {
    const parent = parentIndex(armature, bone);
    let head: Point, angle: number;
    if (parent < 0) {
      head = { x: pose.x, y: pose.y };
      angle = pose.angles[index];
    } else {
      const p = states[parent];
      head = mapPoint(p.matrix, offsets[index]);
      angle = p.angle + pose.angles[index];
    }
    const m = boneMatrix(head, angle);
    states.push({ head, angle, matrix: m, tail: mapPoint(m, { x: bone.length, y: 0 }) });
  });
  return states;
}

/** Keep a joint angle inside its limits, choosing the turn closest to the limits' middle. */
export function constrainAngle(bone: Pick<ArmatureBone, 'minAngle' | 'maxAngle'>, angle: number) {
  if (bone.minAngle === undefined || bone.maxAngle === undefined) return angle;
  const middle = (bone.minAngle + bone.maxAngle) / 2;
  const near = middle + wrapAngle(angle - middle);
  return Math.min(bone.maxAngle, Math.max(bone.minAngle, near));
}

export type ReachOptions = {
  /** Point on the dragged bone, in its own space (x along the bone). Defaults to the tail. */
  grip?: Point;
  /** Stop climbing the chain at this many bones (the dragged bone counts as one). */
  chainLength?: number;
  iterations?: number;
};

/**
 * Inverse kinematics: turn the chain from `bone` up to the root so the grip point reaches the
 * target, the way dragging a bone works in Flash. Joints with rotation switched off stay put,
 * limits are respected, and the root head never moves. Uses cyclic coordinate descent, which
 * handles limits well and keeps successive drags stable because it starts from the current pose.
 */
export function solveReach(armature: Pick<Armature, 'bones'>, pose: ArmaturePose, bone: number, target: Point,
  options: ReachOptions = {}): ArmaturePose {
  if (!(bone >= 0 && bone < armature.bones.length)) throw Error('Choose a bone of this armature.');
  if (![target.x, target.y].every(Number.isFinite)) throw Error('Choose a finite target point.');
  const offsets = restOffsets(armature);
  const grip = options.grip ?? { x: armature.bones[bone].length, y: 0 };
  const chain: number[] = [];
  for (let at = bone; at >= 0 && chain.length < (options.chainLength ?? Infinity);
    at = parentIndex(armature, armature.bones[at])) chain.push(at);
  const angles = [...pose.angles];
  const iterations = options.iterations ?? 24;
  for (let round = 0; round < iterations; round++) {
    let moved = 0;
    for (const joint of chain) {
      if (armature.bones[joint].fixed) continue;
      const states = solveForward(armature, { ...pose, angles }, offsets);
      const effector = mapPoint(states[bone].matrix, grip);
      const pivot = states[joint].head;
      const from = Math.atan2(effector.y - pivot.y, effector.x - pivot.x) * DEG;
      const to = Math.atan2(target.y - pivot.y, target.x - pivot.x) * DEG;
      if (Math.hypot(effector.x - pivot.x, effector.y - pivot.y) < 1e-9 ||
          Math.hypot(target.x - pivot.x, target.y - pivot.y) < 1e-9) continue;
      const next = constrainAngle(armature.bones[joint], angles[joint] + wrapAngle(to - from));
      moved = Math.max(moved, Math.abs(next - angles[joint]));
      angles[joint] = next;
    }
    const end = mapPoint(solveForward(armature, { ...pose, angles }, offsets)[bone].matrix, grip);
    if (Math.hypot(end.x - target.x, end.y - target.y) < 1e-3 || moved < 1e-6) break;
  }
  return { ...pose, angles };
}

/** Turn one bone (and everything below it) to point at a target, leaving its parents alone. */
export function solveAim(armature: Pick<Armature, 'bones'>, pose: ArmaturePose, bone: number, target: Point): ArmaturePose {
  const state = solveForward(armature, pose)[bone];
  if (armature.bones[bone].fixed) return pose;
  const to = Math.atan2(target.y - state.head.y, target.x - state.head.x) * DEG;
  const angles = [...pose.angles];
  angles[bone] = constrainAngle(armature.bones[bone], angles[bone] + wrapAngle(to - state.angle));
  return { ...pose, angles };
}

/** Flash classic ease: -100 eases in (slow start), 100 eases out (slow end). */
export function easeProgress(t: number, ease = 0) {
  const e = Math.max(-1, Math.min(1, ease / 100));
  return t + e * t * (1 - t);
}

/** The pose shown at a frame: pose keys hold, and the frames between two keys turn each joint. */
export function poseAt(armature: Pick<Armature, 'poses'>, frame: number): ArmaturePose {
  const poses = armature.poses;
  let index = poses.length - 1;
  while (index > 0 && poses[index].frame > frame) index--;
  const from = poses[index], to = poses[index + 1];
  if (!to || frame <= from.frame) return { ...from, frame, angles: [...from.angles] };
  const t = easeProgress((frame - from.frame) / (to.frame - from.frame), from.ease);
  return {
    frame,
    x: from.x + (to.x - from.x) * t,
    y: from.y + (to.y - from.y) * t,
    angles: from.angles.map((angle, i) => angle + (to.angles[i] - angle) * t),
  };
}

/** The point an instance or drawing joins a bone at: its transformation point. */
export function artworkJoint(shape: Vector): Point {
  if (shape.kind === 'symbol') return mapPoint(matrix(shape), symbolLocalPivot(shape));
  if (shape.pivot) return mapPoint(matrix(shape), shape.pivot);
  const box = objectBounds(shape);
  return { x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 };
}

function distanceToBone(p: Point, head: Point, tail: Point) {
  const dx = tail.x - head.x, dy = tail.y - head.y;
  const t = Math.max(0, Math.min(1, ((p.x - head.x) * dx + (p.y - head.y) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p.x - head.x - dx * t, p.y - head.y - dy * t);
}

/**
 * Skin weights for one rest point: it follows its nearest bone, and blends with the second
 * nearest only close to where they meet, so limbs stay rigid and joints bend smoothly.
 */
function pointWeights(p: Point, bones: { index: number; head: Point; tail: Point; length: number }[]) {
  if (bones.length === 1) return [{ index: bones[0].index, weight: 1 }];
  const ranked = bones.map(bone => ({ index: bone.index, distance: distanceToBone(p, bone.head, bone.tail), length: bone.length }))
    .sort((a, b) => a.distance - b.distance).slice(0, 2);
  const softness = Math.max(1e-6, Math.min(ranked[0].length, ranked[1].length) * 0.3);
  const t = Math.min(1, (ranked[1].distance - ranked[0].distance) / softness);
  const first = 0.5 + 0.5 * t * t * (3 - 2 * t);
  return first === 1 ? [{ index: ranked[0].index, weight: 1 }]
    : [{ index: ranked[0].index, weight: first }, { index: ranked[1].index, weight: 1 - first }];
}

type Deform = (p: Point) => Point;

function deformShapePoints(shape: Vector, deform: Deform): Vector {
  const basis = matrix(shape);
  const det = basis[0] * basis[3] - basis[1] * basis[2];
  const inverse: Matrix = [basis[3] / det, -basis[1] / det, -basis[2] / det, basis[0] / det, 0, 0];
  inverse[4] = -(inverse[0] * basis[4] + inverse[2] * basis[5]);
  inverse[5] = -(inverse[1] * basis[4] + inverse[3] * basis[5]);
  const move = <T extends Point>(point: T): T => ({ ...point, ...mapPoint(inverse, deform(mapPoint(basis, point))) });
  const node = (n: BezierNode): BezierNode => {
    const out: BezierNode = move(n);
    if (n.in) out.in = move(n.in);
    if (n.out) out.out = move(n.out);
    return out;
  };
  const next: Vector = { ...shape, points: shape.points.map(move) };
  if (shape.nodes) next.nodes = shape.nodes.map(node);
  if (shape.contours) next.contours = shape.contours.map(ring => ring.map(node));
  if (shape.pivot) next.pivot = { ...shape.pivot };
  normalizeVector(next);
  return next;
}

/** Move a rigidly bound shape by a rigid bone motion, keeping its own rotation and skew fields. */
function moveRigid(shape: Vector, motion: Matrix): Vector {
  const position = mapPoint(motion, shape);
  const turn = Math.atan2(motion[1], motion[0]) * DEG;
  if (Math.abs(position.x - shape.x) < 1e-12 && Math.abs(position.y - shape.y) < 1e-12 && Math.abs(turn) < 1e-12)
    return shape;
  return { ...shape, x: position.x, y: position.y, rotation: wrapAngle(shape.rotation + turn) };
}

/**
 * Prepare the posing of an armature's artwork. The returned function maps a pose to the posed
 * artwork (rest artwork order). Skin weights are computed once here, not per frame.
 */
export function createArmaturePoser(armature: Armature) {
  const offsets = restOffsets(armature);
  const rest = solveForward(armature, restPose(armature), offsets);
  const inverseRest = rest.map(state => invertRigid(state.matrix));
  const bindings = new Map(armature.bindings.map(binding => [binding.shapeId, boneIndex(armature, binding.boneId)]));
  const skins = new Map((armature.skins ?? []).map(skin => {
    const bones = skin.boneIds.map(id => {
      const index = boneIndex(armature, id);
      return { index, head: rest[index].head, tail: rest[index].tail, length: armature.bones[index].length };
    });
    return [skin.shapeId, bones] as const;
  }));
  const weightCache = new Map<string, Map<string, { index: number; weight: number }[]>>();
  const weightsFor = (shapeId: string, p: Point) => {
    let cache = weightCache.get(shapeId);
    if (!cache) weightCache.set(shapeId, cache = new Map());
    const key = p.x + ',' + p.y;
    let weights = cache.get(key);
    if (!weights) cache.set(key, weights = pointWeights(p, skins.get(shapeId)!));
    return weights;
  };
  return (pose: Pick<ArmaturePose, 'x' | 'y' | 'angles'>): Vector[] => {
    const states = solveForward(armature, pose, offsets);
    const motions = states.map((state, i) => multiply(state.matrix, inverseRest[i]));
    return armature.artwork.map(shape => {
      const bound = bindings.get(shape.id);
      if (bound !== undefined) return moveRigid(shape, motions[bound]);
      const skin = skins.get(shape.id);
      if (!skin) return shape;
      if (skin.length === 1 || !['path', 'brush', 'bezier', 'polygon', 'line'].includes(shape.kind)) {
        const nearest = pointWeights(artworkJoint(shape), skin).sort((a, b) => b.weight - a.weight)[0];
        return moveRigid(shape, motions[nearest.index]);
      }
      return deformShapePoints(shape, p => {
        let x = 0, y = 0;
        for (const { index, weight } of weightsFor(shape.id, p)) {
          const q = mapPoint(motions[index], p);
          x += q.x * weight;
          y += q.y * weight;
        }
        return { x, y };
      });
    });
  };
}

/** The frames an armature's generated keys cover: [start, end). */
export function armatureSpan(armature: Pick<Armature, 'poses' | 'end'>, duration: number) {
  return { start: armature.poses[0].frame, end: Math.min(armature.end ?? duration, duration) };
}

/**
 * Regenerate an armature layer's keys from its rig: a blank key before the span, one key per
 * frame between pose keys, one held key after the last pose, and a blank end key if the span
 * ends before the timeline does. Returns a new layer; the input is not changed.
 */
export function bakeArmatureLayer(layer: Layer, duration: number): Layer {
  const armature = layer.armature;
  if (!armature) return layer;
  const { start, end } = armatureSpan(armature, duration);
  const pose = createArmaturePoser(armature);
  const keys: Keyframe[] = [];
  if (start >= end) return { ...layer, keys: [{ frame: 0, shapes: [] }] };
  if (start > 0) keys.push({ frame: 0, shapes: [] });
  const last = armature.poses.at(-1)!.frame;
  for (let frame = start; frame < end && frame <= last; frame++)
    keys.push({ frame, shapes: pose(poseAt(armature, frame)) });
  if (end < duration) keys.push({ frame: end, shapes: [], endOfLayer: true });
  return { ...layer, keys };
}

/** Pose a single frame's key in place of a full bake; used while dragging. */
export function posedArtwork(armature: Armature, pose: Pick<ArmaturePose, 'x' | 'y' | 'angles'>) {
  return createArmaturePoser(armature)(pose);
}

/** Write a pose as a pose keyframe (replacing one at the same frame), keeping the span's ease. */
export function withPoseKey(armature: Armature, pose: ArmaturePose): Armature {
  const existing = armature.poses.find(item => item.frame === pose.frame);
  const ease = pose.ease ?? existing?.ease;
  const key: ArmaturePose = { frame: pose.frame, x: pose.x, y: pose.y, angles: [...pose.angles], ...(ease ? { ease } : {}) };
  const poses = [...armature.poses.filter(item => item.frame !== pose.frame), key].sort((a, b) => a.frame - b.frame);
  return { ...armature, poses };
}
