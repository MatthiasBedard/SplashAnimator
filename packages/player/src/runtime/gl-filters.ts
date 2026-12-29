import type { FilterData, Mat } from '../movie';
import { extras, type Target, type WebGLRenderer } from './webgl';

const FULL = `#version 300 es
out vec2 P;uniform vec2 z;void main(){vec2 c=vec2(gl_VertexID&1,gl_VertexID>>1);P=c*z;gl_Position=vec4(c*2.-1.,0,1);}`;
const HEAD = `#version 300 es
precision highp float;in vec2 P;uniform vec2 z;uniform sampler2D t;out vec4 o;`;
/** One box blur pass along `d`: two pixels with every sample. */
const BLUR = `${HEAD}uniform vec2 d;uniform ivec2 n;
void main(){vec4 s=vec4(0);int c=n.x+n.y+1;for(int i=0;i<c/2;i++)s+=2.*texture(t,(P+d*(float(i*2-n.x)+.5))/z);
if((c&1)==1)s+=texture(t,(P+d*float(n.y))/z);o=s/float(c);}`;
/** The picture's coverage moved both ways: the light and the dark side of an edge. */
const CAST = `${HEAD}uniform vec2 d;float a(vec2 p){return any(lessThan(p,vec2(0)))||any(greaterThan(p,z))?0.:texture(t,p/z).a;}
void main(){o=vec4(a(P+d),a(P-d),0,1);}`;
const COLOR = `${HEAD}uniform mat4 m;uniform vec4 k;
void main(){vec4 c=texture(t,P/z);if(c.a>0.){c.rgb/=c.a;c=clamp(m*c+k,0.,1.);c.rgb*=c.a;}o=c;}`;
/** Lay an effect over, under or inside the picture. */
const LAY = `${HEAD}uniform sampler2D q;uniform float g;uniform int kind,type,count;uniform bool knock,hide,inner;uniform vec4 c[16];uniform float at[16];
vec4 ramp(float x){if(x<=at[0])return c[0];for(int i=1;i<count;i++)if(x<at[i])return mix(c[i-1],c[i],(x-at[i-1])/max(at[i]-at[i-1],1e-5));return c[count-1];}
void main(){vec4 p=texture(t,P/z);vec2 b=texture(q,P/z).rg;float v=kind==1||kind==3?b.r-b.g:inner?1.-b.g:b.g;v=clamp(v*g,-1.,1.);
vec4 e=kind==0?vec4(c[0].rgb,max(0.,v)*c[0].a):kind==1?(v>=0.?vec4(c[0].rgb,v*c[0].a):vec4(c[1].rgb,-v*c[1].a)):ramp(kind==3?.5+v/2.:max(0.,v));
float s=e.a,a=p.a;
if(type==0)o=knock?vec4(e.rgb,1)*s*a:vec4(p.rgb*(1.-s)+e.rgb*a*s,a);
else if(type==2)o=knock?vec4(e.rgb,1)*s:vec4(p.rgb*(1.-s)+e.rgb*s,s+a*(1.-s));
else if(hide)o=vec4(e.rgb,1)*s;
else if(knock)o=vec4(e.rgb,1)*s*(1.-a);
else o=p+vec4(e.rgb,1)*s*(1.-a);}`;

type Program = { program: WebGLProgram; at: Map<string, WebGLUniformLocation | null> };
type Kit = { programs: Map<string, Program>; vao: WebGLVertexArrayObject };
const kits = new WeakMap<WebGL2RenderingContext, { kit: Kit; alive: WebGLProgram }>();
function kitOf(gl: WebGL2RenderingContext): Kit {
  const known = kits.get(gl);
  // A lost context takes its programs along.
  if (known && gl.isProgram(known.alive)) return known.kit;
  const kit = { programs: new Map(), vao: gl.createVertexArray()! };
  return kit;
}

/** Sizes of one filter in pixels of the screen. `m` is the transform above the object. */
function measure(f: Exclude<FilterData, { kind: 'color' }>, m: Readonly<Mat>) {
  const bx = Math.hypot(m[0] * f.blurX, m[2] * f.blurY), by = Math.hypot(m[1] * f.blurX, m[3] * f.blurY);
  if (f.kind === 'blur') return { w: 2 * Math.round(bx) + 1, h: 2 * Math.round(by) + 1, dx: 0, dy: 0 };
  const angle = (f.angle * Math.PI) / 180, x = Math.cos(angle) * f.distance, y = Math.sin(angle) * f.distance;
  return { w: Math.max(1, Math.round(bx)), h: Math.max(1, Math.round(by)), dx: Math.round(m[0] * x + m[2] * y), dy: Math.round(m[1] * x + m[3] * y) };
}
extras.reach = (fx, m) => {
  let x = 0, y = 0;
  for (const f of fx) {
    if (f.kind === 'color') continue;
    const s = measure(f, m);
    x += (s.w >> 1) * f.passes + Math.abs(s.dx);
    y += (s.h >> 1) * f.passes + Math.abs(s.dy);
  }
  return [Math.min(x, 1024), Math.min(y, 1024)];
};

