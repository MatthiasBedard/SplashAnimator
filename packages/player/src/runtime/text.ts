import { fontFamilyForRendering } from '../../../geometry/src/font-family';
import { wrapText } from '../../../geometry/src/text-layout';
import type { RenderVector } from '../../../stage/src/render-data';
import type { Box, Mat, TextData } from '../movie';
import { painter, scratch } from './art';
import { core } from './core';
import { growBox, InteractiveObject, type Picture, type View } from './display';
import { Event } from './events';
import { toCss, type Color } from './geom';

/** How text looks. Every setting is optional. */
export class TextFormat {
  constructor(
    public font?: string, public size?: number, public color?: Color, public bold?: boolean, public italic?: boolean,
    public align?: TextAlign, public letterSpacing?: number, public lineHeight?: number,
  ) {}
}
export type TextAlign = 'left' | 'center' | 'right' | 'justify';
export const TextFieldType = { DYNAMIC: 'dynamic', INPUT: 'input' } as const;
export const TextFieldAutoSize = { NONE: 'none', LEFT: 'left', CENTER: 'center', RIGHT: 'right' } as const;

/** Settings for a new text field. */
export interface TextOptions {
  font?: string;
  size?: number;
  color?: Color;
  bold?: boolean;
  italic?: boolean;
  align?: TextAlign;
  letterSpacing?: number;
  /** Line distance as a multiple of the size. */
  lineHeight?: number;
  /** Fix the width and wrap text to it. Without it the field grows with its text. */
  width?: number;
  height?: number;
  /** Outline around the letters. */
  outline?: Color;
  outlineWidth?: number;
  type?: 'dynamic' | 'input';
  x?: number;
  y?: number;
}

/** Text that scripts can read and change, and people can type into when `type` is 'input'. */
export class TextField extends InteractiveObject implements Picture {
  /** @internal */ box: Box = [0, 0, 0, 0];
  /** @internal */ version = 0;
  /** @internal */ cache: unknown;
  /** The variable this field is tied to in the editor. */
  binding = '';
  /** Most characters people can type; 0 is no limit. */
  maxChars = 0;
  /** Characters people can type, such as 'A-Z 0-9'. */
  restrict: string | null = null;
  displayAsPassword = false;
  multiline = false;
  /** @internal */ _input = false;
  /** @internal */ _editing = false;
  private _text = '';
  private _w = 100;
  private _hgt = 100;
  private _auto: 'none' | 'left' | 'center' | 'right' = 'none';
  private _wrap = false;
  /** Where the text starts inside an auto-sized field. */
  private _shift = 0;
  private _laid = -1;
  private _lines: string[] = [];
  private _tw = 0;
  /** The document's text settings. @internal */
  _f: Record<string, any> = { font: 'Arial', size: 16, bold: false, italic: false, align: 'left', lineHeight: 1.2 };
  /** @internal */ _paint: Record<string, any> = { fill: '#000000', stroke: '#000000', strokeWidth: 0 };

