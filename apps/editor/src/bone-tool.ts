import type { Armature, ArmaturePose, Point } from '../../../packages/document/src';
import { mapPoint } from '../../../packages/geometry/src/affine';
import { solveForward, type BoneState } from '../../../packages/geometry/src/armature';

/** What a press on the stage found on an armature: a bone's tail joint, its head, or its body. */
export type BoneHit = { bone: number; part: 'head' | 'tail' | 'body'; grip: Point };

const toBone = (state: BoneState, p: Point): Point => {
  const [c, s] = state.matrix;
  const x = p.x - state.head.x, y = p.y - state.head.y;
  return { x: c * x + s * y, y: -s * x + c * y };
};

/**
 * Find the bone under a stage point. Joints win over bodies, and later (child) bones win over
 * earlier ones where they overlap, as they are drawn on top.
 */
export function hitBone(armature: Armature, pose: Pick<ArmaturePose, 'x' | 'y' | 'angles'>, p: Point, radius: number): BoneHit | undefined {
  const states = solveForward(armature, pose);
  for (let i = states.length - 1; i >= 0; i--) {
    const { tail } = states[i];
    if (Math.hypot(p.x - tail.x, p.y - tail.y) <= radius * 1.5)
      return { bone: i, part: 'tail', grip: { x: armature.bones[i].length, y: 0 } };
  }
  if (Math.hypot(p.x - states[0].head.x, p.y - states[0].head.y) <= radius * 1.5)
    return { bone: 0, part: 'head', grip: { x: 0, y: 0 } };
  for (let i = states.length - 1; i >= 0; i--) {
    const local = toBone(states[i], p);
    const length = armature.bones[i].length;
    const half = Math.max(radius, Math.min(length * 0.12, radius * 3));
    if (local.x >= 0 && local.x <= length && Math.abs(local.y) <= half * (1 - local.x / length / 2) + radius / 2)
      return { bone: i, part: 'body', grip: { x: Math.max(local.x, length * 0.25), y: 0 } };
  }
  return undefined;
}

/** Grip point on a bone for a stage point, in the bone's own space. */
export function boneGrip(armature: Armature, pose: Pick<ArmaturePose, 'x' | 'y' | 'angles'>, bone: number, p: Point): Point {
  return toBone(solveForward(armature, pose)[bone], p);
}

export type BoneOverlayColors = { bone: string; selected: string; outline: string; joint: string };
export const BONE_COLORS: BoneOverlayColors = { bone: '#b9a4ff', selected: '#34d399', outline: '#3b2f6b', joint: '#ffffff' };

/** Draw one bone as Flash does: a long kite from a round head to the tail joint. */
function kite(ctx: CanvasRenderingContext2D, head: Point, tail: Point, zoom: number, fill: string, outline: string) {
  const dx = tail.x - head.x, dy = tail.y - head.y;
  const length = Math.hypot(dx, dy);
  if (!length) return;
  const ux = dx / length, uy = dy / length;
  const width = Math.min(length * 0.12, 7 / zoom);
  const shoulder = { x: head.x + ux * Math.min(length * 0.15, 12 / zoom), y: head.y + uy * Math.min(length * 0.15, 12 / zoom) };
  ctx.beginPath();
  ctx.moveTo(head.x, head.y);
  ctx.lineTo(shoulder.x - uy * width, shoulder.y + ux * width);
  ctx.lineTo(tail.x, tail.y);
  ctx.lineTo(shoulder.x + uy * width, shoulder.y - ux * width);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.globalAlpha = 0.85;
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.strokeStyle = outline;
  ctx.lineWidth = 1 / zoom;
  ctx.stroke();
}
function joint(ctx: CanvasRenderingContext2D, at: Point, zoom: number, fill: string, outline: string, size = 3.5) {
  ctx.beginPath();
  ctx.arc(at.x, at.y, size / zoom, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = outline;
  ctx.lineWidth = 1 / zoom;
  ctx.stroke();
}

/** Paint an armature's bones over the stage, in stage coordinates. */
export function drawArmature(ctx: CanvasRenderingContext2D, armature: Armature, pose: Pick<ArmaturePose, 'x' | 'y' | 'angles' | 'shifts'>,
  zoom: number, selected?: string, colors = BONE_COLORS) {
  const states = solveForward(armature, pose);
  ctx.save();
  states.forEach((state, i) => {
    const bone = armature.bones[i];
    const chosen = bone.id === selected;
    kite(ctx, state.head, state.tail, zoom, chosen ? colors.selected : colors.bone, colors.outline);
    if (chosen && bone.minAngle !== undefined && bone.maxAngle !== undefined) {
      // Show the allowed swing as an arc around the joint.
      const parent = bone.parentId ? states[armature.bones.findIndex(item => item.id === bone.parentId)].angle : 0;
      const radius = Math.min(bone.length * 0.5, 30 / zoom);
      ctx.beginPath();
      ctx.moveTo(state.head.x, state.head.y);
      ctx.arc(state.head.x, state.head.y, radius, (parent + bone.minAngle) * Math.PI / 180, (parent + bone.maxAngle) * Math.PI / 180);
      ctx.closePath();
      ctx.fillStyle = colors.selected;
      ctx.globalAlpha = 0.2;
      ctx.fill();
      ctx.globalAlpha = 1;
    }
  });
  states.forEach((state, i) => {
    joint(ctx, state.tail, zoom, armature.bones[i].fixed ? colors.outline : colors.joint, colors.outline);
  });
  joint(ctx, states[0].head, zoom, colors.joint, colors.outline, 4.5);
  // Pinned tails get a square pin, like Flash.
  states.forEach((state, i) => {
    if (!armature.bones[i].pinned) return;
    const size = 5 / zoom;
    ctx.fillStyle = colors.selected;
    ctx.strokeStyle = colors.outline;
    ctx.lineWidth = 1 / zoom;
    ctx.fillRect(state.tail.x - size, state.tail.y - size, size * 2, size * 2);
    ctx.strokeRect(state.tail.x - size, state.tail.y - size, size * 2, size * 2);
  });
  ctx.restore();
}

/** Paint the bone being dragged out with the Bone tool. */
export function drawBoneDraft(ctx: CanvasRenderingContext2D, head: Point, tail: Point, zoom: number, colors = BONE_COLORS) {
  ctx.save();
  kite(ctx, head, tail, zoom, colors.selected, colors.outline);
  joint(ctx, head, zoom, colors.joint, colors.outline);
  ctx.restore();
}

export const toStage = (state: BoneState, local: Point) => mapPoint(state.matrix, local);
