import type { Box, FilterData, Mat } from '../movie';
import { core } from './core';
import { emptyBox, growBox, mul, type DisplayObject, type ImageSource, type Picture, type View } from './display';
import type { Renderer, Stage } from './stage';

/*
 * Everything is a textured quad. Vector drawings are painted once by the browser's 2D canvas at
 * the size they appear, kept in shared texture pages, and drawn from there by the graphics chip,
 * hundreds at a time in one call. Only what changed is painted again.
 */

const PAGE = 2048, TILE = 1022, SLOTS = 8, QUADS = 8192, RECT = 8, EDGE = 16, LEVEL = 13;

const VERTEX = `#version 300 es
in vec2 p;in vec2 u;in vec2 e;in vec4 m;in vec3 a;in float s;uniform vec4 v;
out highp vec2 U;out highp vec2 E;out vec4 M;out vec3 A;flat out int S;
void main(){gl_Position=vec4(p*v.xy+v.zw,0,1);U=u/16.-8.;E=e;M=m*4.;A=a;S=int(s);}`;
const FRAGMENT = `#version 300 es
precision highp float;precision highp int;
in highp vec2 U;in highp vec2 E;in vec4 M;in vec3 A;flat in int S;uniform sampler2D t[${SLOTS}];out vec4 o;
void main(){vec4 c=vec4(1);switch(S&15){${Array.from({ length: SLOTS }, (_, i) =>
  `case ${i}:c=texture(t[${i}],U/vec2(textureSize(t[${i}],0)));break;`).join('')}default:break;}
vec2 w=vec2(length(vec2(dFdx(E.x),dFdy(E.x))),length(vec2(dFdx(E.y),dFdy(E.y))));
if(S>=${EDGE}){vec2 d=clamp(min(E,1.-E)/max(w,1e-7),0.,1.);c*=d.x*d.y;}
o=vec4(clamp(c.rgb*M.rgb+A*c.a,0.,c.a),c.a)*M.a;}`;

/** A texture that takes part in batches. @internal */
export interface Tex {
  gl: WebGLTexture;
  w: number;
  h: number;
  /** Batch it is bound in, and where. */
  batch: number;
  slot: number;
}
/** A texture to draw into. @internal */
export interface Target extends Tex {
  fb: WebGLFramebuffer;
}
type Page = Tex & { shelves: { y: number; h: number; x: number }[]; end: number; used: number; gen: number };
/** A painted piece of a picture in a page. */
type Region = { page: Page; gen: number; x: number; y: number; w: number; h: number; version: number };
/** A picture at one size, split into tiles when it is large. */
type Raster = { sx: number; sy: number; x: number; y: number; w: number; h: number; tiles: Map<number, Region>; last: number };
type Cache = { epoch: number; rasters: Raster[] };
/** What the renderer remembers of an object. */
type Memory = {
  epoch: number;
  /** Size and place on the canvas at the last render, and renders since each changed. */
  sx: number;
  sy: number;
  x: number;
  y: number;
  still: number;
  rest: number;
  layer?: Layer;
};
/** An object drawn into a texture of its own, for filters and `cacheAsBitmap`. */
type Layer = { target: Target; stamp: number; m: Mat; x: number; y: number; w: number; h: number; used: number };

/** Parts of the renderer that are published only when used. @internal */
export const extras = {
  /** Mix a texture with what is behind it. */
  blend: undefined as ((r: WebGLRenderer, source: Target, x: number, y: number, w: number, h: number, mode: string) => void) | undefined,
  /** Run filters over a target; gives back the target with the result. */
  filter: undefined as ((r: WebGLRenderer, target: Target, fx: FilterData[], m: Readonly<Mat>) => Target) | undefined,
  /** How far filters reach beyond the object. */
  reach: undefined as ((fx: FilterData[], m: Readonly<Mat>) => [number, number]) | undefined,
};
/** Blend modes the graphics chip does by itself on an opaque stage. */
const native: Record<string, number> = { 'linear-dodge': 1, screen: 2, multiply: 3, erase: 4, alpha: 5 };

/** @internal */
export class WebGLRenderer implements Renderer, View {
  readonly stats = { draws: 0, objects: 0, textures: 0 };
  readonly gl: WebGL2RenderingContext;
  width = 1;
  height = 1;
  /** The texture being drawn into; undefined is the canvas. */
  target: Target | undefined;
  /** Where the target's corner is on the canvas. */
  private ox = 0;
  private oy = 0;
  /** Transform and colors of each nesting level: a b c d x y, multipliers r g b a, offsets r g b. */
  private s = new Float64Array(LEVEL * 64);
  private at = 0;
  private data = new ArrayBuffer(QUADS * 4 * 32);
  private f32 = new Float32Array(this.data);
  private u16 = new Uint16Array(this.data);
  private i16 = new Int16Array(this.data);
  private count = 0;
  private batch = 1;
  private bound: Tex[] = [];
  private units: (WebGLTexture | null)[] = [];
  private mode = 0;
  private clip: Box | null = null;
  private program!: WebGLProgram;
  private viewAt!: WebGLUniformLocation;
  private vao!: WebGLVertexArrayObject;
  private buffer!: WebGLBuffer;
  private pages: Page[] = [];
  private pool: Target[] = [];
  private garbage: Target[] = [];
  private layers = new Set<Memory>();
  /** Changes when the graphics context was lost: everything on it is gone. */
  private epoch = 1;
  private paint = 0;
  private tidied = 0;
  private cleared = 0;
  private canvas = document.createElement('canvas');
  private ctx = this.canvas.getContext('2d')!;
  private node: DisplayObject | undefined;
  private rough = false;
  private sharp = false;
  private timer = 0;
  private view: Mat = [1, 0, 0, 1, 0, 0];
  private maxTexture = 4096;

