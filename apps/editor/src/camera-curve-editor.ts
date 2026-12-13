import type { Layer } from '../../../packages/document/src';
import type { CameraCurve, CameraPoint } from '../../../packages/document/src/camera';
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
  return { lens, handles, unit };
}

export function beginCurveDrag(
  drawing: ReturnType<typeof drawHandles>,
  start: XY,
  segment: Segment,
  pointer: number,
) {
  const { lens, handles, unit } = drawing;
  const handle = handles.find(
    (h) => Math.hypot(h.at[0] - start[0], h.at[1] - start[1]) < 13 * unit,
  );
  if (!handle) return;
  const { side, depth } = handle;
  const scale = lens.c.orthographic ? 100 / lens.c.zoom : depth / lens.focal;
  const origin = lens.view(0, 0, 0);
  const basis = [lens.view(1, 0, 0), lens.view(0, 1, 0), lens.view(0, 0, 1)];
  // The inverse of the view rotation is its transpose. Keep the handle's
  // distance to the observer fixed unless the user explicitly drags in Z.
  return {
    pointer,
    move(point: XY, zOnly: boolean) {
      const dx = (point[0] - start[0]) * scale,
        dy = (point[1] - start[1]) * scale;
      const vector = { ...segment.curve[side] };
      (['x', 'y', 'z'] as const).forEach((axis, i) => {
        vector[axis] += zOnly
          ? i === 2
            ? -dy
            : 0
          : dx * (basis[i][0] - origin[0]) + dy * (basis[i][1] - origin[1]);
      });
      return { ...segment.curve, [side]: vector };
    },
  };
}
