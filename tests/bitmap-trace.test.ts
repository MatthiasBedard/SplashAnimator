import { expect, it } from 'vitest';
import type { BezierNode } from '../packages/document/src';
import { DEFAULT_TRACE_OPTIONS, traceBitmapRaster, type BitmapTraceOptions } from '../packages/geometry/src/bitmap-trace';

const red = [244, 10, 9, 255], blue = [10, 100, 240, 200], white = [255, 255, 255, 255], clear = [90, 20, 70, 0];
const raster = (rows: string[]) => ({
  width: rows[0].length, height: rows.length,
  rgba: Uint8ClampedArray.from(rows.flatMap(row => [...row].flatMap(cell =>
    cell === 'r' ? red : cell === 'b' ? blue : cell === 'w' ? white : clear))),
});
const pixels: BitmapTraceOptions = { ...DEFAULT_TRACE_OPTIONS, curveFit: 'pixels', noise: 0, method: 'abutting' };
/** Even-odd point-in-shape test on flattened Bézier rings. */
function inside(contours: BezierNode[][], x: number, y: number) {
  let hit = false;
  for (const ring of contours)
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], d = ring[(i + 1) % ring.length], b = a.out ?? a, c = d.in ?? d;
      let prev = a;
      for (let k = 1; k <= 24; k++) {
        const t = k / 24, s = 1 - t;
        const p = { x: s * s * s * a.x + 3 * s * s * t * b.x + 3 * s * t * t * c.x + t * t * t * d.x,
          y: s * s * s * a.y + 3 * s * s * t * b.y + 3 * s * t * t * c.y + t * t * t * d.y };
        if ((prev.y > y) !== (p.y > y) && x < prev.x + (y - prev.y) * (p.x - prev.x) / (p.y - prev.y)) hit = !hit;
        prev = p;
      }
    }
  return hit;
}
/** A soft-edged disc, as a scan or render would produce. */
function disc(size: number, radius: number, inner = [20, 90, 200], outer = [250, 250, 250]) {
  const rgba = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const d = Math.hypot(x + 0.5 - size / 2, y + 0.5 - size / 2), t = Math.max(0, Math.min(1, d - radius + 0.5));
    rgba.set([...inner.map((v, k) => v * (1 - t) + outer[k] * t), 255], (y * size + x) * 4);
  }
  return { width: size, height: size, rgba };
}

it('Pixels curve fit traces exact pixel edges with transparent holes and separate islands', () => {
  const input = raster(['rrr.b', 'r.r..', 'rrr.b']), original = input.rgba.slice();
  const [redPaint, bluePaint] = traceBitmapRaster(input, pixels);
  expect(redPaint.fill).toBe('#f40a09');
  expect(redPaint.opacity).toBe(1);
  expect(redPaint.contours.map(ring => ring.length)).toEqual([4, 4]);
  expect(bluePaint.fill).toBe('#0a64f0');
  expect(bluePaint.opacity).toBeCloseTo(200 / 255, 2);
  expect(bluePaint.contours.map(ring => ring.length)).toEqual([4, 4]);
  expect(redPaint.contours.flat().every(node => !node.in && !node.out)).toBe(true);
  expect(input.rgba).toEqual(original);
});

it('Pixels mode matches every pixel center for all three-by-three masks, including diagonal contacts', () => {
  for (let mask = 1; mask < 512; mask++) {
    const input = raster(Array.from({ length: 3 }, (_, y) =>
      Array.from({ length: 3 }, (_, x) => (mask & (1 << (y * 3 + x))) ? 'r' : '.').join('')));
    const [{ contours }] = traceBitmapRaster(input, pixels);
    for (let cell = 0; cell < 9; cell++)
      expect(inside(contours, cell % 3 + 0.5, Math.floor(cell / 3) + 0.5)).toBe(Boolean(mask & (1 << cell)));
  }
});

