import { it, expect } from 'vitest';
import {
  clone,
  newProject,
  newLayer,
  validateProject,
  type Vector,
} from '../packages/document/src';
import { distributeLayerArtwork, duplicateLayer, positionLayer, layerDisplay } from '../packages/animation/src/layers';
import { timelineScrollStep } from '../packages/animation/src/timeline';
it('duplicates layer identities consistently across keys without aliasing artwork', () => {
  const p = newProject(),
    s: Vector = {
      id: 'shape',
      groups: ['outer', 'inner'],
      kind: 'rectangle',
      x: 0,
      y: 0,
      width: 10,
      height: 10,
      rotation: 0,
      fill: '#ff0000',
      stroke: '#000000',
      strokeWidth: 0,
      points: [],
    };
  p.layers[0].keys = [
    { frame: 0, shapes: [s] },
    { frame: 4, shapes: [clone(s)] },
  ];
  p.layers[0].locked = true;
  const old = clone(p.layers[0]);
  const next = duplicateLayer(p, old.id),
    d = p.layers.find((l) => l.id === next)!;
  expect(p.layers[0]).toEqual(old);
  expect(d.locked).toBe(false);
  expect(d.keys[0].shapes[0].id).not.toBe(s.id);
  expect(d.keys[0].shapes[0].id).toBe(d.keys[1].shapes[0].id);
  expect(d.keys[0].shapes[0].groups).not.toEqual(s.groups);
  expect(d.keys[0].shapes[0].groups).toEqual(d.keys[1].shapes[0].groups);
  d.keys[0].shapes[0].x = 50;
  expect(s.x).toBe(0);
  validateProject(p);
});
it('reorders whole layers and scopes visibility and locking without deleting keys', () => {
  const p = newProject();
  p.layers.push(newLayer('second'), newLayer('third'));
  const active = p.layers[1].id,
    keys = clone(p.layers[1].keys);
  positionLayer(p, active, 'top');
  expect(p.layers.at(-1)!.id).toBe(active);
  positionLayer(p, active, 'bottom');
  expect(p.layers[0].id).toBe(active);
  layerDisplay(p, active, 'solo');
  expect(p.layers.filter((l) => l.visible).map((l) => l.id)).toEqual([active]);
  layerDisplay(p, active, 'lockOthers');
  expect(p.layers[0].locked).toBe(false);
  expect(p.layers[1].locked).toBe(true);
  layerDisplay(p, active, 'show');
  layerDisplay(p, active, 'unlock');
  expect(p.layers.every((l) => l.visible && !l.locked)).toBe(true);
  expect(p.layers[0].keys).toEqual(keys);
  validateProject(p);
});
it('edge scrolling has a stationary middle and bounded endpoints', () => {
  expect(timelineScrollStep(50, 200, 600, 300)).toBe(50);
  expect(timelineScrollStep(50, 0, 600, 300)).toBe(47);
  expect(timelineScrollStep(50, 600, 600, 300)).toBe(53);
  expect(timelineScrollStep(0, -100, 600, 300)).toBe(0);
  expect(timelineScrollStep(267, 700, 600, 300)).toBe(267);
  expect(timelineScrollStep(0, 600, 600, 5)).toBe(0);
  expect(timelineScrollStep(300, 200, 600, 300)).toBe(300);
  expect(timelineScrollStep(300, 600, 600, 300)).toBe(300);
  expect(timelineScrollStep(300, 0, 600, 300)).toBe(297);
});

const paint = (name: string): Vector => ({
  id: name,
  kind: 'rectangle',
  x: 10,
  y: 20,
  width: 30,
  height: 40,
  rotation: 15,
  fill: '#ff0000',
  stroke: '#000000',
  strokeWidth: 0,
  points: [],
});
it('distributes full histories with outer groups, blank keys and detached artwork', () => {
  const p = newProject();
  p.duration = 10;
  p.folders = [{ id: 'folder', name: 'Folder' }];
  const a = paint('a'),
    b = { ...paint('b'), groups: ['outer', 'inner'] },
    c = { ...paint('c'), groups: ['outer'] };
  p.layers[0].folderId = 'folder';
  p.layers[0].drawingMode = 'object';
  p.layers[0].keys = [
    { frame: 0, shapes: [a, b, c] },
    { frame: 3, shapes: [] },
    { frame: 5, shapes: [{ ...a, x: 50 }, b, c] },
  ];
  const old = clone(p),
    source = p.layers[0];
  const ids = distributeLayerArtwork(p, source.id);
  expect(ids).toHaveLength(2);
  expect(ids[0]).toBe(source.id);
  expect(p.duration).toBe(10);
  expect(p.layers.every((l) => l.folderId === 'folder' && l.drawingMode === 'object')).toBe(true);
  for (let k = 0; k < source.keys.length; k++) {
    expect(p.layers.flatMap((l) => l.keys[k].shapes)).toEqual(old.layers[0].keys[k].shapes);
    expect(p.layers.map((l) => l.keys[k].frame)).toEqual([
      source.keys[k].frame,
      source.keys[k].frame,
    ]);
  }
  expect(p.layers[1].keys[0].shapes.map((s) => s.id)).toEqual(['b', 'c']);
  p.layers[0].keys[0].shapes[0].x = 90;
  expect(a.x).toBe(10);
  validateProject(p);
});
it('derives a stable layer order from later keys and preserves absent artwork as blanks', () => {
  const p = newProject();
  const a = paint('a'),
    b = paint('b'),
    c = paint('c');
  p.layers[0].keys = [
    { frame: 0, shapes: [b] },
    { frame: 2, shapes: [a, b] },
    { frame: 4, shapes: [b, c] },
  ];
  distributeLayerArtwork(p, p.layers[0].id);
  expect(p.layers.map((l) => l.keys.flatMap((k) => k.shapes).map((s) => s.id))).toEqual([
    ['a'],
    ['b', 'b', 'b'],
    ['c'],
  ]);
  expect(p.layers[0].keys[0].shapes).toEqual([]);
});
it('rejects conflicting stacking order and changing group ownership atomically', () => {
  for (const kind of ['order', 'group']) {
    const p = newProject(),
      a = paint('a'),
      b = paint('b');
    p.layers[0].keys = [
      { frame: 0, shapes: [a, b] },
      { frame: 2, shapes: kind === 'order' ? [b, a] : [{ ...a, groups: ['new'] }, b] },
    ];
    const before = clone(p);
    expect(() => distributeLayerArtwork(p, p.layers[0].id)).toThrow(
      kind === 'order' ? 'stacking order' : 'changes groups',
    );
    expect(p).toEqual(before);
  }
});
it('keeps empty/single-unit layers unchanged and rejects protected layers without mutation', () => {
  const p = newProject();
  for (const shapes of [[], [paint('a')]]) {
    p.layers[0].keys[0].shapes = shapes;
    const before = clone(p);
    expect(distributeLayerArtwork(p, p.layers[0].id)).toEqual([p.layers[0].id]);
    expect(p).toEqual(before);
  }
  p.layers[0].locked = true;
  const before = clone(p);
  expect(() => distributeLayerArtwork(p, p.layers[0].id)).toThrow('unlocked');
  expect(p).toEqual(before);
});
