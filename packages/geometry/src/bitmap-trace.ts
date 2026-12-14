import { MAX_VECTOR_POINTS, type BezierNode, type Point } from '@splash/document';

/**
 * Bitmap tracing: reduce the image to a palette (color, grayscale or black and
 * white), remove specks smaller than the noise area, trace each color's
 * boundaries on the pixel grid and fit them with Bézier curves.
 *
 * Boundaries are split at junctions (where three regions meet) into chains;
 * each chain is fitted once and shared by both regions it separates, so
 * neighboring colors meet exactly, with no gaps or overlaps.
 *
 * Accuracy comes from three steps around that core:
 * - blends along anti-aliased or blurred edges are given back to the two
 *   colors they lie between instead of becoming thin fringes of a third color;
 * - each boundary is moved off the pixel grid to where the edge really is,
 *   read from how much of each color the pixels beside it contain;
 * - corners are placed where the two sides leading into them intersect.
 */
export const BITMAP_TRACE_DETAILS = [128, 256, 512, 1024, 2048] as const;
export type BitmapTraceDetail = (typeof BITMAP_TRACE_DETAILS)[number];
export const TRACE_MODES = ['color', 'grayscale', 'blackwhite'] as const;
export const TRACE_CURVE_FITS = ['pixels', 'very-tight', 'tight', 'normal', 'smooth', 'very-smooth'] as const;
export const TRACE_CORNERS = ['many', 'normal', 'few'] as const;
export const TRACE_METHODS = ['stacked', 'abutting'] as const;
export const TRACE_DENOISE = ['off', 'low', 'medium', 'high'] as const;
export const TRACE_EDGE_CLEANUP = ['off', 'normal', 'strong'] as const;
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
  /** Smooths grain and compression blocks before the colors are chosen; edges are kept. */
  denoise: (typeof TRACE_DENOISE)[number];
  /** Removes thin bands of in-between color along the edge where two colors meet. */
  edgeCleanup: (typeof TRACE_EDGE_CLEANUP)[number];
  /** Palette colors closer than this (0–64 levels) become one color; 0 keeps every color. */
  colorMerge: number;
  /** Colors (#rrggbb) the palette must contain exactly, as picked from the image. */
  fixedColors: string[];
  /** Long, nearly straight stretches of a curved outline become exact straight lines. */
  straighten: boolean;
};
export const DEFAULT_TRACE_OPTIONS: BitmapTraceOptions = {
  mode: 'color', colors: 16, threshold: 128, noise: 4, curveFit: 'normal', corners: 'normal', ignoreWhite: false,
  method: 'stacked', denoise: 'off', edgeCleanup: 'normal', colorMerge: 6, fixedColors: [], straighten: false,
};
export const MAX_TRACE_COLORS = 256;
export const MAX_TRACE_NOISE = 500;
export const MAX_TRACE_COLOR_MERGE = 64;
export const MAX_TRACE_FIXED_COLORS = 32;
export type BitmapTraceRaster = { width: number; height: number; rgba: Uint8ClampedArray };
export type BitmapTracePaint = { fill: string; opacity: number; contours: BezierNode[][] };

const DENSE_LIMIT = 12_000_000;

export function validateTraceOptions(input: unknown): BitmapTraceOptions {
  const o = input as Partial<BitmapTraceOptions> | null;
  if (!o || typeof o !== 'object' || !TRACE_MODES.includes(o.mode!) ||
      !Number.isSafeInteger(o.colors) || o.colors! < 2 || o.colors! > MAX_TRACE_COLORS ||
      !Number.isSafeInteger(o.threshold) || o.threshold! < 0 || o.threshold! > 255 ||
      !Number.isSafeInteger(o.noise) || o.noise! < 0 || o.noise! > MAX_TRACE_NOISE ||
      !TRACE_CURVE_FITS.includes(o.curveFit!) || !TRACE_CORNERS.includes(o.corners!) ||
      typeof o.ignoreWhite !== 'boolean' || !TRACE_METHODS.includes(o.method!) ||
      !TRACE_DENOISE.includes(o.denoise!) || !TRACE_EDGE_CLEANUP.includes(o.edgeCleanup!) ||
      !Number.isSafeInteger(o.colorMerge) || o.colorMerge! < 0 || o.colorMerge! > MAX_TRACE_COLOR_MERGE ||
      !Array.isArray(o.fixedColors) || o.fixedColors.length > MAX_TRACE_FIXED_COLORS ||
      o.fixedColors.some(color => typeof color !== 'string' || !/^#[a-f0-9]{6}$/.test(color)) ||
      new Set(o.fixedColors).size !== o.fixedColors.length || typeof o.straighten !== 'boolean')
    throw Error('Invalid bitmap trace options.');
  return { mode: o.mode!, colors: o.colors!, threshold: o.threshold!, noise: o.noise!, curveFit: o.curveFit!,
    corners: o.corners!, ignoreWhite: o.ignoreWhite, method: o.method!, denoise: o.denoise!,
    edgeCleanup: o.edgeCleanup!, colorMerge: o.colorMerge!, fixedColors: [...o.fixedColors], straighten: o.straighten };
}

type Rgb = [number, number, number];
const luminance = (r: number, g: number, b: number) => 0.299 * r + 0.587 * g + 0.114 * b;
// Weighted RGB distance: close to perceived difference without a color-space conversion.
const distance = (a: Rgb, r: number, g: number, b: number) =>
  2 * (a[0] - r) ** 2 + 4 * (a[1] - g) ** 2 + 3 * (a[2] - b) ** 2;
/** The weighted distance of two colors that differ by `levels` in every channel. */
const levelDistance = (levels: number) => 9 * levels * levels;

const DENOISE: Record<BitmapTraceOptions['denoise'], { passes: number; reach: number }> = {
  off: { passes: 0, reach: 0 }, low: { passes: 1, reach: 40 }, medium: { passes: 2, reach: 60 }, high: { passes: 4, reach: 80 },
};
/**
 * Edge-preserving smoothing: each pixel becomes the average of the neighbors
 * that already look like it, so grain evens out and real edges stay where they are.
 */
function denoise(source: Uint8ClampedArray, width: number, height: number, level: BitmapTraceOptions['denoise']) {
  const { passes, reach } = DENOISE[level];
  let from = source;
  for (let pass = 0; pass < passes; pass++) {
    const to = new Uint8ClampedArray(from);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (from[i + 3] < 128) continue;
      const r = from[i], g = from[i + 1], b = from[i + 2];
      let sr = 0, sg = 0, sb = 0, count = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          if (nx < 0 || nx >= width) continue;
          const j = (ny * width + nx) * 4;
          if (from[j + 3] < 128 || Math.abs(from[j] - r) + Math.abs(from[j + 1] - g) + Math.abs(from[j + 2] - b) > reach) continue;
          sr += from[j]; sg += from[j + 1]; sb += from[j + 2]; count++;
        }
      }
      to[i] = sr / count; to[i + 1] = sg / count; to[i + 2] = sb / count;
    }
    from = to;
  }
  return from;
}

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

