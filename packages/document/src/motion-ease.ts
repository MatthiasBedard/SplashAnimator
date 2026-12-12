export type CubicMotionEase = { kind: 'cubic'; x1: number; y1: number; x2: number; y2: number };
/** One knot of a timeline easing curve. Handles are offsets from the knot:
 * `ix/iy` points back toward the previous knot, `ox/oy` toward the next. */
export type MotionCurvePoint = { x: number; y: number; ix: number; iy: number; ox: number; oy: number };
export const MOTION_CURVE_PRESETS = [
  'sine-in', 'sine-out', 'sine-in-out',
  'cubic-in', 'cubic-out', 'cubic-in-out',
  'expo-in', 'expo-out', 'expo-in-out',
  'back-in', 'back-out', 'back-in-out',
  'bounce-out', 'elastic-out',
] as const;
export type MotionCurvePreset = (typeof MOTION_CURVE_PRESETS)[number];
/** A piecewise cubic easing curve drawn in the timeline. The first knot is (0,0),
 * the last (1,1); interior progress may overshoot for Back and Elastic styles.
 * `preset` names the template it came from until the user edits it. */
export type CurveMotionEase = { kind: 'curve'; points: MotionCurvePoint[]; preset?: MotionCurvePreset };
export type MotionEase = 'linear' | 'in' | 'out' | 'in-out' | CubicMotionEase | CurveMotionEase;

export const MOTION_CURVE_MAX_POINTS = 24;
export const MOTION_CURVE_MIN_Y = -1;
export const MOTION_CURVE_MAX_Y = 2;
const pointKeys = ['x', 'y', 'ix', 'iy', 'ox', 'oy'] as const;

function validateMotionCurve(ease: CurveMotionEase) {
  const keys = Reflect.ownKeys(ease);
  if (!keys.every(key => key === 'kind' || key === 'points' || key === 'preset') || !Object.hasOwn(ease, 'points'))
    throw new Error('Choose original timeline easing curve fields.');
  if (ease.preset !== undefined && !(MOTION_CURVE_PRESETS as readonly string[]).includes(ease.preset))
    throw new Error('Choose a supported easing template.');
  const points = ease.points;
  if (!Array.isArray(points) || points.length < 2 || points.length > MOTION_CURVE_MAX_POINTS)
    throw new Error(`Timeline easing curves need 2 to ${MOTION_CURVE_MAX_POINTS} points.`);
  const inRange = (v: number) => v >= MOTION_CURVE_MIN_Y && v <= MOTION_CURVE_MAX_Y;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (!p || typeof p !== 'object' || Array.isArray(p) || Reflect.ownKeys(p).length !== pointKeys.length ||
        !pointKeys.every(key => Object.hasOwn(p, key) && typeof p[key] === 'number' && Number.isFinite(p[key])))
      throw new Error('Timeline easing points need finite positions and handles.');
    if (!inRange(p.y) || !inRange(p.y + p.iy) || !inRange(p.y + p.oy))
      throw new Error('Timeline easing progress must stay between -100% and 200%.');
    if (p.ix > 0 || p.ox < 0) throw new Error('Timeline easing handles must point toward their neighbors.');
    if (i === 0 && (p.x !== 0 || p.y !== 0 || p.ix !== 0 || p.iy !== 0))
      throw new Error('Timeline easing curves start at 0% progress.');
    if (i === points.length - 1 && (p.x !== 1 || p.y !== 1 || p.ox !== 0 || p.oy !== 0))
      throw new Error('Timeline easing curves end at 100% progress.');
    if (i > 0) {
      const q = points[i - 1];
      if (!(p.x > q.x)) throw new Error('Timeline easing points must move forward in time.');
      // Control x inside the segment keeps time monotonic, so each frame has one value.
      if (q.x + q.ox > p.x + 1e-9 || p.x + p.ix < q.x - 1e-9)
        throw new Error('Timeline easing handles cannot cross the neighboring point.');
    }
  }
}

export function validateMotionEase(ease: MotionEase): void {
  if (typeof ease === 'object' && ease?.kind === 'cubic') {
    if (![ease.x1, ease.y1, ease.x2, ease.y2].every((v) => Number.isFinite(v) && v >= 0 && v <= 1))
      throw new Error('Custom motion easing controls must be between 0 and 1.');
  } else if (typeof ease === 'object' && ease?.kind === 'curve') validateMotionCurve(ease);
  else if (!['linear', 'in', 'out', 'in-out'].includes(ease as string))
    throw new Error('Choose a supported motion easing.');
}

