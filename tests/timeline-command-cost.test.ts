import { afterEach, expect, it, vi } from 'vitest';
import { newLayer, newProject, validateProject, type Project } from '../packages/document/src';
import { selectionTrajectoryStamp } from '../packages/animation/src/selection-trajectory';
import { prepareTimelineRowInsertions } from '../apps/editor/src/timeline-keyframe';
import { prepareTimelineFrameMove } from '../apps/editor/src/timeline-frame-move';

/** Guards against frame commands quietly re-reading the whole project many times.
 * Work is counted as Object.keys calls (one per object visited), so the budget is independent of machine speed. */
function project(layers: number): Project {
  const p = newProject();
  p.duration = 48;
  p.layers = [];
  for (let l = 0; l < layers; l++) {
    const layer = newLayer(`L${l}`);
    layer.keys = Array.from({ length: 12 }, (_, k) => ({ frame: k * 4, shapes: Array.from({ length: 3 }, (_, s) => ({
      id: `s${l}-${k}-${s}`, kind: 'bezier', x: 10 + s, y: 20, width: 80, height: 80, rotation: 0, strokeWidth: 2,
      stroke: '#2b232f', fill: '#ff0000', closed: true, points: [], drawingMode: 'object',
      nodes: Array.from({ length: 24 }, (_, n) => ({ x: 40 + Math.cos(n / 4) * 40, y: 40 + Math.sin(n / 4) * 40 })),
    })) as Project['layers'][number]['keys'][number]['shapes'] }));
    p.layers.push(layer);
  }
  return validateProject(p);
}

function reads(run: () => unknown) {
  const spy = vi.spyOn(Object, 'keys');
  try { run(); return spy.mock.calls.length; } finally { spy.mockRestore(); }
}

afterEach(() => vi.restoreAllMocks());

// Inserting frames, keys and blank keys reads the rows it edits and not the project. It took 8
// passes over the whole project for every inserted cell of every row before, which was seconds
// on a large project; a tenth of one pass leaves room for the edited row's own checks.
const commands = [
  ['frame', 1, 1], ['blank', 1, 1], ['key', 1, 1], ['plain', 1, 1],
  ['frame', 4, 3], ['blank', 4, 3], ['key', 4, 3],
] as const;
it.each(commands)('inserting %s cells (%i frames on %i layers) does not read the whole project', (action, count, rows) => {
  const p = project(24), source = structuredClone(p);
  const onePass = reads(() => selectionTrajectoryStamp(p));
  const ids = p.layers.slice(0, rows).map(layer => layer.id);
  let out!: Project;
  const used = reads(() => { out = prepareTimelineRowInsertions(source, ids, 2, action, () => {}, undefined, count); });
  expect(used / onePass).toBeLessThan(0.1 * rows);
  expect(source).toEqual(p);
  validateProject(out);
  // The keys of rows the command left alone are the source's own objects (a longer scene only
  // adds the marker for where such a row ends), and so is the artwork of keys it did not edit.
  for (const [i, layer] of out.layers.entries()) {
    const original = source.layers[i].keys;
    if (i >= rows) expect(original.every((key, k) => layer.keys[k] === key)).toBe(true);
    else expect(layer.keys.filter(key => key.shapes.length).at(-1)!.shapes).toBe(original.at(-1)!.shapes);
  }
});

it.each(commands)('inserting %s cells (%i frames on %i layers) never writes to its source', (action, count, rows) => {
  // A frozen source turns any write into it, or into artwork the result shares with it, into an error.
  const freeze = (value: unknown): void => {
    if (!value || typeof value !== 'object' || Object.isFrozen(value)) return;
    Object.freeze(value);
    Object.values(value).forEach(freeze);
  };
  const p = project(4);
  p.duration = 60;
  p.frameLabels = [{ layerId: p.layers[0].id, frame: 8, name: 'Beat' }];
  const before = structuredClone(p);
  freeze(p);
  const ids = p.layers.slice(0, rows).map(layer => layer.id);
  for (const at of [2, 4, 46, 55]) {
    const out = prepareTimelineRowInsertions(p, ids, at, action, () => {}, undefined, count);
    expect(p).toEqual(before);
    validateProject(out);
    // The same edit on a private copy gives the same document.
    expect(prepareTimelineRowInsertions(structuredClone(before), ids, at, action, () => {}, undefined, count)).toEqual(out);
  }
});

it('moving a frame block reads the project a bounded number of times', () => {
  const p = project(6);
  const onePass = reads(() => selectionTrajectoryStamp(p));
  const id = p.layers[0].id;
  const used = reads(() => prepareTimelineFrameMove(structuredClone(p), [{ sourceId: id, targetId: id }], 4, 4, 6, () => {}));
  // 6 passes today; 8 before the repeated whole-project checks were removed.
  expect(used / onePass).toBeLessThan(7);
});
