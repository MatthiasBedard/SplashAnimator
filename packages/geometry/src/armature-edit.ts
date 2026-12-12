import type { Armature, ArmatureBone, ArmaturePose, Keyframe, Layer, Point, Vector } from '@splash/document';
import { validateMotionEase, type MotionEase } from '../../document/src/motion-ease';
import { keyAt } from '@splash/document';
import {
  armatureMotions, armatureSpan, artworkJoint, bakeArmatureLayer, boneIndex, moveRigid, poseAt,
  poseAtFrame, restPose, solveForward, unbendShape, withPoseKey, wrapAngle,
} from './armature';
import { mapPoint, multiply, type Matrix } from './affine';

/*
 * Armature authoring operations for the Bone tool. Each takes layers and returns new layers with
 * the armature layer re-baked; none of them changes its input.
 */

const DEG = 180 / Math.PI;
export const MIN_BONE_LENGTH = 2;

/** Drawings bend with their bones; instances, groups and text follow one bone rigidly. */
export function bendsWithBones(shape: Vector) {
  return shape.kind !== 'symbol' && shape.kind !== 'text' && !shape.groups?.length;
}

function boneFrom(id: string, name: string, head: Point, tail: Point, parentId?: string): ArmatureBone {
  const length = Math.hypot(tail.x - head.x, tail.y - head.y);
  if (!(length >= MIN_BONE_LENGTH) || !Number.isFinite(length)) throw Error('Drag farther to make a bone.');
  return {
    id, name, ...(parentId ? { parentId } : {}), x: head.x, y: head.y,
    angle: Math.atan2(tail.y - head.y, tail.x - head.x) * DEG, length,
  };
}

function editableSource(layer: Layer | undefined, merge = false): asserts layer is Layer {
  if (!layer || layer.locked || !layer.visible || (!merge && layer.drawingMode === 'merge') || layer.guideLayer ||
      layer.armature || layer.liveMotionSpans?.length)
    throw Error('Bones join artwork on a visible, unlocked object layer without tweens.');
}

/** Take shapes out of the key a layer shows at a frame. */
function withoutShapes(layer: Layer, frame: number, ids: Set<string>): Layer {
  const held = keyAt(layer, frame);
  return { ...layer, keys: layer.keys.map(key => key === held ? { ...key, shapes: key.shapes.filter(s => !ids.has(s.id)) } : key) };
}

export type ArmatureTarget = { layerId: string; shapeId: string };
export type NewArmature = {
  /** Where the press started (the new bone's head) and ended (its tail). */
  head: Point;
  tail: Point;
  /** The artwork pressed at the head. */
  from: ArmatureTarget;
  /** Another instance under the tail, for instance armatures. */
  to?: ArmatureTarget;
  frame: number;
  duration: number;
  ids: { layer: string; armature: string; bone: string };
  name?: string;
};

/**
 * Start an armature, as Flash does: the artwork moves to a new pose layer above its layer.
 * A drawing pressed alone gets a shape armature (it bends); two pieces of artwork get an
 * instance armature (each follows a bone).
 */
