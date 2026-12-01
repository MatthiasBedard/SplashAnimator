import { expect, it } from 'vitest';
import type { Point, Vector } from '../packages/document/src';
import { lassoContains, lassoTouches, selectionOutlinePicks } from '../packages/geometry/src/lasso';
import { newProject, validateProject } from '../packages/document/src';
import { encodeSvg } from '../packages/export-web/src/still-vector';
import { paintCommands, renderData } from '../packages/stage/src/render-data';
import { textObjectProperties } from '../apps/editor/src/text-authoring';

const p = (x: number, y: number): Point => ({ x, y });
const box = (x0: number, y0: number, x1: number, y1: number) => [p(x0, y0), p(x1, y0), p(x1, y1), p(x0, y1)];
const words: Vector = { id: 't', kind: 'text', x: 100, y: 100, width: 120, height: 30, rotation: 0,
  fill: '#000000', stroke: '#000000', strokeWidth: 0, points: [],
  text: { content: 'Hello', font: 'sans-serif', size: 24, bold: false, italic: false, align: 'left' } };

it('selects text that an outline only touches, and other artwork only when enclosed', () => {
  const corner = box(50, 50, 150, 115);
  expect(lassoContains(words, corner)).toBe(false);
  expect(lassoTouches(words, corner)).toBe(true);
  expect(selectionOutlinePicks(words, corner)).toBe(true);
  expect(selectionOutlinePicks({ ...words, kind: 'rectangle', text: undefined }, corner)).toBe(false);
  // An outline wholly inside the text box, and one crossing it without corners inside.
  expect(lassoTouches(words, box(120, 105, 130, 110))).toBe(true);
  expect(lassoTouches(words, box(150, 60, 160, 200))).toBe(true);
  expect(lassoTouches(words, box(0, 0, 50, 50))).toBe(false);
  expect(lassoTouches(words, [p(0, 0), p(10, 0)])).toBe(false);
});

it('uses the rotated text box', () => {
  const turned = { ...words, rotation: 45 };
  expect(lassoTouches(turned, box(218, 98, 222, 102))).toBe(false);
});


const project = (text: Vector) => {
  const p = newProject();
  p.layers[0].keys[0].shapes = [text];
  return p;
};

it('stores an optional background and border and rejects malformed values', () => {
  expect(() => validateProject(project(words))).not.toThrow();
  const boxed = { ...words, text: { ...words.text!, background: '#ffee00', border: { color: '#0000ff', width: 2 } } };
  expect(() => validateProject(project(boxed))).not.toThrow();
  for (const text of [
    { ...words.text!, background: 'yellow' },
    { ...words.text!, border: { color: '#0000ff', width: 0 } },
    { ...words.text!, border: { color: '#0000ff', width: 101 } },
    { ...words.text!, border: { color: 'blue', width: 2 } },
  ]) expect(() => validateProject(project({ ...words, text } as Vector))).toThrow('text');
});

it('removes a cleared background or border from the text properties', () => {
  const boxed = { ...words.text!, background: '#ffee00', border: { color: '#0000ff', width: 2 } };
  const cleared = textObjectProperties(boxed, { background: undefined, border: undefined });
  expect('background' in cleared).toBe(false);
  expect('border' in cleared).toBe(false);
});

it('paints the box behind the glyphs, with the border inside the text box', () => {
  const calls: string[] = [];
  const ctx = new Proxy({}, {
    get: (_target, key) => {
      if (key === 'getTransform') return () => ({});
      if (key === 'measureText') return () => ({ width: 10, actualBoundingBoxLeft: 0, actualBoundingBoxRight: 10,
        actualBoundingBoxAscent: 10, actualBoundingBoxDescent: 2 });
      return (...args: unknown[]) => calls.push(`${String(key)}(${args.join(',')})`);
    },
    set: (_target, key, value) => { if (key === 'fillStyle' || key === 'strokeStyle' || key === 'lineWidth') calls.push(`${String(key)}=${value}`); return true; },
  }) as unknown as CanvasRenderingContext2D;
  const boxed = { ...words, text: { ...words.text!, background: '#ffee00', border: { color: '#0000ff', width: 4 } } };
  paintCommands(ctx, renderData(boxed), (content) => [content]);
  const fill = calls.indexOf('fillRect(0,0,120,30)'), stroke = calls.indexOf('strokeRect(2,2,116,26)');
  const glyphs = calls.findIndex(call => call.startsWith('fillText('));
  expect(calls).toContain('fillStyle=#ffee00');
  expect(calls).toContain('strokeStyle=#0000ff');
  expect(fill).toBeGreaterThanOrEqual(0);
  expect(stroke).toBeGreaterThan(fill);
  expect(glyphs).toBeGreaterThan(stroke);
  const plain: string[] = [];
  calls.length = 0;
  paintCommands(ctx, renderData(words), (content) => [content]);
  plain.push(...calls);
  expect(plain.some(call => call.startsWith('fillRect') || call.startsWith('strokeRect'))).toBe(false);
});

it('exports the box to SVG behind the text', () => {
  const boxed = { ...words, text: { ...words.text!, background: '#ffee00', border: { color: '#0000ff', width: 4 } } };
  const measure = { measureText: () => ({ width: 10, alphabeticBaseline: 20 }) } as unknown as CanvasRenderingContext2D;
  const svg = encodeSvg(newProject(), [{ id: 'a', visible: true, items: [boxed] }], true, measure);
  expect(svg).toContain('<rect transform="matrix(1 0 0 1 100 100)" x="0" y="0" width="120" height="30" fill="#ffee00"');
  expect(svg).toContain('x="2" y="2" width="116" height="26" fill="none" stroke="#0000ff"');
  expect(svg.indexOf('<rect')).toBeLessThan(svg.indexOf('<text'));
  expect(encodeSvg(newProject(), [{ id: 'a', visible: true, items: [words] }], true, measure)).not.toContain('<rect');
});
