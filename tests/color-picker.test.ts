import { expect, test } from 'vitest';
import {
  cmykToRgb, hslToHsv, hsvFrom, hsvToHsl, hsvToRgb, rgbToCmyk, rgbToHsv, pickedPaint, setPickedPaint,
} from '../apps/editor/src/color-picker';
import { swapSwatches } from '../apps/editor/src/color-swatches';

test('HSB, HSL and CMYK round-trip through hex', () => {
  for (const hex of ['#ff0000', '#2389ed', '#7562e8', '#000000', '#ffffff', '#808080', '#a3df71']) {
    expect(hsvToRgb(rgbToHsv(hex))).toBe(hex);
    expect(hsvToRgb(hslToHsv(hsvToHsl(rgbToHsv(hex))))).toBe(hex);
    expect(cmykToRgb(rgbToCmyk(hex))).toBe(hex);
  }
  expect(rgbToCmyk('#ff0000')).toEqual({ c: 0, m: 1, y: 1, k: 0 });
  expect(rgbToCmyk('#000000')).toEqual({ c: 0, m: 0, y: 0, k: 1 });
  expect(hsvToHsl({ h: 210, s: 1, v: 1 })).toEqual({ h: 210, s: 1, l: 0.5 });
});

test('grays and black keep the hue the user was working with', () => {
  const blue = rgbToHsv('#2389ed');
  expect(hsvFrom('#808080', blue).h).toBeCloseTo(blue.h);
  expect(hsvFrom('#000000', blue)).toMatchObject({ h: blue.h, s: blue.s, v: 0 });
  expect(hsvFrom('#ff0000', blue).h).toBe(0);
});

test('picked paint only applies to the well it was chosen for', () => {
  const input = { value: '#ff0000' } as HTMLInputElement;
  setPickedPaint(input, '#ff000080');
  expect(pickedPaint(input, 1)).toBe('#ff000080');
  // Consumed once; a later native change falls back to the input's RGB and the given alpha.
  expect(pickedPaint(input, 0.25)).toBe('#ff000040');
  setPickedPaint(input, '#00ff0080');
  expect(pickedPaint(input, 1)).toBe('#ff0000');
});

test('dropping a swatch on another swaps the two', () => {
  expect(swapSwatches(['#a', '#b', '#c', '#d'], 0, 2)).toEqual(['#c', '#b', '#a', '#d']);
  expect(swapSwatches(['#a', '#b'], 1, 1)).toEqual(['#a', '#b']);
  expect(swapSwatches(['#a', '#b'], 0, 5)).toEqual(['#a', '#b']);
});