export function createArmature(layers: Layer[], input: NewArmature): { layers: Layer[]; layerId: string } {
  const sourceIndex = layers.findIndex(layer => layer.id === input.from.layerId);
  const source = layers[sourceIndex];
  // A Merge Drawing layer is one drawing: its whole frame gets shape bones, as in Flash.
  const merged = source?.drawingMode === 'merge';
  editableSource(source, merged && !input.to);
  const held = keyAt(source, input.frame);
  const head = held.shapes.find(shape => shape.id === input.from.shapeId);
  if (!head || held.endOfLayer) throw Error('Start a bone on artwork.');
  if (head.groups?.length) throw Error('Ungroup the artwork before adding bones.');
  const to = input.to && input.to.shapeId !== head.id ? input.to : undefined;
  let tailShape: Vector | undefined;
  let tailLayer: Layer | undefined;
  if (to) {
    tailLayer = layers.find(layer => layer.id === to.layerId);
    editableSource(tailLayer);
    tailShape = keyAt(tailLayer, input.frame).shapes.find(shape => shape.id === to.shapeId);
    if (!tailShape) throw Error('End the bone on artwork.');
    if (tailShape.groups?.length) throw Error('Ungroup the artwork before adding bones.');
  } else if (!bendsWithBones(head)) throw Error('Drag from one instance to another to join them with a bone.');
  const bone = boneFrom(input.ids.bone, 'Bone_1', input.head, input.tail);
  const start = held.frame;
  const nextKey = source.keys.find(key => key.frame > held.frame);
  const end = nextKey && nextKey.frame < input.duration ? nextKey.frame : undefined;
  const artwork = tailShape ? [head, tailShape] : merged ? [...held.shapes] : [head];
  // Keep stacking: the shape that was drawn later stays on top.
  if (tailShape && tailLayer === source &&
      held.shapes.indexOf(tailShape) < held.shapes.indexOf(head)) artwork.reverse();
  const armature: Armature = {
    id: input.ids.armature,
    name: input.name ?? 'Armature',
    bones: [bone],
    artwork,
    bindings: tailShape ? [{ shapeId: head.id, boneId: bone.id }, { shapeId: tailShape.id, boneId: bone.id }]
      : artwork.filter(shape => !bendsWithBones(shape)).map(shape => ({ shapeId: shape.id, boneId: bone.id })),
    ...(tailShape ? {} : { skins: artwork.filter(bendsWithBones).map(shape => ({ shapeId: shape.id, boneIds: [bone.id] })) }),
    poses: [],
    ...(end !== undefined ? { end } : {}),
  };
  armature.poses = [restPose(armature, start)];
  const layer: Layer = bakeArmatureLayer({
    id: input.ids.layer, name: input.name ?? 'Armature', visible: true, locked: false, drawingMode: 'object',
    keys: [{ frame: 0, shapes: [] }], armature,
    ...(source.folderId ? { folderId: source.folderId } : {}),
  }, input.duration);
  const next = layers.map(item => {
    let out = item;
    if (item.id === source.id) out = withoutShapes(out, input.frame, new Set(merged && !tailShape ? artwork.map(shape => shape.id) : [head.id]));
    if (tailShape && item.id === tailLayer!.id) out = withoutShapes(out, input.frame, new Set([tailShape.id]));
    return out;
  });
  // Layers paint in array order, so the pose layer goes right above its source.
  next.splice(sourceIndex + 1, 0, layer);
  return { layers: next, layerId: layer.id };
}

/** Motion of each bone from rest to a pose, as matrices. */
function motions(armature: Armature, pose: Pick<ArmaturePose, 'x' | 'y' | 'angles'>) {
  const rest = solveForward(armature, restPose(armature));
  const posed = solveForward(armature, pose);
  return posed.map((state, i) => {
    const [c, s] = rest[i].matrix;
    const r = rest[i].matrix;
    const inverse: Matrix = [c, -s, s, c, -(c * r[4] + s * r[5]), s * r[4] - c * r[5]];
    return multiply(state.matrix, inverse);
  });
}
const invertRigid = (m: Matrix): Matrix => [m[0], -m[1], m[1], m[0],
  -(m[0] * m[4] + m[1] * m[5]), m[1] * m[4] - m[0] * m[5]];
function moveShape(shape: Vector, motion: Matrix): Vector {
  const position = mapPoint(motion, shape);
  return { ...shape, x: position.x, y: position.y, rotation: wrapAngle(shape.rotation + Math.atan2(motion[1], motion[0]) * DEG) };
}

export type NewChildBone = {
  layerId: string;
  parent: string;
  /** Head and tail as drawn on the stage at `frame`. */
  head: Point;
  tail: Point;
  frame: number;
  duration: number;
  id: string;
  /** Artwork under the press point, rebound to the new bone when it sits at the parent's tail. */
  pressed?: string;
  /** Artwork under the release point, possibly on another layer. */
  to?: ArmatureTarget;
};

