import { MAX_VECTOR_POINTS, type BezierNode, type Point } from '@splash/document';

/**
 * Bitmap tracing in the spirit of Flash's Trace Bitmap and Illustrator's Image
 * Trace: reduce the image to a palette (color, grayscale or black and white),
 * remove specks smaller than the noise area, trace each color's boundaries on
 * the pixel grid and fit them with Bézier curves.
 *
 * Boundaries are split at junctions (where three regions meet) into chains;
 * each chain is fitted once and shared by both regions it separates, so
 * neighboring colors meet exactly, with no gaps or overlaps.
 */
export const BITMAP_TRACE_DETAILS = [128, 256, 512, 1024] as const;
export type BitmapTraceDetail = (typeof BITMAP_TRACE_DETAILS)[number];
export const TRACE_MODES = ['color', 'grayscale', 'blackwhite'] as const;
export const TRACE_CURVE_FITS = ['pixels', 'very-tight', 'tight', 'normal', 'smooth', 'very-smooth'] as const;
export const TRACE_CORNERS = ['many', 'normal', 'few'] as const;
export const TRACE_METHODS = ['stacked', 'abutting'] as const;
export type BitmapTraceOptions = {
  mode: (typeof TRACE_MODES)[number];
  /** Palette size for color and grayscale traces. */
  colors: number;
  /** Luminance (0–255) below which black-and-white traces are dark. */
  threshold: number;
  /** Regions smaller than this many traced pixels merge into a neighbor. */
  noise: number;
  curveFit: (typeof TRACE_CURVE_FITS)[number];
  corners: (typeof TRACE_CORNERS)[number];
  /** Leave white (and near-white) areas empty. */
  ignoreWhite: boolean;
  /**
   * Abutting: each color is only its own area, cut out of its neighbors.
   * Stacked: each color layer also covers the layers drawn above it, so no
   * background can show along the edges where colors meet.
   */
  method: (typeof TRACE_METHODS)[number];
};
export const DEFAULT_TRACE_OPTIONS: BitmapTraceOptions = {
  mode: 'color', colors: 16, threshold: 128, noise: 4, curveFit: 'normal', corners: 'normal', ignoreWhite: false,
  method: 'stacked',
};
export const MAX_TRACE_COLORS = 64;
export const MAX_TRACE_NOISE = 500;
export type BitmapTraceRaster = { width: number; height: number; rgba: Uint8ClampedArray };
export type BitmapTracePaint = { fill: string; opacity: number; contours: BezierNode[][] };

const DENSE_LIMIT = 6_000_000;

export function validateTraceOptions(input: unknown): BitmapTraceOptions {
  const o = input as Partial<BitmapTraceOptions> | null;
  if (!o || typeof o !== 'object' || !TRACE_MODES.includes(o.mode!) ||
      !Number.isSafeInteger(o.colors) || o.colors! < 2 || o.colors! > MAX_TRACE_COLORS ||
      !Number.isSafeInteger(o.threshold) || o.threshold! < 0 || o.threshold! > 255 ||
      !Number.isSafeInteger(o.noise) || o.noise! < 0 || o.noise! > MAX_TRACE_NOISE ||
      !TRACE_CURVE_FITS.includes(o.curveFit!) || !TRACE_CORNERS.includes(o.corners!) ||
      typeof o.ignoreWhite !== 'boolean' || !TRACE_METHODS.includes(o.method!))
    throw Error('Invalid bitmap trace options.');
  return { mode: o.mode!, colors: o.colors!, threshold: o.threshold!, noise: o.noise!, curveFit: o.curveFit!,
    corners: o.corners!, ignoreWhite: o.ignoreWhite, method: o.method! };
}

type Rgb = [number, number, number];
const luminance = (r: number, g: number, b: number) => 0.299 * r + 0.587 * g + 0.114 * b;
// Weighted RGB distance: close to perceived difference without a color-space conversion.
const distance = (a: Rgb, r: number, g: number, b: number) =>
  2 * (a[0] - r) ** 2 + 4 * (a[1] - g) ** 2 + 3 * (a[2] - b) ** 2;

/** A pixel whose four neighbors all have nearly its color (not an edge blend). */
function isFlat(rgba: Uint8ClampedArray, i: number, width: number, size: number) {
  const x = i % width;
  for (const n of [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i - width, i + width]) {
    if (n < 0 || n >= size) continue;
    if (Math.abs(rgba[n * 4] - rgba[i * 4]) + Math.abs(rgba[n * 4 + 1] - rgba[i * 4 + 1]) +
        Math.abs(rgba[n * 4 + 2] - rgba[i * 4 + 2]) + Math.abs(rgba[n * 4 + 3] - rgba[i * 4 + 3]) > 36) return false;
  }
  return true;
}

