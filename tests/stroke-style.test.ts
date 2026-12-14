import { describe, expect, it } from 'vitest';
import { newProject, validateProject, type Vector } from '../packages/document/src';
import { defaultStrokeStyle, STROKE_STYLE_OPTIONS, strokeStyleKinds, validStrokeStyle, type StrokeStyle } from '../packages/document/src/stroke-style';
import { paintKey } from '../packages/document/src/paint-selection';
import type { Command } from '../packages/geometry/src/drawing';
import { MAX_STROKE_MARKS, strokeParts } from '../packages/geometry/src/stroke-style';
import { paintCommands, renderData } from '../packages/stage/src/render-data';
import { encodeSvg } from '../packages/export-web/src/still-vector';
import { exportHTML } from '../packages/export-web/src';

const line = (style?: StrokeStyle, more: Partial<Vector> = {}): Vector => ({
  id: 'line', kind: 'line', x: 10, y: 20, width: 100, height: 0, rotation: 0, fill: '#000000', stroke: '#112233', strokeWidth: 4,
  points: [{ x: 0, y: 0 }, { x: 100, y: 0 }], ...(style ? { strokeStyle: style } : {}), ...more,
});
const straight: Command[] = [['M', 0, 0], ['L', 100, 0]];
const square: Command[] = [['M', 0, 0], ['L', 40, 0], ['L', 40, 40], ['L', 0, 40], ['Z']];
const subpaths = (commands: Command[] = []) => commands.filter((c) => c[0] === 'M').length;
const extent = (commands: Command[] = []) => {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const c of commands)
    for (let i = 1; i + 1 < c.length; i += 2) {
      left = Math.min(left, c[i] as number); right = Math.max(right, c[i] as number);
      top = Math.min(top, c[i + 1] as number); bottom = Math.max(bottom, c[i + 1] as number);
    }
  return { left, top, right, bottom };
};

describe('stroke style data', () => {
  it('saves every style on shapes and keeps solid lines as they were', () => {
    const project = newProject();
    for (const [kind] of strokeStyleKinds) {
      project.layers[0].keys[0].shapes = [line(defaultStrokeStyle(kind))];
      expect(validateProject(project)).toEqual(project);
      expect(JSON.parse(JSON.stringify(project)).layers[0].keys[0].shapes[0].strokeStyle).toEqual(defaultStrokeStyle(kind));
    }
    project.layers[0].keys[0].shapes = [line()];
    expect(validateProject(project)).toEqual(project);
  });

  it('accepts every listed setting and refuses anything else', () => {
    for (const kind of ['ragged', 'stipple', 'hatched'] as const)
      for (const [field, choices] of Object.entries(STROKE_STYLE_OPTIONS[kind]) as [string, readonly string[]][])
        for (const choice of choices) expect(validStrokeStyle({ ...defaultStrokeStyle(kind), [field]: choice })).toBe(true);
    const bad: unknown[] = [
      null, 'dashed', [], { kind: 'solid' }, { kind: 'dashed', dash: 6 }, { kind: 'dashed', dash: 0, gap: 6 }, { kind: 'dashed', dash: 6, gap: Infinity },
      { kind: 'dashed', dash: 6, gap: 6, extra: 1 }, { kind: 'dotted', gap: -1 }, { kind: 'dotted', gap: 1001 },
      { ...defaultStrokeStyle('ragged'), pattern: 'zigzag' }, { kind: 'stipple', dotSize: 'small' }, { ...defaultStrokeStyle('hatched'), kind: 'stipple' },
    ];
    for (const style of bad) expect(validStrokeStyle(style)).toBe(false);
    const project = newProject();
    project.layers[0].keys[0].shapes = [line({ kind: 'dashed', dash: -1, gap: 2 })];
    expect(() => validateProject(project)).toThrow(/stroke style/);
  });

  it('keeps text, brush marks and symbol instances solid', () => {
    const project = newProject();
    project.layers[0].keys[0].shapes = [{ ...line(defaultStrokeStyle('dashed')), kind: 'brush', brush: { pressure: false, minimum: 1, tilt: false, aspect: 1, angle: 0 } }];
    expect(() => validateProject(project)).toThrow(/stroke style/);
  });

  it('counts the style as part of the stroke paint', () => {
    expect(paintKey(line(), 'stroke')).not.toBe(paintKey(line(defaultStrokeStyle('dashed')), 'stroke'));
    expect(paintKey(line({ kind: 'dashed', dash: 6, gap: 6 }), 'stroke')).toBe(paintKey(line({ kind: 'dashed', gap: 6, dash: 6 }), 'stroke'));
    expect(paintKey(line({ kind: 'dashed', dash: 6, gap: 6 }), 'stroke')).not.toBe(paintKey(line({ kind: 'dashed', dash: 6, gap: 2 }), 'stroke'));
  });
});

