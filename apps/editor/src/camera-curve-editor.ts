import type { Layer } from '../../../packages/document/src';
import {
  cameraTweenFields,
  type CameraCurve,
  type CameraPoint,
} from '../../../packages/document/src/camera';
import { evaluatedMotionProgress } from '../../../packages/document/src/motion-ease';
import type { PathEdge } from './camera-path';
import type { cameraRenderer } from '../../../packages/stage/src/camera-render';

type Lens = ReturnType<typeof cameraRenderer>;
type XY = [number, number];
export type CurveEdit = {
  layerId: string;
  revision: number;
  frame: number;
  projectId: string;
  start: number;
  end: number;
  curve?: CameraCurve;
};
export function curveSegments(layer: Layer) {
  return layer.keys.flatMap((key, index) => {
    const next = layer.keys[index + 1],
      from = key.spatial?.camera,
      to = next?.spatial?.camera;
    if (!from || !to || !key.spatial?.interpolate || key.endOfLayer || next.endOfLayer) return [];
    const delta = { x: (to.x - from.x) / 3, y: (to.y - from.y) / 3, z: (to.z - from.z) / 3 };
    const curve = key.spatial.cameraCurve ?? {
      out: delta,
      in: { x: -delta.x, y: -delta.y, z: -delta.z },
    };
    return [
      {
        index,
        timing: key.spatial,
        start: key.frame,
        end: next.frame,
        from,
        to,
        curve,
        curved: !!key.spatial.cameraCurve,
      },
    ];
  });
}
export type Segment = ReturnType<typeof curveSegments>[number];

export function previewCurve(layer: Layer, segment: Segment, curve: CameraCurve) {
  const keys = layer.keys.slice(),
    key = keys[segment.index];
  keys[segment.index] = { ...key, spatial: { ...key.spatial, cameraCurve: curve } };
  return { ...layer, keys };
}

export function canvasPoint(
  canvas: HTMLCanvasElement,
  event: PointerEvent,
  width: number,
  height: number,
): XY {
  const box = canvas.getBoundingClientRect(),
    scale = Math.min(box.width / width, box.height / height);
  return [
    (event.clientX - box.left - box.width / 2) / scale + width / 2,
    (event.clientY - box.top - box.height / 2) / scale + height / 2,
  ];
}

export function drawHandles(
  ctx: CanvasRenderingContext2D,
  lens: Lens,
  segment: Segment,
  width: number,
  height: number,
) {
  const view = (p: CameraPoint) => lens.view(width / 2 + p.x, height / 2 + p.y, p.z - lens.home);
  const unit = 1 / ctx.getTransform().a;
  const handles: { side: keyof CameraCurve; at: XY; depth: number }[] = [];
  ctx.save();
  ctx.lineWidth = 1.8 * unit;
  for (const side of ['out', 'in'] as const) {
    const anchor = side === 'out' ? segment.from : segment.to,
      v = segment.curve[side];
    const end = view({ x: anchor.x + v.x, y: anchor.y + v.y, z: anchor.z + v.z });
    if (end[2] < lens.c.near) continue;
    const start = view(anchor),
      at = lens.screen(end);
    handles.push({ side, at, depth: end[2] });
    if (start[2] >= lens.c.near) {
      ctx.beginPath();
      ctx.moveTo(...lens.screen(start));
      ctx.lineTo(...at);
      ctx.strokeStyle = '#172536';
      ctx.lineWidth = 3 * unit;
      ctx.stroke();
      ctx.strokeStyle = '#ffbf52';
      ctx.lineWidth = 1.5 * unit;
      ctx.stroke();
    }
    ctx.fillStyle = '#ffbf52';
    ctx.strokeStyle = '#172536';
    ctx.beginPath();
    ctx.arc(...at, 6 * unit, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
  return { lens, handles, unit, start: segment.start };
}

export function pickCurve(edges: PathEdge[], point: XY, radius: number, orthographic: boolean) {
  let best: { start: number; time: number; depth: number } | undefined;
  for (const { start, a, b, z0, z1, t0, t1 } of edges) {
    const dx = b[0] - a[0],
      dy = b[1] - a[1];
    const length2 = dx * dx + dy * dy;
    if (!length2) continue;
    const x = point[0] - a[0],
      y = point[1] - a[1];
    const s = Math.max(0, Math.min(1, (x * dx + y * dy) / length2));
    const distance = Math.hypot(x - s * dx, y - s * dy);
    if (distance >= radius) continue;
    // Undo the perspective divide before interpolating time and observer depth.
    const t = orthographic ? s : (s * z0) / ((1 - s) * z1 + s * z0);
    best = { start, time: t0 + t * (t1 - t0), depth: z0 + t * (z1 - z0) };
    radius = distance;
  }
  return best;
}

export function beginCurveDrag(
  drawing: ReturnType<typeof drawHandles> & { edges: PathEdge[] },
  start: XY,
  segments: Segment[],
  pointer: number,
  pixel: number,
) {
  const { lens, handles, unit, edges } = drawing;
  const handle = handles.find(
    (h) => Math.hypot(h.at[0] - start[0], h.at[1] - start[1]) < 6 * unit + 3 * pixel,
  );
  const hit = handle ? undefined : pickCurve(edges, start, 7 * pixel, lens.c.orthographic);
  if (!handle && !hit) return;
  const segment = segments.find((s) => s.start === (hit?.start ?? drawing.start));
  if (!segment) return;
  const depth = hit?.depth ?? handle!.depth;
  const scale = lens.c.orthographic ? 100 / lens.c.zoom : depth / lens.focal;
  const origin = lens.view(0, 0, 0);
  const basis = [lens.view(1, 0, 0), lens.view(0, 1, 0), lens.view(0, 0, 1)];
  const enabled = cameraTweenFields(segment.timing);
  const weights = (['x', 'y', 'z'] as const).map((axis) => {
    if (!enabled.includes(axis)) return { axis, out: 0, in: 0 };
    if (handle)
      return { axis, out: Number(handle.side === 'out'), in: Number(handle.side === 'in') };
    const ease = segment.timing.cameraEases?.[axis] ?? segment.timing.ease ?? 'linear';
    const t = evaluatedMotionProgress(hit!.time, ease);
    // Distribute the requested displacement between the two Bézier controls
    // with the smallest total change. Limit leverage close to the fixed keys.
    const out = 3 * t * (1 - t) ** 2,
      incoming = 3 * t * t * (1 - t);
    const norm = Math.max(0.04, out * out + incoming * incoming);
    return { axis, out: out / norm, in: incoming / norm };
  });
  return {
    pointer,
    segment,
    move(point: XY, zOnly: boolean) {
      const dx = (point[0] - start[0]) * scale,
        dy = (point[1] - start[1]) * scale;
      if (Math.hypot(dx, dy) < 2 * pixel * scale) return;
      const curve = { out: { ...segment.curve.out }, in: { ...segment.curve.in } };
      let changed = false;
      // Use the inverse view rotation to stay in the observer plane.
      weights.forEach(({ axis, out, in: incoming }, i) => {
        const delta = zOnly
          ? i === 2
            ? -dy
            : 0
          : dx * (basis[i][0] - origin[0]) + dy * (basis[i][1] - origin[1]);
        curve.out[axis] += delta * out;
        curve.in[axis] += delta * incoming;
        if (delta && (out || incoming)) changed = true;
      });
      return changed ? curve : undefined;
    },
  };
}