/** Pixels below half opacity are transparent; the rest get a palette label (1-based). */
function quantize(rgba: Uint8ClampedArray, width: number, size: number, o: BitmapTraceOptions) {
  const labels = new Uint16Array(size);
  const opaque: number[] = [];
  for (let i = 0; i < size; i++) if (rgba[i * 4 + 3] >= 128) opaque.push(i);
  if (!opaque.length) throw Error('This bitmap has no visible paint to trace.');
  // Build the palette from flat areas: anti-aliased edge pixels are blends of
  // their neighbors and would otherwise take palette entries of their own.
  const flat = opaque.filter(i => isFlat(rgba, i, width, size));
  const pool = flat.length >= Math.max(64, opaque.length * 0.2) ? flat : opaque;
  // Sample large images evenly; the palette is then applied to every pixel.
  const stride = Math.max(1, Math.floor(pool.length / 65536));
  const sample = pool.filter((_, k) => k % stride === 0);
  let centers: Rgb[];
  if (o.mode === 'blackwhite') centers = [[0, 0, 0], [255, 255, 255]];
  else if (o.mode === 'grayscale') {
    const values = sample.map(i => luminance(rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2])).sort((a, b) => a - b);
    let levels = Array.from({ length: o.colors }, (_, k) => values[Math.min(values.length - 1,
      Math.floor((k + 0.5) / o.colors * values.length))]);
    levels = [...new Set(levels)];
    for (let round = 0; round < 8; round++) {
      const sums = levels.map(() => [0, 0]);
      for (const v of values) {
        let best = 0;
        for (let k = 1; k < levels.length; k++) if (Math.abs(levels[k] - v) < Math.abs(levels[best] - v)) best = k;
        sums[best][0] += v; sums[best][1]++;
      }
      levels = sums.filter(s => s[1]).map(s => s[0] / s[1]);
    }
    centers = levels.map(v => [v, v, v]);
  } else centers = colorPalette(rgba, sample, o.colors);
  const nearest = new Map<number, number>();
  const totals = centers.map(() => [0, 0, 0, 0, 0]);
  for (const i of opaque) {
    const r = rgba[i * 4], g = rgba[i * 4 + 1], b = rgba[i * 4 + 2];
    let label: number;
    if (o.mode === 'blackwhite') label = luminance(r, g, b) < o.threshold ? 1 : 2;
    else {
      const key = (r << 16) | (g << 8) | b;
      let found = nearest.get(key);
      if (found === undefined) {
        const lum = luminance(r, g, b);
        found = 0;
        let best = Infinity;
        for (let k = 0; k < centers.length; k++) {
          const c = centers[k];
          const d = o.mode === 'grayscale' ? Math.abs(c[0] - lum) : distance(c, r, g, b);
          if (d < best) { best = d; found = k; }
        }
        nearest.set(key, ++found);
      }
      label = found;
    }
    labels[i] = label;
    const t = totals[label - 1];
    t[0] += r; t[1] += g; t[2] += b; t[3] += rgba[i * 4 + 3]; t[4]++;
  }
  const colors = totals.map((t, k): { rgb: Rgb; alpha: number } => {
    if (!t[4]) return { rgb: centers[k], alpha: 1 };
    const mean: Rgb = [t[0] / t[4], t[1] / t[4], t[2] / t[4]];
    const lum = luminance(...mean);
    return { rgb: o.mode === 'color' ? mean : o.mode === 'grayscale' ? [lum, lum, lum] : centers[k], alpha: t[3] / t[4] / 255 };
  });
  // Ignore white: near-white palette entries stay empty.
  if (o.ignoreWhite)
    for (let i = 0; i < size; i++) {
      const label = labels[i];
      if (label && Math.min(...colors[label - 1].rgb) >= (o.mode === 'blackwhite' ? 128 : 232)) labels[i] = 0;
    }
  return { labels, colors };
}

/** Median cut for a starting palette, refined with a few k-means rounds. Exact when the image has few colors. */
function colorPalette(rgba: Uint8ClampedArray, sample: number[], count: number): Rgb[] {
  const unique = new Map<number, Rgb>();
  for (const i of sample) {
    unique.set((rgba[i * 4] << 16) | (rgba[i * 4 + 1] << 8) | rgba[i * 4 + 2], [rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]]);
    if (unique.size > count) break;
  }
  if (unique.size <= count) return [...unique.values()];
  const pixels = sample.map((i): Rgb => [rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]]);
  let boxes: Rgb[][] = [pixels];
  while (boxes.length < count) {
    let pick = -1, widest = 0, channel = 0;
    boxes.forEach((box, index) => {
      if (box.length < 2) return;
      for (let c = 0; c < 3; c++) {
        let lo = 255, hi = 0;
        for (const p of box) { if (p[c] < lo) lo = p[c]; if (p[c] > hi) hi = p[c]; }
        const score = (hi - lo) * Math.sqrt(box.length);
        if (score > widest) { widest = score; pick = index; channel = c; }
      }
    });
    if (pick < 0) break;
    const box = boxes[pick].sort((a, b) => a[channel] - b[channel]);
    const half = box.length >> 1;
    boxes = [...boxes.slice(0, pick), box.slice(0, half), box.slice(half), ...boxes.slice(pick + 1)];
  }
  let centers = boxes.map((box): Rgb => [0, 1, 2].map(c => box.reduce((s, p) => s + p[c], 0) / box.length) as Rgb);
  for (let round = 0; round < 6; round++) {
    const sums = centers.map(() => [0, 0, 0, 0]);
    for (const p of pixels) {
      let best = 0, bestD = Infinity;
      for (let k = 0; k < centers.length; k++) {
        const d = distance(centers[k], p[0], p[1], p[2]);
        if (d < bestD) { bestD = d; best = k; }
      }
      const s = sums[best];
      s[0] += p[0]; s[1] += p[1]; s[2] += p[2]; s[3]++;
    }
    centers = sums.filter(s => s[3]).map((s): Rgb => [s[0] / s[3], s[1] / s[3], s[2] / s[3]]);
  }
  return centers;
}