describe('stroke style marks', () => {
  it('cuts a dashed line into dashes of the asked length', () => {
    const parts = strokeParts(straight, 4, { kind: 'dashed', dash: 10, gap: 10 })!;
    expect(parts).toMatchObject({ width: 4, cap: 'butt' });
    expect(parts.fill).toBeUndefined();
    expect(parts.stroke).toEqual([0, 20, 40, 60, 80].flatMap((x) => [['M', x, 0], ['L', x + 10, 0]]));
  });

  it('follows corners and curves inside a dash', () => {
    const corner = strokeParts([['M', 0, 0], ['L', 10, 0], ['L', 10, 10]], 2, { kind: 'dashed', dash: 15, gap: 100 })!;
    expect(corner.stroke).toEqual([['M', 0, 0], ['L', 10, 0], ['L', 10, 5]]);
    const curve = strokeParts([['M', 0, 0], ['C', 0, 50, 100, 50, 100, 0]], 2, { kind: 'dashed', dash: 8, gap: 4 })!;
    expect(subpaths(curve.stroke)).toBeGreaterThan(8);
    expect(extent(curve.stroke).bottom).toBeCloseTo(37.5, 0);
  });

  it('spaces dots evenly, the width of the line across', () => {
    const parts = strokeParts(straight, 4, { kind: 'dotted', gap: 6 })!;
    expect(parts.stroke).toBeUndefined();
    const starts = parts.fill!.filter((c) => c[0] === 'M').map((c) => c[1] as number);
    expect(starts).toHaveLength(10);
    // Each dot is a circle of radius 2; its path starts at the right-hand side.
    expect(starts[0]).toBeCloseTo(2);
    expect(starts[9]).toBeCloseTo(102);
    expect(starts[1] - starts[0]).toBeCloseTo(100 / 9);
    expect(extent(parts.fill)).toMatchObject({ top: -2, bottom: 2 });
    // A closed outline has no doubled dot where it meets itself.
    expect(subpaths(strokeParts(square, 4, { kind: 'dotted', gap: 6 })!.fill)).toBe(16);
  });

  it('draws ragged, stipple and hatched lines within reach of the solid stroke', () => {
    for (const style of [defaultStrokeStyle('ragged'), defaultStrokeStyle('stipple'), defaultStrokeStyle('hatched'),
      { ...defaultStrokeStyle('ragged'), pattern: 'solid', waveHeight: 'wild' }, { ...defaultStrokeStyle('ragged'), pattern: 'random-triple-dotted' },
      { ...defaultStrokeStyle('hatched'), jiggle: 'wild', rotate: 'free', curve: 'very-curved', length: 'random' }] as StrokeStyle[]) {
      const parts = strokeParts(straight, 6, style)!;
      const marks = [...(parts.stroke ?? []), ...(parts.fill ?? [])];
      expect(marks.length).toBeGreaterThan(8);
      const box = extent(marks);
      // Paint bounds allow twice the stroke width around the outline.
      expect(box.top).toBeGreaterThanOrEqual(-12);
      expect(box.bottom).toBeLessThanOrEqual(12);
      expect(box.left).toBeGreaterThanOrEqual(-12);
      expect(box.right).toBeLessThanOrEqual(112);
      expect(marks.flat().every((n) => typeof n === 'string' || Number.isFinite(n))).toBe(true);
    }
  });

  it('gives the same marks every time, and different marks for different settings', () => {
    const style = defaultStrokeStyle('stipple');
    expect(strokeParts(straight, 6, style)).toEqual(strokeParts(straight, 6, style));
    expect(strokeParts(straight, 6, style)).not.toEqual(strokeParts(straight, 6, { ...style, density: 'very-dense' } as StrokeStyle));
    const hatched = defaultStrokeStyle('hatched');
    expect(strokeParts(straight, 6, hatched)!.width).toBe(0.5);
    expect(strokeParts(straight, 6, { ...hatched, thickness: 'thick' } as StrokeStyle)!.width).toBe(2.5);
    // A flat ragged line with the solid pattern is the outline itself.
    expect(extent(strokeParts(straight, 6, { kind: 'ragged', pattern: 'solid', waveHeight: 'flat', waveLength: 'long' })!.stroke)).toEqual({ left: 0, top: 0, right: 100, bottom: 0 });
  });

  it('falls back to a solid line when the marks would be too many', () => {
    const long: Command[] = [['M', 0, 0], ['L', MAX_STROKE_MARKS * 2 + 10, 0]];
    expect(strokeParts(long, 1, { kind: 'dashed', dash: 1, gap: 1 })).toBeUndefined();
    expect(strokeParts([['M', 0, 0], ['L', MAX_STROKE_MARKS * 2 - 10, 0]], 1, { kind: 'dashed', dash: 1, gap: 1 })).toBeDefined();
    expect(strokeParts([['M', 5, 5]], 2, { kind: 'dashed', dash: 1, gap: 1 })).toBeUndefined();
    expect(strokeParts([], 2, defaultStrokeStyle('stipple'))).toBeUndefined();
  });
});

