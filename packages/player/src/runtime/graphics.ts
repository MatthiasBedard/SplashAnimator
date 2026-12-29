import type { Box, Mat } from '../movie';
import { scratch } from './art';
import type { BitmapData } from './bitmap';
import { core } from './core';
import { DisplayObject, emptyBox, growBox, type Picture, type View } from './display';
import { Matrix, toCss, toRgb, type Color, type PointLike } from './geom';

type Run = {
  path: Path2D;
  fill: string | CanvasGradient | CanvasPattern | null;
  line: { width: number; style: string; cap: CanvasLineCap; join: CanvasLineJoin; miter: number } | null;
};
type Plain = [x: number, y: number, w: number, h: number, rgb: number, alpha: number];

/**
 * Draws with code: set a fill or line, then draw.
 * `sprite.graphics.beginFill('#f00').drawCircle(0, 0, 20).endFill();`
 */
export class Graphics implements Picture {
  /** @internal */ box: Box = emptyBox();
  /** @internal */ version = 0;
  /** @internal */ cache: unknown;
  private runs: Run[] = [];
  /** Only solid rectangles so far: drawn without a texture. */
  private plain: Plain[] | null = [];
  private run: Run | undefined;
  private fill: Run['fill'] = null;
  private flat: [number, number] | null = null;
  private line: Run['line'] = null;
  private at: [number, number] = [0, 0];
  /** @internal */
  constructor(private owner: DisplayObject) {}

