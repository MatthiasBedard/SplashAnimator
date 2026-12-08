import type { Vector } from '../../document/src';
import { blurAxes } from '../../document/src/blur';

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
