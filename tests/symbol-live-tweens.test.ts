import { expect, it } from 'vitest';
import {
  newLayer,
  newProject,
  symbolAuthoredLayers,
  validateProject,
  type Layer,
  type Project,
  type SymbolDefinition,
  type Vector,
} from '../packages/document/src';
import { prepareLibraryDeletion } from '../packages/document/src/delete-library-items';
import { expandSymbols, symbolFrame, symbolInstance } from '../packages/geometry/src/symbols';
import { createMotionFrameSampler } from '../packages/animation/src/motion-frames';
import { prepareUpdateLiveMotionSpans } from '../packages/animation/src/live-motion';
import { assignFolder, createFolder } from '../packages/animation/src/folders';
import { createBasicMotionSpan } from '../packages/animation/src/motion-spans';
import { sameMotionArtwork } from '../packages/animation/src/motion-ownership';
import { prepareTimelineTween } from '../apps/editor/src/timeline-tween';
import { prepareTimelineFrameInsertion } from '../apps/editor/src/timeline-keyframe';
import { readFile } from 'node:fs/promises';
import { encodeEmbeddedFont } from '../packages/document/src/embedded-font';
import {
  addScopedAssets,
  scopedAssets,
  composeScopedSymbolProject,
  finishSymbolScene,
  prepareSymbolScene,
} from '../apps/editor/src/symbol-scene-scope';
import { exportHTML } from '../packages/export-web/src';

const art: Vector = {
  id: 'art', kind: 'rectangle', x: 0, y: 0, width: 40, height: 30, rotation: 0,
  fill: '#ff0000', stroke: '#000000', strokeWidth: 0, points: [],
};

/** A scene placing a symbol whose timeline holds `art` at frame 0 and moved at frame 8. */
function scene(): { project: Project; definition: SymbolDefinition } {
  const project = newProject();
  project.duration = 12;
  const definition: SymbolDefinition = {
    id: 'clip', name: 'Clip', width: 200, height: 120, shapes: [structuredClone(art)],
    timeline: { duration: 12, keys: [{ frame: 8, shapes: [{ ...structuredClone(art), x: 80, y: 40 }] }] },
  };
  project.symbols = [definition];
  project.layers[0].drawingMode = 'object';
  project.layers[0].keys = [{ frame: 0, shapes: [symbolInstance(definition, 100, 50)] }];
  validateProject(project);
  return { project, definition };
}

/** Make a live tween inside the symbol, the way the symbol timeline does, and save it. */
function liveTween() {
  const { project, definition } = scene();
  const opened = prepareSymbolScene(project, definition)!;
  const edited = prepareTimelineTween(opened.project, '@base', {
    start: 0, end: 8, kind: 'motion', affine: true, createEndpoints: false, ease: 'linear',
  }, undefined, definition.id);
  const saved = finishSymbolScene(definition, opened.original, edited);
  const composed = composeScopedSymbolProject(project, [saved]);
  return { project, definition, opened, edited, saved, composed };
}

