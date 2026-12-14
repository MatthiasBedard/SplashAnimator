import type { PixelFilter } from '../../document/src/filters';

/** A filter in device pixels: whole blur boxes of `boxX` by `boxY` pixels and a whole-pixel cast offset. */
export type DeviceFilter = PixelFilter & { boxX: number; boxY: number; dx: number; dy: number };

/**
 * Run instance filters over straight-alpha RGBA pixels, in place and in order.
 * Self-contained: embedded verbatim in HTML playback.
 */
export function pixelFilters(data: Uint8ClampedArray, width: number, height: number, filters: readonly DeviceFilter[]) {
  const size = width * height;
  const line = new Float32Array(Math.max(width, height));
  // Repeated box blurs: one pass is Low quality, three approach a Gaussian.
  function blur(plane: Float32Array, boxX: number, boxY: number, passes: number) {
    for (let pass = 0; pass < passes; pass++) {
      if (boxX > 1) {
        const before = (boxX - 1) >> 1, after = boxX - 1 - before;
        for (let y = 0; y < height; y++) {
          const row = y * width;
          let sum = 0;
          for (let x = 0; x < width; x++) line[x] = plane[row + x];
          for (let x = 0; x <= after && x < width; x++) sum += line[x];
          for (let x = 0; x < width; x++) {
            plane[row + x] = sum / boxX;
            if (x - before >= 0) sum -= line[x - before];
            if (x + after + 1 < width) sum += line[x + after + 1];
          }
        }
      }
      if (boxY > 1) {
        const before = (boxY - 1) >> 1, after = boxY - 1 - before;
        for (let x = 0; x < width; x++) {
          let sum = 0;
          for (let y = 0; y < height; y++) line[y] = plane[y * width + x];
          for (let y = 0; y <= after && y < height; y++) sum += line[y];
          for (let y = 0; y < height; y++) {
            plane[y * width + x] = sum / boxY;
            if (y - before >= 0) sum -= line[y - before];
            if (y + after + 1 < height) sum += line[y + after + 1];
          }
        }
      }
    }
  }
  // The picture's coverage moved by (dx, dy); nothing lies beyond the edges.
  function coverage(dx: number, dy: number, scale = 1, into = new Float32Array(size)) {
    for (let y = 0; y < height; y++) {
      const sy = y - dy;
      if (sy < 0 || sy >= height) continue;
      for (let x = 0; x < width; x++) {
        const sx = x - dx;
        if (sx >= 0 && sx < width) into[y * width + x] += (scale * data[(sy * width + sx) * 4 + 3]) / 255;
      }
    }
    return into;
  }
  function ramp(stops: readonly (readonly number[])[]) {
    const table = new Float32Array(256 * 4);
    for (let i = 0; i < 256; i++) {
      const at = i / 255;
      let beyond = 0;
      while (beyond < stops.length && stops[beyond][0] <= at) beyond++;
      const from = stops[Math.max(0, beyond - 1)], to = stops[Math.min(stops.length - 1, beyond)];
      const t = to[0] > from[0] ? Math.max(0, Math.min(1, (at - from[0]) / (to[0] - from[0]))) : 0;
      for (let k = 1; k < 5; k++) table[i * 4 + k - 1] = from[k] + (to[k] - from[k]) * t;
    }
    return table;
  }
  // Lay an effect color with strength `s` over, under or inside the picture's pixel `p`.
  function lay(p: number, r: number, g: number, b: number, s: number, where: 'inner' | 'outer' | 'full', knockout: boolean, hide = false) {
    const a = data[p + 3] / 255;
    if (where === 'inner') {
      const inside = s * a;
      if (knockout) {
        data[p] = r; data[p + 1] = g; data[p + 2] = b; data[p + 3] = inside * 255;
      } else {
        data[p] += (r - data[p]) * s; data[p + 1] += (g - data[p + 1]) * s; data[p + 2] += (b - data[p + 2]) * s;
      }
      return;
    }
    if (where === 'full') {
      const out = knockout ? s : s + a * (1 - s);
      if (out > 0 && !knockout) {
        const keep = (a * (1 - s)) / out, add = s / out;
        data[p] = data[p] * keep + r * add; data[p + 1] = data[p + 1] * keep + g * add; data[p + 2] = data[p + 2] * keep + b * add;
      } else if (knockout) {
        data[p] = r; data[p + 1] = g; data[p + 2] = b;
      }
      data[p + 3] = out * 255;
      return;
    }
    if (hide || knockout) {
      data[p] = r; data[p + 1] = g; data[p + 2] = b; data[p + 3] = s * (hide ? 1 : 1 - a) * 255;
      return;
    }
    const under = s * (1 - a), out = a + under;
    if (out > 0) {
      data[p] = (data[p] * a + r * under) / out; data[p + 1] = (data[p + 1] * a + g * under) / out; data[p + 2] = (data[p + 2] * a + b * under) / out;
    }
    data[p + 3] = out * 255;
  }
  for (const f of filters) {
    if (f.kind === 'color') {
      const m = f.matrix;
      for (let p = 0; p < size * 4; p += 4) {
        if (!data[p + 3]) continue;
        const r = data[p], g = data[p + 1], b = data[p + 2], a = data[p + 3];
        data[p] = m[0] * r + m[1] * g + m[2] * b + m[3] * a + m[4];
        data[p + 1] = m[5] * r + m[6] * g + m[7] * b + m[8] * a + m[9];
        data[p + 2] = m[10] * r + m[11] * g + m[12] * b + m[13] * a + m[14];
        data[p + 3] = m[15] * r + m[16] * g + m[17] * b + m[18] * a + m[19];
      }
      continue;
    }
    if (f.kind === 'blur') {
      // Blur color weighted by coverage, so transparent pixels do not darken the edge.
      const planes = [0, 1, 2, 3].map(() => new Float32Array(size));
      for (let i = 0, p = 0; i < size; i++, p += 4) {
        const a = data[p + 3] / 255;
        planes[0][i] = data[p] * a; planes[1][i] = data[p + 1] * a; planes[2][i] = data[p + 2] * a; planes[3][i] = a;
      }
      for (const plane of planes) blur(plane, f.boxX, f.boxY, f.passes);
      for (let i = 0, p = 0; i < size; i++, p += 4) {
        const a = planes[3][i];
        if (a > 0) {
          data[p] = planes[0][i] / a; data[p + 1] = planes[1][i] / a; data[p + 2] = planes[2][i] / a;
        }
        data[p + 3] = a * 255;
      }
      continue;
    }
    const edges = f.kind === 'bevel' || (f.kind === 'gradient' && f.bevel);
    const inner = f.kind === 'shadow' ? f.inner : f.type === 'inner';
    let plane: Float32Array;
    if (edges) {
      // Positive where the picture rises toward the light, negative where it falls away.
      plane = coverage(f.dx, f.dy, -1, coverage(-f.dx, -f.dy));
    } else {
      plane = coverage(f.dx, f.dy);
      // An inner shadow or glow comes from what lies outside the picture.
      if (inner) for (let i = 0; i < size; i++) plane[i] = 1 - plane[i];
    }
    blur(plane, f.boxX, f.boxY, f.passes);
    const table = f.kind === 'gradient' ? ramp(f.stops) : undefined;
    for (let i = 0, p = 0; i < size; i++, p += 4) {
      const v = Math.max(-1, Math.min(1, plane[i] * f.strength));
      if (f.kind === 'shadow') {
        if (v > 0 || f.hide || f.knockout) lay(p, f.color[0], f.color[1], f.color[2], Math.max(0, v) * f.color[3], f.inner ? 'inner' : 'outer', f.knockout, f.hide);
      } else if (f.kind === 'bevel') {
        const c = v >= 0 ? f.highlight : f.shadow;
        if (v !== 0 || f.knockout) lay(p, c[0], c[1], c[2], Math.abs(v) * c[3], f.type, f.knockout);
      } else {
        const at = Math.round((f.bevel ? 0.5 + v / 2 : Math.max(0, v)) * 255) * 4;
        if (table![at + 3] > 0 || f.knockout) lay(p, table![at], table![at + 1], table![at + 2], table![at + 3], f.type, f.knockout);
      }
    }
  }
}
