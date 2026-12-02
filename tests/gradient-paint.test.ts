import { expect, test } from 'vitest';
import { newProject, validateProject, type Gradient, type Vector } from '../packages/document/src';
import { gradientPaint } from '../packages/stage/src/gradient-paint';
import { encodeSvg } from '../packages/export-web/src/still-vector';

type Recorded = { kind: string; args: number[]; stops: [number, string][] };
function recorder() {
  const made: Recorded[] = [];
  const make = (kind: string) => (...args: number[]) => {
    const record: Recorded = { kind, args, stops: [] };
    made.push(record);
    return { addColorStop: (offset: number, color: string) => record.stops.push([offset, color]) };
  };
  const ctx = { createLinearGradient: make('linear'), createRadialGradient: make('radial') };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, made };
}
const linear: Gradient = {
  kind: 'linear', from: { x: 0, y: 0 }, to: { x: 10, y: 0 },
  stops: [{ offset: 0, color: '#ff0000' }, { offset: 1, color: '#0000ff', opacity: 0.5 }],
};

test('Extend keeps the gradient between its endpoints', () => {
  const { ctx, made } = recorder();
  gradientPaint(ctx, linear, undefined, true);
  expect(made[0]).toEqual({
    kind: 'linear', args: [0, 0, 10, 0],
    stops: [[0, 'rgba(255,0,0,1)'], [1, 'rgba(0,0,255,0.5019607843137255)']],
  });
});

test('Repeat and Reflect lay cycles across the painted bounds', () => {
  const bounds = { left: -15, top: 0, right: 25, bottom: 5 };
  const repeat = recorder();
  gradientPaint(repeat.ctx, { ...linear, spread: 'repeat' }, bounds, true);
  expect(repeat.made[0].args).toEqual([-20, 0, 30, 0]);
  expect(repeat.made[0].stops.map(([o]) => o)).toEqual([0, 0.2, 0.2, 0.4, 0.4, 0.6, 0.6, 0.8, 0.8, 1]);
  expect(repeat.made[0].stops[1][1]).toBe('rgba(0,0,255,0.5019607843137255)');
  expect(repeat.made[0].stops[2][1]).toBe('rgba(255,0,0,1)');
  const reflect = recorder();
  gradientPaint(reflect.ctx, { ...linear, spread: 'reflect' }, bounds, true);
  // Cycle -2 is forward, -1 mirrored, 0 forward, 1 mirrored, 2 forward.
  const colors = reflect.made[0].stops.map(([, color]) => color.slice(0, 13));
  expect(colors).toEqual([
    'rgba(255,0,0,', 'rgba(0,0,255,', 'rgba(0,0,255,', 'rgba(255,0,0,', 'rgba(255,0,0,',
    'rgba(0,0,255,', 'rgba(0,0,255,', 'rgba(255,0,0,', 'rgba(255,0,0,', 'rgba(0,0,255,',
  ]);
});

test('stops that do not reach the ends hold their colors inside each cycle', () => {
  const { ctx, made } = recorder();
  gradientPaint(ctx, { ...linear, stops: [{ offset: 0.25, color: '#000000' }, { offset: 0.75, color: '#ffffff' }] },
    undefined, true);
  expect(made[0].stops).toEqual([
    [0, 'rgba(0,0,0,1)'], [0.25, 'rgba(0,0,0,1)'], [0.75, 'rgba(255,255,255,1)'], [1, 'rgba(255,255,255,1)'],
  ]);
});

test('linear RGB interpolates midpoints in linear light', () => {
  const { ctx, made } = recorder();
  gradientPaint(ctx, { ...linear, linearRGB: true,
    stops: [{ offset: 0, color: '#000000' }, { offset: 1, color: '#ffffff' }] }, undefined, true);
  expect(made[0].stops).toHaveLength(9);
  // Half of linear white encodes to about 188, brighter than the sRGB midpoint 128.
  expect(made[0].stops[4]).toEqual([0.5, 'rgba(188,188,188,1)']);
});

test('a radial focal point starts the gradient off center', () => {
  const { ctx, made } = recorder();
  gradientPaint(ctx, { ...linear, kind: 'radial', focal: 0.5 }, undefined, true);
  expect(made[0]).toMatchObject({ kind: 'radial', args: [5, 0, 0, 0, 0, 10] });
  const repeat = recorder();
  gradientPaint(repeat.ctx, { ...linear, kind: 'radial', focal: 0.5, spread: 'repeat' },
    { left: -10, top: -10, right: 10, bottom: 10 }, true);
  // The farthest corner is ~18 from the focal point; the shortest ray is 5 long.
  expect(repeat.made[0].args).toEqual([5, 0, 0, -15, 0, 40]);
  expect(repeat.made[0].stops).toHaveLength(8);
});

test('an untransformed linear stroke paint absorbs the gradient basis', () => {
  const { ctx, made } = recorder();
  // Rotate the gradient a quarter turn: the ramp now runs down the y axis.
  gradientPaint(ctx, { ...linear, transform: [0, 1, -1, 0] }, undefined, false);
  const [x0, y0, x1, y1] = made[0].args;
  expect([x0, y0]).toEqual([0, 0]);
  expect(x1).toBeCloseTo(0);
  expect(y1).toBeCloseTo(10);
});