describe('painting styled lines', () => {
  function recorder() {
    const calls: unknown[][] = [];
    const state: Record<string, unknown> = { globalAlpha: 1 };
    const ctx = new Proxy(state, {
      get(target, key: string) {
        if (key in target) return target[key];
        return (...args: unknown[]) => { calls.push([key, ...args]); };
      },
      set(target, key: string, value) { target[key] = value; calls.push(['=' + key, value]); return true; },
    }) as unknown as CanvasRenderingContext2D;
    return { ctx, calls };
  }
  const layout = () => [] as string[];

  it('compiles marks only for styled lines with a stroke', () => {
    expect(renderData(line()).strokeParts).toBeUndefined();
    expect(renderData(line(defaultStrokeStyle('dashed'), { strokeWidth: 0 })).strokeParts).toBeUndefined();
    expect(renderData(line(defaultStrokeStyle('dashed'))).strokeParts).toMatchObject({ cap: 'butt', width: 4 });
  });

  it('recompiles when the style or the geometry changes in place', () => {
    const shape = line({ kind: 'dashed', dash: 10, gap: 10 });
    const first = renderData(shape).strokeParts;
    expect(renderData(shape).strokeParts).toBe(first);
    shape.strokeStyle = { kind: 'dashed', dash: 20, gap: 10 };
    expect(subpaths(renderData(shape).strokeParts!.stroke)).toBe(4);
    delete shape.strokeStyle;
    expect(renderData(shape).strokeParts).toBeUndefined();
  });

  it('strokes dashes with the stroke paint in place of the solid outline', () => {
    const { ctx, calls } = recorder();
    paintCommands(ctx, renderData(line({ kind: 'dashed', dash: 10, gap: 10 })), layout);
    const strokes = calls.filter((c) => c[0] === 'stroke');
    expect(strokes).toHaveLength(1);
    // The outline is traced once for the fill test, then the five dashes are traced and stroked.
    expect(calls.filter((c) => c[0] === 'moveTo')).toHaveLength(1 + 5);
    expect(calls).toContainEqual(['=lineCap', 'butt']);
    expect(calls.filter((c) => c[0] === 'fill')).toHaveLength(0);
  });

  it('fills dots with the stroke paint and leaves the shape fill alone', () => {
    const { ctx, calls } = recorder();
    const shape: Vector = { ...line({ kind: 'dotted', gap: 6 }), kind: 'rectangle', width: 40, height: 40, points: [], fill: '#00ff00' };
    paintCommands(ctx, renderData(shape), layout);
    expect(calls.filter((c) => c[0] === 'stroke')).toHaveLength(0);
    const fills = calls.map((c, i) => [c, i] as const).filter(([c]) => c[0] === 'fill');
    expect(fills).toHaveLength(2);
    const paints = calls.filter((c) => c[0] === '=fillStyle').map((c) => c[1]);
    expect(paints).toEqual(['#00ff00', '#112233']);
  });

  it('writes styled lines to SVG as marks', () => {
    const svg = encodeSvg({ width: 200, height: 100, background: '#ffffff', assets: [] } as never,
      [{ visible: true, items: [line({ kind: 'dashed', dash: 10, gap: 10 })] }] as never, true, {} as CanvasRenderingContext2D);
    expect(svg).toContain('stroke-linecap="butt"');
    expect(svg).toContain('M0 0 L10 0 M20 0 L30 0');
    const dotted = encodeSvg({ width: 200, height: 100, background: '#ffffff', assets: [] } as never,
      [{ visible: true, items: [line({ kind: 'dotted', gap: 6 })] }] as never, true, {} as CanvasRenderingContext2D);
    expect(dotted).toMatch(/fill="rgb\(17,\s?34,\s?51\)"|fill="#112233"/);
  });

  it('carries the marks into HTML exports, rounded like other paint', () => {
    const project = newProject();
    project.layers[0].keys[0].shapes = [line({ kind: 'dashed', dash: 10.123456, gap: 10 })];
    const html = exportHTML(project);
    expect(html).toContain('"strokeParts":{"stroke":[["M",0,0],["L",10.12');
    expect(html).not.toContain('10.123456,0],["M"');
  });
});
