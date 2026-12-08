import { type CurveMotionEase, type MotionCurvePoint, type MotionCurvePreset, type MotionEase } from './motion-ease';

/** Templates offered by the timeline easing lane. The four simple easings keep
 * their compact saved names; the rest are stored as curves tagged with a preset. */
export const MOTION_EASE_TEMPLATES = [
  { id: 'linear', label: 'Linear' },
  { id: 'in', label: 'Ease in' },
  { id: 'out', label: 'Ease out' },
  { id: 'in-out', label: 'Ease in and out' },
  { id: 'sine-in', label: 'Sine in' },
  { id: 'sine-out', label: 'Sine out' },
  { id: 'sine-in-out', label: 'Sine in and out' },
  { id: 'cubic-in', label: 'Strong in' },
  { id: 'cubic-out', label: 'Strong out' },
  { id: 'cubic-in-out', label: 'Strong in and out' },
  { id: 'expo-in', label: 'Expo in' },
  { id: 'expo-out', label: 'Expo out' },
  { id: 'expo-in-out', label: 'Expo in and out' },
  { id: 'back-in', label: 'Back in (anticipate)' },
  { id: 'back-out', label: 'Back out (overshoot)' },
  { id: 'back-in-out', label: 'Back in and out' },
  { id: 'bounce-out', label: 'Bounce' },
  { id: 'elastic-out', label: 'Elastic' },
] as const;
export type MotionEaseTemplate = (typeof MOTION_EASE_TEMPLATES)[number]['id'];

const back = 1.70158, backInOut = back * 1.525;
const bounce = (t: number) => {
  const n = 7.5625, d = 2.75;
  if (t < 1 / d) return n * t * t;
  if (t < 2 / d) return n * (t -= 1.5 / d) * t + 0.75;
  if (t < 2.5 / d) return n * (t -= 2.25 / d) * t + 0.9375;
  return n * (t -= 2.625 / d) * t + 0.984375;
};
const curves: Record<MotionCurvePreset, { f: (t: number) => number; knots: number[] }> = {
  'sine-in': { f: t => 1 - Math.cos(t * Math.PI / 2), knots: [0, 0.5, 1] },
  'sine-out': { f: t => Math.sin(t * Math.PI / 2), knots: [0, 0.5, 1] },
  'sine-in-out': { f: t => -(Math.cos(Math.PI * t) - 1) / 2, knots: [0, 0.5, 1] },
  'cubic-in': { f: t => t ** 3, knots: [0, 0.5, 1] },
  'cubic-out': { f: t => 1 - (1 - t) ** 3, knots: [0, 0.5, 1] },
  'cubic-in-out': { f: t => t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2, knots: [0, 0.25, 0.5, 0.75, 1] },
  'expo-in': { f: t => 2 ** (10 * t - 10), knots: [0, 0.5, 0.75, 0.9, 1] },
  'expo-out': { f: t => 1 - 2 ** (-10 * t), knots: [0, 0.1, 0.25, 0.5, 1] },
  'expo-in-out': {
    f: t => t < 0.5 ? 2 ** (20 * t - 10) / 2 : (2 - 2 ** (-20 * t + 10)) / 2,
    knots: [0, 0.25, 0.4, 0.5, 0.6, 0.75, 1],
  },
  'back-in': { f: t => (back + 1) * t ** 3 - back * t * t, knots: [0, 0.4, 1] },
  'back-out': { f: t => 1 + (back + 1) * (t - 1) ** 3 + back * (t - 1) ** 2, knots: [0, 0.6, 1] },
  'back-in-out': {
    f: t => t < 0.5
      ? ((2 * t) ** 2 * ((backInOut + 1) * 2 * t - backInOut)) / 2
      : ((2 * t - 2) ** 2 * ((backInOut + 1) * (t * 2 - 2) + backInOut) + 2) / 2,
    knots: [0, 0.2, 0.5, 0.8, 1],
  },
  'bounce-out': { f: bounce, knots: [0, 1 / 2.75, 1.5 / 2.75, 2 / 2.75, 2.25 / 2.75, 2.5 / 2.75, 2.625 / 2.75, 1] },
  'elastic-out': {
    // Knots at every zero crossing and peak of the decaying sine.
    f: t => 2 ** (-10 * t) * Math.sin((t * 10 - 0.75) * (2 * Math.PI / 3)) + 1,
    knots: [...Array.from({ length: 13 }, (_, i) => i * 0.075), 1],
  },
};