/**
 * Merge connected regions smaller than `minArea` into the neighbor they share
 * the most border with. Small empty holes inside paint are filled the same
 * way; empty areas touching the image edge (the background) are kept.
 */
function despeckle(labels: Uint16Array, width: number, height: number, minArea: number) {
  if (minArea < 2) return;
  const size = width * height;
  const component = new Int32Array(size).fill(-1);
  const order = new Int32Array(size);
  const spans: { label: number; start: number; end: number; edge: boolean }[] = [];
  let cursor = 0;
  for (let seed = 0; seed < size; seed++) {
    if (component[seed] >= 0) continue;
    const label = labels[seed], start = cursor;
    let edge = false;
    component[seed] = spans.length;
    order[cursor++] = seed;
    for (let k = start; k < cursor; k++) {
      const i = order[k], x = i % width, y = (i - x) / width;
      if (x === 0 || y === 0 || x === width - 1 || y === height - 1) edge = true;
      for (const n of [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, y > 0 ? i - width : -1, y < height - 1 ? i + width : -1])
        if (n >= 0 && component[n] < 0 && labels[n] === label) {
          component[n] = spans.length;
          order[cursor++] = n;
        }
    }
    spans.push({ label, start, end: cursor, edge });
  }
  const small = spans.map((span, index) => ({ span, index }))
    .filter(({ span }) => span.end - span.start < minArea && (span.label || !span.edge))
    .sort((a, b) => (a.span.end - a.span.start) - (b.span.end - b.span.start) || a.index - b.index);
  for (const { span } of small) {
    const votes = new Map<number, number>();
    const own = labels[order[span.start]];
    for (let k = span.start; k < span.end; k++) {
      const i = order[k], x = i % width, y = (i - x) / width;
      for (const n of [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, y > 0 ? i - width : -1, y < height - 1 ? i + width : -1])
        if (n >= 0 && labels[n] !== own) votes.set(labels[n], (votes.get(labels[n]) ?? 0) + 1);
    }
    // Smaller specks merged into this one first can leave it touching only its own color: it has grown, so keep it.
    if (!votes.size) continue;
    let target = -1, most = 0;
    for (const [label, count] of votes) if (label && (count > most || (count === most && label < target))) { most = count; target = label; }
    // A speck that only touches empty space is removed.
    if (target < 0) target = 0;
    if (target === own) continue;
    for (let k = span.start; k < span.end; k++) labels[order[k]] = target;
  }
}

const stepX = [1, 0, -1, 0], stepY = [0, 1, 0, -1];
// Cell offsets from the starting vertex of each clockwise edge.
const cellX = [0, -1, -1, 0], cellY = [0, 0, -1, -1];
const edgeBits = [1, 2, 4, 8];
const turns = [1, 0, 3, 2];

/** Every boundary ring of every label, as dense unit-step vertex lists. */
function traceRings(labels: Uint16Array, width: number, height: number, budget: { dense: number }) {
  const size = width * height;
  const edges = new Uint8Array(size), visited = new Uint8Array(size);
  for (let i = 0; i < size; i++) {
    const label = labels[i], x = i % width;
    if (!label) continue;
    if (i < width || labels[i - width] !== label) edges[i] |= 1;
    if (x === width - 1 || labels[i + 1] !== label) edges[i] |= 2;
    if (i >= size - width || labels[i + width] !== label) edges[i] |= 4;
    if (x === 0 || labels[i - 1] !== label) edges[i] |= 8;
  }
  const rings: { label: number; points: Point[] }[] = [];
  for (let start = 0; start < size; start++) for (let direction = 0; direction < 4; direction++) {
    const bit = edgeBits[direction];
    if (!(edges[start] & bit) || visited[start] & bit) continue;
    const label = labels[start], points: Point[] = [];
    let cell = start, edge = direction;
    let x = start % width - cellX[edge], y = Math.floor(start / width) - cellY[edge];
    do {
      if (visited[cell] & edgeBits[edge]) throw Error('Bitmap boundary could not be traced.');
      visited[cell] |= edgeBits[edge];
      x += stepX[edge];
      y += stepY[edge];
      // At a diagonal contact keep the current painted side on the right.
      const next = turns.find(turn => {
        const d = (edge + turn) % 4, nx = x + cellX[d], ny = y + cellY[d], i = ny * width + nx;
        return nx >= 0 && nx < width && ny >= 0 && ny < height && labels[i] === label && (edges[i] & edgeBits[d]);
      });
      if (next === undefined) throw Error('Bitmap boundary could not be traced.');
      if (++budget.dense > DENSE_LIMIT)
        throw Error('The trace is too complex. Choose fewer colors, more noise reduction or lower detail.');
      points.push({ x, y });
      edge = (edge + next) % 4;
      cell = (y + cellY[edge]) * width + x + cellX[edge];
    } while (cell !== start || edge !== direction);
    rings.push({ label, points });
  }
  return rings;
}

