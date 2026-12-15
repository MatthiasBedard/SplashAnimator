// Runs the editor's project text cache on a reactive project, as App.svelte does.
// Built with the Svelte compiler by tests/project-text-cache.test.ts.
import { flushSync } from 'svelte';
import { encodeProjectText } from '../../apps/editor/src/project-text';
import { createProjectTextCache } from '../../apps/editor/src/project-text-cache.svelte';
import { applyShared, type SyncOp } from '../../apps/editor/src/remote-sync';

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
