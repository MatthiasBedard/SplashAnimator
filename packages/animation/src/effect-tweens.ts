import type { Vector } from '../../document/src';
import { blurAxes } from '../../document/src/blur';
import { FILTER_FIELDS, MAX_FILTER_BLUR, MAX_FILTER_DISTANCE, MAX_FILTER_STRENGTH, type FilterStop } from '../../document/src/filters';
import { SYMBOL_EFFECTS } from '../../document/src/symbol-effects';

/** One numeric value an effect exposes for tweening and display, such as Blur X. */
export type EffectChannel = { label: string; value: number; unit?: string; min?: number; max?: number;
  /** Value when the effect is absent at the other end of the tween (default 0). */
  neutral?: number };
/**
 * How a symbol effect takes part in live tweens. Every registered effect gets its
 * own timing curve (saved in the span's `effectEases[id]`) and its own timeline
 * lane; the curve's progress is handed to `sample`, which blends any number of
 * values. Built-in and plugin effects use the same contract.
 */
export type EffectTween = {
  id: string;
  label: string;
  /** Values at one tween end, or undefined when the instance has no such effect. */
  channels: (instance: Vector) => EffectChannel[] | undefined;
  /** Write the blended effect onto `result`. Omit when another sampler owns the
   * values (Opacity is blended with the artwork's alpha and only reads the timing). */
  sample?: (result: Vector, from: Vector, to: Vector, progress: number, mixColor: (from: string, to: string, progress: number) => string) => void;
};

const registry = new Map<string, EffectTween>();
const idPattern = /^[a-z][a-z0-9._-]{0,63}$/;

export function registerEffectTween(effect: EffectTween) {
  if (!idPattern.test(effect.id)) throw Error('Effect ids are lowercase letters, digits, dot, dash or underscore.');
  registry.set(effect.id, effect);
  return () => { if (registry.get(effect.id) === effect) registry.delete(effect.id); };
}
export function effectTweens(): readonly EffectTween[] { return [...registry.values()]; }
export function effectTween(id: string) { return registry.get(id); }

/** Values clamp to their declared range, so overshooting curves stay legal. */
export function mixEffectChannel(from: number, to: number, progress: number, min = -Infinity, max = Infinity) {
  return Math.max(min, Math.min(max, from + (to - from) * progress));
}

registerEffectTween({
  id: 'opacity',
  label: 'Opacity',
  channels: s => s.opacity === undefined || s.opacity === 1 ? undefined : [{ label: 'Opacity', value: s.opacity * 100, unit: '%', min: 0, max: 100, neutral: 100 }],
});
registerEffectTween({
  id: 'blur',
  label: 'Blur',
  channels: s => {
    if (s.instanceBlur === undefined) return undefined;
    const { x, y } = blurAxes(s.instanceBlur);
    return typeof s.instanceBlur === 'object'
      ? [{ label: 'Blur X', value: x, unit: 'px', min: 0 }, { label: 'Blur Y', value: y, unit: 'px', min: 0 }]
      : [{ label: 'Blur', value: x, unit: 'px', min: 0 }];
  },
  sample(result, from, to, t) {
    if (from.instanceBlur === undefined && to.instanceBlur === undefined) return;
    const a = blurAxes(from.instanceBlur), b = blurAxes(to.instanceBlur);
    const x = Math.round(mixEffectChannel(a.x, b.x, t, 0)), y = Math.round(mixEffectChannel(a.y, b.y, t, 0));
    if (typeof from.instanceBlur === 'object' || typeof to.instanceBlur === 'object') result.instanceBlur = { x, y };
    else if (x) result.instanceBlur = x;
    else delete result.instanceBlur;
  },
});
registerEffectTween({
  id: 'tint',
  label: 'Tint',
  channels: s => s.instanceTint === undefined ? undefined : [{ label: 'Tint', value: s.instanceTint.amount * 100, unit: '%', min: 0, max: 100 }],
  sample(result, from, to, t, mixColor) {
    const a = from.instanceTint, b = to.instanceTint;
    if (!a && !b) return;
    const clamped = Math.max(0, Math.min(1, t));
    result.instanceTint = {
      color: a && b && a.color !== b.color ? mixColor(a.color, b.color, clamped) : (a ?? b)!.color,
      amount: mixEffectChannel(a?.amount ?? 0, b?.amount ?? 0, t, 0, 1),
    };
  },
});

