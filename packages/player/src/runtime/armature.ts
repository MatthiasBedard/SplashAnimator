import { armatureKernel } from '../../../geometry/src/armature-kernel';
import { pointWeights } from '../../../geometry/src/skin-weights';
import type { Box, Mat, PaintShape, RigData } from '../movie';
import { Art, readPath } from './art';
import { core } from './core';
import { IDENTITY, type DisplayObject, type Drawing } from './display';
import type { PointLike } from './geom';
import type { MovieClip } from './movieclip';

const kernel = armatureKernel();
type Pose = ReturnType<typeof kernel.restPose>;
type Session = ReturnType<typeof kernel.poseSession>;
const times = kernel.multiply;

/** How far `reach` may go to get a bone to its target. */
export interface ReachSettings {
  /** Bend at most this many bones, counted from the one that reaches. */
  chainLength?: number;
  /** Move pinned bones too. */
  ignorePins?: boolean;
}
/**
 * The bones of an armature layer, made with the Bone tool.
 * `const arm = getArmature('Arm'); arm.reach('Hand', { x: stage.mouseX, y: stage.mouseY });`
 * Bones go by name. Points are in the coordinates of the timeline that holds the armature.
 * Once a script has posed it, the armature keeps that pose until `reset()`.
 */
export class Armature {
  private session: Session | undefined;
  private timeline = -1;
  private bends: (Bend | undefined)[] | undefined;
  private rest: Mat[];
  /** @internal */ _posed = false;

  /** @internal */
  constructor(private clip: MovieClip, private layer: number, private data: RigData) {
    this.rest = kernel.solveForward(data, kernel.restPose(data)).map((b) => kernel.invertRigid(b.matrix));
  }
  get name(): string { return this.data.name; }
  /** Names of the bones, parents before children. */
  get bones(): string[] { return this.data.bones.map((b) => b.name); }
  /** A script holds the pose now; the timeline's poses don't show. */
  get posed(): boolean { return this._posed; }
  /** Position of the first joint. */
  get x(): number { return this.now().position().x; }
  get y(): number { return this.now().position().y; }

  /** A bone's angle in degrees: from its parent's direction, or from the right for the first bone. */
  angle(bone: string): number { return this.now().angle(bone); }
  /** A bone's direction in degrees, whatever its parents do. */
  direction(bone: string): number { return this.now().worldAngle(bone); }
  /** Where a bone starts. */
  head(bone: string): PointLike { return this.now().head(bone); }
  /** Where a bone ends. */
  tail(bone: string): PointLike { return this.now().tail(bone); }

  /** Turn a bone to an angle. The joint's limits hold. */
  setAngle(bone: string, degrees: number): this { return this.change((s) => s.setAngle(bone, degrees)); }
  /** Turn a bone by some degrees. */
  rotate(bone: string, degrees: number): this { return this.change((s) => s.rotate(bone, degrees)); }
  /** Point a bone at a place without moving its parents. */
  aim(bone: string, target: PointLike): this { return this.change((s) => s.aim(bone, target)); }
  /** Bend the bones above so that this bone's end gets to a place, as dragging it does. */
  reach(bone: string, target: PointLike, settings?: ReachSettings): this { return this.change((s) => s.reach(bone, target, settings)); }
  /** Move the whole armature by its first joint. */
  moveTo(x: number, y: number): this { return this.change((s) => s.moveTo(x, y)); }
  /** Slide a joint along its parent. Needs joint translation on that bone. */
  slide(bone: string, x: number, y: number): this { return this.change((s) => s.slide(bone, x, y)); }
  /** Follow the timeline again. */
  reset(): void {
    if (!this._posed) return;
    this._posed = false;
    this.session = undefined;
    this.clip._show(this.clip._frame);
  }

