import { isDynamicTextBinding } from './dynamic-text';
import {
  evaluatedMotionProgress,
  splitMotionCurve,
  validateMotionEase,
  type MotionEase,
} from './motion-ease';
import { rotationDelta, validateMotionRotation, type MotionRotation } from './motion-rotation';
import { motionEaseCurvePoints } from './motion-ease-presets';
import type { Keyframe, Layer, Project } from './index';

export const defaultCamera = {
  x: 0,
  y: 0,
  z: 0,
  pitch: 0,
  yaw: 0,
  roll: 0,
  zoom: 100,
  fov: 60,
  orthographic: false,
  near: 1,
  far: 1000000,
  depthScale: 1,
  fog: false,
  fogColor: '#b8c9df',
  fogStrength: 50,
  dof: false,
  focus: 0,
  focusRange: 100,
  blur: 12,
  shake: false,
  intensity: 8,
  frequency: 6,
  duration: 1,
  targetOffsetX: 0,
  targetOffsetY: 0,
  targetOffsetZ: 0,
  targetEase: 0,
};
export type CameraTarget = { kind: 'instance' | 'variable'; name: string };
export type Camera = typeof defaultCamera & { target?: CameraTarget };
export type CameraPoint = Pick<Camera, 'x' | 'y' | 'z'>;
// Control vectors relative to the start and end. Moving a key carries its handle.
export type CameraCurve = { out: CameraPoint; in: CameraPoint };
export type CameraTweens = (keyof Camera)[];
export const movementTweens: readonly (keyof Camera)[] = ['x', 'y', 'z', 'pitch', 'yaw', 'roll'];
// Before the checkboxes were added, every numeric value and fog color animated.
const legacyCameraTweens = (Object.keys(defaultCamera) as (keyof typeof defaultCamera)[]).filter(
  (name) => typeof defaultCamera[name] !== 'boolean' && !name.startsWith('target'),
);
export function cameraTweenFields(key?: SpatialKey): readonly (keyof Camera)[] {
  return key?.cameraTweens ?? (key?.camera ? legacyCameraTweens : movementTweens);
}
export function validateCameraTweens(fields: CameraTweens) {
  if (
    !Array.isArray(fields) ||
    new Set(fields).size !== fields.length ||
    fields.some((field) => typeof field !== 'string' || !Object.hasOwn(defaultCamera, field))
  )
    throw Error('Invalid camera tween properties.');
}
export const defaultDepth = {
  z: 0,
  resize: false,
  sort: false,
  face: false,
  tilt: false,
  rx: 0,
  ry: 0,
};
export type DepthAxis = 'z' | 'rx' | 'ry';
export type DepthField = keyof typeof defaultDepth;
export type Depth = typeof defaultDepth & {
  /** Missing switches retain the legacy layer timing, or motion for symbol Z. */
  tweens?: Partial<Record<DepthAxis, boolean>>;
  tweenValues?: Partial<Record<DepthAxis, number>>;
};

export function depthTweenEnabled(
  depth: Depth | undefined,
  axis: DepthAxis,
  symbol: boolean,
  legacy = false,
) {
  return depth?.tweens?.[axis] ?? (legacy || (symbol && axis === 'z'));
}

export function hasSpatialTiming(key: Keyframe) {
  return (
    !!key.spatial ||
    key.shapes.some(({ depth }) => depth?.tweens?.rx || depth?.tweens?.ry || depth?.tweenValues)
  );
}
export type CameraChannel = {
  [K in keyof typeof defaultCamera]: Camera[K] extends boolean ? never : K;
}[keyof typeof defaultCamera];
export type CameraEases = Partial<Record<CameraChannel, MotionEase>>;
export type SpatialKey = {
  camera?: Camera;
  depth?: Depth;
  interpolate?: boolean;
  ease?: MotionEase;
  cameraEases?: CameraEases;
  cameraCurve?: CameraCurve;
  cameraTweens?: CameraTweens;
  /** Original keys while animation is disabled, until the shared value is edited. */
  cameraTweenValues?: Partial<typeof defaultCamera>;
  /** Normalized switch time retained when splitting a camera tween. */
  cameraSwitchAt?: number;
  rollRotation?: Pick<MotionRotation, 'direction' | 'turns'>;
};

