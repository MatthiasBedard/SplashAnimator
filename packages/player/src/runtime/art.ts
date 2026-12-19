import { fontFamilyForRendering } from '../../../geometry/src/font-family';
import { wrapText } from '../../../geometry/src/text-layout';
import { gradientPaint } from '../../../stage/src/gradient-paint';
import { paintCommands, type RenderVector } from '../../../stage/src/render-data';
import type { ArtData, Box, PaintShape } from '../movie';
import { core } from './core';
import { Drawing, type Picture } from './display';

type Command = RenderVector['commands'][number];
/** Outlines are stored as SVG path text: far smaller than lists of numbers. @internal */
export function readPath(d: string): Command[] {
  const out: Command[] = [];
  const steps = d.match(/[MLCZ][^MLCZ]*/g) ?? [];
  for (const step of steps) {
    const numbers = step.length > 1 ? step.slice(1).split(' ').map(Number) : [];
    out.push([step[0], ...numbers] as Command);
  }
  return out;
}

/** Paints a shape of the movie on a 2D canvas, with the code the editor's stage uses. @internal */
export const painter = {
  /** Set by the rich text module when the movie has text with mixed styles. */
  rich: undefined as Parameters<typeof paintCommands>[4],
  images: [] as (CanvasImageSource | undefined)[],
  paint(ctx: CanvasRenderingContext2D, shape: RenderVector, path?: Path2D): void {
    const image = shape.bitmap ? painter.images[(shape.bitmap as unknown as { i: number }).i] : undefined;
    paintCommands(ctx, shape, wrapText, image, painter.rich, path, fontFamilyForRendering, noBlur, 0, gradientPaint);
  },
};
// Blurs and tints of single shapes are published as filters of their own object.
const noBlur = (() => {}) as unknown as Parameters<typeof paintCommands>[7];

let probe: CanvasRenderingContext2D | null | undefined;
/** A small canvas for measuring text and testing points. @internal */
export function scratch(): CanvasRenderingContext2D | null {
  if (probe === undefined) {
    const canvas = typeof document === 'undefined' ? undefined : document.createElement('canvas');
    if (canvas) canvas.width = canvas.height = 1;
    probe = canvas?.getContext('2d', { willReadFrequently: true }) ?? null;
  }
  return probe;
}
/** Test a point against one shape in the shape's parent coordinates. @internal */
export function shapeHit(s: RenderVector, path: Path2D | undefined, x: number, y: number): boolean {
  const r = (s.rotation * Math.PI) / 180, c = Math.cos(r), n = Math.sin(r), [a, b, u, d] = s.transform ?? [1, 0, 0, 1];
  const m = [c * a - n * b, n * a + c * b, c * u - n * d, n * u + c * d], det = m[0] * m[3] - m[1] * m[2];
  if (!det) return false;
  const px = (m[3] * (x - s.x) - m[2] * (y - s.y)) / det, py = (m[0] * (y - s.y) - m[1] * (x - s.x)) / det;
  const ctx = scratch();
  if (s.kind === 'text' || !ctx || !path) return px >= 0 && py >= 0 && px <= s.width && py <= s.height;
  if (s.fillEnabled !== false && (s.closed || (s.kind !== 'line' && s.kind !== 'path' && s.kind !== 'bezier')) && ctx.isPointInPath(path, px, py, s.fillRule))
    return true;
  if (!s.strokeWidth || s.kind === 'brush') return false;
  ctx.lineWidth = s.strokeWidth;
  return ctx.isPointInStroke(path, px, py);
}

/** A drawing of the movie: unpacked when it is first shown. @internal */
export class Art implements Picture {
  box: Box;
  version = 0;
  solid: number | undefined;
  cache: unknown;
  private shapes: { shape: RenderVector; path?: Path2D }[] | undefined;
  constructor(public data: ArtData & { r?: number }) {
    this.box = data.b;
    this.solid = data.r;
  }
  private list() {
    return (this.shapes ??= this.data.s.map((packed) => {
      const shape = unpack(packed);
      const path = shape.kind === 'text' || typeof Path2D === 'undefined' ? undefined : new Path2D(packed.d);
      return { shape, path };
    }));
  }
  /** Show something else from now on. */
  _replace(data: ArtData): void {
    this.data = data;
    this.box = data.b;
    this.shapes = undefined;
    this.version++;
  }
  paint(ctx: CanvasRenderingContext2D): void {
    for (const { shape, path } of this.list()) painter.paint(ctx, shape, path);
  }
  hit(x: number, y: number): boolean {
    const b = this.box;
    if (x < b[0] || y < b[1] || x > b[2] || y > b[3]) return false;
    if (this.solid !== undefined) return true;
    const list = this.list();
    for (let i = list.length - 1; i >= 0; i--) if (shapeHit(list[i].shape, list[i].path, x, y)) return true;
    return false;
  }
}
/** @internal */
export function unpack(packed: PaintShape): RenderVector {
  const { d, ...shape } = packed;
  return { x: 0, y: 0, width: 0, height: 0, rotation: 0, fill: '#000000', stroke: '#000000', strokeWidth: 0, id: '', ...shape,
    commands: d ? readPath(d) : [] } as unknown as RenderVector;
}

const made: Art[] = [];
/** @internal */
export function art(index: number): Art {
  return (made[index] ??= new Art(core.movie!.art[index]));
}
/** @internal */
export const drawing = (index: number): Drawing => new Drawing(art(index));
core.hooks.reset.push(() => {
  made.length = 0;
});