/** A cubic segment; `span` is the range of chain vertices it covers (unwrapped for loops). */
type Curve = { a: Point; b: Point; c: Point; d: Point; straight: boolean; span?: [number, number]; underlap?: boolean };
const sub = (p: Point, q: Point) => ({ x: p.x - q.x, y: p.y - q.y });
const add = (p: Point, q: Point) => ({ x: p.x + q.x, y: p.y + q.y });
const scale = (p: Point, k: number) => ({ x: p.x * k, y: p.y * k });
const dot = (p: Point, q: Point) => p.x * q.x + p.y * q.y;
const norm = (p: Point) => { const l = Math.hypot(p.x, p.y) || 1; return { x: p.x / l, y: p.y / l }; };
const bezier = (c: Curve, t: number) => {
  const s = 1 - t;
  return { x: s * s * s * c.a.x + 3 * s * s * t * c.b.x + 3 * s * t * t * c.c.x + t * t * t * c.d.x,
    y: s * s * s * c.a.y + 3 * s * s * t * c.b.y + 3 * s * t * t * c.c.y + t * t * t * c.d.y };
};
const line = (a: Point, d: Point, span?: [number, number]): Curve => ({ a, b: a, c: d, d, straight: true, span });

const FIT: Record<BitmapTraceOptions['curveFit'], { passes: number; tolerance: number }> = {
  'pixels': { passes: 0, tolerance: 0 }, 'very-tight': { passes: 1, tolerance: 0.35 }, 'tight': { passes: 2, tolerance: 0.6 },
  'normal': { passes: 3, tolerance: 0.9 }, 'smooth': { passes: 5, tolerance: 1.5 }, 'very-smooth': { passes: 8, tolerance: 2.3 },
};
// Corner window (in trace pixels) and the largest interior angle that still counts as a corner.
const CORNER: Record<BitmapTraceOptions['corners'], { reach: number; angle: number }> = {
  many: { reach: 3, angle: 138 }, normal: { reach: 4, angle: 118 }, few: { reach: 6, angle: 98 },
};

/** Schneider's least-squares fit of cubic Béziers to points, with fixed end tangents. */
function fitCubics(points: Point[], left: Point, right: Point, tolerance: number, depth = 0): Curve[] {
  const first = points[0], last = points[points.length - 1];
  if (points.length === 2) {
    const third = Math.hypot(last.x - first.x, last.y - first.y) / 3;
    return [{ a: first, b: add(first, scale(left, third)), c: add(last, scale(right, third)), d: last, straight: false, span: [0, 1] }];
  }
  const chord = [0];
  for (let i = 1; i < points.length; i++) chord.push(chord[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y));
  let u = chord.map(v => v / (chord[chord.length - 1] || 1));
  const generate = () => {
    let c00 = 0, c01 = 0, c11 = 0, x0 = 0, x1 = 0;
    for (let i = 0; i < points.length; i++) {
      const t = u[i], s = 1 - t, a1 = scale(left, 3 * s * s * t), a2 = scale(right, 3 * s * t * t);
      c00 += dot(a1, a1); c01 += dot(a1, a2); c11 += dot(a2, a2);
      const tmp = sub(points[i], add(scale(first, s * s * s + 3 * s * s * t), scale(last, 3 * s * t * t + t * t * t)));
      x0 += dot(a1, tmp); x1 += dot(a2, tmp);
    }
    const det = c00 * c11 - c01 * c01;
    let alphaL = det ? (x0 * c11 - x1 * c01) / det : 0, alphaR = det ? (c00 * x1 - c01 * x0) / det : 0;
    const span = Math.hypot(last.x - first.x, last.y - first.y), eps = 1e-6 * span;
    if (alphaL < eps || alphaR < eps) alphaL = alphaR = span / 3;
    return { a: first, b: add(first, scale(left, alphaL)), c: add(last, scale(right, alphaR)), d: last, straight: false };
  };
  const error = (curve: Curve) => {
    let worst = 0, split = points.length >> 1;
    for (let i = 1; i < points.length - 1; i++) {
      const p = bezier(curve, u[i]), d = (p.x - points[i].x) ** 2 + (p.y - points[i].y) ** 2;
      if (d >= worst) { worst = d; split = i; }
    }
    return { worst, split };
  };
  let curve = generate(), { worst, split } = error(curve);
  const whole = (c: Curve): Curve[] => [{ ...c, span: [0, points.length - 1] }];
  if (worst <= tolerance * tolerance) return whole(curve);
  if (worst <= 4 * tolerance * tolerance)
    for (let round = 0; round < 4; round++) {
      // Newton–Raphson reparameterization toward each point's nearest curve position.
      u = u.map((t, i) => {
        const s = 1 - t, p = bezier(curve, t);
        const d1 = add(add(scale(sub(curve.b, curve.a), 3 * s * s), scale(sub(curve.c, curve.b), 6 * s * t)), scale(sub(curve.d, curve.c), 3 * t * t));
        const d2 = add(scale(add(sub(curve.c, scale(curve.b, 2)), curve.a), 6 * s), scale(add(sub(curve.d, scale(curve.c, 2)), curve.b), 6 * t));
        const diff = sub(p, points[i]), denominator = dot(d1, d1) + dot(diff, d2);
        return denominator ? Math.max(0, Math.min(1, t - dot(diff, d1) / denominator)) : t;
      });
      curve = generate();
      ({ worst, split } = error(curve));
      if (worst <= tolerance * tolerance) return whole(curve);
    }
  if (depth > 24) return whole(curve);
  const center = norm(sub(points[split - 1], points[split + 1]));
  return [...fitCubics(points.slice(0, split + 1), left, center, tolerance, depth + 1),
    ...fitCubics(points.slice(split), scale(center, -1), right, tolerance, depth + 1)
      .map(c => ({ ...c, span: [c.span![0] + split, c.span![1] + split] as [number, number] }))];
}

