/**
 * Filters for symbol instances: Drop Shadow, Glow, Bevel, Gradient Glow, Gradient Bevel
 * and Adjust Color. Each is an optional field
 * of the instance and takes part in the instance's effect list like Blur and Tint.
 */
export const MAX_FILTER_BLUR = 255;
export const MAX_FILTER_STRENGTH = 255;
export const MAX_FILTER_DISTANCE = 255;
export const MAX_FILTER_STOPS = 15;

/** Blur passes: 1 is Low quality, 2 Medium, 3 High. */
export type FilterQuality = 1 | 2 | 3;
export type FilterPlacement = 'inner' | 'outer' | 'full';
type Soft = { blurX: number; blurY: number; /** 1 is 100%. */ strength: number; quality: FilterQuality };
type Cast = { /** Degrees, clockwise from the right. */ angle: number; distance: number };
export type FilterStop = { offset: number; color: string; opacity?: number };

export type DropShadowFilter = Soft & Cast & { color: string; opacity?: number; inner?: true; knockout?: true; hideObject?: true };
export type GlowFilter = Soft & { color: string; opacity?: number; inner?: true; knockout?: true };
export type BevelFilter = Soft & Cast & {
  highlight: string; highlightOpacity?: number; shadow: string; shadowOpacity?: number; type: FilterPlacement; knockout?: true;
};
export type GradientFilter = Soft & Cast & { stops: FilterStop[]; type: FilterPlacement; knockout?: true };
/** Brightness, contrast and saturation from -100 to 100; hue from -180 to 180 degrees. */
export type AdjustColorFilter = { brightness: number; contrast: number; saturation: number; hue: number };

export type InstanceFilters = {
  instanceShadow?: DropShadowFilter;
  instanceGlow?: GlowFilter;
  instanceBevel?: BevelFilter;
  instanceGradientGlow?: GradientFilter;
  instanceGradientBevel?: GradientFilter;
  instanceAdjustColor?: AdjustColorFilter;
};
export const FILTER_FIELDS = ['instanceShadow', 'instanceGlow', 'instanceBevel', 'instanceGradientGlow', 'instanceGradientBevel', 'instanceAdjustColor'] as const;
export type FilterField = (typeof FILTER_FIELDS)[number];

const soft: Soft = { blurX: 5, blurY: 5, strength: 1, quality: 1 };
/** What each filter starts with when added. */
export const FILTER_DEFAULTS = {
  instanceShadow: { ...soft, angle: 45, distance: 5, color: '#000000' },
  instanceGlow: { ...soft, color: '#ff0000' },
  instanceBevel: { ...soft, angle: 45, distance: 5, highlight: '#ffffff', shadow: '#000000', type: 'inner' },
  instanceGradientGlow: { ...soft, angle: 45, distance: 5, type: 'outer',
    stops: [{ offset: 0, color: '#ffffff', opacity: 0 }, { offset: 1, color: '#000000' }] },
  instanceGradientBevel: { ...soft, angle: 45, distance: 5, type: 'inner',
    stops: [{ offset: 0, color: '#ffffff' }, { offset: 0.5, color: '#ff0000', opacity: 0 }, { offset: 1, color: '#000000' }] },
  instanceAdjustColor: { brightness: 0, contrast: 0, saturation: 0, hue: 0 },
} as const satisfies Required<InstanceFilters>;

const RGB = /^#[\da-f]{6}$/i;
/** Read the own data fields of a plain record, or nothing when it has accessors or extra shapes. */
function record(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const out: Record<string, unknown> = {};
  for (const key of Reflect.ownKeys(value)) {
    const entry = Object.getOwnPropertyDescriptor(value, key);
    if (typeof key !== 'string' || !entry?.enumerable || !('value' in entry)) return;
    out[key] = entry.value;
  }
  return out;
}
const within = (value: unknown, min: number, max: number) => typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
const optional = (value: unknown, test: (value: unknown) => boolean) => value === undefined || test(value);
const flag = (value: unknown) => value === true;
const unit = (value: unknown) => within(value, 0, 1);
const color = (value: unknown) => typeof value === 'string' && RGB.test(value);
const only = (fields: Record<string, unknown>, names: string) => Object.keys(fields).every((key) => names.split(' ').includes(key));
const softFields = (f: Record<string, unknown>) =>
  within(f.blurX, 0, MAX_FILTER_BLUR) && within(f.blurY, 0, MAX_FILTER_BLUR) && within(f.strength, 0, MAX_FILTER_STRENGTH) &&
  (f.quality === 1 || f.quality === 2 || f.quality === 3);
const castFields = (f: Record<string, unknown>) => within(f.angle, -360, 360) && within(f.distance, -MAX_FILTER_DISTANCE, MAX_FILTER_DISTANCE);
const placement = (value: unknown) => value === 'inner' || value === 'outer' || value === 'full';

