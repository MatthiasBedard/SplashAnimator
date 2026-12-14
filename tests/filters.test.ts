import { expect, it } from 'vitest';
import { newProject, validateProject, type SymbolDefinition, type Vector } from '../packages/document/src';
import { adjustColorMatrix, FILTER_DEFAULTS, FILTER_FIELDS, filterReach, pixelFilter, validInstanceFilter, type PixelFilter } from '../packages/document/src/filters';
import { instancePixelFilters, SYMBOL_EFFECTS, validateSymbolMotionEffects } from '../packages/document/src/symbol-effects';
import { expandSymbols, symbolInstance, type SymbolPaintItem } from '../packages/geometry/src/symbols';
import { pixelFilters, type DeviceFilter } from '../packages/stage/src/pixel-filters';
import { paintBoxBlur } from '../packages/stage/src/box-blur';
import { selectionSymbolRasterBounds } from '../packages/stage/src/symbol-mask-painter';
import { sampleMotionFrame } from '../packages/animation/src/motion-frames';
import { effectTween, mixInstanceFilter } from '../packages/animation/src/effect-tweens';
import { effectSpanValues, timelineLanes } from '../apps/editor/src/timeline-lanes';
import { exportHTML } from '../packages/export-web/src';
import { encodeSvg } from '../packages/export-web/src/still-vector';

function fixture(effects: Partial<Vector> = {}) {
  const project = newProject();
  const art: Vector = { id: 'art', kind: 'rectangle', x: 0, y: 0, width: 40, height: 40, rotation: 0, fill: '#ff0000', stroke: '#000000', strokeWidth: 0, points: [] };
  const symbol: SymbolDefinition = { id: 'child', name: 'Child', width: 40, height: 40, shapes: [art] };
  project.symbols = [symbol];
  const instance: Vector = { ...symbolInstance(symbol, 20, 30), ...effects };
  project.layers[0].keys[0].shapes = [instance];
  return { project, instance, symbol, art };
}

/** A `size` square picture with an opaque red block from `from` up to `to` on both axes. */
function block(size: number, from: number, to: number) {
  const data = new Uint8ClampedArray(size * size * 4);
  for (let y = from; y < to; y++) for (let x = from; x < to; x++) data.set([255, 0, 0, 255], (y * size + x) * 4);
  return data;
}
const at = (data: Uint8ClampedArray, size: number, x: number, y: number) => Array.from(data.subarray((y * size + x) * 4, (y * size + x) * 4 + 4));
const device = (filter: PixelFilter | undefined, box: Partial<DeviceFilter> = {}): DeviceFilter =>
  ({ boxX: 1, boxY: 1, dx: 0, dy: 0, ...filter!, ...box }) as DeviceFilter;