  /** `new TextField('Score: 0', { size: 24, color: '#fff' })` */
  constructor(text = '', options: TextOptions = {}) {
    super();
    this._text = String(text);
    if (text !== '' || options.width === undefined) this._auto = options.width === undefined && (text !== '' || Object.keys(options).length > 0) ? 'left' : 'none';
    const { font, size, color, bold, italic, align, letterSpacing, lineHeight, width, height, outline, outlineWidth, type, x, y } = options;
    this._format({ font, size, color, bold, italic, align, letterSpacing, lineHeight });
    if (width !== undefined) {
      this._w = width;
      this._wrap = true;
    }
    if (height !== undefined) this._hgt = height;
    else if (width !== undefined) this._hgt = this._f.size * this._f.lineHeight;
    if (outline !== undefined || outlineWidth) Object.assign(this._paint, { stroke: toCss(outline ?? 0), strokeWidth: outlineWidth ?? 2 });
    if (type) this.type = type;
    this._x = this._m[4] = x ?? 0;
    this._y = this._m[5] = y ?? 0;
  }
  get text(): string { return this._text; }
  set text(v: string) {
    v = v === null || v === undefined ? '' : String(v);
    if (v === this._text) return;
    this._text = v;
    // Runs are styles at fixed places of the authored text.
    if (this._f.runs) delete this._f.runs;
    this._fresh();
  }
  appendText(text: string): void { this.text = this._text + text; }
  get length(): number { return this._text.length; }
  get color(): Color { return this._paint.fill; }
  set color(v: Color) { this._paint.fill = toCss(v); delete this._paint.gradient; this._fresh(); }
  /** ActionScript's name for `color`. */
  get textColor(): Color { return this.color; }
  set textColor(v: Color) { this.color = v; }
  get font(): string { return this._f.font; }
  set font(v: string) { this._format({ font: v }); }
  get size(): number { return this._f.size; }
  set size(v: number) { this._format({ size: v }); }
  get bold(): boolean { return this._f.bold; }
  set bold(v: boolean) { this._format({ bold: v }); }
  get italic(): boolean { return this._f.italic; }
  set italic(v: boolean) { this._format({ italic: v }); }
  get align(): TextAlign { return this._f.align; }
  set align(v: TextAlign) { this._format({ align: v }); }
  get letterSpacing(): number { return this._f.letterSpacing ?? 0; }
  set letterSpacing(v: number) { this._format({ letterSpacing: v }); }
  get lineHeight(): number { return this._f.lineHeight ?? 1.2; }
  set lineHeight(v: number) { this._format({ lineHeight: v }); }
  /** Grow with the text, keeping this side in place. */
  get autoSize(): 'none' | 'left' | 'center' | 'right' { return this._auto; }
  set autoSize(v: 'none' | 'left' | 'center' | 'right') { this._auto = v; this._fresh(); }
  get wordWrap(): boolean { return this._wrap; }
  set wordWrap(v: boolean) { this._wrap = v; this._fresh(); }
  get type(): 'dynamic' | 'input' { return this._input ? 'input' : 'dynamic'; }
  set type(v: 'dynamic' | 'input') {
    this._input = v === 'input';
    this.tabEnabled = this._input;
    // A field to type into needs some room from the start.
    if (this._input && this._auto !== 'none' && !this._wrap) {
      this._auto = 'none';
      this._w = Math.max(100, this._w);
      this._fresh();
    }
  }
  get background(): Color | null { return this._f.background ?? null; }
  /** A color, or true for white. */
  set background(v: Color | boolean | null) { this._f.background = v === null || v === false ? undefined : toCss(v === true ? 0xffffff : v); this._fresh(); }
  get border(): Color | null { return this._f.border?.color ?? null; }
  /** A color, or true for black. */
  set border(v: Color | boolean | null) { this._f.border = v === null || v === false ? undefined : { color: toCss(v === true ? 0 : v), width: 1 }; this._fresh(); }
  /** The look of the whole field. */
  get defaultTextFormat(): TextFormat {
    const f = this._f;
    return new TextFormat(f.font, f.size, this._paint.fill, f.bold, f.italic, f.align, f.letterSpacing, f.lineHeight);
  }
  set defaultTextFormat(v: Partial<TextFormat>) { this._format(v); }
  setTextFormat(format: Partial<TextFormat>): void { this._format(format); }
  /** Size of the text itself, without empty space in the field. */
  get textWidth(): number { this._layout(); return this._tw; }
  get textHeight(): number { this._layout(); return this._lines.length * this._f.size * this.lineHeight; }
  get numLines(): number { this._layout(); return this._lines.length; }
  /** Sizes of the field. Unlike other objects, changing them doesn't stretch the text. */
  get width(): number { this._layout(); return this._w * Math.abs(this._sx); }
  set width(v: number) {
    this._w = v / (Math.abs(this._sx) || 1);
    // A field with a width of its own only grows downward, when it wraps.
    if (!this._wrap) this._auto = 'none';
    this._fresh();
  }
  get height(): number { this._layout(); return this._hgt * Math.abs(this._sy); }
  set height(v: number) { this._hgt = v / (Math.abs(this._sy) || 1); this._auto = 'none'; this._fresh(); }

