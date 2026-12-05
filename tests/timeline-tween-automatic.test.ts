import { expect, it, vi } from 'vitest';
import {
  newProject,
  newLayer,
  MAX_SYMBOL_ARTWORK,
  type Project,
  type Vector,
} from '../packages/document/src';
import { prepareAutomaticTimelineTween as convert } from '../apps/editor/src/timeline-tween-automatic';
import { createMotionFrameSampler } from '../packages/animation/src/motion-frames';
import { expandSymbols, symbolInstance } from '../packages/geometry/src/symbols';
import { matrix, transformVectors, around } from '../packages/geometry/src/affine';
import { prepareTimelineTween } from '../apps/editor/src/timeline-tween';
import { worldPaths } from '../packages/geometry/src/drawing';
import { prepareSymbolScene, finishSymbolScene, scopedNestedDefinitions, composeScopedSymbolProject } from '../apps/editor/src/symbol-scene-scope';
import { prepareTimelineFrameInsertion } from '../apps/editor/src/timeline-keyframe';

function fixture(end = true): Project {
  const p = newProject();
  p.duration = 12;
  p.fps = 4;
  const art: Vector = {
    id: 'art',
    kind: 'rectangle',
    x: 20,
    y: 30,
    width: 40,
    height: 40,
    rotation: 0,
    fill: '#ff0000',
    stroke: '#000000',
    strokeWidth: 0,
    points: [],
  };
  p.layers[0].keys = [
    { frame: 0, shapes: [art] },
    ...(end
      ? [
          { frame: 8, shapes: [{ ...structuredClone(art), x: 100, y: 70 }] },
          { frame: 10, shapes: [] },
        ]
      : []),
  ];
  return p;
}
function geometry(p: Project, frame: number) {
  const layer = p.layers[0],
    span = layer.liveMotionSpans![0],
    sampler = createMotionFrameSampler(p, layer.id, span);
  try {
    return expandSymbols(p, sampler.sample(frame), frame);
  } finally {
    sampler.dispose();
  }
}
it('opens a motion tween on a static symbol and builds editable keys only after explicit insertion', () => {
  const scene = fixture();
  const art = scene.layers[0].keys[0].shapes[0];
  const definition = { id: 'clip', name: 'Clip', width: 100, height: 80, shapes: [art] };
  scene.symbols = [definition];
  const { project, original } = prepareSymbolScene(scene, definition)!;
  const open = convert(project, '@base', 0, 'motion', undefined, undefined, definition.id);
  // Like the scene timeline, the symbol timeline wraps its raw artwork in one new symbol.
  const [wrapper] = scopedNestedDefinitions(original, open);
  expect(wrapper.shapes.map(shape => shape.id)).toEqual([art.id]);
  expect(open.libraryLinks).toEqual(original.libraryLinks);
  const [instance] = open.layers[0].keys[0].shapes;
  expect(open.layers[0].keys).toEqual([{ frame: 0, shapes: [instance], openMotionTween: { affine: true, ease: 'linear' } }]);
  expect(instance).toMatchObject({ kind: 'symbol', symbolId: wrapper.id });
  samePoints(expandSymbols(open, [instance]), [art]);
  expect(open.duration).toBe(1);
  expect(finishSymbolScene(definition, original, open)).toEqual({
    ...definition, shapes: [instance], openMotionTween: { affine: true, ease: 'linear' },
  });
  const result = prepareTimelineFrameInsertion(open, '@base', 3, 'key', undefined, definition.id);
  const authored = finishSymbolScene(definition, original, result);
  expect(project).toEqual(original);
  expect(result.symbols).toEqual([...scene.symbols, wrapper]);
  expect(authored.shapes).toEqual([instance]);
  expect(authored.timeline?.keys.map(key => key.frame)).toEqual([1, 2, 3]);
  expect(authored.timeline?.keys.at(-1)).toEqual({ frame: 3, shapes: [instance] });
  for (const key of authored.timeline!.keys) samePoints(expandSymbols(result, key.shapes), [art]);
  // The symbol saves a live tween, like the scene, plus its in-between frames for playback.
  expect(result.layers[0].liveMotionSpans?.map(span => [span.start, span.end])).toEqual([[0, 3]]);
  expect(result.layers[0].keys.map(key => key.frame)).toEqual([0, 3]);
  expect(authored.timeline?.motionSpans).toBeUndefined();
  expect(authored.timeline?.liveMotionSpans).toEqual(result.layers[0].liveMotionSpans);
  const saved = composeScopedSymbolProject(scene, [authored, ...scopedNestedDefinitions(original, result)]);
  expect(saved.schemaVersion).toBe(81);
  expect(saved.symbols!.find(symbol => symbol.id === wrapper.id)).toEqual(wrapper);
  expect(convert(result, '@base', 1, 'motion', undefined, undefined, definition.id)).toEqual(result);
});
it('wraps raw artwork in a symbol for a bounded motion tween on a symbol timeline, as on the scene', () => {
  const scene = fixture();
  const [start, end] = scene.layers[0].keys;
  const definition = {
    id: 'clip', name: 'Clip', width: 200, height: 120, shapes: structuredClone(start.shapes),
    timeline: { duration: 12, keys: [end, { frame: 10, shapes: [] }].map(key => structuredClone(key)) },
  };
  // The same artwork tweens on the scene and inside the symbol.
  const root = convert(scene, scene.layers[0].id, 0, 'motion');
  scene.symbols = [definition];
  const { project, original } = prepareSymbolScene(scene, definition)!;
  const [local] = project.layers;
  const nested = convert(project, local.id, 0, 'motion', undefined, undefined, definition.id);
  const [wrapper] = scopedNestedDefinitions(original, nested);
  const [sceneWrapper] = root.symbols!;
  expect(wrapper.shapes).toEqual(sceneWrapper.shapes);
  const layer = nested.layers.find(item => item.id === local.id)!;
  for (const at of [0, 8]) {
    const key = layer.keys.find(item => item.frame === at)!;
    expect(key.shapes).toHaveLength(1);
    expect(key.shapes[0]).toMatchObject({ kind: 'symbol', symbolId: wrapper.id });
    samePoints(expandSymbols(nested, key.shapes), local.keys.find(item => item.frame === at)!.shapes);
  }
  expect(layer.liveMotionSpans?.map(span => [span.start, span.end])).toEqual([[0, 8]]);
  // The symbol's live tween follows the same path as the scene's live tween.
  samePoints(geometry({ ...nested, layers: [layer] }, 3), geometry(root, 3));
  // Saving keeps that in-between frame for playback.
  const saved = finishSymbolScene(definition, original, nested);
  samePoints(expandSymbols(nested, saved.timeline!.keys.find(key => key.frame === 3)!.shapes), geometry(root, 3));
  expect(project).toEqual(original);
});
it('upgrades an existing raw-artwork motion tween in a symbol to a symbol, as on the scene', () => {
  const scene = fixture();
  const [start, end] = scene.layers[0].keys;
  const definition = {
    id: 'clip', name: 'Clip', width: 200, height: 120, shapes: structuredClone(start.shapes),
    timeline: { duration: 12, keys: [end, { frame: 10, shapes: [] }].map(key => structuredClone(key)) },
  };
  scene.symbols = [definition];
  const { project, original } = prepareSymbolScene(scene, definition)!;
  const raw = prepareTimelineTween(project, '@base', {
    start: 0, end: 8, kind: 'motion', affine: true, createEndpoints: false, ease: 'linear',
  }, undefined, definition.id);
  expect(raw.layers[0].keys.every(key => key.shapes.every(shape => shape.kind === 'rectangle'))).toBe(true);
  const upgraded = convert(raw, '@base', 3, 'motion', undefined, undefined, definition.id);
  const [wrapper] = scopedNestedDefinitions(original, upgraded);
  const layer = upgraded.layers[0];
  expect(layer.keys.map(key => key.frame)).toEqual([0, 8, 10]);
  for (const key of layer.keys.filter(key => key.frame <= 8)) {
    expect(key.shapes).toEqual([expect.objectContaining({ kind: 'symbol', symbolId: wrapper.id })]);
    samePoints(expandSymbols(upgraded, key.shapes), raw.layers[0].keys.find(item => item.frame === key.frame)!.shapes);
  }
  expect(layer.liveMotionSpans?.map(span => [span.start, span.end])).toEqual([[0, 8]]);
  // Converting again changes nothing.
  expect(convert(upgraded, '@base', 3, 'motion', undefined, undefined, definition.id)).toEqual(upgraded);
  expect(project).toEqual(original);
});
it('Remove motion tween in a symbol removes its generated frames, as on the scene', () => {
  const scene = fixture();
  const [start, end] = scene.layers[0].keys;
  const definition = {
    id: 'clip', name: 'Clip', width: 200, height: 120, shapes: structuredClone(start.shapes),
    timeline: { duration: 12, keys: [end, { frame: 10, shapes: [] }].map(key => structuredClone(key)) },
  };
  const root = convert(scene, scene.layers[0].id, 0, 'motion');
  const rootRemoved = prepareTimelineFrameInsertion(root, root.layers[0].id, 3, 'remove-motion');
  scene.symbols = [definition];
  const { project } = prepareSymbolScene(scene, definition)!;
  const tweened = convert(project, '@base', 0, 'motion', undefined, undefined, definition.id);
  const removed = prepareTimelineFrameInsertion(tweened, '@base', 3, 'remove-motion', undefined, definition.id);
  expect(removed.layers[0].motionSpans).toBeUndefined();
  expect(removed.layers[0].keys.map(key => key.frame)).toEqual(rootRemoved.layers[0].keys.map(key => key.frame));
  expect(removed.layers[0].keys.map(key => key.frame)).toEqual([0, 8, 10]);
});
it('rejects differently painted motion endpoints with the same message on the scene and in a symbol', () => {
  const scene = fixture();
  const [start, end] = scene.layers[0].keys;
  end.shapes[0].fill = '#0000ff';
  let sceneError = '';
  try { convert(scene, scene.layers[0].id, 0, 'motion'); } catch (cause) { sceneError = String(cause); }
  expect(sceneError).toContain('Use a shape tween');
  const definition = {
    id: 'clip', name: 'Clip', width: 200, height: 120, shapes: structuredClone(start.shapes),
    timeline: { duration: 12, keys: [end, { frame: 10, shapes: [] }].map(key => structuredClone(key)) },
  };
  scene.symbols = [definition];
  const { project, original } = prepareSymbolScene(scene, definition)!;
  expect(() => convert(project, project.layers[0].id, 0, 'motion', undefined, undefined, definition.id))
    .toThrow(sceneError.replace(/^Error: /, ''));
  expect(project).toEqual(original);
});
it('rejects a symbol tween whose generated artwork would exceed the aggregate budget', () => {
  const scene = fixture();
  const art = scene.layers[0].keys[0].shapes[0];
  const definition = {
    id: 'clip', name: 'Clip', width: 100, height: 80,
    shapes: [art],
    timeline: { duration: 10000, keys: [] },
  };
  // Other Library artwork leaves room for fewer generated keys than the tween needs.
  const filler = {
    id: 'filler', name: 'Filler', width: 100, height: 80,
    shapes: Array.from({ length: MAX_SYMBOL_ARTWORK - 5000 }, (_, index) => ({ ...art, id: `filler-${index}` })),
  };
  scene.symbols = [definition, filler];
  const { project, original } = prepareSymbolScene(scene, definition)!;
  const open = convert(project, '@base', 0, 'motion', undefined, undefined, definition.id);
  expect(() => prepareTimelineFrameInsertion(open, '@base', 9999, 'key', undefined, definition.id))
    .toThrow('symbol artwork budget');
  expect(project).toEqual(original);
});
function points(shapes: Vector[]) {
  return shapes.flatMap((s) => worldPaths(s, 0.01).flat());
}
function samePoints(a: Vector[], b: Vector[]) {
  const x = points(a),
    y = points(b);
  expect(y).toHaveLength(x.length);
  x.forEach((p, i) => {
    expect(y[i].x).toBeCloseTo(p.x, 8);
    expect(y[i].y).toBeCloseTo(p.y, 8);
  });
}

