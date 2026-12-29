import { defaultCamera, sampleSpatial, type Camera, type Depth } from '../../document/src/camera';
import type { Project, Vector } from '../../document/src';
import type { createCameraGPU } from './camera-gpu';
import type { Bounds } from '../../geometry/src/layout';
import type { paintBoxBlur } from './box-blur';

export function cameraTargetNames(project: Project) {
  const buttons = new Set(project.symbols?.filter((s) => s.buttonStates).map((s) => s.id));
  const names = new Set<string>();
  for (const layer of project.layers) {
    if (layer.cameraLayer || layer.detached || !layer.visible) continue;
    for (const key of layer.keys)
      for (const shape of key.shapes)
        if (shape.kind === 'symbol' && shape.instanceName && !buttons.has(shape.symbolId!))
          names.add(shape.instanceName);
  }
  return Array.from(names).sort();
}

// The web player only needs depth tracks and anchors, never a second copy of the artwork.
export function cameraRig(project: Project, override?: Camera, at?: number) {
  const tracking =
    override?.target ||
    project.camera?.target ||
    project.layers.some(
      (l) => l.cameraLayer && l.visible && exposure(l.keys).some((k) => k.spatial?.camera?.target),
    );
  const buttons = tracking
    ? new Set(project.symbols?.filter((s) => s.buttonStates).map((s) => s.id))
    : undefined;
  function exposure(keys: Project['layers'][number]['keys']) {
    if (at === undefined) return keys;
    const { index } = sampleSpatial(keys, at);
    const pair = keys.slice(index, index + 2);
    if (index && keys[0].spatial?.depth && !pair[0].spatial?.depth)
      pair[0] = { ...pair[0], spatial: { ...pair[0].spatial, depth: keys[0].spatial.depth } };
    return pair;
  }
  return {
    width: project.width,
    height: project.height,
    fps: project.fps,
    camera: override ?? project.camera ?? defaultCamera,
    layers: project.layers
      .filter((l) => l.visible && !(override && l.cameraLayer))
      .map((layer) => ({
        id: layer.id,
        cameraLayer: layer.cameraLayer,
        detached: layer.detached,
        keys: exposure(layer.keys).map(({ frame, spatial, shapes, endOfLayer }) => ({
          frame,
          spatial,
          endOfLayer,
          shapes: shapes
            .filter(
              (shape) => shape.depth || (tracking && shape.kind === 'symbol' && shape.instanceName),
            )
            .map((shape) => {
              const { id, x, y, width, height, depth, rotation, transform, pivot } = shape;
              const instanceName =
                tracking && shape.kind === 'symbol' && !buttons?.has(shape.symbolId!)
                  ? shape.instanceName
                  : undefined;
              return {
                id,
                x,
                y,
                width,
                height,
                depth,
                rotation,
                transform,
                pivot,
                instanceName,
                symbolId: shape.symbolId,
              } as Vector;
            }),
        })),
      })),
  };
}

export type CameraRig = ReturnType<typeof cameraRig>;
type Rig = CameraRig;
type Item = { blendMode?: string; id?: string; layers?: { items: Item[] }[]; cameraId?: string };
type Point3 = [number, number, number];
export type DepthDraft = { layer: string; depth: Depth; instance?: Vector };
type Plane = {
  origin: Point3;
  u: Point3;
  v: Point3;
  depth: number;
  sort: boolean;
  fog: number;
  blur: number;
};
export type Batch<T> = { id: string; items: T[]; plane?: Plane };

