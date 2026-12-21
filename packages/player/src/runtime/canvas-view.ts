import type { Box, Mat } from '../movie';
import { mul, type DisplayObject, type ImageSource, type Picture, type View } from './display';
import { toCss } from './geom';
import type { Renderer, Stage } from './stage';

/**
 * Draws with the 2D canvas: `BitmapData.draw`, and the whole stage on the rare device without
 * WebGL 2. Filters are left out here.
 * @internal
 */
export class CanvasView implements View {
  private alpha = 1;
  private ct: number[] | null = null;
  objects = 0;
  constructor(private ctx: CanvasRenderingContext2D) {}

  /** Draw an object's contents at the context's present transform, as `BitmapData.draw` does. */
  draw(node: DisplayObject): void {
    node._render(this);
  }
  child(node: DisplayObject): void {
    if (node._visible && !node._masks) this.node(node);
  }
  private node(node: DisplayObject): void {
    if (node._alpha <= 0) return;
    const { ctx, alpha, ct } = this, m = node._seen();
    ctx.save();
    ctx.transform(m[0], m[1], m[2], m[3], m[4], m[5]);
    if (node._mask) {
      const world = node._world(), mask = node._mask._world();
      const paint = () => { this.alpha = alpha * node._alpha; node._render(this); };
      this.through(paint, () => {
        this.ctx.transform(...invertFrom(world, mask));
        node._mask!._render(this);
      });
    } else {
      this.alpha = alpha * node._alpha;
      if (node._ct) this.ct = combine(ct, node._ct);
      const mode = node._blend && blends[node._blend];
      if (mode) this.group(() => node._render(this), mode);
      else node._render(this);
    }
    this.alpha = alpha;
    this.ct = ct;
    ctx.restore();
  }
  /** Paint on a layer of its own and put that on the canvas. */
  private group(paint: () => void, mode: GlobalCompositeOperation): void {
    const main = this.ctx, { canvas } = main, alpha = this.alpha;
    const layer = document.createElement('canvas');
    layer.width = canvas.width;
    layer.height = canvas.height;
    this.ctx = layer.getContext('2d')!;
    this.ctx.setTransform(main.getTransform());
    this.alpha = 1;
    paint();
    this.ctx = main;
    this.alpha = alpha;
    main.save();
    main.setTransform(1, 0, 0, 1, 0, 0);
    main.globalAlpha = alpha;
    main.globalCompositeOperation = mode;
    main.drawImage(layer, 0, 0);
    main.restore();
  }
  private through(paint: () => void, mask: () => void): void {
    this.group(() => {
      paint();
      this.group(mask, 'destination-in');
    }, 'source-over');
  }
  masked(content: () => void, masks: DisplayObject[], paint?: () => void): void {
    this.through(content, paint ?? (() => {
      for (const mask of masks) if (mask._visible) this.node(mask);
    }));
  }
  picture(p: Picture): void {
    this.objects++;
    this.tinted(p.box, (ctx) => p.paint(ctx, 1));
  }
  image(image: ImageSource, sx: number, sy: number, sw: number, sh: number, x: number, y: number, w: number, h: number): void {
    this.objects++;
    this.tinted([x, y, x + w, y + h], (ctx) => {
      ctx.imageSmoothingEnabled = image.smoothing !== false;
      ctx.drawImage(image.source as CanvasImageSource, sx, sy, sw, sh, x, y, w, h);
    });
  }
  rect(x: number, y: number, w: number, h: number, rgb: number, alpha: number): void {
    this.objects++;
    this.tinted([x, y, x + w, y + h], (ctx) => {
      ctx.fillStyle = toCss(rgb, alpha);
      ctx.fillRect(x, y, w, h);
    });
  }
  save(a: number, b: number, c: number, d: number, x: number, y: number, alpha: number): void {
    this.ctx.save();
    this.ctx.transform(a, b, c, d, x, y);
    this.kept.push(this.alpha);
    this.alpha *= alpha;
  }
  restore(): void {
    this.ctx.restore();
    this.alpha = this.kept.pop()!;
  }
  private kept: number[] = [];
  /** Paint with the colors changed: multiplied, then mixed toward the offset color. */
  private tinted(box: Box, paint: (ctx: CanvasRenderingContext2D) => void): void {
    const { ctx, ct } = this;
    if (!ct) {
      ctx.save();
      ctx.globalAlpha = this.alpha;
      paint(ctx);
      ctx.restore();
      return;
    }
    this.group(() => {
      paint(this.ctx);
      const pad = 2, over = (mode: GlobalCompositeOperation, [r, g, b]: number[]) => {
        this.ctx.globalCompositeOperation = mode;
        this.ctx.fillStyle = `rgb(${r * 255} ${g * 255} ${b * 255})`;
        this.ctx.fillRect(box[0] - pad, box[1] - pad, box[2] - box[0] + pad * 2, box[3] - box[1] + pad * 2);
      };
      const copy = document.createElement('canvas');
      copy.width = this.ctx.canvas.width;
      copy.height = this.ctx.canvas.height;
      copy.getContext('2d')!.drawImage(this.ctx.canvas, 0, 0);
      over('multiply', ct.slice(0, 3));
      over('lighter', ct.slice(4, 7).map((v) => Math.max(0, v)));
      // Those fills also covered the empty parts: keep the artwork's shape.
      this.ctx.setTransform(1, 0, 0, 1, 0, 0);
      this.ctx.globalCompositeOperation = 'destination-in';
      this.ctx.drawImage(copy, 0, 0);
    }, 'source-over');
  }
}
const blends: Record<string, GlobalCompositeOperation> = {
  layer: 'source-over', multiply: 'multiply', screen: 'screen', 'linear-dodge': 'lighter', lighten: 'lighten', darken: 'darken',
  difference: 'difference', erase: 'destination-out', alpha: 'destination-in', overlay: 'overlay', 'hard-light': 'hard-light',
  'soft-light': 'soft-light', 'color-burn': 'color-burn', 'color-dodge': 'color-dodge', exclusion: 'exclusion', hue: 'hue',
  saturation: 'saturation', color: 'color', luminosity: 'luminosity',
};
function combine(outer: number[] | null, inner: number[]): number[] {
  return outer ? inner.map((v, i) => (i < 4 ? v * outer[i] : v * outer[i - 4] + outer[i])) : inner;
}
/** `to` seen from `from`. */
function invertFrom(from: Mat, to: Mat): Mat {
  const [a, b, c, d, x, y] = from, det = a * d - b * c || 1;
  return mul([d / det, -b / det, -c / det, a / det, (c * y - d * x) / det, (b * x - a * y) / det], to);
}

/** The stage without WebGL. @internal */
export class CanvasRenderer implements Renderer {
  readonly stats = { draws: 0, objects: 0, textures: 0 };
  private ctx: CanvasRenderingContext2D;
  constructor(canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d', { alpha: false })!;
  }
  render(stage: Stage, view: Mat, background: number): void {
    const { ctx } = this, draw = new CanvasView(ctx);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = toCss(background);
    ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.setTransform(...view);
    stage._render(draw);
    this.stats.draws = this.stats.objects = draw.objects;
  }
  resize(): void {}
  dispose(): void {}
}
