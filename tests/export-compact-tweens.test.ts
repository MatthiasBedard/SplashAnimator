import { expect, it } from 'vitest';
import runtime from 'virtual:splash-tween-runtime';
import { exportWebFolder, type WebDataOptions } from '../packages/export-web/src';
import { expandAnimationPaint, compactAnimationPaint } from '../packages/export-web/src/compact-paint';
import type { CompactTweenData } from '../packages/export-web/src/tween-runtime';
import { captureLiveMotionTimeline, prepareCreateLiveMotionSpans } from '../packages/animation/src/live-motion';
import { groupDrawingPaint, symbolInstance } from '../packages/geometry/src/symbols';
import { renderData } from '../packages/stage/src/render-data';
import { newLayer, newProject, validateProject, type LiveMotionSpan, type Project, type SymbolDefinition, type Vector } from '../packages/document/src';
import { rebakeSymbolLiveTweens } from '../packages/animation/src/symbol-live-motion';
import { defaultCamera } from '../packages/document/src/camera';
import { prepareTimelineTween } from '../apps/editor/src/timeline-tween';
import { composeScopedSymbolProject, finishSymbolScene, prepareSymbolScene } from '../apps/editor/src/symbol-scene-scope';

const base = { rotation: 0, stroke: '#1a1a1a', strokeWidth: 1.5, points: [] as Vector['points'] };
const rect: Vector = { ...base, id: 'rect', kind: 'rectangle', x: 10.123, y: 20.456, width: 60.789, height: 30.321, fill: '#3366ff', opacity: 1,
  gradient: { kind: 'linear', from: { x: 0.111, y: 12.3456 }, to: { x: 60.987, y: 12.3456 }, stops: [
    { offset: 0, color: '#0044cc' }, { offset: 0.618034, color: '#33ccff', opacity: 0.8765 }, { offset: 1, color: '#ffffff' }] } };
function star(n: number, r1: number, r2: number, phase: number) {
  return Array.from({ length: n * 2 }, (_, i) => {
    const r = i % 2 ? r2 : r1, a = phase + (i * Math.PI) / n;
    return { x: 100 + r * Math.cos(a), y: 100 + r * Math.sin(a) };
  });
}
function movie(duration: number, layers: { id: string; keys: Project['layers'][number]['keys']; guideLayer?: true }[], spans: { layerId: string; span: LiveMotionSpan }[]): Project {
  const p = newProject();
  p.width = 400; p.height = 300; p.fps = 24; p.duration = duration;
  p.layers = layers.map(({ id, keys, guideLayer }) => ({ ...newLayer(id), id, keys, ...(guideLayer ? { guideLayer } : {}) }));
  return prepareCreateLiveMotionSpans(p, spans);
}
const easedMotion = () => movie(25, [{ id: 'a', keys: [{ frame: 0, shapes: [rect] }, { frame: 20, shapes: [{ ...rect, x: 250.5, y: 180.25, rotation: -63.4, opacity: 0.37 }] }] }],
  [{ layerId: 'a', span: { id: 't', start: 0, end: 20, ease: 'in-out', options: { affine: true, paint: true } } }]);
const pathMotion = () => movie(70, [{ id: 'a', keys: [{ frame: 0, shapes: [rect] }, { frame: 60, shapes: [{ ...rect, x: 300, y: 40 }] }] }],
  [{ layerId: 'a', span: { id: 't', start: 0, end: 60, ease: 'out', options: { affine: true },
    path: { startX: 40, startY: 160, endX: -60, endY: 120, waypoints: [{ x: 120, y: 200 }, { x: 220, y: -30 }], curvedWaypoints: true, tangent: true } } }]);