function multipleSymbols(withEnd: boolean, movie: boolean) {
  const project = fixture(withEnd);
  const layer = project.layers[0];
  const ink = { ...layer.keys[0].shapes[0], x: 0, y: 0 };
  project.symbols = ['red', 'blue'].map((id, index) => ({
    id, name: id, width: 40, height: 40, shapes: [{ ...ink, fill: index ? '#0000ff' : '#ff0000' }],
    ...(movie ? { defaultPlayback: 'movie' as const, timeline: { duration: 2, keys: [{ frame: 1, shapes: [{ ...ink, y: 5 }] }] } } : {}),
  }));
  layer.keys[0].shapes = project.symbols.map((definition, index) => symbolInstance(definition, 30 + index * 50, 40));
  if (withEnd) layer.keys[1].shapes = layer.keys[0].shapes.map(shape => ({ ...shape, x: shape.x + 80, y: shape.y + 40 }));
  return project;
}

for (const movie of [false, true])
  for (const withEnd of [false, true])
    it(`wraps multiple ${movie ? 'Movie Clips' : 'graphic symbols'} in a ${withEnd ? 'bounded' : 'new'} motion tween`, () => {
      const p = multipleSymbols(withEnd, movie);
      const before = structuredClone(p);
      const [layer] = p.layers;
      const q = convert(p, layer.id, 0, 'motion');
      expect(p).toEqual(before);
      expect(q.symbols!.slice(0, 2)).toEqual(p.symbols);
      const [wrapper] = q.symbols!.slice(2);
      expect(wrapper.shapes.map(shape => [shape.symbolId, shape.symbolPlayback])).toEqual(
        layer.keys[0].shapes.map(shape => [shape.symbolId, shape.symbolPlayback]));
      const from = q.layers[0].keys[0].shapes;
      expect(from).toHaveLength(1);
      expect(from[0].symbolId).toBe(wrapper.id);
      samePoints(expandSymbols(q, from), expandSymbols(p, layer.keys[0].shapes));
      if (withEnd) {
        const to = q.layers[0].keys[1].shapes;
        expect(to).toHaveLength(1);
        expect(to[0].symbolId).toBe(wrapper.id);
        samePoints(expandSymbols(q, to), expandSymbols(p, layer.keys[1].shapes));
        expect(q.layers[0].liveMotionSpans?.map(span => [span.start, span.end])).toEqual([[0, 8]]);
        samePoints(geometry(q, 3), expandSymbols(p, layer.keys[0].shapes.map(shape => ({
          ...shape, x: shape.x + 30, y: shape.y + 15,
        })), 3));
      } else {
        expect(q.layers[0].keys[0].openMotionTween).toBeDefined();
        const completed = prepareTimelineFrameInsertion(q, layer.id, 8, 'key');
        expect(completed.layers[0].keys.at(-1)?.shapes[0].symbolId).toBe(wrapper.id);
      }
    });

