import type { Box, Mat } from '../movie';
import { painter } from './art';
import { CanvasView } from './canvas-view';
import { core } from './core';
import { DisplayObject, growBox, type ImageSource, type View } from './display';
import { Point, Rectangle, toCss, toRgb, type Color, type Matrix } from './geom';

/** Pixels you can read and change. Show them with a `Bitmap`. */
export class BitmapData implements ImageSource {
  /** @internal */ version = 1;
  /** @internal */ cache: any;
  smoothing = true;
  /** @internal */ source: any;
  private _ctx: CanvasRenderingContext2D | undefined;
  /** Pixels read for `getPixel` and written by `setPixel`, until the next drawing. */
  private _pixels: ImageData | undefined;
  private _dirty = false;
  private _locked = false;

  /** A number for `fill` is 0xAARRGGBB when the bitmap is transparent, so 0 is empty; a name like 'red' is opaque. */
  constructor(readonly width: number, readonly height: number, transparent = true, fill: Color = transparent ? 0 : 0xffffff) {
    if (!(width > 0 && height > 0)) throw RangeError('A BitmapData needs a width and a height above 0.');
    const alpha = transparent && typeof fill === 'number' ? (fill >>> 24) / 255 : 1;
    if (alpha) this.fillRect(this.rect, fill, alpha);
  }
  /** Wrap a loaded picture; it is only copied when it is changed. @internal */
  static _of(source: CanvasImageSource, width: number, height: number): BitmapData {
    const data = Object.create(BitmapData.prototype) as BitmapData;
    return Object.assign(data, { width, height, version: 1, smoothing: true, source, _dirty: false, _locked: false });
  }
  get rect(): Rectangle { return new Rectangle(0, 0, this.width, this.height); }
  /** Color at a pixel as 0xRRGGBB. */
  getPixel(x: number, y: number): number { return this.getPixel32(x, y) & 0xffffff; }
  /** Color at a pixel as 0xAARRGGBB. */
  getPixel32(x: number, y: number): number {
    x = Math.floor(x);
    y = Math.floor(y);
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return 0;
    const d = this._read().data, at = (y * this.width + x) * 4;
    return ((d[at + 3] << 24) | (d[at] << 16) | (d[at + 1] << 8) | d[at + 2]) >>> 0;
  }
  setPixel(x: number, y: number, color: Color): void { this.setPixel32(x, y, (0xff000000 | toRgb(color)) >>> 0); }
  /** Set a pixel to 0xAARRGGBB. Between `lock()` and `unlock()` many changes cost little. */
  setPixel32(x: number, y: number, argb: number): void {
    x = Math.floor(x);
    y = Math.floor(y);
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    const d = this._read().data, at = (y * this.width + x) * 4;
    d[at] = (argb >> 16) & 255;
    d[at + 1] = (argb >> 8) & 255;
    d[at + 2] = argb & 255;
    d[at + 3] = argb >>> 24;
    this._dirty = true;
    if (!this._locked) this._changed();
  }
  /** All pixels as red, green, blue, alpha bytes. Write them back with `setPixels`. */
  getPixels(): Uint8ClampedArray { return this._read().data.slice(); }
  setPixels(rgba: ArrayLike<number>): void {
    this._read().data.set(rgba);
    this._dirty = true;
    this._changed();
  }
  lock(): void { this._locked = true; }
  unlock(): void {
    this._locked = false;
    this._changed();
  }
  fillRect(rect: { x: number; y: number; width: number; height: number }, color: Color, alpha = 1): void {
    const ctx = this._draw();
    ctx.clearRect(rect.x, rect.y, rect.width, rect.height);
    if (alpha > 0) {
      ctx.fillStyle = toCss(color, alpha);
      ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
    }
    this._changed();
  }
  /** Make every pixel transparent. */
  clear(): void {
    this._draw().clearRect(0, 0, this.width, this.height);
    this._changed();
  }
  /** Draw a display object or another bitmap into this one. */
  draw(source: DisplayObject | BitmapData, matrix?: Matrix | null): void {
    const ctx = this._draw(), m = matrix ?? { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 };
    ctx.save();
    ctx.setTransform(m.a, m.b, m.c, m.d, m.tx, m.ty);
    if (source instanceof BitmapData) ctx.drawImage(source._canvas(), 0, 0);
    else new CanvasView(ctx).draw(source);
    ctx.restore();
    this._changed();
  }
  /** Copy part of another bitmap to a place in this one. */
  copyPixels(source: BitmapData, rect: { x: number; y: number; width: number; height: number }, to: { x: number; y: number }): void {
    this._draw().drawImage(source._canvas(), rect.x, rect.y, rect.width, rect.height, to.x, to.y, rect.width, rect.height);
    this._changed();
  }
  clone(): BitmapData {
    const copy = new BitmapData(this.width, this.height);
    copy.copyPixels(this, this.rect, new Point());
    copy.smoothing = this.smoothing;
    return copy;
  }
  /** @internal */
  _canvas(): CanvasImageSource {
    this._flush();
    if (!this.source) this._draw();
    return this.source;
  }
  private _draw(): CanvasRenderingContext2D {
    if (!this._ctx) {
      const canvas = document.createElement('canvas'), old = this.source;
      canvas.width = this.width;
      canvas.height = this.height;
      this._ctx = canvas.getContext('2d')!;
      if (old) this._ctx.drawImage(old, 0, 0, this.width, this.height);
      this.source = canvas;
    }
    this._flush();
    this._pixels = undefined;
    return this._ctx;
  }
  private _read(): ImageData {
    if (!this._pixels) this._pixels = this._draw().getImageData(0, 0, this.width, this.height);
    return this._pixels;
  }
  private _flush(): void {
    if (!this._dirty || !this._pixels) return;
    this._dirty = false;
    this._ctx!.putImageData(this._pixels, 0, 0);
  }
  private _changed(): void {
    this.version++;
    core.stage?._touch();
  }
}

