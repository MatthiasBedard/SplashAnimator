/** A position or vector. */
export class Point {
  constructor(public x = 0, public y = 0) {}
  /** Distance from 0, 0. */
  get length(): number {
    return Math.hypot(this.x, this.y);
  }
  /** Direction in degrees, clockwise from the right. */
  get angle(): number {
    return (Math.atan2(this.y, this.x) * 180) / Math.PI;
  }
  add(p: PointLike): Point {
    return new Point(this.x + p.x, this.y + p.y);
  }
  subtract(p: PointLike): Point {
    return new Point(this.x - p.x, this.y - p.y);
  }
  scale(by: number): Point {
    return new Point(this.x * by, this.y * by);
  }
  dot(p: PointLike): number {
    return this.x * p.x + this.y * p.y;
  }
  /** Scale this point to the given length. */
  normalize(length = 1): this {
    const now = this.length;
    if (now) {
      this.x *= length / now;
      this.y *= length / now;
    }
    return this;
  }
  offset(dx: number, dy: number): this {
    this.x += dx;
    this.y += dy;
    return this;
  }
  setTo(x: number, y: number): this {
    this.x = x;
    this.y = y;
    return this;
  }
  equals(p: PointLike): boolean {
    return this.x === p.x && this.y === p.y;
  }
  clone(): Point {
    return new Point(this.x, this.y);
  }
  toString(): string {
    return `(x=${this.x}, y=${this.y})`;
  }
  static distance(a: PointLike, b: PointLike): number {
    return Math.hypot(a.x - b.x, a.y - b.y);
  }
  /** A point between two others: `f` 1 gives `a`, 0 gives `b`. */
  static interpolate(a: PointLike, b: PointLike, f: number): Point {
    return new Point(b.x + (a.x - b.x) * f, b.y + (a.y - b.y) * f);
  }
  /** A point from a length and an angle in radians. */
  static polar(length: number, angle: number): Point {
    return new Point(length * Math.cos(angle), length * Math.sin(angle));
  }
}
export interface PointLike {
  x: number;
  y: number;
}

/** An area: its top-left corner and size. */
export class Rectangle {
  constructor(public x = 0, public y = 0, public width = 0, public height = 0) {}
  get left(): number { return this.x; }
  set left(v: number) { this.width += this.x - v; this.x = v; }
  get right(): number { return this.x + this.width; }
  set right(v: number) { this.width = v - this.x; }
  get top(): number { return this.y; }
  set top(v: number) { this.height += this.y - v; this.y = v; }
  get bottom(): number { return this.y + this.height; }
  set bottom(v: number) { this.height = v - this.y; }
  get centerX(): number { return this.x + this.width / 2; }
  get centerY(): number { return this.y + this.height / 2; }
  contains(x: number, y: number): boolean {
    return x >= this.x && y >= this.y && x < this.x + this.width && y < this.y + this.height;
  }
  containsPoint(p: PointLike): boolean {
    return this.contains(p.x, p.y);
  }
  intersects(r: Rectangle): boolean {
    return this.x < r.x + r.width && r.x < this.x + this.width && this.y < r.y + r.height && r.y < this.y + this.height;
  }
  /** The shared area, empty when there is none. */
  intersection(r: Rectangle): Rectangle {
    const x = Math.max(this.x, r.x), y = Math.max(this.y, r.y);
    const w = Math.min(this.right, r.right) - x, h = Math.min(this.bottom, r.bottom) - y;
    return w > 0 && h > 0 ? new Rectangle(x, y, w, h) : new Rectangle();
  }
  union(r: Rectangle): Rectangle {
    if (this.isEmpty()) return r.clone();
    if (r.isEmpty()) return this.clone();
    const x = Math.min(this.x, r.x), y = Math.min(this.y, r.y);
    return new Rectangle(x, y, Math.max(this.right, r.right) - x, Math.max(this.bottom, r.bottom) - y);
  }
  inflate(dx: number, dy: number): this {
    this.x -= dx;
    this.y -= dy;
    this.width += 2 * dx;
    this.height += 2 * dy;
    return this;
  }
  offset(dx: number, dy: number): this {
    this.x += dx;
    this.y += dy;
    return this;
  }
  isEmpty(): boolean {
    return this.width <= 0 || this.height <= 0;
  }
  clone(): Rectangle {
    return new Rectangle(this.x, this.y, this.width, this.height);
  }
}