it('smooth fits turn a pixel disc into a few curves that stay on the shape', () => {
  const traced = traceBitmapRaster(disc(64, 20), { ...DEFAULT_TRACE_OPTIONS, colors: 2, noise: 0, method: 'abutting' });
  const blueish = traced.find(paint => parseInt(paint.fill.slice(5), 16) > 150 && parseInt(paint.fill.slice(1, 3), 16) < 100)!;
  const ring = blueish.contours[0];
  expect(ring.length).toBeLessThan(16);
  expect(ring.some(node => node.in || node.out)).toBe(true);
  // Anchors lie on the circle within a pixel.
  for (const node of ring) expect(Math.abs(Math.hypot(node.x - 32, node.y - 32) - 20)).toBeLessThan(1.2);
  expect(inside(blueish.contours, 32, 32)).toBe(true);
  expect(inside(blueish.contours, 32, 10)).toBe(false);
});

it('neighboring colors share one fitted boundary, so curved traces leave no gaps or overlaps', () => {
  const size = 48, rgba = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    // Three regions meeting along curved borders.
    const band = Math.hypot(x - 10, y - 40) < 22 ? [230, 40, 40] : y < 18 + 6 * Math.sin(x / 6) ? [40, 160, 60] : [40, 60, 220];
    rgba.set([...band, 255], (y * size + x) * 4);
  }
  for (const curveFit of ['very-tight', 'normal', 'very-smooth'] as const) {
    const paints = traceBitmapRaster({ width: size, height: size, rgba }, { ...DEFAULT_TRACE_OPTIONS, colors: 3, noise: 0, curveFit, method: 'abutting' });
    expect(paints).toHaveLength(3);
    // Every sample point is covered by exactly one color.
    for (let y = 0.25; y < size; y += 0.7) for (let x = 0.25; x < size; x += 0.7)
      expect(paints.filter(paint => inside(paint.contours, x, y)).length).toBe(1);
  }
});

it('stacked layers cover everything beneath the layers above them, so no background shows between colors', () => {
  const size = 48, rgba = new Uint8ClampedArray(size * size * 4);
  const expected: string[] = [];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const hole = Math.hypot(x - 36, y - 36) < 6;
    const band = Math.hypot(x - 10, y - 40) < 22 ? [230, 40, 40] : y < 18 + 6 * Math.sin(x / 6) ? [40, 160, 60] : [40, 60, 220];
    rgba.set(hole ? [0, 0, 0, 0] : [...band, 255], (y * size + x) * 4);
  }
  for (const curveFit of ['pixels', 'normal'] as const) {
    const paints = traceBitmapRaster({ width: size, height: size, rgba }, { ...DEFAULT_TRACE_OPTIONS, colors: 3, noise: 0, curveFit });
    expect(paints).toHaveLength(3);
    // The bottom layer is one piece covering all paint; the transparent hole stays open.
    expect(inside(paints[0].contours, 2, 2)).toBe(true);
    for (let y = 0.5; y < size; y += 1) for (let x = 0.5; x < size; x += 1) {
      const hole = rgba[(Math.floor(y) * size + Math.floor(x)) * 4 + 3] === 0;
      const covering = paints.filter(paint => inside(paint.contours, x, y));
      if (hole) { if (curveFit === 'pixels') expect(covering).toHaveLength(0); continue; }
      // Smoothed edges may pass a pixel center beside the transparent hole; elsewhere paint is always covered.
      const besideHole = [-1, 0, 1].some(dy => [-1, 0, 1].some(dx =>
        rgba[(Math.min(size - 1, Math.max(0, Math.floor(y) + dy)) * size + Math.min(size - 1, Math.max(0, Math.floor(x) + dx))) * 4 + 3] === 0));
      if (curveFit === 'pixels' || !besideHole) expect([curveFit, x, y, covering.length > 0]).toEqual([curveFit, x, y, true]);
      if (!covering.length) continue;
      // Away from the borders, the top covering layer has the pixel's own color.
      const i = (Math.floor(y) * size + Math.floor(x)) * 4, own = [rgba[i], rgba[i + 1], rgba[i + 2]];
      const top = covering[covering.length - 1].fill;
      const near = [-2, 2].every(d => {
        const j = (Math.floor(y) * size + Math.max(0, Math.min(size - 1, Math.floor(x) + d))) * 4;
        return rgba[j] === own[0] && rgba[j + 1] === own[1];
      });
      if (near && curveFit === 'pixels') expect(top).toBe('#' + own.map(v => v.toString(16).padStart(2, '0')).join(''));
      expected.push(top);
    }
  }
  expect(expected.length).toBeGreaterThan(0);
});

