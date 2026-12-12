import type { Armature, ArmatureBone, ArmaturePose, Keyframe, Layer, Point, Vector } from '@splash/document';
import { keyAt } from '@splash/document';
import {
  armatureFramePoses, armatureMotions, armatureSpan, artworkJoint, bakeArmatureLayer, boneIndex, moveRigid, poseAt,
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
    if (ease) out.ease = ease;
    else delete out.ease;
    return out;
  });
  return replaceArmature(layers, layerId, { ...armature, poses }, duration);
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

/** The key frames `bakeArmatureLayer` writes for an armature, without posing artwork. */
function bakedFrames(armature: Armature, duration: number) {
  const { start, end } = armatureSpan(armature, duration);
  if (start >= end) return [0];
  const frames: number[] = start > 0 ? [0] : [];
  for (const pose of armatureFramePoses(armature, duration)) frames.push(pose.frame);
  if (end < duration) frames.push(end);
  return frames;
}

/**
 * Work out how a timeline command moved an armature layer's keys: frames inserted (all keys from
 * one point on moved later by the same amount) or removed (a run of keys gone and the rest moved
 * earlier by its length). Returns undefined for anything else.
 */
function frameShift(before: readonly Keyframe[], after: readonly Keyframe[]) {
  const sign = (keys: readonly Keyframe[]) => keys.map(key => JSON.stringify(key.shapes));
  const a = sign(before), b = sign(after);
  let i = 0;
  while (i < before.length && i < after.length && before[i].frame === after[i].frame && a[i] === b[i]) i++;
  if (i === before.length && i === after.length) return undefined;
  if (before.length === after.length && i < before.length) {
    const delta = after[i].frame - before[i].frame;
    if (delta > 0 && before.slice(i).every((key, j) => after[i + j].frame === key.frame + delta && b[i + j] === a[i + j]))
      return { at: before[i].frame, inserted: delta };
  }
  const gone = before.length - after.length;
  if (gone > 0 && i < before.length) {
    const from = before[i].frame;
    const count = (before[i + gone]?.frame ?? before[before.length - 1].frame + 1) - from;
    if (count > 0 && after.slice(i).every((key, j) => key.frame === before[i + gone + j].frame - count && b[i + j] === a[i + gone + j]))
      return { at: from, removed: count };
  }
  return undefined;
}

/** Move pose keys (and the span end) the way a timeline command moved the layer's keys. */
function shiftPoses(armature: Armature, shift: { at: number; inserted?: number; removed?: number }): Armature | undefined {
  const { at } = shift;
  let poses: ArmaturePose[];
  let end = armature.end;
  if (shift.inserted) {
    poses = armature.poses.map(pose => pose.frame >= at ? { ...pose, frame: pose.frame + shift.inserted! } : pose);
    if (end !== undefined && end >= at) end += shift.inserted;
  } else {
    const count = shift.removed!;
    poses = armature.poses.filter(pose => pose.frame < at || pose.frame >= at + count)
      .map(pose => pose.frame >= at + count ? { ...pose, frame: pose.frame - count } : pose);
    if (end !== undefined && end >= at) end = Math.max(at, end - count);
  }
  if (!poses.length) return undefined;
  const first = armature.poses[0].frame;
  if (shift.removed && first >= at && first < at + shift.removed && poses[0].frame > at)
    poses[0] = { ...poses[0], frame: at }; // The first pose was cut: the span still starts at the cut.
  const next: Armature = { ...armature, poses };
  if (end === undefined || end <= poses.at(-1)!.frame) delete next.end;
  else next.end = end;
  return next;
}

/**
 * Keep armature layers consistent after any recorded change. When a timeline command inserted or
 * removed frames on a pose layer, its pose keys move with them; otherwise a layer whose keys no
 * longer match its rig is re-baked, and pose keys past the timeline's end are dropped. Returns
 * the same array when nothing needed fixing. `previous` is the layers before the change.
 */
export function reconcileArmatures(layers: Layer[], duration: number, previous?: readonly Layer[]): Layer[] {
  let changed = false;
  const next = layers.map(layer => {
    const armature = layer.armature;
    if (!armature) return layer;
    const beyond = armature.poses.at(-1)!.frame >= duration || (armature.end !== undefined && armature.end >= duration);
    const frames = bakedFrames(armature, duration);
    // Depth-only keys can split a hold without changing the rig's pose timing.
    let generated = 0;
    if (!beyond && layer.keys.every(key => {
      if (key.frame === frames[generated]) { generated++; return true; }
      return !!key.spatial && key.frame < (armature.end ?? duration);
    }) && generated === frames.length) return layer;
    changed = true;
    const old = previous?.find(item => item.id === layer.id);
    if (old?.armature && JSON.stringify(old.armature) === JSON.stringify(armature)) {
      const shift = frameShift(old.keys, layer.keys);
      if (shift) {
        const moved = shiftPoses(armature, shift);
        if (!moved) {
          const plain = { ...layer };
          delete plain.armature;
          return plain;
        }
        return fitArmatureToDuration({ ...layer, armature: moved }, duration);
      }
    }
    return fitArmatureToDuration(layer, duration);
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
  // Several changed frames means a timeline command, which reconcileArmatures handles.
  if (edited.length !== 1) return after;
  const key = edited[0];
  const prior = holding(key.frame);
  if (!prior || prior.endOfLayer) return after;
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