function validStops(value: unknown) {
  if (!Array.isArray(value) || value.length < 2 || value.length > MAX_FILTER_STOPS) return false;
  let last = 0;
  for (let i = 0; i < value.length; i++) {
    const stop = record(Object.getOwnPropertyDescriptor(value, String(i))?.value);
    if (!stop || !only(stop, 'offset color opacity') || !unit(stop.offset) || (stop.offset as number) < last || !color(stop.color) || !optional(stop.opacity, unit))
      return false;
    last = stop.offset as number;
  }
  return true;
}

const validators: Record<FilterField, (value: unknown) => boolean> = {
  instanceShadow(value) {
    const f = record(value);
    return !!f && only(f, 'blurX blurY strength quality angle distance color opacity inner knockout hideObject') && softFields(f) && castFields(f) &&
      color(f.color) && optional(f.opacity, unit) && optional(f.inner, flag) && optional(f.knockout, flag) && optional(f.hideObject, flag);
  },
  instanceGlow(value) {
    const f = record(value);
    return !!f && only(f, 'blurX blurY strength quality color opacity inner knockout') && softFields(f) && color(f.color) &&
      optional(f.opacity, unit) && optional(f.inner, flag) && optional(f.knockout, flag);
  },
  instanceBevel(value) {
    const f = record(value);
    return !!f && only(f, 'blurX blurY strength quality angle distance highlight highlightOpacity shadow shadowOpacity type knockout') &&
      softFields(f) && castFields(f) && color(f.highlight) && color(f.shadow) && optional(f.highlightOpacity, unit) &&
      optional(f.shadowOpacity, unit) && placement(f.type) && optional(f.knockout, flag);
  },
  instanceGradientGlow: gradient,
  instanceGradientBevel: gradient,
  instanceAdjustColor(value) {
    const f = record(value);
    return !!f && only(f, 'brightness contrast saturation hue') && within(f.brightness, -100, 100) && within(f.contrast, -100, 100) &&
      within(f.saturation, -100, 100) && within(f.hue, -180, 180);
  },
};
function gradient(value: unknown) {
  const f = record(value);
  return !!f && only(f, 'blurX blurY strength quality angle distance stops type knockout') && softFields(f) && castFields(f) &&
    validStops(f.stops) && placement(f.type) && optional(f.knockout, flag);
}

export function validInstanceFilter(field: FilterField, value: unknown) {
  return validators[field](value);
}

/**
 * A filter as the painter runs it: plain numbers, colors as channels, Adjust Color as a 4x5
 * color matrix. Lengths are still in the instance's own pixels; the painter scales them.
 */
export type PixelFilter =
  | { kind: 'blur'; blurX: number; blurY: number; passes: number }
  | { kind: 'shadow'; blurX: number; blurY: number; passes: number; strength: number; angle: number; distance: number;
      color: [number, number, number, number]; inner: boolean; knockout: boolean; hide: boolean }
  | { kind: 'bevel'; blurX: number; blurY: number; passes: number; strength: number; angle: number; distance: number;
      highlight: [number, number, number, number]; shadow: [number, number, number, number]; type: FilterPlacement; knockout: boolean }
  | { kind: 'gradient'; bevel: boolean; blurX: number; blurY: number; passes: number; strength: number; angle: number; distance: number;
      stops: [offset: number, r: number, g: number, b: number, a: number][]; type: FilterPlacement; knockout: boolean }
  | { kind: 'color'; matrix: number[] };

const channels = (hex: string, opacity = 1): [number, number, number, number] =>
  [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16), opacity];

// How much Adjust Color multiplies contrast by for each whole step from 0 to 100.
const CONTRAST = [
  0, 0.01, 0.02, 0.04, 0.05, 0.06, 0.07, 0.08, 0.1, 0.11, 0.12, 0.14, 0.15, 0.16, 0.17, 0.18, 0.2, 0.21, 0.22, 0.24, 0.25, 0.27, 0.28, 0.3, 0.32, 0.34,
  0.36, 0.38, 0.4, 0.42, 0.44, 0.46, 0.48, 0.5, 0.53, 0.56, 0.59, 0.62, 0.65, 0.68, 0.71, 0.74, 0.77, 0.8, 0.83, 0.86, 0.89, 0.92, 0.95, 0.98, 1, 1.06,
  1.12, 1.18, 1.24, 1.3, 1.36, 1.42, 1.48, 1.54, 1.6, 1.66, 1.72, 1.78, 1.84, 1.9, 1.96, 2, 2.12, 2.25, 2.37, 2.5, 2.62, 2.75, 2.87, 3, 3.2, 3.4, 3.6,
  3.8, 4, 4.3, 4.7, 4.9, 5, 5.5, 6, 6.5, 6.8, 7, 7.3, 7.5, 7.8, 8, 8.4, 8.7, 9, 9.4, 9.6, 9.8, 10,
];

