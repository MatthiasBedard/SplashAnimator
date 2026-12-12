import type { Bounds } from '../../geometry/src/layout';
import type { Batch, cameraRenderer } from './camera-render';

type Lens = Pick<ReturnType<typeof cameraRenderer>, 'c' | 'x0' | 'y0' | 'focal' | 'sourceRect'>;
type Texture = {
  handle: WebGLTexture;
  left: number;
  top: number;
  width: number;
  height: number;
  pixels: number;
  bounded: boolean;
};

// The web exporter embeds this function verbatim. One compositor per window,
// shared by its previews and player. Only the final composite crosses into 2D.
export function createCameraGPU() {
  if (typeof document === 'undefined') return;
  const canvas = document.createElement('canvas');
  const source = document.createElement('canvas');
  const gl = canvas.getContext('webgl2', {
    alpha: true,
    premultipliedAlpha: true,
    antialias: false,
    depth: false,
    stencil: false,
  });
  if (!gl) return;
  let lost = false;
  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
    lost = true;
  });
  let restored: ReturnType<typeof init>;
  canvas.addEventListener('webglcontextrestored', () => {
    restored = init();
    lost = false;
  });

  function init() {
    const g = gl!;
    const maxSize = Math.min(
      8192,
      g.getParameter(g.MAX_TEXTURE_SIZE),
      g.getParameter(g.MAX_RENDERBUFFER_SIZE),
    );
    function shader(type: number, code: string) {
      const result = g.createShader(type)!;
      g.shaderSource(result, code);
      g.compileShader(result);
      return result;
    }
    const program = g.createProgram();
    if (!program) return;
    const vert = shader(
      g.VERTEX_SHADER,
      `#version 300 es
      uniform vec4 rect;
      uniform vec3 origin,u,v;
      uniform vec2 center,size;
      uniform mat3 viewport;
      uniform float focal;
      uniform bool ortho,filterPass;
      uniform vec2 limits;
      out vec2 uv;
      void main(){
        uv=vec2(float(gl_VertexID & 1),float(gl_VertexID >> 1));
        if(filterPass){gl_Position=vec4(uv*2.-1.,0.,1.);return;}
        vec2 p=rect.xy+uv*rect.zw;
        vec3 q=origin+p.x*u+p.y*v;
        float w=ortho?1.:q.z;
        vec2 screen=(viewport*vec3(center*w+q.xy*focal,w)).xy;
        float n=limits.x, f=limits.y;
        float z=ortho?(2.*q.z-f-n)/(f-n):((f+n)*q.z-2.*n*f)/(f-n);
        gl_Position=vec4((screen*2./size-w)*vec2(1.,-1.),z,w);
      }`,
    );
    const frag = shader(
      g.FRAGMENT_SHADER,
      `#version 300 es
      precision highp float;
      uniform sampler2D art;
      uniform vec4 fog;
      uniform bool filterPass;
      uniform vec2 axis;
      in vec2 uv;
      out vec4 color;
      void main(){
        vec4 c=texture(art,uv);
        if(filterPass){
          // Two separable passes in screen pixels, with premultiplied edges.
          for(int i=1;i<=6;++i){
            vec2 d=float(i)*axis;
            c+=texture(art,uv-d)+texture(art,uv+d);
          }
          color=c/13.;
        }else color=vec4(mix(c.rgb,fog.rgb*c.a,fog.a),c.a);
      }`,
    );
    g.attachShader(program, vert);
    g.attachShader(program, frag);
    g.linkProgram(program);
    g.deleteShader(vert);
    g.deleteShader(frag);
    if (!g.getProgramParameter(program, g.LINK_STATUS)) return;
    g.useProgram(program);
    g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    g.blendFunc(g.ONE, g.ONE_MINUS_SRC_ALPHA);
    const uniform = (name: string) => g.getUniformLocation(program, name);
    const rect = uniform('rect'),
      origin = uniform('origin'),
      u = uniform('u'),
      v = uniform('v'),
      center = uniform('center'),
      size = uniform('size'),
      viewport = uniform('viewport'),
      focal = uniform('focal'),
      ortho = uniform('ortho'),
      limits = uniform('limits'),
      fog = uniform('fog'),
      filter = uniform('filterPass'),
      axis = uniform('axis');
    const cache = new Map<object, Texture>();
    let pixels = 0;
    function evict(key: object) {
      const entry = cache.get(key)!;
      g.deleteTexture(entry.handle);
      pixels -= entry.pixels;
      cache.delete(key);
    }
    function allocate() {
      const handle = g.createTexture()!;
      g.bindTexture(g.TEXTURE_2D, handle);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE);
      g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE);
      return handle;
    }
    const scratch: { texture: WebGLTexture; buffer: WebGLFramebuffer }[] = [];
    function freeBuffers() {
      for (const item of scratch) {
        g.deleteTexture(item.texture);
        g.deleteFramebuffer(item.buffer);
      }
      scratch.length = 0;
    }
    function buffers(width: number, height: number) {
      if (scratch.length) return true;
      for (let i = 0; i < 2; i++) {
        const texture = allocate(),
          buffer = g.createFramebuffer()!;
        scratch.push({ texture, buffer });
        g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, width, height, 0, g.RGBA, g.UNSIGNED_BYTE, null);
        g.bindFramebuffer(g.FRAMEBUFFER, buffer);
        g.framebufferTexture2D(g.FRAMEBUFFER, g.COLOR_ATTACHMENT0, g.TEXTURE_2D, texture, 0);
        if (g.checkFramebufferStatus(g.FRAMEBUFFER) !== g.FRAMEBUFFER_COMPLETE) {
          freeBuffers();
          g.bindFramebuffer(g.FRAMEBUFFER, null);
          return false;
        }
      }
      g.bindFramebuffer(g.FRAMEBUFFER, null);
      return true;
    }

    function render<T>(
      target: CanvasRenderingContext2D,
      lens: Lens,
      batches: Batch<T>[],
      draw: (ctx: CanvasRenderingContext2D, batch: Batch<T>) => void,
      bounds: (items: T[]) => Bounds | null,
      token: (items: T[]) => object | undefined,
    ) {
      const { width, height } = target.canvas;
      if (
        lost ||
        g.isContextLost() ||
        !width ||
        !height ||
        Math.max(width, height) > maxSize ||
        width * height > 16777216
      )
        return false;
      if (canvas.width !== width || canvas.height !== height) {
        freeBuffers();
        canvas.width = width;
        canvas.height = height;
        g.viewport(0, 0, width, height);
      }
      if (g.drawingBufferWidth !== width || g.drawingBufferHeight !== height) return false;
      if (batches.some((b) => b.plane?.blur) && !buffers(width, height)) return false;
      const { c, x0, y0 } = lens,
        m = target.getTransform(),
        tint = parseInt(c.fogColor.slice(1), 16);
      g.uniformMatrix3fv(viewport, false, [m.a, m.b, 0, m.c, m.d, 0, m.e, m.f, 1]);
      g.uniform2f(size, width, height);
      g.uniform2f(center, x0, y0);
      g.uniform1f(focal, c.orthographic ? c.zoom / 100 : lens.focal);
      g.uniform1i(ortho, +c.orthographic);
      g.uniform2f(limits, c.near, c.far);
      g.clear(g.COLOR_BUFFER_BIT);
      for (const batch of batches) {
        const p = batch.plane!;
        if (!p.u[2] && !p.v[2] && (p.depth < c.near || p.depth > c.far)) continue;
        const key = token(batch.items);
        let entry = key ? cache.get(key) : undefined;
        if (entry && !entry.bounded) {
          const r = lens.sourceRect(target, p);
          if (
            r.left < entry.left ||
            r.top < entry.top ||
            r.left + r.width > entry.left + entry.width ||
            r.top + r.height > entry.top + entry.height
          ) {
            evict(key!);
            entry = undefined;
          }
        }
        if (!entry) {
          const box = bounds(batch.items);
          const r = box ? null : lens.sourceRect(target, p);
          // Leave room for panning on artwork without conservative bounds.
          const left = Math.floor(box?.left ?? r!.left - r!.width / 4);
          const top = Math.floor(box?.top ?? r!.top - r!.height / 4);
          const w = Math.max(1, Math.ceil(box?.right ?? r!.left + r!.width * 1.25) - left);
          const h = Math.max(1, Math.ceil(box?.bottom ?? r!.top + r!.height * 1.25) - top);
          const scale = Math.min(
            r?.ratio ?? Math.max(1, Math.hypot(m.a, m.b)),
            Math.sqrt(4194304 / (w * h)),
            maxSize / Math.max(w, h),
          );
          const sw = Math.max(1, Math.ceil(w * scale)),
            sh = Math.max(1, Math.ceil(h * scale));
          if (source.width !== sw) source.width = sw;
          if (source.height !== sh) source.height = sh;
          const tile = source.getContext('2d')!;
          tile.resetTransform();
          tile.clearRect(0, 0, sw, sh);
          tile.save();
          tile.setTransform(scale, 0, 0, scale, -left * scale, -top * scale);
          try {
            draw(tile, batch);
          } finally {
            tile.restore();
          }
          const handle = allocate();
          g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, source);
          if (g.getError() !== g.NO_ERROR) {
            g.deleteTexture(handle);
            return false;
          }
          entry = {
            handle,
            left,
            top,
            width: sw / scale,
            height: sh / scale,
            pixels: sw * sh,
            bounded: !!box,
          };
          if (key) pixels += entry.pixels;
        }
        if (key) {
          cache.delete(key);
          cache.set(key, entry);
          while (pixels > 16777216 || cache.size > 512) evict(cache.keys().next().value!);
        }
        g.bindTexture(g.TEXTURE_2D, entry.handle);
        g.uniform4f(rect, entry.left, entry.top, entry.width, entry.height);
        g.uniform3fv(origin, p.origin);
        g.uniform3fv(u, p.u);
        g.uniform3fv(v, p.v);
        g.uniform4f(fog, (tint >> 16) / 255, ((tint >> 8) & 255) / 255, (tint & 255) / 255, p.fog);
        g.uniform1i(filter, 0);
        const radius = p.blur * Math.hypot(m.a, m.b);
        if (radius) {
          g.disable(g.BLEND);
          g.bindFramebuffer(g.FRAMEBUFFER, scratch[0].buffer);
          g.clear(g.COLOR_BUFFER_BIT);
        } else g.enable(g.BLEND);
        g.drawArrays(g.TRIANGLE_STRIP, 0, 4);
        if (!key) g.deleteTexture(entry.handle);
        if (radius) {
          g.uniform1i(filter, 1);
          g.bindFramebuffer(g.FRAMEBUFFER, scratch[1].buffer);
          g.bindTexture(g.TEXTURE_2D, scratch[0].texture);
          g.uniform2f(axis, radius / (6 * width), 0);
          g.drawArrays(g.TRIANGLE_STRIP, 0, 4);
          g.bindFramebuffer(g.FRAMEBUFFER, null);
          g.enable(g.BLEND);
          g.bindTexture(g.TEXTURE_2D, scratch[1].texture);
          g.uniform2f(axis, 0, radius / (6 * height));
          g.drawArrays(g.TRIANGLE_STRIP, 0, 4);
        }
      }
      if (g.isContextLost()) return false;
      target.save();
      target.resetTransform();
      try {
        target.drawImage(canvas, 0, 0);
      } finally {
        target.restore();
      }
      return true;
    }
    return {
      render,
      release: (key: object) => {
        if (cache.has(key)) evict(key);
      },
    };
  }
  restored = init();
  if (!restored) return;
  return {
    render: ((...args) => restored?.render(...args) ?? false) as NonNullable<
      typeof restored
    >['render'],
    release: (key: object) => restored?.release(key),
  };
}
