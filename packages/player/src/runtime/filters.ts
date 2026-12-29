import type { FilterData } from '../movie';
import { core } from './core';
import type { BitmapFilter } from './display';
import { toRgb, type Color } from './geom';
import './gl-filters';

type Rgba = [number, number, number, number];
type Place = 'inner' | 'outer' | 'full';
const rgba = (color: Color, alpha: number): Rgba => {
  const c = toRgb(color);
  return [c >> 16, (c >> 8) & 255, c & 255, alpha];
};
const hex = (c: Rgba) => (c[0] << 16) | (c[1] << 8) | c[2];

/** Filters take their settings in ActionScript's order, or as an object: `new GlowFilter({ color: 'red', blurX: 12 })`. */
function fill(filter: object, args: unknown[], names: readonly string[]): void {
  const [first] = args;
  if (args.length === 1 && typeof first === 'object' && first) Object.assign(filter, first);
  else args.forEach((value, i) => value !== undefined && ((filter as Record<string, unknown>)[names[i]] = value));
}
const copy = <T extends BitmapFilter>(filter: T): T => Object.assign(Object.create(Object.getPrototypeOf(filter) as object) as T, structuredClone({ ...filter }));
type Settings<T> = Partial<Omit<T, 'clone'>>;

/** Softens. `quality` 1 is a quick box blur, 3 is smooth. */
export class BlurFilter implements BitmapFilter {
  blurX = 4;
  blurY = 4;
  quality = 1;
  constructor(settings: Settings<BlurFilter>);
  constructor(blurX?: number, blurY?: number, quality?: number);
  constructor(...args: unknown[]) { fill(this, args, ['blurX', 'blurY', 'quality']); }
  /** @internal */ _data(): FilterData { return { kind: 'blur', blurX: this.blurX / 2, blurY: this.blurY / 2, passes: Math.max(1, Math.round(this.quality)) }; }
  clone(): BlurFilter { return copy(this); }
}
/** A shadow behind the object, or inside it. `angle` is in degrees. */
export class DropShadowFilter implements BitmapFilter {
  distance = 4;
  angle = 45;
  color: Color = 0;
  alpha = 1;
  blurX = 4;
  blurY = 4;
  strength = 1;
  quality = 1;
  inner = false;
  knockout = false;
  hideObject = false;
  constructor(settings: Settings<DropShadowFilter>);
  constructor(distance?: number, angle?: number, color?: Color, alpha?: number, blurX?: number, blurY?: number, strength?: number, quality?: number, inner?: boolean, knockout?: boolean, hideObject?: boolean);
  constructor(...args: unknown[]) { fill(this, args, ['distance', 'angle', 'color', 'alpha', 'blurX', 'blurY', 'strength', 'quality', 'inner', 'knockout', 'hideObject']); }
  /** @internal */
  _data(): FilterData {
    const { distance, angle, blurX, blurY, strength, inner, knockout } = this;
    return { kind: 'shadow', distance, angle, blurX, blurY, strength, inner, knockout, hide: this.hideObject, passes: this.quality, color: rgba(this.color, this.alpha) };
  }
  clone(): DropShadowFilter { return copy(this); }
}
/** A glow around the object, or inside it. */
export class GlowFilter implements BitmapFilter {
  color: Color = 0xff0000;
  alpha = 1;
  blurX = 6;
  blurY = 6;
  strength = 2;
  quality = 1;
  inner = false;
  knockout = false;
  constructor(settings: Settings<GlowFilter>);
  constructor(color?: Color, alpha?: number, blurX?: number, blurY?: number, strength?: number, quality?: number, inner?: boolean, knockout?: boolean);
  constructor(...args: unknown[]) { fill(this, args, ['color', 'alpha', 'blurX', 'blurY', 'strength', 'quality', 'inner', 'knockout']); }
  /** @internal */
  _data(): FilterData {
    const { blurX, blurY, strength, inner, knockout } = this;
    return { kind: 'shadow', distance: 0, angle: 0, blurX, blurY, strength, inner, knockout, hide: false, passes: this.quality, color: rgba(this.color, this.alpha) };
  }
  clone(): GlowFilter { return copy(this); }
}
/** Light and dark edges that make the object look raised. */
export class BevelFilter implements BitmapFilter {
  distance = 4;
  angle = 45;
  highlightColor: Color = 0xffffff;
  highlightAlpha = 1;
  shadowColor: Color = 0;
  shadowAlpha = 1;
  blurX = 4;
  blurY = 4;
  strength = 1;
  quality = 1;
  type: Place = 'inner';
  knockout = false;
  constructor(settings: Settings<BevelFilter>);
  constructor(distance?: number, angle?: number, highlightColor?: Color, highlightAlpha?: number, shadowColor?: Color, shadowAlpha?: number, blurX?: number, blurY?: number, strength?: number, quality?: number, type?: Place, knockout?: boolean);
  constructor(...args: unknown[]) { fill(this, args, ['distance', 'angle', 'highlightColor', 'highlightAlpha', 'shadowColor', 'shadowAlpha', 'blurX', 'blurY', 'strength', 'quality', 'type', 'knockout']); }
  /** @internal */
  _data(): FilterData {
    const { distance, angle, blurX, blurY, strength, type, knockout } = this;
    return { kind: 'bevel', distance, angle, blurX, blurY, strength, type, knockout, passes: this.quality,
      highlight: rgba(this.highlightColor, this.highlightAlpha), shadow: rgba(this.shadowColor, this.shadowAlpha) };
  }
  clone(): BevelFilter { return copy(this); }
}
/** A glow that runs through several colors. `ratios` go from 0 to 255. */
export class GradientGlowFilter implements BitmapFilter {
  distance = 4;
  angle = 45;
  colors: Color[] = [0xffffff, 0xff0000];
  alphas: number[] = [0, 1];
  ratios: number[] = [0, 255];
  blurX = 4;
  blurY = 4;
  strength = 1;
  quality = 1;
  type: Place = 'outer';
  knockout = false;
  constructor(settings: Settings<GradientGlowFilter>);
  constructor(distance?: number, angle?: number, colors?: Color[], alphas?: number[], ratios?: number[], blurX?: number, blurY?: number, strength?: number, quality?: number, type?: Place, knockout?: boolean);
  constructor(...args: unknown[]) { fill(this, args, ['distance', 'angle', 'colors', 'alphas', 'ratios', 'blurX', 'blurY', 'strength', 'quality', 'type', 'knockout']); }
  /** @internal */
  _data(): FilterData {
    const { distance, angle, blurX, blurY, strength, type, knockout } = this;
    return { kind: 'gradient', bevel: this instanceof GradientBevelFilter, distance, angle, blurX, blurY, strength, type, knockout, passes: this.quality,
      stops: this.colors.map((c, i) => [(this.ratios[i] ?? 255) / 255, ...rgba(c, this.alphas[i] ?? 1)]) };
  }
  clone(): GradientGlowFilter { return copy(this); }
}
/** A bevel that runs through several colors. The middle ratio, 128, is the flat part. */
export class GradientBevelFilter extends GradientGlowFilter {}
/** Changes colors with a 4 by 5 matrix, or with the ready-made adjustments. */
export class ColorMatrixFilter implements BitmapFilter {
  constructor(public matrix: number[] = [1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0]) {}
  /** -1 is gray, 0 keeps the colors, 1 doubles their strength. */
  static saturation(amount: number): ColorMatrixFilter {
    const s = 1 + amount, r = 0.3086 * (1 - s), g = 0.6094 * (1 - s), b = 0.082 * (1 - s);
    return new ColorMatrixFilter([r + s, g, b, 0, 0, r, g + s, b, 0, 0, r, g, b + s, 0, 0, 0, 0, 0, 1, 0]);
  }
  /** -1 is black, 0 keeps the colors, 1 is white. */
  static brightness(amount: number): ColorMatrixFilter {
    const v = amount * 255;
    return new ColorMatrixFilter([1, 0, 0, 0, v, 0, 1, 0, 0, v, 0, 0, 1, 0, v, 0, 0, 0, 1, 0]);
  }
  /** -1 is flat gray, 0 keeps the colors. */
  static contrast(amount: number): ColorMatrixFilter {
    const s = 1 + amount, v = 127.5 * (1 - s);
    return new ColorMatrixFilter([s, 0, 0, 0, v, 0, s, 0, 0, v, 0, 0, s, 0, v, 0, 0, 0, 1, 0]);
  }
  /** @internal */ _data(): FilterData { return { kind: 'color', matrix: this.matrix.slice() }; }
  clone(): ColorMatrixFilter { return new ColorMatrixFilter(this.matrix.slice()); }
}

core.filters = (f: FilterData): BitmapFilter => {
  if (f.kind === 'blur') return new BlurFilter(f.blurX * 2, f.blurY * 2, f.passes);
  if (f.kind === 'color') return new ColorMatrixFilter(f.matrix.slice());
  if (f.kind === 'shadow') return f.distance || f.hide
    ? new DropShadowFilter(f.distance, f.angle, hex(f.color), f.color[3], f.blurX, f.blurY, f.strength, f.passes, f.inner, f.knockout, f.hide)
    : new GlowFilter(hex(f.color), f.color[3], f.blurX, f.blurY, f.strength, f.passes, f.inner, f.knockout);
  if (f.kind === 'bevel') return new BevelFilter(f.distance, f.angle, hex(f.highlight), f.highlight[3], hex(f.shadow), f.shadow[3], f.blurX, f.blurY, f.strength, f.passes, f.type, f.knockout);
  return new (f.bevel ? GradientBevelFilter : GradientGlowFilter)(f.distance, f.angle, f.stops.map(([, r, g, b]) => hex([r, g, b, 1])),
    f.stops.map((s) => s[4]), f.stops.map((s) => s[0] * 255), f.blurX, f.blurY, f.strength, f.passes, f.type, f.knockout);
};
