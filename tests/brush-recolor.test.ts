import { describe, it, expect } from 'vitest';
import { id, clone, paintDifference, shadePaint, type Vector } from '../packages/document/src';
import { brushPaint } from '../packages/geometry/src/brush-paint';
import { recolorPaint, recolorPlacements } from '../packages/geometry/src/brush-recolor';
import { commitBrushPaint, prepareBrushPaint } from '../packages/geometry/src/brush-commit';
import { hit } from '../packages/geometry/src';

const box = (x: number, fill: string, extra: Partial<Vector> = {}): Vector => ({
  id: id(), kind: 'rectangle', x, y: 0, width: 100, height: 100, rotation: 0,
  fill, stroke: '#000000', strokeWidth: 0, points: [], ...extra,
});
/** A level stroke 30 wide across x = 20..320 at y = 50. */
const brush = (fill = '#00ff00'): Vector => ({
  ...box(20, fill), kind: 'brush', y: 50, strokeWidth: 30,
  points: [{ x: 0, y: 0, pressure: 1 }, { x: 300, y: 0, pressure: 1 }],
  brush: { pressure: false, minimum: 0.1, aspect: 1, tilt: false, angle: 0 },
});
const at = (shapes: Vector[], x: number, y = 50) => shapes.filter((s) => hit(s, { x, y }, 0));

describe('paint colors', () => {
  it('shades toward white and black and keeps alpha', () => {
    expect(shadePaint('#804020', 0)).toBe('#804020');
    expect(shadePaint('#804020', -0.5)).toBe('#402010');
    expect(shadePaint('#000000', 0.5)).toBe('#808080');
    expect(shadePaint('#80402080', 1)).toBe('#ffffff80');
  });
  it('measures the largest channel difference from 0 to 100', () => {
    expect(paintDifference('#ff0000', '#ff0000')).toBe(0);
    expect(paintDifference('#000000', '#ffffff')).toBe(100);
    expect(paintDifference('#ff0000', '#f50000')).toBeCloseTo(10 / 2.55);
    expect(paintDifference('#ff0000', '#ff000000')).toBe(100);
  });
});

describe('recoloring brush paint', () => {
  it('replaces only the chosen color and leaves empty space alone', () => {
    const shapes = [box(0, '#ff0000'), box(110, '#0000ff'), box(220, '#ff0000')], before = clone(shapes);
    const out = brushPaint(shapes, brush(), 'recolor', [], undefined, { target: '#ff0000' });
    expect(at(out, 50).map((s) => s.fill)).toEqual(['#00ff00']);
    expect(at(out, 250).map((s) => s.fill)).toEqual(['#00ff00']);
    expect(at(out, 160)).toEqual([]);
    expect(at(out, 105)).toEqual([]);
    expect(at(out, 50, 20)).toEqual([]);
    expect(new Set(out.map((s) => s.id)).size).toBe(out.length);
    expect(shapes).toEqual(before);
  });
  it('widens the match with tolerance', () => {
    const shapes = [box(0, '#ff0000'), box(110, '#f00a0a')];
    const paint = (tolerance: number) => recolorPaint(shapes, brush(), [brush()], { target: '#ff0000', tolerance });
    expect(at(paint(0), 160)).toEqual([]);
    expect(at(paint(5), 160)).toEqual([]);
    expect(at(paint(6), 160).map((s) => s.fill)).toEqual(['#00ff00']);
    expect(at(paint(100), 50)).toHaveLength(1);
  });
  it('paints over every fill without a chosen color, except fills already that color', () => {
    const shapes = [box(0, '#ff0000'), box(110, '#00ff00'), box(220, '#0000ff')];
    const out = recolorPaint(shapes, brush(), [brush()], {});
    expect(at(out, 50)).toHaveLength(1);
    expect(at(out, 160)).toEqual([]);
    expect(at(out, 250)).toHaveLength(1);
  });
  it('goes by the fill on top where fills overlap', () => {
    const shapes = [box(0, '#ff0000', { width: 300 }), box(110, '#0000ff')];
    const out = recolorPaint(shapes, brush(), [brush()], { target: '#ff0000' });
    expect(at(out, 50)).toHaveLength(1);
    expect(at(out, 160)).toEqual([]);
    expect(at(out, 250)).toHaveLength(1);
  });
  it('shades each fill from its own color', () => {
    const shapes = [box(0, '#804020'), box(110, '#204080', { opacity: 0.5 }), box(220, '#000000')];
    const out = recolorPaint(shapes, brush('#00000080'), [brush('#00000080')], { shade: -0.5 });
    expect(at(out, 50).map((s) => [s.fill, s.opacity])).toEqual([['#402010', undefined]]);
    expect(at(out, 160).map((s) => [s.fill, s.opacity])).toEqual([['#102040', 0.5]]);
    // Black cannot get darker.
    expect(at(out, 250)).toEqual([]);
    const lighter = recolorPaint(shapes, brush(), [brush()], { shade: 0.5, target: '#000000' });
    expect(lighter.map((s) => s.fill)).toEqual(['#808080']);
  });
  it('reads a fill through its brightness and skips gradients', () => {
    const gradient = { type: 'linear', stops: [{ offset: 0, color: '#ff0000' }, { offset: 1, color: '#0000ff' }] };
    const shapes = [box(0, '#804020', { paintBrightness: -0.5 }),
      box(110, '#402010', { gradient } as unknown as Partial<Vector>)];
    const out = recolorPaint(shapes, brush(), [brush()], { target: '#402010' });
    expect(at(out, 50)).toHaveLength(1);
    expect(at(out, 160)).toEqual([]);
  });
  it('keeps lines over the new paint', () => {
    const shapes = [box(0, '#ff0000', { strokeWidth: 8 })];
    const out = recolorPaint(shapes, brush(), [brush()], { target: '#ff0000' });
    expect(at(out, 50)).toHaveLength(1);
    expect(at(out, 98)).toEqual([]);
  });
  it('rejects invalid settings', () => {
    expect(() => brushPaint([], brush(), 'recolor')).toThrow();
    expect(() => recolorPaint([], brush(), [brush()], { target: 'red' })).toThrow();
    expect(() => recolorPaint([], brush(), [brush()], { tolerance: 101 })).toThrow();
    expect(() => recolorPaint([], brush(), [brush()], { shade: 2 })).toThrow();
  });
});

