import { clone, type Gradient } from '@splash/document';
import { inversePoint, mapPoint, type Matrix } from './affine';
export function editGradientStop(
  gradient: Gradient,
  index: number,
  patch: Partial<Gradient['stops'][number]>,
): Gradient {
  const next = clone(gradient);
  if (!next.stops[index]) throw new Error('Unknown gradient stop');
  if (patch.offset !== undefined && !Number.isFinite(patch.offset))
    throw new Error('Invalid gradient position');
  if (patch.color !== undefined && !/^#[0-9a-f]{6}$/i.test(patch.color))
    throw new Error('Invalid gradient color');
  if (patch.opacity !== undefined && !Number.isFinite(patch.opacity))
    throw new Error('Invalid gradient opacity');
  if (patch.opacity !== undefined)
    patch = { ...patch, opacity: Math.max(0, Math.min(1, patch.opacity)) };
  next.stops[index] = {
    ...next.stops[index],
    ...patch,
    offset:
      patch.offset === undefined
        ? next.stops[index].offset
        : Math.max(0, Math.min(1, patch.offset)),
  };
  next.stops.sort((a, b) => a.offset - b.offset);
  return next;
}
export function addGradientStop(gradient: Gradient, position?: number): Gradient {
  if (gradient.stops.length >= 32) throw new Error('A gradient supports up to 32 stops');
  if (position !== undefined && !Number.isFinite(position))
    throw new Error('Invalid gradient position');
  const next = clone(gradient);
  const offset = position === undefined
    ? midpointOfWidestGap(gradient)
    : Math.max(0, Math.min(1, position));
  const a = [...next.stops].reverse().find((s) => s.offset <= offset) ?? next.stops[0];
  const b = next.stops.find((s) => s.offset >= offset) ?? next.stops.at(-1)!;
  const t =
    a.offset === b.offset
      ? 0
      : Math.max(0, Math.min(1, (offset - a.offset) / (b.offset - a.offset)));
  const color =
    '#' +
    [1, 3, 5]
      .map((i) =>
        Math.round(
          parseInt(a.color.slice(i, i + 2), 16) * (1 - t) +
            parseInt(b.color.slice(i, i + 2), 16) * t,
        )
          .toString(16)
          .padStart(2, '0'),
      )
      .join('');
  next.stops.push({
    offset,
    color,
    ...(a.opacity !== undefined || b.opacity !== undefined
      ? { opacity: (a.opacity ?? 1) * (1 - t) + (b.opacity ?? 1) * t }
      : {}),
  });
  next.stops.sort((a, b) => a.offset - b.offset);
  return next;
}
function midpointOfWidestGap(gradient: Gradient) {
  const bounds = [0, ...gradient.stops.map((s) => s.offset), 1];
  let start = 0;
  let end = 0;
  for (let i = 1; i < bounds.length; i++) {
    if (bounds[i] - bounds[i - 1] > end - start) {
      start = bounds[i - 1];
      end = bounds[i];
    }
  }
  return (start + end) / 2;
}

export function removeGradientStop(gradient: Gradient, index: number): Gradient {
  if (gradient.stops.length <= 2) throw new Error('A gradient needs at least two stops');
  if (!gradient.stops[index]) throw new Error('Unknown gradient stop');
  const next = clone(gradient);
  next.stops.splice(index, 1);
  return next;
}

/** Transform paint endpoints in local coordinates, independently of vector geometry. */
export function transformGradient(
  gradient: Gradient,
  x: number,
  y: number,
  degrees: number,
  scale: number,
): Gradient {
  if (![x, y, degrees, scale].every(Number.isFinite) || scale <= 0 || scale > 100)
    throw new Error('Invalid gradient transform');
  const next = clone(gradient),
    angle = (degrees * Math.PI) / 180;
  const dx = (gradient.to.x - gradient.from.x) * scale,
    dy = (gradient.to.y - gradient.from.y) * scale;
  next.from = { x: gradient.from.x + x, y: gradient.from.y + y };
  next.to = {
    x: next.from.x + dx * Math.cos(angle) - dy * Math.sin(angle),
    y: next.from.y + dx * Math.sin(angle) + dy * Math.cos(angle),
  };
  if (gradient.transform) {
    const [a, b, c, d] = gradient.transform,
      co = Math.cos(angle),
      si = Math.sin(angle);
    next.transform = [
      co * co * a - co * si * (b + c) + si * si * d,
      co * si * a + co * co * b - si * si * c - co * si * d,
      co * si * a - si * si * b + co * co * c - co * si * d,
      si * si * a + co * si * (b + c) + co * co * d,
    ];
    if (next.transform.some((v) => Math.abs(v) > 100))
      throw new Error('Gradient transform exceeds basis limits');
  }
  if ([next.from.x, next.from.y, next.to.x, next.to.y].some((v) => Math.abs(v) > 100000))
    throw new Error('Gradient transform exceeds coordinate limits');
  return next;
}

export function gradientPoint(g: Gradient, p: { x: number; y: number }, inverse = false) {
  const [a, b, c, d] = g.transform ?? [1, 0, 0, 1],
    x = p.x - g.from.x,
    y = p.y - g.from.y,
    det = a * d - b * c;
  return inverse
    ? { x: g.from.x + (d * x - c * y) / det, y: g.from.y + (a * y - b * x) / det }
    : { x: g.from.x + a * x + c * y, y: g.from.y + b * x + d * y };
}
export function shapeGradient(g: Gradient, aspect: number, skew: number): Gradient {
  if (
    !Number.isFinite(aspect) ||
    aspect < 0.01 ||
    aspect > 100 ||
    !Number.isFinite(skew) ||
    Math.abs(skew) > 80
  )
    throw new Error('Invalid gradient shape');
  return { ...clone(g), transform: [1, 0, Math.tan((skew * Math.PI) / 180), aspect] };
}

/** Preserve paint under local nonuniform geometry scaling. */
export function resizeGradient(g: Gradient, sx: number, sy: number): Gradient {
  if (![sx, sy].every(Number.isFinite) || sx === 0 || sy === 0)
    throw new Error('Gradient artwork needs nonzero dimensions');
  const next = clone(g),
    dx = g.to.x - g.from.x,
    dy = g.to.y - g.from.y;
  const length2 = dx * dx + dy * dy;
  // Similarity mapping the old endpoint vector to its scaled counterpart.
  // Both circular radial and linear gradients are invariant under this mapping.
  const u = length2 ? (sx * dx * dx + sy * dy * dy) / length2 : 1;
  const v = length2 ? ((sy - sx) * dx * dy) / length2 : 0;
  const divisor = u * u + v * v;
  const [a, b, c, d] = g.transform ?? [1, 0, 0, 1];
  next.transform = [
    (sx * (a * u - c * v)) / divisor,
    (sy * (b * u - d * v)) / divisor,
    (sx * (a * v + c * u)) / divisor,
    (sy * (b * v + d * u)) / divisor,
  ];
  const [na, nb, nc, nd] = next.transform;
  if (
    next.transform.some((n) => !Number.isFinite(n) || Math.abs(n) > 100) ||
    Math.abs(na * nd - nb * nc) < 1e-6
  )
    throw new Error('Resize exceeds gradient transform limits');
  next.from = { x: g.from.x * sx, y: g.from.y * sy };
  next.to = { x: g.to.x * sx, y: g.to.y * sy };
  if (
    [next.from.x, next.from.y, next.to.x, next.to.y].some(
      (n) => !Number.isFinite(n) || Math.abs(n) > 100000,
    )
  )
    throw new Error('Resize exceeds gradient coordinate limits');
  return next;
}

/** Move the endpoint in artwork coordinates while retaining the gradient's affine basis. */
export function moveGradientEndpoint(g: Gradient, target: { x: number; y: number }): Gradient {
  const to = gradientPoint(g, target, true);
  if (![to.x, to.y].every(v => Number.isFinite(v) && Math.abs(v) <= 100000) ||
      Math.hypot(to.x - g.from.x, to.y - g.from.y) < 1e-6)
    throw new Error('Gradient endpoint must remain finite and distinct from its origin.');
  return { ...clone(g), to };
}

/** Secondary paint-axis handle; its two directions control ellipse height and skew. */
export function gradientAxis(g: Gradient) {
  const dx = g.to.x - g.from.x,
    dy = g.to.y - g.from.y;
  return gradientPoint(g, { x: g.from.x - dy, y: g.from.y + dx });
}
export function moveGradientAxis(g: Gradient, target: { x: number; y: number }): Gradient {
  const dx = g.to.x - g.from.x,
    dy = g.to.y - g.from.y,
    n = dx * dx + dy * dy;
  if (n < 1e-10) throw new Error('Set a gradient radius before editing its secondary axis');
  const p = gradientPoint(g, g.to),
    u = { x: p.x - g.from.x, y: p.y - g.from.y },
    v = { x: target.x - g.from.x, y: target.y - g.from.y };
  const transform: [number, number, number, number] = [
    (u.x * dx - v.x * dy) / n,
    (u.y * dx - v.y * dy) / n,
    (u.x * dy + v.x * dx) / n,
    (u.y * dy + v.y * dx) / n,
  ];
  if (
    transform.some((x) => !Number.isFinite(x) || Math.abs(x) > 100) ||
    Math.abs(transform[0] * transform[3] - transform[1] * transform[2]) < 1e-6
  )
    throw new Error('Gradient axis must remain nondegenerate and within transform limits');
  return { ...clone(g), transform };
}

export function gradientStopPoint(g: Gradient, index: number) {
  const t = g.stops[index].offset;
  return gradientPoint(g, {
    x: g.from.x + (g.to.x - g.from.x) * t,
    y: g.from.y + (g.to.y - g.from.y) * t,
  });
}
export function moveGradientStop(g: Gradient, index: number, point: { x: number; y: number }) {
  const p = gradientPoint(g, point, true),
    dx = g.to.x - g.from.x,
    dy = g.to.y - g.from.y,
    n = dx * dx + dy * dy;
  if (n < 1e-10) return clone(g);
  return editGradientStop(g, index, {
    offset: ((p.x - g.from.x) * dx + (p.y - g.from.y) * dy) / n,
  });
}

type Vec = { x: number; y: number };
/** A gradient's paint box in local space: `axis` runs from the start to the end
 * (the radius for radial gradients) and `normal` is the perpendicular axis. */
export type GradientFrame = { origin: Vec; axis: Vec; normal: Vec };
export type GradientHandle = 'center' | 'width' | 'size' | 'rotate' | 'focal';

export function gradientFrame(g: Gradient): GradientFrame {
  const [a, b, c, d] = g.transform ?? [1, 0, 0, 1];
  const dx = g.to.x - g.from.x, dy = g.to.y - g.from.y;
  return {
    origin: { ...g.from },
    axis: { x: a * dx + c * dy, y: b * dx + d * dy },
    normal: { x: a * -dy + c * dx, y: b * -dy + d * dx },
  };
}

/** Rebuild a gradient from a paint box; an orthogonal box of equal sides needs no basis. */
export function frameGradient(g: Gradient, frame: GradientFrame): Gradient {
  const { origin, axis, normal } = frame;
  const length2 = axis.x * axis.x + axis.y * axis.y;
  if (!(length2 > 1e-8) || !Number.isFinite(length2)) throw new Error('Gradient is too small to transform');
  const p = { x: -axis.y, y: axis.x };
  // T maps (axis, perp(axis)) to (axis, normal): T = (axis·axisᵀ + normal·pᵀ) / |axis|².
  const transform: [number, number, number, number] = [
    (axis.x * axis.x + normal.x * p.x) / length2,
    (axis.y * axis.x + normal.y * p.x) / length2,
    (axis.x * axis.y + normal.x * p.y) / length2,
    (axis.y * axis.y + normal.y * p.y) / length2,
  ];
  const identity = Math.abs(transform[0] - 1) < 1e-9 && Math.abs(transform[1]) < 1e-9 &&
    Math.abs(transform[2]) < 1e-9 && Math.abs(transform[3] - 1) < 1e-9;
  const next = clone(g);
  next.from = { ...origin };
  next.to = { x: origin.x + axis.x, y: origin.y + axis.y };
  if (identity) delete next.transform;
  else next.transform = transform;
  const det = transform[0] * transform[3] - transform[1] * transform[2];
  if (!identity && (transform.some(v => !Number.isFinite(v) || Math.abs(v) > 100) || Math.abs(det) < 1e-6))
    throw new Error('Gradient transform exceeds basis limits');
  if ([next.from.x, next.from.y, next.to.x, next.to.y].some(v => !Number.isFinite(v) || Math.abs(v) > 100000))
    throw new Error('Gradient transform exceeds coordinate limits');
  return next;
}

/**
 * Flash Gradient Transform handles in local space. Linear: center, width (end
 * of the ramp) and rotate (corner of the box). Radial: center, focal point,
 * width (ellipse axis), size (uniform) and rotate.
 */
export function gradientHandles(g: Gradient) {
  const { origin, axis, normal } = gradientFrame(g);
  const at = (u: number, v: number) => ({
    x: origin.x + axis.x * u + normal.x * v,
    y: origin.y + axis.y * u + normal.y * v,
  });
  if (g.kind === 'linear')
    return {
      center: at(0.5, 0), width: at(1, 0), rotate: at(1, -0.5),
      box: [at(0, -0.5), at(1, -0.5), at(1, 0.5), at(0, 0.5)],
    } as { center: Vec; width: Vec; rotate: Vec; size?: Vec; focal?: Vec; box: Vec[] };
  const s = Math.SQRT1_2;
  return {
    center: at(0, 0), focal: at(g.focal ?? 0, 0), width: at(1, 0), size: at(s, s), rotate: at(0, 1),
    box: Array.from({ length: 65 }, (_, i) => at(Math.cos((i * Math.PI) / 32), Math.sin((i * Math.PI) / 32))),
  } as { center: Vec; width: Vec; rotate: Vec; size?: Vec; focal?: Vec; box: Vec[] };
}

/**
 * Drag a Flash gradient handle from `start` to `target` (local points). Linear
 * gradients scale and rotate about their center; radial ones about the center
 * point. With `constrain`, rotation snaps to 45° steps like Shift in Flash.
 */
export function dragGradientHandle(g: Gradient, handle: GradientHandle, start: Vec, target: Vec,
    constrain = false, placement?: Matrix): Gradient {
  const frame = gradientFrame(g);
  const { axis, normal } = frame;
  const length2 = axis.x * axis.x + axis.y * axis.y;
  const radial = g.kind === 'radial';
  const center = radial ? frame.origin : { x: frame.origin.x + axis.x / 2, y: frame.origin.y + axis.y / 2 };
  const scale = (v: Vec, k: number) => ({ x: v.x * k, y: v.y * k });
  const place = (nextAxis: Vec, nextNormal: Vec) => frameGradient(g, {
    origin: radial ? center : { x: center.x - nextAxis.x / 2, y: center.y - nextAxis.y / 2 },
    axis: nextAxis, normal: nextNormal,
  });
  // A handle never collapses the box: keep at least half a unit along each axis.
  const minimum = (length: number) => Math.max(1e-3, 0.5 / Math.max(1e-9, length));
  switch (handle) {
    case 'center':
      return transformGradient(g, target.x - start.x, target.y - start.y, 0, 1);
    case 'focal': {
      if (!radial) return clone(g);
      const ratio = ((target.x - center.x) * axis.x + (target.y - center.y) * axis.y) / length2;
      const focal = Math.round(Math.max(-0.99, Math.min(0.99, ratio)) * 1000) / 1000;
      const next = clone(g);
      if (focal) next.focal = focal;
      else delete next.focal;
      return next;
    }
    case 'width': {
      const half = radial ? 1 : 0.5;
      const k = ((target.x - center.x) * axis.x + (target.y - center.y) * axis.y) / (length2 * half);
      return place(scale(axis, Math.max(minimum(Math.sqrt(length2)), k)), normal);
    }
    case 'size': {
      const h = { x: (axis.x + normal.x) * Math.SQRT1_2, y: (axis.y + normal.y) * Math.SQRT1_2 };
      const k = ((target.x - center.x) * h.x + (target.y - center.y) * h.y) / (h.x * h.x + h.y * h.y);
      const bounded = Math.max(minimum(Math.min(Math.sqrt(length2), Math.hypot(normal.x, normal.y))), k);
      return place(scale(axis, bounded), scale(normal, bounded));
    }
    case 'rotate': {
      let angle = Math.atan2(target.y - center.y, target.x - center.x) - Math.atan2(start.y - center.y, start.x - center.x);
      if (constrain) {
        const current = Math.atan2(axis.y, axis.x), step = Math.PI / 4;
        const basis: Matrix = placement ? [placement[0], placement[1], placement[2], placement[3], 0, 0] : [1, 0, 0, 1, 0, 0];
        const direction = mapPoint(basis, { x: Math.cos(current + angle), y: Math.sin(current + angle) });
        const snapped = Math.round(Math.atan2(direction.y, direction.x) / step) * step;
        const local = inversePoint(basis, { x: Math.cos(snapped), y: Math.sin(snapped) });
        angle = Math.atan2(local.y, local.x) - current;
      }
      const cos = Math.cos(angle), sin = Math.sin(angle);
      const turn = (v: Vec) => ({ x: v.x * cos - v.y * sin, y: v.x * sin + v.y * cos });
      return place(turn(axis), turn(normal));
    }
  }
}