export function validateCameraTiming(key: SpatialKey) {
  if (key.cameraCurve !== undefined) {
    const curve = key.cameraCurve;
    if (
      !key.camera ||
      !curve ||
      [curve.out, curve.in].some(
        (point) =>
          !point ||
          ![point.x, point.y, point.z].every((v) => Number.isFinite(v) && Math.abs(v) <= 1e8),
      )
    )
      throw Error('Invalid camera curve handles.');
  }
  if (key.cameraTweens !== undefined) validateCameraTweens(key.cameraTweens);
  const saved = key.cameraTweenValues;
  if (saved !== undefined) {
    if (!key.camera || !saved || typeof saved !== 'object' || Array.isArray(saved))
      throw Error('Invalid saved camera tween values.');
    const fields = Object.keys(saved) as CameraTweens;
    validateCameraTweens(fields);
    if (fields.some((field) => cameraTweenFields(key).includes(field)))
      throw Error('Only disabled camera properties can have saved values.');
    // The two clipping planes may have been disabled at different times.
    validateSpatial({ ...defaultCamera, ...saved, near: 0.01 }, true);
    validateSpatial({ ...defaultCamera, ...saved, far: 1e8 }, true);
  }
  if (
    key.cameraSwitchAt !== undefined &&
    (!Number.isFinite(key.cameraSwitchAt) || key.cameraSwitchAt < 0 || key.cameraSwitchAt > 1)
  )
    throw Error('Invalid camera switch timing.');
  if (
    key.ease === undefined &&
    key.cameraEases === undefined &&
    key.rollRotation === undefined &&
    key.cameraTweens === undefined &&
    key.cameraSwitchAt === undefined
  )
    return;
  if (!key.camera) throw Error('Camera timing requires a camera key.');
  if (key.rollRotation !== undefined) {
    const rotation = key.rollRotation;
    if (
      !rotation ||
      Object.keys(rotation).some((name) => name !== 'direction' && name !== 'turns') ||
      rotation.turns > 10000
    )
      throw Error('Invalid camera roll rotation.');
    validateMotionRotation(rotation);
  }
  if (key.ease !== undefined) validateMotionEase(key.ease);
  const overrides = key.cameraEases;
  if (overrides === undefined) return;
  if (!overrides || typeof overrides !== 'object' || Array.isArray(overrides))
    throw Error('Invalid camera easing overrides.');
  for (const [name, ease] of Object.entries(overrides)) {
    if (
      !Object.hasOwn(defaultCamera, name) ||
      typeof defaultCamera[name as keyof typeof defaultCamera] === 'boolean'
    )
      throw Error('Invalid camera easing channel.');
    validateMotionEase(ease);
  }
}

