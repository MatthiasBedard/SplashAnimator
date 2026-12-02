import { it, expect } from 'vitest';
import { newProject, clone, newLayer } from '../packages/document/src';
import { onionSamples } from '../packages/animation/src/onion';
const options = { before: 2, after: 2, opacity: 0.4, fade: true, keysOnly: false };
it('bounds onion samples and orders distant ghosts before nearby ones', () => {
  const p = newProject();
  p.duration = 5;
  const old = clone(p);
  expect(onionSamples(p, 2, options).map((s) => [s.frame, s.opacity])).toEqual([
    [0, 0.2],
    [1, 0.4],
    [4, 0.2],
    [3, 0.4],
  ]);
  expect(onionSamples(p, 0, options).map((s) => s.frame)).toEqual([2, 1]);
  expect(p).toEqual(old);
  expect(onionSamples(p, 2, { ...options, before: Infinity, after: -1 })).toEqual([]);
});
it('key exposure samples skip the current held exposure and respect layer visibility/scope', () => {
  const p = newProject();
  p.duration = 12;
  p.layers[0].keys = [
    { frame: 0, shapes: [] },
    { frame: 4, shapes: [] },
    { frame: 9, shapes: [] },
  ];
  const other = newLayer('other');
  other.keys.push({ frame: 6, shapes: [] });
  p.layers.push(other);
  expect(
    onionSamples(p, 7, { ...options, keysOnly: true, layerId: p.layers[0].id }).map((s) => s.frame),
  ).toEqual([0, 9]);
  expect(onionSamples(p, 7, { ...options, keysOnly: true }).map((s) => s.frame)).toEqual([0, 4, 9]);
  p.layers[0].visible = false;
  expect(onionSamples(p, 7, { ...options, layerId: p.layers[0].id })).toEqual([]);
});

it('bounds onion lookup work on a ten-thousand-key timeline', () => {
  let reads = 0;
  const keys = Array.from({ length: 9999 }, (_, i) => ({
    get frame() {
      reads++;
      return i + 1;
    },
    shapes: [],
  }));
  const project = newProject();
  project.duration = 10000;
  project.layers[0].keys.push(...keys);
  const options = { before: 2, after: 2, opacity: 0.5, fade: true, keysOnly: true };
  expect(onionSamples(project, 5000, options).map((s) => s.frame)).toEqual([4998, 4999, 5002, 5001]);
  expect(reads).toBeLessThan(500000);
  reads = 0;
  expect(onionSamples(project, 5000, { ...options, keysOnly: false }).map((s) => s.frame)).toEqual([
    4998, 4999, 5002, 5001,
  ]);
  expect(reads).toBeLessThan(keys.length * 3);
});