const RAD = Math.PI / 180;
/** A 2D transform: x' = a*x + c*y + tx, y' = b*x + d*y + ty. */
export class Matrix {
  constructor(public a = 1, public b = 0, public c = 0, public d = 1, public tx = 0, public ty = 0) {}
  identity(): this {
    return this.setTo(1, 0, 0, 1, 0, 0);
  }
  setTo(a: number, b: number, c: number, d: number, tx: number, ty: number): this {
    this.a = a; this.b = b; this.c = c; this.d = d; this.tx = tx; this.ty = ty;
    return this;
  }
  clone(): Matrix {
    return new Matrix(this.a, this.b, this.c, this.d, this.tx, this.ty);
  }
  /** Apply another matrix after this one. */
  concat(m: Matrix): this {
    const { a, b, c, d, tx, ty } = this;
    return this.setTo(
      m.a * a + m.c * b, m.b * a + m.d * b, m.a * c + m.c * d, m.b * c + m.d * d,
      m.a * tx + m.c * ty + m.tx, m.b * tx + m.d * ty + m.ty,
    );
  }
  translate(dx: number, dy: number): this {
    this.tx += dx;
    this.ty += dy;
    return this;
  }
  scale(sx: number, sy = sx): this {
    return this.concat(new Matrix(sx, 0, 0, sy));
  }
  /** Rotate by an angle in radians. */
  rotate(angle: number): this {
    const c = Math.cos(angle), s = Math.sin(angle);
    return this.concat(new Matrix(c, s, -s, c));
  }
  invert(): this {
    const { a, b, c, d, tx, ty } = this, det = a * d - b * c;
    if (!det) return this.setTo(0, 0, 0, 0, 0, 0);
    return this.setTo(d / det, -b / det, -c / det, a / det, (c * ty - d * tx) / det, (b * tx - a * ty) / det);
  }
  transformPoint(p: PointLike): Point {
    return new Point(this.a * p.x + this.c * p.y + this.tx, this.b * p.x + this.d * p.y + this.ty);
  }
}

/** Multiplies and offsets colors: new = old * multiplier + offset (0–255). */
export class ColorTransform {
  constructor(
    public redMultiplier = 1, public greenMultiplier = 1, public blueMultiplier = 1, public alphaMultiplier = 1,
    public redOffset = 0, public greenOffset = 0, public blueOffset = 0, public alphaOffset = 0,
  ) {}
  /** One flat color. Setting it replaces the object's own colors. */
  get color(): number {
    return (this.redOffset << 16) | (this.greenOffset << 8) | this.blueOffset;
  }
  set color(value: number | string) {
    const rgb = toRgb(value);
    this.redMultiplier = this.greenMultiplier = this.blueMultiplier = 0;
    this.redOffset = rgb >> 16;
    this.greenOffset = (rgb >> 8) & 255;
    this.blueOffset = rgb & 255;
  }
  /** Mix toward a color: amount 0 changes nothing, 1 is the flat color. */
  static tint(color: number | string, amount = 1): ColorTransform {
    const rgb = toRgb(color), keep = 1 - amount;
    return new ColorTransform(keep, keep, keep, 1, (rgb >> 16) * amount, ((rgb >> 8) & 255) * amount, (rgb & 255) * amount);
  }
}

/** A color as a number (0xff8800) or as CSS text ('#f80', '#ff8800', 'orange'). */
export type Color = number | string;
/** @internal */
export function toRgb(color: Color): number {
  if (typeof color === 'number') return color & 0xffffff;
  const hex = /^#?([0-9a-f]{3,8})$/i.exec(color)?.[1];
  if (hex) return parseInt(hex.length < 6 ? hex.replace(/./g, '$&$&').slice(0, 6) : hex.slice(0, 6), 16);
  let rgb = named.get(color);
  if (rgb === undefined) {
    names ??= document.createElement('canvas').getContext('2d')!;
    names.fillStyle = '#010203';
    names.fillStyle = color;
    const css = String(names.fillStyle);
    if (css === '#010203') throw TypeError(`"${color}" is not a color.`);
    named.set(color, (rgb = css[0] === '#' ? parseInt(css.slice(1, 7), 16) : (css.match(/\d+/g) ?? []).slice(0, 3).reduce((n, v) => n * 256 + +v, 0)));
  }
  return rgb;
}
const named = new Map<string, number>();
let names: CanvasRenderingContext2D | undefined;
/** CSS color text for a color and an alpha. @internal */
export function toCss(color: Color, alpha = 1): string {
  if (typeof color === 'string' && alpha === 1 && /^#(.{6}|.{8})$/.test(color)) return color;
  const rgb = toRgb(color), hex = '#' + rgb.toString(16).padStart(6, '0');
  return alpha >= 1 ? hex : hex + Math.round(Math.max(0, alpha) * 255).toString(16).padStart(2, '0');
}
/** @internal */
export { RAD };

/** Keep a number between two limits. */
export function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}
/** A value between `a` and `b`: t 0 gives `a`, 1 gives `b`. */
export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}
/** Direction in degrees from one point to another, ready for `rotation`. */
export function angleTo(from: PointLike, to: PointLike): number {
  return Math.atan2(to.y - from.y, to.x - from.x) / RAD;
}
/** Distance between two points or display objects. */
export function distance(a: PointLike, b: PointLike): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}