it('noise reduction never leaves an opaque pixel uncovered', () => {
  const W = 90, H = 64, rgba = new Uint8ClampedArray(W * H * 4);
  let seed = 3;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const base = y > 36 + 6 * Math.sin(x / 9) ? [40, 60, 90] : [60 + 190 * y / H, 110 + 90 * y / H, 220 - 90 * y / H];
    rgba.set([...base.map(v => v + (rnd() - 0.5) * 50), 255], (y * W + x) * 4);
  }
  for (const options of [{ curveFit: 'pixels', method: 'abutting', noise: 6 }, { curveFit: 'smooth', noise: 20 }] as const) {
    const paints = traceBitmapRaster({ width: W, height: H, rgba }, { ...DEFAULT_TRACE_OPTIONS, colors: 16, ...options });
    for (let y = 1.5; y < H - 1; y++) for (let x = 1.5; x < W - 1; x++)
      expect([options.curveFit, x, y, paints.some(paint => inside(paint.contours, x, y))]).toEqual([options.curveFit, x, y, true]);
  }
});

it('a stacked trace shows the same colors everywhere as the abutting one', () => {
  const size = 56, rgba = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const hole = Math.hypot(x - 42, y - 12) < 5;
    const band = Math.hypot(x - 12, y - 44) < 24 ? [230, 40, 40] : y < 20 + 7 * Math.sin(x / 7) ? [40, 160, 60]
      : Math.hypot(x - 40, y - 40) < 9 ? [250, 220, 40] : [40, 60, 220];
    rgba.set(hole ? [0, 0, 0, 0] : [...band, 255], (y * size + x) * 4);
  }
  for (const curveFit of ['tight', 'normal', 'very-smooth'] as const) {
    const options = { ...DEFAULT_TRACE_OPTIONS, colors: 4, noise: 0, curveFit };
    const flat = traceBitmapRaster({ width: size, height: size, rgba }, { ...options, method: 'abutting' });
    const stacked = traceBitmapRaster({ width: size, height: size, rgba }, { ...options, method: 'stacked' });
    for (let y = 0.3; y < size; y += 0.9) for (let x = 0.3; x < size; x += 0.9) {
      const shown = (paints: typeof flat) => paints.filter(paint => inside(paint.contours, x, y)).at(-1)?.fill ?? 'none';
      expect([curveFit, x, y, shown(stacked)]).toEqual([curveFit, x, y, shown(flat)]);
    }
  }
});

it('grayscale, black and white, ignore white and noise reduction shape the palette', () => {
  const input = raster(['wwwwwwww', 'wrrrrrrw', 'wrrrrrrw', 'wrrbrrrw', 'wrrrrrrw', 'wwwwwwww']);
  const gray = traceBitmapRaster(input, { ...pixels, mode: 'grayscale', colors: 4 });
  expect(gray.every(paint => paint.fill.slice(1, 3) === paint.fill.slice(3, 5) && paint.fill.slice(3, 5) === paint.fill.slice(5))).toBe(true);
  const mono = traceBitmapRaster(input, { ...pixels, mode: 'blackwhite', threshold: 128 });
  expect(mono.map(paint => paint.fill).sort()).toEqual(['#000000', '#ffffff']);
  expect(traceBitmapRaster(input, { ...pixels, mode: 'blackwhite', ignoreWhite: true }).map(paint => paint.fill)).toEqual(['#000000']);
  // The single blue pixel is a speck: noise 2 merges it into the red around it.
  expect(traceBitmapRaster(input, { ...pixels, noise: 0, ignoreWhite: true })).toHaveLength(2);
  const clean = traceBitmapRaster(input, { ...pixels, noise: 2, ignoreWhite: true });
  expect(clean.map(paint => paint.fill)).toEqual(['#f40a09']);
  expect(clean[0].contours).toHaveLength(1);
  // Color mode keeps exact colors when the image has no more than the palette size.
  expect(traceBitmapRaster(input, { ...pixels, colors: 3 }).map(paint => paint.fill).sort()).toEqual(['#0a64f0', '#f40a09', '#ffffff']);
});