const straightEnough = (points: Point[], tolerance: number) => {
  const a = points[0], d = points[points.length - 1], dir = sub(d, a), length = Math.hypot(dir.x, dir.y);
  if (!length) return false;
  return points.every(p => Math.abs((p.x - a.x) * dir.y - (p.y - a.y) * dir.x) / length <= tolerance);
};

/** Fit one boundary chain. Open chains keep both ends; closed loops wrap. */
function fitChain(dense: Point[], closed: boolean, o: BitmapTraceOptions): Curve[] {
  const n = dense.length;
  if (o.curveFit === 'pixels') {
    // Pixel edges exactly: straight segments between direction changes.
    const keep: number[] = [];
    for (let i = 0; i < n; i++) {
      if (!closed && (i === 0 || i === n - 1)) { keep.push(i); continue; }
      const p = dense[(i - 1 + n) % n], q = dense[i], r = dense[(i + 1) % n];
      if ((q.x - p.x) * (r.y - q.y) !== (q.y - p.y) * (r.x - q.x)) keep.push(i);
    }
    if (closed && !keep.length) keep.push(0);
    const out: Curve[] = [];
    for (let i = 0; i + 1 < keep.length; i++) out.push(line(dense[keep[i]], dense[keep[i + 1]], [keep[i], keep[i + 1]]));
    if (closed) out.push(line(dense[keep[keep.length - 1]], dense[keep[0]], [keep[keep.length - 1], keep[0] + n]));
    return out;
  }
  const { passes, tolerance } = FIT[o.curveFit], { reach, angle } = CORNER[o.corners];
  const at = (i: number) => closed ? dense[((i % n) + n) % n] : dense[Math.max(0, Math.min(n - 1, i))];
  // Corners: sharp interior angles across a short window, keeping only the sharpest nearby.
  const angles = new Float64Array(n).fill(180);
  for (let i = closed ? 0 : 1; i < (closed ? n : n - 1); i++) {
    const r = closed ? Math.min(reach, Math.floor(n / 3)) : Math.min(reach, i, n - 1 - i);
    if (r < 1) continue;
    const v1 = sub(at(i - r), dense[i]), v2 = sub(at(i + r), dense[i]);
    const cos = dot(v1, v2) / (Math.hypot(v1.x, v1.y) * Math.hypot(v2.x, v2.y) || 1);
    angles[i] = Math.acos(Math.max(-1, Math.min(1, cos))) * 180 / Math.PI;
  }
  const fixed = new Uint8Array(n);
  if (!closed) fixed[0] = fixed[n - 1] = 1;
  for (let i = 0; i < n; i++) {
    if (angles[i] > angle) continue;
    let sharpest = true;
    for (let k = 1; k <= reach && sharpest; k++)
      for (const j of [i - k, i + k]) {
        const m = closed ? ((j % n) + n) % n : j;
        if (m >= 0 && m < n && (angles[m] < angles[i] || (angles[m] === angles[i] && m < i))) sharpest = false;
      }
    if (sharpest) fixed[i] = 1;
  }
  // Smooth the pixel staircase, holding corners and chain ends.
  let points = dense.map(p => ({ ...p }));
  for (let pass = 0; pass < passes; pass++)
    points = points.map((p, i) => {
      if (fixed[i] || (!closed && (i === 0 || i === n - 1))) return p;
      const prev = points[closed ? (i - 1 + n) % n : i - 1], next = points[closed ? (i + 1) % n : i + 1];
      return { x: (prev.x + 2 * p.x + next.x) / 4, y: (prev.y + 2 * p.y + next.y) / 4 };
    });
  // Fit between fixed points; a loop without corners is split in two smooth halves.
  let anchors = [...fixed.keys()].filter(i => fixed[i]);
  if (closed && anchors.length < 2) anchors = anchors.length ? [anchors[0], (anchors[0] + (n >> 1)) % n] : [0, n >> 1];
  const tangent = (i: number, side: -1 | 1) => {
    if (fixed[i]) {
      // One-sided at a corner or chain end.
      const span = Math.min(3, closed ? n >> 2 : side > 0 ? n - 1 - i : i) || 1;
      return norm(sub(closed ? points[((i + side * span) % n + n) % n] : points[i + side * span], points[i]));
    }
    return scale(norm(sub(points[(i + 1) % n], points[(i - 1 + n) % n])), side);
  };
  const curves: Curve[] = [];
  const segments = closed ? anchors.length : anchors.length - 1;
  for (let k = 0; k < segments; k++) {
    const from = anchors[k], to = closed ? anchors[(k + 1) % anchors.length] : anchors[k + 1];
    const run: Point[] = [];
    for (let i = from; ; i = (i + 1) % n) { run.push(points[i]); if (i === to && run.length > 1) break; }
    if (run.length < 2) continue;
    // Spans count from the chain start; a loop's last run continues past n.
    if (straightEnough(run, Math.min(0.5, tolerance))) { curves.push(line(run[0], run[run.length - 1], [from, from + run.length - 1])); continue; }
    curves.push(...fitCubics(run, tangent(from, 1), tangent(to, -1), tolerance)
      .map(c => ({ ...c, span: [c.span![0] + from, c.span![1] + from] as [number, number] })));
  }
  return curves;
}