it('keeps a new tween wrapper owned by the containing symbol draft until it is applied', () => {
  const scene = multipleSymbols(false, true);
  const parent = {
    id: 'parent', name: 'Parent', width: 120, height: 100, shapes: scene.layers[0].keys[0].shapes,
  };
  scene.symbols!.push(parent);
  const { project, original } = prepareSymbolScene(scene, parent)!;
  const open = convert(project, '@base', 0, 'motion', undefined, undefined, parent.id);
  const [wrapper] = scopedNestedDefinitions(original, open);
  expect(wrapper.shapes.map(shape => shape.symbolId)).toEqual(['red', 'blue']);
  expect(open.layers[0].keys[0].shapes.map(shape => shape.symbolId)).toEqual([wrapper.id]);
  expect(open.libraryLinks).toEqual(original.libraryLinks);
  const completed = prepareTimelineFrameInsertion(open, '@base', 4, 'key', undefined, parent.id);
  const definition = finishSymbolScene(parent, original, completed);
  const saved = composeScopedSymbolProject(scene, [definition, ...scopedNestedDefinitions(original, completed)]);
  expect(saved.symbols!.find(symbol => symbol.id === parent.id)?.timeline?.liveMotionSpans).toHaveLength(1);
  expect(saved.symbols!.find(symbol => symbol.id === wrapper.id)).toEqual(wrapper);
  expect(project).toEqual(original);
  expect(scene.symbols).toHaveLength(3);
});

