export const blendModes = [
  ['darken', 'Darken'],
  ['multiply', 'Multiply'],
  ['color-burn', 'Color Burn'],
  ['linear-burn', 'Linear Burn'],
  ['darker-color', 'Darker Color'],
  ['lighten', 'Lighten'],
  ['screen', 'Screen'],
  ['color-dodge', 'Color Dodge'],
  ['linear-dodge', 'Linear Dodge (Add)'],
  ['lighter-color', 'Lighter Color'],
  ['overlay', 'Overlay'],
  ['soft-light', 'Soft Light'],
  ['hard-light', 'Hard Light'],
  ['vivid-light', 'Vivid Light'],
  ['linear-light', 'Linear Light'],
  ['pin-light', 'Pin Light'],
  ['hard-mix', 'Hard Mix'],
  ['difference', 'Difference'],
  ['exclusion', 'Exclusion'],
  ['subtract', 'Subtract'],
  ['divide', 'Divide'],
  ['hue', 'Hue'],
  ['saturation', 'Saturation'],
  ['color', 'Color'],
  ['luminosity', 'Luminosity'],
  // Modes that work on a flattened picture. Layer draws the object as one flattened picture, so its opacity
  // applies to the whole and Alpha and Erase inside it have a surface to cut into.
  ['invert', 'Invert'],
  ['layer', 'Layer'],
  ['alpha', 'Alpha'],
  ['erase', 'Erase'],
] as const;

export type BlendMode = (typeof blendModes)[number][0];
const values = new Set<unknown>(blendModes.map(([value]) => value));

export function isBlendMode(value: unknown): value is BlendMode {
  return values.has(value);
}
