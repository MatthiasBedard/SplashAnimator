import type { Armature, ArmaturePose, BezierNode, Keyframe, Layer, Point, Vector } from '@splash/document';
import { clone } from '@splash/document';
import { mapPoint, matrix, multiply, type Matrix } from './affine';
import { armatureKernel, type BoneState, type ReachOptions } from './armature-kernel';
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

const DEG = 180 / Math.PI;
const kernel = armatureKernel();

export type { BoneState, ReachOptions } from './armature-kernel';
export { armatureKernel } from './armature-kernel';

/** Wrap an angle to (-180, 180]. */
export const wrapAngle = kernel.wrapAngle;
export const boneIndex = (armature: Pick<Armature, 'bones'>, idOrName: string) => kernel.boneIndex(armature, idOrName);
/** The rest pose as a pose record: root position and each bone's own (parent-relative) angle. */
export const restPose = (armature: Pick<Armature, 'bones'>, frame = 0): ArmaturePose => kernel.restPose(armature, frame);
const restOffsets = (armature: Pick<Armature, 'bones'>) => kernel.restOffsets(armature);
/** Forward kinematics: every bone's placement for a pose. */
export const solveForward = (armature: Pick<Armature, 'bones'>, pose: Pick<ArmaturePose, 'x' | 'y' | 'angles' | 'shifts'>,
  offsets?: Point[]): BoneState[] => kernel.solveForward(armature, pose, offsets);
/** Keep a joint angle inside its limits, choosing the turn closest to the limits' middle. */
export const constrainAngle = kernel.constrainAngle;
/** Inverse kinematics (constrained CCD with pins and joint translation); see armature-kernel.ts. */
export const solveReach = (armature: Pick<Armature, 'bones'>, pose: ArmaturePose, bone: number, target: Point,
  options?: ReachOptions): ArmaturePose => kernel.solveReach(armature, pose, bone, target, options);
/** Turn one bone (and everything below it) to point at a target, leaving its parents alone. */
export const solveAim = (armature: Pick<Armature, 'bones'>, pose: ArmaturePose, bone: number, target: Point): ArmaturePose =>
  kernel.solveAim(armature, pose, bone, target);
/** Flash classic ease: -100 eases in (slow start), 100 eases out (slow end). */
export const easeProgress = kernel.easeProgress;
/** The pose keys' pose at a frame (holding and interpolating), before springs. */
export const poseAt = (armature: Pick<Armature, 'poses'>, frame: number): ArmaturePose => kernel.poseAt(armature, frame);
export const hasSprings = (armature: Pick<Armature, 'bones'>) => kernel.hasSprings(armature);

/** The poses the layer shows from its span start, springs applied; see `framePoses` in the kernel. */
export function armatureFramePoses(armature: Armature, duration: number, until?: number): ArmaturePose[] {
  const { end } = armatureSpan(armature, duration);
  return kernel.framePoses(armature, end, until);
}