it('preserves animated Graphic playback alongside a Movie Clip through an authored endpoint', () => {
  const p = multipleSymbols(true, true);
  const layer = p.layers[0];
  p.duration = 21;
  layer.keys.pop();
  const [graphic] = p.symbols!;
  delete graphic.defaultPlayback;
  for (const key of layer.keys)
    key.shapes[0].symbolPlayback = { mode: 'loop', firstFrame: 0 };
  const q = convert(p, layer.id, 0, 'motion');
  const [from, to] = q.layers[0].keys;
  const sampler = createMotionFrameSampler(q, layer.id, q.layers[0].liveMotionSpans![0]);
  try {
    const interior = expandSymbols(q, sampler.sample(3), 0, () => 1);
    const expected = expandSymbols(p, layer.keys[0].shapes, 3, () => 1)
      .map(shape => ({ ...shape, x: shape.x + 30, y: shape.y + 15 }));
    samePoints(interior, expected);
  } finally {
    sampler.dispose();
  }
  expect(to.shapes[0].symbolId).toBe(from.shapes[0].symbolId);
  expect(to.shapes[0].symbolPlayback).toEqual({ mode: 'loop', firstFrame: 0, keyframeCut: true });
  for (const age of [0, 1, 10, 11])
    samePoints(expandSymbols(q, to.shapes, age, () => 1), expandSymbols(p, layer.keys[1].shapes, age, () => 1));
});
for (const mode of ['object', 'merge'] as const)
  it(`automatically wraps ${mode} artwork in one shared symbol with exact endpoint/world motion and detached source`, () => {
    const p = fixture();
    p.layers[0].drawingMode = mode;
    const before = structuredClone(p);
    const q = convert(p, p.layers[0].id, 4, 'motion');
    const keys = q.layers[0].keys,
      a = keys[0].shapes[0],
      b = keys[1].shapes[0];
    expect(p).toEqual(before);
    expect(q.symbols).toHaveLength(1);
    expect(a.kind).toBe('symbol');
    expect(a.symbolPlayback).toEqual({ mode: 'loop', firstFrame: 0 });
    expect(b.symbolPlayback).toEqual(a.symbolPlayback);
    expect(b.symbolId).toBe(a.symbolId);
    expect(b.id).toBe(a.id);
    expect(q.libraryLinks).toHaveLength(1);
    expect(q.layers[0].drawingMode).toBe('object');
    expect(keys[2]).toEqual(p.layers[0].keys[2]);
    samePoints(p.layers[0].keys[0].shapes, geometry(q, 0));
    samePoints(p.layers[0].keys[1].shapes, geometry(q, 8));
    expect(matrix(geometry(q, 4)[0]).slice(4)).toEqual([60, 50]);
    expect(q.layers[0].keys.map((k) => k.frame)).toEqual([0, 8, 10]);
    q.symbols![0].shapes[0].fill = '#0000ff';
    expect(p).toEqual(before);
  });
