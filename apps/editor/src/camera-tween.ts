import { insertKey, keyAt, type Layer, type Keyframe } from '../../../packages/document/src';
import { cameraTweenFields, type CameraChannel, type SpatialKey } from '../../../packages/document/src/camera';
import { cloneMotionEase, type MotionEase } from '../../../packages/document/src/motion-ease';
import type { TimelineTweenInput } from './timeline-tween';

export const cameraChannels: Record<CameraChannel, string> = {
  x: 'X',
  y: 'Y',
  z: 'Z',
  pitch: 'Pitch',
  yaw: 'Yaw',
  roll: 'Roll',
  zoom: 'Zoom',
  fov: 'Field of view',
  depthScale: 'Z distance multiplier',
  near: 'Near',
  far: 'Far',
  fogColor: 'Fog color',
  fogStrength: 'Fog strength',
  focus: 'Focal Z',
  focusRange: 'Focus depth',
  blur: 'Blur',
  intensity: 'Shake intensity',
  frequency: 'Shake frequency',
  duration: 'Shake duration',
  targetOffsetX: 'Target offset X',
  targetOffsetY: 'Target offset Y',
  targetOffsetZ: 'Target offset Z',
  targetEase: 'Target easing',
};

export function cameraTweenAt(layer: Layer, frame: number) {
  if (!layer.cameraLayer) return;
  const key = keyAt(layer, frame);
  if (!key.spatial?.camera || key.endOfLayer || !key.spatial.interpolate) return;
  const next = layer.keys[layer.keys.indexOf(key) + 1];
  return {
    key,
    start: key.frame,
    end: next?.spatial?.camera && !next.endOfLayer ? next.frame : key.frame,
  };
}

export function cameraSegments(keys: Keyframe[], channel?: CameraChannel) {
  return keys.flatMap((key, index) => {
    const next = keys[index + 1],
      timing = key.spatial;
    if (
      !timing?.camera ||
      !timing.interpolate ||
      (channel && !cameraTweenFields(timing).includes(channel)) ||
      key.endOfLayer ||
      !next?.spatial?.camera ||
      next.endOfLayer
    )
      return [];
    const own = channel ? timing.cameraEases?.[channel] : undefined;
    return [
      {
        id: 'camera-' + key.frame,
        start: key.frame,
        end: next.frame,
        ease: own ?? timing.ease ?? 'linear',
        inherited: !!channel && !own,
      },
    ];
  });
}

export function changeCameraEase(
  timing: SpatialKey,
  ease: MotionEase | undefined,
  channel?: CameraChannel,
) {
  if (!channel) {
    if (!timing.ease && (!ease || ease === 'linear')) return;
    timing.ease = cloneMotionEase(ease ?? 'linear');
    return;
  }
  const overrides = { ...timing.cameraEases };
  if (ease) overrides[channel] = cloneMotionEase(ease);
  else delete overrides[channel];
  if (Object.keys(overrides).length) timing.cameraEases = overrides;
  else delete timing.cameraEases;
}

// Operate on the command's detached candidate. A cut or a blank must never
// be filled implicitly when editing an adjacent camera segment.
export function applyCameraTween(layer: Layer, input: TimelineTweenInput) {
  const { start, end, ease, createEndpoints } = input;
  if (input.kind !== 'motion' || input.affine || input.symbolize || input.shapeHints)
    throw Error('Camera layers support motion timing only.');
  const held = keyAt(layer, start);
  if (!held.spatial?.camera || held.endOfLayer) throw Error('Start the tween on a camera key.');
  if (layer.keys.some((key) => key.frame > start && key.frame < end))
    throw Error('Choose adjacent camera keys. Existing keys and cuts are protected.');
  const target = layer.keys.find((key) => key.frame === end);
  if (!target && !createEndpoints && layer.keys.find((key) => key.frame > end)?.spatial?.camera)
    throw Error('Choose the next camera key or enable matching endpoint keys.');
  if (target && (!target.spatial?.camera || target.endOfLayer))
    throw Error('A blank camera key ends the shot.');
  if (held.frame !== start) {
    if (!createEndpoints) throw Error('Choose a camera key or enable matching endpoint keys.');
    insertKey(layer, start);
  }
  if (!target && createEndpoints && end > start) insertKey(layer, end);
  const timing = keyAt(layer, start).spatial!;
  timing.interpolate = true;
  changeCameraEase(timing, ease);
}