it('saves every filter on a symbol instance and refuses malformed ones', () => {
  for (const field of FILTER_FIELDS) {
    const { project } = fixture({ [field]: FILTER_DEFAULTS[field] });
    expect(validateProject(structuredClone(project))).toEqual(project);
    expect(() => validateSymbolMotionEffects(project.layers[0].keys[0].shapes[0])).not.toThrow();
    project.layers[0].keys[0].shapes[0] = { ...project.symbols![0].shapes[0], [field]: FILTER_DEFAULTS[field] };
    expect(() => validateProject(project)).toThrow(/symbol filter/);
  }
  const shadow = FILTER_DEFAULTS.instanceShadow;
  for (const value of [null, 4, [], { ...shadow, blurX: -1 }, { ...shadow, blurY: 256 }, { ...shadow, strength: 256 }, { ...shadow, quality: 4 },
    { ...shadow, color: 'red' }, { ...shadow, opacity: 2 }, { ...shadow, inner: false }, { ...shadow, extra: 1 }, { ...shadow, angle: NaN }])
    expect(validInstanceFilter('instanceShadow', value)).toBe(false);
  expect(validInstanceFilter('instanceShadow', { ...shadow, opacity: 0.5, inner: true, knockout: true, hideObject: true })).toBe(true);
  expect(validInstanceFilter('instanceGlow', { ...FILTER_DEFAULTS.instanceGlow, angle: 45 })).toBe(false);
  expect(validInstanceFilter('instanceBevel', { ...FILTER_DEFAULTS.instanceBevel, type: 'both' })).toBe(false);
  const gradient = FILTER_DEFAULTS.instanceGradientGlow;
  expect(validInstanceFilter('instanceGradientGlow', { ...gradient, stops: [gradient.stops[0]] })).toBe(false);
  expect(validInstanceFilter('instanceGradientGlow', { ...gradient, stops: [gradient.stops[1], gradient.stops[0]] })).toBe(false);
  expect(validInstanceFilter('instanceGradientGlow', { ...gradient, stops: Array.from({ length: 16 }, () => gradient.stops[0]) })).toBe(false);
  expect(validInstanceFilter('instanceGradientBevel', { ...gradient, stops: Array.from({ length: 15 }, () => gradient.stops[0]) })).toBe(true);
  expect(validInstanceFilter('instanceAdjustColor', { brightness: 101, contrast: 0, saturation: 0, hue: 0 })).toBe(false);
  expect(validInstanceFilter('instanceAdjustColor', { brightness: -100, contrast: 100, saturation: -100, hue: 180 })).toBe(true);
  const { instance } = fixture({ instanceGlow: { ...FILTER_DEFAULTS.instanceGlow, strength: -1 } });
  expect(() => validateSymbolMotionEffects(instance)).toThrow('Invalid symbol motion filter');
});

it('builds the Adjust Color matrix from brightness, contrast, saturation and hue', () => {
  const identity = [1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0];
  expect(adjustColorMatrix({ brightness: 0, contrast: 0, saturation: 0, hue: 0 })).toEqual(identity);
  expect(pixelFilter('instanceAdjustColor', { instanceAdjustColor: { brightness: 0, contrast: 0, saturation: 0, hue: 0 } })).toBeUndefined();
  const bright = adjustColorMatrix({ brightness: 40, contrast: 0, saturation: 0, hue: 0 });
  expect([bright[4], bright[9], bright[14], bright[19]]).toEqual([40, 40, 40, 0]);
  // No saturation leaves every channel with the same weighted gray.
  const gray = adjustColorMatrix({ brightness: 0, contrast: 0, saturation: -100, hue: 0 });
  for (const row of [0, 5, 10]) {
    expect(gray[row]).toBeCloseTo(0.3086);
    expect(gray[row + 1]).toBeCloseTo(0.6094);
    expect(gray[row + 2]).toBeCloseTo(0.082);
  }
  // Full contrast multiplies by eleven around the middle gray; none flattens to it.
  const contrast = adjustColorMatrix({ brightness: 0, contrast: 100, saturation: 0, hue: 0 });
  expect(contrast[0]).toBeCloseTo(11);
  expect(contrast[4]).toBeCloseTo(-635);
  const flat = adjustColorMatrix({ brightness: 0, contrast: -100, saturation: 0, hue: 0 });
  expect(flat[0]).toBeCloseTo(0);
  expect(flat[4]).toBeCloseTo(63.5);
  // A hue turn keeps gray gray and alpha untouched.
  const hue = adjustColorMatrix({ brightness: 0, contrast: 0, saturation: 0, hue: 120 });
  for (const row of [0, 5, 10]) expect(hue[row] + hue[row + 1] + hue[row + 2]).toBeCloseTo(1, 1);
  expect(hue.slice(15)).toEqual([0, 0, 0, 1, 0]);
  const data = new Uint8ClampedArray([200, 100, 50, 255, 9, 9, 9, 0]);
  pixelFilters(data, 2, 1, [device({ kind: 'color', matrix: gray })]);
  const expected = Math.round(200 * 0.3086 + 100 * 0.6094 + 50 * 0.082);
  expect(Array.from(data)).toEqual([expected, expected, expected, 255, 9, 9, 9, 0]);
});

