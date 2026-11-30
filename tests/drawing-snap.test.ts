import { describe, expect, it } from 'vitest';
import type { Point, Vector } from '../packages/document/src';
import type { Cubic } from '../packages/geometry/src/curve-fit';
import { splitCubic } from '../packages/geometry/src/curve-fit';
import { cubicTangencies } from '../packages/geometry/src/curve-snap';
import {
  indexDrawingSnapTargets, nearestOnCubic, nearestOnSegment, segmentCrossing,
} from '../packages/geometry/src/drawing-snap';

const p = (x: number, y: number): Point => ({ x, y });
const line = (id: string, a: Point, b: Point, extra: Partial<Vector> = {}): Vector => ({
  id, kind: 'line', x: 0, y: 0, width: 0, height: 0, rotation: 0, fill: '#000000', stroke: '#000000',
  strokeWidth: 2, fillEnabled: false, points: [a, b], ...extra,
});
const curve: Vector = {
  id: 'curve', kind: 'bezier', x: 100, y: 100, width: 160, height: 160, rotation: 0,
  fill: '#000000', stroke: '#000000', strokeWidth: 2, fillEnabled: false, points: [], nodes: [
    { x: 0, y: 0, out: { x: 160 / 3, y: 0 } }, { x: 160, y: 160, in: { x: 320 / 3, y: 160 / 3 } },
  ],
};

describe('drawing snap primitives', () => {
  it('projects onto finite segments and clamps to their ends', () => {
    expect(nearestOnSegment(p(5, 4), p(0, 0), p(10, 0))).toEqual(p(5, 0));
    expect(nearestOnSegment(p(-3, 2), p(0, 0), p(10, 0))).toEqual(p(0, 0));
    expect(nearestOnSegment(p(3, 2), p(1, 1), p(1, 1))).toEqual(p(1, 1));
  });
  it('finds crossings of finite segments only', () => {
    expect(segmentCrossing(p(0, 0), p(10, 10), p(0, 10), p(10, 0))).toEqual(p(5, 5));
    expect(segmentCrossing(p(0, 0), p(4, 4), p(0, 10), p(10, 0))).toBeUndefined();
    expect(segmentCrossing(p(0, 0), p(10, 0), p(0, 1), p(10, 1))).toBeUndefined();
  });
  it('locates the nearest point of a cubic to well below a document pixel', () => {
    const c: Cubic = [p(0, 0), p(160 / 3, 0), p(320 / 3, 160 / 3), p(160, 160)];
    for (const t of [0.1, 0.37, 0.5, 0.82]) {
      const [[, , , on]] = splitCubic(c, t);
      // Offset along the curve normal so the expected answer is the curve point.
      const h = 1e-6, [[, , , ahead]] = splitCubic(c, t + h);
      const tx = ahead.x - on.x, ty = ahead.y - on.y, length = Math.hypot(tx, ty);
      const found = nearestOnCubic(p(on.x - ty / length * 3, on.y + tx / length * 3), c);
      expect(Math.hypot(found.x - on.x, found.y - on.y)).toBeLessThan(1e-4);
    }
    expect(nearestOnCubic(p(-20, -5), c)).toEqual(p(0, 0));
  });
});

describe('indexDrawingSnapTargets', () => {
  it('prefers authored anchors over the path and ignores targets outside the radius', () => {
    const snap = indexDrawingSnapTargets([line('a', p(10, 10), p(110, 10))]);
    expect(snap(p(112, 13), 6)).toEqual({ kind: 'anchor', point: p(110, 10) });
    expect(snap(p(60, 14), 6)).toEqual({ kind: 'path', point: p(60, 10) });
    expect(snap(p(60, 14), 3)).toBeUndefined();
    expect(snap(p(60, 14), 0)).toBeUndefined();
    expect(snap(p(NaN, 14), 6)).toBeUndefined();
  });

  it('snaps to straight-line crossings that the curve index alone does not report', () => {
    const snap = indexDrawingSnapTargets([line('a', p(0, 0), p(100, 100)), line('b', p(0, 100), p(100, 0))]);
    expect(snap(p(52, 47), 6)).toEqual({ kind: 'crossing', point: p(50, 50) });
  });

  it('maps transformed anchors and curve points into document space', () => {
    const moved = { ...curve, transform: [-1, 0, 0, 1] as [number, number, number, number] };
    const snap = indexDrawingSnapTargets([moved]);
    const hit = snap(p(102, 101), 6);
    expect(hit?.kind).toBe('anchor');
    expect(hit?.point.x).toBeCloseTo(100, 10);
    expect(hit?.point.y).toBeCloseTo(100, 10);
  });

  it('lands exactly on a curve between anchors', () => {
    const snap = indexDrawingSnapTargets([curve]);
    const [[, , , on]] = splitCubic([p(100, 100), p(100 + 160 / 3, 100), p(100 + 320 / 3, 100 + 160 / 3), p(260, 260)], .5);
    const hit = snap(p(on.x + 2, on.y - 2), 6);
    expect(hit?.kind).toBe('path');
    expect(Math.hypot(hit!.point.x - on.x, hit!.point.y - on.y)).toBeLessThan(.05);
  });

  it('offers a tangent from the supplied anchor when nothing exact is nearby', () => {
    const snap = indexDrawingSnapTargets([curve]), from = p(0, 0);
    const [touch] = cubicTangencies(from, [p(100, 100), p(100 + 160 / 3, 100), p(100 + 320 / 3, 100 + 160 / 3), p(260, 260)]);
    const near = p(touch.x + 2, touch.y - 1);
    expect(snap(near, 6)?.kind).toBe('path');
    const tangent = snap(near, 6, from);
    expect(tangent?.kind).toBe('tangent');
    expect(tangent?.point.x).toBeCloseTo(touch.x, 8);
    expect(tangent?.point.y).toBeCloseTo(touch.y, 8);
  });

  it('skips Brush paint, text, hidden and strokeless open artwork', () => {
    const hidden = [
      line('brush', p(0, 0), p(100, 0), { kind: 'brush' }),
      line('hidden', p(0, 0), p(100, 0), { opacity: 0 }),
      line('bare', p(0, 0), p(100, 0), { strokeWidth: 0 }),
    ];
    expect(indexDrawingSnapTargets(hidden)(p(50, 2), 6)).toBeUndefined();
  });

  it('captures geometry at index time', () => {
    const shape = line('a', p(0, 0), p(100, 0));
    const snap = indexDrawingSnapTargets([shape]);
    shape.points[1] = p(100, 500);
    expect(snap(p(100, 3), 6)).toEqual({ kind: 'anchor', point: p(100, 0) });
  });
});

describe('snap distance preference', () => {
  it('defaults to six screen pixels and rejects values outside 1–32', async () => {
    const { normalizeEditorPreferences } = await import('../apps/editor/src/editor-preferences');
    expect(normalizeEditorPreferences({}).snapDistance).toBe(6);
    expect(normalizeEditorPreferences({ snapDistance: 14 }).snapDistance).toBe(14);
    expect(normalizeEditorPreferences({ snapDistance: 7.6 }).snapDistance).toBe(8);
    for (const snapDistance of [0, 33, NaN, '10'])
      expect(normalizeEditorPreferences({ snapDistance }).snapDistance).toBe(6);
  });
});
