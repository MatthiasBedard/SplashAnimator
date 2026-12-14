import { canonicalPaint, isPaintColor, shadePaint, withPaintAlpha } from '../../../packages/document/src/paint-color';
import type { BrushRecolor } from '../../../packages/geometry/src/brush-recolor';

/**
 * Settings of the Replace and shade brush. It paints like the Brush, but only over existing fills:
 * over one chosen color (within a tolerance) or over every color, with the fill color or with a
 * darker or lighter shade.
 */
export type RecolorSettings = {
  mode: 'replace' | 'shade';
  /** Paint over every solid fill, or only over `target`. */
  scope: 'all' | 'color';
  target: string;
  /** 0 matches only `target`; higher values take in more similar colors, up to 100 (any). */
  tolerance: number;
  /** How many darker and how many lighter shades there are to choose from. */
  range: number;
  /** How far apart neighboring shades are, in percent of the way to black or white. */
  step: number;
  /** The chosen shade: -range..-1 darker, 1..range lighter. */
  level: number;
  /** Read the fills of the layers under the active one too. The new paint still goes on the
   * active layer, so shading and replaced colors can be kept on a layer of their own. */
  allLayers: boolean;
};

export const RECOLOR_RANGE_MAX = 10;
export const RECOLOR_DEFAULTS: RecolorSettings = {
  mode: 'replace', scope: 'all', target: '#ff8000', tolerance: 0, range: 3, step: 10, level: -1, allLayers: false,
};

const whole = (value: number, low: number, high: number, fallback: number) =>
  Number.isFinite(value) ? Math.max(low, Math.min(high, Math.round(value))) : fallback;

export const shadeRange = (range: number) => whole(range, 1, RECOLOR_RANGE_MAX, RECOLOR_DEFAULTS.range);

/** The chosen shade kept inside the range; never 0, which would change nothing. */
export function shadeLevel(level: number, range: number): number {
  const limit = shadeRange(range);
  const kept = whole(level, -limit, limit, RECOLOR_DEFAULTS.level);
  return kept || RECOLOR_DEFAULTS.level;
}

/** Signed share of the way to white (positive) or black (negative) for a shade. */
export function shadeAmount(level: number, step: number): number {
  const share = whole(step, 1, 100, RECOLOR_DEFAULTS.step) / 100;
  return Math.max(-1, Math.min(1, level * share));
}

/** The color shades are shown on: the chosen color, or a middle gray when painting over all colors. */
export function shadeBase(settings: Pick<RecolorSettings, 'scope' | 'target'>): string {
  return settings.scope === 'color' && isPaintColor(settings.target) ? canonicalPaint(settings.target) : '#808080';
}

/** The shades to choose from, darkest first, with the unchanged color (level 0) in the middle. */
export function shadeSwatches(settings: Pick<RecolorSettings, 'scope' | 'target' | 'range' | 'step'>) {
  const base = shadeBase(settings), range = shadeRange(settings.range);
  return Array.from({ length: 2 * range + 1 }, (_, i) => {
    const level = i - range;
    return { level, color: level ? shadePaint(base, shadeAmount(level, settings.step)) : base };
  });
}

/**
 * What one stroke paints. `fill` is the color of the stroke while it is drawn: the new color when
 * that is one color, or see-through black or white as strong as the shade when each color under
 * the stroke gets its own shade.
 */
export function recolorStroke(settings: RecolorSettings, fill: string): { fill: string; recolor: BrushRecolor; label: string } {
  const tolerance = whole(settings.tolerance, 0, 100, 0);
  const scoped: BrushRecolor = settings.scope === 'color' ? { target: canonicalPaint(settings.target), tolerance } : {};
  if (settings.mode === 'replace') return { fill, recolor: scoped, label: 'Replace color' };
  const amount = shadeAmount(shadeLevel(settings.level, settings.range), settings.step);
  if (scoped.target !== undefined)
    return { fill: shadePaint(scoped.target, amount), recolor: scoped, label: 'Shade color' };
  return {
    fill: withPaintAlpha(amount > 0 ? '#ffffff' : '#000000', Math.abs(amount)),
    recolor: { shade: amount },
    label: 'Shade colors',
  };
}