it('reduces many colors to the requested palette size', () => {
  const size = 32, rgba = new Uint8ClampedArray(size * size * 4);
  for (let i = 0; i < size * size; i++) rgba.set([i % 256, (i * 7) % 256, (i * 13) % 256, 255], i * 4);
  expect(traceBitmapRaster({ width: size, height: size, rgba }, { ...DEFAULT_TRACE_OPTIONS, colors: 6, noise: 0 }).length).toBeLessThanOrEqual(6);
});

it('rejects empty, malformed, oversized and overcomplex input', () => {
  expect(() => traceBitmapRaster(raster(['.']))).toThrow(/no visible paint/);
  expect(() => traceBitmapRaster({ ...raster(['r']), width: 1025 })).toThrow(/invalid bitmap trace/i);
  expect(() => traceBitmapRaster({ ...raster(['r']), width: 2 })).toThrow(/invalid bitmap trace/i);
  expect(() => traceBitmapRaster(raster(['r']), { ...pixels, colors: 1 })).toThrow(/options/);
  expect(() => traceBitmapRaster(raster(['w']), { ...pixels, ignoreWhite: true })).toThrow(/Nothing is left/);
  const checker = Array.from({ length: 512 }, (_, y) => (y % 2 ? '.r' : 'r.').repeat(256));
  expect(() => traceBitmapRaster(raster(checker), pixels)).toThrow(/too complex|too many/);
});

/** Anti-aliased artwork: each shape is `inside(x, y)`, sampled 4×4 per pixel, painted in order over the background. */
function artwork(width: number, height: number, background: number[], shapes: { color: number[]; inside: (x: number, y: number) => boolean }[]) {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const sum = [0, 0, 0];
    for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) {
      const px = x + (sx + 0.5) / 4, py = y + (sy + 0.5) / 4;
      const color = shapes.reduce((top, shape) => (shape.inside(px, py) ? shape.color : top), background);
      for (let c = 0; c < 3; c++) sum[c] += color[c];
    }
    rgba.set([sum[0] / 16, sum[1] / 16, sum[2] / 16, 255], (y * width + x) * 4);
  }
  return { width, height, rgba };
}
const hex = (color: number[]) => '#' + color.map(v => v.toString(16).padStart(2, '0')).join('');
const cross = (a: { x: number; y: number }, b: { x: number; y: number }, x: number, y: number) => (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x);

it('anti-aliased edges are traced where they really are, not on the pixel grid', () => {
  // A circle whose center and radius fall between pixels.
  const navy = [20, 40, 160], paper = [250, 250, 250], cx = 30.37, cy = 29.71, radius = 17.3;
  const traced = traceBitmapRaster(artwork(60, 60, paper, [{ color: navy, inside: (x, y) => Math.hypot(x - cx, y - cy) < radius }]),
    { ...DEFAULT_TRACE_OPTIONS, noise: 0, curveFit: 'tight', method: 'abutting' });
  expect(traced.map(paint => paint.fill).sort()).toEqual([hex(navy), hex(paper)].sort());
  const [ring] = traced.find(paint => paint.fill === hex(navy))!.contours;
  expect(ring.length).toBeLessThan(14);
  // Every point of the outline, not only the anchors, is within a third of a pixel of the true circle.
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], d = ring[(i + 1) % ring.length], b = a.out ?? a, c = d.in ?? d;
    for (let k = 0; k <= 10; k++) {
      const t = k / 10, s = 1 - t;
      const x = s * s * s * a.x + 3 * s * s * t * b.x + 3 * s * t * t * c.x + t * t * t * d.x;
      const y = s * s * s * a.y + 3 * s * s * t * b.y + 3 * s * t * t * c.y + t * t * t * d.y;
      expect(Math.abs(Math.hypot(x - cx, y - cy) - radius)).toBeLessThan(0.33);
    }
  }
});

