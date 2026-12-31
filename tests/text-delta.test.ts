import { describe, expect, it } from 'vitest';
import { applyTextDelta, DeltaSource, textDelta, textHash } from '../apps/editor/src/text-delta';

const outline = (count: number, seed = 1) => Array.from({ length: count }, (_, i) => ({
  x: Math.round(Math.sin(i * 0.37 + seed) * 4000) / 10 + i, y: Math.round(Math.cos(i * 0.21 + seed) * 4000) / 10 - i,
}));
const round = (before: string, after: string) => {
  const delta = textDelta(new DeltaSource(before), after);
  if (delta) expect(applyTextDelta(before, JSON.parse(JSON.stringify(delta)))).toBe(after);
  return delta;
};

describe('text delta', () => {
  it('writes an outline with a few new points as copies of the old one', () => {
    const points = outline(3000);
    const before = JSON.stringify([points]);
    const next = [...points.slice(0, 1200), ...outline(40, 9), ...points.slice(1230)];
    const after = JSON.stringify([next]);
    const delta = round(before, after)!;
    expect(delta).toBeDefined();
    expect(JSON.stringify(delta).length).toBeLessThan(after.length / 20);
  });

  it('still matches when the outline starts at another point, is cut in two, or pieces repeat', () => {
    const points = outline(2000);
    const before = JSON.stringify({ id: 'a', contours: [points] });
    const turned = JSON.stringify({ id: 'b', contours: [[...points.slice(700), ...points.slice(0, 700)]] });
    expect(JSON.stringify(round(before, turned)).length).toBeLessThan(400);
    const cut = JSON.stringify([{ id: 'c', contours: [points.slice(0, 900)] }, { id: 'd', contours: [points.slice(1000)] }]);
    expect(JSON.stringify(round(before, cut)).length).toBeLessThan(400);
    const twice = JSON.stringify([points.slice(100, 600), points.slice(100, 600)]);
    expect(JSON.stringify(round(before, twice)).length).toBeLessThan(400);
  });

  it('gives no delta when it would not be clearly shorter', () => {
    const before = JSON.stringify(outline(500, 1));
    expect(round(before, JSON.stringify(outline(500, 2)))).toBeUndefined();
    expect(round(before, '[1,2,3]')).toBeUndefined();
    expect(round('', JSON.stringify(outline(500, 2)))).toBeUndefined();
    // Half new: not worth it.
    const half = JSON.stringify([...outline(500, 1).slice(0, 200), ...outline(300, 5)]);
    expect(round(before, half)).toBeUndefined();
  });

  it('is exact for texts that repeat themselves and for every cut of a text', () => {
    const before = 'ab'.repeat(400) + JSON.stringify(outline(60)) + 'ab'.repeat(400);
    for (const after of [before, before.slice(3), before.slice(0, -5), before + before, 'x' + before + 'y', before.slice(200, 900) + before.slice(100, 700)])
      round(before, after);
    const text = JSON.stringify(outline(400));
    for (let cut = 0; cut < text.length; cut += 97) round(text, text.slice(cut) + text.slice(0, cut));
  });

  it('refuses a delta that does not fit the old text', () => {
    expect(() => applyTextDelta('short', [0, 99])).toThrow('does not fit');
    expect(() => applyTextDelta('short', [3])).toThrow('does not fit');
    expect(() => applyTextDelta('short', [-1, 2])).toThrow('does not fit');
    expect(applyTextDelta('short', ['a', 1, 3, 'b'])).toBe('ahorb');
    // A few numbers that would copy one megabyte three hundred times.
    const big = 'x'.repeat(1024 * 1024);
    expect(() => applyTextDelta(big, Array.from({ length: 600 }, (_, i) => (i % 2 ? big.length : 0)))).toThrow('does not fit');
  });

  it('hashes equal texts alike and different ones apart', () => {
    expect(textHash('{"a":1}')).toBe(textHash('{"a":1}'));
    expect(textHash('{"a":1}')).not.toBe(textHash('{"a":2}'));
    expect(Number.isInteger(textHash('x'.repeat(5000)))).toBe(true);
  });
});