// Kept self-contained so packaged HTML, capture and CanvasStage use exactly the same lens.
export function cameraRenderer(
  rig: Rig,
  frame: number,
  sample: typeof sampleSpatial,
  effect: typeof paintBoxBlur,
  override?: Camera,
  draft?: DepthDraft,
  bindings?: Record<string, string> | null,
  observer = false,
) {
  const cx = rig.width / 2,
    cy = rig.height / 2,
    rad = Math.PI / 180,
    home = cx / Math.tan(Math.PI / 6);
  const tracks = rig.layers.map((l) => ({ ...l, ...sample(l.keys, frame) }));
  const byLayer = new Map(tracks.map((track) => [track.id, track]));
  const shot = tracks.filter((l) => l.cameraLayer && l.camera && !l.key.endOfLayer).at(-1);
  function aim(camera: Camera): Camera {
    const transition = shot?.targetTransition;
    if (!camera.target && !transition?.to) return camera;
    function resolve(target: Camera['target']): Point3 | undefined {
      if (!target) return;
      const name =
        target.kind === 'instance'
          ? target.name
          : bindings && Object.hasOwn(bindings, target.name)
            ? bindings[target.name]
            : undefined;
      if (!name) return;
      let point: Point3 | undefined;
      for (const track of tracks) {
        if (track.cameraLayer || track.detached) continue;
        for (const shape of track.key.shapes) {
          if (shape.instanceName !== name) continue;
          if (point) return; // Ambiguous instance name.
          const [a, b, c, d] = shape.transform ?? [1, 0, 0, 1];
          const u = shape.width / 2,
            v = shape.height / 2;
          const [x, y] = turn(a * u + c * v, b * u + d * v, shape.rotation);
          const edit = draft?.layer === track.id ? draft : undefined;
          const layerZ = edit && !edit.instance ? edit.depth.z : (track.depth?.z ?? 0);
          const depth =
            edit?.instance?.id === shape.id ? edit.depth : track.instance(shape.id, shape.depth);
          point = [
            shape.x + x - cx,
            shape.y + y - cy,
            (layerZ + (depth?.z ?? 0)) * camera.depthScale,
          ];
        }
      }
      return point;
    }
    const from = resolve(camera.target);
    const to = transition ? resolve(transition.to) : from;
    if (!from && !to) return camera;
    const p = transition?.progress ?? 0;
    const t = p + ((camera.targetEase ?? 0) / 100) * p * (1 - p);
    const target = from ?? to!;
    const coordinate = (i: 0 | 1 | 2) => (from && to ? from[i] + (to[i] - from[i]) * t : target[i]);
    const dx = coordinate(0) + (camera.targetOffsetX ?? 0) - camera.x;
    const dy = coordinate(1) + (camera.targetOffsetY ?? 0) - camera.y;
    const dz = coordinate(2) + (camera.targetOffsetZ ?? 0) + home - camera.z;
    if (!dx && !dy && !dz) return camera;
    const weight = from && to ? 1 : from ? 1 - t : t;
    const angle = (a: number, b: number) =>
      a + (((((b - a + 180) % 360) + 360) % 360) - 180) * weight;
    const yaw = Math.atan2(dx, dz) / rad;
    const pitch = Math.atan2(dy, Math.hypot(dx, dz)) / rad;
    return { ...camera, yaw: angle(camera.yaw, yaw), pitch: angle(camera.pitch, pitch) };
  }
  const authored = override ?? shot?.camera ?? rig.camera;
  const c = observer ? authored : aim(authored);
  const t = (frame - (shot?.key.frame ?? 0)) / rig.fps;
  const shake = c.shake && t < c.duration ? c.intensity * (1 - t / c.duration) : 0;
  const phase = t * c.frequency * Math.PI * 2;
  const x0 = cx + shake * Math.sin(phase),
    y0 = cy + shake * Math.sin(phase * 1.37);
  const focal = ((cx / Math.tan((c.fov * rad) / 2)) * c.zoom) / 100;
  function turn(a: number, b: number, angle: number) {
    const co = Math.cos(angle * rad),
      si = Math.sin(angle * rad);
    return [a * co - b * si, a * si + b * co];
  }
  function view(x: number, y: number, z: number): Point3 {
    [x, z] = turn(x - cx - c.x, z + home - c.z, c.yaw);
    [y, z] = turn(y - cy - c.y, z, c.pitch);
    [x, y] = turn(x, y, -c.roll);
    return [x, y, z];
  }
  function screen(point: Point3): [number, number] {
    const scale = c.orthographic ? c.zoom / 100 : focal / Math.max(c.near, point[2]);
    return [x0 + point[0] * scale, y0 + point[1] * scale];
  }
  function plane(layer?: Depth, instance?: Depth, shape?: Vector): Plane {
    let ax = cx,
      ay = cy;
    if (shape) {
      const [a, b, d, e] = shape.transform ?? [1, 0, 0, 1];
      const x = shape.pivot?.x ?? shape.width / 2,
        y = shape.pivot?.y ?? shape.height / 2;
      const [dx, dy] = turn(a * x + d * y, b * x + e * y, shape.rotation);
      ax = shape.x + dx;
      ay = shape.y + dy;
    }
    const z = ((layer?.z ?? 0) + (instance?.z ?? 0)) * c.depthScale;
    const anchor = view(ax, ay, z);
    const depth = anchor[2];
    const face = instance?.face || layer?.face;
    // Compensate only the authored Z offset. Dolly, zoom and parallax still work.
    const size =
      c.orthographic || instance?.resize || layer?.resize ? 1 : Math.max(0.0001, (home + z) / home);
    const rx = (layer?.tilt ? layer.rx : 0) + (instance?.tilt ? instance.rx : 0);
    const ry = (layer?.tilt ? layer.ry : 0) + (instance?.tilt ? instance.ry : 0);
    function basis(x: number, y: number): Point3 {
      x *= size;
      y *= size;
      if (face) return [x, y, 0];
      let dz = 0;
      [y, dz] = turn(y, dz, rx);
      [x, dz] = turn(x, dz, -ry);
      const q = view(ax + x, ay + y, z + dz);
      return [q[0] - anchor[0], q[1] - anchor[1], q[2] - depth];
    }
    const u = basis(1, 0),
      v = basis(0, 1);
    const origin = anchor.map((n, i) => n - u[i] * ax - v[i] * ay) as Point3;
    const distance = depth - home;
    return {
      origin,
      u,
      v,
      depth,
      sort: !!(layer?.sort || instance?.sort),
      fog: c.fog ? Math.min(1, (Math.max(0, depth / home) * c.fogStrength) / 200) : 0,
      blur: c.dof
        ? c.blur *
          Math.min(
            1,
            Math.max(0, Math.abs(distance - c.focus) - c.focusRange / 2) / Math.max(1, home / 2),
          )
        : 0,
    };
  }
  function idOf(item: Item): string | undefined {
    return (
      item.cameraId ?? item.id ?? (item.layers?.[0]?.items[0] && idOf(item.layers[0].items[0]))
    );
  }
  function batches<T extends Item>(poses: { id: string; shapes: T[] }[], masked: boolean) {
    const output: Batch<T>[] = [];
    for (const pose of poses) {
      const l = byLayer.get(pose.id);
      if (l?.cameraLayer || !pose.shapes.length) continue;
      if (l?.detached) {
        output.push({ id: pose.id, items: pose.shapes });
        continue;
      }
      // A scrub is an already sampled value, including on a tween. Keep the
      // authored keys intact and allow the first depth edit to split a batch.
      const edit = draft?.layer === pose.id ? draft : undefined;
      const depth = edit && !edit.instance ? edit.depth : l?.depth;
      const root = plane(depth);
      const instances = new Map(l?.key.shapes.filter((s) => s.depth).map((s) => [s.id, s]));
      if (edit?.instance) instances.set(edit.instance.id, edit.instance);
      let last: Vector | undefined;
      for (const item of pose.shapes) {
        const id = instances.size ? idOf(item) : undefined;
        const shape = id ? (instances.get(id) ?? instances.get(id.split('/')[0])) : undefined;
        if (output.at(-1)?.id !== pose.id || last !== shape) {
          const projection = shape
            ? plane(
                depth,
                edit?.instance === shape ? edit.depth : l?.instance(shape.id, shape.depth),
                shape,
              )
            : root;
          output.push({ id: pose.id, items: [], plane: projection });
          last = shape;
        }
        output.at(-1)!.items.push(item);
      }
    }
    // Preserve ordinary painter order and mask ownership. Detached tracks stay in their slots.
    const slots = output.filter((b) => b.plane);
    if (slots.some((b) => b.plane!.sort)) {
      const sorted = slots
        .slice()
        .sort((a, b) =>
          (masked && a.id !== b.id) || (!a.plane!.sort && !b.plane!.sort)
            ? 0
            : b.plane!.depth - a.plane!.depth,
        );
      let index = 0;
      return output.map((b) => (b.plane ? sorted[index++] : b));
    }
    return output;
  }
  function paint(
    target: CanvasRenderingContext2D,
    p: Plane | undefined,
    draw: (ctx: CanvasRenderingContext2D) => void,
    reserved: number,
  ) {
    if (!p) {
      draw(target);
      return;
    }
    const { origin: o, u, v } = p;
    const angled = !c.orthographic && Math.abs(u[2]) + Math.abs(v[2]) > 1e-8;
    if (!angled && (p.depth < c.near || p.depth > c.far)) return;
    function project(ctx: CanvasRenderingContext2D) {
      if (angled) {
        warp(ctx, o, u, v, draw);
        return;
      }
      const scale = c.orthographic ? c.zoom / 100 : focal / p!.depth;
      ctx.save();
      try {
        ctx.transform(
          u[0] * scale,
          u[1] * scale,
          v[0] * scale,
          v[1] * scale,
          x0 + o[0] * scale,
          y0 + o[1] * scale,
        );
        draw(ctx);
      } finally {
        ctx.restore();
      }
    }
    if (p.fog || p.blur)
      effect(
        target,
        {
          opacity: 1,
          blurRadius: p.blur,
          tint: p.fog ? { color: c.fogColor, amount: p.fog } : undefined,
        },
        project,
        reserved,
      );
    else project(target);
  }
  // Also used for unbounded glyphs and dynamic artwork in the GPU renderer.
  function sourceRect(
    ctx: CanvasRenderingContext2D,
    { origin: o, u, v }: Pick<Plane, 'origin' | 'u' | 'v'>,
  ) {
    const m = ctx.getTransform(),
      inv = m.inverse();
    const width = ctx.canvas.width,
      height = ctx.canvas.height;
    // Crop the source texture to the visible part of the plane, including off-stage art.
    function ray(px: number, py: number) {
      const a = (inv.a * px + inv.c * py + inv.e - x0) / focal,
        b = (inv.b * px + inv.d * py + inv.f - y0) / focal;
      if (c.orthographic) {
        const x = (a * focal * 100) / c.zoom - o[0],
          y = (b * focal * 100) / c.zoom - o[1];
        const det = u[0] * v[1] - u[1] * v[0];
        return [(x * v[1] - y * v[0]) / det, (u[0] * y - u[1] * x) / det, det];
      }
      const A = u[0] - a * u[2],
        B = v[0] - a * v[2],
        C = a * o[2] - o[0],
        D = u[1] - b * u[2],
        E = v[1] - b * v[2],
        F = b * o[2] - o[1];
      const det = A * E - B * D;
      return [(C * E - B * F) / det, (A * F - C * D) / det, det];
    }
    const corners = [ray(0, 0), ray(width, 0), ray(0, height), ray(width, height)];
    const bounded = corners.every(
      ([x, y, det]) => det * corners[0][2] > 0 && Number.isFinite(x + y),
    );
    const xs = corners.map((q) => q[0]),
      ys = corners.map((q) => q[1]);
    const minX = bounded ? Math.floor(Math.min(...xs)) - 2 : -cx * 2;
    const minY = bounded ? Math.floor(Math.min(...ys)) - 2 : -cy * 2;
    const w = bounded ? Math.ceil(Math.max(...xs)) - minX + 2 : rig.width * 3;
    const h = bounded ? Math.ceil(Math.max(...ys)) - minY + 2 : rig.height * 3;
    const ratio = Math.min(
      Math.max(width / w, height / h) * 1.25,
      Math.sqrt(4194304 / (w * h)),
      8192 / Math.max(w, h),
    );
    return { left: minX, top: minY, width: w, height: h, ratio };
  }
  // Software fallback for devices without WebGL2.
  function warp(
    ctx: CanvasRenderingContext2D,
    o: Point3,
    u: Point3,
    v: Point3,
    draw: (ctx: CanvasRenderingContext2D) => void,
  ) {
    const {
      left: minX,
      top: minY,
      width: w,
      height: h,
      ratio,
    } = sourceRect(ctx, { origin: o, u, v });
    const width = ctx.canvas.width,
      height = ctx.canvas.height;
    const surface = document.createElement('canvas');
    surface.width = Math.max(1, Math.ceil(w * ratio));
    surface.height = Math.max(1, Math.ceil(h * ratio));
    const tile = surface.getContext('2d', { willReadFrequently: true })!;
    tile.setTransform(ratio, 0, 0, ratio, -minX * ratio, -minY * ratio);
    draw(tile);
    const inv = ctx.getTransform().inverse();
    const tex = tile.getImageData(0, 0, surface.width, surface.height);
    const src = new Uint32Array(tex.data.buffer);
    const sw = surface.width,
      sh = surface.height;
    surface.width = Math.min(width, 1024);
    surface.height = Math.min(height, 512);
    ctx.save();
    ctx.resetTransform();
    try {
      for (let top = 0; top < height; top += surface.height)
        for (let left = 0; left < width; left += surface.width) {
          const w = Math.min(width - left, surface.width),
            h = Math.min(height - top, surface.height);
          const out = tile.createImageData(w, h),
            pixels = new Uint32Array(out.data.buffer);
          for (let y = 0; y < h; y++)
            for (let x = 0; x < w; x++) {
              const px = left + x + 0.5,
                py = top + y + 0.5;
              const a = (inv.a * px + inv.c * py + inv.e - x0) / focal,
                b = (inv.b * px + inv.d * py + inv.f - y0) / focal;
              const A = u[0] - a * u[2],
                B = v[0] - a * v[2],
                C = a * o[2] - o[0],
                D = u[1] - b * u[2],
                E = v[1] - b * v[2],
                F = b * o[2] - o[1];
              const det = A * E - B * D;
              if (!det) continue;
              const sx = (C * E - B * F) / det,
                sy = (A * F - C * D) / det,
                depth = o[2] + sx * u[2] + sy * v[2];
              if (depth < c.near || depth > c.far) continue;
              const tx = Math.floor((sx - minX) * ratio),
                ty = Math.floor((sy - minY) * ratio);
              if (tx >= 0 && tx < sw && ty >= 0 && ty < sh) pixels[y * w + x] = src[ty * sw + tx];
            }
          tile.putImageData(out, 0, 0);
          ctx.drawImage(surface, 0, 0, w, h, left, top, w, h);
        }
    } finally {
      ctx.restore();
    }
  }
  // A mask chain must remain one composite. Sort its owning layer, leaving the
  // compositor to paint the members through their original mask sources.
  function layerOrder<T extends { id: string }>(layers: T[]) {
    const placements = new Map(
      tracks
        .filter((l) => !l.detached && !l.cameraLayer)
        .map((l) => [
          l.id,
          plane(draft?.layer === l.id && !draft.instance ? draft.depth : l.depth),
        ]),
    );
    const ordered = layers.filter((l) => placements.has(l.id));
    ordered.sort((a, b) => {
      const first = placements.get(a.id)!,
        second = placements.get(b.id)!;
      return first.sort || second.sort ? second.depth - first.depth : 0;
    });
    let index = 0;
    return layers.map((l) => (placements.has(l.id) ? ordered[index++] : l));
  }
  function composite<T extends Item>(
    target: CanvasRenderingContext2D,
    batches: Batch<T>[],
    reserved: number,
    gpu: ReturnType<typeof createCameraGPU>,
    draw: (ctx: CanvasRenderingContext2D, batch: Batch<T>) => void,
    bounds: (items: T[]) => Bounds | null,
    token: (items: T[]) => object | undefined,
  ) {
    let run: Batch<T>[] = [];
    function flush() {
      if (!run.length) return;
      if (!gpu?.render(target, lens, run, draw, bounds, token)) {
        for (const b of run) paint(target, b.plane, (tile) => draw(tile, b), reserved);
      }
      run = [];
    }
    for (const batch of batches) {
      // Detached HUDs and backdrop blends must see the original destination.
      const p = batch.plane;
      const flat = p && (c.orthographic || Math.abs(p.u[2]) + Math.abs(p.v[2]) <= 1e-8);
      if (!p || (flat && !p.fog && !p.blur && batch.items.some((item) => item.blendMode))) {
        flush();
        paint(target, batch.plane, (tile) => draw(tile, batch), reserved);
      } else run.push(batch);
    }
    flush();
  }
  const lens = {
    aim,
    batches,
    layerOrder,
    paint,
    screen,
    view,
    home,
    sourceRect,
    c,
    x0,
    y0,
    focal,
    composite,
  };
  return lens;
}