const EDGE_CLEANUP: Record<BitmapTraceOptions['edgeCleanup'], number> = { off: 0, normal: 2, strong: 4 };
/**
 * Where two colors meet, anti-aliasing and blur leave pixels that are a mix of
 * both. When the palette holds a third color near that mix, they would trace as
 * a thin fringe along the edge. A pixel that has two different colors within
 * `reach` pixels on opposite sides, and is itself a mix of those two, goes to
 * whichever of the two it is closer to.
 */
function cleanEdges(labels: Uint16Array, rgba: Uint8ClampedArray, width: number, height: number, centers: Rgb[], reach: number) {
  if (!reach || centers.length < 3) return;
  const before = labels.slice();
  const limit = levelDistance(16);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x, own = before[i];
    if (!own) continue;
    // Well inside one color: nothing to do.
    if ((x < reach || before[i - reach] === own) && (x >= width - reach || before[i + reach] === own) &&
        (y < reach || before[i - reach * width] === own) && (y >= height - reach || before[i + reach * width] === own) &&
        (x < 1 || before[i - 1] === own) && (x >= width - 1 || before[i + 1] === own) &&
        (y < 1 || before[i - width] === own) && (y >= height - 1 || before[i + width] === own)) continue;
    const r = rgba[i * 4], g = rgba[i * 4 + 1], b = rgba[i * 4 + 2];
    let best = limit, target = 0;
    for (let axis = 0; axis < 4; axis++) {
      const dx = axis === 1 ? 0 : 1, dy = axis === 0 ? 0 : axis === 3 ? -1 : 1;
      let ahead = 0, behind = 0;
      for (let k = 1; k <= reach && !ahead; k++) {
        const nx = x + dx * k, ny = y + dy * k;
        if (nx < 0 || nx >= width || ny < 0 || ny >= height) break;
        const label = before[ny * width + nx];
        if (label !== own) { ahead = label; break; }
      }
      if (!ahead) continue;
      for (let k = 1; k <= reach && !behind; k++) {
        const nx = x - dx * k, ny = y - dy * k;
        if (nx < 0 || nx >= width || ny < 0 || ny >= height) break;
        const label = before[ny * width + nx];
        if (label !== own) { behind = label; break; }
      }
      if (!behind || behind === ahead) continue;
      // Distance from this pixel to the line of mixes between the two colors.
      const p = centers[ahead - 1], q = centers[behind - 1];
      const ux = q[0] - p[0], uy = q[1] - p[1], uz = q[2] - p[2];
      const length = 2 * ux * ux + 4 * uy * uy + 3 * uz * uz;
      if (length < levelDistance(24)) continue;
      const t = Math.max(0, Math.min(1, (2 * (r - p[0]) * ux + 4 * (g - p[1]) * uy + 3 * (b - p[2]) * uz) / length));
      const off = 2 * (r - p[0] - t * ux) ** 2 + 4 * (g - p[1] - t * uy) ** 2 + 3 * (b - p[2] - t * uz) ** 2;
      if (off < best) { best = off; target = t < 0.5 ? ahead : behind; }
    }
    if (target) labels[i] = target;
  }
}

type Palette = { centers: Rgb[]; fixed: number };
/**
 * Pixels below half opacity are transparent; the rest get a palette label (1-based).
 * Returns the labels, each label's color, and the (denoised) pixels they came from.
 */