  /** @internal */
  _format(format: Partial<TextFormat>): void {
    for (const [key, value] of Object.entries(format)) {
      if (value === undefined || value === null) continue;
      if (key === 'color') this._paint.fill = toCss(value as Color);
      else this._f[key] = value;
    }
    this._fresh();
  }
  /** @internal */
  _fresh(): void {
    this.version++;
    this._layout();
    this._touch();
  }
  /** @internal */
  _data(data: TextData, paint: Record<string, unknown>): this {
    this._f = { lineHeight: 1.2, ...data.f };
    this._paint = paint;
    this._text = data.text;
    this._w = data.w;
    this._hgt = data.h;
    this._wrap = data.f.wrapWidth !== undefined;
    this._auto = 'none';
    this.multiline = this._wrap || data.text.includes('\n');
    this.binding = data.bind ?? '';
    if (data.input) this.type = 'input';
    this._fresh();
    return this;
  }
  /** Set the font on a canvas as the painter does. @internal */
  _font(): string {
    const f = this._f;
    return `${f.italic ? 'italic ' : ''}${f.bold ? 'bold ' : ''}${f.size}px ${fontFamilyForRendering(f.font)}`;
  }
  /** How far the first line is painted from where a web page puts it. @internal */
  _lift(): number {
    const ctx = scratch(), f = this._f;
    if (!ctx) return 0;
    ctx.font = this._font();
    const m = ctx.measureText('x');
    ctx.textBaseline = 'top';
    const top = ctx.measureText('x').fontBoundingBoxAscent;
    ctx.textBaseline = 'alphabetic';
    return (m.fontBoundingBoxAscent + m.fontBoundingBoxDescent - f.size * this.lineHeight) / 2 - top;
  }
  private _shown(): string { return this.displayAsPassword ? '•'.repeat(this._text.length) : this._text; }
  private _layout(): void {
    if (this._laid === this.version) return;
    this._laid = this.version;
    const ctx = scratch(), f = this._f;
    let measure = (text: string) => text.length * f.size * 0.5;
    if (ctx) {
      ctx.font = this._font();
      ctx.letterSpacing = `${f.letterSpacing ?? 0}px`;
      ctx.wordSpacing = `${f.wordSpacing ?? 0}px`;
      measure = (text) => ctx.measureText(text).width;
    }
    this._lines = wrapText(this._shown(), this._wrap ? this._w / (f.scaleX ?? 1) : undefined, measure);
    this._tw = Math.max(0, ...this._lines.map(measure));
    if (ctx) ctx.letterSpacing = ctx.wordSpacing = '0px';
    this._shift = 0;
    if (this._auto !== 'none') {
      const height = Math.max(1, this._lines.length) * f.size * this.lineHeight;
      if (!this._wrap) {
        if (this._auto !== 'left' && this._w && this.parent) this._shift = this._auto === 'center' ? (this._w - this._tw) / 2 : this._w - this._tw;
        if (this._shift) this.x += this._shift;
        this._w = this._tw;
      }
      this._hgt = height;
    }
    // Letters can lean or hang a little outside their field.
    const pad = f.size * 0.35 + this._paint.strokeWidth;
    this.box = [-pad, -pad, Math.max(this._w, this._tw) + pad, Math.max(this._hgt, this._lines.length * f.size * this.lineHeight) + pad];
    if (this._wrap || f.align === 'left') return;
    // Text wider than its field sticks out on the side it isn't aligned to.
    const extra = Math.max(0, this._tw - this._w);
    this.box[0] -= extra;
  }
  /** @internal */
  paint(ctx: CanvasRenderingContext2D): void {
    if (this._editing) return;
    const f = this._f;
    painter.paint(ctx, { id: '', kind: 'text', x: 0, y: 0, width: this._w, height: this._hgt, rotation: 0, commands: [], ...this._paint,
      text: { ...f, content: this._shown(), wrapWidth: this._wrap ? this._w / (f.scaleX ?? 1) : undefined } } as unknown as RenderVector);
  }
  /** @internal */
  _grow(into: Box, m: Readonly<Mat>): void {
    this._layout();
    growBox(into, [0, 0, this._w, this._hgt], m);
  }
  /** @internal */
  _hit(x: number, y: number): boolean { return x >= 0 && y >= 0 && x <= this._w && y <= this._hgt; }
  /** @internal */
  _pick(x: number, y: number) {
    // Text only takes the mouse when it has a use for it; otherwise it goes to what holds the text.
    return this._input || this._events ? super._pick(x, y) : null;
  }
  /** @internal */
  _render(view: View): void {
    if (this._text || this._f.background || this._f.border) view.picture(this);
  }
  /** A person typed. @internal */
  _typed(text: string): void {
    this.text = text;
    this.dispatchEvent(new Event('change', true));
  }
}
core.text = (data: TextData) => {
  const { paint, ...f } = data.f as { paint?: Record<string, unknown> };
  return new TextField('', { width: data.w })._data({ ...data, f }, { fill: data.color, stroke: '#000000', strokeWidth: 0, ...paint });
};
