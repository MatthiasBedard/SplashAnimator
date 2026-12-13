import { insertKey, keyAt, type Layer } from '../../../packages/document/src';
import {
  cameraTweenFields,
  sampleSpatial,
  type Camera,
} from '../../../packages/document/src/camera';
import type { cameraRenderer } from '../../../packages/stage/src/camera-render';

type Position = Pick<Camera, 'x' | 'y' | 'z'>;
const axes = ['x', 'y', 'z'] as const;

// Preview an edit with the same curve split as the eventual timeline key.
function draftKeys(layer: Layer, frame: number, camera: Camera) {
  const copy = { ...layer, keys: layer.keys.map((key) => ({ ...key })) };
  insertKey(copy, frame);
  const key = keyAt(copy, frame);
  key.spatial = { interpolate: true, ...key.spatial, camera };
  return copy.keys;
}

export function cameraPath(
  layer: Layer,
  draft?: { frame: number; camera: Camera },
  editable = false,
) {
  const keys = draft ? draftKeys(layer, draft.frame, draft.camera) : layer.keys;
  const dots: Position[] = [];
  const lines: Position[][] = [];
  const spans: { start: number; fraction: number }[] = [];
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i],
      timing = key.spatial,
      start = timing?.camera;
    if (key.endOfLayer || !start) continue;
    dots.push(start);
    const next = keys[i + 1],
      end = next?.spatial?.camera;
    if (!timing.interpolate || !end || next.endOfLayer) continue;

    const enabled = cameraTweenFields(timing);
    const curve = timing.cameraCurve;
    const moving = axes.filter(
      (axis) =>
        enabled.includes(axis) &&
        (start[axis] !== end[axis] || curve?.out[axis] || curve?.in[axis]),
    );
    if (!moving.length) continue;
    // End a held channel at the last actual frame before its jump.
    const jump = axes.some((axis) => !enabled.includes(axis) && start[axis] !== end[axis]);
    const duration = next.frame - key.frame - Number(jump);
    if (!duration) continue;
    const segment = [key, next];
    const points: Position[] = [start];
    // Common monotone easing stays on the straight segment. Only curved or
    // overshooting motion needs extra samples, bounded for long timelines.
    if (
      curve ||
      (editable && timing.ease && timing.ease !== 'linear') ||
      typeof timing.ease === 'object' ||
      moving.some((axis) => timing.cameraEases?.[axis])
    ) {
      // Editing needs a smooth path and uniformly spaced times even on short tweens.
      const steps = Math.min(editable ? Math.max(48, duration) : duration, 128);
      for (let j = 1; j < steps; j++) {
        const offset = (j * duration) / steps;
        const frame = key.frame + (editable ? offset : Math.round(offset));
        const { x, y, z } = sampleSpatial(segment, frame).camera!;
        points.push({ x, y, z });
      }
    }
    points.push(jump ? sampleSpatial(segment, next.frame - 1).camera! : end);
    if (editable) spans.push({ start: key.frame, fraction: duration / (next.frame - key.frame) });
    lines.push(points);
  }
  return { lines, dots, spans };
}

export type PathEdge = {
  start: number;
  a: [number, number];
  b: [number, number];
  z0: number;
  z1: number;
  t0: number;
  t1: number;
};

export function drawCameraPath(
  ctx: CanvasRenderingContext2D,
  lens: ReturnType<typeof cameraRenderer>,
  path: ReturnType<typeof cameraPath>,
  width: number,
  height: number,
  selected?: number,
) {
  const scale = 1 / ctx.getTransform().a;
  const view = (p: Position) => lens.view(width / 2 + p.x, height / 2 + p.y, p.z - lens.home);
  const near = lens.c.near;
  const edges: PathEdge[] = [];
  const line = new Path2D(),
    active = new Path2D(),
    dots = new Path2D();
  for (const [index, segment] of path.lines.entries()) {
    const span = path.spans[index];
    const stroke = selected !== undefined && span?.start === selected ? active : line;
    let a = view(segment[0]);
    let at = a[2] >= near ? lens.screen(a) : undefined;
    if (at) stroke.moveTo(...at);
    for (let i = 1; i < segment.length; i++) {
      const b = view(segment[i]);
      let end = b[2] >= near ? lens.screen(b) : undefined;
      let from = 0,
        to = 1;
      // Clip the hit area and its time interval along with the visible stroke.
      if (!!at !== !!end) {
        const t = (near - a[2]) / (b[2] - a[2]);
        const edge = lens.screen([a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1]), near]);
        if (!at) {
          at = edge;
          from = t;
          stroke.moveTo(...at);
        } else {
          end = edge;
          to = t;
        }
      }
      if (at && end) {
        stroke.lineTo(...end);
        if (span && selected !== undefined) {
          const step = span.fraction / (segment.length - 1);
          edges.push({
            start: span.start,
            a: at,
            b: end,
            z0: Math.max(near, a[2]),
            z1: Math.max(near, b[2]),
            t0: (i - 1 + from) * step,
            t1: (i - 1 + to) * step,
          });
        }
      }
      at = b[2] >= near ? end : undefined;
      a = b;
    }
  }
  const radius = 4 * scale;
  for (const point of path.dots) {
    const p = view(point);
    if (p[2] < near) continue;
    const [x, y] = lens.screen(p);
    dots.moveTo(x + radius, y);
    dots.arc(x, y, radius, 0, Math.PI * 2);
  }
  ctx.save();
  ctx.lineJoin = ctx.lineCap = 'round';
  ctx.strokeStyle = '#102637';
  ctx.lineWidth = 4 * scale;
  ctx.stroke(line);
  ctx.strokeStyle = '#56dcff';
  ctx.lineWidth = 2 * scale;
  ctx.stroke(line);
  if (selected !== undefined) {
    ctx.strokeStyle = '#102637';
    ctx.lineWidth = 5 * scale;
    ctx.stroke(active);
    ctx.strokeStyle = '#ffe18a';
    ctx.lineWidth = 3 * scale;
    ctx.stroke(active);
    ctx.lineWidth = 2 * scale;
  }
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#102637';
  ctx.fill(dots);
  ctx.stroke(dots);
  ctx.restore();
  return edges;
}
