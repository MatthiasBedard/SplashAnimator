import { expect, test } from 'vitest';
import knownColors from '../apps/editor/src-tauri/resources/known-colors.json';
import { basicColorName, knownColorName, swatchLabel } from '../apps/editor/src/color-names';

test('known colors are unique lowercase hex with readable names', () => {
  const entries = Object.entries(knownColors as Record<string, string>);
  expect(entries.length).toBeGreaterThan(130);
  for (const [hex, name] of entries) {
    expect(hex).toMatch(/^#[\da-f]{6}$/);
    expect(name).toMatch(/^[A-Z][a-z]+( [A-Z][a-z]+)*$/);
  }
  expect(new Set(entries.map(([, name]) => name)).size).toBe(entries.length);
});

test('exact opaque matches use the standard color name', () => {
  expect(knownColorName('#FF0000')).toBe('Red');
  expect(knownColorName('#6495ed')).toBe('Cornflower Blue');
  expect(knownColorName('#00ffff')).toBe('Cyan');
  expect(knownColorName('#ff0000ff')).toBe('Red');
  // A translucent color is not that named color.
  expect(knownColorName('#ff000080')).toBeUndefined();
  expect(knownColorName('#2389ed')).toBeUndefined();
  expect(swatchLabel('#ffffff')).toEqual({ name: 'White' });
  expect(swatchLabel('#2389ed')).toEqual({ name: 'Blue', hex: '#2389ED' });
  expect(swatchLabel('#ff000080')).toEqual({ name: 'Red', hex: '#FF000080' });
});

test('other colors fall into one of the eleven basic colors', () => {
  const cases: Record<string, string> = {
    '#111111': 'Black', '#fafafa': 'White', '#888888': 'Gray', '#cccccc': 'Gray', '#f34246': 'Red', '#741a25': 'Red',
    '#f28126': 'Orange', '#ffb560': 'Orange', '#f3c522': 'Yellow', '#fff5bb': 'Yellow', '#64b634': 'Green',
    '#264e19': 'Green', '#2389ed': 'Blue', '#22aba2': 'Blue', '#153669': 'Blue', '#7562e8': 'Purple', '#ddd6ff': 'Purple',
    '#652752': 'Purple', '#ef91d1': 'Pink', '#ffd6d6': 'Pink', '#743811': 'Brown', '#b75014': 'Brown', '#9a7b6b': 'Brown',
  };
  for (const [hex, basic] of Object.entries(cases)) expect([hex, basicColorName(hex)]).toEqual([hex, basic]);
});

test('a user color names file adds and renames colors and skips invalid entries', async () => {
  const { addKnownColors, knownColorName, swatchLabel } = await import('../apps/editor/src/color-names');
  expect(addKnownColors(JSON.stringify({
    '#2389ED': 'Splash Blue', '7562e8': ' Studio  Violet ', '#abc': 'Pale Steel', '#ff0000': 'Fire Engine',
    'not a color': 'Nope', '#123456': '', '#654321': 42,
  }))).toEqual({ added: 4, skipped: 3 });
  expect(knownColorName('#2389ed')).toBe('Splash Blue');
  expect(knownColorName('#7562E8')).toBe('Studio Violet');
  expect(knownColorName('#aabbcc')).toBe('Pale Steel');
  // A user name replaces the built-in name for the same color.
  expect(knownColorName('#ff0000')).toBe('Fire Engine');
  expect(swatchLabel('#2389ed')).toEqual({ name: 'Splash Blue' });
  expect(() => addKnownColors('[1, 2]')).toThrow('JSON object');
  expect(() => addKnownColors('{ nope')).toThrow();
});