for (const kind of ['motion', 'shape'] as const)
  it(`converts a held exposure to ${kind} while retaining duration, settings and other layers`, () => {
    const p = fixture(false);
    p.layers.push(newLayer('Other'));
    p.layers[0].outline = true;
    const q = convert(p, p.layers[0].id, 4, kind);
    expect(q.layers[0].keys.map((k) => k.frame)).toEqual(kind === 'motion' ? [0] : [0, 11]);
    expect(q.duration).toBe(12);
    expect(q.layers[1]).toEqual(p.layers[1]);
    expect(q.layers[0].outline).toBe(true);
    if (kind === 'shape') {
      samePoints(p.layers[0].keys[0].shapes, geometry(q, 11));
      expect(q.symbols).toEqual(p.symbols);
      expect(q.layers[0].keys[0]).toEqual(p.layers[0].keys[0]);
      expect(q.layers[0].liveMotionSpans![0].options?.nodes).toBe(true);
    } else {
      expect(q.layers[0].liveMotionSpans).toBeUndefined();
      samePoints(p.layers[0].keys[0].shapes, expandSymbols(q, q.layers[0].keys[0].shapes, 11));
      expect(convert(q, q.layers[0].id, 4, 'motion')).toEqual(q);
    }
  });
for (const kind of ['motion', 'shape'] as const)
  it(`applies the ${kind} duration policy in a one-frame project`, () => {
    const p = fixture(false);
    p.duration = 1;
    p.fps = 24;
    const q = convert(p, p.layers[0].id, 0, kind);
    expect(q.duration).toBe(kind === 'motion' ? 1 : 24);
    expect(q.layers[0].keys.map((k) => k.frame)).toEqual(kind === 'motion' ? [0] : [0, 23]);
    expect(p.duration).toBe(1);
  });
it('leaves a selected held range open without adding start or end keys', () => {
  const p = fixture(false);
  p.layers[0].keys.push({ frame: 10, shapes: [] });
  const q = convert(p, p.layers[0].id, 4, 'motion', { start: 3, end: 8 });
  expect(q.layers[0].keys.map((k) => k.frame)).toEqual([0, 10]);
  expect(q.layers[0].keys[0].openMotionTween).toEqual({ affine: true, ease: 'linear' });
  expect(q.layers[0].keys.at(-1)).toEqual(p.layers[0].keys.at(-1));
  expect(q.layers[0].liveMotionSpans).toBeUndefined();
});
it('stops at the frame before a blank key without replacing it', () => {
  const p = fixture(false);
  p.layers[0].keys.push({ frame: 9, shapes: [] });
  const q = convert(p, p.layers[0].id, 4, 'motion');
  expect(q.layers[0].keys.map((k) => k.frame)).toEqual([0, 9]);
  expect(q.layers[0].keys.at(-1)).toEqual(p.layers[0].keys.at(-1));
});
for (const reflected of [false, true])
  it(`wraps a complete affine ${reflected ? 'reflected' : 'rotated/skewed'} group without changing either endpoint paint/geometry`, () => {
    const p = fixture(),
      a = p.layers[0].keys[0].shapes;
    a[0].groups = ['outer', 'inner'];
    a.push({
      ...structuredClone(a[0]),
      id: 'other',
      kind: 'ellipse',
      x: 100,
      y: 40,
      groups: ['outer'],
      fill: '#0000ff',
    });
    if (reflected) transformVectors(a, around({ x: 30, y: 60 }, -1, 0, 0, 1));
    const end = structuredClone(a);
    transformVectors(end, around({ x: 30, y: 60 }, 0.8, 0.2, 0.3, 1.2));
    p.layers[0].keys[1].shapes = end;
    const q = convert(p, p.layers[0].id, 4, 'motion');
    expect(q.layers[0].keys[0].shapes).toHaveLength(1);
    expect(q.symbols![0].shapes).toHaveLength(2);
    samePoints(a, geometry(q, 0));
    samePoints(end, geometry(q, 8));
  });
