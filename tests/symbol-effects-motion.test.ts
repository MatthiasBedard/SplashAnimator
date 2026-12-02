import { expect, it } from 'vitest';
import { newProject, validateProject, type SymbolDefinition, type Vector } from '../packages/document/src';
import { expandSymbols, symbolInstance, type SymbolPaintItem } from '../packages/geometry/src/symbols';
import { generateMotionFrames, sampleMotionFrame } from '../packages/animation/src/motion-frames';
import { setSymbolEffectVisibility, SYMBOL_EFFECTS } from '../packages/document/src/symbol-effects';

function fixture(movie = false) {
  const project = newProject();
  const layer = project.layers[0];
  const art: Vector = {
    id: 'art', kind: 'rectangle', x: 0, y: 0, width: 40, height: 40,
    rotation: 0, fill: '#ff0000', stroke: '#000000', strokeWidth: 0, points: [],
  };
  const symbol: SymbolDefinition = { id: 'child', name: 'Child', width: 40, height: 40, shapes: [art] };
  project.symbols = [symbol];
  project.duration = 12;
  const instance = symbolInstance(symbol, 20, 30);
  if (movie) instance.symbolPlayback = { mode: 'movie', firstFrame: 0 };
  const from = { ...instance, opacity: 1, instanceTint: { color: '#ff0000', amount: 1 }, instanceBlur: 4, instanceBlend: 'multiply' as const };
  const to = { ...instance, x: 100, opacity: 0.2, instanceTint: { color: '#0000ff', amount: 0.2 }, instanceBlur: 12, instanceBlend: 'screen' as const };
  layer.keys = [{ frame: 0, shapes: [from] }, { frame: 8, shapes: [to] }, { frame: 10, shapes: [] }];
  return { project, layer, from, to, symbol, art };
}

for (const movie of [false, true]) {
  it(`samples and bakes symbol effects while retaining ${movie ? 'movie' : 'graphic'} playback`, () => {
    const { project, layer, from, to } = fixture(movie);
    const recipe = { start: 0, end: 8, ease: 'linear', symbolContinuity: movie ? 'movies' : 'graphics' } as const;
    const [middle] = sampleMotionFrame(project, layer.id, recipe, 4);
    expect(middle).toMatchObject({
      x: 60, opacity: 0.6, instanceTint: { color: '#800080', amount: 0.6 }, instanceBlur: 8, instanceBlend: 'multiply',
    });
    if (movie) expect(middle.symbolPlayback).toEqual(from.symbolPlayback);
    expect(sampleMotionFrame(project, layer.id, recipe, 0)).toEqual([from]);
    expect(sampleMotionFrame(project, layer.id, recipe, 8)).toEqual([to]);
    generateMotionFrames(project, [layer.id], 0, 8, 'linear');
    expect(layer.keys.find(key => key.frame === 4)!.shapes[0]).toEqual(middle);
    expect(layer.keys.at(-1)).toEqual({ frame: 10, shapes: [] });
    expect(() => validateProject(project)).not.toThrow();
  });
}


it('rejects malformed effect endpoints before writing tracks or executing accessors', () => {
  const { project, layer, to } = fixture();
  to.instanceTint.amount = Infinity;
  const invalid = structuredClone(project);
  expect(() => generateMotionFrames(project, [layer.id], 0, 8, 'linear')).toThrow('Invalid symbol motion tint');
  expect(project).toEqual(invalid);
  to.instanceTint.amount = 0.4;
  let reads = 0;
  Object.defineProperty(to, 'instanceBlur', { enumerable: true, get() { reads++; return 4; } });
  expect(() => sampleMotionFrame(project, layer.id, { start: 0, end: 8, ease: 'linear' }, 4)).toThrow('original data values');
  expect(reads).toBe(0);
});

it('interpolates independent blur axes between a radius and an X/Y effect', () => {
  const { project, layer, to } = fixture();
  Object.assign(to, { instanceBlur: { x: 144, y: 0 } });
  const recipe = { start: 0, end: 8, ease: 'linear', symbolContinuity: 'graphics' } as const;
  const [middle] = sampleMotionFrame(project, layer.id, recipe, 4);
  expect(middle.instanceBlur).toEqual({ x: 74, y: 2 });
  generateMotionFrames(project, [layer.id], 0, 8, 'linear');
  expect(layer.keys.find(key => key.frame === 4)?.shapes[0].instanceBlur).toEqual(middle.instanceBlur);
  expect(() => validateProject(project)).not.toThrow();
});

it('accepts different inspector orders at the ends of a symbol tween and rejects duplicate effects', () => {
  const { project, layer, from, to } = fixture();
  Object.assign(from, { instanceEffectOrder: ['blur', 'tint'] });
  Object.assign(to, { instanceEffectOrder: ['tint', 'blur'] });
  const recipe = { start: 0, end: 8, ease: 'linear', symbolContinuity: 'graphics' } as const;
  expect(() => validateProject(project)).not.toThrow();
  expect(sampleMotionFrame(project, layer.id, recipe, 4)[0].instanceBlur).toBe(8);
  expect(sampleMotionFrame(project, layer.id, recipe, 8)[0].instanceEffectOrder).toEqual(['tint', 'blur']);
  Object.assign(to, { instanceEffectOrder: ['blur', 'blur'] });
  expect(() => validateProject(project)).toThrow(/symbol effect order/);
  expect(() => sampleMotionFrame(project, layer.id, recipe, 4)).toThrow(/symbol effect order/);
});

it('bypasses hidden effects on every tween pose while preserving keyed values and other instances', () => {
  const { project, layer, from, to, symbol } = fixture();
  const other = { ...from, id: 'other-instance' };
  const recipe = { start: 0, end: 8, ease: 'linear', symbolContinuity: 'graphics' } as const;
  const samples = [0, 4, 8].map(frame => sampleMotionFrame(project, layer.id, recipe, frame)[0]);
  for (const { id } of SYMBOL_EFFECTS) setSymbolEffectVisibility(layer, from.id, id, false);
  for (const frame of [0, 4, 8]) {
    const [shape] = sampleMotionFrame(project, layer.id, recipe, frame);
    const items: SymbolPaintItem[] = [];
    expandSymbols(project, [shape, other], 0, undefined, undefined, undefined, items);
    expect(items[0]).toMatchObject({ kind: 'rectangle', opacity: 1 });
    expect(items[1]).toMatchObject({ kind: 'masked-symbol', blurRadius: 4, blendMode: 'multiply' });
    expect(shape).toMatchObject(samples[frame / 4]);
  }
  expect(layer.keys.map(key => key.frame)).toEqual([0, 8, 10]);
  expect(validateProject(structuredClone(project))).toEqual(project);

  const wrapper = { ...symbol, id: 'wrapper', shapes: [to] };
  project.symbols!.push(wrapper);
  const parent = { ...symbolInstance(wrapper, 0, 0), opacity: 0.4 };
  expect(expandSymbols(project, [parent])[0].opacity).toBe(0.4);
  for (const { id } of SYMBOL_EFFECTS) setSymbolEffectVisibility(layer, from.id, id, true);
  expect([0, 4, 8].map(frame => sampleMotionFrame(project, layer.id, recipe, frame)[0])).toEqual(samples);
  to.instanceHiddenEffects = ['blur', 'blur'];
  expect(() => validateProject(project)).toThrow(/hidden symbol effects/);
});