const round = (v: number) => Math.round(v * 1e6) / 1e6;
/** Fit an analytic easing with one cubic per knot interval (Hermite form), using
 * one-sided slopes so bounce contacts keep their corners. */
function fitCurve(preset: MotionCurvePreset): CurveMotionEase {
  const { f, knots } = curves[preset];
  const h = 1e-5;
  const slopeAfter = (x: number) => (f(Math.min(1, x + h)) - f(x)) / (Math.min(1, x + h) - x);
  const slopeBefore = (x: number) => (f(x) - f(Math.max(0, x - h))) / (x - Math.max(0, x - h));
  const points: MotionCurvePoint[] = knots.map((x, i) => {
    const last = i === knots.length - 1;
    const before = i ? (x - knots[i - 1]) / 3 : 0, after = last ? 0 : (knots[i + 1] - x) / 3;
    return {
      x: i === 0 ? 0 : last ? 1 : round(x),
      y: i === 0 ? 0 : last ? 1 : round(f(x)),
      ix: i === 0 ? 0 : -round(before), iy: i === 0 ? 0 : -round(slopeBefore(x) * before),
      ox: last ? 0 : round(after), oy: last ? 0 : round(slopeAfter(x) * after),
    };
  });
  return { kind: 'curve', points, preset };
}

export function motionEaseTemplate(id: MotionEaseTemplate): MotionEase {
  if (id === 'linear' || id === 'in' || id === 'out' || id === 'in-out') return id;
  return fitCurve(id);
}

/** Template shown in the lane's dropdown, or 'custom' once the curve was edited. */
export function motionEaseTemplateOf(ease: MotionEase): MotionEaseTemplate | 'custom' {
  if (typeof ease === 'string') return ease;
  if (ease.kind === 'curve' && ease.preset) return ease.preset;
  return 'custom';
}

/** Editable knots for any easing, so the lane can draw and edit every saved form. */
export function motionEaseCurvePoints(ease: MotionEase): MotionCurvePoint[] {
  if (typeof ease === 'object' && ease.kind === 'curve') return ease.points.map(p => ({ ...p }));
  if (typeof ease === 'object')
    return [
      { x: 0, y: 0, ix: 0, iy: 0, ox: ease.x1, oy: ease.y1 },
      { x: 1, y: 1, ix: ease.x2 - 1, iy: ease.y2 - 1, ox: 0, oy: 0 },
    ];
  // Quadratics written as single cubics; in-out is two quadratic halves.
  if (ease === 'linear') return [{ x: 0, y: 0, ix: 0, iy: 0, ox: 1 / 3, oy: 1 / 3 }, { x: 1, y: 1, ix: -1 / 3, iy: -1 / 3, ox: 0, oy: 0 }];
  if (ease === 'in') return [{ x: 0, y: 0, ix: 0, iy: 0, ox: 1 / 3, oy: 0 }, { x: 1, y: 1, ix: -1 / 3, iy: -2 / 3, ox: 0, oy: 0 }];
  if (ease === 'out') return [{ x: 0, y: 0, ix: 0, iy: 0, ox: 1 / 3, oy: 2 / 3 }, { x: 1, y: 1, ix: -1 / 3, iy: 0, ox: 0, oy: 0 }];
  return [
    { x: 0, y: 0, ix: 0, iy: 0, ox: 1 / 6, oy: 0 },
    { x: 0.5, y: 0.5, ix: -1 / 6, iy: -1 / 3, ox: 1 / 6, oy: 1 / 3 },
    { x: 1, y: 1, ix: -1 / 6, iy: 0, ox: 0, oy: 0 },
  ];
}