function quantize(source: Uint8ClampedArray, width: number, height: number, o: BitmapTraceOptions) {
  const size = width * height;
  const rgba = denoise(source, width, height, o.denoise);
  const labels = new Uint16Array(size);
  const flat = new Uint8Array(size);
  let opaque = 0, flats = 0;
  for (let i = 0; i < size; i++) if (rgba[i * 4 + 3] >= 128) {
    opaque++;
    if (isFlat(rgba, i, width, size)) { flat[i] = 1; flats++; }
  }
  if (!opaque) throw Error('This bitmap has no visible paint to trace.');
  // Build the palette from flat areas: anti-aliased edge pixels are blends of
  // their neighbors and would otherwise take palette entries of their own.
  const flatOnly = flats >= Math.max(64, opaque * 0.2);
  const pooled = (i: number) => rgba[i * 4 + 3] >= 128 && (!flatOnly || flat[i] === 1);
  let centers: Rgb[], fixed = 0;
  if (o.mode === 'blackwhite') centers = [[0, 0, 0], [255, 255, 255]];
  else if (o.mode === 'grayscale') {
    // Sample large images evenly; the palette is then applied to every pixel.
    const stride = Math.max(1, Math.floor((flatOnly ? flats : opaque) / 65536));
    const values: number[] = [];
    for (let i = 0, k = 0; i < size; i++)
      if (pooled(i) && k++ % stride === 0) values.push(luminance(rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]));
    values.sort((a, b) => a - b);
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
    if (o.colorMerge) levels = levels.filter((v, k) => !k || v - levels[k - 1] >= o.colorMerge / 2);
    centers = levels.map(v => [v, v, v]);
  } else ({ centers, fixed } = colorPalette(rgba, size, pooled, o));
  const assign = () => {
    const nearest = new Map<number, number>();
    for (let i = 0; i < size; i++) {
      if (rgba[i * 4 + 3] < 128) continue;
      const r = rgba[i * 4], g = rgba[i * 4 + 1], b = rgba[i * 4 + 2];
      if (o.mode === 'blackwhite') { labels[i] = luminance(r, g, b) < o.threshold ? 1 : 2; continue; }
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
      labels[i] = found;
    }
  };
  assign();
  if (o.mode === 'color' && o.edgeCleanup !== 'off' && flatOnly && centers.length > 2) {
    // A palette entry found almost only on edge pixels, whose color is a mix of two
    // other entries, is the blend along their edge and not a color of the artwork.
    const all = new Int32Array(centers.length), core = new Int32Array(centers.length);
    for (let i = 0; i < size; i++) if (labels[i]) { all[labels[i] - 1]++; if (flat[i]) core[labels[i] - 1]++; }
    const kept = centers.map(() => true);
    const order = centers.map((_, k) => k).filter(k => k >= fixed && core[k] < all[k] * 0.3)
      .sort((p, q) => core[p] / (all[p] || 1) - core[q] / (all[q] || 1) || p - q);
    const limit = levelDistance(16);
    for (const k of order) {
      const c = centers[k];
      search: for (let i = 0; i < centers.length; i++) {
        if (i === k || !kept[i]) continue;
        for (let j = i + 1; j < centers.length; j++) {
          if (j === k || !kept[j]) continue;
          const p = centers[i], q = centers[j], ux = q[0] - p[0], uy = q[1] - p[1], uz = q[2] - p[2];
          const length = 2 * ux * ux + 4 * uy * uy + 3 * uz * uz;
          if (length < levelDistance(24)) continue;
          const t = (2 * (c[0] - p[0]) * ux + 4 * (c[1] - p[1]) * uy + 3 * (c[2] - p[2]) * uz) / length;
          if (t < 0.08 || t > 0.92) continue;
          if (2 * (c[0] - p[0] - t * ux) ** 2 + 4 * (c[1] - p[1] - t * uy) ** 2 + 3 * (c[2] - p[2] - t * uz) ** 2 < limit) {
            kept[k] = false;
            break search;
          }
        }
      }
    }
    if (kept.includes(false) && kept.filter(Boolean).length >= 2) {
      centers = centers.filter((_, k) => kept[k]);
      assign();
    }
  }
  if (o.mode === 'color') cleanEdges(labels, rgba, width, height, centers, EDGE_CLEANUP[o.edgeCleanup]);
  // A color is the average of its flat pixels: edge blends would wash it out.
  const totals = centers.map(() => [0, 0, 0, 0, 0, 0, 0, 0]);
  for (let i = 0; i < size; i++) {
    const label = labels[i];
    if (!label) continue;
    const t = totals[label - 1];
    t[0] += rgba[i * 4]; t[1] += rgba[i * 4 + 1]; t[2] += rgba[i * 4 + 2]; t[3] += rgba[i * 4 + 3]; t[4]++;
    if (flat[i]) { t[5] += rgba[i * 4]; t[6] += rgba[i * 4 + 1]; t[7] += rgba[i * 4 + 2]; }
  }
  const flatCount = new Int32Array(centers.length);
  for (let i = 0; i < size; i++) if (labels[i] && flat[i]) flatCount[labels[i] - 1]++;
  const colors = totals.map((t, k): { rgb: Rgb; alpha: number } => {
    if (!t[4]) return { rgb: centers[k], alpha: 1 };
    const core = flatCount[k] >= 3;
    const mean: Rgb = core ? [t[5] / flatCount[k], t[6] / flatCount[k], t[7] / flatCount[k]] : [t[0] / t[4], t[1] / t[4], t[2] / t[4]];
    const lum = luminance(...mean);
    return { rgb: o.mode === 'color' ? (k < fixed ? centers[k] : mean) : o.mode === 'grayscale' ? [lum, lum, lum] : centers[k], alpha: t[3] / t[4] / 255 };
  });
  // Entries that ended up with the same color (one found on flat areas, one on the
  // blends beside them) are one color: left apart, they trace as specks along its edges.
  if (o.mode === 'color') {
    const limit = o.colorMerge ? levelDistance(Math.max(2, o.colorMerge)) : 1;
    const into = colors.map((_, k) => k);
    for (let k = 1; k < colors.length; k++) {
      if (!totals[k][4]) continue;
      for (let j = 0; j < k; j++)
        if (into[j] === j && totals[j][4] && (j >= fixed || k >= fixed) &&
            distance(colors[j].rgb, colors[k].rgb[0], colors[k].rgb[1], colors[k].rgb[2]) < limit) { into[k] = j; break; }
    }
    if (into.some((j, k) => j !== k))
      for (let i = 0; i < size; i++) if (labels[i]) labels[i] = into[labels[i] - 1] + 1;
  }
  // Ignore white: near-white palette entries stay empty.
  if (o.ignoreWhite)
    for (let i = 0; i < size; i++) {
      const label = labels[i];
      if (label && Math.min(...colors[label - 1].rgb) >= (o.mode === 'blackwhite' ? 128 : 232)) labels[i] = 0;
    }
  return { labels, colors, rgba };
}

