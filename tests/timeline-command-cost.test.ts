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

it('Insert Frame reads the project a bounded number of times', () => {
  const p = project(6);
  const onePass = reads(() => selectionTrajectoryStamp(p));
  const used = reads(() => prepareTimelineRowInsertions(structuredClone(p), [p.layers[0].id], 2, 'frame', () => {}, undefined, 1));
  // 8 passes today (validation, settings/layer checks, output proof); 13 before the
  // repeated whole-project checks were removed.
  expect(used / onePass).toBeLessThan(10);
});

it('moving a frame block reads the project a bounded number of times', () => {
  const p = project(6);
  const onePass = reads(() => selectionTrajectoryStamp(p));
  const id = p.layers[0].id;
  const used = reads(() => prepareTimelineFrameMove(structuredClone(p), [{ sourceId: id, targetId: id }], 4, 4, 6, () => {}));
  // 6 passes today; 8 before the repeated whole-project checks were removed.
  expect(used / onePass).toBeLessThan(7);
});