/** Add a bone that branches from an existing bone, drawn in whatever pose the frame shows. */
export function addChildBone(layers: Layer[], input: NewChildBone): Layer[] {
  const layer = layers.find(item => item.id === input.layerId);
  const armature = layer?.armature;
  if (!layer || !armature || layer.locked || !layer.visible) throw Error('Choose an unlocked armature layer.');
  const parent = boneIndex(armature, input.parent);
  if (parent < 0) throw Error('Choose a bone to branch from.');
  const { start, end } = armatureSpan(armature, input.duration);
  if (input.frame < start || input.frame >= end) throw Error('Add bones inside the armature span.');
  // Bring the drawn bone back to the rest pose through its parent's motion.
  const current = poseAt(armature, input.frame);
  const back = invertRigid(motions(armature, current)[parent]);
  const name = `Bone_${armature.bones.length + 1}`;
  const bone = boneFrom(input.id, name, mapPoint(back, input.head), mapPoint(back, input.tail), armature.bones[parent].id);
  const parentRestAngle = armature.bones[parent].angle;
  const ownAngle = wrapAngle(bone.angle - parentRestAngle);
  // Parents come before children: insert after the parent's last descendant.
  let insertAt = parent + 1;
  const descends = (index: number): boolean => {
    let at: ArmatureBone | undefined = armature.bones[index];
    while (at?.parentId) {
      if (at.parentId === armature.bones[parent].id) return true;
      at = armature.bones.find(item => item.id === at!.parentId);
    }
    return false;
  };
  while (insertAt < armature.bones.length && descends(insertAt)) insertAt++;
  const bones = [...armature.bones];
  bones.splice(insertAt, 0, bone);
  const poses = armature.poses.map(pose => {
    const angles = [...pose.angles];
    angles.splice(insertAt, 0, ownAngle);
    const out: ArmaturePose = { ...pose, angles };
    if (pose.shifts) {
      out.shifts = [...pose.shifts];
      out.shifts.splice(insertAt * 2, 0, 0, 0);
    }
    return out;
  });
  let artwork = armature.artwork;
  let bindings = armature.bindings;
  let skins = armature.skins;
  let next = layers;
  const parentId = armature.bones[parent].id;
  const pressedRigid = bindings.some(binding => binding.shapeId === input.pressed);
  if (!pressedRigid && !input.to && skins?.some(skin => skin.boneIds.includes(parentId))) {
    // Shape bones: every drawing the parent bends now bends with the new bone too.
    skins = skins.map(skin => skin.boneIds.includes(parentId) ? { ...skin, boneIds: [...skin.boneIds, bone.id] } : skin);
  } else {
    const pressedBinding = bindings.find(binding => binding.shapeId === input.pressed);
    if (pressedBinding && pressedBinding.boneId === armature.bones[parent].id) {
      const shape = artwork.find(item => item.id === input.pressed)!;
      const parentBone = armature.bones[parent];
      const joint = artworkJoint(shape);
      const tail = { x: parentBone.x + Math.cos(parentBone.angle / DEG) * parentBone.length,
        y: parentBone.y + Math.sin(parentBone.angle / DEG) * parentBone.length };
      if (Math.hypot(joint.x - tail.x, joint.y - tail.y) < Math.hypot(joint.x - parentBone.x, joint.y - parentBone.y))
        bindings = bindings.map(binding => binding === pressedBinding ? { ...binding, boneId: bone.id } : binding);
    }
    const to = input.to;
    if (to && !artwork.some(shape => shape.id === to.shapeId)) {
      const owner = layers.find(item => item.id === to.layerId);
      editableSource(owner);
      const shape = keyAt(owner, input.frame).shapes.find(item => item.id === to.shapeId);
      if (!shape) throw Error('End the bone on artwork.');
      if (shape.groups?.length) throw Error('Ungroup the artwork before adding bones.');
      artwork = [...artwork, moveShape(shape, back)];
      bindings = [...bindings, { shapeId: shape.id, boneId: bone.id }];
      next = next.map(item => item.id === owner.id ? withoutShapes(item, input.frame, new Set([shape.id])) : item);
    } else if (to && !bindings.some(binding => binding.shapeId === to.shapeId) &&
        !skins?.some(skin => skin.shapeId === to.shapeId)) {
      bindings = [...bindings, { shapeId: to.shapeId, boneId: bone.id }];
    }
  }
  const updated: Armature = { ...armature, bones, poses, artwork, bindings, ...(skins ? { skins } : {}) };
  return replaceArmature(next, layer.id, updated, input.duration);
}

export function replaceArmature(layers: Layer[], layerId: string, armature: Armature | undefined, duration: number) {
  return layers.map(layer => {
    if (layer.id !== layerId) return layer;
    if (!armature) {
      const plain = { ...layer };
      delete plain.armature;
      return plain;
    }
    return bakeArmatureLayer({ ...layer, armature }, duration);
  });
}

/**
 * Delete a bone and the bones below it. Artwork they moved follows the parent instead.
 * Deleting the root removes the armature; the layer keeps its frames as ordinary keys.
 */