it('casts a drop shadow behind the picture, inside it, or in its place', () => {
  const shadow = pixelFilter('instanceShadow', { instanceShadow: { ...FILTER_DEFAULTS.instanceShadow, color: '#0000ff' } });
  const cast = { dx: 4, dy: 4 };
  let data = block(16, 4, 10);
  pixelFilters(data, 16, 16, [device(shadow, cast)]);
  expect(at(data, 16, 5, 5)).toEqual([255, 0, 0, 255]);
  expect(at(data, 16, 12, 12)).toEqual([0, 0, 255, 255]);
  expect(at(data, 16, 2, 2)[3]).toBe(0);
  expect(at(data, 16, 12, 5)[3]).toBe(0);

  data = block(16, 4, 10);
  pixelFilters(data, 16, 16, [device({ ...shadow!, knockout: true } as PixelFilter, cast)]);
  expect(at(data, 16, 5, 5)[3]).toBe(0);
  expect(at(data, 16, 12, 12)).toEqual([0, 0, 255, 255]);

  data = block(16, 4, 10);
  pixelFilters(data, 16, 16, [device({ ...shadow!, hide: true } as PixelFilter, cast)]);
  expect(at(data, 16, 5, 5)[3]).toBe(0);
  expect(at(data, 16, 9, 9)).toEqual([0, 0, 255, 255]);

  data = block(16, 4, 10);
  pixelFilters(data, 16, 16, [device({ ...shadow!, inner: true } as PixelFilter, cast)]);
  // The inner shadow shades the edge the picture's own cast copy leaves uncovered.
  expect(at(data, 16, 5, 5)).toEqual([0, 0, 255, 255]);
  expect(at(data, 16, 9, 9)).toEqual([255, 0, 0, 255]);
  expect(at(data, 16, 12, 12)[3]).toBe(0);

  const half = pixelFilter('instanceShadow', { instanceShadow: { ...FILTER_DEFAULTS.instanceShadow, opacity: 0.5 } });
  data = block(16, 4, 10);
  pixelFilters(data, 16, 16, [device(half, cast)]);
  expect(at(data, 16, 12, 12)[3]).toBeGreaterThan(120);
  expect(at(data, 16, 12, 12)[3]).toBeLessThan(135);
});

it('spreads a glow evenly and grows it with strength and quality', () => {
  const glow = (more: object = {}) => pixelFilter('instanceGlow', { instanceGlow: { ...FILTER_DEFAULTS.instanceGlow, color: '#00ff00', ...more } });
  const soft = block(32, 12, 20);
  pixelFilters(soft, 32, 32, [device(glow(), { boxX: 7, boxY: 7 })]);
  const sides = [at(soft, 32, 10, 16), at(soft, 32, 21, 16), at(soft, 32, 16, 10), at(soft, 32, 16, 21)];
  for (const side of sides) {
    expect(side.slice(0, 3)).toEqual([0, 255, 0]);
    expect(side[3]).toBe(sides[0][3]);
  }
  expect(sides[0][3]).toBeGreaterThan(0);
  expect(sides[0][3]).toBeLessThan(255);
  expect(at(soft, 32, 16, 16)).toEqual([255, 0, 0, 255]);
  expect(at(soft, 32, 4, 16)[3]).toBe(0);
  const strong = block(32, 12, 20);
  pixelFilters(strong, 32, 32, [device(glow({ strength: 3 }), { boxX: 7, boxY: 7 })]);
  expect(at(strong, 32, 10, 16)[3]).toBeGreaterThan(sides[0][3]);
  // More passes reach further than one.
  const wide = block(32, 12, 20);
  pixelFilters(wide, 32, 32, [device(glow({ quality: 3 }), { boxX: 7, boxY: 7 })]);
  expect(at(soft, 32, 7, 16)[3]).toBe(0);
  expect(at(wide, 32, 7, 16)[3]).toBeGreaterThan(0);
  const inner = block(32, 12, 20);
  pixelFilters(inner, 32, 32, [device(glow({ inner: true, strength: 4 }), { boxX: 7, boxY: 7 })]);
  expect(at(inner, 32, 10, 16)[3]).toBe(0);
  expect(at(inner, 32, 12, 16)[1]).toBeGreaterThan(at(inner, 32, 16, 16)[1]);
  expect(at(inner, 32, 16, 16)).toEqual([255, 0, 0, 255]);
});