const reverse = (curves: Curve[]) => curves.slice().reverse().map(c => ({ a: c.d, b: c.c, c: c.b, d: c.a, straight: c.straight, underlap: c.underlap }));
const lerp = (p: Point, q: Point, t: number) => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
/** The part of a cubic between parameters t0 and t1 (de Casteljau). */
function slice(c: Curve, t0: number, t1: number): Curve {
  if (c.straight) return line(lerp(c.a, c.d, t0), lerp(c.a, c.d, t1));
  const split = (k: Curve, t: number): [Curve, Curve] => {
    const ab = lerp(k.a, k.b, t), bc = lerp(k.b, k.c, t), cd = lerp(k.c, k.d, t);
    const abc = lerp(ab, bc, t), bcd = lerp(bc, cd, t), m = lerp(abc, bcd, t);
    return [{ a: k.a, b: ab, c: abc, d: m, straight: false }, { a: m, b: bcd, c: cd, d: k.d, straight: false }];
  };
  const tail = t0 > 0 ? split(c, t0)[1] : c;
  return t1 < 1 ? split(tail, (t1 - t0) / (1 - t0))[0] : tail;
}
const round = (p: Point) => ({ x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100 });

/** Trace a raster into palette paints whose contours are fitted Bézier rings. */
export function traceBitmapRaster({ width, height, rgba }: BitmapTraceRaster,
  options: BitmapTraceOptions = DEFAULT_TRACE_OPTIONS): BitmapTracePaint[] {
  const limit = BITMAP_TRACE_DETAILS[BITMAP_TRACE_DETAILS.length - 1];
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) ||
      width < 1 || height < 1 || width > limit || height > limit ||
      !(rgba instanceof Uint8ClampedArray) || rgba.length !== width * height * 4)
    throw Error('Invalid bitmap trace raster.');
  const o = validateTraceOptions(options);
  const size = width * height;
  const { labels, colors } = quantize(rgba, width, size, o);
  despeckle(labels, width, height, o.noise);
  if (!labels.some(Boolean)) throw Error('Nothing is left to trace. Lower the noise or turn off Ignore white.');
  const budget = { dense: 0 };

  const label = (x: number, y: number) => x < 0 || y < 0 || x >= width || y >= height ? 0 : labels[y * width + x];
  // A vertex where three regions meet, or two meet diagonally, ends a chain.
  const junction = (p: Point) => {
    const a = label(p.x - 1, p.y - 1), b = label(p.x, p.y - 1), c = label(p.x - 1, p.y), d = label(p.x, p.y);
    const distinct = new Set([a, b, c, d]).size;
    return distinct >= 3 || (distinct === 2 && a === d && b === c && a !== b);
  };
  const before = (p: Point, q: Point) => p.y < q.y || (p.y === q.y && p.x < q.x);
  type Chain = { points: Point[]; closed: boolean; curves: Curve[]; index: Map<string, number> };
  const fitted = new Map<string, Chain>();
  /** Fit each chain once, in a canonical direction; every ring that uses it reads the same curves. */
  const chainOf = (points: Point[], closed: boolean): Chain => {
    let canonical = points;
    if (closed) {
      let min = 0;
      points.forEach((p, i) => { if (before(p, points[min])) min = i; });
      canonical = [...points.slice(min), ...points.slice(0, min)];
      if (before(canonical[canonical.length - 1], canonical[1])) canonical = [canonical[0], ...canonical.slice(1).reverse()];
    } else {
      const n = points.length;
      const forward = [points[0], points[1]], backward = [points[n - 1], points[n - 2]];
      if (before(backward[0], forward[0]) || (backward[0].x === forward[0].x && backward[0].y === forward[0].y && before(backward[1], forward[1])))
        canonical = points.slice().reverse();
    }
    const key = `${closed ? 'L' : 'C'}${canonical[0].x},${canonical[0].y},${canonical[1].x},${canonical[1].y}`;
    let chain = fitted.get(key);
    if (!chain) {
      chain = { points: canonical, closed, curves: fitChain(canonical, closed, o), index: new Map(canonical.map((p, i) => [`${p.x},${p.y}`, i])) };
      fitted.set(key, chain);
    }
    return chain;
  };
  const shared = (points: Point[], closed: boolean) => {
    const chain = chainOf(points, closed), { curves } = chain;
    if (closed) {
      // The loop's direction in this ring decides whether its curves are reversed.
      const at = chain.index.get(`${points[0].x},${points[0].y}`)!;
      const next = points[1], forward = chain.points[(at + 1) % chain.points.length];
      return forward.x === next.x && forward.y === next.y ? curves : reverse(curves);
    }
    return chain.points[0].x === points[0].x && chain.points[0].y === points[0].y &&
      chain.points[1].x === points[1].x && chain.points[1].y === points[1].y ? curves : reverse(curves);
  };
  // Walk the partition boundary from vertex `at`, leaving along `away`, until a junction (or back to `stop`).
  const key = (p: Point) => `${p.x},${p.y}`;
  const walk = (at: Point, away: Point, stop: Point) => {
    const path: Point[] = [];
    let prev = at, cur = away;
    for (let guard = 0; guard < 4 * size + 8; guard++) {
      path.push(cur);
      if (junction(cur) || (cur.x === stop.x && cur.y === stop.y)) return path;
      const next = [{ x: cur.x + 1, y: cur.y }, { x: cur.x - 1, y: cur.y }, { x: cur.x, y: cur.y + 1 }, { x: cur.x, y: cur.y - 1 }]
        .find(q => (q.x !== prev.x || q.y !== prev.y) && partitionEdge(cur, q));
      if (!next) return path;
      prev = cur;
      cur = next;
    }
    throw Error('Bitmap boundary could not be traced.');
  };
  /** Curves for a stretch of a shared chain that a stacked layer follows only part of the way. */
  const partial = (piece: Point[]): Curve[] => {
    const first = piece[0], last = piece[piece.length - 1];
    // Extend both ways along the partition to the chain's own ends.
    const back = junction(first) ? [] : walk(first, piece.length > 1 ? stepBack(piece) : first, last);
    const closedLoop = back.length > 0 && back[back.length - 1].x === last.x && back[back.length - 1].y === last.y && !junction(last);
    let full: Point[], closed = false;
    if (closedLoop) {
      // A loop without junctions: the piece, then the rest of the way around back to its start.
      full = [...piece, ...back.slice(0, -1).reverse()];
      closed = true;
    } else {
      const ahead = junction(last) ? [] : walk(last, stepAhead(piece), first);
      full = [...back.slice().reverse(), ...piece, ...ahead];
    }
    const chain = chainOf(closed ? dedupeLoop(full) : full, closed);
    const n = chain.points.length;
    let a = chain.index.get(key(first))!, b = chain.index.get(key(last))!;
    // Orient: does the piece run forward along the canonical chain?
    const second = piece[1];
    const forward = key(chain.points[(a + 1) % n]) === key(second);
    if (!forward) [a, b] = [b, a];
    if (closed && b <= a) b += n;
    const out: Curve[] = [];
    for (const curve of chain.curves) {
      const [s0, s1] = curve.span!;
      for (const shift of closed ? [0, n] : [0]) {
        const c0 = s0 + shift, c1 = s1 + shift, lo = Math.max(a, c0), hi = Math.min(b, c1);
        if (hi <= lo) continue;
        // Vertex positions to curve parameters by arc length along the chain's vertices.
        const length = (i: number) => {
          let total = 0;
          for (let k = c0; k < i; k++) {
            const p = chain.points[k % n], q = chain.points[(k + 1) % n];
            total += Math.hypot(q.x - p.x, q.y - p.y);
          }
          return total;
        };
        const whole = length(c1) || 1;
        out.push(slice(curve, length(lo) / whole, length(hi) / whole));
      }
    }
    return forward ? out : reverse(out);
  };
  const stepBack = (piece: Point[]) => {
    // The partition neighbor of the piece's first vertex that is not its second vertex.
    const p = piece[0], q = piece[1];
    return [{ x: p.x + 1, y: p.y }, { x: p.x - 1, y: p.y }, { x: p.x, y: p.y + 1 }, { x: p.x, y: p.y - 1 }]
      .find(r => (r.x !== q.x || r.y !== q.y) && partitionEdge(p, r)) ?? p;
  };
  const stepAhead = (piece: Point[]) => {
    const p = piece[piece.length - 1], q = piece[piece.length - 2];
    return [{ x: p.x + 1, y: p.y }, { x: p.x - 1, y: p.y }, { x: p.x, y: p.y + 1 }, { x: p.x, y: p.y - 1 }]
      .find(r => (r.x !== q.x || r.y !== q.y) && partitionEdge(p, r)) ?? p;
  };
  const dedupeLoop = (points: Point[]) => {
    const seen = new Set<string>(), out: Point[] = [];
    for (const p of points) { if (seen.has(key(p))) continue; seen.add(key(p)); out.push(p); }
    return out;
  };

  const area = new Map<number, number>();
  for (const value of labels) if (value) area.set(value, (area.get(value) ?? 0) + 1);
  const present = [...area.keys()];
  // Stacked layers run from light to dark (or the reverse, so the largest area is nearer the bottom):
  // neighbors in an image are usually close in lightness, so few edges repeat across layers.
  const lightness = (key: number) => luminance(...colors[key - 1].rgb);
  let order = present.slice().sort((a, b) => lightness(b) - lightness(a) || a - b);
  const largest = present.reduce((best, key) => (area.get(key)! > area.get(best)! ? key : best), present[0]);
  if (order.indexOf(largest) > order.length / 2) order = order.reverse();
  if (o.method === 'abutting') order = present.slice().sort((a, b) => area.get(b)! - area.get(a)! || a - b);

  const paints = new Map<number, BezierNode[][]>();
  let anchors = 0;
  // An edge between two different colors (or paint and empty space) lies on a shared
  // partition chain; an edge inside one color is the hidden underlap of a stacked layer.
  const partitionEdge = (p: Point, q: Point) => {
    if (p.y === q.y) { const x = Math.min(p.x, q.x); return label(x, p.y - 1) !== label(x, p.y); }
    const y = Math.min(p.y, q.y);
    return label(p.x - 1, y) !== label(p.x, y);
  };
  const assemble = (key: number, points: Point[]) => {
    const n = points.length;
    const onPartition = points.map((p, i) => partitionEdge(p, points[(i + 1) % n]));
    // Split where the ring moves between shared chains and underlap, and at junctions along shared chains.
    const cuts = points.flatMap((p, i) => {
      const before = onPartition[(i - 1 + n) % n], after = onPartition[i];
      return before !== after || (before && after && junction(p)) ? [i] : [];
    });
    const hidden = (curves: Curve[]) => curves.map(c => ({ ...c, underlap: true }));
    let curves: Curve[] = [];
    if (!cuts.length) curves = onPartition[0] ? shared(points, true) : hidden(fitChain(points, true, o));
    else
      for (let k = 0; k < cuts.length; k++) {
        const from = cuts[k], to = cuts[(k + 1) % cuts.length];
        const piece: Point[] = [];
        for (let i = from; ; i = (i + 1) % n) { piece.push(points[i]); if (i === to && piece.length > 1) break; }
        if (!onPartition[from]) curves.push(...hidden(fitChain(piece, false, o)));
        // A whole chain runs junction to junction; otherwise this layer follows part of one.
        else if (junction(piece[0]) && junction(piece[piece.length - 1])) curves.push(...shared(piece, false));
        else curves.push(...partial(piece));
      }
    // Hidden underlap joins the exact shared curves it meets.
    curves.forEach((c, i) => {
      const prev = curves[(i - 1 + curves.length) % curves.length];
      if (c.underlap && !prev.underlap) {
        const dx = prev.d.x - c.a.x, dy = prev.d.y - c.a.y;
        c.a = prev.d;
        c.b = { x: c.b.x + dx, y: c.b.y + dy };
      }
    });
    // Straight runs that continue in the same direction need no anchor between them; the line is the same either way.
    for (let i = 0; curves.length > 2 && i < curves.length;) {
      const c = curves[i], next = curves[(i + 1) % curves.length];
      const ux = c.d.x - c.a.x, uy = c.d.y - c.a.y, vx = next.d.x - next.a.x, vy = next.d.y - next.a.y;
      if (c.straight && next.straight && Math.abs(ux * vy - uy * vx) < 1e-9 && ux * vx + uy * vy > 0) {
        curves[i] = line(c.a, next.d);
        curves.splice((i + 1) % curves.length, 1);
        if (i >= curves.length) i = 0;
      } else i++;
    }
    if (!curves.length) return;
    const nodes: BezierNode[] = curves.map((c, i) => {
      const prev = curves[(i - 1 + curves.length) % curves.length];
      return { ...round(c.a), ...(c.straight ? {} : { out: round(c.b) }), ...(prev.straight ? {} : { in: round(prev.c) }) };
    });
    if (nodes.length < 2) return;
    if ((anchors += nodes.length) > MAX_VECTOR_POINTS)
      throw Error('The trace is too complex. Choose fewer colors, more noise reduction, a smoother curve fit or lower detail.');
    let list = paints.get(key);
    if (!list) paints.set(key, list = []);
    if (list.length >= 10000) throw Error('The trace has too many shapes. Raise noise reduction or lower detail.');
    list.push(nodes);
  };
  if (o.method === 'abutting')
    for (const ring of traceRings(labels, width, height, budget)) assemble(ring.label, ring.points);
  else {
    // Each layer reaches a few pixels under the layers stacked above it, enough to
    // cover any curve-fit difference, so no background shows where colors meet.
    // Its visible edges are the shared partition chains.
    const rank = new Int32Array(Math.max(...present) + 1).fill(-1);
    order.forEach((key, index) => { rank[key] = index; });
    const reach = o.curveFit === 'pixels' ? 1 : Math.ceil(FIT[o.curveFit].tolerance * 2) + 1;
    const mask = new Uint16Array(size), distance = new Uint8Array(size), queue = new Int32Array(size);
    for (let layer = 0; layer < order.length; layer++) {
      const key = order[layer];
      let head = 0, tail = 0;
      for (let i = 0; i < size; i++) {
        mask[i] = labels[i] === key ? 1 : 0;
        if (mask[i] && layer < order.length - 1) { distance[i] = 0; queue[tail++] = i; }
      }
      while (head < tail) {
        const i = queue[head++], d = distance[i];
        if (d >= reach) continue;
        const x = i % width, y = (i - x) / width;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx, ny = y + dy, j = ny * width + nx;
          if ((dx || dy) && nx >= 0 && ny >= 0 && nx < width && ny < height && !mask[j] && labels[j] && rank[labels[j]] > layer) {
            mask[j] = 1;
            distance[j] = d + 1;
            queue[tail++] = j;
          }
        }
      }
      for (const ring of traceRings(mask, width, height, budget)) assemble(key, ring.points);
    }
  }
  // Bottom to top: stacked layers in their order, abutting shapes largest first.
  return order.filter(key => paints.has(key)).map(key => {
    const { rgb, alpha } = colors[key - 1];
    return {
      fill: '#' + rgb.map(v => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join(''),
      opacity: Math.round(Math.max(1 / 255, Math.min(1, alpha)) * 1000) / 1000,
      contours: paints.get(key)!,
    };
  });
}