export function deleteBone(layers: Layer[], layerId: string, bone: string, duration: number): Layer[] {
  const layer = layers.find(item => item.id === layerId);
  const armature = layer?.armature;
  if (!layer || !armature) throw Error('Choose an armature layer.');
  const index = boneIndex(armature, bone);
  if (index < 0) throw Error('Choose a bone to delete.');
  if (index === 0) return replaceArmature(layers, layerId, undefined, duration);
  const removed = new Set<string>([armature.bones[index].id]);
  for (const item of armature.bones) if (item.parentId && removed.has(item.parentId)) removed.add(item.id);
  const heir = armature.bones[index].parentId!;
  const keep = armature.bones.map(item => !removed.has(item.id));
  const updated: Armature = {
    ...armature,
    bones: armature.bones.filter((_, i) => keep[i]),
    bindings: armature.bindings.map(binding => removed.has(binding.boneId) ? { ...binding, boneId: heir } : binding),
    poses: armature.poses.map(pose => {
      const out: ArmaturePose = { ...pose, angles: pose.angles.filter((_, i) => keep[i]) };
      if (pose.shifts) out.shifts = pose.shifts.filter((_, i) => keep[i >> 1]);
      return out;
    }),
  };
  if (armature.skins) updated.skins = armature.skins.map(skin => {
    const ids = skin.boneIds.filter(id => !removed.has(id));
    return { ...skin, boneIds: ids.length ? ids : [heir] };
  });
  return replaceArmature(layers, layerId, updated, duration);
}

type Range = { min: number; max: number };
export type BoneSettings = {
  name?: string;
  fixed?: boolean;
  limits?: Range | null;
  pinned?: boolean;
  slideX?: Range | null;
  slideY?: Range | null;
  spring?: { strength: number; damping: number } | null;
};

/** Rename a bone or change its joint: rotation on/off and rotation limits. */
export function setBoneSettings(layers: Layer[], layerId: string, bone: string, settings: BoneSettings, duration: number) {
  const layer = layers.find(item => item.id === layerId);
  const armature = layer?.armature;
  if (!layer || !armature) throw Error('Choose an armature layer.');
  const index = boneIndex(armature, bone);
  if (index < 0) throw Error('Choose a bone.');
  const next: ArmatureBone = { ...armature.bones[index] };
  if (settings.name !== undefined) {
    const name = settings.name.trim();
    if (!name || name.length > 200) throw Error('Bone names need 1 to 200 characters.');
    next.name = name;
  }
  if (settings.fixed !== undefined) {
    if (settings.fixed) next.fixed = true;
    else delete next.fixed;
  }
  if (settings.limits === null) {
    delete next.minAngle;
    delete next.maxAngle;
  } else if (settings.limits) {
    const { min, max } = settings.limits;
    if (![min, max].every(Number.isFinite) || min > max || min < -360 || max > 360)
      throw Error('Rotation limits need a minimum no larger than the maximum, within ±360°.');
    next.minAngle = min;
    next.maxAngle = max;
  }
  if (settings.pinned !== undefined) {
    if (settings.pinned) next.pinned = true;
    else delete next.pinned;
  }
  for (const axis of ['slideX', 'slideY'] as const) {
    const range = settings[axis];
    if (range === null) delete next[axis];
    else if (range) {
      if (![range.min, range.max].every(Number.isFinite) || range.min > range.max || Math.abs(range.min) > 1e5 || Math.abs(range.max) > 1e5)
        throw Error('Joint translation needs a minimum no larger than the maximum.');
      next[axis] = { min: range.min, max: range.max };
    }
  }
  if (settings.spring === null) delete next.spring;
  else if (settings.spring) {
    const { strength, damping } = settings.spring;
    if (![strength, damping].every(value => Number.isFinite(value) && value >= 0 && value <= 100))
      throw Error('Spring strength and damping run from 0 to 100.');
    next.spring = { strength, damping };
  }
  const bones = armature.bones.map((item, i) => i === index ? next : item);
  // Turning a slide axis off puts that bone's head back on its joint in every pose.
  let poses = armature.poses;
  const before = armature.bones[index];
  if ((before.slideX && !next.slideX) || (before.slideY && !next.slideY))
    poses = poses.map(pose => {
      if (!pose.shifts) return pose;
      const shifts = [...pose.shifts];
      if (!next.slideX) shifts[2 * index] = 0;
      if (!next.slideY) shifts[2 * index + 1] = 0;
      const out: ArmaturePose = { ...pose, shifts };
      if (shifts.every(shift => shift === 0)) delete out.shifts;
      return out;
    });
  return replaceArmature(layers, layerId, { ...armature, bones, poses }, duration);
}

