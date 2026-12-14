import { expect, it } from 'vitest';
import { newProject, validateProject, type Vector } from '../packages/document/src';
import { hasParagraphFormat, usesStyledLayout } from '../packages/document/src/text-format';
import { layoutStyledText, positionStyledLines, type TextStyle } from '../packages/geometry/src/rich-text';
import { exportHTML } from '../packages/export-web/src';
import { encodeSvg } from '../packages/export-web/src/still-vector';

// Every character is 10 px wide; word spacing widens each space.
const advance = (text: string, style: TextStyle) => text.length * 10 + (text.match(/ /g)?.length ?? 0) * (style.wordSpacing ?? 0);
const metrics = (text: string, style: TextStyle) => ({ width: advance(text, style), ascent: 8, descent: 2 });
const base = { lineHeight: 1, emptyAscent: 8, emptyDescent: 2 };
const field = (text: Partial<NonNullable<Vector['text']>> = {}): Vector => ({
  id: 'copy', kind: 'text', x: 10, y: 10, width: 200, height: 80, rotation: 0, fill: '#000000', stroke: '#000000', strokeWidth: 0, points: [],
  text: { content: 'aa bb cc dd ee ff', font: 'Arial', size: 16, bold: false, italic: false, align: 'left', wrapWidth: 200, ...text },
});

it('saves Justify, indent, margins and leading on text and refuses values out of range', () => {
  const p = newProject();
  p.layers[0].keys[0].shapes = [field({ align: 'justify', indent: -20, marginLeft: 30, marginRight: 12.5, leading: -4 })];
  expect(validateProject(structuredClone(p))).toEqual(p);
  for (const bad of [{ align: 'full' }, { indent: 721 }, { indent: -721 }, { marginLeft: -1 }, { marginRight: 721 }, { leading: -361 }, { leading: 721 }, { leading: NaN }, { indent: '4' }]) {
    p.layers[0].keys[0].shapes = [field(bad as never)];
    expect(() => validateProject(p)).toThrow(/text/);
  }
  expect(hasParagraphFormat(field().text!)).toBe(false);
  expect(usesStyledLayout(field().text!)).toBe(false);
  expect(usesStyledLayout(field({ indent: 0, leading: 0 }).text!)).toBe(false);
  for (const format of [{ align: 'justify' }, { indent: 4 }, { marginLeft: 4 }, { marginRight: 4 }, { leading: -2 }] as const)
    expect(usesStyledLayout(field(format).text!)).toBe(true);
  expect(usesStyledLayout(field({ runs: [{ start: 0, end: 2, style: { bold: true } }] }).text!)).toBe(true);
});

it('wraps inside the margins, with the indent on the first line of each paragraph', () => {
  const content = 'aa bb cc dd ee\nff gg hh';
  const plain = layoutStyledText(content, [], 80, advance);
  expect(plain.map(line => [content.slice(line.start, line.end), line.first, line.wrapped])).toEqual([
    ['aa bb cc', true, true], ['dd ee', false, false], ['ff gg hh', true, false]]);
  // 80 wide with 10 px margins leaves 60; a 30 px indent leaves the first line 30.
  const formatted = layoutStyledText(content, [], 80, advance, undefined, undefined, { indent: 30, marginLeft: 10, marginRight: 10 });
  expect(formatted.map(line => [content.slice(line.start, line.end), line.first, line.wrapped])).toEqual([
    ['aa', true, true], ['bb cc', false, true], ['dd ee', false, false], ['ff', true, true], ['gg hh', false, false]]);
  // A hanging indent gives the first line more room than the rest.
  const hanging = layoutStyledText(content, [], 80, advance, undefined, undefined, { indent: -30, marginLeft: 30 });
  expect(hanging.map(line => content.slice(line.start, line.end))).toEqual(['aa bb cc', 'dd ee', 'ff gg hh']);
  // Text that does not wrap keeps one line per paragraph.
  expect(layoutStyledText(content, [], undefined, advance, undefined, undefined, { marginLeft: 500 }).map(line => line.wrapped)).toEqual([false, false]);
});