// Also embedded in camera-enabled web players. Keep the curve solver and
// its dependencies together so bundler renaming cannot change playback.
export function createMotionMath() {
  const bezier = (u: number, a: number, b: number, c: number, d: number) => {
    const v = 1 - u;
    return v * v * v * a + 3 * v * v * u * b + 3 * v * u * u * c + u * u * u * d;
  };
  /** Bezier parameter of a monotonic segment at time `t`. */
  function solveSegment(t: number, a: number, b: number, c: number, d: number) {
    let low = 0, high = 1;
    for (let i = 0; i < 60; i++) {
      const u = (low + high) / 2;
      if (bezier(u, a, b, c, d) < t) low = u;
      else high = u;
    }
    return (low + high) / 2;
  }
  function curveSegment(points: readonly MotionCurvePoint[], t: number) {
    let index = 0;
    while (index < points.length - 2 && t > points[index + 1].x) index++;
    return index;
  }

  /** Pure kernel shared with the offline renderer after source validation. */
  function evaluatedMotionProgress(t:number,ease:MotionEase):number {
    if (typeof ease === 'object' && ease?.kind === 'curve') {
      if (!Number.isFinite(t) || t < 0 || t > 1)
        throw new Error('Motion progress must be between 0 and 1.');
      if (t === 0 || t === 1) return t;
      const points = ease.points, i = curveSegment(points, t), p = points[i], q = points[i + 1];
      const u = solveSegment(t, p.x, p.x + p.ox, q.x + q.ix, q.x);
      return bezier(u, p.y, p.y + p.oy, q.y + q.iy, q.y);
    }
    if (typeof ease === 'object' && ease?.kind === 'cubic') {
      const { x1, y1, x2, y2 } = ease;
      if (!Number.isFinite(t) || t < 0 || t > 1)
        throw new Error('Motion progress must be between 0 and 1.');
      if (t === 0 || t === 1 || (x1 === y1 && x2 === y2)) return t;
      const cubic = (u: number, a: number, b: number) =>
        3 * (1 - u) * (1 - u) * u * a + 3 * (1 - u) * u * u * b + u * u * u;
      // Solve time (x), then sample progress (y). Bisection also handles flat tangents.
      let low = 0,
        high = 1;
      for (let i = 0; i < 60; i++) {
        const u = (low + high) / 2;
        if (cubic(u, x1, x2) < t) low = u;
        else high = u;
      }
      return cubic((low + high) / 2, y1, y2);
    }
    if (ease === 'linear') return t;
    if (ease === 'in') return t * t;
    if (ease === 'out') return 1 - (1 - t) * (1 - t);
    if (ease === 'in-out') return t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) * (1 - t);
    throw new Error('Choose a supported motion easing.');
  }

  return { evaluatedMotionProgress, solveSegment, curveSegment };
}
const { evaluatedMotionProgress, solveSegment, curveSegment } = createMotionMath();
export { evaluatedMotionProgress };

/** Detached copy of any easing value, keeping only its own fields. */
export function cloneMotionEase(value: MotionEase): MotionEase {
  if (typeof value !== 'object' || value === null) return value;
  if (value.kind === 'curve') {
    const points = Array.isArray(value.points)
      ? value.points.map(p => ({ x: p?.x, y: p?.y, ix: p?.ix, iy: p?.iy, ox: p?.ox, oy: p?.oy }))
      : value.points;
    return value.preset === undefined ? { kind: 'curve', points } : { kind: 'curve', points, preset: value.preset };
  }
  return { kind: value.kind, x1: value.x1, y1: value.y1, x2: value.x2, y2: value.y2 };
}

/** Split a timeline curve at time `fraction`. Each half is renormalized to run
 * between its own endpoint poses, like the simple easings. */