const guideMotion = () => movie(20, [
  { id: 'a', keys: [{ frame: 0, shapes: [{ ...rect, x: 10, y: 20 }] }, { frame: 16, shapes: [{ ...rect, x: 290, y: 60, rotation: 75, fill: '#ff2200', opacity: 0.5 }] }] },
  { id: 'route', guideLayer: true, keys: [{ frame: 0, shapes: [{ ...base, id: 'guide', kind: 'path', x: 0, y: 0, width: 300, height: 200, fill: '#000000',
    points: [{ x: 10, y: 20 }, { x: 120, y: 260 }, { x: 290, y: 60 }], closed: false }] }] },
], [{ layerId: 'a', span: { id: 't', start: 0, end: 16, ease: 'linear', options: { affine: true, paint: true }, guide: { layerId: 'route', frame: 0, shapeId: 'guide' } } }]);
const shapeTween = (points = 30, frames = 24) => movie(frames + 1, [{ id: 'm', keys: [
  { frame: 0, shapes: [{ ...base, id: 'blob', kind: 'polygon', x: 20, y: 20, width: 200, height: 200, fill: '#22aa66', contours: [star(points, 90, 60, 0)] }] },
  { frame: frames, shapes: [{ ...base, id: 'blob', kind: 'polygon', x: 150, y: 60, width: 200, height: 200, fill: '#aa2266', contours: [star(points, 70, 95, 0.3)] }] },
] }], [{ layerId: 'm', span: { id: 't', start: 0, end: frames, ease: 'in', options: { affine: true, nodes: true, paint: true } } }]);
/** A symbol with a live tween on its own timeline, tweened on the scene beside a plain tween. */
function nestedSymbol(): Project {
  const p = newProject();
  p.duration = 12;
  const art: Vector = { ...base, id: 'art', kind: 'rectangle', x: 0, y: 0, width: 40, height: 30, fill: '#ff0000' };
  const definition: SymbolDefinition = { id: 'clip', name: 'Clip', width: 200, height: 120, shapes: [structuredClone(art)],
    timeline: { duration: 12, keys: [{ frame: 8, shapes: [{ ...structuredClone(art), x: 80, y: 40 }] }] } };
  p.symbols = [definition];
  p.layers[0].drawingMode = 'object';
  p.layers[0].keys = [{ frame: 0, shapes: [symbolInstance(definition, 100, 50)] }];
  const opened = prepareSymbolScene(p, definition)!;
  const edited = prepareTimelineTween(opened.project, '@base', { start: 0, end: 8, kind: 'motion', affine: true, createEndpoints: false, ease: 'linear' }, undefined, definition.id);
  const composed = composeScopedSymbolProject(p, [finishSymbolScene(definition, opened.original, edited)]);
  const instance: Vector = { ...composed.layers[0].keys[0].shapes[0], symbolPlayback: { mode: 'loop', firstFrame: 0 } };
  composed.layers[0].keys = [{ frame: 0, shapes: [instance] }, { frame: 10, shapes: [{ ...instance, x: 220, y: 140, rotation: 30, symbolPlayback: { mode: 'loop', firstFrame: 10 } }] }];
  const plain = newLayer('Plain');
  plain.id = 'plain';
  plain.keys = shapeTween(20, 10).layers[0].keys;
  composed.layers.push(plain);
  return prepareCreateLiveMotionSpans(composed, [
    { layerId: composed.layers[0].id, span: { id: 'outer', start: 0, end: 10, ease: 'in', symbolContinuity: 'graphics', options: { affine: true } } },
    { layerId: 'plain', span: { id: 'plain', start: 0, end: 10, ease: 'out', options: { affine: true, nodes: true, paint: true } } },
  ]);
}

const star1 = (id: string, points = 20): Vector => ({ ...base, id, kind: 'polygon', x: 0, y: 0, width: 200, height: 200, fill: '#22aa66', contours: [star(points, 90, 60, 0)] });
const star2 = (id: string, points = 20): Vector => ({ ...star1(id, points), x: 40, y: 30, fill: '#aa2266', contours: [star(points, 70, 95, 0.3)] });
/** A symbol whose own timeline holds a shape tween, with its in-between frames saved as the editor saves them. */
function tweenedSymbol(id: string, frames: number, extra: Partial<SymbolDefinition> = {}, points = 20): SymbolDefinition {
  const definition: SymbolDefinition = { id, name: id, width: 200, height: 200, shapes: [star1(id + '-art', points)],
    timeline: { duration: frames + 2, keys: [{ frame: frames, shapes: [star2(id + '-art', points)] }],
      liveMotionSpans: [{ id: id + '-tween', start: 0, end: frames, ease: 'in-out', options: { affine: true, nodes: true, paint: true } }] }, ...extra };
  return rebakeSymbolLiveTweens([definition], definition);
}
function stage(symbols: SymbolDefinition[], shapes: Vector[], duration = 12): Project {
  const p = newProject();
  p.width = 400; p.height = 300; p.duration = duration;
  p.symbols = symbols;
  p.layers[0].keys = [{ frame: 0, shapes }];
  return validateProject(p);
}
const placed = (definition: SymbolDefinition, extra: Partial<Vector> = {}): Vector =>
  ({ ...symbolInstance(definition, 60, 40), width: 150, height: 120, rotation: 20, ...extra });