export function validateSpatial(value: Camera | Depth, camera: boolean) {
  const defaults = camera ? defaultCamera : defaultDepth;
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw Error('Invalid spatial properties');
  for (const [name, initial] of Object.entries(defaults)) {
    const field = value[name as keyof typeof value];
    if (camera && name.startsWith('target') && field === undefined) continue;
    if (
      typeof field !== typeof initial ||
      (typeof field === 'number' && (!Number.isFinite(field) || Math.abs(field) > 1e8))
    )
      throw Error('Invalid camera or depth field ' + name);
  }
  if (!camera) {
    const { tweens, tweenValues } = value as Depth;
    for (const fields of [tweens, tweenValues]) {
      if (fields === undefined) continue;
      if (!fields || typeof fields !== 'object' || Array.isArray(fields))
        throw Error('Invalid depth tween settings.');
      for (const [name, setting] of Object.entries(fields)) {
        if (
          !['z', 'rx', 'ry'].includes(name) ||
          (fields === tweens
            ? typeof setting !== 'boolean'
            : typeof setting !== 'number' ||
              !Number.isFinite(setting) ||
              Math.abs(setting) > 1e8 ||
              tweens?.[name as DepthAxis] !== false)
        )
          throw Error('Invalid depth tween property.');
      }
    }
  }
  if ('fov' in value) {
    const c = value;
    if (c.target !== undefined) {
      const target = c.target;
      if (
        !target ||
        !['instance', 'variable'].includes(target.kind) ||
        typeof target.name !== 'string' ||
        !target.name.trim() ||
        target.name.length > 200 ||
        (target.kind === 'variable' && !isDynamicTextBinding(target.name))
      )
        throw Error('Choose a named camera target or a valid script variable.');
    }
    if (Math.abs(c.targetEase ?? 0) > 100) throw Error('Invalid target easing.');
    if (
      c.fov < 1 ||
      c.fov > 175 ||
      c.near < 0.01 ||
      c.near >= c.far ||
      c.zoom < 0.1 ||
      c.zoom > 10000 ||
      c.depthScale < 0 ||
      c.depthScale > 1000 ||
      c.blur < 0 ||
      c.blur > 100 ||
      c.focusRange < 0 ||
      c.intensity < 0 ||
      c.frequency < 0 ||
      c.duration < 0 ||
      c.fogStrength < 0 ||
      c.fogStrength > 100 ||
      !/^#[a-f0-9]{6}$/i.test(c.fogColor)
    )
      throw Error('Invalid camera lens, clipping or effect settings');
  }
}

