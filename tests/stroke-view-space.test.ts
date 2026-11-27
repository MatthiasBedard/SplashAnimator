import { expect, it } from 'vitest';
import type { Point, Vector } from '../packages/document/src';
import { prepareBrushPaint, type BrushCommit } from '../packages/geometry/src/brush-commit';
import { preparePencilDrawing } from '../packages/geometry/src/pencil-drawing';
import { mergeControlBounds } from '../packages/geometry/src/merge';
import { steadyNarrowBrushSamples } from '../packages/geometry/src/pressure';
import { brushOutlineScale, prepareStrokeViewSpace, strokeViewScale } from '../packages/geometry/src/stroke-view-space';
import { appendSample, stabilizeSample, stabilizeViewSample } from '../packages/interaction/src';

// One hand gesture in screen pixels, with the pointer's whole-pixel jitter.
let seed = 9;
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const gesture: Point[] = Array.from({ length: 161 }, (_, i) => {
  const t = i / 160;
  return { x: Math.round(600 * t + (random() - .5) * 3), y: Math.round(120 * Math.sin(t * Math.PI * 2) + (random() - .5) * 3) };
});
// The same on-screen gesture drawn at a zoom of `scale` screen pixels per document unit.
// Finishing is not translation invariant to the subpixel, so the reference
// gesture starts at the origin, where view space places each new stroke.
const origin = { x: 40, y: 30 };
const drawn = (kind: 'path' | 'brush', scale: number, width: number, at = origin): Vector => ({
  id: kind, kind, x: at.x / scale, y: at.y / scale, width: 0, height: 0, rotation: 0,
  fill: '#123456', stroke: '#123456', strokeWidth: width / scale,
  points: gesture.map(p => ({ x: p.x / scale, y: p.y / scale })),
});
const anchors = (shape: Vector) =>
  shape.nodes?.length ?? shape.contours?.reduce((count, ring) => count + ring.length, 0) ?? shape.points.length;
function expectSameOnScreen(shape: Vector, reference: Vector, scale: number, pixels = 1e-6, extraAnchors = 0) {
  expect(Math.abs(anchors(shape) - anchors(reference))).toBeLessThanOrEqual(extraAnchors);
  const a = mergeControlBounds(shape), b = mergeControlBounds(reference);
  for (const side of ['left', 'right'] as const) expect(Math.abs(a[side] * scale - origin.x - b[side])).toBeLessThan(pixels);
  for (const side of ['top', 'bottom'] as const) expect(Math.abs(a[side] * scale - origin.y - b[side])).toBeLessThan(pixels);
}
const zero = { x: 0, y: 0 };

it('round-trips a stroke through view space without changing it', () => {
  const source = drawn('brush', 1, 12);
  for (const scale of [1 / 20, 20]) {
    const view = prepareStrokeViewSpace(source, scale);
    expect(view.work.strokeWidth).toBeCloseTo(12 * scale, 12);
    const back = view.toDocument(view.work);
    expect(back.x).toBeCloseTo(source.x, 10);
    expect(back.strokeWidth).toBeCloseTo(source.strokeWidth, 12);
    back.points.forEach((p, i) => expect(p.x).toBeCloseTo(source.points[i].x, 10));
  }
});

it('keeps zoom-independent finishing for requests that do not record a view scale', () => {
  const stroke = drawn('path', 1, 2);
  const legacy = preparePencilDrawing([], { stroke, mode: 'smooth', merge: true, smoothing: 50 });
  expect(preparePencilDrawing([], { stroke, mode: 'smooth', merge: true, smoothing: 50, viewScale: 1 })).toEqual(legacy);
  expect(strokeViewScale(undefined)).toBe(1);
  expect(strokeViewScale(1000)).toBe(32);
  expect(strokeViewScale(1e-6)).toBe(1 / 32);
  for (const invalid of [0, -1, Infinity, NaN, '2']) expect(() => strokeViewScale(invalid)).toThrow();
});

for (const scale of [1 / 20, 1 / 4, 4, 20])
  it(`Pencil Simplify finishes the same on screen at ${scale * 100}% zoom`, () => {
    const reference = preparePencilDrawing([], { stroke: drawn('path', 1, 2, zero), mode: 'smooth', merge: true, smoothing: 50, optimize: true }).shape;
    const shape = preparePencilDrawing([], { stroke: drawn('path', scale, 2), mode: 'smooth', merge: true, smoothing: 50, optimize: true, viewScale: scale }).shape;
    expect(anchors(reference)).toBeLessThan(20);
    expectSameOnScreen(shape, reference, scale);
  });

const brushRequest = (brush: Vector, viewScale?: number): BrushCommit =>
  ({ brush, amount: .5, optimize: true, merge: true, mode: 'normal', at: 0, selected: [], viewScale });