// Instance filters. Numbers and colors blend; quality, type and the switches hold the
// starting key's choice until the destination key. A filter missing at one end fades
// in from (or out to) nothing: no blur and no strength, or an unchanged color.
type FilterValues = Record<string, unknown>;
const FILTER_RANGES: Record<string, [min: number, max: number]> = {
  blurX: [0, MAX_FILTER_BLUR], blurY: [0, MAX_FILTER_BLUR], strength: [0, MAX_FILTER_STRENGTH],
  angle: [-360, 360], distance: [-MAX_FILTER_DISTANCE, MAX_FILTER_DISTANCE],
  brightness: [-100, 100], contrast: [-100, 100], saturation: [-100, 100], hue: [-180, 180],
};
const FILTER_OPACITIES = ['opacity', 'highlightOpacity', 'shadowOpacity'];
const FILTER_COLORS = ['color', 'highlight', 'shadow'];
const absentFilter = (present: FilterValues): FilterValues => 'brightness' in present
  ? { brightness: 0, contrast: 0, saturation: 0, hue: 0 }
  : { ...present, blurX: 0, blurY: 0, strength: 0 };

export function mixInstanceFilter(a: FilterValues | undefined, b: FilterValues | undefined, t: number,
  mixColor: (from: string, to: string, progress: number) => string): FilterValues | undefined {
  if (!a && !b) return undefined;
  const from = a ?? absentFilter(b!), to = b ?? absentFilter(a!);
  const clamped = Math.max(0, Math.min(1, t));
  const blend = (x: string, y: string) => x.toLowerCase() === y.toLowerCase() ? x : mixColor(x, y, clamped);
  const result: FilterValues = { ...from };
  for (const [name, [min, max]] of Object.entries(FILTER_RANGES))
    if (typeof from[name] === 'number' && typeof to[name] === 'number') result[name] = mixEffectChannel(from[name], to[name], t, min, max);
  for (const name of FILTER_OPACITIES) {
    if (from[name] === undefined && to[name] === undefined) continue;
    result[name] = mixEffectChannel(typeof from[name] === 'number' ? from[name] : 1, typeof to[name] === 'number' ? to[name] : 1, t, 0, 1);
  }
  for (const name of FILTER_COLORS) {
    const x = from[name], y = to[name];
    if (typeof x === 'string' && typeof y === 'string') result[name] = blend(x, y);
  }
  const x = from.stops as FilterStop[] | undefined, y = to.stops as FilterStop[] | undefined;
  if (x && y && x.length === y.length) {
    let last = 0;
    result.stops = x.map((stop, index) => {
      const other = y[index];
      // Positions stay in order even when a curve overshoots.
      const offset = last = Math.max(last, mixEffectChannel(stop.offset, other.offset, t, 0, 1));
      const opacity = stop.opacity === undefined && other.opacity === undefined ? undefined
        : mixEffectChannel(stop.opacity ?? 1, other.opacity ?? 1, t, 0, 1);
      return { offset, color: blend(stop.color, other.color), ...(opacity === undefined ? {} : { opacity }) };
    });
  } else if (x) result.stops = x.map(stop => ({ ...stop }));
  return result;
}

function filterChannels(filter: FilterValues): EffectChannel[] {
  const value = (name: string) => filter[name] as number;
  if ('brightness' in filter) return [
    { label: 'Brightness', value: value('brightness'), min: -100, max: 100 },
    { label: 'Contrast', value: value('contrast'), min: -100, max: 100 },
    { label: 'Saturation', value: value('saturation'), min: -100, max: 100 },
    { label: 'Hue', value: value('hue'), unit: '°', min: -180, max: 180 },
  ];
  const channels: EffectChannel[] = [
    { label: 'Blur X', value: value('blurX'), unit: 'px', min: 0, max: MAX_FILTER_BLUR },
    { label: 'Blur Y', value: value('blurY'), unit: 'px', min: 0, max: MAX_FILTER_BLUR },
    { label: 'Strength', value: value('strength') * 100, unit: '%', min: 0, max: MAX_FILTER_STRENGTH * 100 },
  ];
  if ('angle' in filter) channels.push(
    { label: 'Angle', value: value('angle'), unit: '°', min: -360, max: 360, neutral: value('angle') },
    { label: 'Distance', value: value('distance'), unit: 'px', min: -MAX_FILTER_DISTANCE, max: MAX_FILTER_DISTANCE, neutral: value('distance') });
  return channels;
}

for (const field of FILTER_FIELDS) {
  const effect = SYMBOL_EFFECTS.find(entry => entry.field === field)!;
  const read = (shape: Vector) => shape[field] as FilterValues | undefined;
  registerEffectTween({
    id: effect.id,
    label: effect.label,
    channels: shape => { const filter = read(shape); return filter && filterChannels(filter); },
    sample(result, from, to, t, mixColor) {
      const mixed = mixInstanceFilter(read(from), read(to), t, mixColor);
      if (mixed) Object.assign(result, { [field]: mixed });
    },
  });
}