/** Write a pose at a frame of the span (adding a pose keyframe there) and re-bake. */
export function setPose(layers: Layer[], layerId: string, pose: ArmaturePose, duration: number) {
  const layer = layers.find(item => item.id === layerId);
  const armature = layer?.armature;
  if (!layer || !armature) throw Error('Choose an armature layer.');
  const { start, end } = armatureSpan(armature, duration);
  if (pose.frame < start || pose.frame >= end) throw Error('Pose the armature inside its span.');
  if (pose.angles.length !== armature.bones.length || ![pose.x, pose.y, ...pose.angles, ...(pose.shifts ?? [])].every(Number.isFinite) ||
      (pose.shifts && pose.shifts.length !== armature.bones.length * 2))
    throw Error('The pose does not fit this armature.');
  return replaceArmature(layers, layerId, withPoseKey(armature, pose), duration);
}

/** Remove a pose keyframe (not the first). Frames after it follow the neighbouring poses. */
export function clearPose(layers: Layer[], layerId: string, frame: number, duration: number) {
  const layer = layers.find(item => item.id === layerId);
  const armature = layer?.armature;
  if (!layer || !armature) throw Error('Choose an armature layer.');
  const index = armature.poses.findIndex(pose => pose.frame === frame);
  if (index < 0) throw Error('There is no pose keyframe at this frame.');
  if (index === 0) throw Error('The first pose starts the armature and cannot be cleared.');
  return replaceArmature(layers, layerId, { ...armature, poses: armature.poses.filter((_, i) => i !== index) }, duration);
}

/** Set the ease of the pose span that starts at (or contains) a frame. */
export function setPoseEase(layers: Layer[], layerId: string, frame: number, ease: number, duration: number) {
  const layer = layers.find(item => item.id === layerId);
  const armature = layer?.armature;
  if (!layer || !armature) throw Error('Choose an armature layer.');
  if (!Number.isFinite(ease) || Math.abs(ease) > 100) throw Error('Ease runs from -100 to 100.');
  let index = armature.poses.length - 1;
  while (index > 0 && armature.poses[index].frame > frame) index--;
  const poses = armature.poses.map((pose, i) => {
    if (i !== index) return pose;
    const out = { ...pose };
    delete out.curve;
    if (ease) out.ease = ease;
    else delete out.ease;
    return out;
  });
  return replaceArmature(layers, layerId, { ...armature, poses }, duration);
}

/** Set the easing curve of the pose span that starts at `frame` (the timeline's easing lane). Linear clears it. */
export function setPoseCurve(layers: Layer[], layerId: string, frame: number, curve: MotionEase, duration: number) {
  const layer = layers.find(item => item.id === layerId);
  const armature = layer?.armature;
  if (!layer || !armature) throw Error('Choose an armature layer.');
  if (!armature.poses.some((pose, i) => pose.frame === frame && i < armature.poses.length - 1))
    throw Error('Choose a pose span with a pose key after it.');
  validateMotionEase(curve);
  const poses = armature.poses.map(pose => {
    if (pose.frame !== frame) return pose;
    const out: ArmaturePose = { ...pose };
    delete out.ease;
    if (curve === 'linear') delete out.curve;
    else out.curve = structuredClone(curve);
    return out;
  });
  return replaceArmature(layers, layerId, { ...armature, poses }, duration);
}

/** A pose span's easing as a timeline curve: its curve, or its -100..100 ease as the matching cubic. */
export function poseSpanEase(pose: ArmaturePose): MotionEase {
  if (pose.curve !== undefined) return pose.curve;
  if (!pose.ease) return 'linear';
  // t + e t (1 - t) is a quadratic Bézier with control (0.5, (1 + e) / 2); raised to a cubic.
  const c = (1 + Math.max(-1, Math.min(1, pose.ease / 100))) / 2;
  return { kind: 'cubic', x1: 1 / 3, y1: 2 * c / 3, x2: 2 / 3, y2: c + (1 - c) / 3 };
}

/** Keep an armature in step after the timeline length changes. */
export function fitArmatureToDuration(layer: Layer, duration: number): Layer {
  const armature = layer.armature;
  if (!armature) return layer;
  const poses = armature.poses.filter(pose => pose.frame < duration);
  if (!poses.length) {
    const plain = { ...layer };
    delete plain.armature;
    return plain;
  }
  const end = armature.end !== undefined && armature.end < duration ? armature.end : undefined;
  const next: Armature = { ...armature, poses };
  if (end === undefined) delete next.end;
  else next.end = end;
  return bakeArmatureLayer({ ...layer, armature: next }, duration);
}

const signature = (key: Keyframe) => (key.endOfLayer ? 'E' : '') + JSON.stringify(key.shapes);

/**
 * Pair the keys before a timeline command with the keys after it, in order: unchanged leading
 * keys, a trailing run moved by one offset (inserted or removed frames), and a best match for
 * what lies between (keys added, removed or moved). Returns new index by old index, or
 * undefined when the change is too large to work out.
 */
