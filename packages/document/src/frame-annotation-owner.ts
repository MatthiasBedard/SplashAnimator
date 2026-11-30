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
