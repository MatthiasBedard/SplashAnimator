import { expect, it } from 'vitest';
import { newLayer, newProject, setFrameScript, validateProject } from '../packages/document/src';
import { prepareFrameLabel, validateFrameLabels } from '../packages/document/src/frame-labels';
import { finishSymbolScene, prepareSymbolScene } from '../apps/editor/src/symbol-scene-scope';
import { editLayerFrameRanges, editRootExposure, relocateFrameKeys, removeLayerKeyframes, retimeLayerFrameRanges } from '../packages/animation/src/timeline';

it('validates ordered labels and prepares detached add, rename and removal', () => {
  const original = [{ frame: 2, name: 'Reveal' }];
  const next = prepareFrameLabel(original, 6, 0, '  Start  ');
  expect(next).toEqual([{ frame: 0, name: 'Start' }, ...original]);
  expect(prepareFrameLabel(next, 6, 2, 'Hold')).toEqual([{ frame: 0, name: 'Start' }, { frame: 2, name: 'Hold' }]);
  expect(prepareFrameLabel(original, 6, 2, null)).toBeUndefined();
  expect(original).toEqual([{ frame: 2, name: 'Reveal' }]);
  expect(() => prepareFrameLabel(original, 6, 1, 'Reveal')).toThrow('unique');
  expect(() => prepareFrameLabel(original, 6, 6, 'Out')).toThrow('existing frame');
  expect(() => validateFrameLabels([{ frame: 4, name: 'B' }, { frame: 0, name: 'A' }], 6)).toThrow();
});

it('moves only annotations owned by the routed key and rejects occupied annotation destinations atomically', () => {
  const project = newProject();
  project.duration = 12;
  const owner = project.layers[0], target = newLayer('Target');
  owner.keys.push({ frame: 2, shapes: [] });
  target.keys.push({ frame: 2, shapes: [] }, { frame: 6, shapes: [] });
  project.layers.push(target);
  project.frameLabels = [{ frame: 2, name: 'Cue', layerId: owner.id }, { frame: 6, name: 'Other', layerId: target.id }];
  setFrameScript(project, 2, 'state.hit=true;', owner.id);
  const before = structuredClone(project);
  const routes = [{ sourceId: owner.id, targetId: target.id }];
  expect(() => relocateFrameKeys(project, routes, 2, 2, 6)).toThrow('already has a frame label');
  expect(project).toEqual(before);
  relocateFrameKeys(project, routes, 2, 2, 4);
  expect(project.frameLabels).toEqual([{ frame: 4, name: 'Cue', layerId: target.id }, before.frameLabels![1]]);
  expect(project.frameScripts).toEqual([{ frame: 4, source: 'state.hit=true;', layerId: target.id }]);
  editRootExposure(project, target.id, 2, 'insert-frame');
  expect(project.frameLabels?.map(label => label.frame)).toEqual([5, 7]);
  expect(project.frameScripts?.[0].frame).toBe(5);
  removeLayerKeyframes(project, [target.id], 5, 5);
  expect(project.frameLabels).toEqual([{ frame: 7, name: 'Other', layerId: target.id }]);
  expect(project.frameScripts).toBeUndefined();
});

it('validates original getters without reading them and keeps root and symbol names independent', () => {
  let read = 0;
  const invalid = [{ frame: 0, get name() { read++; return 'Unsafe'; } }];
  expect(() => validateFrameLabels(invalid, 1)).toThrow();
  expect(read).toBe(0);
  const project = newProject();
  project.duration = 2;
  project.frameLabels = [{ frame: 0, name: 'Start' }];
  const definition = {
    id: 'symbol', name: 'Symbol', width: 12, height: 12,
    shapes: [{ id: 'art', kind: 'rectangle' as const, x: 0, y: 0, width: 12, height: 12,
      rotation: 0, fill: '#ff0000', stroke: '#000000', strokeWidth: 0, points: [] }],
    timeline: { duration: 4, keys: [], frameLabels: [{ frame: 3, name: 'Start' }] },
  };
  project.symbols = [definition];
  expect(validateProject(project)).toEqual(project);
  const scene = prepareSymbolScene(project, definition)!;
  const original = structuredClone(scene.project);
  scene.project.frameLabels = prepareFrameLabel(scene.project.frameLabels, 4, 1, 'Reveal');
  expect(finishSymbolScene(definition, original, scene.project).timeline?.frameLabels)
    .toEqual([{ frame: 1, name: 'Reveal' }, { frame: 3, name: 'Start' }]);
  expect(project.frameLabels).toEqual([{ frame: 0, name: 'Start' }]);
});

it('keeps labels and scripts with their exposure starts through reversal and retiming', () => {
  const project = newProject();
  project.duration = 14;
  const owner = project.layers[0], other = newLayer('Other');
  owner.keys.push(...[2, 5, 9].map(frame => ({ frame, shapes: [] })));
  other.keys.push({ frame: 8, shapes: [] });
  project.layers.push(other);
  project.frameLabels = [{ frame: 2, name: 'Cue', layerId: owner.id }, { frame: 8, name: 'Other', layerId: other.id }];
  setFrameScript(project, 2, 'state.hit=true;', owner.id);
  setFrameScript(project, 9, 'state.tail=true;', owner.id);

  editLayerFrameRanges(project, [owner.id], 1, 7, 'reverse');
  // Frame 2 started a three-frame exposure, which now occupies frames 4–6.
  expect(project.frameLabels.map(label => label.frame)).toEqual([4, 8]);
  expect(project.frameScripts?.map(script => script.frame)).toEqual([4, 9]);
  retimeLayerFrameRanges(project, [owner.id], 1, 7, 14);
  expect(project.frameLabels).toEqual([{ frame: 7, name: 'Cue', layerId: owner.id }, { frame: 8, name: 'Other', layerId: other.id }]);
  expect(project.frameScripts?.map(script => script.frame)).toEqual([7, 16]);
  expect(owner.keys.map(key => key.frame)).toEqual([0, 1, 7, 13, 15, 16]);
});

it('rolls back a time edit whose label would collide with a label on another layer', () => {
  const project = newProject();
  project.duration = 10;
  const owner = project.layers[0], other = newLayer('Other');
  owner.keys.push({ frame: 2, shapes: [] }, { frame: 5, shapes: [] });
  other.keys.push({ frame: 4, shapes: [] });
  project.layers.push(other);
  project.frameLabels = [{ frame: 2, name: 'Cue', layerId: owner.id }, { frame: 4, name: 'Other', layerId: other.id }];
  const before = structuredClone(project);
  expect(() => editLayerFrameRanges(project, [owner.id], 1, 7, 'reverse')).toThrow('already has a frame label');
  expect(project).toEqual(before);
});
