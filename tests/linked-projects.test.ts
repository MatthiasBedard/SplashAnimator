import { describe, expect, it } from 'vitest';
import { newProject, validateProject, type Project, type Vector, type SymbolDefinition } from '../packages/document/src';
import {
  addLinkedProject, directDependencies, importLinkedItems, libraryDependencies, linkedFolderId, linkedMirror,
  linkedSourceOf, parseLinkedFolder, pruneLinkedAssets, pullLinked, unlinkProject, validateLinkedProjects, writeBackLinked,
} from '../packages/document/src/linked-projects';
import { loadProject, saveProject, type DirectoryStore } from '../packages/document/src/storage';

const rect = (id: string, extra: Partial<Vector> = {}): Vector => ({
  id, kind: 'rectangle', x: 0, y: 0, width: 10, height: 10, rotation: 0, fill: '#ff0000', stroke: '#000000',
  strokeWidth: 0, points: [], ...extra,
});
const instance = (id: string, symbolId: string): Vector => ({ ...rect(id), kind: 'symbol', symbolId });
const symbol = (id: string, name: string, shapes: Vector[]): SymbolDefinition => ({ id, name, width: 10, height: 10, shapes });

/** Shared library: Hero uses Eye, and Eye is filled with the Paper bitmap. */
function sourceProject(): Project {
  const p = newProject('Shared');
  p.assets = [{ id: 'paper', path: 'assets/bitmaps/paper.png', bitmap: { name: 'Paper', width: 2, height: 3 } }];
  p.symbols = [
    symbol('eye', 'Eye', [rect('eye-art', { bitmap: { assetId: 'paper', x: 0, y: 0, width: 2, height: 3 } })]),
    symbol('hero', 'Hero', [instance('hero-eye', 'eye'), rect('hero-body')]),
    symbol('tree', 'Tree', [rect('trunk')]),
  ];
  p.libraryFolders = [{ id: 'chars', name: 'Characters' }];
  p.libraryItems = [{ kind: 'symbol', id: 'hero', folderId: 'chars' }];
  return validateProject(p);
}
function linked(source = sourceProject()) {
  const local = newProject('Game');
  const link = addLinkedProject(local, { name: 'Shared', location: 'Shared.spl', revision: 'r1' }, 'Game.spl');
  return { local: validateProject(local), link, source };
}

describe('link model', () => {
  it('stores a reference to the linked project and validates it', () => {
    const { local, link } = linked();
    expect(local.linkedProjects).toEqual([{ id: link.id, name: 'Shared', location: 'Shared.spl', revision: 'r1' }]);
    expect(() => addLinkedProject(local, { name: 'Shared', location: 'Shared.spl' })).toThrow(/already linked/);
    expect(() => addLinkedProject(local, { name: 'Self', location: 'Game.spl' }, 'Game.spl')).toThrow(/itself/);
    expect(() => validateLinkedProjects({ linkedAssets: [{ project: 'nope', kind: 'symbol', id: 'a', source: 'a' }] })).toThrow();
    expect(() => validateProject({ ...local, linkedProjects: [{ id: 'x' }] })).toThrow();
  });

  it('round-trips links and mirrors through save and load', async () => {
    const { local, link, source } = linked();
    const { project } = importLinkedItems(local, link.id, source, [{ kind: 'symbol', id: 'tree' }], 'mirror');
    const files = new Map<string, string>();
    const store: DirectoryStore = {
      read: async (path) => files.get(path) ?? Promise.reject(Error('Missing')),
      exists: async (path) => files.has(path),
      writeNew: async (path, content) => void files.set(path, content),
      commit: async (path, content) => void files.set(path, content),
    };
    await saveProject(store, project, null);
    const loaded = await loadProject(store);
    expect(loaded.project.linkedProjects).toEqual(project.linkedProjects);
    expect(loaded.project.linkedAssets).toEqual([{ project: link.id, kind: 'symbol', id: 'tree', source: 'tree' }]);
  });

  it('names virtual Library folders for linked projects', () => {
    expect(parseLinkedFolder(linkedFolderId())).toEqual({ folderId: '' });
    expect(parseLinkedFolder(linkedFolderId('L1'))).toEqual({ linkId: 'L1', folderId: '' });
    expect(parseLinkedFolder(linkedFolderId('L1', 'chars'))).toEqual({ linkId: 'L1', folderId: 'chars' });
    expect(parseLinkedFolder('chars')).toBeUndefined();
  });
});

