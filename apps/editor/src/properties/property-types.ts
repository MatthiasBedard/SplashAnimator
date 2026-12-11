// Shared model for property-panel controls. A property is described once
// (label, tooltip, type, limits, default) and rendered by <Property> or by the
// matching Prop* component, so every panel looks and behaves the same.

export type PropertyType = 'choice' | 'text' | 'longText' | 'number' | 'int' | 'bool';

export type ChoiceOption<V = string> = { value: V; label: string; disabled?: boolean };

type Common = {
  label: string;
  /** Hover help for the label. Keep it to a sentence or two. */
  tooltip?: string;
  /** Accessible name when it differs from the visible label. */
  ariaLabel?: string;
  disabled?: boolean;
};

export type NumberProperty = Common & {
  type: 'number' | 'int';
  min?: number;
  max?: number;
  step?: number;
  default?: number;
  unit?: string;
  /** Apply each keystroke as it is typed, instead of on Enter or leaving the field. */
  live?: boolean;
};
export type TextProperty = Common & {
  type: 'text' | 'longText';
  default?: string;
  placeholder?: string;
  maxLength?: number;
};
export type BoolProperty = Common & { type: 'bool'; default?: boolean };
export type ChoiceProperty<V = string> = Common & {
  type: 'choice';
  options: readonly ChoiceOption<V>[];
  default?: V;
};

export type PropertyDef = NumberProperty | TextProperty | BoolProperty | ChoiceProperty<unknown>;

/** Choice lists longer than this get a type-to-filter search box. */
export const SEARCHABLE_CHOICE_LIMIT = 8;

export function isSearchableChoice(count: number) {
  return count > SEARCHABLE_CHOICE_LIMIT;
}

const escapeRegex = (text: string) => text.replace(/[.+^${}()|[\]\\]/g, '\\$&');

/**
 * Matches a label against what the user typed. `*` matches any run of
 * characters and `?` one character. Without `*` at either end the text may
 * appear anywhere, so "red" finds "Dark red" and "re*d" finds "Red and gold".
 * Case is ignored; blank input matches everything.
 */
export function wildcardMatch(query: string, label: string) {
  const text = query.trim();
  if (!text) return true;
  const body = [...text]
    .map((char) => (char === '*' ? '.*' : char === '?' ? '.' : escapeRegex(char)))
    .join('');
  return new RegExp(body, 'i').test(label);
}

export function filterChoices<V>(options: readonly ChoiceOption<V>[], query: string) {
  return options.filter((option) => wildcardMatch(query, option.label));
}

/** Number of decimals in a step, so scrubbing 0.1 never shows 0.30000000000000004. */
function decimals(step: number) {
  if (!Number.isFinite(step)) return 0;
  const text = String(step);
  const exp = text.match(/e-(\d+)$/);
  if (exp) return Number(exp[1]);
  const dot = text.indexOf('.');
  return dot < 0 ? 0 : text.length - dot - 1;
}

export type NumberLimits = { min?: number; max?: number; step?: number; int?: boolean };

/** Clamps to the limits, rounds integers and trims float noise from the step. */
export function normalizeNumber(value: number, { min, max, step, int }: NumberLimits) {
  if (!Number.isFinite(value)) return min ?? 0;
  let next = value;
  if (int) next = Math.round(next);
  else if (step && step > 0) next = Number(next.toFixed(decimals(step)));
  if (min !== undefined && next < min) next = min;
  if (max !== undefined && next > max) next = max;
  return Object.is(next, -0) ? 0 : next;
}

/** A scrubber is offered when both ends are known, so dragging has a scale. */
export function hasScrubber(min: number | undefined, max: number | undefined) {
  return min !== undefined && max !== undefined && Number.isFinite(min) && Number.isFinite(max) && max > min;
}

/**
 * Value after `ticks` scrub steps. Shift (coarse) moves ten steps per tick and
 * Alt (fine) a tenth, matching the usual design-app convention.
 */
export function scrubValue(
  start: number,
  ticks: number,
  limits: NumberLimits,
  modifier: 'coarse' | 'fine' | null = null,
) {
  const step = limits.step && limits.step > 0 ? limits.step : 1;
  const scale = modifier === 'coarse' ? 10 : modifier === 'fine' && !limits.int ? 0.1 : 1;
  const fineStep = modifier === 'fine' && !limits.int ? step / 10 : step;
  return normalizeNumber(start + ticks * step * scale, { ...limits, step: fineStep });
}

/** Pixels of horizontal drag per step; wide ranges move faster so a full sweep stays short. */
export function scrubPixelsPerStep(limits: NumberLimits) {
  const step = limits.step && limits.step > 0 ? limits.step : 1;
  if (limits.min === undefined || limits.max === undefined) return 1;
  const steps = (limits.max - limits.min) / step;
  // About 300 px covers the whole range, between four steps per pixel and 8 px per step.
  return Math.min(8, Math.max(0.25, 300 / Math.max(1, steps)));
}