test('documents validate gradient flow, linear RGB, focal points and stroke gradients', () => {
  const project = newProject();
  const shape: Vector = {
    id: 'a', kind: 'rectangle', x: 0, y: 0, width: 20, height: 20, rotation: 0, fill: '#000000',
    stroke: '#000000', strokeWidth: 4, points: [],
    gradient: { ...linear, kind: 'radial', spread: 'reflect', linearRGB: true, focal: -0.5 },
    strokeGradient: { ...linear, spread: 'repeat' },
  };
  project.layers[0].keys[0].shapes = [shape];
  expect(() => validateProject(project)).not.toThrow();
  const invalid = (patch: Partial<Vector>) => {
    const copy = structuredClone(project);
    Object.assign(copy.layers[0].keys[0].shapes[0], patch);
    return () => validateProject(copy);
  };
  expect(invalid({ gradient: { ...linear, focal: 0.5 } })).toThrow();
  expect(invalid({ gradient: { ...linear, kind: 'radial', focal: 1 } })).toThrow();
  expect(invalid({ gradient: { ...linear, spread: 'pad' as never } })).toThrow();
  expect(invalid({ strokeGradient: { ...linear, linearRGB: false as never } })).toThrow();
});

test('SVG keeps flow, color interpolation, focal point and stroke gradients editable', () => {
  const project = newProject();
  const shape: Vector = {
    id: 'a', kind: 'rectangle', x: 0, y: 0, width: 20, height: 20, rotation: 0, fill: '#000000',
    stroke: '#00000080', strokeWidth: 4, points: [],
    gradient: { ...linear, kind: 'radial', spread: 'reflect', linearRGB: true, focal: 0.5 },
    strokeGradient: { ...linear, spread: 'repeat' },
  };
  const svg = encodeSvg(project, [{ id: 't', visible: true, items: [shape] }], true, {} as CanvasRenderingContext2D);
  expect(svg).toContain('<radialGradient id="paint-1" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="10" fx="5" fy="0" spreadMethod="reflect" color-interpolation="linearRGB">');
  expect(svg).toContain('<linearGradient id="paint-2" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="10" y2="0" spreadMethod="repeat">');
  expect(svg).toContain('stroke="url(#paint-2)" stroke-opacity="1"');
});

test('motion interpolates focal points and stroke gradient colors and geometry', async () => {
  const { generateMotionFrames } = await import('../packages/animation/src/motion-frames');
  const project = newProject();
  project.duration = 10;
  project.layers[0].drawingMode = 'object';
  const base: Vector = {
    id: 'a', kind: 'rectangle', x: 0, y: 0, width: 20, height: 20, rotation: 0, fill: '#000000',
    stroke: '#000000', strokeWidth: 4, points: [],
    gradient: { ...linear, kind: 'radial', focal: -0.5 },
    strokeGradient: { ...linear, stops: [{ offset: 0, color: '#000000' }, { offset: 1, color: '#000000' }] },
  };
  const end: Vector = {
    ...structuredClone(base),
    gradient: { ...linear, kind: 'radial', focal: 0.5 },
    strokeGradient: { ...linear, to: { x: 20, y: 0 }, stops: [{ offset: 0, color: '#ffffff' }, { offset: 1, color: '#000000' }] },
  };
  project.layers[0].keys = [{ frame: 0, shapes: [base] }, { frame: 4, shapes: [end] }];
  generateMotionFrames(project, [project.layers[0].id], 0, 4, 'linear', false, true, false, undefined, false, true);
  const middle = project.layers[0].keys[2].shapes[0];
  expect(middle.gradient!.focal).toBeCloseTo(0);
  expect(middle.strokeGradient!.to.x).toBeCloseTo(15);
  expect(middle.strokeGradient!.stops[0].color).toBe('#808080');
  // A different flow cannot tween: it is not an interpolated property.
  project.layers[0].keys = [{ frame: 0, shapes: [base] }, { frame: 4, shapes: [{ ...end, strokeGradient: { ...end.strokeGradient!, spread: 'reflect' } }] }];
  expect(() => generateMotionFrames(project, [project.layers[0].id], 0, 4, 'linear', false, true, false, undefined, false, true)).toThrow('same ordered artwork');
});

test('Merge Drawing keeps stroke gradients on line pieces in place and apart from solid lines', async () => {
  const { planarMergeLayer } = await import('../packages/geometry/src/planar-merge');
  const { worldPoint } = await import('../packages/geometry/src');
  const line = (id: string, points: { x: number; y: number }[], strokeGradient?: Gradient): Vector => ({
    id, kind: 'path', x: 10, y: 20, width: 100, height: 100, rotation: 0, fill: '#ffffff', fillEnabled: false,
    stroke: '#000000', strokeWidth: 4, points, drawingMode: 'merge', ...(strokeGradient ? { strokeGradient } : {}),
  });
  const ramp: Gradient = { ...linear, from: { x: 0, y: 0 }, to: { x: 100, y: 0 } };
  const across = line('a', [{ x: 0, y: 50 }, { x: 100, y: 50 }], ramp);
  const down = line('b', [{ x: 50, y: 0 }, { x: 50, y: 100 }]);
  const merged = planarMergeLayer([across, down], new Set([1]), { all: true })!;
  expect(merged).toBeDefined();
  const graded = merged.shapes.filter(s => s.strokeGradient);
  // The gradient line is cut at the crossing; each piece keeps the stage placement of its ramp.
  expect(graded.length).toBeGreaterThanOrEqual(2);
  for (const piece of graded) {
    const start = worldPoint(piece, piece.strokeGradient!.from), end = worldPoint(piece, gradientPointOf(piece.strokeGradient!));
    expect(start.x).toBeCloseTo(10);
    expect(start.y).toBeCloseTo(20);
    expect(end.x).toBeCloseTo(110);
  }
  expect(merged.shapes.filter(s => s.fillEnabled === false && !s.strokeGradient).length).toBeGreaterThanOrEqual(2);
});
function gradientPointOf(g: Gradient) {
  const [a, b, c, d] = g.transform ?? [1, 0, 0, 1];
  const x = g.to.x - g.from.x, y = g.to.y - g.from.y;
  return { x: g.from.x + a * x + c * y, y: g.from.y + b * x + d * y };
}