it('lights a bevel from its angle and colors gradient filters from their ramp', () => {
  const bevel = pixelFilter('instanceBevel', { instanceBevel: { ...FILTER_DEFAULTS.instanceBevel, highlight: '#ffffff', shadow: '#000000', strength: 4 } });
  let data = block(32, 8, 24);
  pixelFilters(data, 32, 32, [device(bevel, { dx: 3, dy: 3 })]);
  // Light falls from the upper left: highlight there, shadow at the lower right, both inside.
  expect(at(data, 32, 9, 9)).toEqual([255, 255, 255, 255]);
  expect(at(data, 32, 22, 22)).toEqual([0, 0, 0, 255]);
  expect(at(data, 32, 16, 16)).toEqual([255, 0, 0, 255]);
  expect(at(data, 32, 6, 6)[3]).toBe(0);
  expect(at(data, 32, 25, 25)[3]).toBe(0);

  data = block(32, 8, 24);
  pixelFilters(data, 32, 32, [device({ ...bevel!, type: 'outer' } as PixelFilter, { dx: 3, dy: 3 })]);
  expect(at(data, 32, 6, 6)).toEqual([255, 255, 255, 255]);
  expect(at(data, 32, 25, 25)).toEqual([0, 0, 0, 255]);
  expect(at(data, 32, 9, 9)).toEqual([255, 0, 0, 255]);

  const glow = pixelFilter('instanceGradientGlow', { instanceGradientGlow: { ...FILTER_DEFAULTS.instanceGradientGlow, distance: 0,
    stops: [{ offset: 0, color: '#0000ff', opacity: 0 }, { offset: 1, color: '#0000ff' }] } });
  data = block(32, 12, 20);
  pixelFilters(data, 32, 32, [device(glow, { boxX: 7, boxY: 7 })]);
  const edge = at(data, 32, 10, 16);
  expect(edge.slice(0, 3)).toEqual([0, 0, 255]);
  expect(edge[3]).toBeGreaterThan(0);
  expect(edge[3]).toBeLessThan(255);
  expect(at(data, 32, 16, 16)).toEqual([255, 0, 0, 255]);

  const gradientBevel = pixelFilter('instanceGradientBevel', { instanceGradientBevel: { ...FILTER_DEFAULTS.instanceGradientBevel, strength: 4 } });
  data = block(32, 8, 24);
  pixelFilters(data, 32, 32, [device(gradientBevel, { dx: 3, dy: 3 })]);
  // The ramp's first color lies where the angle points, its last color opposite.
  expect(at(data, 32, 22, 22)).toEqual([255, 255, 255, 255]);
  expect(at(data, 32, 9, 9)).toEqual([0, 0, 0, 255]);
  expect(at(data, 32, 16, 16)).toEqual([255, 0, 0, 255]);
});