  private now(): Session {
    const { data } = this, frame = this.clip._frame;
    if (!this.session || (!this._posed && this.timeline !== frame)) {
      this.timeline = frame;
      this.session = kernel.poseSession(data, this.timelinePose(Math.max(data.start, Math.min(frame, data.end - 1))));
    }
    return this.session;
  }
  private timelinePose(frame: number): Pose {
    const { data } = this;
    if (!kernel.hasSprings(data)) return kernel.poseAt(data, frame);
    return kernel.framePoses(data, data.end, frame).filter((p) => p.frame <= frame).at(-1) ?? kernel.poseAt(data, frame);
  }
  private change(step: (session: Session) => unknown): this {
    step(this.now());
    this._posed = true;
    this.clip._show(this.clip._frame);
    return this;
  }
  /** Does a script's pose show on this frame? @internal */
  _holds(frame: number): boolean { return this._posed && frame >= this.data.start && frame < this.data.end; }
  /** Put the artwork where the bones are. @internal */
  _pose(shown: { item: unknown; node: DisplayObject }[]): void {
    const { data } = this;
    const motions = kernel.solveForward(data, this.now().pose()).map((b, i) => times(b.matrix, this.rest[i]));
    for (const { item, node } of shown) {
      const at = data.items.findIndex((i) => i[0] === item);
      if (at < 0 || node.parent !== this.clip || node._layer < 0) continue;
      const [placed, bones] = data.items[at], m = placed.m ?? IDENTITY;
      if (bones.length === 1) {
        if (!(node._own & 1)) node._setMatrix(times(motions[bones[0]], m as Mat));
      } else if (bones.length) {
        this.bends ??= [];
        const bend = (this.bends[at] ??= new Bend(data, core.movie!.art[placed.a!].s, m as Mat, bones));
        bend.pose(motions);
        (node as Drawing)._show(bend);
        node._touch();
      }
    }
  }
}

type Weights = { index: number; weight: number }[];
/** Artwork that bends with several bones. */
class Bend extends Art {
  private weights = new Map<string, Weights>();
  private from: PaintShape[];
  private back: Mat;
  private limbs: Parameters<typeof pointWeights>[1];
  constructor(rig: RigData, from: PaintShape[], private m: Mat, bones: number[]) {
    super({ b: [0, 0, 0, 0], s: [] });
    this.from = from;
    const det = m[0] * m[3] - m[1] * m[2] || 1, rest = kernel.solveForward(rig, kernel.restPose(rig));
    this.back = [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det, (m[2] * m[5] - m[3] * m[4]) / det, (m[1] * m[4] - m[0] * m[5]) / det];
    this.limbs = bones.map((index) => ({ index, head: rest[index].head, tail: rest[index].tail, length: rig.bones[index].length }));
  }
  pose(motions: Mat[]): void {
    const { m, back } = this, box: Box = [Infinity, Infinity, -Infinity, -Infinity];
    const move = (x: number, y: number): [number, number] => {
      const p = { x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] }, key = x + ' ' + y;
      let weights = this.weights.get(key);
      if (!weights) this.weights.set(key, (weights = pointWeights(p, this.limbs)));
      let px = 0, py = 0;
      for (const { index, weight } of weights) {
        const q = kernel.mapPoint(motions[index], p);
        px += q.x * weight;
        py += q.y * weight;
      }
      const out: [number, number] = [back[0] * px + back[2] * py + back[4], back[1] * px + back[3] * py + back[5]];
      box[0] = Math.min(box[0], out[0]);
      box[1] = Math.min(box[1], out[1]);
      box[2] = Math.max(box[2], out[0]);
      box[3] = Math.max(box[3], out[1]);
      return out;
    };
    type Step = (string | number)[];
    const bend = (steps: readonly Step[]): Step[] => steps.map((step) => {
      const out: Step = [step[0]];
      for (let i = 1; i < step.length; i += 2) out.push(...move(step[i] as number, step[i + 1] as number));
      return out;
    });
    let pad = 0;
    const shapes = this.from.map((shape) => {
      pad = Math.max(pad, ((shape.strokeWidth as number | undefined) ?? 0) * (shape.strokeJoin === 'miter' ? 2 : 1));
      const parts = shape.pressurePaint as { commands: Step[] }[] | undefined;
      return { ...shape, d: bend(readPath(shape.d ?? '') as Step[]).map(([c, ...n]) => c + n.join(' ')).join(''),
        ...(parts ? { pressurePaint: parts.map((part) => ({ ...part, commands: bend(part.commands) })) } : {}) };
    });
    this._replace({ b: [box[0] - pad, box[1] - pad, box[2] + pad, box[3] + pad], s: shapes });
  }
}

core.armature = (clip: MovieClip, name: string): Armature => {
  const layers = clip._symbol?.layers ?? [];
  const at = layers.findIndex((l) => l.rig?.name === name);
  if (at < 0) {
    const names = layers.flatMap((l) => (l.rig ? [l.rig.name] : []));
    throw Error(`There is no armature "${name}" on this timeline. ${names.length ? `It has ${names.join(', ')}.` : 'It has none.'}`);
  }
  const rigs = (clip._rigs ??= new Map<number, Armature>());
  let found = rigs.get(at);
  if (!found) rigs.set(at, (found = new Armature(clip, at, layers[at].rig!)));
  return found;
};
