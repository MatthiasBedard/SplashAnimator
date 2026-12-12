/*
 * Armature kinematics kernel.
 *
 * Everything lives inside one function with no outside references, so the script runtime can
 * embed it with `armatureKernel.toString()` and run exactly the same rig math in its sandbox as
 * the editor does. Do not reference imports or module-level values from inside it.
 *
 * Angles are degrees, clockwise from +x in layer coordinates (y down), like `Vector.rotation`.
 */

export type KernelPoint = { x: number; y: number };
export type KernelMatrix = [number, number, number, number, number, number];
export type KernelBone = {
  id: string;
  parentId?: string;
  x: number;
  y: number;
  angle: number;
  length: number;
  fixed?: true;
  minAngle?: number;
  maxAngle?: number;
  pinned?: true;
  slideX?: { min: number; max: number };
  slideY?: { min: number; max: number };
  spring?: { strength: number; damping: number };
};
/** Same shapes as `MotionEase` in the document package (kept local: the kernel is self-contained). */
export type KernelCurve = 'linear' | 'in' | 'out' | 'in-out' | { kind: 'cubic'; x1: number; y1: number; x2: number; y2: number } |
  { kind: 'curve'; points: { x: number; y: number; ix: number; iy: number; ox: number; oy: number }[] };
export type KernelPose = { frame: number; x: number; y: number; angles: number[]; shifts?: number[]; ease?: number; curve?: KernelCurve };
export type KernelRig = { bones: readonly KernelBone[] };
export type BoneState = { head: KernelPoint; tail: KernelPoint; angle: number; matrix: KernelMatrix };
export type ReachOptions = {
  /** Point on the dragged bone, in its own space (x along the bone). Defaults to the tail. */
  grip?: KernelPoint;
  /** Stop climbing the chain at this many bones (the dragged bone counts as one). */
  chainLength?: number;
  iterations?: number;
  /** Ignore pins (scripts and numeric edits that place bones directly). */
  ignorePins?: boolean;
};

