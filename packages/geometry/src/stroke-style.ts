import type { StrokeStyle } from '../../document/src/stroke-style';
import type { Command } from './drawing';

/**
 * The marks of a styled line: open paths drawn with a pen of `width`, and closed paths filled
 * with the stroke paint. Every renderer draws these in place of the solid outline, so a dashed
 * or hatched line looks the same on the stage, in previews and in every export.
 */
export type StrokeParts = { stroke?: Command[]; fill?: Command[]; width: number; cap: 'butt' | 'round' };

/** Marks beyond this are not worth their cost: the line is then drawn solid. */
export const MAX_STROKE_MARKS = 4000;

type Path = { x: number[]; y: number[]; at: number[]; length: number; closed: boolean };

/** Deterministic noise: a styled line must not change between repaints or exports. */
function noise(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function flatten(commands: readonly Command[]): Path[] {
  const paths: Path[] = [];
  let x: number[] = [], y: number[] = [], closed = false;
  const finish = () => {
    if (x.length > 1) {
      const at = [0];
      for (let i = 1; i < x.length; i++) at.push(at[i - 1] + Math.hypot(x[i] - x[i - 1], y[i] - y[i - 1]));
      if (at[at.length - 1] > 0) paths.push({ x, y, at, length: at[at.length - 1], closed });
    }
    x = [];
    y = [];
    closed = false;
  };
  const push = (px: number, py: number) => {
    if (x.length && x[x.length - 1] === px && y[y.length - 1] === py) return;
    x.push(px);
    y.push(py);
  };
  for (const c of commands) {
    if (c[0] === 'M') {
      finish();
      push(c[1], c[2]);
    } else if (c[0] === 'L') push(c[1], c[2]);
    else if (c[0] === 'C') {
      const x0 = x[x.length - 1] ?? c[1], y0 = y[y.length - 1] ?? c[2];
      const span = Math.hypot(c[1] - x0, c[2] - y0) + Math.hypot(c[3] - c[1], c[4] - c[2]) + Math.hypot(c[5] - c[3], c[6] - c[4]);
      const steps = Math.max(4, Math.min(256, Math.ceil(span / 2)));
      for (let i = 1; i <= steps; i++) {
        const t = i / steps, u = 1 - t;
        push(u * u * u * x0 + 3 * u * u * t * c[1] + 3 * u * t * t * c[3] + t * t * t * c[5],
          u * u * u * y0 + 3 * u * u * t * c[2] + 3 * u * t * t * c[4] + t * t * t * c[6]);
      }
    } else if (x.length) {
      push(x[0], y[0]);
      closed = true;
      const startX = x[0], startY = y[0];
      finish();
      // Canvas continues from the closed subpath's start.
      push(startX, startY);
    }
  }
  finish();
  return paths;
}

/** Position and unit tangent at a distance along the path. `hint` speeds up increasing queries. */
function locate(path: Path, distance: number, hint = { i: 1 }) {
  const d = Math.max(0, Math.min(path.length, distance));
  let i = Math.max(1, Math.min(hint.i, path.at.length - 1));
  if (path.at[i - 1] > d) i = 1;
  while (i < path.at.length - 1 && path.at[i] < d) i++;
  hint.i = i;
  const span = path.at[i] - path.at[i - 1] || 1, t = (d - path.at[i - 1]) / span;
  const dx = (path.x[i] - path.x[i - 1]) / span, dy = (path.y[i] - path.y[i - 1]) / span;
  return { x: path.x[i - 1] + (path.x[i] - path.x[i - 1]) * t, y: path.y[i - 1] + (path.y[i] - path.y[i - 1]) * t, dx, dy };
}

/** The stretch of the path between two distances, as one open subpath. */
function stretch(out: Command[], path: Path, from: number, to: number, hint: { i: number }) {
  const start = locate(path, from, hint);
  out.push(['M', start.x, start.y]);
  for (let i = hint.i; i < path.at.length && path.at[i] < to; i++)
    if (path.at[i] > from) out.push(['L', path.x[i], path.y[i]]);
  const end = locate(path, to, hint);
  out.push(['L', end.x, end.y]);
}

const CIRCLE = 0.5522847498;
function dot(out: Command[], x: number, y: number, r: number) {
  const k = r * CIRCLE;
  out.push(['M', x + r, y], ['C', x + r, y + k, x + k, y + r, x, y + r], ['C', x - k, y + r, x - r, y + k, x - r, y],
    ['C', x - r, y - k, x - k, y - r, x, y - r], ['C', x + k, y - r, x + r, y - k, x + r, y], ['Z']);
}

const index = <T extends string>(choices: readonly T[], value: T) => Math.max(0, choices.indexOf(value));

/** Compile the marks of a styled line from its outline in local coordinates. */
export function strokeParts(commands: readonly Command[], strokeWidth: number, style: StrokeStyle): StrokeParts | undefined {
  const width = strokeWidth || 1;
  if (!(width > 0) || !Number.isFinite(width)) return;
  const paths = flatten(commands);
  const total = paths.reduce((sum, path) => sum + path.length, 0);
  if (!paths.length || !Number.isFinite(total)) return;
  const stroke: Command[] = [], fill: Command[] = [];
  let marks = 0;
  const admit = (count: number) => (marks += count) <= MAX_STROKE_MARKS;

  if (style.kind === 'dashed') {
    const period = style.dash + style.gap;
    if (!admit(Math.ceil(total / period) + paths.length)) return;
    for (const path of paths) {
      const hint = { i: 1 };
      for (let from = 0; from < path.length; from += period) stretch(stroke, path, from, Math.min(path.length, from + style.dash), hint);
    }
    return { stroke, width, cap: 'butt' };
  }

  if (style.kind === 'dotted') {
    const period = width + style.gap;
    if (!admit(Math.ceil(total / period) + paths.length)) return;
    for (const path of paths) {
      // Spread the dots evenly so a closed outline has no odd gap where it meets itself.
      const count = Math.max(1, Math.round(path.length / period)), step = path.length / (path.closed ? count : Math.max(1, count - 1) || 1);
      const hint = { i: 1 };
      for (let i = 0; i < count; i++) {
        const p = locate(path, count === 1 ? path.length / 2 : i * step, hint);
        dot(fill, p.x, p.y, width / 2);
      }
    }
    return { fill, width, cap: 'round' };
  }

  if (style.kind === 'ragged') {
    const height = [0, 0.2, 0.45, 0.8][index(['flat', 'wavy', 'very-wavy', 'wild'], style.waveHeight)] * width;
    const wave = [3, 6, 12, 24][index(['very-short', 'short', 'medium', 'long'], style.waveLength)] + 1.5 * width;
    const dotted = style.pattern.includes('dotted'), triple = style.pattern.includes('triple'), random = style.pattern.includes('random');
    const estimate = style.pattern === 'solid' ? total / (wave / 2) : total / (dotted ? width * 2 : wave);
    if (!admit(Math.ceil(estimate) + paths.length)) return;
    paths.forEach((source, n) => {
      const rand = noise(0x51ed270b + n * 7919);
      // The wavering line itself: the outline pushed sideways by an amount that changes every half wave.
      const steps = Math.max(1, Math.round(source.length / (wave / 2)));
      const wavy: Path = { x: [], y: [], at: [0], length: 0, closed: source.closed };
      const hint = { i: 1 };
      let first = 0;
      for (let i = 0; i <= steps; i++) {
        const p = locate(source, (i / steps) * source.length, hint);
        let offset = height ? (rand() * 2 - 1) * height : 0;
        if (i === 0) first = offset;
        if (i === steps && source.closed) offset = first;
        wavy.x.push(p.x - p.dy * offset);
        wavy.y.push(p.y + p.dx * offset);
        if (i) wavy.at.push(wavy.at[i - 1] + Math.hypot(wavy.x[i] - wavy.x[i - 1], wavy.y[i] - wavy.y[i - 1]));
      }
      wavy.length = wavy.at[wavy.at.length - 1];
      if (!(wavy.length > 0)) return;
      if (style.pattern === 'solid') {
        stretch(stroke, wavy, 0, wavy.length, { i: 1 });
        if (source.closed) stroke.push(['Z']);
        return;
      }
      const walk = { i: 1 };
      if (!dotted) {
        // Simple: even dashes. Random: dashes and gaps of uneven length.
        for (let from = 0; from < wavy.length; ) {
          const dash = wave * (random ? 0.4 + rand() * 1.2 : 0.75), gap = wave * (random ? 0.2 + rand() * 0.6 : 0.4);
          stretch(stroke, wavy, from, Math.min(wavy.length, from + dash), walk);
          from += dash + gap;
        }
        return;
      }
      for (let at = 0, group = 0; at <= wavy.length; group++) {
        const p = locate(wavy, at, walk);
        dot(fill, p.x, p.y, width / 2);
        // Dots sit close together; a triple pattern rests after every third dot.
        at += width * (1.3 + (random ? rand() * 0.9 : 0.3) + (triple && group % 3 === 2 ? 2 : 0));
      }
    });
    return { ...(stroke.length ? { stroke } : {}), ...(fill.length ? { fill } : {}), width, cap: 'round' };
  }

  if (style.kind === 'stipple') {
    const scale = Math.max(0.75, Math.min(4, width / 6));
    const radius = [0.4, 0.7, 1.1, 1.6][index(['tiny', 'small', 'medium', 'large'], style.dotSize)] * scale;
    const spread = [0, 0.2, 0.5, 0.9][index(['one-size', 'small', 'varied', 'random'], style.variation)];
    const cover = [0.6, 0.4, 0.2, 0.1][index(['very-dense', 'dense', 'sparse', 'very-sparse'], style.density)];
    const each = cover * width / (Math.PI * radius * radius);
    if (!admit(Math.ceil(total * each) + paths.length)) return;
    paths.forEach((path, n) => {
      const rand = noise(0x2c9277b5 + n * 7919);
      const count = Math.max(1, Math.round(path.length * each));
      const hint = { i: 1 };
      for (let i = 0; i < count; i++) {
        // Even steps along the line with scatter keep the density uniform; `locate` stays monotonic.
        const p = locate(path, ((i + rand()) / count) * path.length, hint);
        const r = radius * (1 - spread * rand());
        const side = (rand() * 2 - 1) * Math.max(0, width / 2 - r);
        dot(fill, p.x - p.dy * side, p.y + p.dx * side, r);
      }
    });
    return { fill, width, cap: 'round' };
  }

  const pen = [0.5, 1, 1.5, 2.5][index(['hairline', 'thin', 'medium', 'thick'], style.thickness)];
  const space = [2, 4, 7, 11][index(['very-close', 'close', 'distant', 'very-distant'], style.space)] + pen;
  const jiggle = [0, 0.15, 0.35, 0.7][index(['none', 'bounce', 'loose', 'wild'], style.jiggle)];
  const turn = [0, 10, 25, 90][index(['none', 'slight', 'medium', 'free'], style.rotate)] * Math.PI / 180;
  const bow = [0, 0.15, 0.3, 0.5][index(['straight', 'slight', 'medium', 'very-curved'], style.curve)];
  const shortest = [1, 0.85, 0.6, 0.2][index(['equal', 'slight', 'medium', 'random'], style.length)];
  if (!admit(Math.ceil(total / space) + paths.length)) return;
  paths.forEach((path, n) => {
    const rand = noise(0x7f4a7c15 + n * 7919);
    const count = Math.max(1, Math.round(path.length / space));
    const hint = { i: 1 };
    for (let i = 0; i < count; i++) {
      const at = Math.max(0, Math.min(path.length, ((i + 0.5 + (rand() * 2 - 1) * jiggle * 0.5) / count) * path.length));
      const p = locate(path, at, hint);
      const angle = Math.atan2(p.dx, -p.dy) + (rand() * 2 - 1) * turn;
      const half = (width / 2) * (shortest + (1 - shortest) * rand());
      const ax = Math.cos(angle) * half, ay = Math.sin(angle) * half;
      stroke.push(['M', p.x - ax, p.y - ay]);
      if (bow) {
        // Bow the hatch along the line, like a quick pen flick.
        const bend = bow * half * (rand() < 0.5 ? -1 : 1), bx = -Math.sin(angle) * bend, by = Math.cos(angle) * bend;
        stroke.push(['C', p.x - ax / 3 + bx, p.y - ay / 3 + by, p.x + ax / 3 + bx, p.y + ay / 3 + by, p.x + ax, p.y + ay]);
      } else stroke.push(['L', p.x + ax, p.y + ay]);
    }
  });
  return { stroke, width: pen, cap: 'butt' };
}