function matchKeys(before: readonly Keyframe[], after: readonly Keyframe[], weight: (index: number) => number = () => 1) {
  const a = before.map(signature), b = after.map(signature);
  const match = new Map<number, number>();
  let head = 0;
  while (head < a.length && head < b.length && before[head].frame === after[head].frame && a[head] === b[head]) {
    match.set(head, head);
    head++;
  }
  let tail = 0;
  const delta = a.length > head && b.length > head ? after[b.length - 1].frame - before[a.length - 1].frame : 0;
  while (tail < a.length - head && tail < b.length - head) {
    const i = a.length - 1 - tail, j = b.length - 1 - tail;
    if (a[i] !== b[j] || after[j].frame - before[i].frame !== delta) break;
    match.set(i, j);
    tail++;
  }
  const n = a.length - head - tail, m = b.length - head - tail;
  if (n && m) {
    if (n * m > 250000) return undefined;
    // Longest common run of identical keys; ties go to the pairing that moves frames least.
    const score = Array.from({ length: n + 1 }, () => new Float64Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
      let best = Math.max(score[i + 1][j], score[i][j + 1]);
      if (a[head + i] === b[head + j]) {
        const cost = Math.abs(after[head + j].frame - before[head + i].frame) / 1e6;
        best = Math.max(best, score[i + 1][j + 1] + weight(head + i) - Math.min(cost, 0.5));
      }
      score[i][j] = best;
    }
    let i = 0, j = 0;
    while (i < n && j < m) {
      const cost = Math.abs(after[head + j].frame - before[head + i].frame) / 1e6;
      if (a[head + i] === b[head + j] && score[i][j] === score[i + 1][j + 1] + weight(head + i) - Math.min(cost, 0.5)) {
        match.set(head + i, head + j);
        i++; j++;
      } else if (score[i + 1][j] >= score[i][j + 1]) i++;
      else j++;
    }
  }
  return match;
}

/**
 * Follow a timeline command on a pose layer, the way frame commands treat tweens: pose keys and
 * the span's end move with inserted, removed or dragged frames; a blank keyframe (or a key with
 * other artwork) inside the span ends it there; a keyframe added inside the span becomes a pose
 * key holding what that frame showed. Keys outside the span stay ordinary keys.
 */
function followTimelineEdit(before: Layer, after: Layer, duration: number): Layer {
  const armature = after.armature!;
  // Pose keys outweigh the in-between keys baked from them, so a dragged pose key is followed.
  const poseFrames = new Set(armature.poses.map(pose => pose.frame));
  const match = matchKeys(before.keys, after.keys, i => poseFrames.has(before.keys[i].frame) ? 1000 : 1);
  if (!match) return fitArmatureToDuration(after, duration);
  const oldIndex = new Map(before.keys.map((key, i) => [key.frame, i]));
  const mapped = (frame: number) => {
    const index = oldIndex.get(frame);
    const to = index === undefined ? undefined : match.get(index);
    return to === undefined ? undefined : after.keys[to].frame;
  };
  // Any old frame: through its key, else offset from the nearest matched key before it.
  const mapAny = (frame: number) => {
    const direct = mapped(frame);
    if (direct !== undefined) return direct;
    let best: number | undefined;
    for (const [i, j] of match) if (before.keys[i].frame <= frame && (best === undefined || before.keys[i].frame > before.keys[best].frame)) {
      best = i;
      void j;
    }
    return best === undefined ? frame : after.keys[match.get(best)!].frame + frame - before.keys[best].frame;
  };
  let poses = armature.poses.flatMap(pose => {
    const frame = mapped(pose.frame);
    return frame === undefined || frame >= duration ? [] : [{ ...pose, frame }];
  });
  // When the span's first frame was cut, the span starts on the first of its frames that is left.
  if (mapped(armature.poses[0].frame) === undefined) {
    const next = armature.poses[1]?.frame ?? armature.end ?? Infinity;
    const first = before.keys.find(key => key.frame > armature.poses[0].frame && key.frame < next && mapped(key.frame) !== undefined);
    if (first) poses.unshift({ ...poseAt(armature, first.frame), frame: mapped(first.frame)! });
  }
  if (!poses.length) {
    const plain = { ...after };
    delete plain.armature;
    return plain;
  }
  let end = armature.end === undefined ? undefined : mapAny(armature.end);
  const start = poses[0].frame;
  // Keys the command added inside the span. In-between keys left over from the old span are
  // regenerated, not new keys.
  const used = new Set(match.values());
  const oldSpanStart = armature.poses[0].frame, oldSpanEnd = armature.end ?? Infinity;
  const stale = new Set(before.keys.filter(key => key.frame >= oldSpanStart && key.frame < oldSpanEnd && key.shapes.length).map(signature));
  const added: number[] = [];
  after.keys.forEach((key, j) => {
    if (used.has(j) || key.frame <= start || (end !== undefined && key.frame >= end)) return;
    const previous = after.keys[j - 1];
    if (key.shapes.length && previous && signature(previous) === signature(key) && !key.endOfLayer) added.push(key.frame);
    else if (!stale.has(signature(key)) && (end === undefined || key.frame < end)) end = key.frame;
  });
  if (end !== undefined) poses = poses.filter(pose => pose.frame < end!);
  let next: Armature = { ...armature, poses };
  if (end === undefined || end >= duration) delete next.end;
  else next.end = end;
  for (const frame of added) if (end === undefined || frame < end) next = withPoseKey(next, { ...poseAt(next, frame), frame });
  // Keys that belonged to the old span are regenerated; everything else is kept.
  const fromSpan = new Set<number>();
  for (const [i, j] of match) if (before.keys[i].frame >= oldSpanStart && before.keys[i].frame < oldSpanEnd) fromSpan.add(j);
  after.keys.forEach((key, j) => { if (!used.has(j) && key.shapes.length && stale.has(signature(key))) fromSpan.add(j); });
  const span = armatureSpan(next, duration);
  const outside = after.keys.filter((key, j) => !fromSpan.has(j) && (key.frame < span.start || key.frame >= span.end));
  return bakeArmatureLayer({ ...after, armature: next }, duration, outside);
}

