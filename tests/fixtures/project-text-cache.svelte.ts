// Runs the editor's project text cache on a reactive project, as App.svelte does.
// Built with the Svelte compiler by tests/project-text-cache.test.ts.
import { flushSync } from 'svelte';
import { encodeProjectText } from '../../apps/editor/src/project-text';
import { createProjectTextCache } from '../../apps/editor/src/project-text-cache.svelte';
import { applyShared, type SyncOp } from '../../apps/editor/src/remote-sync';
import { editableGeometry, isSealedGeometry, sealGeometry } from '../../packages/document/src/sealed-geometry';

type Shape = { id: string; kind: string; points: { x: number; y: number }[] };
const shape = (id: string): Shape => ({ id, kind: 'polygon', points: [{ x: 1, y: 2 }] });

/** Counts the shapes turned into text while `read` runs. */
function shapesSerialized(read: () => void) {
  const stringify = JSON.stringify;
  let count = 0;
  JSON.stringify = ((value: unknown, ...rest: []) => {
    if (typeof value === 'object' && value !== null && 'kind' in value) count++;
    return stringify(value, ...rest);
  }) as typeof JSON.stringify;
  try { read(); } finally { JSON.stringify = stringify; }
  return count;
}

/**
 * Edits a reactive project the ways the editor does and reports, after each one, whether the
 * kept text still equals `JSON.stringify(project)`.
 * `mode`: 'effect' reads the text from an effect as the editor's interface does;
 * 'untracked-first' reads it once outside any effect first; 'flush' settles effects between edits.
 */
export function exactAfterEveryEdit(mode: string) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let project = $state<any>({
    name: 'p', assets: [],
    layers: [{ id: 'l', keys: [{ frame: 0, shapes: [shape('a')] }, { frame: 1, shapes: [shape('b')] }] }],
    symbols: [{ id: 's', shapes: [shape('s0')], timeline: { duration: 2, keys: [{ frame: 0, shapes: [shape('s1')] }],
      layers: [{ id: 'sl', keys: [{ frame: 0, shapes: [shape('s2')] }] }] } }],
  });
  const { cache, lastShapeText, lastNodeText } = createProjectTextCache();
  let runs = 0;
  const text = $derived.by(() => { runs++; return encodeProjectText(project, cache) ?? 'native'; });
  const results: Record<string, boolean> = {};
  const check = (label: string) => { results[label] = text !== 'native' && text === JSON.stringify(project); };
  let stop = () => {};
  if (mode.includes('untracked-first')) check('first read');
  if (mode.includes('effect')) {
    stop = $effect.root(() => { $effect(() => { void text; }); });
    flushSync();
    check('read from an effect');
  }
  const settle = () => { if (mode.includes('flush')) flushSync(); };
  const key = project.layers[0].keys[1];
  key.shapes = [...key.shapes, shape('c')];
  check('a keyframe got a new shape list');
  settle();
  key.shapes = [key.shapes[0], shape('d')];
  check('and another');
  settle();
  project.layers[0].keys[0].shapes[0].points[0].x = 9;
  check('a point moved in place');
  results['a shape\'s kept text is current'] =
    lastShapeText(project.layers[0].keys[0].shapes[0]) === JSON.stringify(project.layers[0].keys[0].shapes[0]);
  results['a keyframe\'s kept text is current'] =
    lastNodeText(project.layers[0].keys[0]) === JSON.stringify(project.layers[0].keys[0]);
  settle();
  project.symbols[0].timeline.layers[0].keys[0].shapes.push(shape('s3'));
  check('a shape was pushed inside a symbol layer');
  project.symbols[0].timeline.keys.push({ frame: 1, shapes: [] });
  check('a symbol got a keyframe');
  settle();
  project = { ...project, layers: [{ ...project.layers[0], keys: [project.layers[0].keys[0], { frame: 1, shapes: [shape('z')] }] }] };
  check('the project was replaced by one sharing a keyframe');
  settle();
  project.layers[0].keys[0].shapes = [];
  check('the shared keyframe was edited afterwards');
  project.layers.push({ id: 'l2', keys: [{ frame: 0, shapes: [shape('n')] }] });
  check('a layer was added');
  delete project.symbols;
  check('the symbols were removed');
  const before = runs;
  void text; void text;
  results['nothing is made again while nothing changed'] = runs === before;
  stop();
  return results;
}