describe('dependencies', () => {
  it('collects nested symbols, bitmaps, sounds and fonts, dependencies first', () => {
    const source = sourceProject();
    expect(libraryDependencies(source, [{ kind: 'symbol', id: 'hero' }])).toEqual([
      { kind: 'asset', id: 'paper' }, { kind: 'symbol', id: 'eye' }, { kind: 'symbol', id: 'hero' },
    ]);
    const p = newProject();
    p.assets = [
      { id: 'beep', path: 'assets/audio/beep.wav', audio: { name: 'Beep', format: 'pcm16-wav', sampleRate: 44100, channels: 1, frames: 10 } },
      { id: 'font', path: 'assets/fonts/font.json', font: { name: 'Hand', family: 'Splash Font Hand', bytes: 10 } },
    ];
    const button = { ...symbol('b', 'Button', [rect('t', { kind: 'text', text: { content: 'Hi', font: 'Splash Font Hand', size: 12, bold: false, italic: false, align: 'left' } })]),
      buttonSounds: { over: 'beep' } };
    expect(directDependencies(p, button).map((ref) => ref.id).sort()).toEqual(['beep', 'font']);
  });
});

describe('import (mirror) and resolution', () => {
  it('mirrors a linked symbol with everything it uses and keeps source ids', () => {
    const { local, link, source } = linked();
    const result = importLinkedItems(local, link.id, source, [{ kind: 'symbol', id: 'hero' }], 'mirror');
    const project = validateProject(result.project);
    expect(result.imported).toEqual([{ kind: 'symbol', id: 'hero' }]);
    expect(project.symbols!.map((s) => s.id).sort()).toEqual(['eye', 'hero']);
    expect(project.assets.map((a) => a.id)).toEqual(['paper']);
    expect(linkedMirror(project, link.id, 'symbol', 'eye')).toBe('eye');
    expect(linkedSourceOf(project, 'asset', 'paper')?.project).toBe(link.id);
    // Mirrors are not placed in local folders: they appear under Linked Projects.
    expect(project.libraryItems ?? []).toEqual([]);
    // Importing again reuses the mirror.
    const again = importLinkedItems(project, link.id, source, [{ kind: 'symbol', id: 'eye' }], 'mirror');
    expect(again.project.symbols).toHaveLength(2);
  });

  it('gives mirrors new ids and paths when this project already uses the source ids', () => {
    const { local, link, source } = linked();
    local.symbols = [symbol('eye', 'My eye', [rect('x')])];
    local.assets = [{ id: 'other', path: 'assets/bitmaps/paper.png', bitmap: { name: 'Mine', width: 1, height: 1 } }];
    const { project } = importLinkedItems(validateProject(local), link.id, source, [{ kind: 'symbol', id: 'hero' }], 'mirror');
    validateProject(project);
    const eye = linkedMirror(project, link.id, 'symbol', 'eye')!;
    expect(eye).not.toBe('eye');
    const hero = project.symbols!.find((s) => s.id === 'hero')!;
    expect(hero.shapes[0].symbolId).toBe(eye);
    const paper = project.assets.find((a) => a.id === 'paper')!;
    expect(paper.path).not.toBe('assets/bitmaps/paper.png');
  });

  it('asks for the sound files a mirror needs', () => {
    const { local, link, source } = linked();
    source.assets.push({ id: 'beep', path: 'assets/audio/beep.wav', audio: { name: 'Beep', format: 'pcm16-wav', sampleRate: 44100, channels: 1, frames: 10 } });
    const { audio } = importLinkedItems(local, link.id, validateProject(source), [{ kind: 'asset', id: 'beep' }], 'mirror');
    expect(audio).toEqual([{ from: 'assets/audio/beep.wav', to: 'assets/audio/beep.wav' }]);
  });
});

