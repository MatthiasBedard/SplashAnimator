import { cameraRenderer, type Batch, type CameraRig } from '../../../stage/src/camera-render';
import { sampleSpatial } from '../../../document/src/camera';
import type { FilterData, Mat, SceneCamera } from '../movie';
import { core } from './core';
import type { DisplayObject, View } from './display';
import type { Target, WebGLRenderer } from './webgl';

/*
 * The camera layer and the depth of layers and instances. Every child of a scene is seen through
 * a matrix of its own, so clicks land where things appear. What a matrix can't do (tilted planes,
 * fog, depth of field) is done while drawing.
 */

type Lens = ReturnType<typeof cameraRenderer>;
type Plane = NonNullable<Batch<Item>['plane']>;
type Item = { id: string; node: DisplayObject };
let lens: Lens | undefined, batches: Batch<Item>[] = [], plain = true;
/** The plane each child is on, and the children in drawing order when the scene has layer masks. */
let planes = new Map<DisplayObject, Plane | undefined>(), ordered: DisplayObject[] | null = null;

const layerOf = (node: DisplayObject) => (node._layer < 0 ? -1 : Math.floor(node._layer / 65536));
const angled = (p: Plane) => !lens!.c.orthographic && Math.abs(p.u[2]) + Math.abs(p.v[2]) > 1e-8;

/** How a plane looks around one of its points. */
function matrixAt({ origin: o, u, v }: Plane, x: number, y: number): Mat {
  const { c, x0, y0, focal } = lens!;
  if (c.orthographic) {
    const s = c.zoom / 100;
    return [u[0] * s, u[1] * s, v[0] * s, v[1] * s, x0 + o[0] * s, y0 + o[1] * s];
  }
  const X = o[0] + u[0] * x + v[0] * y, Y = o[1] + u[1] * x + v[1] * y, Z = o[2] + u[2] * x + v[2] * y;
  if (!(Z >= c.near && Z <= c.far)) return [0, 0, 0, 0, -1e6, -1e6];
  const s = focal / Z, a = (u[0] - (X / Z) * u[2]) * s, b = (u[1] - (Y / Z) * u[2]) * s, d = (v[0] - (X / Z) * v[2]) * s, e = (v[1] - (Y / Z) * v[2]) * s;
  return [a, b, d, e, x0 + X * s - a * x - d * y, y0 + Y * s - b * x - e * y];
}
/** Named instances and those with depth are looked at where they are now, not where the timeline put them. */
function follow(camera: SceneCamera, rig: CameraRig, children: DisplayObject[]): void {
  const now = new Map(children.filter((n) => n._layer >= 0).map((n) => [key(n), n]));
  for (const layer of rig.layers) for (const { shapes } of layer.keys) for (const shape of shapes) {
    const node = now.get(shape.id), size = camera.size[shape.id];
    if (!node || !size) continue;
    const m = node._matrix(), at = (x: number, y: number) => ({ x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] });
    const middle = at(size[0] / 2, size[1] / 2), pivot = at(size[2], size[3]);
    Object.assign(shape, { x: middle.x, y: middle.y, width: 0, height: 0, rotation: 0, transform: undefined, pivot: { x: pivot.x - middle.x, y: pivot.y - middle.y } });
  }
}
const key = (node: DisplayObject) => `${layerOf(node)}/${(node as { _track?: number })._track ?? ''}`;