export function sampleSpatial(
  keys: Pick<Keyframe, 'frame' | 'spatial' | 'endOfLayer' | 'shapes'>[],
  frame: number,
) {
  return sampleSpatialWithEase(keys, frame, evaluatedMotionProgress, rotationDelta);
}
// Self-contained for the embedded player. The editor writes shared values to every camera key.
export function sampleSpatialWithEase(
  keys: Pick<Keyframe, 'frame' | 'spatial' | 'endOfLayer' | 'shapes'>[],
  frame: number,
  progress: typeof evaluatedMotionProgress,
  turn: typeof rotationDelta,
) {
  let lo = 0,
    hi = keys.length;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (keys[mid].frame <= frame) lo = mid;
    else hi = mid;
  }
  const key = keys[lo],
    next = keys[lo + 1],
    value = key.spatial;
  const fraction =
    next && !next.endOfLayer ? Math.max(0, (frame - key.frame) / (next.frame - key.frame)) : 0;
  const amount = value?.interpolate ? fraction : 0;
  function mixDepth(first: Depth | undefined, last: Depth | undefined, symbol: boolean) {
    if (!fraction || !first || !last) return first;
    let result = first;
    for (const axis of ['z', 'rx', 'ry'] as const) {
      // Symbol Z is supplied by the motion sampler. Keep the old linear
      // depth spans for documents authored before individual switches.
      const enabled =
        symbol && axis === 'z'
          ? value?.interpolate && first.tweens?.z !== false
          : (first.tweens?.[axis] ?? value?.interpolate);
      if (enabled && first[axis] !== last[axis]) {
        if (result === first) result = { ...first };
        result[axis] = first[axis] + (last[axis] - first[axis]) * fraction;
      }
      const a = first.tweenValues?.[axis],
        b = last.tweenValues?.[axis];
      if (a !== undefined && b !== undefined && a !== b) {
        if (result === first) result = { ...first };
        result.tweenValues = { ...result.tweenValues, [axis]: a + (b - a) * fraction };
      }
    }
    return result;
  }
  const common = amount && value?.ease ? progress(amount, value.ease) : amount;
  function mix<T extends Camera | Depth>(first: T | undefined, last: T | undefined): T | undefined {
    if (!first || !last || !amount) return first;
    const result = { ...first };
    const targetFields = ['targetOffsetX', 'targetOffsetY', 'targetOffsetZ', 'targetEase'];
    const names = Object.keys(first);
    if (first === value?.camera) {
      for (const field of targetFields)
        if (value.cameraTweens?.includes(field as keyof Camera) && !Object.hasOwn(first, field))
          names.push(field);
    }
    for (const name of names as (keyof T)[]) {
      const a = first[name] ?? 0,
        b = last[name] ?? 0;
      if (first === value?.camera) {
        if (
          value.cameraTweens
            ? !value.cameraTweens.includes(name as keyof Camera)
            : targetFields.includes(String(name))
        )
          continue;
        if (typeof a === 'boolean') {
          // Repeated splits can round the same frame fraction in opposite directions.
          if (value.cameraTweens && amount + 1e-10 >= (value.cameraSwitchAt ?? 0.5))
            result[name] = last[name];
          continue;
        }
      }
      const override =
        first === value?.camera ? value.cameraEases?.[name as CameraChannel] : undefined;
      const t = override ? progress(amount, override) : first === value?.camera ? common : amount;
      if (
        first === value?.camera &&
        value.cameraCurve &&
        (name === 'x' || name === 'y' || name === 'z') &&
        typeof a === 'number' &&
        typeof b === 'number'
      ) {
        const axis = name as keyof CameraPoint,
          u = 1 - t;
        result[name] = (u * u * u * a +
          3 * u * u * t * (a + value.cameraCurve.out[axis]) +
          3 * u * t * t * (b + value.cameraCurve.in[axis]) +
          t * t * t * b) as T[keyof T];
        continue;
      }
      if (typeof a === 'number' && typeof b === 'number')
        result[name] = (a +
          (name === 'roll' && value?.rollRotation ? turn(a, b, value.rollRotation) : b - a) *
            t) as T[keyof T];
      if (name === 'fogColor' && typeof a === 'string' && typeof b === 'string') {
        const blend = Math.max(0, Math.min(1, t));
        result[name] = ('#' +
          [1, 3, 5]
            .map((i) =>
              Math.round(
                parseInt(a.slice(i, i + 2), 16) * (1 - blend) +
                  parseInt(b.slice(i, i + 2), 16) * blend,
              )
                .toString(16)
                .padStart(2, '0'),
            )
            .join('')) as T[keyof T];
      }
    }
    return result;
  }
  // Frame-by-frame artwork holds layer depth across keys without a depth edit.
  let depth = value?.depth;
  if (!depth && lo && keys[0].spatial?.depth) depth = keys[0].spatial.depth;
  const camera = mix(value?.camera, next?.spatial?.camera);
  // Overshooting curves must never invert the lens or produce invalid colors.
  if (camera && amount && next?.spatial?.camera) {
    for (const field of Object.keys(camera) as CameraChannel[]) {
      if (field !== 'fogColor' && typeof camera[field] === 'number')
        camera[field] = Math.max(-1e8, Math.min(1e8, camera[field]));
    }
    camera.fov = Math.min(175, Math.max(1, camera.fov));
    camera.zoom = Math.min(10000, Math.max(0.1, camera.zoom));
    camera.depthScale = Math.min(1000, camera.depthScale);
    // Respect a held far plane even when the animated near plane crosses it.
    const limit = value?.cameraTweens && !value.cameraTweens.includes('far') ? camera.far : 1e8;
    if (!value?.cameraTweens || value.cameraTweens.includes('near'))
      camera.near = Math.max(0.01, Math.min(limit - 0.01, camera.near));
    if (!value?.cameraTweens || value.cameraTweens.includes('far'))
      camera.far = Math.min(1e8, Math.max(camera.near + 0.01, camera.far));
    if (camera.targetEase !== undefined)
      camera.targetEase = Math.max(-100, Math.min(100, camera.targetEase));
    camera.fogStrength = Math.min(100, Math.max(0, camera.fogStrength));
    camera.blur = Math.min(100, Math.max(0, camera.blur));
    for (const field of ['intensity', 'duration', 'frequency', 'depthScale', 'focusRange'] as const)
      camera[field] = Math.max(0, camera[field]);
  }
  return {
    key,
    index: lo,
    camera,
    targetTransition:
      camera && next?.spatial?.camera && amount
        ? {
            to: next.spatial.camera.target,
            progress: Math.max(0, Math.min(1, common)),
          }
        : undefined,
    depth: mixDepth(depth, next?.spatial?.depth, false),
    instance: (id: string, d: Depth | undefined) => {
      if (!fraction || !d || (!value?.interpolate && !d.tweens && !d.tweenValues)) return d;
      const end = next.shapes.find((shape) => shape.id === id);
      if (end?.symbolId && key.shapes.find((shape) => shape.id === id)?.symbolId !== end.symbolId)
        return d;
      return mixDepth(d, end?.depth, true);
    },
  };
}

