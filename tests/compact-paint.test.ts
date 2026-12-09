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
