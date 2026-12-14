/** Artwork paint colors are `#RRGGBB` (opaque) or `#RRGGBBAA`. Full alpha is
 * always stored in the six-digit form, so opaque documents are unchanged. */
const PAINT = /^#[\da-f]{6}(?:[\da-f]{2})?$/i;
const RGB = /^#[\da-f]{6}$/i;

export const isRgbColor = (value: unknown): value is string => typeof value === 'string' && RGB.test(value);
export const isPaintColor = (value: unknown): value is string => typeof value === 'string' && PAINT.test(value);

/** `[r, g, b, a]` with 0–255 channels and alpha from 0 to 1. */
export function paintChannels(color: string): [number, number, number, number] {
  if (!isPaintColor(color)) throw new Error('Paint colors use #RRGGBB or #RRGGBBAA.');
  const at = (offset: number) => parseInt(color.slice(offset, offset + 2), 16);
  return [at(1), at(3), at(5), color.length === 9 ? at(7) / 255 : 1];
}
/** The opaque `#RRGGBB` part of a paint color. */
export const paintRgb = (color: string) => color.slice(0, 7);
/** Alpha from 0 to 1; six-digit colors are opaque. */
export const paintAlpha = (color: string) => paintChannels(color)[3];

/** Combine an RGB color with an alpha from 0 to 1, rounded to the stored 8-bit step. */
export function withPaintAlpha(rgb: string, alpha: number): string {
  if (!isPaintColor(rgb)) throw new Error('Paint colors use #RRGGBB or #RRGGBBAA.');
  if (!Number.isFinite(alpha)) throw new Error('Alpha must be a number from 0 to 1.');
  const byte = Math.round(Math.max(0, Math.min(1, alpha)) * 255);
  const base = paintRgb(rgb).toLowerCase();
  return byte === 255 ? base : base + byte.toString(16).padStart(2, '0');
}

/** Store a paint color in canonical form: lowercase, opaque colors without an alpha byte. */
export function canonicalPaint(color: string): string {
  if (!isPaintColor(color)) throw new Error('Paint colors use #RRGGBB or #RRGGBBAA.');
  const lower = color.toLowerCase();
  return lower.length === 9 && lower.endsWith('ff') ? lower.slice(0, 7) : lower;
}

/** Build a paint color from 0–255 channels and a 0–1 alpha. */
export function paintFromChannels(r: number, g: number, b: number, alpha = 1): string {
  const hex = (v: number) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0');
  return withPaintAlpha(`#${hex(r)}${hex(g)}${hex(b)}`, alpha);
}

/** Interpolate two paint colors, including alpha. */
export function mixPaint(from: string, to: string, t: number): string {
  const a = paintChannels(from), b = paintChannels(to);
  return paintFromChannels(
    a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, a[3] + (b[3] - a[3]) * t,
  );
}

/** Blend a paint color's RGB toward white (positive) or black (negative) by `amount` from -1 to 1.
 * Alpha is unchanged. */
export function shadePaint(color: string, amount: number): string {
  const [r, g, b, alpha] = paintChannels(color);
  if (!Number.isFinite(amount)) throw new Error('Shade must be a number from -1 to 1.');
  const weight = Math.min(1, Math.abs(amount)), toward = amount > 0 ? 255 : 0;
  const shade = (v: number) => v + (toward - v) * weight;
  return paintFromChannels(shade(r), shade(g), shade(b), alpha);
}

/** How far apart two paint colors are, from 0 (the same) to 100: the largest difference of any
 * one channel, alpha included. */
export function paintDifference(a: string, b: string): number {
  const p = paintChannels(a), q = paintChannels(b);
  return Math.max(Math.abs(p[0] - q[0]), Math.abs(p[1] - q[1]), Math.abs(p[2] - q[2]),
    Math.abs(p[3] - q[3]) * 255) / 2.55;
}