describe('recoloring brush commit', () => {
  const merged = (fill: string, x: number, width = 100): Vector => {
    const [paint] = commitBrushPaint([], {
      brush: { ...brush(fill), x, y: 50, strokeWidth: 100, points: [{ x: 0, y: 0, pressure: 1 }, { x: width, y: 0, pressure: 1 }] },
      amount: 0, merge: true, mode: 'normal', selected: [], at: 0,
    });
    return paint;
  };
  it('merges the replacement into the drawing', () => {
    const shapes = [merged('#ff0000', 0), merged('#0000ff', 300)];
    const out = commitBrushPaint(shapes, {
      brush: { ...brush(), x: -20, points: [{ x: 0, y: 0, pressure: 1 }, { x: 500, y: 0, pressure: 1 }] },
      amount: 0, merge: true, mode: 'recolor', recolor: { target: '#ff0000' }, selected: [], at: shapes.length,
    });
    expect(at(out, 50).map((s) => s.fill)).toEqual(['#00ff00']);
    expect(at(out, 50, 10).map((s) => s.fill)).toEqual(['#ff0000']);
    expect(at(out, 350).map((s) => s.fill)).toEqual(['#0000ff']);
    expect(at(out, 200)).toEqual([]);
  });
  it('paints even when all the new paint joins paint already in that color', () => {
    // The green blob lies over the right of the red one; the stroke turns red into that green.
    const red = merged('#ff0000', 0);
    const shapes = commitBrushPaint([red], {
      brush: { ...brush('#00ff00'), x: 150, y: 50, strokeWidth: 100, points: [{ x: 0, y: 0, pressure: 1 }, { x: 100, y: 0, pressure: 1 }] },
      amount: 0, merge: true, mode: 'normal', selected: [], at: 1,
    });
    expect(at(shapes, 50).map((s) => s.fill)).toEqual(['#ff0000']);
    const out = commitBrushPaint(shapes, {
      brush: { ...brush(), x: -20, points: [{ x: 0, y: 0, pressure: 1 }, { x: 500, y: 0, pressure: 1 }] },
      amount: 0, merge: true, mode: 'recolor', recolor: { target: '#ff0000' }, selected: [], at: shapes.length,
    });
    expect(at(out, 50).map((s) => s.fill)).toEqual(['#00ff00']);
    expect(at(out, 50, 10).map((s) => s.fill)).toEqual(['#ff0000']);
    expect(out.filter((s) => s.fill === '#00ff00')).toHaveLength(1);
  });
  it('shades two colors in one stroke', () => {
    const shapes = [merged('#804020', 0), merged('#204080', 300)];
    const out = commitBrushPaint(shapes, {
      brush: { ...brush('#00000040'), x: -20, points: [{ x: 0, y: 0, pressure: 1 }, { x: 500, y: 0, pressure: 1 }] },
      amount: 0, merge: true, mode: 'recolor', recolor: { shade: -0.5 }, selected: [], at: shapes.length,
    });
    expect(at(out, 50).map((s) => s.fill)).toEqual(['#402010']);
    expect(at(out, 350).map((s) => s.fill)).toEqual(['#102040']);
    expect(at(out, 50, 10).map((s) => s.fill)).toEqual(['#804020']);
    expect(at(out, 200)).toEqual([]);
  });
  it('cuts the new paint along the curves of the fill, without leftover slivers', () => {
    const dabs = (fill: string, x: number, y: number, width: number, length: number): Vector => ({
      ...brush(fill), x, y, strokeWidth: width,
      points: Array.from({ length: 7 }, (_, i) => ({ x: length * i / 6, y: 0, pressure: 1 })),
    });
    const shapes = commitBrushPaint([], { brush: dabs('#ff8000', 80, 100, 40, 60), amount: 0.5, optimize: true,
      merge: true, mode: 'normal', selected: [], at: 0, viewScale: 1 });
    expect(shapes).toHaveLength(1);
    const out = commitBrushPaint(shapes, { brush: dabs('#00aa00', 20, 95, 10, 360), amount: 0.5, optimize: true,
      merge: true, mode: 'recolor', recolor: { target: '#ff8000' }, selected: [], at: 1, viewScale: 1 });
    // The band's two remaining parts and the stripe between them, and nothing else.
    expect(out.map((s) => s.fill).sort()).toEqual(['#00aa00', '#ff8000', '#ff8000']);
    const stripe = out.find((s) => s.fill === '#00aa00')!;
    // Its ends are the band's round ends: curves, not chords.
    expect(stripe.contours![0].some((node) => node.in || node.out)).toBe(true);
    expect(stripe.width).toBeGreaterThan(99);
    expect(stripe.width).toBeLessThan(101);
  });
  it('puts new paint right above the object it changes, only where that object shows', () => {
    const shapes = [box(0, '#ff0000', { width: 300 }), box(110, '#0000ff')];
    const stroke = { ...brush(), id: 'stroke' };
    const out = commitBrushPaint(shapes, {
      brush: stroke, amount: 0, merge: false, mode: 'recolor', recolor: { target: '#ff0000' }, selected: [], at: 2,
    });
    // Only where the red shows: a piece on each side of the blue object, none hidden under it.
    expect(out.map((s) => s.fill)).toEqual(['#ff0000', '#00ff00', '#00ff00', '#0000ff']);
    expect(out[0]).toEqual(shapes[0]);
    expect(out[3]).toEqual(shapes[1]);
    expect(out[1].drawingMode).toBeUndefined();
    expect(out[1].id).toBe('stroke');
    expect(at(out, 50).map((s) => s.fill)).toEqual(['#ff0000', '#00ff00']);
    expect(at(out, 160).map((s) => s.fill)).toEqual(['#ff0000', '#0000ff']);
    expect(at(out, 250).map((s) => s.fill)).toEqual(['#ff0000', '#00ff00']);
    expect(at(out, 50, 10).map((s) => s.fill)).toEqual(['#ff0000']);
  });
  it('keeps the outline of an outlined object over the new paint', () => {
    const shapes = [box(0, '#ff0000', { strokeWidth: 8 })];
    const [placement] = recolorPlacements(shapes, undefined, brush(), [brush()], { target: '#ff0000' }, false);
    expect(placement.above).toBe(0);
    expect(at(placement.pieces, 50)).toHaveLength(1);
    expect(at(placement.pieces, 98)).toEqual([]);
  });
  it('only changes the artwork it may', () => {
    const shapes = [box(0, '#ff0000'), box(110, '#ff0000')];
    const placements = recolorPlacements(shapes, new Set([shapes[1].id]), brush(), [brush()], {}, false);
    expect(placements.map((placement) => placement.above)).toEqual([1]);
  });
  it('hands back the shapes a stroke leaves alone by reference, so only changed ones are copied', () => {
    const shapes = [merged('#ff0000', 0), merged('#0000ff', 300), merged('#ff0000', 600)];
    const request = {
      brush: { ...brush(), x: -20, points: [{ x: 0, y: 0, pressure: 1 }, { x: 200, y: 0, pressure: 1 }] },
      amount: 0, merge: true, mode: 'recolor' as const, recolor: { target: '#ff0000' }, selected: [], at: shapes.length,
    };
    const out = prepareBrushPaint(shapes, request, undefined, undefined, true);
    // The first band is rebuilt around the new paint; the other two come back as they are.
    expect(out.unchangedRoots!.map((root) => root.input)).toEqual([1, 2]);
    for (const { input, output } of out.unchangedRoots!) expect(out.shapes[output]).toEqual(shapes[input]);
    expect(prepareBrushPaint(shapes, request).unchangedRoots).toBeUndefined();
    // Nothing to change: every shape comes back by reference.
    const none = prepareBrushPaint(shapes, { ...request, recolor: { target: '#123456' } }, undefined, undefined, true);
    expect(none.unchangedRoots).toEqual([0, 1, 2].map((i) => ({ input: i, output: i })));
    // Separate objects all stay; the new paint sits between them.
    const objects = prepareBrushPaint(shapes, { ...request, merge: false }, undefined, undefined, true);
    expect(objects.shapes.map((s) => s.fill)).toEqual(['#ff0000', '#00ff00', '#0000ff', '#ff0000']);
    expect(objects.unchangedRoots).toEqual([{ input: 0, output: 0 }, { input: 1, output: 2 }, { input: 2, output: 3 }]);
  });
  it('shades touching curved fills without leaving slivers between them', () => {
    const colors = ['#ff8000', '#3b82f6', '#16a34a', '#e11d48', '#a855f7'];
    const dabs = (fill: string, x: number, y: number, width: number, points: { x: number; y: number }[]): Vector => ({
      ...brush(fill), x, y, strokeWidth: width, points: points.map((point) => ({ ...point, pressure: 1 })),
    });
    // A grid of overlapping round blobs, 40 apart.
    let shapes: Vector[] = [];
    for (let i = 0; i < 24; i++)
      shapes = commitBrushPaint(shapes, {
        brush: dabs(colors[(i * 7 + Math.floor(i / 8)) % 5], 12 + (i % 8) * 40, 20 + Math.floor(i / 8) * 40, 42,
          Array.from({ length: 6 }, (_, k) => ({ x: 16 * k / 5, y: Math.sin(k + i) * 2 }))),
        amount: 0.5, optimize: true, merge: true, mode: 'normal', selected: [], at: shapes.length, viewScale: 1,
      });
    const out = commitBrushPaint(shapes, {
      brush: dabs('#00000033', 10, 60, 30, Array.from({ length: 13 }, (_, k) => ({ x: 300 * k / 12, y: 10 * Math.sin(k / 2) }))),
      amount: 0.5, optimize: true, merge: true, mode: 'recolor', recolor: { shade: -0.2 }, selected: [], at: shapes.length,
      viewScale: 1,
    });
    const shaded = out.filter((s) => !colors.includes(s.fill));
    expect(shaded.length).toBeGreaterThanOrEqual(8);
    expect(out.filter((s) => s.width * s.height < 4)).toEqual([]);
    // Simplify and Optimize still hold: the new paint and the fills it cut keep their curves.
    expect(out.filter((s) => !s.contours!.some((ring) => ring.some((node) => node.in || node.out)))).toEqual([]);
    const anchors = (list: Vector[]) => list.reduce((n, s) => n + s.contours!.reduce((m, ring) => m + ring.length, 0), 0);
    expect(anchors(out)).toBeLessThan(anchors(shapes) + 12 * shaded.length);
    // Each blob the stroke crosses is at most its shaded part and what is left above and below.
    expect(out.length).toBeLessThanOrEqual(shapes.length + 3 * shaded.length);
  });
  it('keeps new paint above its fill, unmerged, when the merge cannot take it', () => {
    // A blurred fill is not paint the planar map merges.
    const shapes = [{ ...merged('#ff0000', 0), blurRadius: 2 }];
    const out = prepareBrushPaint(shapes, {
      brush: brush(), amount: 0, merge: true, mode: 'recolor', recolor: { target: '#ff0000' }, selected: [], at: 1,
    }, undefined, undefined, true);
    expect(out.shapes.map((s) => s.fill)).toEqual(['#ff0000', '#00ff00']);
    expect(out.shapes[0]).toEqual(shapes[0]);
  });
  it('leaves the drawing as it was when nothing matches', () => {
    const shapes = [merged('#ff0000', 0)];
    const out = commitBrushPaint(shapes, {
      brush: brush(), amount: 0, merge: true, mode: 'recolor', recolor: { target: '#123456' }, selected: [], at: 1,
    });
    expect(out).toEqual(shapes);
  });

  describe('reading the layers under its own', () => {
    const stroke = (fill = '#00ff00') => ({ ...brush(fill), x: -20, id: 'stroke',
      points: [{ x: 0, y: 0, pressure: 1 }, { x: 500, y: 0, pressure: 1 }] });
    it('puts the new paint for a lower layer on its own layer, which may be empty', () => {
      const under = [merged('#ff0000', 0), merged('#0000ff', 300)], before = clone(under);
      const out = commitBrushPaint([], {
        brush: stroke(), amount: 0, merge: true, mode: 'recolor', recolor: { target: '#ff0000' }, under, selected: [], at: 0,
      });
      expect(under).toEqual(before);
      expect(out.map((s) => s.fill)).toEqual(['#00ff00']);
      expect(out[0].drawingMode).toBe('merge');
      expect(at(out, 50)).toHaveLength(1);
      // Only inside the red fill and the stroke: not above it, beside it or over the blue.
      expect(at(out, 50, 10)).toEqual([]);
      expect(at(out, 200)).toEqual([]);
      expect(at(out, 350)).toEqual([]);
    });
    it('shades each lower fill in its own color', () => {
      const under = [merged('#804020', 0), merged('#204080', 300)];
      const out = commitBrushPaint([], {
        brush: stroke('#00000040'), amount: 0, merge: true, mode: 'recolor', recolor: { shade: -0.5 }, under, selected: [], at: 0,
      });
      expect(at(out, 50).map((s) => s.fill)).toEqual(['#402010']);
      expect(at(out, 350).map((s) => s.fill)).toEqual(['#102040']);
      expect(at(out, 200)).toEqual([]);
    });
    it('reads what shows: the layer\'s own paint covers the layers under it, and merges with the new paint', () => {
      const under = [merged('#ff0000', 0, 400)];
      const shapes = [merged('#0000ff', 150)];
      const out = commitBrushPaint(shapes, {
        brush: stroke(), amount: 0, merge: true, mode: 'recolor', recolor: {}, under, selected: [], at: 1,
      });
      // Green over the red on both sides and over the blue between: one joined band on this layer.
      expect(at(out, 50).map((s) => s.fill)).toEqual(['#00ff00']);
      expect(at(out, 200).map((s) => s.fill)).toEqual(['#00ff00']);
      expect(at(out, 350).map((s) => s.fill)).toEqual(['#00ff00']);
      expect(out.filter((s) => s.fill === '#00ff00')).toHaveLength(1);
      // The blue is still there above and below the band; the red was never on this layer.
      expect(at(out, 200, 10).map((s) => s.fill)).toEqual(['#0000ff']);
      expect(out.some((s) => s.fill === '#ff0000')).toBe(false);
      // With a chosen color, the blue is left alone and hides the red under it.
      const only = commitBrushPaint(shapes, {
        brush: stroke(), amount: 0, merge: true, mode: 'recolor', recolor: { target: '#ff0000' }, under, selected: [], at: 1,
      });
      expect(at(only, 50).map((s) => s.fill)).toEqual(['#00ff00']);
      expect(at(only, 200).map((s) => s.fill)).toEqual(['#0000ff']);
      expect(at(only, 350).map((s) => s.fill)).toEqual(['#00ff00']);
    });
    it('keeps the lines of the layers under it clear', () => {
      const under = [box(0, '#ff0000', { strokeWidth: 8 })];
      const out = commitBrushPaint([], {
        brush: stroke(), amount: 0, merge: true, mode: 'recolor', recolor: { target: '#ff0000' }, under, selected: [], at: 0,
      });
      expect(at(out, 50)).toHaveLength(1);
      expect(at(out, 98)).toEqual([]);
      expect(at(out, 2)).toEqual([]);
    });
    it('goes under the objects of its own layer outside Merge Drawing', () => {
      const under = [box(0, '#ff0000', { width: 300 })];
      const shapes = [box(110, '#0000ff')];
      const out = commitBrushPaint(shapes, {
        brush: stroke(), amount: 0, merge: false, mode: 'recolor', recolor: { target: '#ff0000' }, under, selected: [], at: 1,
      });
      expect(out.map((s) => s.fill)).toEqual(['#00ff00', '#00ff00', '#0000ff']);
      expect(out[2]).toEqual(shapes[0]);
      expect(out[0].drawingMode).toBeUndefined();
      expect(at(out, 160).map((s) => s.fill)).toEqual(['#0000ff']);
    });
    it('leaves the layer as it was when nothing under the stroke matches', () => {
      const shapes = [merged('#0000ff', 150)];
      const out = prepareBrushPaint(shapes, {
        brush: stroke(), amount: 0, merge: true, mode: 'recolor', recolor: { target: '#ff0000' }, under: [merged('#123456', 0)], selected: [], at: 1,
      }, undefined, undefined, true);
      expect(out.shapes).toEqual(shapes);
      expect(out.unchangedRoots).toEqual([{ input: 0, output: 0 }]);
    });
  });
});
