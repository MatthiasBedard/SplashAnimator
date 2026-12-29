import { extras, type Target, type WebGLRenderer } from './webgl';

/** Blend modes that look at what is behind them. The formulas are those of the editor's stage. */
const MODES: Record<string, string> = {
  multiply: 'b*s',
  screen: 'b+s-b*s',
  'linear-dodge': 'min(b+s,1.)',
  lighten: 'max(b,s)',
  darken: 'min(b,s)',
  difference: 'abs(b-s)',
  exclusion: 'b+s-2.*b*s',
  subtract: 'max(b-s,0.)',
  divide: 'vec3(D(b.r,s.r),D(b.g,s.g),D(b.b,s.b))',
  invert: '1.-b',
  overlay: 'H(s,b)',
  'hard-light': 'H(b,s)',
  'soft-light': 'vec3(L(b.r,s.r),L(b.g,s.g),L(b.b,s.b))',
  'color-burn': 'vec3(B(b.r,s.r),B(b.g,s.g),B(b.b,s.b))',
  'color-dodge': 'vec3(G(b.r,s.r),G(b.g,s.g),G(b.b,s.b))',
  'linear-burn': 'max(b+s-1.,0.)',
  'linear-light': 'clamp(b+2.*s-1.,0.,1.)',
  'vivid-light': 'vec3(V(b.r,s.r),V(b.g,s.g),V(b.b,s.b))',
  'pin-light': 'mix(max(b,2.*s-1.),min(b,2.*s),lessThan(s,vec3(.5)))',
  'hard-mix': 'vec3(greaterThanEqual(b+s,vec3(.999)))',
  'darker-color': 'dot(s,vec3(1))<dot(b,vec3(1))?s:b',
  'lighter-color': 'dot(s,vec3(1))>dot(b,vec3(1))?s:b',
  hue: 'U(T(s,X(b)),Y(b))',
  saturation: 'U(T(b,X(s)),Y(b))',
  color: 'U(s,Y(b))',
  luminosity: 'U(b,Y(s))',
};
const VERTEX = `#version 300 es
uniform vec4 r;uniform vec2 f;out vec2 P;void main(){vec2 c=vec2(gl_VertexID&1,gl_VertexID>>1);P=c;gl_Position=vec4((r.xy+c*r.zw)*vec2(1,f.x)+vec2(-1,-f.x),0,1);}`;
const fragment = (formula: string) => `#version 300 es
precision highp float;in vec2 P;uniform sampler2D t,q;uniform vec2 f;uniform vec4 k;out vec4 o;
float D(float b,float s){return s<=0.?1.:min(b/s,1.);}
float B(float b,float s){return b>=1.?1.:s<=0.?0.:max(0.,1.-(1.-b)/s);}
float G(float b,float s){return b<=0.?0.:s>=1.?1.:min(1.,b/(1.-s));}
float V(float b,float s){return s<.5?B(b,2.*s):G(b,2.*s-1.);}
float L(float b,float s){return s<=.5?b-(1.-2.*s)*b*(1.-b):b+(2.*s-1.)*((b<=.25?((16.*b-12.)*b+4.)*b:sqrt(b))-b);}
vec3 H(vec3 b,vec3 s){return mix(b+(2.*s-1.)-b*(2.*s-1.),b*2.*s,lessThanEqual(s,vec3(.5)));}
float Y(vec3 c){return dot(c,vec3(.3,.59,.11));}
float X(vec3 c){return max(c.r,max(c.g,c.b))-min(c.r,min(c.g,c.b));}
vec3 U(vec3 c,float l){c+=l-Y(c);float y=Y(c),n=min(c.r,min(c.g,c.b)),x=max(c.r,max(c.g,c.b));if(n<0.)c=y+(c-y)*y/(y-n);if(x>1.)c=y+(c-y)*(1.-y)/(x-y);return c;}
vec3 T(vec3 c,float a){float n=min(c.r,min(c.g,c.b)),x=max(c.r,max(c.g,c.b));return x>n?(c-n)*a/(x-n):vec3(0);}
void main(){vec4 S=texture(t,P*k.xy),R=texture(q,vec2(P.x,f.x<0.?1.-P.y:P.y)*k.zw);
vec3 s=S.a>0.?S.rgb/S.a:vec3(0),b=R.a>0.?R.rgb/R.a:vec3(0),m=${formula};
o=vec4(S.rgb*(1.-R.a)+m*S.a*R.a+R.rgb*(1.-S.a),S.a+R.a*(1.-S.a));}`;

const programs = new WeakMap<WebGL2RenderingContext, Map<string, WebGLProgram>>();
let vao: WebGLVertexArrayObject | null = null;

extras.blend = (r: WebGLRenderer, source: Target, x: number, y: number, w: number, h: number, mode: string) => {
  const gl = r.gl, into = r.target, W = into?.w ?? r.width, H = into?.h ?? r.height;
  // Only the part inside the picture can be copied back.
  const left = Math.max(0, x), top = Math.max(0, y), right = Math.min(W, x + w), bottom = Math.min(H, y + h);
  if (right <= left || bottom <= top) return;
  let made = programs.get(gl);
  if (!made) programs.set(gl, (made = new Map()));
  let program = made.get(mode);
  if (!program || !gl.isProgram(program)) {
    made.set(mode, (program = r.compile(VERTEX, fragment(MODES[mode] ?? 's'), [])));
    vao = gl.createVertexArray();
  }
  const back = r.acquire(w, h);
  r.use(into);
  // The canvas counts its rows from the bottom.
  const fromX = left - x, fromY = into ? top - y : y + h - bottom, atY = into ? top : H - bottom, cw = right - left, ch = bottom - top;
  gl.disable(gl.SCISSOR_TEST);
  gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, back.fb);
  gl.blitFramebuffer(left, atY, left + cw, atY + ch, fromX, fromY, fromX + cw, fromY + ch, gl.COLOR_BUFFER_BIT, gl.NEAREST);
  // Draw where the batches were drawing, inside the same clip.
  r.use(into);
  r.bind(1, back.gl);
  r.bind(0, source.gl);
  gl.useProgram(program);
  gl.bindVertexArray(vao);
  gl.disable(gl.BLEND);
  const at = (name: string) => gl.getUniformLocation(program!, name);
  gl.uniform1i(at('t'), 0);
  gl.uniform1i(at('q'), 1);
  gl.uniform2f(at('f'), into ? 1 : -1, 0);
  gl.uniform4f(at('r'), (x * 2) / W, (y * 2) / H, (w * 2) / W, (h * 2) / H);
  gl.uniform4f(at('k'), w / source.w, h / source.h, w / back.w, h / back.h);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  r.release(back);
};
