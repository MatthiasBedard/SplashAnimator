export const MAX_BLUR_RADIUS = 256;
export type Blur = number | { x: number; y: number };

export function blurAxes(blur: Blur = 0) {
  return typeof blur === 'number' ? { x: blur, y: blur } : blur;
}

export function hasBlur(blur: Blur = 0) {
  return typeof blur === 'number' ? blur > 0 : blur.x > 0 || blur.y > 0;
}

export function sameBlur(a: Blur, b: Blur) {
  return a === b || (typeof a === 'object' && typeof b === 'object' && a.x === b.x && a.y === b.y);
}

export function validBlur(value: unknown, allowZeroRadius = false): value is Blur {
  const validAxis = (axis: unknown, min: number) =>
    typeof axis === 'number' && Number.isInteger(axis) && axis >= min && axis <= MAX_BLUR_RADIUS;
  if (typeof value === 'number') return validAxis(value, allowZeroRadius ? 0 : 1);
  if (!value || typeof value !== 'object' || Array.isArray(value) || Reflect.ownKeys(value).length !== 2)
    return false;
  return ['x', 'y'].every(key => {
    const axis = Object.getOwnPropertyDescriptor(value, key);
    return !!axis?.enumerable && 'value' in axis && validAxis(axis.value, 0);
  });
}
