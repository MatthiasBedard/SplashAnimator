import { expect, it } from 'vitest';
import { newProject, validateProject, type Project, type SymbolDefinition, type Vector } from '../packages/document/src';
import { moveLibraryItem, setLibraryFolder, setLibraryLink } from '../packages/document/src/library';
import { duplicateSymbol, symbolInstance } from '../packages/geometry/src/symbols';
import {
  composeScopedSymbolProject,
  finishSymbolScene,
  ownScopedLibraryAdditions,
  prepareSymbolScene,
  scopedNestedDefinitions,
  stageScopedNestedDefinitions,
  scopedAssets,
} from '../apps/editor/src/symbol-scene-scope';
import { recordLibraryOp, scopedLibraryChanges } from '../apps/editor/src/symbol-library-draft';

const art: Vector = {
  id: 'art', kind: 'rectangle', x: 0, y: 0, width: 40, height: 30, rotation: 0,
  fill: '#ff0000', stroke: '#000000', strokeWidth: 0, points: [],
};

/** A scene placing 'outer', which places 'inner'; 'other' is also on the scene. */
function scene() {
  const project = newProject();
  project.layers[0].drawingMode = 'object';
  const inner: SymbolDefinition = { id: 'inner', name: 'Inner', width: 40, height: 30, shapes: [structuredClone(art)] };
  const other: SymbolDefinition = { id: 'other', name: 'Other', width: 40, height: 30, shapes: [{ ...structuredClone(art), id: 'o' }] };
  const outer: SymbolDefinition = { id: 'outer', name: 'Outer', width: 100, height: 80, shapes: [
    { ...symbolInstance(inner, 10, 10), id: 'inner-here' },
    { ...symbolInstance(other, 50, 10), id: 'other-here' },
  ] };
  project.symbols = [inner, other, outer];
  project.layers[0].keys = [{ frame: 0, shapes: [
    { ...symbolInstance(outer, 100, 100), id: 'outer-here' },
    { ...symbolInstance(other, 300, 100), id: 'other-scene' },
  ] }];
  validateProject(project);
  return project;
}

/** Edit inside 'outer', run a Library command on its draft, then save. */
function save(project: Project, change: (draft: Project) => Project | void) {
  const definition = project.symbols!.find(symbol => symbol.id === 'outer')!;
  const opened = prepareSymbolScene(project, definition)!;
  const draft = structuredClone(opened.project);
  const edited = change(draft) ?? draft;
  const saved = finishSymbolScene(definition, opened.original, edited);
  return composeScopedSymbolProject(project, [saved, ...scopedNestedDefinitions(opened.original, edited)],
    scopedAssets(opened.original, edited), [scopedLibraryChanges(opened.original, edited)]);
}

it('renames, retypes, links and files other Library symbols from inside a symbol', () => {
  const result = save(scene(), draft => {
    const other = draft.symbols!.find(symbol => symbol.id === 'other')!;
    other.name = 'Renamed';
    other.defaultPlayback = 'movie';
    other.scriptClass = 'Hero';
    setLibraryFolder(draft, { id: 'folder', name: 'Characters' });
    moveLibraryItem(draft, 'symbol', 'other', 'folder');
    setLibraryLink(draft, 'symbol', 'other', 'game.Hero');
  });
  const other = result.symbols!.find(symbol => symbol.id === 'other')!;
  expect(other).toMatchObject({ name: 'Renamed', defaultPlayback: 'movie', scriptClass: 'Hero' });
  expect(result.libraryFolders).toEqual([{ id: 'folder', name: 'Characters' }]);
  expect(result.libraryLinks).toContainEqual({ kind: 'symbol', id: 'other', name: 'game.Hero' });
  validateProject(result);
});

it('renames the open symbol itself', () => {
  const result = save(scene(), draft => { draft.symbols!.find(symbol => symbol.id === 'outer')!.name = 'Hero'; });
  expect(result.symbols!.find(symbol => symbol.id === 'outer')!.name).toBe('Hero');
});

