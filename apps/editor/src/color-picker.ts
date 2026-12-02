import { isPaintColor, paintAlpha, paintRgb, withPaintAlpha } from '../../../packages/document/src/paint-color';

export type Hsv = { h: number; s: number; v: number };

export function rgbToHsv(hex: string): Hsv {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let h = 0;
  if (d) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s: max ? d / max : 0, v: max };
}

export function hsvToRgb({ h, s, v }: Hsv): string {
  const c = v * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = v - c;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x]
    : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return '#' + [r, g, b].map(n => Math.round((n + m) * 255).toString(16).padStart(2, '0')).join('');
}

/**
 * Color wells are native color inputs; the shared picker replaces their popup.
 * A well that takes alpha carries its full paint in `data-paint`. When the
 * picker commits, it records the chosen paint here before dispatching the
 * input's ordinary input/change events.
 */
const picked = new WeakMap<HTMLInputElement, string>();
export function setPickedPaint(input: HTMLInputElement, paint: string) {
  picked.set(input, paint);
}
/** The paint a well's change event carries: the picker's choice, or the input's RGB with `alpha`. */
export function pickedPaint(input: HTMLInputElement, alpha: number) {
  const paint = picked.get(input);
  picked.delete(input);
  return paint && isPaintColor(paint) && paintRgb(paint).toLowerCase() === input.value.toLowerCase()
    ? withPaintAlpha(paintRgb(paint), paintAlpha(paint)) : withPaintAlpha(input.value, alpha);
}
export { paintAlpha, paintRgb, withPaintAlpha };