it('corners are placed where their sides meet, and straight sides stay straight', () => {
  // A triangle with a narrow tip, off the pixel grid.
  const tip = { x: 40.3, y: 6.4 }, left = { x: 12.6, y: 51.2 }, right = { x: 52.8, y: 44.5 };
  const inside = (x: number, y: number) => cross(tip, right, x, y) > 0 && cross(right, left, x, y) > 0 && cross(left, tip, x, y) > 0;
  const traced = traceBitmapRaster(artwork(64, 60, [255, 255, 255], [{ color: [200, 30, 40], inside }]),
    { ...DEFAULT_TRACE_OPTIONS, noise: 0, curveFit: 'tight', corners: 'many', method: 'abutting' });
  const [ring] = traced.find(paint => paint.fill === '#c81e28')!.contours;
  expect(ring).toHaveLength(3);
  expect(ring.every(node => !node.in && !node.out)).toBe(true);
  for (const corner of [tip, left, right])
    expect(Math.min(...ring.map(node => Math.hypot(node.x - corner.x, node.y - corner.y)))).toBeLessThan(0.35);
});

it('blends along an edge go back to the two colors beside it instead of tracing as a fringe', () => {
  // Black on white blends through gray, and the palette has a gray of its own elsewhere.
  const black = [0, 0, 0], white = [255, 255, 255], gray = [128, 128, 128];
  const input = artwork(80, 48, white, [
    { color: black, inside: (x, y) => Math.hypot(x - 22.4, y - 23.7) < 14.3 },
    { color: gray, inside: (x, y) => Math.hypot(x - 58.6, y - 24.2) < 12.1 },
  ]);
  const paths = (edgeCleanup: BitmapTraceOptions['edgeCleanup']) => traceBitmapRaster(input,
    { ...DEFAULT_TRACE_OPTIONS, colors: 3, noise: 0, method: 'abutting', edgeCleanup }).find(paint => paint.fill === hex(gray))!.contours.length;
  expect(paths('off')).toBeGreaterThan(1);
  expect(paths('normal')).toBe(1);
});

it('picked colors are used exactly, small accents get a palette entry, and near shades merge', () => {
  const white = [255, 255, 255], red = [226, 0, 43], dot = [0, 61, 165];
  const input = artwork(96, 64, white, [
    { color: red, inside: (x, y) => x > 8 && x < 70 && y > 10 && y < 54 },
    { color: dot, inside: (x, y) => Math.hypot(x - 84, y - 32) < 4 },
  ]);
  // Mottle the red, as compression does.
  let seed = 11;
  for (let i = 0; i < input.rgba.length; i += 4)
    if (input.rgba[i] > 200 && input.rgba[i + 1] < 40) input.rgba[i] -= (seed = (seed * 16807) % 2147483647) % 25;
  const fills = (options: Partial<BitmapTraceOptions>) =>
    traceBitmapRaster(input, { ...DEFAULT_TRACE_OPTIONS, noise: 0, ...options }).map(paint => paint.fill);
  // The small blue dot is found even with three colors, and the mottled red is one color.
  expect(fills({ colors: 3 })).toContain(hex(dot));
  expect(fills({ colors: 12, colorMerge: 12 })).toHaveLength(3);
  expect(fills({ colors: 12, colorMerge: 0 }).length).toBeGreaterThan(3);
  expect(fills({ colors: 3, fixedColors: ['#e2002b'] })).toContain('#e2002b');
  expect(fills({ colors: 3 })).not.toContain('#e2002b');
  expect(() => traceBitmapRaster(input, { ...DEFAULT_TRACE_OPTIONS, fixedColors: ['red'] })).toThrow(/options/);
  expect(() => traceBitmapRaster(input, { ...DEFAULT_TRACE_OPTIONS, colors: 257 })).toThrow(/options/);
  expect(traceBitmapRaster(input, { ...DEFAULT_TRACE_OPTIONS, colors: 256 }).length).toBeGreaterThan(2);
});