it('runs filters, Blur and Tint in the order of the effect list', () => {
  const shadow = FILTER_DEFAULTS.instanceShadow, glow = FILTER_DEFAULTS.instanceGlow;
  const { instance } = fixture({ instanceShadow: shadow, instanceGlow: glow, instanceBlur: { x: 3, y: 1 }, instanceTint: { color: '#0000ff', amount: 0.5 } });
  // Without an authored order the list is Tint, Blur, then the filters in their fixed order.
  expect(instancePixelFilters(instance)!.map(f => f.kind)).toEqual(['color', 'blur', 'shadow', 'shadow']);
  expect(instancePixelFilters(instance)![0]).toEqual({ kind: 'color', matrix: [0.5, 0, 0, 0, 0, 0, 0.5, 0, 0, 0, 0, 0, 0.5, 0, 127.5, 0, 0, 0, 1, 0] });
  expect(instancePixelFilters(instance)![1]).toEqual({ kind: 'blur', blurX: 3, blurY: 1, passes: 1 });
  instance.instanceEffectOrder = ['glow', 'shadow', 'blur', 'tint'];
  const ordered = instancePixelFilters(instance)!;
  expect(ordered.map(f => f.kind)).toEqual(['shadow', 'shadow', 'blur', 'color']);
  expect(ordered[0]).toMatchObject({ color: [255, 0, 0, 1], distance: 0 });
  expect(ordered[1]).toMatchObject({ color: [0, 0, 0, 1], distance: 5, angle: 45 });
  // Blur or Tint alone still paint the way they always have.
  expect(instancePixelFilters({ ...instance, instanceShadow: undefined, instanceGlow: undefined })).toBeUndefined();
  expect(filterReach(ordered)).toEqual({ x: 2.5 + 1 + 2.5 + 5 + 1 + 3 + 1, y: 2.5 + 1 + 2.5 + 5 + 1 + 1 + 1 });

  // A tint listed after a shadow colors the shadow too.
  const after = block(16, 4, 10), before = block(16, 4, 10);
  const tint = ordered[3], cast = device(ordered[1], { dx: 4, dy: 4 });
  pixelFilters(after, 16, 16, [cast, device(tint)]);
  pixelFilters(before, 16, 16, [device(tint), cast]);
  expect(at(after, 16, 12, 12)).toEqual([0, 0, 128, 255]);
  expect(at(before, 16, 12, 12)).toEqual([0, 0, 0, 255]);
  expect(at(before, 16, 5, 5)).toEqual([128, 0, 128, 255]);
});

it('paints a filtered instance as one picture and leaves buttons and hidden filters alone', () => {
  const { project, instance, symbol } = fixture({ instanceShadow: FILTER_DEFAULTS.instanceShadow, instanceBlur: 4, instanceTint: { color: '#00ff00', amount: 1 } });
  const items: SymbolPaintItem[] = [];
  expandSymbols(project, [instance], 0, undefined, undefined, undefined, items);
  expect(items).toHaveLength(1);
  const [item] = items;
  if (item.kind !== 'masked-symbol') throw Error('Expected one composited symbol.');
  expect(item.filters!.map(f => f.kind)).toEqual(['color', 'blur', 'shadow']);
  expect(item.blurRadius).toBeUndefined();
  expect(item.tint).toBeUndefined();
  // The selection picture leaves room for the shadow.
  const bounds = selectionSymbolRasterBounds(items, 0)!, plain: SymbolPaintItem[] = [];
  expandSymbols(project, [{ ...instance, instanceShadow: undefined, instanceBlur: undefined, instanceTint: undefined }], 0, undefined, undefined, undefined, plain);
  const bare = selectionSymbolRasterBounds(plain, 0)!;
  expect(bare.right - bounds.right).toBeLessThanOrEqual(-12);
  expect(bounds.top - bare.top).toBeLessThanOrEqual(-12);

  const hidden: SymbolPaintItem[] = [];
  expandSymbols(project, [{ ...instance, instanceHiddenEffects: ['shadow'] }], 0, undefined, undefined, undefined, hidden);
  expect(hidden[0]).toMatchObject({ kind: 'masked-symbol', blurRadius: 4, tint: { color: '#00ff00', amount: 1 } });
  expect((hidden[0] as { filters?: unknown }).filters).toBeUndefined();

  symbol.buttonStates = { up: 0, over: 0, down: 0, hit: 0 } as never;
  const button: SymbolPaintItem[] = [];
  expandSymbols(project, [instance], 0, undefined, undefined, undefined, button);
  expect(button.some(entry => entry.kind === 'masked-symbol' && entry.filters)).toBe(false);
  expect(() => encodeSvg({ width: 200, height: 100, background: '#ffffff', assets: [] } as never,
    [{ id: 'layer', visible: true, items }] as never, false, {} as never)).toThrow(/filter effects/);
});