for (const mode of ['single', 'loop', 'once', 'movie'] as const)
  it(`reuses an existing ${mode} symbol and authors its matching endpoint with the correct clock`, () => {
    const p = fixture(false),
      def = {
        id: 'def',
        name: 'Existing',
        width: 40,
        height: 40,
        shapes: p.layers[0].keys[0].shapes,
        timeline: { duration: 4, keys: [] },
      };
    p.symbols = [def];
    const instance = symbolInstance(def, 20, 30);
    instance.symbolPlayback = { mode, firstFrame: 1 };
    p.layers[0].keys[0].shapes = [instance];
    const open = convert(p, p.layers[0].id, 0, 'motion');
    expect(open.symbols).toEqual(p.symbols);
    expect(open.layers[0].keys[0].shapes).toEqual(p.layers[0].keys[0].shapes);
    expect(open.layers[0].keys).toHaveLength(1);
    const q = prepareTimelineFrameInsertion(open, p.layers[0].id, 11, 'key');
    expect(q.layers[0].keys[1].shapes[0]).toMatchObject({
      id: instance.id,
      symbolId: 'def',
      symbolPlayback: {
        mode,
        firstFrame: mode === 'single' || mode === 'movie' ? 1 : mode === 'once' ? 3 : 0,
      },
    });
  });
