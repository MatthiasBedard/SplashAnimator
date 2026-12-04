import { expect, it } from 'vitest';
import { selectionTrajectoryStamp } from '../packages/animation/src/selection-trajectory';

/** The original tree-building stamp, kept as the reference for the single-pass writer. */
function referenceStamp(value: unknown): string {
  const data = (item: unknown): unknown => {
    if (item === null) return ['null'];
    if (typeof item === 'number' && !Number.isFinite(item))
      throw Error('Selection trajectories contain nonfinite original values.');
    if (item && typeof item === 'object') {
      const fields = Object.getOwnPropertyDescriptors(item);
      return [
        Array.isArray(item) ? ['array', item.length] : ['object'],
        Object.keys(item).map((key) => {
          const field = fields[key];
          if (!field || !Object.hasOwn(field, 'value'))
            throw Error('Selection trajectory ownership requires data fields.');
          return [key, data(field.value)];
        }),
      ];
    }
    if (!['undefined', 'string', 'number', 'boolean'].includes(typeof item))
      throw Error('Selection trajectories require serializable original data.');
    return [typeof item, item];
  };
  return JSON.stringify(data(value));
}

const outcome = (stamp: (value: unknown) => string, value: unknown) => {
  try { return { stamp: stamp(value) }; } catch (error) { return { error: String(error) }; }
};

it('matches the reference stamp for edge-case values and errors', () => {
  const sparse = [1, , 3]; // eslint-disable-line no-sparse-arrays
  const tagged = Object.assign([1, 2], { extra: 'x' });
  const accessor = Object.defineProperty({ a: 1 }, 'b', { get: () => 2, enumerable: true });
  const hidden = Object.defineProperty({ a: 1 }, 'b', { value: 2, enumerable: false });
  const values: unknown[] = [
    null, undefined, 0, -0, 1.5, -1e-300, 1e21, '', 'quote " and \\ and  ', true, false,
    [], {}, [[]], [{}], { a: undefined }, { 'odd key"': [null, undefined] }, sparse, tagged, hidden,
    { nested: { deep: [{ x: 1, y: [2, 3, { z: 'w' }] }] } }, Object.create(null),
    NaN, Infinity, { bad: -Infinity }, accessor, [accessor], () => 1, Symbol('s'), 10n, { f: () => 1 },
    new Proxy({ x: 1, y: [2] }, {}),
  ];
  for (const value of values) expect(outcome(selectionTrajectoryStamp, value)).toEqual(outcome(referenceStamp, value));
});

it('matches the reference stamp for random project-shaped data', () => {
  let seed = 11;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const make = (depth: number): unknown => {
    const r = random();
    if (depth > 4 || r < 0.35) {
      const p = random();
      return p < 0.3 ? random() * 1000 - 500 : p < 0.5 ? `s${Math.floor(random() * 99)}` : p < 0.6 ? random() < 0.5
        : p < 0.7 ? null : p < 0.8 ? undefined : Math.floor(random() * 10);
    }
    if (r < 0.65) return Array.from({ length: Math.floor(random() * 5) }, () => make(depth + 1));
    return Object.fromEntries(Array.from({ length: Math.floor(random() * 5) }, (_, i) => [`k${i}${random() < 0.2 ? '"' : ''}`, make(depth + 1)]));
  };
  for (let i = 0; i < 400; i++) {
    const value = make(0);
    expect(selectionTrajectoryStamp(value)).toBe(referenceStamp(value));
  }
});
