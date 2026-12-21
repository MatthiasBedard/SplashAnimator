import { expect, it } from 'vitest';
import type { Vector } from '../packages/document/src';
import { commitBrushPaint } from '../packages/geometry/src/brush-commit';
import { preparePencilDrawing } from '../packages/geometry/src/pencil-drawing';

// Circles drawn over each other, drifting sideways: one long stroke that crosses itself
// hundreds of times, with a little hand jitter.
const circles = (kind: 'brush' | 'path', loops: number): Vector => ({
  id: kind, kind, x: 0, y: 0, width: 0, height: 0, rotation: 0, fill: '#000000', stroke: '#000000',
  strokeWidth: kind === 'brush' ? 10 : 2,
  points: Array.from({ length: loops * 120 }, (_, i) => {
    const angle = i / 120 * Math.PI * 2;
    return {
      x: 300 + Math.cos(angle) * 150 + i * 0.4 + Math.sin(i * 1.7) * 0.6,
      y: 300 + Math.sin(angle) * 150 + Math.cos(i * 2.3) * 0.6,
      pressure: 1,
    };
  }),
});
const brushAnchors = (loops: number, amount: number, optimize: boolean) =>
  commitBrushPaint([], { brush: circles('brush', loops), amount, optimize, merge: true, mode: 'normal', selected: [], at: 0, viewScale: 1 })
    .reduce((n, s) => n + (s.contours?.reduce((m, ring) => m + ring.length, 0) ?? 0), 0);
const pencilAnchors = (loops: number, smoothing: number, optimize: boolean) => {
  const { shape } = preparePencilDrawing([], { stroke: circles('path', loops), mode: 'smooth', merge: false, smoothing, optimize, viewScale: 1 });
  return shape.nodes?.length ?? shape.points.length;
};

it('Brush Optimize still applies when one ring of a long self-crossing stroke cannot be fitted', () => {
  expect(brushAnchors(16, 0.5, true)).toBeLessThan(brushAnchors(16, 0.5, false) * 0.8);
}, 60_000);

it('Brush Simplify applies to a stroke too large for the joint outline fit', () => {
  expect(brushAnchors(128, 0.5, false)).toBeLessThan(brushAnchors(128, 0, false) / 3);
}, 60_000);

it('Pencil Simplify and Optimize apply at any length', () => {
  const perLoop = pencilAnchors(8, 50, false) / 8;
  for (const loops of [32, 128]) {
    expect(pencilAnchors(loops, 50, false) / loops).toBeLessThan(perLoop * 1.5);
    expect(pencilAnchors(loops, 50, true) / loops).toBeLessThan(perLoop * 1.5);
  }
}, 60_000);

// A long pen stroke with changing pressure, drawn zoomed out. Its outline comes back from the
// nib sweep touching itself at two points, each around a tiny triangle. The contact fit took
// only one such triangle, so every one of the stroke's ~23,000 outline points was saved.
const penStroke = (): Vector => ({
  id: 'pen', kind: 'brush', x: 0, y: 0, width: 0, height: 0, rotation: 0, fill: '#552211', stroke: '#552211',
  strokeWidth: 24, brush: { pressure: true, minimum: 0.1, response: 2, aspect: 1, tilt: false, angle: 0 },
  points: Array.from({ length: 4500 }, (_, i) => ({
    x: i * 0.9, y: 150 + 40 * Math.sin(i / 60), pressure: 0.25 + 0.3 * (1 + Math.sin(i / 67)),
  })),
});

it('Brush Optimize fits a long pen stroke drawn zoomed out and keeps each tiny loop exact', () => {
  const paint = commitBrushPaint([], { brush: penStroke(), amount: 0.5, optimize: true, merge: true, mode: 'normal', selected: [], at: 0, viewScale: 0.25 });
  expect(paint).toHaveLength(1);
  const [outline, ...lobes] = paint[0].contours!;
  expect(outline.length).toBeLessThan(500);
  expect(lobes.length).toBeGreaterThan(1);
  expect(lobes.every(lobe => lobe.length === 3 && lobe.every(node => !node.in && !node.out))).toBe(true);
}, 60_000);