describe('write-back to the source project', () => {
  it('writes an edited linked symbol back with source ids', () => {
    const { local, link, source } = linked();
    let { project } = importLinkedItems(local, link.id, source, [{ kind: 'symbol', id: 'hero' }], 'mirror');
    project.symbols!.find((s) => s.id === 'hero')!.shapes[1].fill = '#00ff00';
    const result = writeBackLinked(project, link.id, source);
    expect(result.changed).toEqual(['Hero']);
    const updated = validateProject(result.source!);
    expect(updated.symbols!.find((s) => s.id === 'hero')!.shapes[1].fill).toBe('#00ff00');
    // Untouched source items stay as they are.
    expect(updated.symbols!.find((s) => s.id === 'tree')).toEqual(source.symbols!.find((s) => s.id === 'tree'));
    project = result.project;
    expect(writeBackLinked(project, link.id, updated).source).toBeUndefined();
  });

  it('maps renamed local ids back to the source ids', () => {
    const { local, link, source } = linked();
    local.symbols = [symbol('eye', 'My eye', [rect('x')])];
    const { project } = importLinkedItems(validateProject(local), link.id, source, [{ kind: 'symbol', id: 'hero' }], 'mirror');
    const eye = linkedMirror(project, link.id, 'symbol', 'eye')!;
    project.symbols!.find((s) => s.id === eye)!.name = 'Eye (edited)';
    const updated = validateProject(writeBackLinked(project, link.id, source).source!);
    expect(updated.symbols!.find((s) => s.id === 'eye')!.name).toBe('Eye (edited)');
    expect(updated.symbols!.find((s) => s.id === 'hero')!.shapes[0].symbolId).toBe('eye');
    expect(updated.symbols!.some((s) => s.id === eye)).toBe(false);
  });

  it('moves a local symbol used by a linked symbol into the source project', () => {
    const { local, link, source } = linked();
    let { project } = importLinkedItems(local, link.id, source, [{ kind: 'symbol', id: 'tree' }], 'mirror');
    project.symbols!.push(symbol('leaf', 'Leaf', [rect('l')]));
    project.symbols!.find((s) => s.id === 'tree')!.shapes.push(instance('tree-leaf', 'leaf'));
    project = validateProject(project);
    const result = writeBackLinked(project, link.id, source);
    const updated = validateProject(result.source!);
    expect(updated.symbols!.map((s) => s.id)).toContain('leaf');
    expect(linkedSourceOf(result.project, 'symbol', 'leaf')?.project).toBe(link.id);
    expect(result.changed.sort()).toEqual(['Leaf', 'Tree']);
  });

  it('refuses to move an item that belongs to another linked project', () => {
    const { local, link, source } = linked();
    const other = addLinkedProject(local, { name: 'Other', location: 'Other.spl' });
    const otherSource = newProject('Other');
    otherSource.symbols = [symbol('rock', 'Rock', [rect('r')])];
    let { project } = importLinkedItems(local, link.id, source, [{ kind: 'symbol', id: 'tree' }], 'mirror');
    project = importLinkedItems(project, other.id, otherSource, [{ kind: 'symbol', id: 'rock' }], 'mirror').project;
    project.symbols!.find((s) => s.id === 'tree')!.shapes.push(instance('tree-rock', 'rock'));
    expect(() => writeBackLinked(project, link.id, source)).toThrow(/Rock.*Other.*Clone/);
  });

  it('writes a changed sound to a new file in the source', () => {
    const { local, link } = linked();
    const source = sourceProject();
    source.assets.push({ id: 'beep', path: 'assets/audio/beep.wav', audio: { name: 'Beep', format: 'pcm16-wav', sampleRate: 44100, channels: 1, frames: 10 } });
    const { project } = importLinkedItems(local, link.id, source, [{ kind: 'asset', id: 'beep' }], 'mirror');
    const beep = project.assets.find((a) => a.id === 'beep')!;
    beep.audio!.frames = 20;
    beep.path = 'assets/audio/replaced.wav';
    const result = writeBackLinked(project, link.id, source);
    const written = result.source!.assets.find((a) => a.id === 'beep')!;
    expect(written.path).not.toBe('assets/audio/beep.wav');
    expect(result.audio).toEqual([{ from: 'assets/audio/replaced.wav', to: written.path }]);
  });
});