it('saves a symbol live tween with its recipe and every in-between frame', () => {
  const { edited, saved, composed } = liveTween();
  const span = edited.layers[0].liveMotionSpans![0];
  expect(saved.timeline!.liveMotionSpans).toEqual([span]);
  expect(saved.timeline!.motionSpans).toBeUndefined();
  expect(saved.timeline!.keys.map(key => key.frame)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  expect(composed.schemaVersion).toBe(81);
  validateProject(composed);
  // Playback reads the saved frames, which match the live tween.
  const sampler = createMotionFrameSampler(edited, '@base', span);
  try {
    for (let frame = 0; frame <= 8; frame++)
      expect(sameMotionArtwork(symbolFrame(saved, frame, { mode: 'single', firstFrame: frame }), sampler.sample(frame))).toBe(true);
  } finally {
    sampler.dispose();
  }
});

it('reopens a saved symbol live tween exactly like a main-timeline tween', () => {
  const { composed, saved, edited } = liveTween();
  const definition = composed.symbols![0];
  expect(definition).toEqual(saved);
  const reopened = prepareSymbolScene(composed, definition)!;
  expect(reopened.project.layers[0].keys.map(key => key.frame)).toEqual([0, 8]);
  expect(reopened.project.layers[0].liveMotionSpans).toEqual(edited.layers[0].liveMotionSpans);
  expect(symbolAuthoredLayers(definition)[0].keys.map(key => key.frame)).toEqual([0, 8]);
  expect(finishSymbolScene(definition, reopened.original, reopened.project)).toEqual(definition);
  // Root timeline commands work unchanged: F6 splits the live tween at its drawn pose.
  const split = prepareTimelineFrameInsertion(reopened.project, '@base', 4, 'key', undefined, definition.id);
  expect(split.layers[0].liveMotionSpans!.map(span => [span.start, span.end])).toEqual([[0, 4], [4, 8]]);
  expect(split.layers[0].keys.find(key => key.frame === 4)!.shapes[0].x).toBeCloseTo(40);
  const resaved = finishSymbolScene(definition, reopened.original, split);
  expect(resaved.timeline!.keys.find(key => key.frame === 2)!.shapes[0].x).toBeCloseTo(20);
});

it('requires schema 81 and every saved in-between frame', () => {
  const { composed } = liveTween();
  expect(() => validateProject({ ...composed, schemaVersion: 80 })).toThrow(/schema 81/);
  const missing = structuredClone(composed);
  missing.symbols![0].timeline!.keys = missing.symbols![0].timeline!.keys.filter(key => key.frame !== 5);
  expect(() => validateProject(missing)).toThrow(/in-between frames/);
});

it('turns an older saved symbol tween into a live tween when it draws the same frames', () => {
  const { project, definition } = scene();
  const layers: Layer[] = [{ id: '@base', name: 'Artwork', visible: true, locked: false,
    keys: [{ frame: 0, shapes: definition.shapes }, ...definition.timeline!.keys] }];
  createBasicMotionSpan({ layers, duration: 12 }, ['@base'], 0, 8, 'linear', { paint: true, affine: true });
  const [, ...generated] = layers[0].keys;
  definition.timeline = { duration: 12, keys: generated,
    motionSpans: layers[0].motionSpans!.map(span => ({ ...span, autoRefresh: true })) };
  validateProject(project);
  const opened = prepareSymbolScene(project, definition)!;
  const layer = opened.project.layers[0];
  expect(layer.motionSpans).toBeUndefined();
  expect(layer.liveMotionSpans?.map(span => [span.start, span.end])).toEqual([[0, 8]]);
  expect(layer.keys.map(key => key.frame)).toEqual([0, 8]);
  // Saving it again keeps exactly the frames the symbol played before.
  const saved = finishSymbolScene(definition, opened.original, opened.project);
  saved.timeline!.keys.forEach((key, i) => expect(sameMotionArtwork(key.shapes, generated[i].shapes)).toBe(true));
});

it('redraws a parent symbol live tween when the symbol it moves changes', () => {
  const { project, definition } = scene();
  const child: SymbolDefinition = {
    id: 'child', name: 'Child', width: 40, height: 30, shapes: [structuredClone(art)],
    timeline: { duration: 4, keys: [{ frame: 2, shapes: [{ ...structuredClone(art), fill: '#0000ff' }] }] },
  };
  const at = (x: number) => ({ ...symbolInstance(child, x, 0), id: 'kid' });
  definition.shapes = [at(0)];
  definition.timeline!.keys = [{ frame: 8, shapes: [at(80)] }];
  project.symbols = [child, definition];
  validateProject(project);
  const opened = prepareSymbolScene(project, definition)!;
  const edited = prepareTimelineTween(opened.project, '@base', {
    start: 0, end: 8, kind: 'motion', affine: true, createEndpoints: false, ease: 'linear',
  }, undefined, definition.id);
  const saved = finishSymbolScene(definition, opened.original, edited);
  expect(edited.layers[0].liveMotionSpans![0].symbolContinuity).toBe('graphics');
  const composed = composeScopedSymbolProject(project, [saved]);
  // A stale saved frame is redrawn when the child symbol is saved.
  const stale = structuredClone(composed);
  stale.symbols![1].timeline!.keys[2].shapes[0].x = 999;
  const longer = { ...structuredClone(child), timeline: { ...child.timeline!, duration: 8 } };
  const result = composeScopedSymbolProject(stale, [longer]);
  expect(result.symbols![1].timeline!.keys[2].shapes[0].x).toBeCloseTo(30);
});

it('deleting a symbol a live tween moves drops that tween and keeps its saved frames', () => {
  const { composed } = liveTween();
  const wrapped = structuredClone(composed);
  const child: SymbolDefinition = { id: 'child', name: 'Child', width: 40, height: 30, shapes: [structuredClone(art)] };
  wrapped.symbols!.unshift(child);
  const clip = wrapped.symbols![1];
  for (const key of [{ frame: 0, shapes: clip.shapes }, ...clip.timeline!.keys])
    key.shapes.push({ ...symbolInstance(child, 0, 0), id: 'extra' });
  const { project } = prepareLibraryDeletion(wrapped, [{ kind: 'symbol', id: 'child' }]);
  const after = project.symbols!.find(symbol => symbol.id === 'clip')!;
  expect(after.timeline!.liveMotionSpans).toBeUndefined();
  expect(after.timeline!.keys.map(key => key.frame)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  validateProject(project);
});

it('exports a symbol live tween to HTML', () => {
  const { composed } = liveTween();
  expect(exportHTML(composed)).toContain('<!doctype html>');
  expect(expandSymbols(composed, composed.layers[0].keys[0].shapes, 4)[0].x).toBeCloseTo(140);
});

it('a live tween inside a symbol follows a guide layer, which never draws in output', () => {
  const { project, definition } = scene();
  const opened = prepareSymbolScene(project, definition)!;
  const tweened = prepareTimelineTween(opened.project, '@base', {
    start: 0, end: 8, kind: 'motion', affine: true, createEndpoints: false, ease: 'linear',
  }, undefined, definition.id);
  tweened.layers.push({ id: 'route', name: 'Guide', visible: true, locked: false, guideLayer: true, keys: [{ frame: 0, shapes: [
    { ...structuredClone(art), id: 'guide', kind: 'path', x: 0, y: 0, points: [{ x: 0, y: 0 }, { x: 40, y: 120 }, { x: 80, y: 40 }], closed: false },
  ] }] });
  const span = tweened.layers[0].liveMotionSpans![0];
  const guided = prepareUpdateLiveMotionSpans(tweened, [{ layerId: '@base', spanId: span.id,
    changes: { guide: { layerId: 'route', frame: 0, shapeId: 'guide' } } }]);
  const saved = finishSymbolScene(definition, opened.original, guided);
  expect(saved.timeline!.layers![0]).toMatchObject({ id: 'route', guideLayer: true });
  expect(saved.timeline!.liveMotionSpans![0].guide).toEqual({ layerId: 'route', frame: 0, shapeId: 'guide' });
  const composed = composeScopedSymbolProject(project, [saved]);
  expect(composed.schemaVersion).toBe(81);
  // The saved in-between frame follows the curved guide, not the straight line.
  const sampler = createMotionFrameSampler(guided, '@base', guided.layers[0].liveMotionSpans![0]);
  try {
    const frame = saved.timeline!.keys.find(key => key.frame === 4)!.shapes;
    expect(sameMotionArtwork(frame, sampler.sample(4))).toBe(true);
    expect(frame[0].y).not.toBeCloseTo(20);
  } finally {
    sampler.dispose();
  }
  // Only the tweened artwork draws; the guide path does not.
  expect(symbolFrame(saved, 4, { mode: 'single', firstFrame: 4 }).map(shape => shape.id)).toEqual(['art']);
  const reopened = prepareSymbolScene(composed, composed.symbols![0])!;
  expect(reopened.project.layers.find(layer => layer.id === 'route')?.guideLayer).toBe(true);
  expect(() => validateProject({ ...composed, schemaVersion: 80 })).toThrow();
});

it('symbol timelines keep layer folders, as the main timeline does', () => {
  const { project, definition } = scene();
  const opened = prepareSymbolScene(project, definition)!;
  const edited = structuredClone(opened.project);
  edited.layers.push({ ...newLayer('Upper', edited.layers), keys: [{ frame: 0, shapes: [{ ...structuredClone(art), id: 'top' }] }] });
  const folder = createFolder(edited, 'Parts');
  assignFolder(edited, '@base', folder);
  assignFolder(edited, edited.layers[1].id, folder);
  expect(edited.layers[0].id).toBe('@base');
  const saved = finishSymbolScene(definition, opened.original, edited);
  expect(saved.timeline!.folders).toEqual([expect.objectContaining({ id: folder, name: 'Parts' })]);
  expect(saved.baseLayer?.folderId).toBe(folder);
  expect(saved.timeline!.layers![0].folderId).toBe(folder);
  const composed = composeScopedSymbolProject(project, [saved]);
  expect(composed.schemaVersion).toBe(81);
  validateProject(composed);
  const reopened = prepareSymbolScene(composed, composed.symbols![0])!;
  expect(reopened.project.folders).toEqual(saved.timeline!.folders);
  expect(reopened.project.layers.map(layer => layer.folderId)).toEqual([folder, folder]);
  expect(() => validateProject({ ...composed, schemaVersion: 80 })).toThrow(/schema 81/);
});

it('a font embedded inside a symbol joins the project when the symbol is saved', async () => {
  const bytes = new Uint8Array(await readFile('node_modules/monaco-editor/esm/vs/base/browser/ui/codicons/codicon/codicon.ttf'));
  const font = { name: 'codicon.ttf', family: 'Splash Font Symbol', bytes: bytes.length, dataUrl: encodeEmbeddedFont(bytes) };
  const { project, definition } = scene();
  const opened = prepareSymbolScene(project, definition)!;
  const edited = structuredClone(opened.project);
  addScopedAssets(edited, [{ id: 'font', path: 'assets/fonts/font.json', font }]);
  expect(scopedAssets(opened.original, edited).map(asset => asset.id)).toEqual(['font']);
  const saved = finishSymbolScene(definition, opened.original, edited);
  const composed = composeScopedSymbolProject(project, [saved], scopedAssets(opened.original, edited));
  expect(composed.assets.map(asset => asset.id)).toEqual(['font']);
  validateProject(composed);
});