it('places lines by alignment within the margins and stretches wrapped lines for Justify', () => {
  const content = 'aa bb cc dd ee';
  const paragraph = { indent: 20, marginLeft: 10, marginRight: 30 };
  const lines = layoutStyledText(content, [], 140, advance, undefined, undefined, paragraph);
  expect(lines.map(line => content.slice(line.start, line.end))).toEqual(['aa bb cc', 'dd ee']);
  const place = (align: 'left' | 'center' | 'right' | 'justify', more: object = {}) =>
    positionStyledLines(lines, { ...base, width: 140, align, ...paragraph, ...more }, metrics);
  expect(place('left').map(line => [line.x, line.width, line.spans[0].x])).toEqual([[30, 80, 30], [10, 50, 10]]);
  expect(place('right').map(line => [line.x, line.width])).toEqual([[30, 80], [60, 50]]);
  expect(place('center').map(line => [line.x, line.width])).toEqual([[30, 80], [35, 50]]);
  // 100 px between the margins: the first line's two gaps each take half of what is spare.
  const wide = { indent: 0, marginLeft: 10, marginRight: 30 };
  const justified = positionStyledLines(layoutStyledText(content, [], 140, advance, undefined, undefined, wide),
    { ...base, width: 140, align: 'justify', ...wide, wordSpacing: 2 },
    // As the painters do, a span without its own word spacing takes the text's.
    (text, style) => metrics(text, { ...style, wordSpacing: style.wordSpacing ?? 2 }));
  expect(justified.map(line => [line.x, line.width])).toEqual([[10, 100], [10, 52]]);
  expect(justified[0].spans[0].style.wordSpacing).toBe(10);
  expect(justified[1].spans[0].style.wordSpacing).toBeUndefined();
  // Without a second line there is nothing to stretch.
  const single = layoutStyledText('aa bb', [], 140, advance);
  expect(positionStyledLines(single, { ...base, width: 140, align: 'justify' }, metrics)[0]).toMatchObject({ x: 0, width: 50 });
});

it('adds leading after each line without changing the line itself', () => {
  const lines = layoutStyledText('aa\nbb\ncc', [], undefined, advance);
  const tops = (leading?: number) => positionStyledLines(lines, { ...base, width: 100, align: 'left', leading }, metrics).map(line => [line.top, line.height, line.baseline - line.top]);
  expect(tops()).toEqual([[0, 10, 8], [10, 10, 8], [20, 10, 8]]);
  expect(tops(6)).toEqual([[0, 10, 8], [16, 10, 8], [32, 10, 8]]);
  expect(tops(-4)).toEqual([[0, 10, 8], [6, 10, 8], [12, 10, 8]]);
  // Lines can close up completely but never run backwards.
  expect(tops(-50)).toEqual([[0, 10, 8], [0, 10, 8], [0, 10, 8]]);
  expect(() => positionStyledLines(lines, { ...base, width: 100, align: 'left', leading: Infinity }, metrics)).toThrow('Invalid rich text line metrics');
});

it('plays formatted paragraphs in the exported web page and keeps them out of SVG', () => {
  const p = newProject();
  p.layers[0].keys[0].shapes = [field()];
  expect(exportHTML(p)).not.toContain('positionStyledLines');
  p.layers[0].keys[0].shapes = [field({ align: 'justify', marginLeft: 12.3456 })];
  const html = exportHTML(p);
  expect(html).toContain('positionStyledLines');
  expect(html).toContain('"align":"justify"');
  expect(html).toContain('"marginLeft":12.346');
  expect(() => encodeSvg({ width: 200, height: 100, background: '#ffffff', assets: [] } as never,
    [{ id: 'layer', visible: true, items: [field({ leading: 2 })] }] as never, false, {} as never)).toThrow(/paragraph formatting/);
});
