import type { Gradient, Vector } from '../../../packages/document/src';
import { inversePoint, matrix } from '../../../packages/geometry/src/affine';
import { frameGradient, gradientFrame } from '../../../packages/geometry/src/gradient';

type Stop = Gradient['stops'][number];
const channels = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
const hex = (values: number[]) => '#' + values.map(v => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');

/** CSS color for a gradient stop, including its opacity. */
export function stopCss(stop: Stop) {
  const [r, g, b] = channels(stop.color);
  return `rgba(${r}, ${g}, ${b}, ${stop.opacity ?? 1})`;
}

/** A CSS preview of a gradient's ramp (Linear RGB previews in linear light). */
export function gradientCss(gradient: Gradient) {
  const space = gradient.linearRGB ? ' in srgb-linear' : '';
  const stops = gradient.stops.map(stop => `${stopCss(stop)} ${stop.offset * 100}%`).join(', ');
  return gradient.kind === 'radial'
    ? `radial-gradient(circle${space}, ${stops})`
    : `linear-gradient(to right${space}, ${stops})`;
}

/** The color and opacity a gradient shows at an offset, as Flash samples a new pointer. */
export function gradientColorAt(gradient: Gradient, offset: number): Omit<Stop, 'offset'> {
  const stops = gradient.stops;
  const after = stops.findIndex(stop => stop.offset >= offset);
  if (after <= 0) {
    const stop = stops[after === 0 ? 0 : stops.length - 1];
    return { color: stop.color, ...(stop.opacity === undefined ? {} : { opacity: stop.opacity }) };
  }
  const a = stops[after - 1], b = stops[after];
  const t = b.offset === a.offset ? 0 : (offset - a.offset) / (b.offset - a.offset);
  const ca = channels(a.color), cb = channels(b.color);
  const opacity = (a.opacity ?? 1) * (1 - t) + (b.opacity ?? 1) * t;
  return { color: hex(ca.map((v, i) => v * (1 - t) + cb[i] * t)), ...(opacity === 1 ? {} : { opacity }) };
}

/** Insert a pointer at an offset with the color already shown there. */
export function addGradientStopAt(gradient: Gradient, offset: number) {
  if (gradient.stops.length >= 32) throw new Error('A gradient supports up to 32 stops');
  const clamped = Math.max(0, Math.min(1, offset));
  const stop = { offset: clamped, ...gradientColorAt(gradient, clamped) };
  const stops = [...gradient.stops, stop].sort((a, b) => a.offset - b.offset);
  return { gradient: { ...gradient, stops }, index: stops.indexOf(stop) };
}

/** Flash's default gradients for a fill color: black-to-white style ramps from the current color. */
export function defaultGradient(kind: 'linear' | 'radial', color: string, previous?: Gradient): Gradient {
  return {
    kind,
    from: { x: 0, y: 0 },
    to: { x: 1, y: 0 },
    stops: previous ? previous.stops.map(stop => ({ ...stop })) : [
      { offset: 0, color: color.slice(0, 7).toLowerCase() },
      { offset: 1, color: kind === 'radial' ? '#000000' : '#ffffff' },
    ],
    ...(previous?.spread ? { spread: previous.spread } : {}),
    ...(previous?.linearRGB ? { linearRGB: true as const } : {}),
    ...(kind === 'radial' && previous?.focal ? { focal: previous.focal } : {}),
  };
}

/**
 * Place a gradient over a local box the way Flash does for new paint: linear
 * gradients run left to right across the box, radial gradients are circles
 * centered in the box that reach its farther side.
 */
export function fitGradient(gradient: Gradient, left: number, top: number, width: number, height: number): Gradient {
  const w = Math.max(1, Math.abs(width)), h = Math.max(1, Math.abs(height));
  const stops = gradient.stops.map(stop => ({ ...stop }));
  const flow = {
    ...(gradient.spread ? { spread: gradient.spread } : {}),
    ...(gradient.linearRGB ? { linearRGB: true as const } : {}),
  };
  return gradient.kind === 'radial'
    ? { kind: 'radial', from: { x: left + w / 2, y: top + h / 2 }, to: { x: left + w / 2 + Math.max(w, h) / 2, y: top + h / 2 },
      stops, ...flow, ...(gradient.focal ? { focal: gradient.focal } : {}) }
    : { kind: 'linear', from: { x: left, y: top + h / 2 }, to: { x: left + w, y: top + h / 2 }, stops, ...flow };
}

/**
 * Flash's Lock Fill: one gradient spans the stage, and each painted object
 * shows its part of it. Returns the stage gradient in `target`'s local space.
 */
export function lockedGradient(
  gradient: Gradient, stageWidth: number, stageHeight: number, target: Pick<Vector, 'x' | 'y' | 'rotation' | 'transform'>,
): Gradient {
  const stage = gradientFrame(fitGradient(gradient, 0, 0, stageWidth, stageHeight));
  const m = matrix(target), zero = inversePoint(m, { x: 0, y: 0 });
  const vector = (v: { x: number; y: number }) => {
    const p = inversePoint(m, v);
    return { x: p.x - zero.x, y: p.y - zero.y };
  };
  return frameGradient(fitGradient(gradient, 0, 0, stageWidth, stageHeight), {
    origin: inversePoint(m, stage.origin), axis: vector(stage.axis), normal: vector(stage.normal),
  });
}