/** How many shapes are turned into text again by one edit of an animation with `keys` keyframes. */
export function shapesSerializedPerEdit(keys: number, perKey: number) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let project = $state<any>({
    name: 'p', assets: [],
    layers: [{ id: 'l', keys: Array.from({ length: keys }, (_, frame) => ({ frame, shapes: Array.from({ length: perKey }, (_, i) => shape(`k${frame}-${i}`)) })) }],
  });
  const { cache } = createProjectTextCache();
  const text = $derived.by(() => encodeProjectText(project, cache) ?? 'native');
  const exact = () => text !== 'native' && text === JSON.stringify(project);
  const first = shapesSerialized(() => void text);
  // A stroke that keeps the keyframe's other shapes as the objects they were.
  const key = project.layers[0].keys[1];
  key.shapes = [...key.shapes, shape('stroke')];
  const stroke = shapesSerialized(() => void text);
  const strokeExact = exact();
  // The other device's stroke, taken as live sync applies it.
  const ops: SyncOp[] = [{ p: ['layers', { k: 'l' }, 'keys', { k: 2 }], x: [{ p: ['shapes', { k: 'remote' }], v: shape('remote') }] }];
  project = applyShared(project, ops);
  const adopted = shapesSerialized(() => void text);
  const adoptedExact = exact();
  // One point moved in place.
  project.layers[0].keys[0].shapes[0].points[0].x = 5;
  const moved = shapesSerialized(() => void text);
  return { first, stroke, adopted, moved, exact: strokeExact && adoptedExact && exact() };
}

/**
 * Sealed point lists inside the reactive project: read as plain data, replaced like any
 * value, and never changed in place.
 */
export function sealedGeometryInState() {
  const outline = () => [[{ x: 0, y: 0 }, { x: 4, y: 0, out: { x: 5, y: 1 } }, { x: 4, y: 3 }]];
  // Small shapes are sealed too here: the threshold is not what is tested.
  const sealedShape = (id: string) => sealGeometry({
    id, kind: 'polygon', x: 0, y: 0, strokeWidth: 0, points: [{ x: 1, y: 2 }], contours: outline(),
  }, 0);
  const first = sealedShape('a'), plainText = JSON.stringify(first);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const project = $state<any>({ name: 'p', assets: [], layers: [{ id: 'l', keys: [{ frame: 0, shapes: [first] }] }] });
  const { cache } = createProjectTextCache();
  const text = $derived.by(() => encodeProjectText(project, cache) ?? 'native');
  const exact = () => text !== 'native' && text === JSON.stringify($state.snapshot(project));
  const results: Record<string, boolean> = {};
  const held = project.layers[0].keys[0].shapes[0];
  results['its rings and points are read as the plain data they are'] = held.contours[0] === first.contours[0] && held.points[0] === first.points[0];
  results['and seen as sealed through the state'] = isSealedGeometry(held.contours) && isSealedGeometry(held.points) && !isSealedGeometry(project.layers);
  results['the text is exact'] = exact() && text.includes(plainText);
  const throws = (write: () => void) => { try { write(); return false; } catch (error) { return error instanceof TypeError; } };
  results['a point cannot be moved in place'] = throws(() => { held.contours[0][0].x = 9; }) && throws(() => { held.points[0].x = 9; }) &&
    throws(() => { held.contours[0][1].out.x = 9; }) && throws(() => { held.contours[0] = []; });
  results['a rejected write changed nothing'] = exact() && JSON.stringify($state.snapshot(held)) === plainText;
  held.x = 7;
  results['a field of the shape still changes in place'] = exact() && text.includes('"x":7');
  held.contours = sealGeometry({ id: 'n', kind: 'polygon', strokeWidth: 0, contours: [[{ x: 8, y: 8 }, { x: 9, y: 8 }, { x: 9, y: 9 }]] }, 0).contours;
  results['an outline is replaced by another'] = exact() && text.includes('"x":8,"y":8');
  project.layers[0].keys[0].shapes = [held, sealedShape('b')];
  results['a sealed shape joins the keyframe'] = exact() && text.includes('"id":"b"');
  // A copy is ordinary data again: this is how tools edit points.
  const copy = JSON.parse(JSON.stringify($state.snapshot(held)));
  copy.contours[0][0].x = 42;
  project.layers[0].keys[0].shapes = [copy];
  results['a copy can be edited and put back'] = exact() && text.includes('"x":42');
  project.layers[0].keys[0].shapes[0].contours[0][0].x = 43;
  results['and an unsealed shape still changes in place'] = exact() && text.includes('"x":43');
  // An in-place editor first makes a sealed shape's lists ordinary; then every kind of write is tracked.
  const sealed = sealedShape('e');
  project.layers[0].keys[0].shapes = [sealed];
  const live = project.layers[0].keys[0].shapes[0];
  results['before'] = exact() && isSealedGeometry(live.contours);
  editableGeometry(live);
  results['made editable, it reads the same'] = exact() && !isSealedGeometry(live.contours) && !isSealedGeometry(live.points);
  live.contours[0][0].x = 51;
  live.contours[0].push({ x: 52, y: 52 });
  live.points.splice(0, 1, { x: 53, y: 53 }, { x: 54, y: 54 });
  results['and takes moved, added and removed points'] = exact() && ['"x":51', '"x":52', '"x":53', '"x":54'].every(part => text.includes(part));
  results['the sealed original is untouched'] = JSON.stringify(sealed) !== JSON.stringify($state.snapshot(live)) && sealed.contours[0].length === 3;
  return results;
}