it('Brush Simplify finishes the same on-screen gesture alike at every zoom', () => {
  const [reference] = prepareBrushPaint([], brushRequest(drawn('brush', 1, 12, zero))).shapes;
  const [far] = prepareBrushPaint([], brushRequest(drawn('brush', 1 / 20, 12), 1 / 20)).shapes;
  for (const scale of [1 / 20, 4, 20]) {
    const [paint] = prepareBrushPaint([], brushRequest(drawn('brush', scale, 12), scale)).shapes;
    // Every zoom finishes the identical view-space stroke.
    expect(anchors(paint)).toBe(anchors(far));
    const a = mergeControlBounds(paint), b = mergeControlBounds(far);
    for (const side of ['left', 'top', 'right', 'bottom'] as const) expect(a[side] * scale).toBeCloseTo(b[side] / 20, 6);
    // Before view scaling, 5% kept every jitter and 2000% collapsed the outline.
    const [unscaled] = prepareBrushPaint([], brushRequest(drawn('brush', scale, 12))).shapes;
    if (scale !== 4) expect(Math.abs(anchors(unscaled) - anchors(reference))).toBeGreaterThan(anchors(reference) / 2);
    // The outline restarts at the smoothed path's own origin, which moves the
    // subpixel fit slightly from a stroke finished at 100%.
    expectSameOnScreen(paint, reference, scale, 1.5, 3);
  }
});

it('never finishes a narrow Brush outline more coarsely than in document units', () => {
  expect(brushOutlineScale(1 / 20, 24)).toBeCloseTo(1 / 6, 12);
  expect(brushOutlineScale(1 / 20, 4)).toBe(1);
  expect(brushOutlineScale(20, 1)).toBe(20);
  const thin = drawn('brush', 1 / 8, 4 / 8);
  const [legacy] = prepareBrushPaint([], brushRequest(thin)).shapes;
  expect(anchors(prepareBrushPaint([], brushRequest(thin, 1 / 8)).shapes[0])).toBeLessThanOrEqual(anchors(legacy));
});

it('stabilizes and spaces samples by screen distance', () => {
  const previous = { x: 10, y: 10 }, sample = { x: 10.5, y: 10, pressure: .4 };
  const screen = stabilizeSample({ x: 200, y: 200 }, { x: 210, y: 200, pressure: .4 }, 4);
  const steady = stabilizeViewSample(previous, sample, 4, 20);
  expect(steady.x * 20).toBeCloseTo(screen.x, 10);
  expect(steady.pressure).toBe(.4);
  expect(stabilizeViewSample(previous, sample, 0, 20)).toEqual(sample);
  expect(() => stabilizeViewSample(previous, sample, 4, 0)).toThrow();
  const points: Point[] = [{ x: 0, y: 0 }];
  appendSample(points, { x: .05, y: 0 }, false, .2 / 20);
  appendSample(points, { x: .055, y: 0 }, false, .2 / 20);
  expect(points).toEqual([{ x: 0, y: 0 }, { x: .05, y: 0 }]);
});

it('steadies the path of a brush only a few view pixels wide', () => {
  const samples = gesture.map((p, i) => ({ ...p, pressure: .3 + .7 * (i % 2) }));
  // Sideways distance of each sample from the chord between its neighbors.
  const wobble = (points: Point[]) => points.slice(1, -1).reduce((sum, p, i) => {
    const a = points[i], b = points[i + 2], dx = b.x - a.x, dy = b.y - a.y, length = Math.hypot(dx, dy);
    return sum + (length ? Math.abs((p.x - a.x) * dy - (p.y - a.y) * dx) / length : 0);
  }, 0);
  const steady = steadyNarrowBrushSamples(samples, 1.2, .5);
  expect(wobble(steady)).toBeLessThan(wobble(samples) / 4);
  // Each sample keeps its own pressure, and both contacts stay in place.
  expect(steady.map(p => p.pressure)).toEqual(samples.map(p => p.pressure));
  expect([steady[0], steady.at(-1)]).toEqual([samples[0], samples.at(-1)]);
  // Broad nibs keep their outline finishing, and Smoothing 0 keeps every sample.
  expect(steadyNarrowBrushSamples(samples, 4, .5)).toBe(samples);
  expect(steadyNarrowBrushSamples(samples, 1.2, 0)).toBe(samples);
  expect(wobble(steadyNarrowBrushSamples(samples, 3, .5))).toBeGreaterThan(wobble(steady));
  // No sample moves farther than pointer jitter, so small loops survive.
  steady.forEach((p, i) => expect(Math.hypot(p.x - samples[i].x, p.y - samples[i].y)).toBeLessThanOrEqual(1.5 + 1e-9));
  const loop = Array.from({ length: 41 }, (_, i) => ({ x: 6 * Math.cos(i / 40 * 4 * Math.PI), y: 6 * Math.sin(i / 40 * 4 * Math.PI) }));
  const radii = steadyNarrowBrushSamples(loop, 1.2, .5).slice(5, -5).map(p => Math.hypot(p.x, p.y));
  expect(Math.min(...radii)).toBeGreaterThan(4.4);
  for (const invalid of [-1, NaN]) expect(() => steadyNarrowBrushSamples(samples, invalid, .5)).toThrow();
});

it('smooths a thin canvas-sized Brush drawn zoomed far out', () => {
  // A 24-unit brush drawn at 5% is 1.2 view pixels wide.
  const [paint] = prepareBrushPaint([], brushRequest(drawn('brush', 1 / 20, 1.2), 1 / 20)).shapes;
  const [unscaled] = prepareBrushPaint([], brushRequest(drawn('brush', 1 / 20, 1.2))).shapes;
  expect(anchors(paint)).toBeLessThan(anchors(unscaled) / 3);
});