/** True when a pose layer's keys are exactly what its rig and its outside keys bake to. */
function consistent(layer: Layer, duration: number) {
  return JSON.stringify(bakeArmatureLayer(layer, duration).keys) === JSON.stringify(layer.keys);
}

/**
 * Bring a pose layer back in line with its rig after a change made outside the rig API.
 * `before` is the layer as it was last in line (or undefined when unknown). Artwork edited on a
 * posed frame goes into the rig (`absorbArmatureEdits`); timeline commands move pose keys and the
 * span (`followTimelineEdit`); anything else is re-baked. Returns `after` when nothing changed.
 */
export function repairArmatureLayer(before: Layer | undefined, after: Layer, duration: number): Layer {
  const armature = after.armature;
  if (!armature) return after;
  const beyond = armature.poses.at(-1)!.frame >= duration || (armature.end !== undefined && armature.end >= duration);
  if (!beyond && consistent(after, duration)) return after;
  if (before?.armature && JSON.stringify(before.armature) === JSON.stringify(armature)) {
    const absorbed = absorbArmatureEdits(before, after, duration);
    if (absorbed !== after) return absorbed;
    const followed = followTimelineEdit(before, after, duration);
    return JSON.stringify(followed) === JSON.stringify(after) ? after : followed;
  }
  return fitArmatureToDuration(after, duration);
}

/**
 * Keep armature layers consistent after any change; see `repairArmatureLayer`. `previous` is
 * the layers as they were last consistent. Returns the same array when nothing needed fixing.
 */
export function reconcileArmatures(layers: Layer[], duration: number, previous?: readonly Layer[]): Layer[] {
  let changed = false;
  const next = layers.map(layer => {
    if (!layer.armature) return layer;
    const fixed = repairArmatureLayer(previous?.find(item => item.id === layer.id), layer, duration);
    if (fixed !== layer) changed = true;
    return fixed;
  });
  return changed ? next : layers;
}

const GEOMETRY = new Set(['x', 'y', 'width', 'height', 'rotation', 'transform', 'points', 'nodes', 'contours', 'pivot', 'controlBounds']);
const sameExcept = (a: Vector, b: Vector, skip: Set<string>) => {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) if (!skip.has(key) && JSON.stringify(a[key as keyof Vector]) !== JSON.stringify(b[key as keyof Vector])) return false;
  return true;
};

/**
 * Let ordinary tools edit a pose layer: changes made to the artwork on one of its frames (paint,
 * transforms, drawing new artwork, deleting) are carried back into the rest artwork, so the whole
 * span updates on the next bake. Rigged artwork is moved back through its bone's motion at that
 * frame; drawings bent by several bones are unbent through the same blend. New artwork follows
 * the bone nearest to it. Returns the layer unchanged when no key's artwork was edited.
 */