export function armatureKernel() {
  const RAD = Math.PI / 180;
  const DEG = 180 / Math.PI;

  /** Wrap an angle to (-180, 180]. */
  function wrapAngle(degrees: number) {
    const wrapped = ((degrees % 360) + 540) % 360 - 180;
    return wrapped === -180 ? 180 : wrapped;
  }
  function boneMatrix(head: KernelPoint, angle: number): KernelMatrix {
    const c = Math.cos(angle * RAD), s = Math.sin(angle * RAD);
    return [c, s, -s, c, head.x, head.y];
  }
  function mapPoint(m: KernelMatrix, p: KernelPoint): KernelPoint {
    return { x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] };
  }
  function invertRigid(m: KernelMatrix): KernelMatrix {
    const c = m[0], s = m[1];
    return [c, -s, s, c, -(c * m[4] + s * m[5]), s * m[4] - c * m[5]];
  }
  function multiply(a: KernelMatrix, b: KernelMatrix): KernelMatrix {
    return [
      a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
      a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
      a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5],
    ];
  }
  function parents(rig: KernelRig) {
    const index = new Map(rig.bones.map((bone, i) => [bone.id, i]));
    return rig.bones.map(bone => bone.parentId === undefined ? -1 : index.get(bone.parentId) ?? -1);
  }
  function boneIndex(rig: { bones: readonly { id: string; name?: string }[] }, idOrName: string) {
    const byId = rig.bones.findIndex(bone => bone.id === idOrName);
    return byId >= 0 ? byId : rig.bones.findIndex(bone => bone.name === idOrName);
  }
  /** The rest pose: root position and each bone's own (parent-relative) angle. */
  function restPose(rig: KernelRig, frame = 0): KernelPose {
    const up = parents(rig);
    return {
      frame, x: rig.bones[0].x, y: rig.bones[0].y,
      angles: rig.bones.map((bone, i) => up[i] < 0 ? bone.angle : wrapAngle(bone.angle - rig.bones[up[i]].angle)),
    };
  }
  /** Where each child's head sits in its parent's bone space, measured in the rest pose. */
  function restOffsets(rig: KernelRig) {
    const up = parents(rig);
    return rig.bones.map((bone, i) => {
      if (up[i] < 0) return { x: 0, y: 0 };
      const parent = rig.bones[up[i]];
      return mapPoint(invertRigid(boneMatrix(parent, parent.angle)), bone);
    });
  }
  const shiftOf = (pose: Pick<KernelPose, 'shifts'>, i: number) =>
    pose.shifts ? { x: pose.shifts[2 * i], y: pose.shifts[2 * i + 1] } : { x: 0, y: 0 };

  /** Forward kinematics: every bone's placement for a pose. */
  function solveForward(rig: KernelRig, pose: Pick<KernelPose, 'x' | 'y' | 'angles' | 'shifts'>, offsets = restOffsets(rig)): BoneState[] {
    const up = parents(rig);
    const states: BoneState[] = [];
    rig.bones.forEach((bone, i) => {
      const shift = shiftOf(pose, i);
      let head: KernelPoint, angle: number;
      if (up[i] < 0) {
        head = { x: pose.x + shift.x, y: pose.y + shift.y };
        angle = pose.angles[i];
      } else {
        const parent = states[up[i]];
        head = mapPoint(parent.matrix, { x: offsets[i].x + shift.x, y: offsets[i].y + shift.y });
        angle = parent.angle + pose.angles[i];
      }
      const m = boneMatrix(head, angle);
      states.push({ head, angle, matrix: m, tail: mapPoint(m, { x: bone.length, y: 0 }) });
    });
    return states;
  }

  /** Keep a joint angle inside its limits, choosing the turn closest to the limits' middle. */
  function constrainAngle(bone: Pick<KernelBone, 'minAngle' | 'maxAngle'>, angle: number) {
    if (bone.minAngle === undefined || bone.maxAngle === undefined) return angle;
    const middle = (bone.minAngle + bone.maxAngle) / 2;
    const near = middle + wrapAngle(angle - middle);
    return Math.min(bone.maxAngle, Math.max(bone.minAngle, near));
  }
  const clamp = (value: number, range?: { min: number; max: number }) =>
    range ? Math.min(range.max, Math.max(range.min, value)) : 0;

  /** One CCD step on joint `joint` that moves `effector` (a function of the pose) toward `target`. */
  function stepJoint(rig: KernelRig, pose: KernelPose, offsets: KernelPoint[], up: number[], joint: number,
    effector: (states: BoneState[]) => KernelPoint, target: KernelPoint) {
    const bone = rig.bones[joint];
    let moved = 0;
    if (bone.slideX || bone.slideY) {
      // Joint translation: slide the head along the parent's axes toward the target, within limits.
      const states = solveForward(rig, pose, offsets);
      const end = effector(states);
      const axis = up[joint] < 0 ? 0 : states[up[joint]].angle * RAD;
      const dx = target.x - end.x, dy = target.y - end.y;
      const c = Math.cos(axis), s = Math.sin(axis);
      const shifts = pose.shifts ? [...pose.shifts] : rig.bones.flatMap(() => [0, 0]);
      const x = clamp(shifts[2 * joint] + c * dx + s * dy, bone.slideX);
      const y = clamp(shifts[2 * joint + 1] - s * dx + c * dy, bone.slideY);
      moved = Math.hypot(x - shifts[2 * joint], y - shifts[2 * joint + 1]);
      shifts[2 * joint] = x;
      shifts[2 * joint + 1] = y;
      pose = { ...pose, shifts };
    }
    if (!bone.fixed) {
      const states = solveForward(rig, pose, offsets);
      const end = effector(states);
      const pivot = states[joint].head;
      if (Math.hypot(end.x - pivot.x, end.y - pivot.y) > 1e-9 && Math.hypot(target.x - pivot.x, target.y - pivot.y) > 1e-9) {
        const from = Math.atan2(end.y - pivot.y, end.x - pivot.x) * DEG;
        const to = Math.atan2(target.y - pivot.y, target.x - pivot.x) * DEG;
        const angles = [...pose.angles];
        const next = constrainAngle(bone, angles[joint] + wrapAngle(to - from));
        moved = Math.max(moved, Math.abs(next - angles[joint]));
        angles[joint] = next;
        pose = { ...pose, angles };
      }
    }
    return { pose, moved };
  }

  /**
   * Inverse kinematics, as dragging a bone works in Flash: turn (and slide, where allowed) the
   * joints from `bone` up to the root so the grip reaches the target. Joints with rotation off
   * stay put, limits hold, and pinned bones keep their tails in place: bones above a pin don't
   * move, and other pinned branches bend to stay where they are. Cyclic coordinate descent,
   * started from the current pose so successive drags are stable.
   */
  function solveReach(rig: KernelRig, pose: KernelPose, bone: number, target: KernelPoint, options: ReachOptions = {}): KernelPose {
    if (!(bone >= 0 && bone < rig.bones.length)) throw Error('Choose a bone of this armature.');
    if (!Number.isFinite(target.x) || !Number.isFinite(target.y)) throw Error('Choose a finite target point.');
    const offsets = restOffsets(rig), up = parents(rig);
    const grip = options.grip ?? { x: rig.bones[bone].length, y: 0 };
    const pins = options.ignorePins ? [] : rig.bones.flatMap((item, i) => item.pinned && i !== bone ? [i] : []);
    const above = new Set<number>();
    for (let at = up[bone]; at >= 0; at = up[at]) above.add(at);
    // A pin on the dragged bone's own chain holds everything from the pin up.
    const blocked = new Set<number>();
    for (const pin of pins) if (above.has(pin)) for (let at = pin; at >= 0; at = up[at]) blocked.add(at);
    const chain: number[] = [];
    for (let at = bone; at >= 0 && !blocked.has(at) && chain.length < (options.chainLength ?? Infinity); at = up[at]) chain.push(at);
    const start = solveForward(rig, pose, offsets);
    const holds = pins.filter(pin => !above.has(pin)).map(pin => {
      // Bend the pinned branch from the pin up to where it meets the dragged chain.
      // Every joint above the pin helps hold it, including shared joints of the dragged chain, so
      // a pin on a sibling branch resists turning their common parent. Pins act after the drag
      // in each round, so they win where the two conflict.
      const joints: number[] = [];
      for (let at = pin; at >= 0 && !blocked.has(at); at = up[at]) joints.push(at);
      return { pin, joints, target: start[pin].tail };
    }).filter(hold => hold.joints.length);
    let current: KernelPose = { ...pose, angles: [...pose.angles], ...(pose.shifts ? { shifts: [...pose.shifts] } : {}) };
    const grabbed = (states: BoneState[]) => mapPoint(states[bone].matrix, grip);
    const iterations = options.iterations ?? (holds.length ? 60 : 24);
    for (let round = 0; round < iterations; round++) {
      let moved = 0;
      for (const joint of chain) {
        const step = stepJoint(rig, current, offsets, up, joint, grabbed, target);
        current = step.pose;
        moved = Math.max(moved, step.moved);
      }
      for (const hold of holds) for (const joint of hold.joints) {
        const step = stepJoint(rig, current, offsets, up, joint, states => states[hold.pin].tail, hold.target);
        current = step.pose;
        moved = Math.max(moved, step.moved);
      }
      const end = grabbed(solveForward(rig, current, offsets));
      if ((Math.hypot(end.x - target.x, end.y - target.y) < 1e-3 && !holds.length) || moved < 1e-6) break;
    }
    // Pins win: finish with rounds that only hold the pinned tails where they were.
    for (let round = 0; holds.length && round < 40; round++) {
      let moved = 0;
      for (const hold of holds) for (const joint of hold.joints) {
        const step = stepJoint(rig, current, offsets, up, joint, states => states[hold.pin].tail, hold.target);
        current = step.pose;
        moved = Math.max(moved, step.moved);
      }
      if (moved < 1e-6) break;
    }
    return current;
  }

  /** Turn one bone (and everything below it) to point at a target, leaving its parents alone. */
  function solveAim(rig: KernelRig, pose: KernelPose, bone: number, target: KernelPoint): KernelPose {
    if (rig.bones[bone].fixed) return pose;
    const state = solveForward(rig, pose)[bone];
    const to = Math.atan2(target.y - state.head.y, target.x - state.head.x) * DEG;
    const angles = [...pose.angles];
    angles[bone] = constrainAngle(rig.bones[bone], angles[bone] + wrapAngle(to - state.angle));
    return { ...pose, angles };
  }

  /** Flash classic ease: -100 eases in (slow start), 100 eases out (slow end). */
  function easeProgress(t: number, ease = 0) {
    const e = Math.max(-1, Math.min(1, ease / 100));
    return t + e * t * (1 - t);
  }
  /** Progress through a timeline easing curve, as live tweens evaluate it. */
  function curveProgress(t: number, curve: KernelCurve) {
    if (t <= 0 || t >= 1) return t;
    const bezier = (u: number, a: number, b: number, c: number, d: number) => {
      const v = 1 - u;
      return v * v * v * a + 3 * v * v * u * b + 3 * v * u * u * c + u * u * u * d;
    };
    const solve = (a: number, b: number, c: number, d: number) => {
      let low = 0, high = 1;
      for (let i = 0; i < 60; i++) {
        const u = (low + high) / 2;
        if (bezier(u, a, b, c, d) < t) low = u;
        else high = u;
      }
      return (low + high) / 2;
    };
    if (typeof curve === 'object' && curve.kind === 'curve') {
      const points = curve.points;
      let i = 0;
      while (i < points.length - 2 && t > points[i + 1].x) i++;
      const p = points[i], q = points[i + 1];
      return bezier(solve(p.x, p.x + p.ox, q.x + q.ix, q.x), p.y, p.y + p.oy, q.y + q.iy, q.y);
    }
    if (typeof curve === 'object' && curve.kind === 'cubic')
      return bezier(solve(0, curve.x1, curve.x2, 1), 0, curve.y1, curve.y2, 1);
    if (curve === 'in') return t * t;
    if (curve === 'out') return 1 - (1 - t) * (1 - t);
    if (curve === 'in-out') return t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t);
    return t;
  }

  /** The pose shown at a frame: pose keys hold, and the frames between two keys turn each joint. */
  function poseAt(rig: { poses: readonly KernelPose[] }, frame: number): KernelPose {
    const poses = rig.poses;
    let index = poses.length - 1;
    while (index > 0 && poses[index].frame > frame) index--;
    const from = poses[index], to = poses[index + 1];
    const copy = (pose: KernelPose): KernelPose => ({
      frame, x: pose.x, y: pose.y, angles: [...pose.angles], ...(pose.shifts ? { shifts: [...pose.shifts] } : {}),
    });
    if (!to || frame <= from.frame) return copy(from);
    const linear = (frame - from.frame) / (to.frame - from.frame);
    const t = from.curve !== undefined ? curveProgress(linear, from.curve) : easeProgress(linear, from.ease);
    const mix = (a: number, b: number) => a + (b - a) * t;
    const out: KernelPose = { frame, x: mix(from.x, to.x), y: mix(from.y, to.y), angles: from.angles.map((a, i) => mix(a, to.angles[i])) };
    if (from.shifts || to.shifts) {
      const a = from.shifts ?? to.shifts!.map(() => 0), b = to.shifts ?? from.shifts!.map(() => 0);
      out.shifts = a.map((value, i) => mix(value, b[i]));
    }
    return out;
  }

  const hasSprings = (rig: KernelRig) => rig.bones.some(bone => !!bone.spring && bone.spring.strength > 0);

  /**
   * The poses to show for every frame from the span start, with springs applied: a sprung bone
   * follows its target angle on the stage with lag and overshoot, so it trails its parent's
   * motion and settles after the last pose (Flash's Spring strength and damping). Without springs
   * this is just `poseAt` per frame up to the last pose key. `until` is the last frame wanted.
   */
  function framePoses(rig: KernelRig & { poses: readonly KernelPose[] }, end: number, until = end - 1): KernelPose[] {
    const start = rig.poses[0].frame;
    const last = rig.poses[rig.poses.length - 1].frame;
    const out: KernelPose[] = [];
    if (!hasSprings(rig)) {
      for (let frame = start; frame < end && frame <= Math.min(last, until); frame++) out.push(poseAt(rig, frame));
      return out;
    }
    const up = parents(rig);
    const world = rig.bones.map(() => 0), speed = rig.bones.map(() => 0);
    for (let frame = start; frame < end && frame <= until; frame++) {
      const target = poseAt(rig, frame);
      const angles = [...target.angles];
      let settled = true;
      rig.bones.forEach((bone, i) => {
        const parentWorld = up[i] < 0 ? 0 : world[up[i]];
        const goal = parentWorld + target.angles[i];
        const spring = bone.spring;
        if (frame === start || !spring || spring.strength <= 0) {
          world[i] = goal;
          speed[i] = 0;
        } else {
          // A damped spring per frame: strength sets stiffness, damping is the share of critical
          // damping, so 100 settles without overshoot and 0 rings for a long time.
          const stiffness = 0.03 + 0.37 * Math.min(100, spring.strength) / 100;
          const friction = 2 * (0.05 + 0.95 * Math.min(100, spring.damping) / 100) * Math.sqrt(stiffness);
          speed[i] += wrapAngle(goal - world[i]) * stiffness - speed[i] * Math.min(1, friction);
          world[i] += speed[i];
          if (Math.abs(speed[i]) > 0.01 || Math.abs(wrapAngle(goal - world[i])) > 0.01) settled = false;
        }
        angles[i] = world[i] - parentWorld;
      });
      out.push({ ...target, angles });
      if (frame >= last && settled) break;
    }
    return out;
  }

  /**
   * A mutable pose with the bone-by-name API that code uses (`createRig` in the editor, and
   * `stage.getArmature` in frame scripts). Reads reflect every change; `changed` hears each new
   * pose, or `undefined` after `reset()` goes back to `start`. `current` (default `start`) is the
   * pose to begin from. Inputs are checked because scripts call this directly.
   */
  function poseSession(rig: KernelRig & { bones: readonly (KernelBone & { name?: string })[] }, start: KernelPose,
    changed?: (pose: KernelPose | undefined) => void, current: KernelPose = start) {
    const copy = (pose: KernelPose): KernelPose => ({
      frame: pose.frame, x: pose.x, y: pose.y, angles: [...pose.angles], ...(pose.shifts ? { shifts: [...pose.shifts] } : {}),
    });
    let pose = copy(current);
    let states: BoneState[] | undefined;
    const placed = () => states ??= solveForward(rig, pose);
    const find = (bone: string | number) => {
      const index = typeof bone === 'number' ? bone : typeof bone === 'string' ? boneIndex(rig, bone) : -1;
      if (!Number.isInteger(index) || index < 0 || index >= rig.bones.length)
        throw Error('No bone named ' + JSON.stringify(bone) + ' in this armature.');
      return index;
    };
    const finite = (...values: unknown[]) => {
      if (!values.every(value => typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 1e7))
        throw Error('Armature values must be finite numbers.');
    };
    const point = (value: unknown): KernelPoint => {
      const x = (value as KernelPoint | undefined)?.x, y = (value as KernelPoint | undefined)?.y;
      finite(x, y);
      return { x: x as number, y: y as number };
    };
    const set = (next: KernelPose) => {
      pose = next;
      states = undefined;
      changed?.(copy(pose));
      return api;
    };
    const api = {
      /** The bone's own angle: relative to its parent, or to the stage for the root. */
      angle: (bone: string | number) => pose.angles[find(bone)],
      /** The bone's direction on the stage, in degrees. */
      worldAngle: (bone: string | number) => placed()[find(bone)].angle,
      head: (bone: string | number): KernelPoint => ({ ...placed()[find(bone)].head }),
      tail: (bone: string | number): KernelPoint => ({ ...placed()[find(bone)].tail }),
      /** Where the root joint is (before any root slide). */
      position: (): KernelPoint => ({ x: pose.x, y: pose.y }),
      /** How far a joint has slid along its parent's axes (joint translation). */
      offset: (bone: string | number): KernelPoint => {
        const i = find(bone);
        return pose.shifts ? { x: pose.shifts[2 * i], y: pose.shifts[2 * i + 1] } : { x: 0, y: 0 };
      },
      /** Set a joint's own angle. Joint rotation limits still apply. */
      setAngle(bone: string | number, degrees: number) {
        finite(degrees);
        const i = find(bone);
        const angles = [...pose.angles];
        angles[i] = constrainAngle(rig.bones[i], degrees);
        return set({ ...pose, angles });
      },
      rotate: (bone: string | number, degrees: number) => {
        finite(degrees);
        return api.setAngle(bone, api.angle(bone) + degrees);
      },
      /** Move the whole armature by its root joint. */
      moveTo(x: number, y: number) {
        finite(x, y);
        return set({ ...pose, x, y });
      },
      /** Slide a joint along its parent's axes. Only joints with translation on can slide, within limits. */
      slide(bone: string | number, x: number, y: number) {
        finite(x, y);
        const i = find(bone), item = rig.bones[i];
        if (!item.slideX && !item.slideY) throw Error('Turn on joint translation for this bone first.');
        const shifts = pose.shifts ? [...pose.shifts] : rig.bones.flatMap(() => [0, 0]);
        shifts[2 * i] = clamp(x, item.slideX);
        shifts[2 * i + 1] = clamp(y, item.slideY);
        return set({ ...pose, shifts });
      },
      /** IK: bend the chain above `bone` so its tail (or `options.grip`) reaches the target. Pins hold. */
      reach(bone: string | number, target: KernelPoint, options: ReachOptions = {}) {
        const safe: ReachOptions = {};
        if (options && typeof options === 'object') {
          if (options.grip !== undefined) safe.grip = point(options.grip);
          if (options.chainLength !== undefined) {
            if (!Number.isInteger(options.chainLength) || options.chainLength < 1) throw Error('chainLength must be a whole number of bones.');
            safe.chainLength = options.chainLength;
          }
          if (options.iterations !== undefined) {
            if (!Number.isInteger(options.iterations) || options.iterations < 1 || options.iterations > 200)
              throw Error('iterations must be a whole number from 1 to 200.');
            safe.iterations = options.iterations;
          }
          if (options.ignorePins !== undefined) safe.ignorePins = options.ignorePins === true;
        }
        return set(solveReach(rig, pose, find(bone), point(target), safe));
      },
      /** Point one bone at a target without moving its parents. */
      aim: (bone: string | number, target: KernelPoint) => set(solveAim(rig, pose, find(bone), point(target))),
      /** A copy of the pose: root position, joint angles and joint offsets. */
      pose: (): KernelPose => copy(pose),
      /** Go back to the pose this started from. */
      reset() {
        pose = copy(start);
        states = undefined;
        changed?.(undefined);
        return api;
      },
    };
    return api;
  }

  return {
    poseSession,
    wrapAngle, boneMatrix, mapPoint, invertRigid, multiply, parents, boneIndex, restPose, restOffsets,
    solveForward, constrainAngle, solveReach, solveAim, easeProgress, curveProgress, poseAt, hasSprings, framePoses,
  };
}