  constructor(private surface: HTMLCanvasElement, private stage: Stage) {
    const gl = surface.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance' });
    if (!gl) throw Error('WebGL 2 is not available.');
    this.gl = gl;
    this.canvas.width = this.canvas.height = TILE + 2;
    this.start();
    surface.addEventListener('webglcontextlost', this.lost);
    surface.addEventListener('webglcontextrestored', this.restored);
  }
  private lost = (e: Event) => e.preventDefault();
  private restored = () => {
    this.epoch++;
    this.pages = [];
    this.pool = [];
    this.garbage = [];
    this.layers.clear();
    this.stats.textures = 0;
    this.start();
    this.stage._redraw();
  };
  /** Build a program. `attributes` get the places 0, 1, 2... */
  compile(vertex: string, fragment: string, attributes: string[]): WebGLProgram {
    const gl = this.gl, program = gl.createProgram()!;
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) throw Error('Shader: ' + gl.getShaderInfoLog(shader));
    }
    attributes.forEach((name, i) => gl.bindAttribLocation(program, i, name));
    gl.linkProgram(program);
    return program;
  }
  private start(): void {
    const gl = this.gl;
    this.units = [];
    this.maxTexture = Math.min(4096, gl.getParameter(gl.MAX_TEXTURE_SIZE) as number);
    this.program = this.compile(VERTEX, FRAGMENT, ['p', 'u', 'e', 'm', 'a', 's']);
    gl.useProgram(this.program);
    this.viewAt = gl.getUniformLocation(this.program, 'v')!;
    gl.uniform1iv(gl.getUniformLocation(this.program, 't'), Array.from({ length: SLOTS }, (_, i) => i));
    this.vao = gl.createVertexArray()!;
    gl.bindVertexArray(this.vao);
    this.buffer = gl.createBuffer()!;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    const layout = [
      [2, gl.FLOAT, false, 0], [2, gl.UNSIGNED_SHORT, false, 8], [2, gl.UNSIGNED_SHORT, true, 12],
      [4, gl.SHORT, true, 16], [3, gl.SHORT, true, 24], [1, gl.SHORT, false, 30],
    ] as const;
    layout.forEach(([size, type, norm, offset], i) => {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, size, type, norm, 32, offset);
    });
    const index = new Uint16Array(QUADS * 6);
    for (let i = 0, v = 0; i < index.length; i += 6, v += 4) index.set([v, v + 1, v + 2, v + 1, v + 3, v + 2], i);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, index, gl.STATIC_DRAW);
    gl.enable(gl.BLEND);
    this.mode = -1;
  }
  resize(width: number, height: number): void {
    this.width = width;
    this.height = height;
  }
  dispose(): void {
    clearTimeout(this.timer);
    this.surface.removeEventListener('webglcontextlost', this.lost);
    this.surface.removeEventListener('webglcontextrestored', this.restored);
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }

  render(stage: Stage, view: Mat, background: number): void {
    const gl = this.gl;
    if (gl.isContextLost()) return;
    this.paint++;
    this.stats.draws = this.stats.objects = 0;
    this.view = view;
    this.rough = false;
    this.ox = this.oy = 0;
    this.clip = null;
    this.use(undefined);
    this.blending(0);
    gl.clearColor((background >> 16) / 255, ((background >> 8) & 255) / 255, (background & 255) / 255, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    this.at = 0;
    this.s.set([...view, 1, 1, 1, 1, 0, 0, 0]);
    stage._render(this);
    this.flush();
    this.sharp = false;
    if (this.paint - this.tidied > 90) this.tidy();
    // Paint what was drawn at a near size exactly, once the movie comes to rest.
    clearTimeout(this.timer);
    if (this.rough) this.timer = window.setTimeout(() => {
      this.sharp = true;
      stage._redraw();
    }, 150);
  }
  /** Let go of the textures of objects that are no longer drawn. */
  private tidy(): void {
    this.tidied = this.paint;
    for (const memory of this.layers)
      if (!memory.layer || memory.layer.used < this.paint - 60) {
        if (memory.layer) this.pool.push(memory.layer.target);
        memory.layer = undefined;
        this.layers.delete(memory);
      }
    while (this.pool.length > 12) this.drop(this.pool.shift()!);
  }
  private drop(tex: Tex & { fb?: WebGLFramebuffer }): void {
    this.unbind(tex.gl);
    this.gl.deleteTexture(tex.gl);
    if (tex.fb) this.gl.deleteFramebuffer(tex.fb);
    this.stats.textures--;
  }

  // ---- Batches

  /** Draw the quads collected so far. */
  flush(): void {
    const gl = this.gl;
    if (this.count) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
      gl.bufferData(gl.ARRAY_BUFFER, this.f32.subarray(0, this.count * 32), gl.DYNAMIC_DRAW);
      for (let i = 0; i < this.bound.length; i++) {
        this.bind(i, this.bound[i].gl);
      }
      gl.drawElements(gl.TRIANGLES, this.count * 6, gl.UNSIGNED_SHORT, 0);
      this.stats.draws++;
      this.count = 0;
    }
    this.bound.length = 0;
    this.batch++;
    if (this.garbage.length) this.pool.push(...this.garbage.splice(0));
  }
  /** Give the program, buffers and blending back to the batches after drawing something else. */
  resume(): void {
    const gl = this.gl;
    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);
    gl.enable(gl.BLEND);
    this.mode = -1;
    this.use(this.target);
    this.blending(0);
  }
  private blending(mode: number): void {
    if (mode === this.mode) return;
    this.flush();
    this.mode = mode;
    const gl = this.gl;
    if (mode === 1) gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    else if (mode === 2) gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_COLOR, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    else if (mode === 3) gl.blendFuncSeparate(gl.DST_COLOR, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    else if (mode === 4) gl.blendFunc(gl.ZERO, gl.ONE_MINUS_SRC_ALPHA);
    else if (mode === 5) gl.blendFunc(gl.ZERO, gl.SRC_ALPHA);
    else gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }
  private slot(tex: Tex): number {
    if (tex.batch === this.batch) return tex.slot;
    if (this.bound.length === SLOTS) this.flush();
    tex.batch = this.batch;
    tex.slot = this.bound.length;
    this.bound.push(tex);
    return tex.slot;
  }
  /** Put a texture in a unit, and make that unit the current one. */
  bind(unit: number, texture: WebGLTexture | null): void {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    if (this.units[unit] === texture) return;
    this.units[unit] = texture;
    gl.bindTexture(gl.TEXTURE_2D, texture);
  }
  /** A texture that is drawn into must not be in any unit. */
  unbind(texture: WebGLTexture): void {
    for (let i = 0; i < SLOTS; i++) if (this.units[i] === texture) this.bind(i, null);
  }
  /** Draw into a target from now on, or into the canvas. */
  use(target: Target | undefined): void {
    this.flush();
    const gl = this.gl;
    this.target = target;
    if (target) this.unbind(target.gl);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target?.fb ?? null);
    const w = target?.w ?? this.width, h = target?.h ?? this.height;
    gl.viewport(0, 0, w, h);
    gl.uniform4f(this.viewAt, 2 / w, (target ? 2 : -2) / h, -1, target ? -1 : 1);
    this.scissor();
  }
  private scissor(): void {
    const gl = this.gl, c = this.clip;
    if (!c) {
      gl.disable(gl.SCISSOR_TEST);
      return;
    }
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(c[0], this.target ? c[1] : this.height - c[3], Math.max(0, c[2] - c[0]), Math.max(0, c[3] - c[1]));
  }
  /** A transparent target of at least this size. Leaves it bound: call `use` after. */
  acquire(w: number, h: number): Target {
    const gl = this.gl;
    // Sizes in steps, so targets of objects that grow a little can be used again.
    w = Math.max(1, Math.min(this.maxTexture, Math.ceil(w / 64) * 64));
    h = Math.max(1, Math.min(this.maxTexture, Math.ceil(h / 64) * 64));
    const at = this.pool.findIndex((t) => t.w === w && t.h === h);
    let target = at >= 0 ? this.pool.splice(at, 1)[0] : undefined;
    if (!target) {
      target = { ...this.texture(w, h), fb: gl.createFramebuffer()! };
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target.gl, 0);
    } else gl.bindFramebuffer(gl.FRAMEBUFFER, target.fb);
    gl.disable(gl.SCISSOR_TEST);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    return target;
  }
  /** Return a target for reuse, once what was drawn from it is on the screen. */
  release(target: Target): void {
    this.garbage.push(target);
  }
  private texture(w: number, h: number): Tex {
    const gl = this.gl, tex = gl.createTexture()!;
    this.bind(0, tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.stats.textures++;
    return { gl: tex, w, h, batch: 0, slot: 0 };
  }
  /**
   * Add a quad. The corners are in the coordinates of the current level; `u0` to `v1` are texture
   * pixels. `soft` smooths the quad's own edges, for artwork that fills it to the border.
   */
  private quad(
    tex: Tex | null, x0: number, y0: number, x1: number, y1: number, u0: number, v0: number, u1: number, v1: number,
    soft: boolean, tx = 0, ty = 0,
  ): void {
    const s = this.s, at = this.at, a = s[at], b = s[at + 1], c = s[at + 2], d = s[at + 3];
    if (soft) {
      // Half a pixel more on each side, where the edge fades out.
      const ex = 0.5 / (Math.hypot(a, b) || 1), ey = 0.5 / (Math.hypot(c, d) || 1);
      const du = ((u1 - u0) * ex) / (x1 - x0 || 1), dv = ((v1 - v0) * ey) / (y1 - y0 || 1);
      x0 -= ex;
      x1 += ex;
      y0 -= ey;
      y1 += ey;
      u0 -= du;
      u1 += du;
      v0 -= dv;
      v1 += dv;
    }
    const x = s[at + 4] + tx, y = s[at + 5] + ty;
    const ax = a * x0 + c * y0 + x, ay = b * x0 + d * y0 + y, bx = a * x1 + c * y0 + x, by = b * x1 + d * y0 + y;
    const cx = a * x0 + c * y1 + x, cy = b * x0 + d * y1 + y, dx = a * x1 + c * y1 + x, dy = b * x1 + d * y1 + y;
    const w = this.target?.w ?? this.width, h = this.target?.h ?? this.height;
    if ((ax < 0 && bx < 0 && cx < 0 && dx < 0) || (ay < 0 && by < 0 && cy < 0 && dy < 0) ||
      (ax > w && bx > w && cx > w && dx > w) || (ay > h && by > h && cy > h && dy > h)) return;
    if (this.count === QUADS) this.flush();
    const slot = (tex ? this.slot(tex) : RECT) + (soft ? EDGE : 0);
    const f = this.f32, u = this.u16, n = this.i16;
    const U0 = clamp16((u0 + 8) * 16), U1 = clamp16((u1 + 8) * 16), V0 = clamp16((v0 + 8) * 16), V1 = clamp16((v1 + 8) * 16);
    const mr = Math.min(3.99, s[at + 6]) * 8191.75, mg = Math.min(3.99, s[at + 7]) * 8191.75, mb = Math.min(3.99, s[at + 8]) * 8191.75;
    const ma = Math.min(1, s[at + 9]) * 8191.75;
    const ar = offset(s[at + 10]), ag = offset(s[at + 11]), ab = offset(s[at + 12]);
    for (let i = 0, p = this.count * 32; i < 4; i++, p += 8) {
      const q = p * 2;
      f[p] = i === 0 ? ax : i === 1 ? bx : i === 2 ? cx : dx;
      f[p + 1] = i === 0 ? ay : i === 1 ? by : i === 2 ? cy : dy;
      u[q + 4] = i & 1 ? U1 : U0;
      u[q + 5] = i & 2 ? V1 : V0;
      u[q + 6] = i & 1 ? 65535 : 0;
      u[q + 7] = i & 2 ? 65535 : 0;
      n[q + 8] = mr;
      n[q + 9] = mg;
      n[q + 10] = mb;
      n[q + 11] = ma;
      n[q + 12] = ar;
      n[q + 13] = ag;
      n[q + 14] = ab;
      n[q + 15] = slot;
    }
    this.count++;
    this.stats.objects++;
  }

  // ---- Levels

  private push(): number {
    const from = this.at, to = (this.at += LEVEL);
    if (to + LEVEL > this.s.length) {
      const more = new Float64Array(this.s.length * 2);
      more.set(this.s);
      this.s = more;
    }
    this.s.copyWithin(to, from, from + LEVEL);
    return to;
  }
  /** Put a matrix on the current level, after the ones above it. */
  private transform(a: number, b: number, c: number, d: number, x: number, y: number): void {
    const s = this.s, at = this.at, pa = s[at], pb = s[at + 1], pc = s[at + 2], pd = s[at + 3];
    s[at] = pa * a + pc * b;
    s[at + 1] = pb * a + pd * b;
    s[at + 2] = pa * c + pc * d;
    s[at + 3] = pb * c + pd * d;
    s[at + 4] += pa * x + pc * y;
    s[at + 5] += pb * x + pd * y;
  }
  private color(ct: number[]): void {
    const s = this.s, at = this.at;
    for (let i = 0; i < 3; i++) {
      s[at + 10 + i] += ct[4 + i] * s[at + 6 + i];
      s[at + 6 + i] *= ct[i];
    }
  }
  /** From the current level to the target's pixels. */
  matrix(): Mat {
    return Array.from(this.s.subarray(this.at, this.at + 6)) as Mat;
  }
  save(a: number, b: number, c: number, d: number, x: number, y: number, alpha: number, tint?: number): void {
    const at = this.push();
    this.transform(a, b, c, d, x, y);
    this.s[at + 9] *= alpha;
    if (tint !== undefined) {
      this.s[at + 6] *= (tint >> 16) / 255;
      this.s[at + 7] *= ((tint >> 8) & 255) / 255;
      this.s[at + 8] *= (tint & 255) / 255;
    }
  }
  restore(): void {
    this.at -= LEVEL;
  }

  // ---- Objects

  child(node: DisplayObject): void {
    if (node._visible && !node._masks) this.draw(node);
  }
  private draw(node: DisplayObject): void {
    if (node._alpha <= 0) return;
    const at = this.push(), m = node._seen();
    this.transform(m[0], m[1], m[2], m[3], m[4], m[5]);
    this.s[at + 9] *= node._alpha;
    if (node._ct) this.color(node._ct);
    const was = this.node;
    this.node = node;
    if (node._blend || node._fx || node._mask || node._cached) this.special(node);
    else node._render(this);
    this.node = was;
    this.at = at - LEVEL;
  }
  /** Draw an object that has a mask, filters, a blend mode or a cache. */
  private special(node: DisplayObject): void {
    const mask = node._mask;
    if (!mask) {
      this.layered(node);
      return;
    }
    const rect = maskRect(mask, this.worldOf(mask));
    if (rect) this.clipped(rect, () => this.layered(node));
    else this.composite(this.box(node), () => this.layered(node), () => {
      this.s.set(this.worldOf(mask.parent), this.at);
      if (mask._visible) this.draw(mask);
    }, '');
  }
  /** Matrix from an object to the target's pixels. */
  private worldOf(node: DisplayObject | null): Mat {
    const m = node && !node._isStage() ? mul(this.view, node._world()) : (this.view.slice() as Mat);
    m[4] -= this.ox;
    m[5] -= this.oy;
    return m;
  }
  private layered(node: DisplayObject): void {
    const { _fx: fx, _blend: blend } = node, filter = fx && extras.filter;
    if (filter || node._cached) this.cached(node, filter ? fx : null, blend);
    else if (!blend) node._render(this);
    else if (native[blend] && !this.target && single(node)) {
      this.blending(native[blend]);
      node._render(this);
      this.blending(0);
    } else this.composite(this.box(node), () => node._render(this), undefined, blend);
  }
  /** The part of the target an object covers, in whole pixels. */
  private box(node: DisplayObject): Box {
    const b = node._boxIn(this.matrix());
    return b ? this.seen(b) : [0, 0, 0, 0];
  }
  private seen(b: Box): Box {
    const w = this.target?.w ?? this.width, h = this.target?.h ?? this.height;
    return [Math.max(0, Math.floor(b[0]) - 2), Math.max(0, Math.floor(b[1]) - 2), Math.min(w, Math.ceil(b[2]) + 2), Math.min(h, Math.ceil(b[3]) + 2)];
  }
  /** Draw with the target's corner at a place of the current one, in neutral colors. */
  private into(target: Target, x: number, y: number, draw: () => void): void {
    const { target: old, ox, oy, clip } = this;
    this.clip = null;
    this.ox += x;
    this.oy += y;
    this.use(target);
    this.blending(0);
    const at = this.push();
    this.s[at + 4] -= x;
    this.s[at + 5] -= y;
    this.s.fill(1, at + 6, at + 10);
    this.s.fill(0, at + 10, at + LEVEL);
    draw();
    this.restore();
    this.ox = ox;
    this.oy = oy;
    this.clip = clip;
    this.use(old);
    this.blending(0);
  }
  /** Draw into a target with a transform of its own. */
  inside(target: Target, m: Mat, draw: () => void): void {
    this.into(target, 0, 0, () => {
      this.s.set(m, this.at);
      draw();
    });
  }
  /** Draw with the colors mixed toward one. */
  tinted(css: string, amount: number, draw: () => void): void {
    const rgb = parseInt(css.slice(1), 16), keep = 1 - amount;
    this.push();
    this.color([keep, keep, keep, 1, ((rgb >> 16) / 255) * amount, (((rgb >> 8) & 255) / 255) * amount, ((rgb & 255) / 255) * amount]);
    draw();
    this.restore();
  }
  /** Run filters over all that is drawn. */
  filtered(fx: FilterData[], draw: () => void): void {
    if (!extras.filter) {
      draw();
      return;
    }
    const m = this.matrix(), [rx, ry] = extras.reach!(fx, m), w = this.target?.w ?? this.width, h = this.target?.h ?? this.height;
    this.flush();
    let target = this.acquire(w + rx * 2, h + ry * 2);
    // Colors stay with what is drawn.
    const colors = this.s.slice(this.at + 6, this.at + LEVEL);
    this.into(target, -rx, -ry, () => {
      this.s.set(colors, this.at + 6);
      draw();
    });
    this.flush();
    target = extras.filter(this, target, fx, m);
    this.resume();
    const at = this.push();
    this.s.fill(1, at + 6, at + 10);
    this.s.fill(0, at + 10, at + LEVEL);
    this.blit(target, -rx, -ry, w + rx * 2, h + ry * 2);
    this.restore();
    this.release(target);
  }
  /** Draw something as one picture, through an optional mask and a blend mode. */
  private composite(box: Box, draw: () => void, mask: (() => void) | undefined, blend: string): void {
    const w = box[2] - box[0], h = box[3] - box[1];
    if (w <= 0 || h <= 0) return;
    this.flush();
    const content = this.acquire(w, h);
    this.into(content, box[0], box[1], draw);
    if (mask) {
      const shape = this.acquire(w, h);
      this.into(shape, box[0], box[1], mask);
      this.into(content, box[0], box[1], () => {
        this.blending(5);
        this.blit(shape, 0, 0, shape.w, shape.h);
      });
      this.release(shape);
    }
    this.paste(content, box[0], box[1], w, h, blend);
    this.release(content);
  }
  /** Draw a target without scaling, with the current level's colors. */
  private blit(target: Target, x: number, y: number, w: number, h: number): void {
    this.push();
    this.s.set([1, 0, 0, 1, x, y], this.at);
    this.quad(target, 0, 0, w, h, 0, 0, w, h, false);
    this.restore();
  }
  private paste(target: Target, x: number, y: number, w: number, h: number, blend: string): void {
    if (!blend || blend === 'layer') this.blit(target, x, y, w, h);
    else if ((native[blend] && !this.target) || blend === 'erase' || blend === 'alpha' || !extras.blend) {
      this.blending(native[blend] ?? 0);
      this.blit(target, x, y, w, h);
      this.blending(0);
    } else {
      // Put the object's own colors in first; the mix needs its final pixels.
      this.flush();
      const ready = this.acquire(w, h), { target: old, clip } = this;
      this.clip = null;
      this.use(ready);
      this.blending(0);
      this.blit(target, 0, 0, w, h);
      this.clip = clip;
      this.use(old);
      extras.blend(this, ready, Math.round(x), Math.round(y), w, h, blend);
      this.resume();
      this.release(ready);
    }
  }
  /** Draw an object from its own texture, painting it again only when it changed. */
  private cached(node: DisplayObject, fx: FilterData[] | null, blend: string): void {
    const memory = this.remember(node), m = this.matrix();
    let layer = memory.layer;
    const moved = layer ? Math.abs(layer.m[0] - m[0]) + Math.abs(layer.m[1] - m[1]) + Math.abs(layer.m[2] - m[2]) + Math.abs(layer.m[3] - m[3]) : 1;
    if (!layer || node._changed > layer.stamp || moved > 1e-6 || this.sharp) {
      if (layer) this.release(layer.target);
      memory.layer = undefined;
      const s = this.s, p = this.at - LEVEL, parent: Mat = [s[p], s[p + 1], s[p + 2], s[p + 3], 0, 0];
      const [rx, ry] = fx ? extras.reach!(fx, parent) : [0, 0];
      const b = node._boxIn(m);
      if (!b) return;
      const box: Box = [Math.floor(b[0]) - rx - 2, Math.floor(b[1]) - ry - 2, Math.ceil(b[2]) + rx + 2, Math.ceil(b[3]) + ry + 2];
      // Far larger than the screen: keep the part that can be seen.
      if (box[2] - box[0] > this.maxTexture || box[3] - box[1] > this.maxTexture) {
        const w = this.target?.w ?? this.width, h = this.target?.h ?? this.height;
        box[0] = Math.max(box[0], -rx);
        box[1] = Math.max(box[1], -ry);
        box[2] = Math.min(box[2], w + rx);
        box[3] = Math.min(box[3], h + ry);
      }
      const w = box[2] - box[0], h = box[3] - box[1];
      if (w <= 0 || h <= 0) return;
      this.flush();
      let target = this.acquire(w, h);
      this.into(target, box[0], box[1], () => node._render(this));
      if (fx) {
        this.flush();
        target = extras.filter!(this, target, fx, parent);
        this.resume();
      }
      layer = memory.layer = { target, stamp: core.paint, m, x: box[0] - m[4], y: box[1] - m[5], w, h, used: 0 };
      this.layers.add(memory);
    }
    layer.used = this.paint;
    let x = m[4] + layer.x, y = m[5] + layer.y;
    // Sharp on whole pixels while it stands still, smooth while it moves.
    if (layer.m[4] === m[4] && layer.m[5] === m[5]) {
      x = Math.round(x);
      y = Math.round(y);
    }
    layer.m = m;
    this.paste(layer.target, x, y, layer.w, layer.h, blend);
  }
  private remember(node: DisplayObject): Memory {
    const memory = node._gpu as Memory | undefined;
    return memory?.epoch === this.epoch ? memory : (node._gpu = { epoch: this.epoch, sx: NaN, sy: 0, x: 0, y: 0, still: 0, rest: 0 });
  }
  masked(content: () => void, masks: DisplayObject[], paint?: () => void): void {
    const m = this.matrix();
    if (paint) {
      // A mask the camera blurs or tilts reaches past its own outline: the whole picture is in play.
      this.composite([0, 0, this.target?.w ?? this.width, this.target?.h ?? this.height], content, paint, '');
      return;
    }
    if (masks.length === 1) {
      const rect = maskRect(masks[0], mul(m, masks[0]._seen()));
      if (rect) {
        this.clipped(rect, content);
        return;
      }
    }
    const b = emptyBox();
    for (const mask of masks) if (mask._visible) mask._grow(b, mul(m, mask._seen()));
    this.composite(this.seen(b), content, () => {
      for (const mask of masks) if (mask._visible) this.draw(mask);
    }, '');
  }
  private clipped(box: Box, draw: () => void): void {
    const old = this.clip;
    this.flush();
    this.clip = old ? [Math.max(old[0], box[0]), Math.max(old[1], box[1]), Math.min(old[2], box[2]), Math.min(old[3], box[3])] : box;
    if (this.clip[0] < this.clip[2] && this.clip[1] < this.clip[3]) {
      this.scissor();
      draw();
      this.flush();
    }
    this.clip = old;
    this.scissor();
  }

  // ---- Pictures

  rect(x: number, y: number, w: number, h: number, rgb: number, alpha: number): void {
    const at = this.push(), s = this.s;
    s[at + 6] = ((rgb >> 16) / 255) * s[at + 6] + s[at + 10];
    s[at + 7] = (((rgb >> 8) & 255) / 255) * s[at + 7] + s[at + 11];
    s[at + 8] = ((rgb & 255) / 255) * s[at + 8] + s[at + 12];
    s[at + 10] = s[at + 11] = s[at + 12] = 0;
    s[at + 9] *= alpha;
    this.quad(null, x, y, x + w, y + h, 0, 0, 0, 0, true);
    this.restore();
  }
  image(image: ImageSource, sx: number, sy: number, sw: number, sh: number, x: number, y: number, w: number, h: number): void {
    const tex = this.upload(image), k = tex.w / image.width, l = tex.h / image.height, s = this.s, at = this.at;
    // A turned picture needs its edges smoothed; upright ones must meet without a gap.
    const turned = !!(s[at + 1] || s[at + 2]);
    this.quad(tex, x, y, x + w, y + h, sx * k, sy * l, (sx + sw) * k, (sy + sh) * l, turned);
  }
  private upload(image: ImageSource): Tex {
    const gl = this.gl;
    let cache = image.cache as (Tex & { version: number; epoch: number }) | undefined;
    if (cache && cache.version === image.version && cache.epoch === this.epoch) return cache;
    this.flush();
    if (cache && cache.epoch === this.epoch) this.drop(cache);
    let { source } = image, { width: w, height: h } = image;
    if (w > this.maxTexture - 16 || h > this.maxTexture - 16) {
      const k = (this.maxTexture - 16) / Math.max(w, h), small = document.createElement('canvas');
      w = small.width = Math.max(1, Math.round(w * k));
      h = small.height = Math.max(1, Math.round(h * k));
      small.getContext('2d')!.drawImage(source as CanvasImageSource, 0, 0, w, h);
      source = small;
    }
    const smooth = image.smoothing !== false, mip = smooth && Math.max(w, h) > 64;
    const tex = gl.createTexture()!;
    this.bind(0, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, smooth ? gl.LINEAR : gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : smooth ? gl.LINEAR : gl.NEAREST);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, source as TexImageSource);
    if (mip) gl.generateMipmap(gl.TEXTURE_2D);
    this.stats.textures++;
    cache = image.cache = { gl: tex, w, h, batch: 0, slot: 0, version: image.version, epoch: this.epoch };
    return cache!;
  }
  picture(p: Picture): void {
    if (p.solid !== undefined) {
      const b = p.box;
      this.rect(b[0], b[1], b[2] - b[0], b[3] - b[1], p.solid, 1);
      return;
    }
    const s = this.s, at = this.at, a = s[at], b = s[at + 1], c = s[at + 2], d = s[at + 3], x = s[at + 4], y = s[at + 5];
    const sx = Math.hypot(a, b), sy = Math.hypot(c, d), box = p.box;
    if (!(sx > 1e-5 && sy > 1e-5) || !(box[2] > box[0] || box[3] > box[1])) return;
    if (this.hidden(box, a, b, c, d, x, y)) return;
    // An object that stands still is drawn sharp, on whole pixels.
    let steady = this.sharp, rest = this.sharp;
    const node = this.node;
    if (node) {
      const memory = this.remember(node), first = memory.sx !== memory.sx;
      if (first || (Math.abs(memory.sx - sx) < 1e-4 * sx && Math.abs(memory.sy - sy) < 1e-4 * sy)) memory.still++;
      else memory.still = 0;
      if (first || (memory.x === x + this.ox && memory.y === y + this.oy)) memory.rest++;
      else memory.rest = 0;
      memory.sx = sx;
      memory.sy = sy;
      memory.x = x + this.ox;
      memory.y = y + this.oy;
      steady ||= first || memory.still > 5;
      rest ||= first || memory.rest > 1;
    }
    const raster = this.raster(p, sx, sy, steady), kx = 1 / raster.sx, ky = 1 / raster.sy;
    let tx = 0, ty = 0;
    if (rest && !b && !c) {
      tx = Math.round(x) - x;
      ty = Math.round(y) - y;
    }
    const tiled = raster.w > TILE || raster.h > TILE;
    for (let row = 0, top = 0; top < raster.h; row++, top += TILE)
      for (let col = 0, left = 0; left < raster.w; col++, left += TILE) {
        const w = Math.min(TILE, raster.w - left), h = Math.min(TILE, raster.h - top), px = raster.x + left, py = raster.y + top;
        if (tiled && this.hidden([px * kx, py * ky, (px + w) * kx, (py + h) * ky], a, b, c, d, x, y)) continue;
        const r = this.tile(p, raster, row * 256 + col, px, py, w, h);
        this.quad(r.page, px * kx, py * ky, (px + w) * kx, (py + h) * ky, r.x + 1, r.y + 1, r.x + 1 + w, r.y + 1 + h, false, tx, ty);
      }
  }
  /** Is a box completely outside the target? */
  private hidden(box: Box, a: number, b: number, c: number, d: number, x: number, y: number): boolean {
    const hw = (box[2] - box[0]) / 2, hh = (box[3] - box[1]) / 2, mx = box[0] + hw, my = box[1] + hh;
    const px = a * mx + c * my + x, py = b * mx + d * my + y;
    const rx = Math.abs(a) * hw + Math.abs(c) * hh + 2, ry = Math.abs(b) * hw + Math.abs(d) * hh + 2;
    return px + rx < 0 || py + ry < 0 || px - rx > (this.target?.w ?? this.width) || py - ry > (this.target?.h ?? this.height);
  }
  /** Find or plan the painting of a picture at a size. */
  private raster(p: Picture, sx: number, sy: number, steady: boolean): Raster {
    let cache = p.cache as Cache | undefined;
    if (!cache || cache.epoch !== this.epoch) cache = p.cache = { epoch: this.epoch, rasters: [] } as Cache;
    const list = cache.rasters, b = p.box;
    let near: Raster | undefined, best = Infinity;
    for (const r of list) {
      const u = r.sx / sx, v = r.sy / sy;
      // Close enough that no pixel moves noticeably.
      if (Math.abs(u - 1) * r.w < 0.2 && Math.abs(v - 1) * r.h < 0.2 && this.covers(r, b)) {
        r.last = this.paint;
        return r;
      }
      const off = Math.abs(Math.log(u)) + Math.abs(Math.log(v));
      if (u > 0.79 && u < 2.2 && v > 0.79 && v < 2.2 && off < best && this.covers(r, b)) {
        near = r;
        best = off;
      }
    }
    if (near && (!steady || (list.length > 5 && !this.sharp))) {
      this.rough = true;
      near.last = this.paint;
      return near;
    }
    if (!steady) {
      // A little larger than needed, so growing artwork isn't painted every frame.
      const step = (v: number) => 2 ** (Math.ceil(Math.log2(v) * 2) / 2);
      sx = step(sx);
      sy = step(sy);
      this.rough = true;
    }
    // Too many pixels for anything but a giant zoom: stay below 16,000 across.
    const limit = 16000 / Math.max((b[2] - b[0]) * sx, (b[3] - b[1]) * sy);
    if (limit < 1) {
      sx *= limit;
      sy *= limit;
    }
    const x = Math.floor(b[0] * sx) - 1, y = Math.floor(b[1] * sy) - 1;
    const w = Math.ceil(b[2] * sx) + 1 - x, h = Math.ceil(b[3] * sy) + 1 - y;
    // Text that changed keeps its place in the texture.
    const old = list.find((r) => r.sx === sx && r.sy === sy);
    if (old) {
      if (old.w > TILE || old.h > TILE || w > TILE || h > TILE) old.tiles.clear();
      return Object.assign(old, { x, y, w, h, last: this.paint });
    }
    if (list.length >= 8) list.splice(list.indexOf(list.reduce((least, r) => (r.last < least.last ? r : least))), 1);
    const made: Raster = { sx, sy, x, y, w, h, tiles: new Map(), last: this.paint };
    list.push(made);
    return made;
  }
  /** Was a raster made for the picture's present area? */
  private covers(r: Raster, b: Box): boolean {
    return r.x === Math.floor(b[0] * r.sx) - 1 && r.y === Math.floor(b[1] * r.sy) - 1 &&
      r.x + r.w === Math.ceil(b[2] * r.sx) + 1 && r.y + r.h === Math.ceil(b[3] * r.sy) + 1;
  }
  private tile(p: Picture, raster: Raster, key: number, x: number, y: number, w: number, h: number): Region {
    let region = raster.tiles.get(key);
    const alive = !!region && region.gen === region.page.gen;
    if (region && alive && region.version === p.version) {
      region.page.used = this.paint;
      return region;
    }
    // Changed text and drawings go into their old place when they fit.
    const reuse = region && alive && region.w >= w + 2 && region.h >= h + 2 ? region : undefined;
    if (reuse && reuse.page.batch === this.batch) this.flush();
    const room = (size: number, step: number) => (p.version ? Math.min(TILE + 2, Math.ceil(size / step) * step) : size);
    region = reuse ?? this.allot(room(w + 2, 32), room(h + 2, 8));
    region.version = p.version;
    raster.tiles.set(key, region);
    const { ctx, gl } = this;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w + 2, h + 2);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, w + 2, h + 2);
    ctx.clip();
    ctx.setTransform(raster.sx, 0, 0, raster.sy, 1 - x, 1 - y);
    try {
      p.paint(ctx, Math.max(raster.sx, raster.sy));
    } catch (error) {
      core.report(error);
    }
    ctx.restore();
    this.bind(0, region.page.gl);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, region.x, region.y, w + 2, h + 2, gl.RGBA, gl.UNSIGNED_BYTE, this.canvas);
    region.page.used = this.paint;
    return region;
  }
  /** Find room in the texture pages. */
  private allot(w: number, h: number): Region {
    for (const page of this.pages) {
      const region = place(page, w, h);
      if (region) return region;
    }
    let page: Page | undefined;
    if (this.pages.length >= 6) {
      page = this.pages.reduce((old, next) => (next.used < old.used ? next : old));
      if (page.used < this.paint) {
        this.flush();
        empty(page);
      } else {
        // All in use now: start over, at most now and then, so old sizes don't pile up.
        page = undefined;
        if (this.paint - this.cleared > 200) {
          this.cleared = this.paint;
          this.flush();
          for (const old of this.pages) empty(old);
          page = this.pages[0];
        }
      }
    }
    if (!page) {
      page = { ...this.texture(PAGE, PAGE), shelves: [], end: 0, used: this.paint, gen: 1 };
      this.pages.push(page);
    }
    return place(page, w, h)!;
  }
}
const clamp16 = (v: number) => (v < 0 ? 0 : v > 65535 ? 65535 : v);
const offset = (v: number) => (v < -1 ? -1 : v > 1 ? 1 : v) * 32767;
function empty(page: Page): void {
  page.gen++;
  page.shelves = [];
  page.end = 0;
}
/** Shelves of similar height, filled left to right. */
function place(page: Page, w: number, h: number): Region | undefined {
  let shelf = page.shelves.find((s) => s.h >= h && s.h <= h * 1.4 + 8 && PAGE - s.x >= w);
  if (!shelf && PAGE - page.end >= h) {
    shelf = { y: page.end, h: Math.min(PAGE - page.end, Math.ceil(h / 8) * 8), x: 0 };
    page.end += shelf.h;
    page.shelves.push(shelf);
  }
  shelf ??= page.shelves.find((s) => s.h >= h && PAGE - s.x >= w);
  if (!shelf) return undefined;
  const region = { page, gen: page.gen, x: shelf.x, y: shelf.y, w, h, version: 0 };
  shelf.x += w;
  return region;
}
type Inner = DisplayObject & { _children?: DisplayObject[]; _graphics?: unknown; _art?: Picture };
/** Does the object draw one thing only, so a blend mode needs no picture of the whole? */
function single(node: DisplayObject): boolean {
  let only = node as Inner;
  while (only._children) {
    if (only._graphics || only._children.length > 1) return false;
    if (!only._children.length) return true;
    only = only._children[0] as Inner;
    if (only._blend || only._fx || only._mask) return false;
  }
  return true;
}
/** The whole-pixel rectangle a mask shows, when it is a plain upright rectangle. */
function maskRect(mask: DisplayObject, m: Mat): Box | null {
  let only = mask as Inner;
  for (;;) {
    if (only._alpha < 1 || !only._visible || only._blend || only._fx || only._mask) return null;
    if (!only._children) break;
    if (only._children.length !== 1 || only._graphics) return null;
    only = only._children[0] as Inner;
    m = mul(m, only._matrix());
  }
  if (only._art?.solid === undefined || ((m[1] || m[2]) && (m[0] || m[3]))) return null;
  const b = emptyBox();
  growBox(b, only._art.box, m);
  return b.map(Math.round) as Box;
}