const inGraphic = () => { const d = tweenedSymbol('graphic', 8); return stage([d], [placed(d)]); };
const inMovieClip = () => { const d = tweenedSymbol('clip', 8, { defaultPlayback: 'movie' }); return stage([d], [placed(d, { symbolPlayback: { mode: 'movie', firstFrame: 0 } })]); };
/** A movie clip holding another symbol is compiled per clip frame instead of as shared artwork. */
function inMovieClipWithSymbols() {
  const plain: SymbolDefinition = { id: 'plain', name: 'plain', width: 40, height: 30, shapes: [{ ...rect, id: 'plain-art', x: 0, y: 0 }] };
  const clip = tweenedSymbol('clip', 8, { defaultPlayback: 'movie' });
  clip.timeline!.layers = [{ ...newLayer('Nested'), id: 'nested-layer', keys: [{ frame: 0, shapes: [{ ...symbolInstance(plain, 10, 10), id: 'nested' }] }] }];
  return stage([plain, clip], [placed(clip, { symbolPlayback: { mode: 'movie', firstFrame: 0 } })]);
}
function inNestedSymbol() {
  const inner = tweenedSymbol('inner', 8);
  const outer: SymbolDefinition = { id: 'outer', name: 'outer', width: 300, height: 300,
    shapes: [{ ...symbolInstance(inner, 30, 10), rotation: -15, opacity: 0.8 }], timeline: { duration: 12, keys: [] } };
  return stage([inner, outer], [placed(outer, { opacity: 0.9 })]);
}
function inButtonState() {
  // Over, Down and Hit fall inside the button's own tween, and Over also shows a movie clip that tweens.
  const rollover = tweenedSymbol('rollover', 20, { defaultPlayback: 'movie' });
  const button = tweenedSymbol('button', 6, { buttonStates: { up: 0, over: 2, down: 4, hit: 5 } });
  button.timeline!.layers = [{ ...newLayer('Rollover'), id: 'roll', keys: [{ frame: 0, shapes: [] },
    { frame: 2, shapes: [{ ...symbolInstance(rollover, 20, 20), id: 'roll-clip', symbolPlayback: { mode: 'movie', firstFrame: 0 } }] }, { frame: 3, shapes: [] }] }];
  return stage([rollover, button], [placed(button)]);
}
/** Button states holding their own tween and another button, which plays through the button-child view. */
function inButtonWithNestedButton() {
  const kid: SymbolDefinition = { id: 'kid', name: 'kid', width: 40, height: 30, shapes: [{ ...rect, id: 'kid-face', x: 0, y: 0 }],
    timeline: { duration: 4, keys: [] }, buttonStates: { up: 0, over: 1, down: 2, hit: 3 } };
  const rollover = tweenedSymbol('rollover', 20, { defaultPlayback: 'movie' });
  const button = tweenedSymbol('button', 6, { buttonStates: { up: 0, over: 2, down: 4, hit: 5 } });
  button.timeline!.layers = [{ ...newLayer('Kid'), id: 'kid-layer', keys: [{ frame: 0, shapes: [{ ...symbolInstance(kid, 120, 20), id: 'kid-use' }] }] },
    { ...newLayer('Rollover'), id: 'roll', keys: [{ frame: 0, shapes: [] },
      { frame: 2, shapes: [{ ...symbolInstance(rollover, 20, 20), id: 'roll-clip', symbolPlayback: { mode: 'movie', firstFrame: 0 } }] }, { frame: 3, shapes: [] }] }];
  return stage([kid, rollover, button], [placed(button)]);
}
/** The same movie with a plain button on its own layer, so playback is compiled button-aware. */
function withButton(make: () => Project) {
  return () => {
    const p = make();
    const button: SymbolDefinition = { id: 'plain-button', name: 'Button', width: 40, height: 30, shapes: [{ ...rect, id: 'face', x: 0, y: 0 }],
      timeline: { duration: 4, keys: [1, 2, 3].map((frame) => ({ frame, shapes: [{ ...rect, id: 'face', x: 0, y: 0, fill: '#ff' + frame + '000' }] })) },
      buttonStates: { up: 0, over: 1, down: 2, hit: 3 } };
    p.symbols = [...(p.symbols ?? []), button];
    p.layers.push({ ...newLayer('Buttons'), id: 'buttons', keys: [{ frame: 0, shapes: [{ ...symbolInstance(button, 300, 250), id: 'play' }] }] });
    return validateProject(p);
  };
}
function underLayerMask() {
  const p = shapeTween();
  p.layers.push({ ...newLayer('Mask'), id: 'mask', keys: [{ frame: 0, shapes: [{ ...rect, id: 'window', x: 50, y: 50, width: 200, height: 150 }] }] });
  p.layerMasks = [{ maskLayerId: 'mask', layerIds: ['m'] }];
  return validateProject(p);
}
function insideMaskedSymbol() {
  const definition = tweenedSymbol('masked', 8);
  definition.timeline!.layers = [{ ...newLayer('Mask'), id: 'mask', keys: [{ frame: 0, shapes: [{ ...rect, id: 'window', x: 20, y: 20, width: 120, height: 100 }] }] }];
  definition.timeline!.layerMasks = [{ maskLayerId: 'mask', layerIds: ['@base'] }];
  return stage([definition], [placed(definition)]);
}
/** A symbol instance moved by a motion tween on the main timeline (its artwork does not change). */
function movedInstance(symbols: SymbolDefinition[], definition: SymbolDefinition, movie: boolean, frames = 40, loop = false) {
  const p = stage(symbols, [], frames + 2);
  p.layers[0].drawingMode = 'object';
  const playback = movie ? { mode: 'movie' as const, firstFrame: 0 } : { mode: loop ? 'loop' as const : 'single' as const, firstFrame: 0 };
  const instance: Vector = { ...placed(definition), id: 'moved', symbolPlayback: playback };
  p.layers[0].keys = [{ frame: 0, shapes: [instance] },
    { frame: frames, shapes: [{ ...instance, x: 180, y: 110, rotation: -35 }] }];
  return prepareCreateLiveMotionSpans(p, [{ layerId: p.layers[0].id,
    span: { id: 'move', start: 0, end: frames, ease: 'in-out', symbolContinuity: movie ? 'movies' : 'graphics', options: { affine: true } } }]);
}
/** Static symbol artwork of many small parts: each moved pose costs a few fields per part when baked. */
const heavyArt = (id: string): SymbolDefinition => ({ id, name: id, width: 200, height: 200,
  shapes: Array.from({ length: 10 }, (_, k) => ({ ...star1(id + '-part' + k, 4), x: (k % 5) * 30, y: Math.floor(k / 5) * 40, width: 40, height: 40 })) });
