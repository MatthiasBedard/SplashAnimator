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

export type ColorMode = 'hsb' | 'rgb' | 'hsl' | 'cmyk';
export const COLOR_MODES: readonly { id: ColorMode; name: string }[] = [
  { id: 'hsb', name: 'HSB' }, { id: 'rgb', name: 'RGB' }, { id: 'hsl', name: 'HSL' }, { id: 'cmyk', name: 'CMYK' },
];

const clamp01 = (n: number) => Math.max(0, Math.min(1, n));
export const rgbChannels = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
export const channelsToRgb = (values: readonly number[]) =>
  '#' + values.map(v => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');

/** Hex to HSV that keeps the previous hue (and saturation) where the color has none, so grays don't reset the hue. */
export function hsvFrom(hex: string, previous?: Hsv): Hsv {
  const next = rgbToHsv(hex);
  if (!previous) return next;
  if (next.v === 0) return { h: previous.h, s: previous.s, v: 0 };
  if (next.s === 0) return { h: previous.h, s: 0, v: next.v };
  return next;
}

/** HSL with s and l in 0–1. */
export function hsvToHsl({ h, s, v }: Hsv) {
  const l = v * (1 - s / 2);
  return { h, s: l === 0 || l === 1 ? 0 : (v - l) / Math.min(l, 1 - l), l };
}
export function hslToHsv({ h, s, l }: { h: number; s: number; l: number }): Hsv {
  const v = l + s * Math.min(l, 1 - l);
  return { h, s: v === 0 ? 0 : 2 * (1 - l / v), v };
}

/** CMYK in 0–1, the naive device-independent conversion used by color pickers. */
export function rgbToCmyk(hex: string) {
  const [r, g, b] = rgbChannels(hex).map(v => v / 255);
  const k = 1 - Math.max(r, g, b);
  if (k >= 1) return { c: 0, m: 0, y: 0, k: 1 };
  return { c: (1 - r - k) / (1 - k), m: (1 - g - k) / (1 - k), y: (1 - b - k) / (1 - k), k };
}
export function cmykToRgb({ c, m, y, k }: { c: number; m: number; y: number; k: number }) {
  return channelsToRgb([c, m, y].map(v => 255 * (1 - clamp01(v)) * (1 - clamp01(k))));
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