it('duplicates a symbol from inside a symbol', () => {
  const project = scene();
  const definition = project.symbols!.find(symbol => symbol.id === 'outer')!;
  const opened = prepareSymbolScene(project, definition)!;
  const before = structuredClone(opened.project);
  const draft = structuredClone(before);
  const copy = duplicateSymbol(draft, 'other');
  ownScopedLibraryAdditions(opened.original, before, draft);
  const saved = finishSymbolScene(definition, opened.original, draft);
  const result = composeScopedSymbolProject(project, [saved, ...scopedNestedDefinitions(opened.original, draft)],
    [], [scopedLibraryChanges(opened.original, draft)]);
  expect(result.symbols!.find(symbol => symbol.id === copy.id)?.shapes).toEqual(project.symbols![1].shapes);
});

it('changes another symbol\'s registration in the draft and across the project on Save', () => {
  const project = scene();
  const result = save(project, draft => recordLibraryOp(draft, { kind: 'registration', symbolId: 'other', index: 4 }));
  const other = result.symbols!.find(symbol => symbol.id === 'other')!;
  expect(other.registrationOffset).toEqual({ x: 20, y: 15 });
  expect(other.shapes[0].x).toBe(-20);
  // Instances on the scene and inside the open symbol keep their place on screen.
  expect(result.layers[0].keys[0].shapes.find(shape => shape.id === 'other-scene')!.x).toBe(320);
  expect(result.symbols!.find(symbol => symbol.id === 'outer')!.shapes.find(shape => shape.id === 'other-here')!.x).toBe(70);
  validateProject(result);
});

it('deletes a symbol from inside a symbol, removing its instances everywhere on Save', () => {
  const result = save(scene(), draft => recordLibraryOp(draft, { kind: 'delete', items: [{ kind: 'symbol', id: 'other' }] }));
  expect(result.symbols!.map(symbol => symbol.id)).toEqual(['inner', 'outer']);
  expect(result.layers[0].keys[0].shapes.map(shape => shape.id)).toEqual(['outer-here']);
  expect(result.symbols!.find(symbol => symbol.id === 'outer')!.shapes.map(shape => shape.id)).toEqual(['inner-here']);
  validateProject(result);
});

it('still rejects changing another symbol\'s artwork from a draft', () => {
  const project = scene();
  const definition = project.symbols!.find(symbol => symbol.id === 'outer')!;
  const opened = prepareSymbolScene(project, definition)!;
  const draft = structuredClone(opened.project);
  draft.symbols!.find(symbol => symbol.id === 'other')!.shapes[0].x = 99;
  expect(() => finishSymbolScene(definition, opened.original, draft)).toThrow(/unowned library data|scene-level data/);
});

it('passes a nested draft\'s Library changes through its parent draft', () => {
  const project = scene();
  const outer = project.symbols!.find(symbol => symbol.id === 'outer')!;
  const parent = prepareSymbolScene(project, outer)!;
  const inner = parent.project.symbols!.find(symbol => symbol.id === 'inner')!;
  const child = prepareSymbolScene(parent.project, inner)!;
  const childDraft = recordLibraryOp(structuredClone(child.project), { kind: 'delete', items: [{ kind: 'symbol', id: 'other' }] });
  childDraft.symbols!.find(symbol => symbol.id === 'inner')!.name = 'Small';
  const innerSaved = finishSymbolScene(inner, child.original, childDraft);
  const parentDraft = stageScopedNestedDefinitions(parent.original, parent.project, [innerSaved], [],
    scopedLibraryChanges(child.original, childDraft));
  expect(parentDraft.layers[0].keys[0].shapes.map(shape => shape.id)).toEqual(['inner-here']);
  const outerSaved = finishSymbolScene(outer, parent.original, parentDraft);
  const result = composeScopedSymbolProject(project, [outerSaved, ...scopedNestedDefinitions(parent.original, parentDraft)],
    [], [scopedLibraryChanges(parent.original, parentDraft)]);
  expect(result.symbols!.map(symbol => [symbol.id, symbol.name])).toEqual([['inner', 'Small'], ['outer', 'Outer']]);
  expect(result.layers[0].keys[0].shapes.map(shape => shape.id)).toEqual(['outer-here']);
  validateProject(result);
});