/** Shows a `BitmapData`. */
export class Bitmap extends DisplayObject {
  private _data: BitmapData | null;
  private _part: Rectangle | null = null;
  constructor(bitmapData: BitmapData | null = null, smoothing?: boolean) {
    super();
    this._data = bitmapData;
    if (bitmapData && smoothing !== undefined) bitmapData.smoothing = smoothing;
  }
  get bitmapData(): BitmapData | null { return this._data; }
  set bitmapData(v: BitmapData | null) { this._data = v; this._touch(); }
  /** False keeps pixel art crisp when it is enlarged. */
  get smoothing(): boolean { return this._data?.smoothing ?? true; }
  set smoothing(v: boolean) {
    if (!this._data || this._data.smoothing === v) return;
    this._data.smoothing = v;
    this._data.version++;
    this._touch();
  }
  /** Show only part of the picture, such as one frame of a sprite sheet. */
  get sourceRect(): Rectangle | null { return this._part; }
  set sourceRect(v: Rectangle | null) { this._part = v; this._touch(); }
  /** @internal */
  _area(): Box {
    const r = this._part ?? this._data;
    return r ? [0, 0, r.width, r.height] : [0, 0, 0, 0];
  }
  /** @internal */ _grow(into: Box, m: Readonly<Mat>): void { if (this._data) growBox(into, this._area(), m); }
  /** @internal */
  _hit(x: number, y: number): boolean {
    const b = this._area();
    return x >= 0 && y >= 0 && x < b[2] && y < b[3];
  }
  /** @internal */
  _render(view: View): void {
    const data = this._data, r = this._part;
    if (!data) return;
    data._canvas();
    if (r) view.image(data, r.x, r.y, r.width, r.height, 0, 0, r.width, r.height);
    else view.image(data, 0, 0, data.width, data.height, 0, 0, data.width, data.height);
  }
}

const made: BitmapData[] = [];
/** A bitmap of the movie by its number. @internal */
export function movieBitmap(index: number): BitmapData {
  const { w, h } = core.movie!.bitmaps[index];
  return (made[index] ??= BitmapData._of(painter.images[index]!, w, h));
}
core.hooks.reset.push(() => {
  made.length = 0;
});