extras.filter = (r: WebGLRenderer, source: Target, fx: FilterData[], m: Readonly<Mat>): Target => {
  const gl = r.gl, kit = kitOf(gl), { w, h } = source;
  const scratch: Target[] = [];
  gl.disable(gl.SCISSOR_TEST);
  gl.disable(gl.BLEND);
  gl.bindVertexArray(kit.vao);
  gl.viewport(0, 0, w, h);
  /** Run a shader over the whole texture into another one. */
  const run = (code: string, from: Target, second: Target | undefined, set: (at: (name: string) => WebGLUniformLocation | null) => void) => {
    const to = scratch.pop() ?? r.acquire(w, h);
    let entry = kit.programs.get(code);
    if (!entry) {
      entry = { program: r.compile(FULL, code, []), at: new Map() };
      kit.programs.set(code, entry);
      kits.set(gl, { kit, alive: entry.program });
    }
    const { program, at } = entry;
    const place = (name: string) => {
      if (!at.has(name)) at.set(name, gl.getUniformLocation(program, name));
      return at.get(name)!;
    };
    gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, to.fb);
    gl.viewport(0, 0, w, h);
    gl.useProgram(program);
    gl.uniform2f(place('z'), w, h);
    r.unbind(to.gl);
    r.bind(1, second?.gl ?? null);
    r.bind(0, from.gl);
    set(place);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    return to;
  };
  const blur = (from: Target, bw: number, bh: number, passes: number): Target => {
    let now = from;
    for (let i = 0; i < passes * 2; i++) {
      const size = i & 1 ? bh : bw;
      if (size <= 1) continue;
      const before = (size - 1) >> 1;
      const next = run(BLUR, now, undefined, (at) => {
        gl.uniform2f(at('d'), i & 1 ? 0 : 1, i & 1);
        gl.uniform2i(at('n'), before, size - 1 - before);
      });
      if (now !== from) scratch.push(now);
      now = next;
    }
    return now;
  };
  let picture = source;
  for (const f of fx) {
    let next: Target;
    if (f.kind === 'color') {
      const k = f.matrix;
      next = run(COLOR, picture, undefined, (at) => {
        gl.uniformMatrix4fv(at('m'), false, [0, 1, 2, 3].flatMap((c) => [k[c], k[5 + c], k[10 + c], k[15 + c]]));
        gl.uniform4f(at('k'), k[4] / 255, k[9] / 255, k[14] / 255, k[19] / 255);
      });
    } else {
      const s = measure(f, m);
      if (f.kind === 'blur') next = blur(picture, s.w, s.h, f.passes);
      else {
        const cast = run(CAST, picture, undefined, (at) => gl.uniform2f(at('d'), s.dx, s.dy)), soft = blur(cast, s.w, s.h, f.passes);
        next = run(LAY, picture, soft, (at) => {
          const bevel = f.kind === 'gradient' && f.bevel;
          gl.uniform1i(at('q'), 1);
          gl.uniform1f(at('g'), f.strength);
          gl.uniform1i(at('kind'), f.kind === 'shadow' ? 0 : f.kind === 'bevel' ? 1 : bevel ? 3 : 2);
          const inner = f.kind === 'shadow' ? f.inner : f.type === 'inner';
          gl.uniform1i(at('inner'), +inner);
          gl.uniform1i(at('type'), inner ? 0 : f.kind !== 'shadow' && f.type === 'full' ? 2 : 1);
          gl.uniform1i(at('knock'), +f.knockout);
          gl.uniform1i(at('hide'), f.kind === 'shadow' ? +f.hide : 0);
          const stops = f.kind === 'gradient' ? f.stops.slice(0, 16)
            : (f.kind === 'shadow' ? [f.color] : [f.highlight, f.shadow]).map((c) => [0, ...c]);
          gl.uniform1i(at('count'), stops.length);
          gl.uniform4fv(at('c'), stops.flatMap(([, red, green, blue, alpha]) => [red / 255, green / 255, blue / 255, alpha]));
          gl.uniform1fv(at('at'), stops.map(([x]) => x));
        });
        if (soft !== cast) scratch.push(soft);
        scratch.push(cast);
      }
    }
    if (next !== picture) scratch.push(picture);
    picture = next;
  }
  for (const target of scratch) r.release(target);
  return picture;
};