export function sceneCamera(project: Project, frame: number) {
  for (let i = project.layers.length - 1; i >= 0; i--) {
    const layer = project.layers[i];
    if (layer.cameraLayer && layer.visible) {
      const pose = sampleSpatial(layer.keys, frame);
      if (!pose.key.endOfLayer && pose.camera)
        return { layer, camera: pose.camera, start: pose.key.frame };
    }
  }
  return { layer: undefined, camera: project.camera ?? defaultCamera, start: 0 };
}

export function splitCameraTiming(start: SpatialKey, fraction: number, end: Camera) {
  const left = { ...start },
    right = { ...start };
  const split = (ease: MotionEase) =>
    ease === 'linear'
      ? (['linear', 'linear'] as const)
      : splitMotionCurve({ kind: 'curve', points: motionEaseCurvePoints(ease) }, fraction);
  const enabled = cameraTweenFields(start);
  if (start.cameraTweens) {
    right.cameraTweens = [...start.cameraTweens];
    if (enabled.some((name) => name !== 'target' && typeof defaultCamera[name] === 'boolean')) {
      const at = start.cameraSwitchAt ?? 0.5;
      delete left.cameraSwitchAt;
      delete right.cameraSwitchAt;
      if (fraction < at) right.cameraSwitchAt = (at - fraction) / (1 - fraction);
      else left.cameraSwitchAt = at / fraction;
    }
  }
  if (start.ease) [left.ease, right.ease] = split(start.ease);
  if (start.cameraEases) {
    left.cameraEases = {};
    right.cameraEases = {};
    for (const channel of Object.keys(start.cameraEases) as CameraChannel[]) {
      const ease = start.cameraEases[channel]!;
      [left.cameraEases[channel], right.cameraEases[channel]] = enabled.includes(channel)
        ? split(ease)
        : [ease, ease];
    }
  }
  if (start.camera && start.cameraCurve) {
    const curve = start.cameraCurve;
    const l = (left.cameraCurve = { out: { ...curve.out }, in: { ...curve.in } });
    const r = (right.cameraCurve = { out: { ...curve.out }, in: { ...curve.in } });
    for (const axis of ['x', 'y', 'z'] as const) {
      if (!enabled.includes(axis)) continue;
      const t = evaluatedMotionProgress(
        fraction,
        start.cameraEases?.[axis] ?? start.ease ?? 'linear',
      );
      const mix = (a: number, b: number) => a + (b - a) * t;
      const a = start.camera[axis],
        d = end[axis],
        b = a + curve.out[axis],
        c = d + curve.in[axis];
      const ab = mix(a, b),
        bc = mix(b, c),
        cd = mix(c, d);
      const abc = mix(ab, bc),
        bcd = mix(bc, cd),
        cut = mix(abc, bcd);
      l.out[axis] = ab - a;
      l.in[axis] = abc - cut;
      r.out[axis] = bcd - cut;
      r.in[axis] = cd - d;
    }
  }
  if (start.camera && start.rollRotation && enabled.includes('roll')) {
    // The inserted key stores the actual unwrapped roll, including turns so
    // far. Only the remaining arc needs a direction and turn count.
    delete left.rollRotation;
    const delta = rotationDelta(start.camera.roll, end.roll, start.rollRotation);
    const t = evaluatedMotionProgress(fraction, start.cameraEases?.roll ?? start.ease ?? 'linear');
    const remaining = delta * (1 - t);
    right.rollRotation = {
      direction: remaining < 0 ? 'counterclockwise' : 'clockwise',
      turns: Math.floor(Math.abs(remaining) / 360),
    };
  }
  return [left, right];
}

