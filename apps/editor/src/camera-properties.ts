import { insertKey, keyAt, type Layer } from '../../../packages/document/src';
import {
  cameraTweenFields,
  defaultCamera,
  sampleSpatial,
  type Camera,
  type SpatialKey,
} from '../../../packages/document/src/camera';

type Field = keyof typeof defaultCamera;
const properties = Object.keys(defaultCamera) as Field[];

export function cameraSettingsKey(layer: Layer, current?: SpatialKey) {
  return current?.camera
    ? current
    : layer.keys.find((key) => !key.endOfLayer && key.spatial?.camera)?.spatial;
}

function forgetSavedValue(key: SpatialKey, field: Field) {
  if (!key.cameraTweenValues || !Object.hasOwn(key.cameraTweenValues, field)) return;
  const saved = { ...key.cameraTweenValues };
  delete saved[field];
  if (Object.keys(saved).length) key.cameraTweenValues = saved;
  else delete key.cameraTweenValues;
}

// Keep the effective values in the keys themselves. Paths, previews and exported
// players can still sample just the current pair of keys, including across cuts.
export function setCameraFieldMode(layer: Layer, field: Field, enabled: boolean, pose: Camera) {
  for (const { spatial, endOfLayer } of layer.keys) {
    if (!spatial?.camera || endOfLayer) continue;
    const fields = cameraTweenFields(spatial);
    const previous = spatial.camera[field] ?? defaultCamera[field];
    const shared = pose[field] ?? defaultCamera[field];
    if (enabled) {
      if (!fields.includes(field)) spatial.cameraTweens = [...fields, field];
      const saved = spatial.cameraTweenValues?.[field];
      if (saved !== undefined) Object.assign(spatial.camera, { [field]: saved });
      forgetSavedValue(spatial, field);
    } else {
      spatial.cameraTweens = fields.filter((name) => name !== field);
      if (fields.includes(field) || previous !== shared)
        spatial.cameraTweenValues = { [field]: previous, ...spatial.cameraTweenValues };
      Object.assign(spatial.camera, { [field]: shared });
    }
  }
}

export function editCameraValues(
  layer: Layer,
  frame: number,
  value: Camera,
  fallback: Camera,
  defaults: readonly (keyof Camera)[],
) {
  const sample = sampleSpatial(layer.keys, frame);
  const reference = cameraSettingsKey(layer, sample.key.spatial);
  const current = sample.camera ?? reference?.camera ?? fallback;
  const fields = reference ? cameraTweenFields(reference) : defaults;
  const changed = properties.filter(
    (field) => (current[field] ?? defaultCamera[field]) !== (value[field] ?? defaultCamera[field]),
  );
  const shared = changed.filter((field) => !fields.includes(field));
  const retarget =
    current.target?.name !== value.target?.name || current.target?.kind !== value.target?.kind;

  // A shared-only edit must not split a motion curve or create a key at the playhead.
  if (!reference || retarget || shared.length !== changed.length) {
    insertKey(layer, frame);
    const key = keyAt(layer, frame);
    key.spatial = {
      interpolate: true,
      ...key.spatial,
      camera: { ...value },
      cameraTweens: [...fields],
    };
  }
  if (!shared.length) return;
  for (const { spatial, endOfLayer } of layer.keys) {
    if (!spatial?.camera || endOfLayer) continue;
    const enabled = cameraTweenFields(spatial);
    if (shared.some((field) => enabled.includes(field)))
      spatial.cameraTweens = enabled.filter(
        (field) => field === 'target' || !shared.includes(field),
      );
    for (const field of shared) {
      Object.assign(spatial.camera, { [field]: value[field] ?? defaultCamera[field] });
      forgetSavedValue(spatial, field);
    }
  }
}