it('edits another symbol’s frame scripts from inside a symbol, as Flash’s script navigator does', () => {
  const project = scene();
  const other = project.symbols!.find(symbol => symbol.id === 'other')!;
  other.timeline = { duration: 4, keys: [], frameScripts: [{ frame: 1, source: 'stop();' }] };
  validateProject(project);
  const result = save(project, draft => {
    const timeline = draft.symbols!.find(symbol => symbol.id === 'other')!.timeline!;
    timeline.frameScripts = [{ frame: 1, source: 'play();' }, { frame: 3, source: 'stop();' }];
  });
  expect(result.symbols!.find(symbol => symbol.id === 'other')!.timeline!.frameScripts)
    .toEqual([{ frame: 1, source: 'play();' }, { frame: 3, source: 'stop();' }]);
  const removed = save(project, draft => { delete draft.symbols!.find(symbol => symbol.id === 'other')!.timeline!.frameScripts; });
  expect(removed.symbols!.find(symbol => symbol.id === 'other')!.timeline!.frameScripts).toBeUndefined();
  // Its artwork still belongs to its own timeline.
  expect(() => save(project, draft => { draft.symbols!.find(symbol => symbol.id === 'other')!.timeline!.duration = 5; }))
    .toThrow(/unowned library data/);
});

it('edits the scene’s frame scripts from inside a symbol and through a nested draft, as Flash’s script navigator does', () => {
  const project = scene();
  project.frameScripts = [{ frame: 0, source: 'stop();' }];
  validateProject(project);
  const scripts = (draft: Project, frameScripts?: { frame: number; source: string }[]) =>
    Object.assign(draft, { symbolSceneRootScripts: frameScripts ? { frameScripts } : {} });
  expect(save(project, draft => { scripts(draft, [{ frame: 0, source: 'play();' }]); }).frameScripts)
    .toEqual([{ frame: 0, source: 'play();' }]);
  expect(save(project, draft => { scripts(draft); }).frameScripts).toBeUndefined();
  // Untouched, the scene keeps its scripts.
  expect(save(project, () => {}).frameScripts).toEqual([{ frame: 0, source: 'stop();' }]);
  // A nested draft hands its edit to the enclosing draft, which publishes it on Save.
  const outer = project.symbols!.find(symbol => symbol.id === 'outer')!;
  const parent = prepareSymbolScene(project, outer)!;
  const inner = parent.project.symbols!.find(symbol => symbol.id === 'inner')!;
  const child = prepareSymbolScene(parent.project, inner)!;
  const childDraft = scripts(structuredClone(child.project), [{ frame: 0, source: 'gotoAndPlay(1);' }]);
  const innerSaved = finishSymbolScene(inner, child.original, childDraft);
  const parentDraft = stageScopedNestedDefinitions(parent.original, parent.project, [innerSaved], [],
    scopedLibraryChanges(child.original, childDraft));
  expect(parentDraft.frameScripts).toEqual(parent.project.frameScripts);
  const outerSaved = finishSymbolScene(outer, parent.original, parentDraft);
  const result = composeScopedSymbolProject(project, [outerSaved, ...scopedNestedDefinitions(parent.original, parentDraft)],
    scopedAssets(parent.original, parentDraft), [scopedLibraryChanges(parent.original, parentDraft)]);
  expect(result.frameScripts).toEqual([{ frame: 0, source: 'gotoAndPlay(1);' }]);
  expect(result).not.toHaveProperty('symbolSceneRootScripts');
});
