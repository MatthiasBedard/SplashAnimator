import type { Layer } from './index';

export function hasAnnotationKey(layer: Layer, frame: number) {
  let left = 0, right = layer.keys.length;
  while (left < right) {
    const middle = Math.floor((left + right) / 2);
    if (layer.keys[middle].frame < frame) left = middle + 1;
    else right = middle;
  }
  const key = layer.keys[left];
  return key?.frame === frame && !key.endOfLayer;
}

/** Older projects stored annotations by time. Use the frontmost authored key
 * at that time when the original layer was never recorded. */
export function frameAnnotationKeyLayer(
  layers: readonly Layer[], entry: { frame: number; layerId?: string },
) {
  if (entry.layerId !== undefined)
    return layers.find(layer => layer.id === entry.layerId && hasAnnotationKey(layer, entry.frame));
  for (let index = layers.length - 1; index >= 0; index--)
    if (hasAnnotationKey(layers[index], entry.frame)) return layers[index];
}

export function frameAnnotationEditLayer(
  layers: readonly Layer[], frame: number, preferred: string, previous?: { frame: number; layerId?: string },
) {
  if (previous) {
    const original = previous.layerId === undefined ? frameAnnotationKeyLayer(layers, previous)
      : layers.find(layer => layer.id === previous.layerId);
    if (original) return original;
  }
  return layers.find(layer => layer.id === preferred);
}