/** Main timeline masks keep symbol artwork expanded per frame instead of shared. */
function masked(p: Project) {
  p.layers.push({ ...newLayer('Mask'), id: 'mask', keys: [{ frame: 0, shapes: [{ ...rect, id: 'window', x: 0, y: 0, width: 400, height: 300 }] }] });
  p.layerMasks = [{ maskLayerId: 'mask', layerIds: [p.layers[0].id] }];
  return validateProject(p);
}
const movedGraphic = () => { const d = heavyArt('graphic'); return movedInstance([d], d, false); };
/** A graphic symbol holding another symbol (two levels), moved by a tween. */
const movedNestedGraphic = () => {
  const inner = heavyArt('inner');
  const outer: SymbolDefinition = { id: 'outer', name: 'outer', width: 300, height: 300,
    shapes: [{ ...symbolInstance(inner, 30, 10), id: 'inner-use', rotation: -15, opacity: 0.8 }, star1('outer-art', 30)] };
  return movedInstance([inner, outer], outer, false);
};
/** A movie clip holding its own artwork and another symbol, moved by a tween. */
const movedClip = () => {
  const inner = heavyArt('inner');
  const clip: SymbolDefinition = { ...heavyArt('clip'), defaultPlayback: 'movie', timeline: { duration: 3, keys: [],
    layers: [{ ...newLayer('Nested'), id: 'nested-layer', keys: [{ frame: 0, shapes: [{ ...symbolInstance(inner, 10, 10), id: 'nested', rotation: 10 }] }] }] } };
  return movedInstance([inner, clip], clip, true);
};
/** The same movie seen through a camera layer, as in the editor's 3D camera scenes. */
function withCamera(make: () => Project) {
  return () => {
    const p = make();
    const camera = { ...newLayer('Camera'), id: 'camera', cameraLayer: true as const };
    camera.keys[0].spatial = { camera: { ...defaultCamera }, interpolate: true };
    p.layers.push(camera);
    return validateProject(p);
  };
}
/** A shape tween that starts on a key placed in depth. */
function depthShapeTween() {
  const p = shapeTween();
  p.layers[0].keys[0].spatial = { interpolate: false, depth: { z: 100, resize: false, sort: false, face: false, tilt: false, rx: 0, ry: 0 } };
  return validateProject(p);
}
/** A graphic symbol with its own tween (looping), moved by a tween on the main timeline. */
const movedTweeningGraphic = () => { const d = tweenedSymbol('graphic', 8, {}, 30); return movedInstance([d], d, false, 40, true); };