/** The color matrix of Adjust Color: rows for red, green, blue and alpha, each `[r, g, b, a, offset]`. */
export function adjustColorMatrix({ brightness, contrast, saturation, hue }: AdjustColorFilter): number[] {
  let m = [1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0];
  const apply = (n: number[]) => {
    const out: number[] = [];
    for (let row = 0; row < 4; row++)
      for (let col = 0; col < 5; col++) {
        let sum = col === 4 ? n[row * 5 + 4] : 0;
        for (let k = 0; k < 4; k++) sum += n[row * 5 + k] * m[k * 5 + col];
        out.push(sum);
      }
    m = out;
  };
  const clamp = (value: number, limit: number) => Math.max(-limit, Math.min(limit, value));
  if (hue) {
    const angle = (clamp(hue, 180) * Math.PI) / 180, c = Math.cos(angle), s = Math.sin(angle);
    const r = 0.213, g = 0.715, b = 0.072;
    apply([
      r + c * (1 - r) + s * -r, g + c * -g + s * -g, b + c * -b + s * (1 - b), 0, 0,
      r + c * -r + s * 0.143, g + c * (1 - g) + s * 0.14, b + c * -b + s * -0.283, 0, 0,
      r + c * -r + s * -(1 - r), g + c * -g + s * g, b + c * (1 - b) + s * b, 0, 0,
      0, 0, 0, 1, 0,
    ]);
  }
  if (contrast) {
    const value = clamp(contrast, 100);
    let x: number;
    if (value < 0) x = 127 + (value / 100) * 127;
    else {
      const low = Math.floor(value), part = value - low;
      x = (CONTRAST[low] + (CONTRAST[Math.min(100, low + 1)] - CONTRAST[low]) * part) * 127 + 127;
    }
    apply([x / 127, 0, 0, 0, 0.5 * (127 - x), 0, x / 127, 0, 0, 0.5 * (127 - x), 0, 0, x / 127, 0, 0.5 * (127 - x), 0, 0, 0, 1, 0]);
  }
  if (brightness) {
    const offset = clamp(brightness, 100);
    apply([1, 0, 0, 0, offset, 0, 1, 0, 0, offset, 0, 0, 1, 0, offset, 0, 0, 0, 1, 0]);
  }
  if (saturation) {
    const value = clamp(saturation, 100), x = 1 + (value > 0 ? (3 * value) / 100 : value / 100);
    const r = 0.3086, g = 0.6094, b = 0.082;
    apply([
      r * (1 - x) + x, g * (1 - x), b * (1 - x), 0, 0,
      r * (1 - x), g * (1 - x) + x, b * (1 - x), 0, 0,
      r * (1 - x), g * (1 - x), b * (1 - x) + x, 0, 0,
      0, 0, 0, 1, 0,
    ]);
  }
  return m;
}

/** Compile one authored filter for the painter. */
export function pixelFilter(field: FilterField, instance: InstanceFilters): PixelFilter | undefined {
  if (field === 'instanceShadow' || field === 'instanceGlow') {
    const f = instance[field];
    if (!f) return;
    const cast = field === 'instanceShadow' ? (f as DropShadowFilter) : undefined;
    return { kind: 'shadow', blurX: f.blurX, blurY: f.blurY, passes: f.quality, strength: f.strength, angle: cast?.angle ?? 0, distance: cast?.distance ?? 0,
      color: channels(f.color, f.opacity ?? 1), inner: !!f.inner, knockout: !!f.knockout, hide: !!cast?.hideObject };
  }
  if (field === 'instanceBevel') {
    const f = instance.instanceBevel;
    return f && { kind: 'bevel', blurX: f.blurX, blurY: f.blurY, passes: f.quality, strength: f.strength, angle: f.angle, distance: f.distance,
      highlight: channels(f.highlight, f.highlightOpacity ?? 1), shadow: channels(f.shadow, f.shadowOpacity ?? 1), type: f.type, knockout: !!f.knockout };
  }
  if (field === 'instanceGradientGlow' || field === 'instanceGradientBevel') {
    const f = instance[field];
    return f && { kind: 'gradient', bevel: field === 'instanceGradientBevel', blurX: f.blurX, blurY: f.blurY, passes: f.quality, strength: f.strength,
      angle: f.angle, distance: f.distance, stops: f.stops.map((stop) => [stop.offset, ...channels(stop.color, stop.opacity ?? 1)]), type: f.type, knockout: !!f.knockout };
  }
  const f = instance.instanceAdjustColor;
  if (!f || !(f.brightness || f.contrast || f.saturation || f.hue)) return;
  return { kind: 'color', matrix: adjustColorMatrix(f) };
}

/** How far the filters can paint beyond the picture, in the instance's own pixels. */
export function filterReach(filters: readonly PixelFilter[]) {
  let x = 0, y = 0;
  for (const f of filters) {
    if (f.kind === 'color') continue;
    const cast = f.kind === 'blur' ? 0 : Math.abs(f.distance);
    // A plain blur spreads by its radius; the others by half their blur box per pass.
    x += (f.kind === 'blur' ? f.blurX : (f.blurX / 2) * f.passes) + cast + 1;
    y += (f.kind === 'blur' ? f.blurY : (f.blurY / 2) * f.passes) + cast + 1;
  }
  return { x, y };
}
