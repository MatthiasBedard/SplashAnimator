import { expect, it } from 'vitest';
import { compactAnimationPaint, expandAnimationPaint } from '../packages/export-web/src/compact-paint';

const commands = [
  ['M', 10.123456789, 20.987654321],
  ['C', 30.5, 40.25, 50.0001, 60.4444444, 70, 80],
  ['L', 0.0001, -0.0004],
  ['Z'],
];
const shape = (x: number, extra: Record<string, unknown> = {}) => ({
  id: 'a', kind: 'polygon', x, y: 2, width: 100, height: 50, fill: '#6d5efc', transform: [1, 0, 0, 1],
  contours: [[{ x: 1, y: 2 }]], nodes: [{ x: 1, y: 2 }], points: [1, 2], commands, ...extra,
});
const frames = (count: number) => ({
  width: 960,
  layers: [{ id: 'l', keys: Array.from({ length: count }, (_, frame) => ({
    frame,
    shapes: [{ masks: [], opacity: 1, maskLayers: [{ id: '@base', visible: true, shapes: [shape(frame / 3)] }] }],
  })) }],
});
const roundTrip = <T>(data: T) => {
  const json = JSON.stringify(compactAnimationPaint(data));
  const expanded = JSON.parse(json);
  expandAnimationPaint(expanded);
  return { json, expanded };
};

it('writes repeated geometry once and expands every frame with its own position', () => {
  const data = frames(72);
  const { json, expanded } = roundTrip(data);
  expect(json.length).toBeLessThan(JSON.stringify(data).length / 2);
  expect(json.match(/"commands"/g)).toHaveLength(1);
  const painted = expanded.layers[0].keys.map((key: { shapes: { maskLayers: { shapes: Record<string, unknown>[] }[] }[] }) =>
    key.shapes[0].maskLayers[0].shapes[0]);
  expect(painted.map((s: { x: number }) => s.x)).toEqual(Array.from({ length: 72 }, (_, f) => Math.round(f / 3 * 1000) / 1000));
  for (const s of painted) {
    expect(s).toMatchObject({ id: 'a', kind: 'polygon', y: 2, width: 100, fill: '#6d5efc', transform: [1, 0, 0, 1] });
    expect(Object.keys(s)).not.toContain('$ref');
    expect(Object.keys(s)).not.toContain('$def');
  }
  // One read-only path per geometry; other nested values stay separate per frame.
  expect(painted[5].commands).toBe(painted[0].commands);
  expect(painted[5].transform).not.toBe(painted[0].transform);
  // The source data is not changed.
  expect(data.layers[0].keys[0].shapes[0].maskLayers[0].shapes[0].contours).toBeDefined();
});

it('drops editor source geometry and rounds path coordinates to a thousandth', () => {
  const { expanded } = roundTrip({ shapes: [shape(1.23456)] });
  expect(expanded.shapes[0]).not.toHaveProperty('contours');
  expect(expanded.shapes[0]).not.toHaveProperty('nodes');
  expect(expanded.shapes[0]).not.toHaveProperty('points');
  expect(expanded.shapes[0].x).toBe(1.235);
  expect(expanded.shapes[0].commands).toEqual([
    ['M', 10.123, 20.988], ['C', 30.5, 40.25, 50, 60.444, 70, 80], ['L', 0, 0], ['Z'],
  ]);
  // Objects that are not painted shapes keep every field.
  expect(roundTrip({ nodes: [1.23456], points: [2] }).expanded).toEqual({ nodes: [1.23456], points: [2] });
});

it('restores fields a later shape lacks or adds, and writes unrelated shapes in full', () => {
  const first = shape(0, { stroke: '#000' });
  const second = shape(5, { opacity: 0.5 });
  const third = { ...shape(0), id: 'b', fill: '#fff', width: 1, height: 1, transform: [2, 0, 0, 2], y: 9 };
  const { json, expanded } = roundTrip({ shapes: [first, second, third] });
  expect(expanded.shapes[0]).toMatchObject({ x: 0, stroke: '#000' });
  expect(expanded.shapes[1]).toMatchObject({ x: 5, opacity: 0.5 });
  expect(expanded.shapes[1]).not.toHaveProperty('stroke');
  expect(expanded.shapes[2]).toMatchObject({ id: 'b', fill: '#fff', y: 9, commands: expanded.shapes[0].commands });
  expect(json).toContain('"$del":["stroke"]');
});

it('keeps full precision or every shape in full when those options are chosen', () => {
  const data = frames(4);
  const exact = JSON.parse(JSON.stringify(compactAnimationPaint(data, { shareArtwork: true })));
  expandAnimationPaint(exact);
  expect(exact.layers[0].keys[1].shapes[0].maskLayers[0].shapes[0]).toMatchObject({ x: 1 / 3, commands });
  const hundredths = JSON.stringify(compactAnimationPaint(data, { decimals: 2, shareArtwork: true }));
  expect(hundredths).toContain('"commands":[["M",10.12,20.99]');
  const unshared = JSON.stringify(compactAnimationPaint(data, { decimals: 3, shareArtwork: false }));
  expect(unshared).not.toMatch(/\$ref|\$def/);
  expect(unshared.match(/"commands"/g)).toHaveLength(4);
  expect(unshared).not.toContain('contours');
  expect(() => compactAnimationPaint(data, { decimals: 1.5, shareArtwork: true })).toThrow('precision');
});