const options: WebDataOptions = { decimals: 3, shareArtwork: true };
function exported(project: Project, data: WebDataOptions = options) {
  const files = exportWebFolder(project, undefined, 'fit', undefined, undefined, data);
  const script = String(files.get('data/animation.js'));
  return { script, player: String(files.get('scripts/player.js')), data: JSON.parse(script.slice(script.indexOf('=') + 1).trim().replace(/;$/, '')) };
}
/** The data the player receives: shared artwork expanded, then compact tweens by the bundled runtime. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function played(data: CompactTweenData): any {
  expandAnimationPaint(data);
  const bundle = new Function(`${runtime};return SplashTweens;`)() as { expandCompactTweens(data: CompactTweenData): void };
  bundle.expandCompactTweens(data);
  return data;
}
/** The editor's own sampling of a frame, compiled and rounded as an HTML key. */
function editorFrame(project: Project, layerId: string, frame: number) {
  const view = captureLiveMotionTimeline(() => ({ project, revision: 0 }));
  try {
    const shapes = view.sample(frame).find((track) => track.layerId === layerId)!.key.shapes;
    return JSON.parse(JSON.stringify(compactAnimationPaint(groupDrawingPaint(shapes).map((s) => renderData(s as Vector)), { decimals: 3, shareArtwork: false })));
  } finally {
    view.dispose();
  }
}

const LAYER = 'first layer';
for (const [name, make, layers, where] of [
  ['motion tween with easing', easedMotion, ['a'], 'layers'],
  ['motion tween on a motion path', pathMotion, ['a'], 'layers'],
  ['motion tween on a guide layer', guideMotion, ['a'], 'layers'],
  ['shape tween', () => shapeTween(), ['m'], 'layers'],
  ['tween of a symbol holding its own tween, beside a plain tween', nestedSymbol, ['@base', 'plain'], 'layers'],
  ['tween inside a graphic symbol', inGraphic, ['@base'], 'sharedArtwork'],
  ['tween inside a movie clip', inMovieClip, ['@base'], 'sharedArtwork'],
  ['tween inside a movie clip that holds other symbols', inMovieClipWithSymbols, ['@base'], 'movieFrames'],
  ['tween inside a symbol nested two levels deep', inNestedSymbol, ['@base'], 'layers'],
  ['tween inside button states', inButtonState, ['@base', '@base'], 'buttons'],
  ['tween inside the states of a button that holds another button', inButtonWithNestedButton, ['@base', '@base'], 'buttons'],
  ['tween inside a movie clip, in a movie with a button', withButton(inMovieClip), ['@base'], 'movieFrames'],
  ['tween inside a graphic symbol, in a movie with a button', withButton(inGraphic), ['@base'], 'layers'],
  ['tween inside a symbol nested two levels deep, in a movie with a button', withButton(inNestedSymbol), ['@base'], 'layers'],
  ['main timeline shape tween, in a movie with a button', withButton(() => shapeTween()), ['m'], 'layers'],
  ['main timeline shape tween under a layer mask', underLayerMask, ['m'], 'layers'],
  ['tween inside a symbol with a layer mask', insideMaskedSymbol, ['@base'], 'layers'],
  ['graphic symbol nested two levels deep moved by a tween, under a layer mask', () => masked(movedNestedGraphic()), [LAYER], 'layers'],
  ['graphic symbol moved by a tween, in a movie with a button', withButton(movedGraphic), [LAYER], 'layers'],
  ['graphic symbol nested two levels deep moved by a tween, in a movie with a button', withButton(movedNestedGraphic), [LAYER], 'layers'],
  ['movie clip moved by a tween, in a movie with a button', withButton(movedClip), [LAYER], 'movieFrames'],
  ['movie clip moved by a tween, under a layer mask', () => masked(movedClip()), [LAYER], 'movieFrames'],
  ['main timeline shape tween, seen through a camera', withCamera(() => shapeTween()), ['m'], 'layers'],
  ['shape tween starting on a depth key, seen through a camera', withCamera(depthShapeTween), ['m'], 'layers'],
  ['tween inside a graphic symbol that a tween moves, seen through a camera', withCamera(movedTweeningGraphic), ['@base', LAYER], 'layers'],
] as const) {
  it(`rebuilds every baked frame of a ${name} on page load`, () => {
    const project = make();
    const compactLayers = layers.map((id) => (id === LAYER ? project.layers[0].id : id));
    const baked = exported(project);
    // A one-character runtime stands in for the bundle in the player; the real bundle expands the data.
    const compact = exported(project, { ...options, compactTweens: { runtime: 'x' } });
    expect(compact.data.tweens.map((tween: { layerId: string }) => tween.layerId).sort()).toEqual([...compactLayers].sort());
    expect(compact.player).toContain('x;SplashTweens.expandCompactTweens(p);');
    expect(JSON.stringify(compact.data[where])).toContain('"$tw"');
    const page = played(compact.data), reference = played(baked.data);
    expect(page).toEqual(reference);
    if (project.layers.some((layer) => layer.cameraLayer)) {
      // Camera fields come from the rebuilt shape, and a moved symbol's own tween samples the moved instance.
      expect(compact.script).toContain('"$cam":1');
      if (layers.length > 1) expect(compact.script).toContain('"$in":[[');
      return;
    }
    // Main timeline tweens also match the editor's own live sampling.
    for (const source of project.layers.filter((item) => item.liveMotionSpans?.length && compactLayers.includes(item.id as never) &&
      !item.keys[0].shapes.some((shape) => shape.kind === 'symbol'))) {
      const layerId = source.id, layer = page.layers.find((item: { id: string }) => item.id === layerId)!;
      const span = source.liveMotionSpans![0];
      for (let frame = span.start + 1; frame < span.end; frame++)
        expect(layer.keys.find((key: { frame: number }) => key.frame === frame).shapes, `frame ${frame}`).toEqual(editorFrame(project, layerId, frame));
    }
  });
}

