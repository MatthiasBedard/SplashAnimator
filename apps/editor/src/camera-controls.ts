import type { Camera } from '../../../packages/document/src/camera';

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
