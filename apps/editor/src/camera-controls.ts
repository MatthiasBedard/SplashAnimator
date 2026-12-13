import type { Camera, CameraPoint } from '../../../packages/document/src/camera';

export const keyDefaults = {
  Forward: 'KeyW',
  Back: 'KeyS',
  Left: 'KeyA',
  Right: 'KeyD',
  Down: 'KeyQ',
  Up: 'KeyE',
  Faster: 'ShiftLeft',
  Reset: 'Home',
  Release: 'Escape',
};
export type Controls = typeof keyDefaults;
export type CameraPrefs = {
  multiple: boolean;
  keys: Controls;
  speed: number;
  sensitivity: number;
  invert: boolean;
};
export const defaults: CameraPrefs = {
  multiple: false,
  keys: keyDefaults,
  speed: 350,
  sensitivity: 0.15,
  invert: false,
};
const storageKey = 'splash.camera.preferences';
export function readCameraPrefs(): CameraPrefs {
  try {
    const data = JSON.parse(localStorage.getItem(storageKey) ?? '{}');
    return { ...defaults, ...data, keys: { ...keyDefaults, ...data.keys } };
  } catch {
    return defaults;
  }
}
export function saveCameraPrefs(prefs: CameraPrefs) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(prefs));
  } catch {
    /* Session settings still apply. */
  }
}
function distanceTo(pose: Camera, point: CameraPoint) {
  return Math.hypot(pose.x - point.x, pose.y - point.y, pose.z - point.z);
}

// Move the observer parallel to its previous framing when changing segments.
export function centerView(pose: Camera, pivot: CameraPoint, previous = pivot): Camera {
  const distance = Math.max(2 * pose.near, distanceTo(pose, previous));
  const yaw = (pose.yaw * Math.PI) / 180;
  const pitch = (pose.pitch * Math.PI) / 180;
  const horizontal = distance * Math.cos(pitch);
  return {
    ...pose,
    x: pivot.x - horizontal * Math.sin(yaw),
    y: pivot.y - distance * Math.sin(pitch),
    z: pivot.z - horizontal * Math.cos(yaw),
  };
}

// Scale the observer-to-pivot vector, keeping even an off-center pivot fixed on screen.
export function dollyView(pose: Camera, pivot: CameraPoint, pixels: number): Camera {
  const distance = distanceTo(pose, pivot);
  if (!distance || !pixels || !Number.isFinite(pixels)) return pose;
  const factor = Math.exp(Math.max(-1, Math.min(1, pixels / 600)));
  const scale =
    pixels < 0
      ? Math.min(1, Math.max((2 * pose.near) / distance, factor))
      : Math.max(1, Math.min(pose.far / distance, factor));
  return {
    ...pose,
    x: pivot.x + (pose.x - pivot.x) * scale,
    y: pivot.y + (pose.y - pivot.y) * scale,
    z: pivot.z + (pose.z - pivot.z) * scale,
  };
}

// Rotate the observer's offset with its viewing axes so the pivot keeps
// exactly the same screen position and depth, including off-center picks.
export function orbitView(
  pose: Camera,
  pivot: CameraPoint,
  dx: number,
  dy: number,
  prefs: Pick<CameraPrefs, 'sensitivity' | 'invert'>,
): Camera {
  const yaw = pose.yaw - dx * prefs.sensitivity;
  const pitch = Math.max(
    -89.9,
    Math.min(89.9, pose.pitch - dy * prefs.sensitivity * (prefs.invert ? -1 : 1)),
  );
  if (yaw === pose.yaw && pitch === pose.pitch) return pose;
  function rotate(a: number, b: number, angle: number) {
    const radians = (angle * Math.PI) / 180;
    const c = Math.cos(radians),
      s = Math.sin(radians);
    return [a * c - b * s, a * s + b * c];
  }
  const [right, forward] = rotate(pose.x - pivot.x, pose.z - pivot.z, pose.yaw);
  const [y, horizontal] = rotate(pose.y - pivot.y, forward, pose.pitch - pitch);
  const [x, z] = rotate(right, horizontal, -yaw);
  return { ...pose, x: pivot.x + x, y: pivot.y + y, z: pivot.z + z, yaw, pitch };
}

export function fly(pose: Camera, pressed: Set<string>, keys: Controls, step: number) {
  const held = (name: keyof Controls) => Number(pressed.has(keys[name]));
  const speed = step * (held('Faster') ? 4 : 1);
  const right = (held('Right') - held('Left')) * speed,
    down = (held('Down') - held('Up')) * speed;
  const forward = (held('Forward') - held('Back')) * speed;
  const yaw = (pose.yaw * Math.PI) / 180,
    pitch = (pose.pitch * Math.PI) / 180;
  const horizontal = forward * Math.cos(pitch) - down * Math.sin(pitch);
  return {
    ...pose,
    x: pose.x + horizontal * Math.sin(yaw) + right * Math.cos(yaw),
    y: pose.y + forward * Math.sin(pitch) + down * Math.cos(pitch),
    z: pose.z + horizontal * Math.cos(yaw) - right * Math.sin(yaw),
  };
}