/**
 * The palette for a color trace. Colors picked by the user come first and are
 * kept exactly. The rest start as far apart from the chosen ones as the image
 * allows, so small but distinct areas (a logo's accent color) get an entry
 * before large areas are split into shades, and are then refined with k-means.
 * Exact when the image has no more colors than the palette.
 */
function colorPalette(rgba: Uint8ClampedArray, size: number, pooled: (i: number) => boolean, o: BitmapTraceOptions): Palette {
  const locked = o.fixedColors.map((hex): Rgb => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)]);
  const count = Math.max(o.colors, locked.length);
  if (!locked.length) {
    const unique = new Map<number, Rgb>();
    for (let i = 0; i < size && unique.size <= count; i++)
      if (pooled(i)) unique.set((rgba[i * 4] << 16) | (rgba[i * 4 + 1] << 8) | rgba[i * 4 + 2], [rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]]);
    if (unique.size <= count) return { centers: [...unique.values()], fixed: 0 };
  }
  // Histogram of 32 levels per channel; each bin keeps its pixel count and color sum.
  const bins = new Float64Array(32768 * 4);
  for (let i = 0; i < size; i++) {
    if (!pooled(i)) continue;
    const r = rgba[i * 4], g = rgba[i * 4 + 1], b = rgba[i * 4 + 2], k = (((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3)) * 4;
    bins[k] += r; bins[k + 1] += g; bins[k + 2] += b; bins[k + 3]++;
  }
  const points: { rgb: Rgb; n: number }[] = [];
  for (let k = 0; k < bins.length; k += 4)
    if (bins[k + 3]) points.push({ rgb: [bins[k] / bins[k + 3], bins[k + 1] / bins[k + 3], bins[k + 2] / bins[k + 3]], n: bins[k + 3] });
  let centers: Rgb[] = locked.map(c => [...c] as Rgb);
  const far = new Float64Array(points.length).fill(Infinity);
  const admit = (c: Rgb) => {
    centers.push(c);
    points.forEach((p, k) => { const d = distance(c, p.rgb[0], p.rgb[1], p.rgb[2]); if (d < far[k]) far[k] = d; });
  };
  const seeded = centers;
  centers = [];
  for (const c of seeded) admit(c);
  if (!centers.length) admit(points.reduce((best, p) => (p.n > best.n ? p : best), points[0]).rgb.slice() as Rgb);
  while (centers.length < count) {
    let pick = -1, score = 0;
    points.forEach((p, k) => { const s = far[k] * Math.sqrt(p.n); if (s > score) { score = s; pick = k; } });
    if (pick < 0) break;
    admit(points[pick].rgb.slice() as Rgb);
  }
  for (let round = 0; round < 10; round++) {
    const sums = centers.map(() => [0, 0, 0, 0]);
    points.forEach(p => {
      let best = 0, bestD = Infinity;
      for (let k = 0; k < centers.length; k++) {
        const d = distance(centers[k], p.rgb[0], p.rgb[1], p.rgb[2]);
        if (d < bestD) { bestD = d; best = k; }
      }
      const s = sums[best];
      s[0] += p.rgb[0] * p.n; s[1] += p.rgb[1] * p.n; s[2] += p.rgb[2] * p.n; s[3] += p.n;
    });
    centers = centers.flatMap((c, k): Rgb[] => k < locked.length ? [c] : sums[k][3] ? [[sums[k][0] / sums[k][3], sums[k][1] / sums[k][3], sums[k][2] / sums[k][3]]] : []);
  }
  // Near-identical entries (shades of one flat color split by grain) become one.
  if (o.colorMerge) {
    const weight = centers.map(() => 0);
    points.forEach(p => {
      let best = 0, bestD = Infinity;
      for (let k = 0; k < centers.length; k++) {
        const d = distance(centers[k], p.rgb[0], p.rgb[1], p.rgb[2]);
        if (d < bestD) { bestD = d; best = k; }
      }
      weight[best] += p.n;
    });
    const limit = levelDistance(o.colorMerge);
    for (;;) {
      let a = -1, b = -1, closest = limit;
      for (let i = 0; i < centers.length; i++) for (let j = Math.max(i + 1, locked.length); j < centers.length; j++) {
        const d = distance(centers[i], centers[j][0], centers[j][1], centers[j][2]);
        if (d < closest) { closest = d; a = i; b = j; }
      }
      if (a < 0 || centers.length <= 2) break;
      const total = weight[a] + weight[b] || 1;
      if (a >= locked.length)
        centers[a] = [0, 1, 2].map(c => (centers[a][c] * weight[a] + centers[b][c] * weight[b]) / total) as Rgb;
      weight[a] += weight[b];
      centers.splice(b, 1);
      weight.splice(b, 1);
    }
  }
  return { centers, fixed: locked.length };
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
  'pixels': { passes: 0, tolerance: 0 }, 'very-tight': { passes: 1, tolerance: 0.3 }, 'tight': { passes: 1, tolerance: 0.5 },
  'normal': { passes: 2, tolerance: 0.75 }, 'smooth': { passes: 4, tolerance: 1 }, 'very-smooth': { passes: 7, tolerance: 1.8 },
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
  const wide = Math.min(2, split, points.length - 1 - split);
  const center = norm(sub(points[split - wide], points[split + wide]));
  return [...fitCubics(points.slice(0, split + 1), left, center, tolerance, depth + 1),
    ...fitCubics(points.slice(split), scale(center, -1), right, tolerance, depth + 1)
      .map(c => ({ ...c, span: [c.span![0] + split, c.span![1] + split] as [number, number] }))];
}

