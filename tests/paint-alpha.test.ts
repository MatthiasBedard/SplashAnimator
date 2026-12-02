import { expect, test } from 'vitest';
import {
  canonicalPaint, isPaintColor, mixPaint, newProject, paintAlpha, paintChannels, paintRgb,
  validateProject, withPaintAlpha, type Vector,
} from '../packages/document/src';
import { colorKeyAt } from '../packages/animation/src/motion-frames';
import { encodeEps, encodeSvg } from '../packages/export-web/src/still-vector';
import { normalizeSwatch } from '../apps/editor/src/color-swatches';

const shape: Vector = {
  id: 'art', kind: 'rectangle', x: 4, y: 6, width: 12, height: 14, rotation: 0,
  fill: '#ff000080', stroke: '#0000ff40', strokeWidth: 2, points: [],
};

test('paint colors store alpha as #RRGGBBAA and collapse opaque colors to six digits', () => {
  expect(isPaintColor('#12abef')).toBe(true);
  expect(isPaintColor('#12abef80')).toBe(true);
  expect(isPaintColor('#12abe')).toBe(false);
  expect(isPaintColor('#12abef8')).toBe(false);
  expect(paintRgb('#12abef80')).toBe('#12abef');
  expect(paintAlpha('#12abef')).toBe(1);
  expect(paintAlpha('#12abef00')).toBe(0);
  expect(paintAlpha('#12abef80')).toBeCloseTo(128 / 255);
  expect(withPaintAlpha('#12abef', 1)).toBe('#12abef');
  expect(withPaintAlpha('#12abef', 0.5)).toBe('#12abef80');
  expect(withPaintAlpha('#12abef40', 1)).toBe('#12abef');
  expect(canonicalPaint('#12ABEFFF')).toBe('#12abef');
  expect(paintChannels('#ff000080')).toEqual([255, 0, 0, 128 / 255]);
  expect(mixPaint('#ff000000', '#ff0000ff', 0.5)).toBe('#ff000080');
});

test('fill and stroke validate with alpha while stage background stays RGB', () => {
  const project = newProject();
  project.layers[0].keys[0].shapes = [shape];
  expect(() => validateProject(project)).not.toThrow();
  expect(() => validateProject({ ...project, background: '#ffffff80' })).toThrow();
  const bad = structuredClone(project);
  bad.layers[0].keys[0].shapes[0].fill = '#ff00008';
  expect(() => validateProject(bad)).toThrow();
});

test('color tweens interpolate alpha and keep opaque endpoints six digits', () => {
  const mix = (from: string, to: string, t: number) => colorKeyAt([{ offset: 0, color: from }, { offset: 1, color: to }], t);
  expect(mix('#ff0000', '#0000ff', 0.5)).toBe('#800080');
  expect(mix('#ff000000', '#ff0000', 0.5)).toBe('#ff000080');
  expect(mix('#00000000', '#ffffff00', 0.5)).toBe('#80808000');
});

test('swatches accept translucent hex and drop an opaque alpha suffix', () => {
  expect(normalizeSwatch('#AABBCC80')).toBe('#aabbcc80');
  expect(normalizeSwatch('aabbccff')).toBe('#aabbcc');
});

test('SVG writes paint alpha as fill and stroke opacity; EPS rejects translucent paint', () => {
  const project = newProject();
  const tracks = [{ id: 'artwork', visible: true, items: [{ ...shape, opacity: 0.5 }] }];
  const svg = encodeSvg(project, tracks, true, {} as CanvasRenderingContext2D);
  expect(svg).toContain('fill="#ff0000"');
  expect(svg).toContain('stroke="#0000ff"');
  expect(svg).toMatch(/fill-opacity="0\.25\d*"/);
  expect(svg).toMatch(/stroke-opacity="0\.12\d*"/);
  expect(svg).not.toContain('#ff000080');
  const opaque = [{ id: 'artwork', visible: true, items: [{ ...shape, fill: '#ff0000', stroke: '#0000ff' }] }];
  expect(() => encodeEps(project, opaque, true)).not.toThrow();
  expect(() => encodeEps(project, [{ id: 'a', visible: true, items: [{ ...shape, stroke: '#0000ff' }] }], true))
    .toThrow('opaque vector paths');
});