it('repeated conversion of an existing automatic tween is an exact history-free candidate', () => {
  const p = fixture(),
    q = convert(p, p.layers[0].id, 3, 'motion');
  expect(convert(q, q.layers[0].id, 3, 'motion')).toEqual(q);
});
it('reuses a static symbol with implicit default playback without changing its Library definition', () => {
  const p = fixture(false),
    def = {
      id: 'static',
      name: 'Static',
      width: 40,
      height: 40,
      shapes: p.layers[0].keys[0].shapes,
    };
  p.symbols = [def];
  p.layers[0].keys[0].shapes = [symbolInstance(def, 20, 30)];
  const q = convert(p, p.layers[0].id, 0, 'motion');
  expect(q.symbols).toEqual(p.symbols);
  expect(q.layers[0].keys[0].shapes).toEqual(p.layers[0].keys[0].shapes);
});
it('keeps mixed Pencil/Brush/compound artwork and hole/handle/pressure metadata inside the new symbol', () => {
  const p = fixture(false),
    base = p.layers[0].keys[0].shapes[0];
  p.layers[0].keys[0].shapes = [
    {
      ...base,
      kind: 'bezier',
      strokeWidth: 2,
      fillEnabled: false,
      nodes: [
        { x: 0, y: 0, out: { x: 10, y: 20 } },
        { x: 40, y: 0, in: { x: 30, y: 20 } },
      ],
    },
    {
      ...base,
      id: 'brush',
      kind: 'brush',
      strokeWidth: 8,
      brush: { pressure: true, minimum: 0.1, aspect: 1, angle: 0, tilt: false },
      points: [
        { x: 0, y: 0, pressure: 0.3 },
        { x: 15, y: 20, pressure: 0.7 },
        { x: 40, y: 0, pressure: 0.5 },
      ],
    },
    {
      ...base,
      id: 'paint',
      kind: 'polygon',
      fillRule: 'evenodd',
      contours: [
        [
          { x: 0, y: 0 },
          { x: 50, y: 0 },
          { x: 50, y: 50 },
          { x: 0, y: 50 },
        ],
        [
          { x: 10, y: 10 },
          { x: 10, y: 20 },
          { x: 20, y: 20 },
          { x: 20, y: 10 },
        ],
      ],
    },
  ];
  const q = convert(p, p.layers[0].id, 0, 'motion');
  expect(q.symbols![0].shapes).toHaveLength(3);
  samePoints(p.layers[0].keys[0].shapes, expandSymbols(q, q.layers[0].keys[0].shapes, 11));
  expect(q.symbols![0].shapes[1].points).toEqual(p.layers[0].keys[0].shapes[1].points);
  expect(q.symbols![0].shapes[2].contours).toEqual(p.layers[0].keys[0].shapes[2].contours);
});
it('shape conversion retains editable vector endpoints and interpolates geometry and paint', () => {
  const p = fixture();
  Object.assign(p.layers[0].keys[1].shapes[0], { width: 80, height: 60, fill: '#0000ff' });
  const q = convert(p, p.layers[0].id, 3, 'shape');
  expect(q.layers[0].keys).toEqual(p.layers[0].keys);
  expect(geometry(q, 4)[0]).toMatchObject({ width: 60, height: 50, fill: '#800080' });
});
it('retains existing false/omitted affine and paint admission when upgrading a raw live motion recipe', () => {
  const p = fixture(),
    q = prepareTimelineTween(p, p.layers[0].id, {
      start: 0,
      end: 8,
      kind: 'motion',
      affine: false,
      createEndpoints: true,
      ease: 'linear',
    });
  delete q.layers[0].liveMotionSpans![0].options!.affine;
  q.layers[0].liveMotionSpans![0].options!.paint = false;
  const result = convert(q, q.layers[0].id, 3, 'motion');
  expect(result.layers[0].liveMotionSpans![0].options).toMatchObject({
    affine: false,
    paint: false,
  });
  expect(result.layers[0].liveMotionSpans![0].id).toBe(q.layers[0].liveMotionSpans![0].id);
});
it('rejects a new symbol at the original aggregate artwork budget without touching source or keys', () => {
  const p = fixture(),
    art = p.layers[0].keys[0].shapes[0];
  p.symbols = [
    {
      id: 'full',
      name: 'Full',
      width: 40,
      height: 40,
      shapes: Array.from({ length: MAX_SYMBOL_ARTWORK }, (_, i) => ({ ...art, id: 'budget' + i })),
    },
  ];
  expect(() => convert(p, p.layers[0].id, 0, 'motion')).toThrow(/budget/i);
  expect(p.symbols).toHaveLength(1);
  expect(p.symbols[0].shapes).toHaveLength(MAX_SYMBOL_ARTWORK);
  expect(p.layers[0].keys.map((k) => k.frame)).toEqual([0, 8, 10]);
  expect(p.layers[0].liveMotionSpans).toBeUndefined();
}, 120_000);
for (const target of ['project', 'held', 'symbol'] as const)
  it(`rejects a changed ${target} clone before publishing automatic artwork`, () => {
    const p = fixture(target === 'symbol'),
      native = globalThis.structuredClone,
      before = native(p);
    let hit = 0;
    const hook = vi
      .spyOn(globalThis, 'structuredClone')
      .mockImplementation(<T>(value: T, options?: StructuredSerializeOptions): T => {
        const out = native(value, options),
          project = out as Project,
          key = out as { frame?: number; shapes?: Vector[] },
          shape = out as Vector;
        if (!hit) {
          if (target === 'project' && project?.layers) {
            hit++;
            project.name = 'Changed clone';
          }
          if (target === 'held' && key?.frame === 0 && key.shapes?.length) {
            hit++;
            key.shapes[0].x += 10;
          }
          if (target === 'symbol' && shape?.kind === 'symbol') {
            hit++;
            shape.width += 1;
          }
        }
        return out;
      });
    try {
      expect(() => target === 'held'
        ? prepareTimelineTween(p, p.layers[0].id, {
          start: 0, end: 11, kind: 'motion', ease: 'linear', affine: true, createEndpoints: true, symbolize: true,
        })
        : convert(p, p.layers[0].id, 0, 'motion')).toThrow();
      expect(hit).toBe(1);
      expect(p).toEqual(before);
    } finally {
      hook.mockRestore();
    }
  });
it('rejects changed artwork from the document converter JSON clone', () => {
  const p = fixture(false),
    before = structuredClone(p),
    native = JSON.parse;
  let hit = 0;
  const hook = vi
    .spyOn(JSON, 'parse')
    .mockImplementation((text: string, reviver?: Parameters<typeof JSON.parse>[1]) => {
      const out = native(text, reviver);
      if (!hit && Array.isArray(out) && out[0]?.kind === 'rectangle') {
        hit++;
        out[0].fill = '#0000ff';
      }
      return out;
    });
  try {
    expect(() => convert(p, p.layers[0].id, 0, 'motion')).toThrow();
    expect(hit).toBe(1);
    expect(p).toEqual(before);
  } finally {
    hook.mockRestore();
  }
});
it('keeps valid omitted/undefined optional paint and handle fields compatible with document cloning', () => {
  const p = fixture(false),
    art = p.layers[0].keys[0].shapes[0];
  art.gradient = undefined;
  art.transform = undefined;
  art.pivot = undefined;
  const q = convert(p, p.layers[0].id, 0, 'motion');
  samePoints([art], expandSymbols(q, q.layers[0].keys[0].shapes, 0));
  expect(q.symbols).toHaveLength(1);
});

