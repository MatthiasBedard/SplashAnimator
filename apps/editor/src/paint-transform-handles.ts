import type { Gradient, Point, Vector } from '../../../packages/document/src';
import { worldPoint } from '../../../packages/geometry/src';
import { bitmapHandle } from '../../../packages/geometry/src/bitmap';
import { gradientHandles, type GradientHandle } from '../../../packages/geometry/src/gradient';

const bitmapParts = ['origin', 'x', 'y'] as const;
/** Hit order: the center's own dot wins, then the focal triangle that starts on top of it. */
const gradientParts = ['center', 'focal', 'width', 'size', 'rotate'] as const satisfies readonly GradientHandle[];
type Projection = (point: Point) => Point;
export type PaintTarget = 'gradient' | 'strokeGradient';
type PaintHit =
  | { kind: 'bitmap'; part: (typeof bitmapParts)[number] }
  | { kind: 'gradient'; part: GradientHandle };

/** The gradient the Gradient Transform tool edits: the fill, unless the stroke was chosen. */
export function editedGradient(shape: Vector, target: PaintTarget): Gradient | undefined {
  return target === 'strokeGradient' && shape.kind !== 'text' ? shape.strokeGradient ?? shape.gradient
    : shape.gradient ?? (shape.kind !== 'text' ? shape.strokeGradient : undefined);
}
export function editedGradientKey(shape: Vector, target: PaintTarget): PaintTarget | undefined {
  const gradient = editedGradient(shape, target);
  return !gradient ? undefined : gradient === shape.gradient ? 'gradient' : 'strokeGradient';
}

function projectHandles(shape: Vector, project: Projection, target: PaintTarget) {
  const point = (local: Point) => project(worldPoint(shape, local));
  const { bitmap } = shape;
  const gradient = editedGradient(shape, target);
  const handles = gradient && gradientHandles(gradient);
  return {
    point,
    bitmap: bitmap && bitmapParts.map(part => ({ part, at: point(bitmapHandle(bitmap, part)) })),
    gradient: gradient && handles && {
      kind: gradient.kind,
      parts: gradientParts.flatMap(part => handles[part] ? [{ part, at: point(handles[part]!) }] : []),
      box: handles.box.map(point),
    },
  };
}

export function hitPaintTransformHandle(shape: Vector, project: Projection, cursor: Point, target: PaintTarget = 'gradient'): PaintHit | undefined {
  const handles = projectHandles(shape, project, target);
  const near = (p: Point, radius: number) => Math.hypot(p.x - cursor.x, p.y - cursor.y) < radius;
  for (const handle of handles.bitmap ?? []) {
    if (near(handle.at, 10)) return { kind: 'bitmap', part: handle.part };
  }
  for (const handle of handles.gradient?.parts ?? [])
    if (near(handle.at, handle.part === 'center' ? 4 : 9)) return { kind: 'gradient', part: handle.part };
}

/** Paint in CSS coordinates so skew and reflection affect the guides but never the handles. */
export function drawPaintTransformHandles(ctx: CanvasRenderingContext2D, shape: Vector, project: Projection, target: PaintTarget = 'gradient') {
  const handles = projectHandles(shape, project, target);
  const square = (p: Point, radius: number, fill: string) => {
    ctx.fillStyle = fill;
    ctx.fillRect(p.x - radius, p.y - radius, 2 * radius, 2 * radius);
    ctx.strokeRect(p.x - radius, p.y - radius, 2 * radius, 2 * radius);
  };

  ctx.strokeStyle = '#7251b5';
  ctx.lineWidth = 1;
  if (handles.bitmap) {
    const [a, b, c] = handles.bitmap.map(({ at }) => at);
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.lineTo(b.x + c.x - a.x, b.y + c.y - a.y);
    ctx.lineTo(c.x, c.y);
    ctx.closePath();
    ctx.stroke();
    ctx.setLineDash([]);
    for (const [i, p] of [a, b, c].entries()) {
      square(p, 5, i ? '#e5d9ff' : '#ffffff');
      ctx.fillStyle = '#171b27';
      ctx.font = '11px sans-serif';
      ctx.fillText(['O', 'X', 'Y'][i], p.x + 8, p.y - 8);
    }
  }
  if (!handles.gradient) return;
  const { parts, box, kind } = handles.gradient;
  const at = Object.fromEntries(parts.map(({ part, at }) => [part, at])) as Partial<Record<GradientHandle, Point>>;
  // The paint box: the two end lines of a linear ramp, or the radial ellipse.
  ctx.strokeStyle = '#171b27';
  ctx.lineWidth = 1;
  ctx.setLineDash([]);
  ctx.beginPath();
  if (kind === 'linear') {
    ctx.moveTo(box[0].x, box[0].y);
    ctx.lineTo(box[3].x, box[3].y);
    ctx.moveTo(box[1].x, box[1].y);
    ctx.lineTo(box[2].x, box[2].y);
  } else box.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  ctx.stroke();
  const ring = (p: Point, radius: number, fill: string) => {
    ctx.beginPath();
    ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.stroke();
  };
  const arrow = (p: Point, toward: Point) => {
    const angle = Math.atan2(toward.y - p.y, toward.x - p.x);
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(angle);
    ctx.beginPath();
    ctx.moveTo(-3, 0); ctx.lineTo(3, 0); ctx.lineTo(1, -2); ctx.moveTo(3, 0); ctx.lineTo(1, 2);
    ctx.stroke();
    ctx.restore();
  };
  const center = at.center!;
  // Center: a small circle that moves the gradient.
  ring(center, 4, '#ffffff');
  if (at.focal) {
    // Focal point: an inverted triangle on the gradient axis.
    const f = at.focal;
    ctx.beginPath();
    ctx.moveTo(f.x - 5, f.y - 4);
    ctx.lineTo(f.x + 5, f.y - 4);
    ctx.lineTo(f.x, f.y + 4);
    ctx.closePath();
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.stroke();
  }
  if (at.width) {
    // Width: a square with an arrow along the axis.
    const w = at.width;
    square(w, 5, '#ffffff');
    arrow(w, { x: w.x + w.x - center.x, y: w.y + w.y - center.y });
  }
  if (at.size) {
    // Size: a circle with an outward arrow.
    ring(at.size, 5, '#ffffff');
    arrow(at.size, { x: 2 * at.size.x - center.x, y: 2 * at.size.y - center.y });
  }
  // Rotation: a plain circle.
  if (at.rotate) ring(at.rotate, 5, '#e5d9ff');
}
