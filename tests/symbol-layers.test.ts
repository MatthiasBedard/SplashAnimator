import { it, expect } from 'vitest';
import {
  newProject,
  validateProject,
  type SymbolDefinition,
  type Vector,
} from '../packages/document/src';
import {
  expandSymbols,
  symbolInstance,
  symbolUsed,
  updateSymbolTimeline,
} from '../packages/geometry/src/symbols';
const art = (fill: string): Vector => ({
  id: 'art',
  kind: 'rectangle',
  x: 0,
  y: 0,
  width: 30,
  height: 20,
  rotation: 0,
  fill,
  stroke: '#000000',
  strokeWidth: 0,
  points: [],
  groups: ['group'],
});
function fixture() {
  const p = newProject();
  const child: SymbolDefinition = {
    id: 'child',
    name: 'Child',
    width: 30,
    height: 20,
    shapes: [art('#ff0000')],
    timeline: { duration: 2, keys: [{ frame: 1, shapes: [art('#0000ff')] }] },
  };
  const def: SymbolDefinition = {
    id: 'parent',
    name: 'Parent',
    width: 30,
    height: 20,
    shapes: [art('#00ff00')],
    timeline: {
      duration: 5,
      keys: [],
      layers: [
        {
          id: 'overlay',
          name: 'Overlay',
          visible: true,
          locked: false,
          keys: [
            { frame: 0, shapes: [] },
            { frame: 2, shapes: [symbolInstance(child, 0, 0)] },
          ],
        },
      ],
    },
  };
  p.symbols = [def, child];
  const instance = symbolInstance(def, 100, 100);
  p.layers[0].keys[0].shapes = [instance];
  return { p, def, child, instance };
}
it('evaluates independent symbol layer exposures, nested local ages, visibility and namespaced identities', () => {
  const { p, def, instance } = fixture();
  expect(validateProject(p)).toEqual(p);
  expect(expandSymbols(p, [instance], 1).map((s) => s.fill)).toEqual(['#00ff00']);
  expect(expandSymbols(p, [instance], 2).map((s) => s.fill)).toEqual(['#00ff00', '#ff0000']);
  expect(expandSymbols(p, [instance], 3).map((s) => s.fill)).toEqual(['#00ff00', '#0000ff']);
  const layered = expandSymbols(p, [instance], 3);
  expect(layered[1].id).toContain('/overlay/');
  expect(layered[1].groups![0]).toContain('/overlay/');
  def.timeline!.layers![0].locked = true;
  expect(expandSymbols(p, [instance], 3)).toHaveLength(2);
  def.timeline!.layers![0].visible = false;
  expect(expandSymbols(p, [instance], 3)).toHaveLength(1);
  expect(symbolUsed(p, 'child')).toBe(true);
});
it('validates hidden symbol layer references, ordering, duration and cycles atomically', () => {
  const { p, def } = fixture();
  const before = structuredClone(p);
  const draft = structuredClone(def);
  draft.timeline!.layers![0].visible = false;
  draft.timeline!.layers![0].keys[1].shapes = [symbolInstance(def, 0, 0)];
  expect(() => updateSymbolTimeline(p, def.id, draft)).toThrow('cycle');
  expect(p).toEqual(before);
  draft.timeline!.layers![0].keys[1].shapes = [];
  draft.timeline!.duration = 2;
  expect(() => updateSymbolTimeline(p, def.id, draft)).toThrow('ordering');
  expect(p).toEqual(before);
  draft.timeline!.duration = 5;
  draft.timeline!.layers![0].id = '@base';
  expect(() => updateSymbolTimeline(p, def.id, draft)).toThrow('symbol layer');
});
