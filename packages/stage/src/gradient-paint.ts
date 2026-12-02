import type { Gradient } from '../../document/src';

export type PaintBounds = { left: number; top: number; right: number; bottom: number };

/**
 * Build a canvas gradient with Flash gradient semantics: Extend (pad), Reflect
 * and Repeat overflow, linear-RGB interpolation and a radial focal point.
 *
 * `bounds` is the painted area in shape-local space; it is only needed for
 * Reflect and Repeat, where the cycles are laid out to cover it.
 * When `transformed` is true the caller applies `g.transform` (about `g.from`)
 * to the context before painting. Otherwise a transformed linear gradient is
 * rewritten as the equivalent untransformed one; a transformed radial gradient
 * cannot be, so callers paint it through a mask instead.
 *
 * Self-contained: the identical function is embedded in HTML exports.
 */
export function gradientPaint(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  g: Gradient,
  bounds: PaintBounds | undefined,
  transformed: boolean,
): CanvasGradient {
  const from = g.from;
  let to = g.to;
  let corners = bounds
    ? [
        { x: bounds.left, y: bounds.top },
        { x: bounds.right, y: bounds.top },
        { x: bounds.right, y: bounds.bottom },
        { x: bounds.left, y: bounds.bottom },
      ]
    : undefined;
  const t = g.transform;
  if (t) {
    const det = t[0] * t[3] - t[1] * t[2] || 1e-12;
    const inv = [t[3] / det, -t[1] / det, -t[2] / det, t[0] / det];
    if (transformed)
      corners = corners?.map((p) => ({
        x: from.x + inv[0] * (p.x - from.x) + inv[2] * (p.y - from.y),
        y: from.y + inv[1] * (p.x - from.x) + inv[3] * (p.y - from.y),
      }));
    else if (g.kind === 'linear') {
      // t(p) = (p - from)·n with n = T⁻ᵀ d / |d|², an untransformed linear ramp.
      const dx = to.x - from.x, dy = to.y - from.y, length = dx * dx + dy * dy || 1e-12;
      const nx = (inv[0] * dx + inv[1] * dy) / length, ny = (inv[2] * dx + inv[3] * dy) / length;
      const n2 = nx * nx + ny * ny || 1e-12;
      to = { x: from.x + nx / n2, y: from.y + ny / n2 };
    }
  }
  const dx = to.x - from.x, dy = to.y - from.y;
  const spread = g.spread ?? 'pad';
  const focal = g.kind === 'radial' ? Math.max(-0.99, Math.min(0.99, g.focal ?? 0)) : 0;
  const fx = from.x + focal * dx, fy = from.y + focal * dy;
  const channels = (hex: string, opacity = 1) => [
    parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16), opacity,
  ];
  let stops = g.stops.map((stop) => ({ o: stop.offset, c: channels(stop.color, stop.opacity) }));
  // Each cycle spans 0–1; colors before the first and after the last stop hold.
  if (stops[0].o > 0) stops.unshift({ o: 0, c: stops[0].c });
  if (stops[stops.length - 1].o < 1) stops.push({ o: 1, c: stops[stops.length - 1].c });
  if (g.linearRGB) {
    const linear = (v: number) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    const encoded = (v: number) => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
    const expanded = [stops[0]];
    for (let i = 1; i < stops.length; i++) {
      const a = stops[i - 1], b = stops[i];
      if (b.o > a.o)
        for (let step = 1; step < 8; step++) {
          const k = step / 8;
          expanded.push({
            o: a.o + (b.o - a.o) * k,
            c: [0, 1, 2].map((j) => encoded(linear(a.c[j]) * (1 - k) + linear(b.c[j]) * k))
              .concat(a.c[3] * (1 - k) + b.c[3] * k),
          });
        }
      expanded.push(b);
    }
    stops = expanded;
  }
  let low = 0, high = 1;
  if (spread !== 'pad' && corners) {
    if (g.kind === 'linear') {
      const length = dx * dx + dy * dy || 1e-12;
      const ts = corners.map((p) => ((p.x - from.x) * dx + (p.y - from.y) * dy) / length);
      low = Math.floor(Math.min(...ts));
      high = Math.ceil(Math.max(...ts));
    } else {
      // Rays from the focal point reach the circle after at least r(1 - |focal|).
      const reach = Math.max(...corners.map((p) => Math.hypot(p.x - fx, p.y - fy)));
      high = Math.ceil(reach / Math.max(1e-3, Math.hypot(dx, dy) * (1 - Math.abs(focal))));
    }
    if (!Number.isFinite(low) || !Number.isFinite(high)) {
      low = 0;
      high = 1;
    }
    high = Math.max(high, low + 1);
    // Bound the stop count; any remaining area pads with the end color.
    const cycles = Math.max(1, Math.floor(4096 / stops.length));
    if (high - low > cycles) {
      if (g.kind === 'linear' && low < 0) low = Math.max(low, -Math.floor(cycles / 2));
      high = low + cycles;
    }
  }
  const span = high - low;
  const gradient =
    g.kind === 'linear'
      ? ctx.createLinearGradient(from.x + low * dx, from.y + low * dy, from.x + high * dx, from.y + high * dy)
      : ctx.createRadialGradient(fx, fy, 0, fx + high * (from.x - fx), fy + high * (from.y - fy),
          Math.max(0.001, high * Math.hypot(dx, dy)));
  const reversed = stops.map((stop) => ({ o: 1 - stop.o, c: stop.c })).reverse();
  for (let cycle = low; cycle < high; cycle++) {
    const flip = spread === 'reflect' && Math.abs(cycle % 2) === 1;
    for (const stop of flip ? reversed : stops) {
      const [r, gr, b, a] = stop.c;
      gradient.addColorStop(
        Math.max(0, Math.min(1, (cycle - low + stop.o) / span)),
        `rgba(${Math.round(r)},${Math.round(gr)},${Math.round(b)},${Math.round(a * 255) / 255})`,
      );
    }
  }
  return gradient;
}