it('scales filters with the view and feeds each tile the reach it needs', () => {
  const calls: { width: number; height: number; filters: readonly DeviceFilter[] }[] = [];
  const view = { a: 2, b: 0, c: 0, d: 2, e: 0, f: 0 };
  const context = (width: number, height: number): Record<string, unknown> => {
    const canvas = { width, height };
    const target: Record<string, unknown> = {
      canvas, globalAlpha: 1, globalCompositeOperation: 'source-over',
      getTransform: () => view, setTransform() {}, resetTransform() {}, save() {}, restore() {}, drawImage() {}, putImageData() {},
      getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
      createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
    };
    return target;
  };
  const target = context(200, 200);
  (target.canvas as Record<string, unknown>).ownerDocument = { createElement: () => {
    const tile = context(0, 0);
    return Object.assign(tile.canvas as object, { getContext: () => tile });
  } };
  const filters = instancePixelFilters(fixture({ instanceShadow: { ...FILTER_DEFAULTS.instanceShadow, angle: 90, distance: 6, quality: 2 }, instanceBlur: 3 }).instance)!;
  paintBoxBlur(target as never, { blurRadius: 0, opacity: 1, filters, worldBounds: { left: 30, top: 30, right: 50, bottom: 50 } }, () => {}, 0, undefined,
    (_data, width, height, list) => { calls.push({ width, height, filters: list }); });
  expect(calls).toHaveLength(1);
  const [{ width, height, filters: used }] = calls;
  // Blur 3 becomes a 13 pixel box at twice the size; the shadow's blur 5 a 10 pixel box cast 12 pixels down.
  expect(used.map(f => [f.kind, f.boxX, f.boxY, f.dx, f.dy])).toEqual([['blur', 13, 13, 0, 0], ['shadow', 10, 10, 0, 12]]);
  const reachX = 6 + 5 * 2, reachY = 6 + 5 * 2 + 12;
  // The painted area grows by the reach, and each tile reads that much again around itself.
  expect(width).toBe(40 + 4 + 4 * reachX);
  expect(height).toBe(40 + 4 + 4 * reachY);
});