export function absorbArmatureEdits(before: Layer, after: Layer, duration: number): Layer {
  const armature = after.armature;
  if (!armature || !before.armature || JSON.stringify(before.armature) !== JSON.stringify(armature)) return after;
  // Tools edit artwork in place; when keys moved or went away, a timeline command ran instead.
  const frames = new Set(after.keys.map(key => key.frame));
  if (!before.keys.every(key => frames.has(key.frame)) || after.keys.length > before.keys.length + 1) return after;
  // Compare each key with the key that showed on its frame before, so a key a tool added on a
  // held frame counts as an edit of that frame.
  const holding = (frame: number) => {
    let found: Keyframe | undefined;
    for (const key of before.keys) if (key.frame <= frame) found = key;
    return found;
  };
  const edited = after.keys.filter(key => {
    const prior = holding(key.frame);
    return !key.endOfLayer && (!prior || JSON.stringify(prior.shapes) !== JSON.stringify(key.shapes));
  });
  // Several changed frames means a timeline command, which followTimelineEdit handles.
  if (edited.length !== 1) return after;
  const key = edited[0];
  const prior = holding(key.frame);
  if (!prior || prior.endOfLayer) return after;
  // An emptied frame is a blank keyframe, which ends the span rather than deleting the artwork.
  if (!key.shapes.length) return after;
  const { start, end } = armatureSpan(armature, duration);
  if (key.frame < start || key.frame >= end) return after;
  const pose = poseAtFrame(armature, key.frame, duration);
  const motions = armatureMotions(armature, pose);
  const states = solveForward(armature, pose);
  const rest = new Map(armature.artwork.map(shape => [shape.id, shape]));
  const posedBefore = new Map(prior.shapes.map(shape => [shape.id, shape]));
  const bindings = new Map(armature.bindings.map(binding => [binding.shapeId, binding.boneId]));
  const skins = new Map((armature.skins ?? []).map(skin => [skin.shapeId, skin.boneIds]));
  const undo = (motion: Matrix) => {
    const [c, s] = motion;
    return [c, -s, s, c, -(c * motion[4] + s * motion[5]), s * motion[4] - c * motion[5]] as Matrix;
  };
  const nearestBone = (shape: Vector) => {
    const p = artworkJoint(shape);
    let best = 0, distance = Infinity;
    states.forEach(({ head, tail }, i) => {
      const dx = tail.x - head.x, dy = tail.y - head.y;
      const t = Math.max(0, Math.min(1, ((p.x - head.x) * dx + (p.y - head.y) * dy) / (dx * dx + dy * dy || 1)));
      const d = Math.hypot(p.x - head.x - dx * t, p.y - head.y - dy * t);
      if (d < distance) { distance = d; best = i; }
    });
    return best;
  };
  const artwork: Vector[] = [];
  const newBindings: { shapeId: string; boneId: string }[] = [];
  for (const shape of key.shapes) {
    const was = posedBefore.get(shape.id), original = rest.get(shape.id);
    if (was && original && JSON.stringify(was) === JSON.stringify(shape)) { artwork.push(original); continue; }
    const boneId = bindings.get(shape.id), skin = skins.get(shape.id);
    if (original && boneId !== undefined) {
      artwork.push(moveRigid(shape, undo(motions[boneIndex(armature, boneId)])));
    } else if (original && skin) {
      if (was && sameExcept(was, shape, GEOMETRY)) {
        // Paint-only change: keep the rest geometry, take the new paint.
        const merged: Vector = { ...shape };
        for (const field of GEOMETRY) {
          const value = original[field as keyof Vector];
          if (value === undefined) delete (merged as Record<string, unknown>)[field];
          else (merged as Record<string, unknown>)[field] = value;
        }
        artwork.push(merged);
      } else artwork.push(unbendShape(shape, armature, pose, skin));
    } else if (original) {
      artwork.push(original);
    } else {
      // New artwork drawn on the pose layer follows the nearest bone.
      const bone = nearestBone(shape);
      artwork.push(moveRigid(shape, undo(motions[bone])));
      newBindings.push({ shapeId: shape.id, boneId: armature.bones[bone].id });
    }
  }
  const kept = new Set(artwork.map(shape => shape.id));
  const updated: Armature = {
    ...armature,
    artwork,
    bindings: [...armature.bindings.filter(binding => kept.has(binding.shapeId)), ...newBindings],
  };
  if (armature.skins) updated.skins = armature.skins.filter(skin => kept.has(skin.shapeId));
  return bakeArmatureLayer({ ...after, armature: updated }, duration);
}
