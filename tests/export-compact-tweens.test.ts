import { expect, it } from 'vitest';
import runtime from 'virtual:splash-tween-runtime';
import { exportWebFolder, type WebDataOptions } from '../packages/export-web/src';
import { expandAnimationPaint, compactAnimationPaint } from '../packages/export-web/src/compact-paint';
import type { CompactTweenData } from '../packages/export-web/src/tween-runtime';
import { captureLiveMotionTimeline, prepareCreateLiveMotionSpans } from '../packages/animation/src/live-motion';
import { groupDrawingPaint, symbolInstance } from '../packages/geometry/src/symbols';
import { renderData } from '../packages/stage/src/render-data';
import { newLayer, newProject, type LiveMotionSpan, type Project, type SymbolDefinition, type Vector } from '../packages/document/src';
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
const pathMotion = () => movie(25, [{ id: 'a', keys: [{ frame: 0, shapes: [rect] }, { frame: 18, shapes: [{ ...rect, x: 300, y: 40 }] }] }],
  [{ layerId: 'a', span: { id: 't', start: 0, end: 18, ease: 'out', options: { affine: true },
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

for (const [name, make, compactLayers] of [
  ['motion tween with easing', easedMotion, ['a']],
  ['motion tween on a motion path', pathMotion, ['a']],
  ['motion tween on a guide layer', guideMotion, ['a']],
  ['shape tween', () => shapeTween(), ['m']],
  ['tween of a symbol holding its own tween, beside a plain tween', nestedSymbol, ['plain']],
] as const) {
  it(`rebuilds every baked frame of a ${name} on page load`, () => {
    const project = make();
    const baked = exported(project);
    // A one-character runtime makes compact storage smaller, so it is kept; the real bundle expands it.
    const compact = exported(project, { ...options, compactTweens: { runtime: 'x' } });
    expect(compact.data.tweens.map((tween: { layerId: string }) => tween.layerId)).toEqual(compactLayers);
    expect(compact.player).toContain('x;SplashTweens.expandCompactTweens(p);');
    expect(compact.script.length).toBeLessThan(baked.script.length);
    const page = played(compact.data), reference = played(baked.data);
    expect(page).toEqual(reference);
    for (const layerId of compactLayers) {
      const layer = page.layers.find((item: { id: string }) => item.id === layerId)!;
      const span = project.layers.find((item) => item.id === layerId)!.liveMotionSpans![0];
      for (let frame = span.start + 1; frame < span.end; frame++)
        expect(layer.keys.find((key: { frame: number }) => key.frame === frame).shapes, `frame ${frame}`).toEqual(editorFrame(project, layerId, frame));
    }
  });
}

it('rebuilds frames at full precision and with artwork sharing off', () => {
  const project = shapeTween(12, 10);
  for (const data of [{ decimals: undefined, shareArtwork: true }, { decimals: 2, shareArtwork: false }] as WebDataOptions[]) {
    const compact = exported(project, { ...data, compactTweens: { runtime: 'x' } });
    expect(compact.data.tweens).toHaveLength(1);
    expect(played(compact.data)).toEqual(played(exported(project, data).data));
  }
});

it('keeps baked frames when compact storage is not smaller, and without the option', () => {
  const project = easedMotion();
  const baked = exported(project);
  // The real runtime outweighs one short tween.
  const fallback = exported(project, { ...options, compactTweens: { runtime } });
  expect(fallback.script).toBe(baked.script);
  expect(fallback.player).toBe(baked.player);
  expect(baked.player).not.toContain('SplashTweens');
});

it('stores a long shape tween compactly when that makes the export smaller', () => {
  const project = shapeTween(60, 240);
  const baked = exported(project), compact = exported(project, { ...options, compactTweens: { runtime } });
  expect(compact.data.tweens).toHaveLength(1);
  expect(compact.script.length + compact.player.length).toBeLessThan(baked.script.length + baked.player.length);
  // The player script with the runtime inline still compiles.
  expect(() => new Function(compact.player)).not.toThrow();
  expect(played(compact.data)).toEqual(played(baked.data));
}, 60_000);