describe('pull from the source project', () => {
  it('updates mirrors the source changed and imports what they use now', () => {
    const { local, link, source } = linked();
    const { project } = importLinkedItems(local, link.id, source, [{ kind: 'symbol', id: 'tree' }], 'mirror');
    const changed = sourceProject();
    changed.symbols!.find((s) => s.id === 'tree')!.shapes.push(instance('tree-eye', 'eye'));
    const result = pullLinked(project, link.id, validateProject(changed));
    const pulled = validateProject(result.project);
    expect(result.changed).toEqual(['Tree']);
    expect(pulled.symbols!.map((s) => s.id).sort()).toEqual(['eye', 'tree']);
    expect(linkedMirror(pulled, link.id, 'asset', 'paper')).toBe('paper');
  });

  it('keeps a mirror whose source item was deleted', () => {
    const { local, link, source } = linked();
    const { project } = importLinkedItems(local, link.id, source, [{ kind: 'symbol', id: 'tree' }], 'mirror');
    const changed = sourceProject();
    changed.symbols = changed.symbols!.filter((s) => s.id !== 'tree');
    const result = pullLinked(project, link.id, changed);
    expect(result.changed).toEqual([]);
    expect(result.project.symbols!.map((s) => s.id)).toEqual(['tree']);
  });
});

describe('Clone Asset', () => {
  it('copies an asset and everything it uses as ordinary local items', () => {
    const { local, link, source } = linked();
    local.symbols = [symbol('mine', 'Eye', [rect('x')])];
    local.libraryFolders = [{ id: 'f', name: 'Imported' }];
    const result = importLinkedItems(validateProject(local), link.id, source, [{ kind: 'symbol', id: 'hero' }], 'clone', 'f');
    const project = validateProject(result.project);
    expect(project.linkedAssets).toBeUndefined();
    expect(project.symbols).toHaveLength(3);
    const hero = project.symbols!.find((s) => s.id === result.imported[0].id)!;
    expect(hero.id).not.toBe('hero');
    expect(hero.name).toBe('Hero');
    const eye = project.symbols!.find((s) => s.id === hero.shapes[0].symbolId)!;
    expect(eye.name).toBe('Eye 2');
    const paper = project.assets.find((a) => a.id === eye.shapes[0].bitmap!.assetId)!;
    expect(paper.id).not.toBe('paper');
    expect(project.libraryItems!.map((item) => item.folderId)).toEqual(['f', 'f', 'f']);
  });

  it('clones independent copies even when the asset is already mirrored', () => {
    const { local, link, source } = linked();
    const mirrored = importLinkedItems(local, link.id, source, [{ kind: 'symbol', id: 'hero' }], 'mirror').project;
    const result = importLinkedItems(mirrored, link.id, source, [{ kind: 'symbol', id: 'hero' }], 'clone');
    const project = validateProject(result.project);
    expect(project.symbols).toHaveLength(4);
    expect(project.linkedAssets).toHaveLength(3);
    expect(linkedSourceOf(project, 'symbol', result.imported[0].id)).toBeUndefined();
  });

  it('reuses an embedded font of the same family', () => {
    const { local, link } = linked();
    const source = newProject('Shared');
    const font = { name: 'Hand', family: 'Splash Font Hand', bytes: 10 };
    source.assets = [{ id: 'f1', path: 'assets/fonts/f1.json', font }];
    source.symbols = [symbol('label', 'Label', [rect('t', { kind: 'text', text: { content: 'Hi', font: 'Splash Font Hand', size: 12, bold: false, italic: false, align: 'left' } })])];
    local.assets = [{ id: 'mine', path: 'assets/fonts/mine.json', font }];
    const { project } = importLinkedItems(local, link.id, source, [{ kind: 'symbol', id: 'label' }], 'clone');
    expect(project.assets.filter((a) => a.font)).toHaveLength(1);
  });
});

describe('unlink', () => {
  it('keeps mirrored items as local items and forgets the link', () => {
    const { local, link, source } = linked();
    const { project } = importLinkedItems(local, link.id, source, [{ kind: 'symbol', id: 'tree' }], 'mirror');
    const unlinked = validateProject(unlinkProject(project, link.id));
    expect(unlinked.linkedProjects).toBeUndefined();
    expect(unlinked.linkedAssets).toBeUndefined();
    expect(unlinked.symbols!.map((s) => s.id)).toEqual(['tree']);
  });

  it('prunes records of deleted mirrors', () => {
    const { local, link, source } = linked();
    const { project } = importLinkedItems(local, link.id, source, [{ kind: 'symbol', id: 'tree' }], 'mirror');
    project.symbols = [];
    pruneLinkedAssets(project);
    expect(project.linkedAssets).toBeUndefined();
  });
});
