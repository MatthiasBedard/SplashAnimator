import type { Mat } from '../movie';
import { CanvasView } from './canvas-view';
import { core } from './core';
import { mul, type DisplayObject } from './display';
import { MovieClip } from './movieclip';

type Ring = number[];
/** Polygons of a symbol's collision layer on its present frame, on the stage. */
function outline(object: DisplayObject): Ring[] | null {
  const hit = object instanceof MovieClip ? object._symbol?.hit : undefined;
  if (!hit) return null;
  let rings: number[][][] = [];
  for (const [frame, polygons] of hit) if (frame <= (object as MovieClip)._frame) rings = polygons;
  const m = object._world();
  return rings.flat().map((ring) => {
    const out: Ring = [];
    for (let i = 0; i < ring.length; i += 2) out.push(m[0] * ring[i] + m[2] * ring[i + 1] + m[4], m[1] * ring[i] + m[3] * ring[i + 1] + m[5]);
    return out;
  });
}
function inside(rings: Ring[], x: number, y: number): boolean {
  let odd = false;
  for (const r of rings)
    for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2)
      if (r[i + 1] > y !== r[j + 1] > y && x < ((r[j] - r[i]) * (y - r[i + 1])) / (r[j + 1] - r[i + 1]) + r[i]) odd = !odd;
  return odd;
}
function cross(a: Ring[], b: Ring[]): boolean {
  for (const p of a)
    for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
      const ax = p[j], ay = p[j + 1], bx = p[i], by = p[i + 1];
      for (const q of b)
        for (let k = 0, l = q.length - 2; k < q.length; l = k, k += 2) {
          const cx = q[l], cy = q[l + 1], dx = q[k], dy = q[k + 1];
          const side = (x1: number, y1: number, x2: number, y2: number, x: number, y: number) => (x2 - x1) * (y - y1) - (y2 - y1) * (x - x1) > 0;
          if (side(ax, ay, bx, by, cx, cy) !== side(ax, ay, bx, by, dx, dy) && side(cx, cy, dx, dy, ax, ay) !== side(cx, cy, dx, dy, bx, by)) return true;
        }
    }
  return false;
}
const SIZE = 48;
let ctx: CanvasRenderingContext2D | undefined;
/**
 * Do two objects touch? Collision layers are compared as outlines; objects without one are
 * painted over each other at a small size to see whether any pixel belongs to both.
 */
core.hooks.shapes = (a: DisplayObject, b: DisplayObject): boolean => {
  const p = outline(a), q = outline(b);
  if (p && q) return cross(p, q) || (!!p[0] && inside(q, p[0][0], p[0][1])) || (!!q[0] && inside(p, q[0][0], q[0][1]));
  const u = a.getBounds(), v = b.getBounds();
  const left = Math.max(u.x, v.x), top = Math.max(u.y, v.y), w = Math.min(u.right, v.right) - left, h = Math.min(u.bottom, v.bottom) - top;
  if (!(w > 0 && h > 0)) return false;
  if (!ctx) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = SIZE;
    ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  }
  const k = Math.min(2, SIZE / Math.max(w, h)), view: Mat = [k, 0, 0, k, -left * k, -top * k];
  ctx.globalCompositeOperation = 'source-over';
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, SIZE, SIZE);
  const paint = (object: DisplayObject, rings: Ring[] | null) => {
    if (rings) {
      ctx!.setTransform(...view);
      ctx!.beginPath();
      for (const r of rings) {
        for (let i = 0; i < r.length; i += 2) ctx!.lineTo(r[i], r[i + 1]);
        ctx!.closePath();
      }
      ctx!.fill('evenodd');
    } else {
      ctx!.setTransform(...mul(view, object._world()));
      new CanvasView(ctx!).draw(object);
    }
  };
  paint(a, p);
  // Keep only what both cover. The second object is painted apart, since it may be many shapes.
  const first = ctx.getImageData(0, 0, SIZE, SIZE).data;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, SIZE, SIZE);
  paint(b, q);
  const second = ctx.getImageData(0, 0, SIZE, SIZE).data;
  for (let i = 3; i < first.length; i += 4) if (first[i] > 100 && second[i] > 100) return true;
  return false;
};