export function splitMotionCurve(ease: CurveMotionEase, fraction: number): [MotionEase, MotionEase] {
  validateMotionCurve(ease);
  if (!Number.isFinite(fraction) || fraction <= 0 || fraction >= 1) throw new Error('Choose an interior split fraction.');
  const points = ease.points;
  const knot = points.findIndex(point => point.x === fraction);
  if (knot > 0) {
    // Splitting on a knot needs no subdivision; avoid a duplicate point.
    const y = points[knot].y;
    if (!(Math.abs(y) > 1e-6) || !(Math.abs(1 - y) > 1e-6))
      throw new Error('This split frame has no progress change on one side; move the split or change the easing.');
    const scale = (list: MotionCurvePoint[], x0: number, x1: number, y0: number, y1: number): CurveMotionEase => ({
      kind: 'curve',
      points: list.map((pt, index) => ({
        x: index === 0 ? 0 : index === list.length - 1 ? 1 : (pt.x - x0) / (x1 - x0),
        y: index === 0 ? 0 : index === list.length - 1 ? 1 : (pt.y - y0) / (y1 - y0),
        ix: index === 0 ? 0 : pt.ix / (x1 - x0), iy: index === 0 ? 0 : pt.iy / (y1 - y0),
        ox: index === list.length - 1 ? 0 : pt.ox / (x1 - x0), oy: index === list.length - 1 ? 0 : pt.oy / (y1 - y0),
      })),
    });
    const halves: [MotionEase, MotionEase] = [scale(points.slice(0, knot + 1), 0, fraction, 0, y), scale(points.slice(knot), fraction, 1, y, 1)];
    try { halves.forEach(validateMotionEase); }
    catch { throw new Error('Splitting here would push the curve outside the editable range; move the split frame.'); }
    return halves;
  }
  const i = curveSegment(points, fraction), p = points[i], q = points[i + 1];
  const xs = [p.x, p.x + p.ox, q.x + q.ix, q.x], ys = [p.y, p.y + p.oy, q.y + q.iy, q.y];
  const u = solveSegment(fraction, xs[0], xs[1], xs[2], xs[3]);
  const cut = (c: number[]) => {
    const ab = c[0] + (c[1] - c[0]) * u, bc = c[1] + (c[2] - c[1]) * u, cd = c[2] + (c[3] - c[2]) * u;
    const abc = ab + (bc - ab) * u, bcd = bc + (cd - bc) * u, m = abc + (bcd - abc) * u;
    return { ab, abc, m, bcd, cd };
  };
  const cx = cut(xs), cy = cut(ys);
  const at = { x: fraction, y: cy.m };
  if (!(Math.abs(at.y) > 1e-6) || !(Math.abs(1 - at.y) > 1e-6))
    throw new Error('This split frame has no progress change on one side; move the split or change the easing.');
  const left = points.slice(0, i + 1).map(point => ({ ...point }));
  left[i] = { ...left[i], ox: cx.ab - p.x, oy: cy.ab - p.y };
  left.push({ x: at.x, y: at.y, ix: cx.abc - at.x, iy: cy.abc - at.y, ox: 0, oy: 0 });
  const right = points.slice(i + 1).map(point => ({ ...point }));
  right[0] = { ...right[0], ix: cx.cd - q.x, iy: cy.cd - q.y };
  right.unshift({ x: at.x, y: at.y, ix: 0, iy: 0, ox: cx.bcd - at.x, oy: cy.bcd - at.y });
  const normalize = (list: MotionCurvePoint[], x0: number, x1: number, y0: number, y1: number): CurveMotionEase => {
    const sx = 1 / (x1 - x0), sy = 1 / (y1 - y0);
    const result = list.map((pt, index) => ({
      x: index === 0 ? 0 : index === list.length - 1 ? 1 : (pt.x - x0) * sx,
      y: index === 0 ? 0 : index === list.length - 1 ? 1 : (pt.y - y0) * sy,
      ix: index === 0 ? 0 : pt.ix * sx, iy: index === 0 ? 0 : pt.iy * sy,
      ox: index === list.length - 1 ? 0 : pt.ox * sx, oy: index === list.length - 1 ? 0 : pt.oy * sy,
    }));
    return { kind: 'curve', points: result };
  };
  const halves: [MotionEase, MotionEase] = [normalize(left, 0, at.x, 0, at.y), normalize(right, at.x, 1, at.y, 1)];
  try { halves.forEach(validateMotionEase); }
  catch { throw new Error('Splitting here would push the curve outside the editable range; move the split frame.'); }
  return halves;
}

/** Add a knot at time `x` without changing the curve's shape (Bezier subdivision).
 * Returns the new point list and the inserted index, or undefined at an existing knot. */
export function insertMotionCurveKnot(points: readonly MotionCurvePoint[], x: number) {
  if (!(x > 0 && x < 1) || points.some(point => Math.abs(point.x - x) < 1e-6)) return undefined;
  const i = curveSegment(points, x), p = points[i], q = points[i + 1];
  const xs = [p.x, p.x + p.ox, q.x + q.ix, q.x], ys = [p.y, p.y + p.oy, q.y + q.iy, q.y];
  const u = solveSegment(x, xs[0], xs[1], xs[2], xs[3]);
  const cut = (c: number[]) => {
    const ab = c[0] + (c[1] - c[0]) * u, bc = c[1] + (c[2] - c[1]) * u, cd = c[2] + (c[3] - c[2]) * u;
    const abc = ab + (bc - ab) * u, bcd = bc + (cd - bc) * u;
    return { ab, abc, m: abc + (bcd - abc) * u, bcd, cd };
  };
  const cx = cut(xs), cy = cut(ys);
  const next = points.map(point => ({ ...point }));
  next[i] = { ...next[i], ox: cx.ab - p.x, oy: cy.ab - p.y };
  next[i + 1] = { ...next[i + 1], ix: cx.cd - q.x, iy: cy.cd - q.y };
  next.splice(i + 1, 0, { x: cx.m, y: cy.m, ix: cx.abc - cx.m, iy: cy.abc - cy.m, ox: cx.bcd - cx.m, oy: cy.bcd - cy.m });
  return { points: next, index: i + 1 };
}

/** One-shot optional property-channel request. Validate the detached controls before
 * a JSON clone can turn original nonfinite coordinates into null. */
export function captureOpacityEase(value:MotionEase|undefined):MotionEase|undefined{
 if(value===undefined)return undefined;
 const owned=cloneMotionEase(value);
 validateMotionEase(owned);
 return owned;
}

/** Paint progress is explicit and cannot enable color interpolation implicitly. */
export function capturePaintEase(value:MotionEase|undefined,paint:boolean):MotionEase|undefined{
 const result=captureOpacityEase(value);
 if(result!==undefined&&paint!==true)throw new Error('Independent paint easing requires paint interpolation.');
 return result;
}
