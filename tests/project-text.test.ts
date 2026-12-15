import { expect, test } from 'vitest';
import { newLayer, newProject, type Project, type SymbolDefinition, type Vector } from '../packages/document/src';
import { encodeProjectText, uncachedProjectText, type ProjectTextCache } from '../apps/editor/src/project-text';

const shape = (id: string, extra: Partial<Vector> = {}): Vector => ({
  id, kind: 'polygon', x: -0, y: 1e-7, width: 3, height: 5,
  rotation: 0, fill: '#123456', stroke: '#000000', strokeWidth: 0,
  points: [], contours: [[{ x: 1, y: 2 }, { x: 2, y: 3 }, { x: 3, y: 1 }]], ...extra,
});

/** Keeps each piece's text by object identity, and counts what had to be serialized. */
function countingCache() {
  const shapes = new Map<object, string>(), nodes = new Map<object, string | undefined>();
  const made = { shapes: 0, nodes: 0 };
  const cache: ProjectTextCache = {
    shape(value) {
      if (!shapes.has(value)) { made.shapes++; shapes.set(value, JSON.stringify(value)); }
      return shapes.get(value);
    },
    node(node, encode) {
      if (!nodes.has(node)) { made.nodes++; nodes.set(node, encode(node)); }
      return nodes.get(node);
    },
  };
  return { cache, made, forget: (node: object) => nodes.delete(node) };
}

function animation(): Project {
  const project = newProject('Édition 🎨 "layers"');
  const layer = project.layers[0];
  layer.keys[0].shapes.push(shape('a0'), shape('a1'));
  layer.keys.push({ frame: 4, shapes: [shape('b0')] }, { frame: 9, shapes: [] });
  const backing = newLayer('Backing "art"');
  backing.keys[0].shapes.push(shape('backing', { groups: ['g'] }));
  project.layers.unshift(backing);
  const symbol: SymbolDefinition = {
    id: 'symbol', name: 'Actor', width: 10, height: 10, shapes: [shape('s0')],
    timeline: { duration: 12, keys: [{ frame: 0, shapes: [shape('s0')] }, { frame: 6, shapes: [shape('s1')] }],
      layers: [{ ...newLayer('Arm'), keys: [{ frame: 0, shapes: [shape('s2')] }] }] },
  };
  project.symbols = [symbol];
  project.scenes = { activeId: 'one', entries: [{ id: 'one', name: 'One' },
    { id: 'two', name: 'Two', data: { layers: [{ ...newLayer('Other'), keys: [{ frame: 0, shapes: [shape('t0')] }] }], duration: 3 } as never }] };
  return project;
}

test('project text matches native JSON for keyframes, symbols and scenes', () => {
  const project = animation();
  Object.assign(project, { extra: { toJSON: (field: string) => field }, absent: undefined });
  Object.assign(project.layers[1].keys[1], { absent: undefined, extra: 'shapes' });
  expect(encodeProjectText(project, uncachedProjectText)).toBe(JSON.stringify(project));
  project.layers[1].keys[0].shapes[0].contours![0][1].out = { x: 2.1, y: 3.2 };
  expect(encodeProjectText(project, uncachedProjectText)).toBe(JSON.stringify(project));
  const empty = newProject();
  expect(encodeProjectText(empty, uncachedProjectText)).toBe(JSON.stringify(empty));
});

test('an edit to one keyframe serializes only that keyframe', () => {
  const project = animation();
  const { cache, made, forget } = countingCache();
  expect(encodeProjectText(project, cache)).toBe(JSON.stringify(project));
  const first = { ...made };
  expect(first.shapes).toBe(9);
  // A stroke on the second keyframe: a new shape there, as the editor publishes it.
  const layer = project.layers[1], key = layer.keys[1];
  key.shapes = [...key.shapes, shape('b1')];
  for (const changed of [key, layer]) forget(changed);
  expect(encodeProjectText(project, cache)).toBe(JSON.stringify(project));
  expect(made.shapes - first.shapes).toBe(1);
  expect(made.nodes - first.nodes).toBe(2);
});

test('unusual values are left to the native serializer', () => {
  const withMethod = animation();
  withMethod.layers[1].keys[0].shapes.push({ toJSON: (field: string) => ({ field }) } as unknown as Vector);
  expect(encodeProjectText(withMethod, uncachedProjectText)).toBeUndefined();
  const accessor = animation();
  Object.defineProperty(accessor.layers[1].keys[0], 'derived', { enumerable: true, get: () => 'native fallback' });
  expect(encodeProjectText(accessor, uncachedProjectText)).toBeUndefined();
  const sparse = animation();
  sparse.layers[1].keys.length = 5;
  expect(encodeProjectText(sparse, uncachedProjectText)).toBeUndefined();
  const missing = animation();
  missing.layers[1].keys[0].shapes.push(undefined as unknown as Vector);
  expect(encodeProjectText(missing, uncachedProjectText)).toBeUndefined();
});