// Clipboard sampling must not change the original outgoing curve.
export function splitSpatial(layer: Layer, destination: Keyframe, inserting = false) {
  const sampled = sampleSpatial(layer.keys, destination.frame);
  if (sampled.key.endOfLayer) return;
  if (sampled.key.spatial) destination.spatial = { ...sampled.key.spatial };
  if (sampled.camera && destination.spatial) {
    const start = sampled.key,
      next = layer.keys[sampled.index + 1];
    if (
      inserting &&
      start.spatial?.interpolate &&
      next?.spatial?.camera &&
      !next.endOfLayer &&
      (start.spatial.cameraCurve ||
        start.spatial.ease ||
        start.spatial.cameraEases ||
        start.spatial.rollRotation ||
        start.spatial.cameraTweens)
    ) {
      const fraction = (destination.frame - start.frame) / (next.frame - start.frame);
      const saved = start.spatial.cameraTweenValues;
      if (saved && start.spatial.camera) {
        // Split muted channels along their original curves too, so F6 while
        // editing a different channel doesn't change the motion when re-enabled.
        const fields = Object.keys(saved) as (keyof typeof defaultCamera)[];
        const original = {
          ...start.spatial,
          camera: { ...start.spatial.camera, ...saved },
          cameraTweens: [...cameraTweenFields(start.spatial), ...fields],
        };
        const end = { ...next.spatial.camera, ...next.spatial.cameraTweenValues };
        const middle = sampleSpatial(
          [
            { frame: 0, shapes: [], spatial: original },
            { frame: 1, shapes: [], spatial: { camera: end } },
          ],
          fraction,
        ).camera!;
        const [left, right] = splitCameraTiming(original, fraction, end);
        left.camera = start.spatial.camera;
        left.cameraTweens = right.cameraTweens = start.spatial.cameraTweens;
        right.cameraTweenValues = Object.fromEntries(fields.map((field) => [field, middle[field]]));
        start.spatial = left;
        destination.spatial = right;
      } else {
        [start.spatial, destination.spatial] = splitCameraTiming(
          start.spatial,
          fraction,
          next.spatial.camera,
        );
      }
    }
    if (!next?.spatial?.camera || next.endOfLayer) delete destination.spatial.cameraCurve;
    destination.spatial.camera = { ...sampled.camera };
  }
  if (sampled.depth) (destination.spatial ??= {}).depth = { ...sampled.depth };
  // Live motion already eased the enabled axes. Legacy tilt remains linear.
  const motion = layer.liveMotionSpans?.some(
    (span) => span.start < destination.frame && destination.frame < span.end,
  );
  for (const shape of destination.shapes) {
    if (!shape.depth) continue;
    const depth = { ...sampled.instance(shape.id, shape.depth)! };
    if (motion && shape.kind === 'symbol') {
      depth.z = shape.depth.z;
      for (const axis of ['rx', 'ry'] as const)
        if (shape.depth.tweens?.[axis]) depth[axis] = shape.depth[axis];
      if (shape.depth.tweenValues) depth.tweenValues = { ...shape.depth.tweenValues };
    }
    shape.depth = depth;
  }
}

export function hasCamera(project: Project, frame?: number) {
  return (
    !!project.camera ||
    project.layers.some((l) => {
      if (l.cameraLayer) return true;
      const usesDepth = (key: Keyframe) => !!key.spatial || key.shapes.some((s) => !!s.depth);
      return frame === undefined
        ? l.keys.some(usesDepth)
        : !!l.keys[0].spatial?.depth || usesDepth(sampleSpatial(l.keys, frame).key);
    })
  );
}