const straightEnough = (points: Point[], tolerance: number) => {
  const a = points[0], d = points[points.length - 1], dir = sub(d, a), length = Math.hypot(dir.x, dir.y);
  if (!length) return false;
  return points.every(p => Math.abs((p.x - a.x) * dir.y - (p.y - a.y) * dir.x) / length <= tolerance);
};

const STRAIGHT = 0.25;
/** Where the traced edge really lies: the middle of a pixel edge and a pixel corner, moved off the grid. */
type Placement = { mid: (a: Point, b: Point) => Point; vertex: (p: Point) => Point };

/** The line through `points` (total least squares) and the largest distance of any of them from it. */
function fitLine(points: Point[]) {
  let mx = 0, my = 0;
  for (const p of points) { mx += p.x; my += p.y; }
  mx /= points.length; my /= points.length;
  let xx = 0, xy = 0, yy = 0;
  for (const p of points) { xx += (p.x - mx) ** 2; xy += (p.x - mx) * (p.y - my); yy += (p.y - my) ** 2; }
  const angle = Math.atan2(2 * xy, xx - yy) / 2, dir = { x: Math.cos(angle), y: Math.sin(angle) };
  let worst = 0;
  for (const p of points) worst = Math.max(worst, Math.abs((p.x - mx) * dir.y - (p.y - my) * dir.x));
  return { at: { x: mx, y: my }, dir, worst };
}