core.lens = {
  update(): void {
    const { scene, _sceneIndex } = core.stage, camera = core.movie?.cameras?.[_sceneIndex];
    if (!scene || !camera) {
      lens = undefined;
      ordered = null;
      return;
    }
    const children: DisplayObject[] = scene._children, rig = camera.rig as CameraRig;
    follow(camera, rig, children);
    lens = cameraRenderer(rig, scene._frame, sampleSpatial, (() => {}) as never, undefined, undefined, core.stage.cameraTargets);
    const runs: { id: string; shapes: Item[] }[] = [];
    for (const node of children) {
      const id = String(layerOf(node));
      if (runs.at(-1)?.id !== id) runs.push({ id, shapes: [] });
      runs.at(-1)!.shapes.push({ id: key(node), node });
    }
    // Under a layer mask a layer stays whole: depth sorts whole layers, and the instances inside one.
    const masked = !!scene._symbol?.layers.some((l: { mask?: number }) => l.mask !== undefined);
    batches = lens.batches(runs, masked);
    plain = batches.every(({ plane }) => !plane || (!angled(plane) && !plane.fog && !plane.blur));
    planes = new Map(batches.flatMap(({ items, plane }) => items.map(({ node }) => [node, plane] as const)));
    ordered = null;
    if (masked) {
      const groups: { id: string; nodes: DisplayObject[] }[] = [];
      for (const { id, items } of batches) {
        if (groups.at(-1)?.id !== id) groups.push({ id, nodes: [] });
        groups.at(-1)!.nodes.push(...items.map(({ node }) => node));
      }
      ordered = lens.layerOrder(groups).flatMap(({ nodes }) => nodes);
    }
    let moved = false;
    for (const { items, plane } of batches) {
      for (const { node } of items) {
        let next: Mat | null = null;
        if (plane) {
          const m = node._matrix();
          next = matrixAt(plane, angled(plane) ? m[4] : 0, angled(plane) ? m[5] : 0);
        }
        const was = node._lens;
        if (was === next || (was && next && was.every((v, i) => Math.abs(v - next![i]) < 1e-9))) continue;
        node._lens = next;
        moved = true;
      }
    }
    if (moved) scene._touch();
  },
  render(view: View): boolean {
    if (!lens) return false;
    for (const { items, plane } of batches) draw(view, items.map(({ node }) => node), plane);
    return true;
  },
  order: () => (lens ? ordered : null),
  paint(view: View, nodes: DisplayObject[]): void {
    for (let i = 0, next = 0; i < nodes.length; i = next) {
      const plane = planes.get(nodes[i]);
      for (next = i + 1; next < nodes.length && planes.get(nodes[next]) === plane;) next++;
      draw(view, nodes.slice(i, next), plane);
    }
  },
  soft: (nodes: DisplayObject[]) => !plain && nodes.some((node) => {
    const plane = planes.get(node);
    return !!plane && (plane.blur > 0.05 || angled(plane));
  }),
};
/** Draw the objects of one plane with its fog, blur and tilt. */
function draw(view: View, nodes: DisplayObject[], plane: Plane | undefined): void {
  const gpu = 'gl' in view ? (view as unknown as WebGLRenderer) : undefined;
  const flat = () => { for (const node of nodes) view.child(node); };
  if (!gpu || plain || !plane || (!plane.fog && !plane.blur && !angled(plane))) return flat();
  const shown = () => (angled(plane) ? tilted(gpu, plane, nodes) : flat());
  const colored = () => (plane.fog ? gpu.tinted(lens!.c.fogColor, plane.fog, shown) : shown());
  const blur: FilterData[] = [{ kind: 'blur', blurX: plane.blur, blurY: plane.blur, passes: 1 }];
  if (plane.blur > 0.05) gpu.filtered(blur, colored);
  else colored();
}
core.hooks.reset.push(() => { lens = undefined; batches = []; planes = new Map(); ordered = null; });

const VERTEX = `#version 300 es
in vec4 p;in vec2 u;out vec2 U;void main(){gl_Position=p;U=u;}`;
const FRAGMENT = `#version 300 es
precision highp float;in vec2 U;uniform sampler2D t;out vec4 o;void main(){o=texture(t,U);}`;
type Kit = { program: WebGLProgram; vao: WebGLVertexArrayObject; buffer: WebGLBuffer };
const kits = new WeakMap<WebGL2RenderingContext, Kit>();
function kitOf(r: WebGLRenderer): Kit {
  const gl = r.gl, known = kits.get(gl);
  if (known && gl.isProgram(known.program)) return known;
  const kit: Kit = { program: r.compile(VERTEX, FRAGMENT, ['p', 'u']), vao: gl.createVertexArray()!, buffer: gl.createBuffer()! };
  gl.bindVertexArray(kit.vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, kit.buffer);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 24, 0);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 24, 16);
  kits.set(gl, kit);
  return kit;
}
/** Draw a plane flat into a texture, then that texture in perspective. */
function tilted(r: WebGLRenderer, plane: Plane, nodes: DisplayObject[]): void {
  const { c, x0, y0, focal } = lens!, m = r.matrix(), w = r.target?.w ?? r.width, h = r.target?.h ?? r.height;
  const part = lens!.sourceRect({ getTransform: () => new DOMMatrix(m), canvas: { width: w, height: h } } as CanvasRenderingContext2D, plane);
  const tw = Math.ceil(part.width * part.ratio), th = Math.ceil(part.height * part.ratio);
  if (!(tw > 0 && th > 0)) return;
  r.flush();
  const flat: Target = r.acquire(tw, th);
  r.inside(flat, [part.ratio, 0, 0, part.ratio, -part.left * part.ratio, -part.top * part.ratio], () => {
    for (const node of nodes) {
      const was = node._lens;
      node._lens = null;
      r.child(node);
      node._lens = was;
    }
  });
  r.flush();
  const gl = r.gl, kit = kitOf(r), { origin: o, u, v } = plane, points: number[] = [], near = Math.max(c.near, 0.01), up = r.target ? 1 : -1;
  for (let i = 0; i < 4; i++) {
    const right = i & 1 ? tw : 0, below = i & 2 ? th : 0, x = part.left + right / part.ratio, y = part.top + below / part.ratio;
    const X = o[0] + u[0] * x + v[0] * y, Y = o[1] + u[1] * x + v[1] * y, Z = o[2] + u[2] * x + v[2] * y;
    const px = x0 * Z + focal * X, py = y0 * Z + focal * Y;
    const cx = m[0] * px + m[2] * py + m[4] * Z, cy = m[1] * px + m[3] * py + m[5] * Z;
    // The chip cuts off what is nearer or farther than the camera sees.
    const z = ((c.far + near) * Z - 2 * c.far * near) / (c.far - near);
    points.push((cx * 2) / w - Z, up * ((cy * 2) / h - Z), z, Z, right / flat.w, below / flat.h);
  }
  gl.useProgram(kit.program);
  gl.bindVertexArray(kit.vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, kit.buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(points), gl.STREAM_DRAW);
  r.bind(0, flat.gl);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  r.stats.draws++;
  r.resume();
  r.release(flat);
}