  /** Remove everything drawn. */
  clear(): this {
    this.runs = [];
    this.plain = [];
    this.run = undefined;
    this.fill = this.flat = this.line = null;
    this.box = emptyBox();
    this.at = [0, 0];
    return this.changed();
  }
  beginFill(color: Color, alpha = 1): this {
    this.flat = [toRgb(color), alpha];
    return this.style(toCss(color, alpha), this.line);
  }
  /**
   * Fill with a gradient. `ratios` run from 0 to 255. Without a matrix the gradient runs over
   * 100 pixels from the origin; make other matrices with `Graphics.gradientBox`.
   */
  beginGradientFill(type: 'linear' | 'radial', colors: Color[], alphas?: number[] | null, ratios?: number[] | null, matrix?: Matrix): this {
    const ctx = scratch();
    if (!ctx) return this;
    const m = matrix ?? Graphics.gradientBox(100, 100);
    // ActionScript's gradient square runs from -819.2 to 819.2.
    const at = (x: number, y: number) => [m.a * x + m.c * y + m.tx, m.b * x + m.d * y + m.ty] as const;
    const [cx, cy] = at(0, 0), [x1, y1] = at(-819.2, 0), [x2, y2] = at(819.2, 0);
    const gradient = type === 'radial' ? ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.hypot(x2 - cx, y2 - cy))
      : ctx.createLinearGradient(x1, y1, x2, y2);
    colors.forEach((color, i) => gradient.addColorStop(ratios ? ratios[i] / 255 : i / Math.max(1, colors.length - 1), toCss(color, alphas?.[i] ?? 1)));
    this.flat = null;
    return this.style(gradient, this.line);
  }
  /** A matrix that fits a gradient to an area. `rotation` is in degrees. */
  static gradientBox(width: number, height: number, rotation = 0, x = 0, y = 0): Matrix {
    return new Matrix(width / 1638.4, 0, 0, height / 1638.4).rotate((rotation * Math.PI) / 180).translate(x + width / 2, y + height / 2);
  }
  beginBitmapFill(bitmap: BitmapData, matrix?: Matrix | null, repeat = true): this {
    const pattern = scratch()?.createPattern(bitmap._canvas(), repeat ? 'repeat' : 'no-repeat') ?? null;
    if (matrix) pattern?.setTransform(new DOMMatrix([matrix.a, matrix.b, matrix.c, matrix.d, matrix.tx, matrix.ty]));
    this.flat = null;
    return this.style(pattern, this.line);
  }
  endFill(): this {
    this.flat = null;
    return this.style(null, this.line);
  }
  /** Outline what follows. Call it with no width to stop. */
  lineStyle(width?: number | null, color: Color = 0, alpha = 1, caps: CanvasLineCap = 'round', joints: CanvasLineJoin = 'round', miterLimit = 3): this {
    return this.style(this.fill, width === undefined || width === null ? null
      : { width: Math.max(width, 0.05) || 1, style: toCss(color, alpha), cap: caps, join: joints, miter: miterLimit });
  }
  moveTo(x: number, y: number): this {
    this.path().moveTo(x, y);
    this.at = [x, y];
    return this;
  }
  lineTo(x: number, y: number): this {
    const path = this.path();
    this.grow(...this.at, x, y);
    path.lineTo(x, y);
    this.at = [x, y];
    return this.changed();
  }
  /** A curve with one control point. */
  curveTo(controlX: number, controlY: number, x: number, y: number): this {
    const path = this.path(), [px, py] = this.at;
    // The curve's furthest point on each axis.
    const peak = (p: number, c: number, q: number) => {
      const t = (p - c) / (p - 2 * c + q);
      return t > 0 && t < 1 ? (1 - t) * (1 - t) * p + 2 * t * (1 - t) * c + t * t * q : p;
    };
    this.grow(px, py, x, y, peak(px, controlX, x), peak(py, controlY, y));
    path.quadraticCurveTo(controlX, controlY, x, y);
    this.at = [x, y];
    return this.changed();
  }
  /** A curve with two control points. */
  cubicCurveTo(c1x: number, c1y: number, c2x: number, c2y: number, x: number, y: number): this {
    const path = this.path();
    this.grow(...this.at, c1x, c1y, c2x, c2y, x, y);
    path.bezierCurveTo(c1x, c1y, c2x, c2y, x, y);
    this.at = [x, y];
    return this.changed();
  }
  drawRect(x: number, y: number, width: number, height: number): this {
    if (this.plain && this.flat && !this.line) {
      this.plain.push([x, y, width, height, ...this.flat]);
      this.grow(x, y, x + width, y + height);
      return this.changed();
    }
    this.path().rect(x, y, width, height);
    this.grow(x, y, x + width, y + height);
    return this.changed();
  }
  /** `radius` rounds the corners. ActionScript's ellipse size is twice the radius. */
  drawRoundRect(x: number, y: number, width: number, height: number, radius: number): this {
    this.path().roundRect(x, y, width, height, Math.min(radius, width / 2, height / 2));
    this.grow(x, y, x + width, y + height);
    return this.changed();
  }
  drawCircle(x: number, y: number, radius: number): this {
    return this.drawEllipse(x - radius, y - radius, radius * 2, radius * 2);
  }
  drawEllipse(x: number, y: number, width: number, height: number): this {
    const path = this.path();
    path.moveTo(x + width, y + height / 2);
    path.ellipse(x + width / 2, y + height / 2, width / 2, height / 2, 0, 0, Math.PI * 2);
    path.closePath();
    this.grow(x, y, x + width, y + height);
    return this.changed();
  }
  /** Part of a circle's outline, or a slice of it when `slice` is set. Angles are in degrees. */
  drawArc(x: number, y: number, radius: number, from: number, to: number, slice = false): this {
    const path = this.path(), a = (from * Math.PI) / 180;
    if (slice) path.moveTo(x, y);
    else path.moveTo(x + Math.cos(a) * radius, y + Math.sin(a) * radius);
    path.arc(x, y, radius, a, (to * Math.PI) / 180, to < from);
    if (slice) path.closePath();
    this.grow(x - radius, y - radius, x + radius, y + radius);
    return this.changed();
  }
  /** A closed shape through points. */
  drawPolygon(points: PointLike[]): this {
    if (points.length < 2) return this;
    const path = this.path();
    points.forEach((p, i) => (i ? path.lineTo(p.x, p.y) : path.moveTo(p.x, p.y)));
    path.closePath();
    this.grow(...points.flatMap((p) => [p.x, p.y]));
    return this.changed();
  }
  /** A star, or an even polygon when `inner` is left out. */
  drawStar(x: number, y: number, points: number, outer: number, inner?: number, rotation = -90): this {
    const count = inner === undefined ? points : points * 2;
    return this.drawPolygon(Array.from({ length: count }, (_, i) => {
      const r = inner !== undefined && i % 2 ? inner : outer, a = ((rotation + (i * 360) / count) * Math.PI) / 180;
      return { x: x + Math.cos(a) * r, y: y + Math.sin(a) * r };
    }));
  }
  /** Draw an outline written as SVG path text. */
  drawPath(svg: string, bounds: { x: number; y: number; width: number; height: number }): this {
    this.path().addPath(new Path2D(svg));
    this.grow(bounds.x, bounds.y, bounds.x + bounds.width, bounds.y + bounds.height);
    return this.changed();
  }

  /** @internal */
  paint(ctx: CanvasRenderingContext2D): void {
    for (const { path, fill, line } of this.runs) {
      if (fill) {
        ctx.fillStyle = fill;
        ctx.fill(path, 'evenodd');
      }
      if (line) {
        ctx.lineWidth = line.width;
        ctx.strokeStyle = line.style;
        ctx.lineCap = line.cap;
        ctx.lineJoin = line.join;
        ctx.miterLimit = line.miter;
        ctx.stroke(path);
      }
    }
  }
  /** @internal */
  _grow(into: Box, m: Readonly<Mat>): void {
    if (this.box[0] <= this.box[2]) growBox(into, this.box, m);
  }
  /** @internal */
  _hit(x: number, y: number): boolean {
    const b = this.box;
    if (x < b[0] || y < b[1] || x > b[2] || y > b[3]) return false;
    if (this.plain) return this.plain.some(([px, py, w, h]) => x >= px && y >= py && x <= px + w && y <= py + h);
    const ctx = scratch();
    if (!ctx) return true;
    return this.runs.some(({ path, fill, line }) => {
      if (fill && ctx.isPointInPath(path, x, y, 'evenodd')) return true;
      if (line) ctx.lineWidth = line.width;
      return !!line && ctx.isPointInStroke(path, x, y);
    });
  }
  /** @internal */
  _render(view: View): void {
    if (this.box[0] > this.box[2]) return;
    if (this.plain) for (const r of this.plain) view.rect(...r);
    else view.picture(this);
  }
  private style(fill: Run['fill'], line: Run['line']): this {
    this.fill = fill;
    this.line = line;
    this.run = undefined;
    return this;
  }
  private path(): Path2D {
    if (this.plain) {
      // Something other than plain rectangles: turn those into paths too.
      for (const [x, y, w, h, rgb, alpha] of this.plain) {
        const path = new Path2D();
        path.rect(x, y, w, h);
        this.runs.push({ path, fill: toCss(rgb, alpha), line: null });
      }
      this.plain = null;
    }
    if (!this.run) {
      this.run = { path: new Path2D(), fill: this.fill, line: this.line };
      this.run.path.moveTo(...this.at);
      this.runs.push(this.run);
    }
    return this.run.path;
  }
  private grow(...points: number[]): void {
    const b = this.box, pad = (this.line?.width ?? 0) / 2;
    for (let i = 0; i < points.length; i += 2) {
      b[0] = Math.min(b[0], points[i] - pad);
      b[1] = Math.min(b[1], points[i + 1] - pad);
      b[2] = Math.max(b[2], points[i] + pad);
      b[3] = Math.max(b[3], points[i + 1] + pad);
    }
  }
  private changed(): this {
    this.version++;
    this.owner._touch();
    return this;
  }
}
core.graphics = (owner: DisplayObject) => new Graphics(owner);

/** The lightest object to draw into: no children and no mouse events. */
export class Shape extends DisplayObject {
  readonly graphics: Graphics = new Graphics(this);
  /** @internal */ _grow(into: Box, m: Readonly<Mat>): void { this.graphics._grow(into, m); }
  /** @internal */ _hit(x: number, y: number): boolean { return this.graphics._hit(x, y); }
  /** @internal */ _render(view: View): void { this.graphics._render(view); }
}