/** Fit one boundary chain. Open chains keep both ends; closed loops wrap. */
function fitChain(dense: Point[], closed: boolean, o: BitmapTraceOptions, place?: Placement, minStraight = 12): Curve[] {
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
  const wrap = (i: number) => ((i % n) + n) % n;
  // Each vertex sits between the two edge positions beside it, which also takes
  // the worst of the pixel staircase out before any smoothing.
  let points: Point[];
  if (place) {
    const mids: Point[] = [];
    for (let i = 0; i < (closed ? n : n - 1); i++) mids.push(place.mid(dense[i], dense[(i + 1) % n]));
    points = dense.map((p, i) => {
      if (!closed && (i === 0 || i === n - 1)) return place.vertex(p);
      const before = mids[closed ? wrap(i - 1) : i - 1], after = mids[i];
      return { x: (before.x + after.x) / 2, y: (before.y + after.y) / 2 };
    });
  } else points = dense.map(p => ({ ...p }));
  const smooth = (from: Point[], hold?: Uint8Array) => from.map((p, i) => {
    if (hold?.[i] || (!closed && (i === 0 || i === n - 1))) return p;
    const prev = from[closed ? (i - 1 + n) % n : i - 1], next = from[closed ? (i + 1) % n : i + 1];
    return { x: (prev.x + 2 * p.x + next.x) / 4, y: (prev.y + 2 * p.y + next.y) / 4 };
  });
  // Corners: sharp interior angles across a short window, keeping only the sharpest nearby.
  // Measured on a lightly smoothed copy so leftover stair steps are not mistaken for corners.
  const calm = smooth(points);
  const at = (i: number) => closed ? calm[wrap(i)] : calm[Math.max(0, Math.min(n - 1, i))];
  const angles = new Float64Array(n).fill(180);
  for (let i = closed ? 0 : 1; i < (closed ? n : n - 1); i++) {
    const r = closed ? Math.min(reach, Math.floor(n / 3)) : Math.min(reach, i, n - 1 - i);
    if (r < 1) continue;
    const v1 = sub(at(i - r), calm[i]), v2 = sub(at(i + r), calm[i]);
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
        const m = closed ? wrap(j) : j;
        if (m >= 0 && m < n && (angles[m] < angles[i] || (angles[m] === angles[i] && m < i))) sharpest = false;
      }
    if (sharpest) fixed[i] = 1;
  }
  // A corner belongs where its two sides meet. The pixels at the tip itself are
  // blends (or cut the tip short), so extend the straight sides leading into it.
  const corners = [...fixed.keys()].filter(i => fixed[i] && (closed || (i > 0 && i < n - 1)));
  const sharpened = corners.map(i => {
    const side = (step: -1 | 1) => {
      const run: Point[] = [];
      for (let k = 2; k <= 3 * reach; k++) {
        const j = i + step * k;
        if (!closed && (j < 0 || j > n - 1)) break;
        if (closed && k >= n - 2) break;
        run.push(points[wrap(j)]);
        if (fixed[wrap(j)] || fixed[wrap(j + step)]) break;
      }
      return run;
    };
    const fallback = place ? place.vertex(dense[i]) : points[i];
    const left = side(-1), right = side(1);
    if (left.length < 2 || right.length < 2) return fallback;
    const a = fitLine(left), b = fitLine(right);
    if (a.worst > 0.3 || b.worst > 0.3) return fallback;
    const cross = a.dir.x * b.dir.y - a.dir.y * b.dir.x;
    if (Math.abs(cross) < 0.26) return fallback;
    const t = ((b.at.x - a.at.x) * b.dir.y - (b.at.y - a.at.y) * b.dir.x) / cross;
    const meet = { x: a.at.x + a.dir.x * t, y: a.at.y + a.dir.y * t };
    // A narrow tip is cut further back by the pixel grid than a blunt corner.
    const slack = Math.min(4, 1 + 0.6 / Math.abs(cross));
    return Math.hypot(meet.x - points[i].x, meet.y - points[i].y) <= slack ? meet : fallback;
  });
  corners.forEach((i, k) => { points[i] = sharpened[k]; });
  // Smooth what is left of the pixel staircase, holding corners and chain ends.
  for (let pass = 0; pass < passes; pass++) points = smooth(points, fixed);
  // Fit between fixed points; a loop without corners is split in two smooth halves.
  let anchors = [...fixed.keys()].filter(i => fixed[i]);
  if (closed && anchors.length < 2) anchors = anchors.length ? [anchors[0], (anchors[0] + (n >> 1)) % n] : [0, n >> 1];
  // Long straight stretches inside a smooth run become lines of their own, joined smoothly to the curves beside them.
  const flatStart = new Map<number, number>(), soft = new Map<number, Point>();
  if (o.straighten) {
    const count = closed ? anchors.length : anchors.length - 1;
    for (let k = 0; k < count; k++) {
      const from = anchors[k], to = closed ? anchors[(k + 1) % anchors.length] : anchors[k + 1];
      const length = (to - from + n) % n || n;
      const run = (i: number) => points[(from + i) % n];
      const deviation = (s: number, e: number) => {
        const a = run(s), d = run(e), dx = d.x - a.x, dy = d.y - a.y, len = Math.hypot(dx, dy);
        if (!len) return Infinity;
        // A shallow arc bows to one side of its chord; a line's leftover wobble averages out.
        let worst = 0, bow = 0;
        for (let i = s + 1; i < e; i++) {
          const off = ((run(i).x - a.x) * dy - (run(i).y - a.y) * dx) / len;
          worst = Math.max(worst, Math.abs(off));
          bow += off;
        }
        return Math.abs(bow / (e - s - 1)) > 0.05 ? Infinity : worst;
      };
      const least = Math.max(minStraight, 4 * reach);
      for (let s = 0; s + least <= length;) {
        if (deviation(s, s + least) > STRAIGHT) { s++; continue; }
        let e = s + least;
        while (e < length && deviation(s, e + 1) <= STRAIGHT) e++;
        // The whole run from corner to corner is handled below as one line.
        if (s === 0 && e === length) break;
        const a = (from + s) % n, d = (from + e) % n, dir = norm(sub(points[d], points[a]));
        flatStart.set(a, d);
        if (!fixed[a]) soft.set(a, dir);
        if (!fixed[d]) soft.set(d, dir);
        s = e;
      }
    }
    // A line found in two parts, because the loop happened to be split in the middle of it, is one line.
    for (const [a, d] of [...flatStart]) {
      const e = flatStart.get(d);
      if (e === undefined || fixed[d] || !flatStart.has(a) || e === a) continue;
      const p = points[a], q = points[e], dx = q.x - p.x, dy = q.y - p.y, len = Math.hypot(dx, dy);
      let worst = 0;
      for (let i = a; i !== e; i = (i + 1) % n) worst = Math.max(worst, Math.abs((points[i].x - p.x) * dy - (points[i].y - p.y) * dx) / (len || 1));
      if (!len || worst > STRAIGHT) continue;
      flatStart.set(a, e);
      flatStart.delete(d);
      soft.delete(d);
      anchors = anchors.filter(i => i !== d);
      const dir = norm(sub(q, p));
      if (!fixed[a]) soft.set(a, dir);
      if (!fixed[e]) soft.set(e, dir);
    }
    if (soft.size) {
      // With the lines' ends to split at, a loop without corners no longer needs its two arbitrary split points.
      const real = anchors.filter(i => fixed[i] || soft.has(i)), all = [...new Set([...real, ...soft.keys()])];
      if (all.length >= 2) anchors = all.sort((a, b) => a - b);
      else anchors = [...new Set([...anchors, ...soft.keys()])].sort((a, b) => a - b);
    }
  }
  const tangent = (i: number, side: -1 | 1) => {
    const along = soft.get(i);
    if (along) return scale(along, side);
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
    if (flatStart.get(from) === to || straightEnough(run, Math.min(0.5, tolerance))) {
      curves.push(line(run[0], run[run.length - 1], [from, from + run.length - 1]));
      continue;
    }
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

/**
 * How far the real edge between two neighboring pixels lies from the pixel
 * edge between them. `a` and `b` are the pixels on either side (`b = a + step`);
 * the result is positive toward `b`. An anti-aliased pixel holds part of each
 * color, so the color of `b` found on `a`'s side moves the edge toward `a`, and
 * the other way round; one more pixel on each side catches slanted edges.
 */
function edgeOffsets(rgba: Uint8ClampedArray, labels: Uint16Array, width: number, height: number,
  colors: { rgb: Rgb; alpha: number }[], o: BitmapTraceOptions) {
  const size = width * height;
  const bw = o.mode === 'blackwhite', gray = o.mode === 'grayscale';
  // Premultiplied, so that transparency is one more color to blend with.
  const reference = colors.map(({ rgb, alpha }) => [rgb[0] * alpha, rgb[1] * alpha, rgb[2] * alpha, 255 * alpha]);
  const white = [255, 255, 255, 255], clear = [0, 0, 0, 0];
  const of = (i: number) => labels[i] ? reference[labels[i] - 1] : rgba[i * 4 + 3] >= 128 ? white : clear;
  const band = Math.max(1, Math.min(o.threshold, 255 - o.threshold));
  /** How much of a black-and-white trace's dark ink pixel `i` holds. */
  const ink = (i: number) => rgba[i * 4 + 3] / 255 *
    Math.max(0, Math.min(1, 0.5 + (o.threshold - luminance(rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2])) / (2 * band)));
  return (a: number, b: number, step: number) => {
    const la = labels[a], lb = labels[b];
    if (la === lb) return 0;
    /** The share of `b`'s color in pixel `i`. */
    let share: (i: number) => number;
    if (bw) {
      if (la === 1 || lb === 1) share = lb === 1 ? ink : i => 1 - ink(i);
      else share = lb ? i => rgba[i * 4 + 3] / 255 : i => 1 - rgba[i * 4 + 3] / 255;
    } else {
      const p = of(a), q = of(b);
      const u0 = q[0] - p[0], u1 = q[1] - p[1], u2 = q[2] - p[2], u3 = q[3] - p[3];
      const length = u0 * u0 + u1 * u1 + u2 * u2 + u3 * u3;
      // Too alike to tell how much of each a pixel holds.
      if (length < 2400) return 0;
      share = i => {
        const alpha = rgba[i * 4 + 3] / 255;
        let r = rgba[i * 4], g = rgba[i * 4 + 1], bl = rgba[i * 4 + 2];
        if (gray) r = g = bl = luminance(r, g, bl);
        return Math.max(0, Math.min(1, ((r * alpha - p[0]) * u0 + (g * alpha - p[1]) * u1 + (bl * alpha - p[2]) * u2 + (255 * alpha - p[3]) * u3) / length));
      };
    }
    let shift = 1 - share(b) - share(a);
    const before = a - step, after = b + step;
    if (before >= 0 && (step > 1 || a % width > 0) && labels[before] === la) shift -= share(before);
    if (after < size && (step > 1 || b % width < width - 1) && labels[after] === lb) shift += 1 - share(after);
    return Math.max(-0.75, Math.min(0.75, shift));
  };
}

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
  const { labels, colors, rgba: pixels } = quantize(rgba, width, height, o);
  despeckle(labels, width, height, o.noise);
  if (!labels.some(Boolean)) throw Error('Nothing is left to trace. Lower the noise or turn off Ignore white.');
  const budget = { dense: 0 };

  const label = (x: number, y: number) => x < 0 || y < 0 || x >= width || y >= height ? 0 : labels[y * width + x];
  const offset = edgeOffsets(pixels, labels, width, height, colors, o);
  // The traced position of a pixel edge: its middle, moved across the edge to where the two colors really meet.
  const mid = (a: Point, b: Point): Point => {
    if (a.y === b.y) {
      const x = Math.min(a.x, b.x), y = a.y;
      return { x: x + 0.5, y: y > 0 && y < height ? y + offset((y - 1) * width + x, y * width + x, width) : y };
    }
    const x = a.x, y = Math.min(a.y, b.y);
    return { x: x > 0 && x < width ? x + offset(y * width + x - 1, y * width + x, 1) : x, y: y + 0.5 };
  };
  // A pixel corner follows the edges that meet there: sideways with the upright ones, up and down with the level ones.
  const vertex = (p: Point): Point => {
    let dx = 0, nx = 0, dy = 0, ny = 0;
    for (const q of [{ x: p.x - 1, y: p.y }, { x: p.x + 1, y: p.y }])
      if (q.x >= 0 && q.x <= width && partitionEdge(p, q)) { dy += mid(p, q).y - p.y; ny++; }
    for (const q of [{ x: p.x, y: p.y - 1 }, { x: p.x, y: p.y + 1 }])
      if (q.y >= 0 && q.y <= height && partitionEdge(p, q)) { dx += mid(p, q).x - p.x; nx++; }
    return { x: p.x + (nx ? dx / nx : 0), y: p.y + (ny ? dy / ny : 0) };
  };
  const place: Placement | undefined = o.curveFit === 'pixels' ? undefined : { mid, vertex };
  const minStraight = Math.max(12, Math.round(Math.max(width, height) * 0.03));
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
      chain = { points: canonical, closed, curves: fitChain(canonical, closed, o, place, minStraight), index: new Map(canonical.map((p, i) => [`${p.x},${p.y}`, i])) };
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
    // Two lines enclose nothing. A project shape needs three points: a small round
    // shape that two curves fit gets a point in the middle of each.
    if (curves.length < 3 && curves.every(c => c.straight)) return;
    while (curves.length < 3) curves = curves.flatMap(c => [slice(c, 0, 0.5), slice(c, 0.5, 1)]);
    const nodes: BezierNode[] = curves.map((c, i) => {
      const prev = curves[(i - 1 + curves.length) % curves.length];
      return { ...round(c.a), ...(c.straight ? {} : { out: round(c.b) }), ...(prev.straight ? {} : { in: round(prev.c) }) };
    });
    if (nodes.length < 3) return;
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
    const reach = o.curveFit === 'pixels' ? 1 : Math.ceil(FIT[o.curveFit].tolerance * 2) + 2;
    // Each color's pixels, grouped, so a layer only visits its own part of the image.
    const starts = new Int32Array(rank.length + 1);
    for (let i = 0; i < size; i++) if (labels[i]) starts[labels[i] + 1]++;
    for (let k = 1; k < starts.length; k++) starts[k] += starts[k - 1];
    const members = new Int32Array(size), fill = starts.slice();
    for (let i = 0; i < size; i++) if (labels[i]) members[fill[labels[i]]++] = i;
    for (let layer = 0; layer < order.length; layer++) {
      const key = order[layer];
      // The underlap stays a pixel clear of the far side of what covers it (and of the image edge),
      // so its hidden edge never runs along a boundary that belongs to other colors.
      const buried = (x: number, y: number) => {
        if (x < 1 || y < 1 || x >= width - 1 || y >= height - 1) return false;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const other = labels[(y + dy) * width + x + dx];
          if (other !== key && !(other && rank[other] > layer)) return false;
        }
        return true;
      };
      let left = width, top = height, right = -1, bottom = -1;
      for (let k = starts[key]; k < starts[key + 1]; k++) {
        const x = members[k] % width, y = (members[k] - x) / width;
        if (x < left) left = x;
        if (x > right) right = x;
        if (y < top) top = y;
        if (y > bottom) bottom = y;
      }
      left = Math.max(0, left - reach); top = Math.max(0, top - reach);
      right = Math.min(width - 1, right + reach); bottom = Math.min(height - 1, bottom + reach);
      const across = right - left + 1, down = bottom - top + 1;
      const mask = new Uint16Array(across * down), distance = new Uint8Array(across * down), queue = new Int32Array(across * down);
      let head = 0, tail = 0;
      for (let k = starts[key]; k < starts[key + 1]; k++) {
        const x = members[k] % width, y = (members[k] - x) / width, i = (y - top) * across + x - left;
        mask[i] = 1;
        if (layer < order.length - 1) queue[tail++] = i;
      }
      while (head < tail) {
        const i = queue[head++], d = distance[i];
        if (d >= reach) continue;
        const cx = i % across, x = cx + left, y = (i - cx) / across + top;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx, ny = y + dy;
          if (!(dx || dy) || nx < left || ny < top || nx > right || ny > bottom) continue;
          const j = (ny - top) * across + nx - left, other = labels[ny * width + nx];
          if (!mask[j] && other && rank[other] > layer && buried(nx, ny)) {
            mask[j] = 1;
            distance[j] = d + 1;
            queue[tail++] = j;
          }
        }
      }
      for (const ring of traceRings(mask, across, down, budget))
        assemble(key, left || top ? ring.points.map(p => ({ x: p.x + left, y: p.y + top })) : ring.points);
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