it('stores tween recipes with three more decimals than the export', () => {
  const project = withCamera(movedTweeningGraphic)();
  const compact = exported(project, { ...options, compactTweens: { runtime: 'x' } });
  const stored = JSON.stringify([compact.data.tweens, compact.data.tweenPlacements, compact.data.tweenArt ?? []]);
  expect(stored).toMatch(/\d\.\d{6}/);
  expect(stored).not.toMatch(/\d\.\d{7}/);
  expect(played(compact.data)).toEqual(played(exported(project).data));
});

it('rebuilds frames at full precision and with artwork sharing off', () => {
  const project = shapeTween(12, 10);
  for (const data of [{ decimals: undefined, shareArtwork: true }, { decimals: 2, shareArtwork: false }] as WebDataOptions[]) {
    const compact = exported(project, { ...data, compactTweens: { runtime: 'x' } });
    expect(compact.data.tweens).toHaveLength(1);
    expect(played(compact.data)).toEqual(played(exported(project, data).data));
  }
});

it('stores a short tween compactly when asked, even though the export gets larger', () => {
  const project = easedMotion();
  const baked = exported(project);
  expect(baked.player).not.toContain('SplashTweens');
  // The real runtime outweighs one short tween; the option still stores it compactly.
  const compact = exported(project, { ...options, compactTweens: { runtime } });
  expect(compact.data.tweens).toHaveLength(1);
  expect(compact.player).toContain(runtime + ';SplashTweens.expandCompactTweens(p);');
  expect(compact.script.length + compact.player.length).toBeGreaterThan(baked.script.length + baked.player.length);
  expect(played(compact.data)).toEqual(played(baked.data));
});

it('leaves the export unchanged, without the runtime, when no tween can be stored compactly', () => {
  for (const project of [stage([], [rect]), withButton(() => stage([], [rect]))()]) {
    const baked = exported(project), compact = exported(project, { ...options, compactTweens: { runtime } });
    expect(compact.script).toBe(baked.script);
    expect(compact.player).toBe(baked.player);
    expect(compact.player).not.toContain('SplashTweens');
  }
});

it('stores a long shape tween compactly, which makes the export smaller', () => {
  const project = shapeTween(60, 240);
  const baked = exported(project), compact = exported(project, { ...options, compactTweens: { runtime } });
  expect(compact.data.tweens).toHaveLength(1);
  expect(compact.script.length + compact.player.length).toBeLessThan(baked.script.length + baked.player.length);
  // The player script with the runtime inline still compiles.
  expect(() => new Function(compact.player)).not.toThrow();
  expect(played(compact.data)).toEqual(played(baked.data));
}, 60_000);