const text = { content: 'Hi', font: 'serif', size: 12.3456, bold: false, italic: false, align: 'left', wrapWidth: 80.12345 };
const detailed = () => shape(1.23456, {
  y: -0.0001, width: 100.123456, height: 49.987654, strokeWidth: 2.345678, cornerRadius: 3.33333,
  pivot: { x: 50.06789, y: 24.99321 }, rotation: 12.3456789, transform: [1.23456789, -0.00000123, 0.98765432, 1],
  opacity: 0.123456, paintBrightness: -0.45678, tint: { color: '#ff0000', amount: 0.876543 },
  instanceTint: { color: '#00ff00', amount: 0.0004 }, blurRadius: { x: 4.56789, y: 1.23456 }, instanceBlur: 7.891011,
  gradient: { kind: 'radial', from: { x: 10.11111, y: -0.004 }, to: { x: 20.98765, y: 5.55555 },
    transform: [0.5000004, 0, 0, 2.1234567], focal: 0.3333333,
    stops: [{ offset: 0.123456, color: '#000', opacity: 0.987654 }, { offset: 1, color: '#fff' }] },
  strokeGradient: { kind: 'linear', from: { x: 0.123, y: 0 }, to: { x: 99.999, y: 0 }, stops: [{ offset: 0.5555, color: '#000' }] },
  bitmap: { assetId: 'image', x: 1.11111, y: 2.22222, width: 30.33333, height: 40.44444, transform: [1.0000049, 0, 0, 1] },
  text: structuredClone(text),
});

it('rounds every pixel-space value to the coordinate precision and other values to a fixed precision', () => {
  const data = {
    shapes: [detailed()],
    shared: { sharedSymbol: 0, placement: [1.23456789, 0.000001, -0.33333333, 0.9999999, 10.98765, -0.001], opacity: 0.66666, localFrame: 0 },
    group: { masks: [], opacity: 0.55555, blurRadius: 3.14159, tint: { color: '#fff', amount: 0.12345 },
      maskLayers: [{ id: 'l', visible: true, shapes: [shape(7.77777)] }] },
  };
  const packed = compactAnimationPaint(data, { decimals: 2, shareArtwork: false });
  expect(packed.shapes[0]).toMatchObject({
    x: 1.23, y: 0, width: 100.12, height: 49.99, strokeWidth: 2.35, cornerRadius: 3.33, pivot: { x: 50.07, y: 24.99 },
    rotation: 12.346, transform: [1.23457, 0, 0.98765, 1],
    opacity: 0.123, paintBrightness: -0.457, tint: { color: '#ff0000', amount: 0.877 },
    instanceTint: { color: '#00ff00', amount: 0 }, blurRadius: { x: 4.57, y: 1.23 }, instanceBlur: 7.89,
    gradient: { kind: 'radial', from: { x: 10.11, y: 0 }, to: { x: 20.99, y: 5.56 },
      transform: [0.5, 0, 0, 2.12346], focal: 0.33333,
      stops: [{ offset: 0.123, color: '#000', opacity: 0.988 }, { offset: 1, color: '#fff' }] },
    strokeGradient: { from: { x: 0.12, y: 0 }, to: { x: 100, y: 0 }, stops: [{ offset: 0.556, color: '#000' }] },
    bitmap: { assetId: 'image', x: 1.11, y: 2.22, width: 30.33, height: 40.44, transform: [1, 0, 0, 1] },
  });
  // Text is laid out by the browser, so its measurements stay exact.
  expect((packed.shapes[0] as Record<string, unknown>).text).toEqual(text);
  // Shared placements: scale/skew to 5 decimals, translation to the coordinate precision.
  expect(packed.shared).toEqual({ sharedSymbol: 0, placement: [1.23457, 0, -0.33333, 1, 10.99, 0], opacity: 0.667, localFrame: 0 });
  expect(packed.group).toMatchObject({ opacity: 0.556, blurRadius: 3.14, tint: { color: '#fff', amount: 0.123 } });
  expect(packed.group.maskLayers[0].shapes[0]).toMatchObject({ x: 7.78 });
  // Rounding never writes -0.
  const json = JSON.stringify(packed);
  expect(json).not.toMatch(/-0[,}\]]/);
  expect(Object.is(packed.shapes[0].y, 0)).toBe(true);
  expect(Object.is(packed.shared.placement[5], 0)).toBe(true);
  // A finer coordinate precision is not coarsened by the fixed precision.
  const fine = compactAnimationPaint(data, { decimals: 6, shareArtwork: false });
  expect(fine.shapes[0]).toMatchObject({ rotation: 12.345679, opacity: 0.123456, transform: [1.234568, -0.000001, 0.987654, 1] });
});

it('leaves every value unrounded at full precision', () => {
  const data = {
    shapes: [detailed()],
    shared: { sharedSymbol: 0, placement: [1.23456789, 0.000001, -0.33333333, 0.9999999, 10.98765, -0.001], opacity: 0.66666 },
  };
  const exact = compactAnimationPaint(data, { shareArtwork: false });
  const expected: Record<string, unknown> = detailed();
  for (const key of ['contours', 'nodes', 'points']) delete expected[key];
  expect(exact.shapes[0]).toEqual(expected);
  expect(exact.shared).toEqual(data.shared);
});

it('shares tween poses whose differences round away', () => {
  const data = { shapes: [shape(1, { rotation: 10.0001, opacity: 0.50001 }), shape(1, { rotation: 10.0002, opacity: 0.50002 })] };
  const json = JSON.stringify(compactAnimationPaint(data, { decimals: 2, shareArtwork: true }));
  expect(json).toContain('{"$ref":0}');
});