for (const degrees of [90, 180])
  it(`keeps a ${degrees}-degree turn in the rotation channel instead of collapsing its affine basis`, () => {
    const p = fixture();
    p.layers[0].keys[1].shapes = structuredClone(p.layers[0].keys[0].shapes);
    p.layers[0].keys[1].shapes[0].rotation = degrees;
    const q = convert(p, p.layers[0].id, 0, 'motion');
    samePoints(p.layers[0].keys[1].shapes, geometry(q, 8));
    const m = matrix(geometry(q, 4)[0]);
    expect((Math.atan2(m[1], m[0]) * 180) / Math.PI).toBeCloseTo(
      degrees === 180 ? -90 : degrees / 2,
      8,
    );
  });
it('preserves the determinant guard on a reflection that would collapse between endpoints', () => {
  const p = fixture();
  transformVectors(p.layers[0].keys[1].shapes, around({ x: 0, y: 0 }, -1, 0, 0, 1));
  const before = structuredClone(p);
  expect(() => convert(p, p.layers[0].id, 0, 'motion')).toThrow();
  expect(p).toEqual(before);
});
it('accepts editable merged-paint shape tween endpoints without making a symbol', () => {
  const p = fixture(false);
  p.layers[0].drawingMode = 'merge';
  const q = convert(p, p.layers[0].id, 0, 'shape');
  expect(q.symbols).toEqual(p.symbols);
  samePoints(p.layers[0].keys[0].shapes, geometry(q, 11));
});
for (const failure of [
  'paint',
  'geometry',
  'independent',
  'locked',
  'hidden',
  'interior',
  'budget',
  'NaN',
] as const)
  it(`rejects ${failure} without source/library changes or partial endpoint creation`, () => {
    const p = fixture();
    if (failure === 'paint') p.layers[0].keys[1].shapes[0].fill = '#0000ff';
    if (failure === 'geometry') p.layers[0].keys[1].shapes[0].width = 80;
    if (failure === 'independent') {
      p.layers[0].keys[0].shapes.push({
        ...structuredClone(p.layers[0].keys[0].shapes[0]),
        id: 'b',
      });
      p.layers[0].keys[1].shapes.push({
        ...structuredClone(p.layers[0].keys[0].shapes[1]),
        x: 300,
      });
    }
    if (failure === 'locked') p.layers[0].locked = true;
    if (failure === 'hidden') p.layers[0].visible = false;
    if (failure === 'interior')
      p.layers[0].keys.splice(1, 0, {
        frame: 4,
        shapes: structuredClone(p.layers[0].keys[0].shapes),
      });
    if (failure === 'budget')
      p.symbols = Array.from({ length: 128 }, (_, i) => ({
        id: 'def' + i,
        name: 'Def' + i,
        width: 40,
        height: 40,
        shapes: [],
      }));
    const before = structuredClone(p);
    expect(() =>
      convert(
        p,
        p.layers[0].id,
        failure === 'NaN' ? NaN : 3,
        'motion',
        failure === 'interior' ? { start: 0, end: 8 } : undefined,
      ),
    ).toThrow();
    expect(p).toEqual(before);
  });
for (const action of ['source', 'range', 'reentry', 'async'] as const)
  it(`rejects late ${action} admission and preserves independent edits`, () => {
    const p = fixture(),
      range = { start: 0, end: 8 };
    let hit = false;
    expect(() =>
      convert(p, p.layers[0].id, 0, 'motion', range, () => {
        if (hit) return;
        hit = true;
        if (action === 'source') p.name = 'User edit';
        if (action === 'range') range.end = 7;
        if (action === 'reentry')
          try {
            convert(p, p.layers[0].id, 0, 'motion');
          } catch {}
        if (action === 'async') return Promise.resolve();
      }),
    ).toThrow();
    expect(p.symbols ?? []).toEqual([]);
    expect(p.layers[0].keys.map((k) => k.frame)).toEqual([0, 8, 10]);
    if (action === 'source') expect(p.name).toBe('User edit');
  });