it('tweens filters between keys, fading one in when only one end has it', () => {
  const mix = (a: string, b: string, t: number) => t < 0.5 ? a : b;
  const from = { ...FILTER_DEFAULTS.instanceShadow, blurX: 0, blurY: 10, distance: 0, color: '#000000' };
  const to = { ...FILTER_DEFAULTS.instanceShadow, blurX: 20, blurY: 30, distance: 10, color: '#ff0000', opacity: 0.5, quality: 3 as const, knockout: true as const };
  expect(mixInstanceFilter(from, to, 0.5, mix)).toEqual({ ...from, blurX: 10, blurY: 20, distance: 5, color: '#ff0000', opacity: 0.75 });
  expect(mixInstanceFilter(undefined, to, 0.25, mix)).toEqual({ ...to, blurX: 5, blurY: 7.5, strength: 0.25 });
  expect(mixInstanceFilter(to, undefined, 0.5, mix)).toEqual({ ...to, blurX: 10, blurY: 15, strength: 0.5 });
  expect(mixInstanceFilter(undefined, undefined, 0.5, mix)).toBeUndefined();
  // An overshooting curve cannot leave the legal range.
  expect(mixInstanceFilter(from, to, -2, mix)).toMatchObject({ blurX: 0, blurY: 0, opacity: 1 });
  const adjust = mixInstanceFilter(undefined, { brightness: 40, contrast: -20, saturation: 100, hue: 180 }, 0.5, mix);
  expect(adjust).toEqual({ brightness: 20, contrast: -10, saturation: 50, hue: 90 });
  const ramp = FILTER_DEFAULTS.instanceGradientBevel;
  const moved = { ...ramp, stops: [{ offset: 0.2, color: '#ffffff', opacity: 0.5 }, { offset: 0.7, color: '#ff0000', opacity: 0 }, { offset: 1, color: '#000000' }] };
  expect(mixInstanceFilter(ramp, moved, 0.5, mix)!.stops).toEqual([
    { offset: 0.1, color: '#ffffff', opacity: 0.75 }, { offset: 0.6, color: '#ff0000', opacity: 0 }, { offset: 1, color: '#000000' }]);
  expect(mixInstanceFilter(ramp, { ...ramp, stops: ramp.stops.slice(0, 2) }, 0.5, mix)!.stops).toEqual(ramp.stops);

  const { project, instance } = fixture({ instanceGlow: { ...FILTER_DEFAULTS.instanceGlow, blurX: 4, blurY: 4, color: '#ff0000' } });
  const layer = project.layers[0];
  project.duration = 12;
  const end: Vector = { ...instance, x: 100, instanceGlow: { ...FILTER_DEFAULTS.instanceGlow, blurX: 12, blurY: 20, strength: 3, color: '#0000ff' },
    instanceAdjustColor: { brightness: 0, contrast: 0, saturation: -100, hue: 0 } };
  layer.keys = [{ frame: 0, shapes: [instance] }, { frame: 8, shapes: [end] }];
  const recipe = { start: 0, end: 8, ease: 'linear', symbolContinuity: 'graphics' } as const;
  const [middle] = sampleMotionFrame(project, layer.id, recipe, 4);
  expect(middle).toMatchObject({ x: 60, instanceGlow: { blurX: 8, blurY: 12, strength: 2, color: '#800080', quality: 1 },
    instanceAdjustColor: { brightness: 0, contrast: 0, saturation: -50, hue: 0 } });
  expect(() => validateSymbolMotionEffects(middle)).not.toThrow();
  expect(sampleMotionFrame(project, layer.id, recipe, 0)).toEqual([instance]);
  expect(sampleMotionFrame(project, layer.id, recipe, 8)).toEqual([end]);

  // Each tweened filter gets its own timing lane with a readout of its values.
  layer.liveMotionSpans = [{ id: 'span', start: 0, end: 8, ease: 'linear' }] as never;
  const lanes = timelineLanes(project, layer).map(lane => lane.label);
  expect(lanes).toContain('Glow effect');
  expect(lanes).toContain('Adjust color effect');
  expect(lanes).not.toContain('Drop shadow effect');
  expect(effectSpanValues(layer, { start: 0, end: 8 }, 'glow')).toMatchObject({
    from: [{ label: 'Blur X', value: 4 }, { label: 'Blur Y', value: 4 }, { label: 'Strength', value: 100 }],
    to: [{ label: 'Blur X', value: 12 }, { label: 'Blur Y', value: 20 }, { label: 'Strength', value: 300 }] });
  expect(effectSpanValues(layer, { start: 0, end: 8 }, 'adjust-color')!.from.map(channel => channel.value)).toEqual([0, 0, 0, 0]);
  for (const effect of SYMBOL_EFFECTS.slice(4)) expect(effectTween(effect.id)?.label).toBe(effect.label);
  const shadowChannels = effectTween('shadow')!.channels({ ...instance, instanceShadow: FILTER_DEFAULTS.instanceShadow })!;
  expect(shadowChannels.map(channel => [channel.label, channel.value, channel.neutral])).toEqual([
    ['Blur X', 5, undefined], ['Blur Y', 5, undefined], ['Strength', 100, undefined], ['Angle', 45, 45], ['Distance', 5, 5]]);
});

it('plays filters in the exported web page', () => {
  const { project, instance } = fixture({ instanceBevel: FILTER_DEFAULTS.instanceBevel, instanceAdjustColor: { brightness: 10, contrast: 0, saturation: 0, hue: 0 } });
  const html = exportHTML(project);
  expect(html).toContain('pixelFilters=function pixelFilters(');
  expect(html).toContain('"kind":"bevel"');
  expect(html).toContain('"kind":"color"');
  const plain = exportHTML({ ...project, layers: [{ ...project.layers[0], keys: [{ frame: 0, shapes: [{ ...instance, instanceBevel: undefined, instanceAdjustColor: undefined }] }] }] });
  expect(plain).not.toContain('"kind":"bevel"');
});
