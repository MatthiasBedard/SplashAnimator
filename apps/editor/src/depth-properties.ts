import { insertKey, keyAt, type Layer } from '../../../packages/document/src';
import {
  defaultDepth,
  depthTweenEnabled,
  type Depth,
  type DepthAxis,
  type DepthField,
} from '../../../packages/document/src/camera';

// An old span stores its switch only on the starting key. Editing its
// endpoint must not overwrite the animated values on the earlier keys.
export function legacyDepthTiming(layer: Layer, index: number) {
  return !!(layer.keys[index].spatial?.interpolate || layer.keys[index - 1]?.spatial?.interpolate);
}

function clearSaved(depth: Depth, axis: DepthAxis) {
  if (depth.tweenValues?.[axis] === undefined) return;
  const saved = { ...depth.tweenValues };
  delete saved[axis];
  if (Object.keys(saved).length) depth.tweenValues = saved;
  else delete depth.tweenValues;
}

// Return a new value so held frames and sampled selections never share mutable settings.
export function toggleDepthAxis(
  source: Depth | undefined,
  axis: DepthAxis,
  enabled: boolean,
  pose: Depth,
) {
  const depth: Depth = {
    ...(source ?? defaultDepth),
    tweens: { ...source?.tweens, [axis]: enabled },
  };
  if (enabled) {
    depth[axis] = depth.tweenValues?.[axis] ?? depth[axis];
    clearSaved(depth, axis);
  } else {
    depth.tweenValues = { [axis]: depth[axis], ...depth.tweenValues };
    depth[axis] = pose[axis];
  }
  return depth;
}

export function updateDepth(source: Depth | undefined, field: DepthField, pose: Depth) {
  const depth: Depth = { ...(source ?? defaultDepth), [field]: pose[field] };
  if (field === 'z' || field === 'rx' || field === 'ry') clearSaved(depth, field);
  return depth;
}

export function editLayerDepth(
  layer: Layer,
  frame: number,
  pose: Depth,
  field: DepthField,
  enabled?: boolean,
) {
  const held = keyAt(layer, frame);
  const numeric = field === 'z' || field === 'rx' || field === 'ry';
  if (
    numeric &&
    enabled === undefined &&
    depthTweenEnabled(pose, field, false, legacyDepthTiming(layer, layer.keys.indexOf(held)))
  ) {
    insertKey(layer, frame);
    const key = keyAt(layer, frame);
    key.spatial = { ...key.spatial, depth: updateDepth(key.spatial?.depth ?? pose, field, pose) };
    return;
  }

  // A plain artwork key inherits the first key's layer settings. Capture that
  // fallback before a toggle replaces the displayed value on the first key.
  const fallback = layer.keys[0].spatial?.depth;
  for (const key of layer.keys) {
    if (key.endOfLayer) continue;
    const source = key.spatial?.depth ?? fallback;
    const depth =
      numeric && enabled !== undefined
        ? toggleDepthAxis(source, field, enabled, pose)
        : updateDepth(source, field, pose);
    key.spatial = { ...key.spatial, depth };
  }
}