it('Clean up image keeps grain from shattering flat artwork', () => {
  const input = artwork(96, 72, [143, 211, 255], [{ color: [255, 207, 63], inside: (x, y) => Math.hypot(x - 48, y - 36) < 24 }]);
  let seed = 5;
  for (let i = 0; i < input.rgba.length; i++)
    if (i % 4 < 3) input.rgba[i] += ((seed = (seed * 16807) % 2147483647) % 41) - 20;
  const count = (denoise: BitmapTraceOptions['denoise']) => traceBitmapRaster(input, { ...DEFAULT_TRACE_OPTIONS, colors: 8, noise: 0, denoise })
    .reduce((n, paint) => n + paint.contours.length, 0);
  expect(count('off')).toBeGreaterThan(200);
  expect(count('medium')).toBeLessThan(count('off') / 20);
});

it('Straighten lines turns the straight sides of a rounded shape into lines and keeps its round corners curved', () => {
  // A rounded rectangle: no corners, four straight sides.
  const inside = (x: number, y: number) => {
    const dx = Math.max(12.3 + 9 - x, 0, x - (83.6 - 9)), dy = Math.max(10.7 + 9 - y, 0, y - (53.2 - 9));
    return x > 12.3 && x < 83.6 && y > 10.7 && y < 53.2 && Math.hypot(dx, dy) < 9;
  };
  const input = artwork(96, 64, [255, 255, 255], [{ color: [0, 120, 70], inside }]);
  const ring = (straighten: boolean) => traceBitmapRaster(input,
    { ...DEFAULT_TRACE_OPTIONS, noise: 0, curveFit: 'tight', method: 'abutting', straighten }).find(paint => paint.fill === '#007846')!.contours[0];
  const lines = (nodes: BezierNode[]) => nodes.filter((node, i) => !node.out && !nodes[(i + 1) % nodes.length].in);
  const straight = ring(true);
  expect(lines(ring(false)).length).toBeLessThan(4);
  expect(lines(straight)).toHaveLength(4);
  expect(straight.some(node => node.in || node.out)).toBe(true);
  // The lines lie on the true sides.
  for (const node of lines(straight))
    expect(Math.min(Math.abs(node.x - 12.3), Math.abs(node.x - 83.6), Math.abs(node.y - 10.7), Math.abs(node.y - 53.2))).toBeLessThan(0.2);
});

it('every traced ring has the three points a project shape needs, even a dot that two curves fit', () => {
  const dots = Array.from({ length: 12 }, (_, k) => ({ color: [20, 40, 160], inside: (x: number, y: number) =>
    Math.hypot(x - (10.3 + (k % 4) * 14.2), y - (9.6 + Math.floor(k / 4) * 13.7)) < 1.6 + k * 0.45 }));
  const input = artwork(64, 48, [250, 250, 250], dots);
  for (const curveFit of ['very-tight', 'tight', 'normal', 'smooth', 'very-smooth'] as const)
    for (const method of ['stacked', 'abutting'] as const) {
      const rings = traceBitmapRaster(input, { ...DEFAULT_TRACE_OPTIONS, noise: 0, curveFit, method }).flatMap(paint => paint.contours);
      expect(rings.length).toBeGreaterThan(12);
      expect(Math.min(...rings.map(ring => ring.length))).toBeGreaterThanOrEqual(3);
    }
  // The dots are still round: a split curve is the same curve.
  const [dot] = traceBitmapRaster(artwork(24, 24, [250, 250, 250], [{ color: [20, 40, 160], inside: (x, y) => Math.hypot(x - 12.3, y - 11.6) < 5.2 }]),
    { ...DEFAULT_TRACE_OPTIONS, noise: 0, curveFit: 'smooth', method: 'abutting' }).find(paint => paint.fill === '#1428a0')!.contours;
  for (const node of dot) expect(Math.abs(Math.hypot(node.x - 12.3, node.y - 11.6) - 5.2)).toBeLessThan(0.5);
});