/** What the stage shows at a frame, springs included. */
export function poseAtFrame(armature: Armature, frame: number, duration: number): ArmaturePose {
  if (!hasSprings(armature)) return poseAt(armature, frame);
  const poses = armatureFramePoses(armature, duration, frame);
  const found = [...poses].reverse().find(pose => pose.frame <= frame);
  return found ? { ...found, frame } : poseAt(armature, frame);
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
export function moveRigid(shape: Vector, motion: Matrix): Vector {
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
  const inverseRest = rest.map(state => kernel.invertRigid(state.matrix));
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
  return (pose: Pick<ArmaturePose, 'x' | 'y' | 'angles' | 'shifts'>): Vector[] => {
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

/** Each bone's motion from the rest pose to a pose, as a rigid matrix. */
export function armatureMotions(armature: Armature, pose: Pick<ArmaturePose, 'x' | 'y' | 'angles' | 'shifts'>): Matrix[] {
  const offsets = restOffsets(armature);
  const rest = solveForward(armature, restPose(armature), offsets);
  return solveForward(armature, pose, offsets).map((state, i) => multiply(state.matrix, kernel.invertRigid(rest[i].matrix)));
}

/**
 * Bring a drawing that was edited in a posed frame back to the rest pose: each point is undone
 * through the blend of the posed bones near it. Exact for points that follow one bone.
 */
export function unbendShape(shape: Vector, armature: Armature, pose: Pick<ArmaturePose, 'x' | 'y' | 'angles' | 'shifts'>, boneIds: string[]): Vector {
  const states = solveForward(armature, pose);
  const motions = armatureMotions(armature, pose);
  const bones = boneIds.map(id => {
    const index = boneIndex(armature, id);
    return { index, head: states[index].head, tail: states[index].tail, length: armature.bones[index].length };
  });
  return deformShapePoints(shape, p => {
    const m = [0, 0, 0, 0, 0, 0];
    for (const { index, weight } of pointWeights(p, bones)) motions[index].forEach((value, i) => { m[i] += value * weight; });
    const det = m[0] * m[3] - m[1] * m[2];
    if (Math.abs(det) < 1e-12) return p;
    const x = p.x - m[4], y = p.y - m[5];
    return { x: (m[3] * x - m[2] * y) / det, y: (m[0] * y - m[1] * x) / det };
  });
}

/** The frames an armature's generated keys cover: [start, end). */
export function armatureSpan(armature: Pick<Armature, 'poses' | 'end'>, duration: number) {
  return { start: armature.poses[0].frame, end: Math.min(armature.end ?? duration, duration) };
}

/**
 * Regenerate an armature layer's keys from its rig. The span (first pose key to `end`) gets one
 * key per frame between pose keys and one held key after the last pose. Keys outside the span
 * are kept as ordinary keys (blank or drawn, like frames around a tween); `outside` replaces them.
 * A blank key is added at frame 0 before a later span and at `end` when nothing else ends it.
 * Returns a new layer; the input is not changed.
 */
export function bakeArmatureLayer(layer: Layer, duration: number, outside?: readonly Keyframe[]): Layer {
  const armature = layer.armature;
  if (!armature) return layer;
  const { start, end } = armatureSpan(armature, duration);
  if (start >= end) return { ...layer, keys: [{ frame: 0, shapes: [] }] };
  const kept = (outside ?? layer.keys).filter(key => key.frame < duration && (key.frame < start || key.frame >= end));
  const keys: Keyframe[] = kept.filter(key => key.frame < start);
  if (start > 0 && !keys.length) keys.push({ frame: 0, shapes: [] });
  const pose = createArmaturePoser(armature);
  const span: Keyframe[] = armatureFramePoses(armature, duration).map(framed => ({ frame: framed.frame, shapes: pose(framed) }));
  // Authored depth keys inside the span stay, including on a held pose.
  const held: Keyframe[] = [];
  let index = 0;
  for (const key of layer.keys) {
    if (!key.spatial || key.frame < start || key.frame >= end) continue;
    while (index + 1 < span.length && span[index + 1].frame <= key.frame) index++;
    const generated = span[index];
    if (generated.frame === key.frame) generated.spatial = clone(key.spatial);
    else held.push({ frame: key.frame, shapes: clone(generated.shapes), spatial: clone(key.spatial) });
  }
  if (held.length) {
    span.push(...held);
    span.sort((a, b) => a.frame - b.frame);
  }
  keys.push(...span);
  const after = kept.filter(key => key.frame >= end);
  if (end < duration && after[0]?.frame !== end) keys.push({ frame: end, shapes: [] });
  keys.push(...after);
  return { ...layer, keys };
}

/** Pose a single frame's key in place of a full bake; used while dragging. */
export function posedArtwork(armature: Armature, pose: Pick<ArmaturePose, 'x' | 'y' | 'angles' | 'shifts'>) {
  return createArmaturePoser(armature)(pose);
}

/** Write a pose as a pose keyframe (replacing one at the same frame), keeping the span's ease. */
export function withPoseKey(armature: Armature, pose: ArmaturePose): Armature {
  const existing = armature.poses.find(item => item.frame === pose.frame);
  const curve = pose.curve ?? (pose.ease === undefined ? existing?.curve : undefined);
  const ease = curve === undefined ? pose.ease ?? existing?.ease : undefined;
  const key: ArmaturePose = { frame: pose.frame, x: pose.x, y: pose.y, angles: [...pose.angles],
    ...(pose.shifts?.some(shift => shift !== 0) ? { shifts: [...pose.shifts] } : {}), ...(ease ? { ease } : {}),
    ...(curve !== undefined ? { curve: structuredClone(curve) } : {}) };
  const poses = [...armature.poses.filter(item => item.frame !== pose.frame), key].sort((a, b) => a.frame - b.frame);
  return { ...armature, poses };
}
