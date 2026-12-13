import { expect, it } from 'vitest';
import { newLayer, type Vector } from '../packages/document/src';
import { symbolInstance } from '../packages/geometry/src/symbols';
import { symbolPlacement } from '../apps/editor/src/symbol-placement';

const symbol = { id: 'card', name: 'Card', width: 40, height: 40, shapes: [] };
const card = { ...symbolInstance(symbol, 0, 0), id: 'first' };
const copy = { ...card, id: 'copy' };

function track(boundary: Vector[]) {
  const layer = newLayer('Instances');
  layer.keys = [
    { frame: 0, shapes: [{ ...card }] },
    { frame: 2, shapes: boundary },
    { frame: 3, shapes: [{ ...copy }, { ...card, x: 30 }] },
    { frame: 6, shapes: [{ ...card, x: 60 }, { ...copy }] },
    { frame: 9, shapes: [{ ...card, x: 90, symbolPlayback: { mode: 'movie', firstFrame: 0 } }] },
    { frame: 11, shapes: structuredClone(boundary) },
    { frame: 12, shapes: [{ ...card }] },
  ];
  return layer;
}

it.each([
  ['a blank key', []],
  ['a different instance of the same library symbol', [copy]],
  ['a swap with the same placement ID', [{ ...card, symbolId: 'replacement' }]],
  ['other artwork', [{ ...card, kind: 'rectangle' as const, symbolId: undefined }]],
] as const)('follows a placement in both directions up to %s', (_, boundary) => {
  const layer = track([...boundary]);
  for (const target of symbolPlacement(layer, 7, card)) target.instanceName = 'hero';
  expect(
    layer.keys.flatMap((key) => key.shapes.filter((s) => s.instanceName).map((s) => s.x)),
  ).toEqual([30, 60, 90]);
});

it('keeps numeric depth endpoints independent while flags and names span the tween', () => {
  const layer = track([]);
  layer.keys[3].spatial = { interpolate: true };
  const targets = (frame: number, numeric: boolean) =>
    symbolPlacement(layer, frame, card, numeric).map((s) => s.x).sort((a, b) => a - b);
  expect(targets(6, true)).toEqual([30, 60]);
  expect(targets(9, true)).toEqual([90]);
  expect(targets(9, false)).toEqual([30, 60, 90]);
});
