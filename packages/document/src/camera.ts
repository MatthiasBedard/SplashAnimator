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
};
export type Camera = typeof defaultCamera;
export const defaultDepth = {
  z: 0,
  resize: false,
  sort: false,
  face: false,
  tilt: false,
  rx: 0,
  ry: 0,
};
export type Depth = typeof defaultDepth;
export type SpatialKey = { camera?: Camera; depth?: Depth; interpolate?: boolean };

export function validateSpatial(value: Camera | Depth, camera: boolean) {
  const defaults = camera ? defaultCamera : defaultDepth;
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw Error('Invalid spatial properties');
  for (const [name, initial] of Object.entries(defaults)) {
    const field = value[name as keyof typeof value];
    if (
      typeof field !== typeof initial ||
      (typeof field === 'number' && (!Number.isFinite(field) || Math.abs(field) > 1e8))
    )
      throw Error('Invalid camera or depth field ' + name);
  }
  if ('fov' in value) {
    const c = value;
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

// Self-contained for the embedded player. Discrete choices switch at the destination key.
export function sampleSpatial(
  keys: Pick<Keyframe, 'frame' | 'spatial' | 'endOfLayer' | 'shapes'>[],
  frame: number,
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
  const amount =
    next && !next.endOfLayer && value?.interpolate
      ? Math.max(0, (frame - key.frame) / (next.frame - key.frame))
      : 0;
  function mix<T extends Camera | Depth>(first: T | undefined, last: T | undefined): T | undefined {
    if (!first || !last || !amount) return first;
    const result = { ...first };
    for (const name of Object.keys(first) as (keyof T)[]) {
      const a = first[name],
        b = last[name];
      if (typeof a === 'number' && typeof b === 'number')
        result[name] = (a + (b - a) * amount) as T[keyof T];
      if (name === 'fogColor' && typeof a === 'string' && typeof b === 'string') {
        result[name] = ('#' +
          [1, 3, 5]
            .map((i) =>
              Math.round(
                parseInt(a.slice(i, i + 2), 16) * (1 - amount) +
                  parseInt(b.slice(i, i + 2), 16) * amount,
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
  return {
    key,
    index: lo,
    camera: mix(value?.camera, next?.spatial?.camera),
    depth: mix(depth, next?.spatial?.depth),
    instance: (id: string, d: Depth | undefined) =>
      mix(d, next?.shapes.find((shape) => shape.id === id)?.depth),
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

export function splitSpatial(layer: Layer, destination: Keyframe) {
  const sampled = sampleSpatial(layer.keys, destination.frame);
  if (!sampled.key.spatial || sampled.key.endOfLayer) return;
  destination.spatial = { ...sampled.key.spatial };
  if (sampled.camera) destination.spatial.camera = { ...sampled.camera };
  if (sampled.depth) destination.spatial.depth = { ...sampled.depth };
  for (const shape of destination.shapes)
    if (shape.depth) shape.depth = { ...sampled.instance(shape.id, shape.depth)! };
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
