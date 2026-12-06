import { clone, validateProject, type Asset, type FrameScript, type Project, type SymbolDefinition } from '../../../packages/document/src';
import { prepareLibraryDeletion } from '../../../packages/document/src/delete-library-items';
import type { LibraryItemKind } from '../../../packages/document/src/library';
import { setSymbolRegistration } from '../../../packages/geometry/src/symbols';

/** Library commands that change artwork across the whole project. Inside a symbol
 * they run on the draft at once and run again on the project when the symbol is saved. */
export type LibraryOp =
  | { kind: 'registration'; symbolId: string; index: number }
  | { kind: 'delete'; items: { kind: LibraryItemKind; id: string }[] };

type LibraryDraft = Project & { symbolSceneLibraryOps?: LibraryOp[] };

/** Fields of a symbol that only describe its Library entry. */
export const symbolLibraryFields = ['name', 'defaultPlayback', 'scriptClass'] as const;
/** Root fields that hold Library organization. */
export const libraryOrganizationFields = ['libraryFolders', 'libraryLinks', 'libraryItems'] as const;

export function libraryOps(project: Project): readonly LibraryOp[] {
  return (project as LibraryDraft).symbolSceneLibraryOps ?? [];
}

function applyOp(project: Project, op: LibraryOp): Project {
  if (op.kind === 'registration') {
    const definition = project.symbols?.find(symbol => symbol.id === op.symbolId);
    if (!definition) throw Error('The symbol for this registration change is missing.');
    setSymbolRegistration(project, definition, op.index);
    return project;
  }
  const result = prepareLibraryDeletion(project, op.items).project;
  // Keep the draft's own bookkeeping fields, which deletion does not know about.
  for (const [key, value] of Object.entries(project))
    if (key.startsWith('symbolScene') && !(key in result)) (result as Record<string, unknown>)[key] = value;
  return result;
}

/** The project after these Library commands, without changing the input. */
export function replayLibraryOps(project: Project, ops: readonly LibraryOp[]): Project {
  let result = clone(project);
  for (const op of ops) result = applyOp(result, op);
  return result;
}

/** Runs a Library command on a symbol draft and remembers it for the project. */
export function recordLibraryOp(draft: Project, op: LibraryOp): Project {
  const result = applyOp(clone(draft), op) as LibraryDraft;
  result.symbolSceneLibraryOps = [...libraryOps(draft), clone(op)];
  validateProject(result);
  return result;
}

/** What the Library and the Actions panel may change in any symbol: its Library
 * entry and, as in Flash's script navigator, its frame scripts. */
export type SymbolLibraryEntry = Pick<SymbolDefinition, typeof symbolLibraryFields[number]> & { frameScripts?: FrameScript[] };

/** The scene's frame scripts as edited from inside a symbol, as Flash's script
 * navigator allows; absent until edited. An empty object removes them all. */
export type SceneScriptsDraft = { frameScripts?: FrameScript[] };

export type ScopedLibraryChanges = {
  ops: LibraryOp[];
  organization: Pick<Project, typeof libraryOrganizationFields[number]>;
  symbols: Record<string, SymbolLibraryEntry>;
  assets: Asset[];
  scene?: SceneScriptsDraft;
};

export const sceneScriptsField = 'symbolSceneRootScripts';
export function draftSceneScripts(project: Project): SceneScriptsDraft | undefined {
  return (project as { symbolSceneRootScripts?: SceneScriptsDraft }).symbolSceneRootScripts;
}

function libraryEntry(definition: SymbolDefinition): SymbolLibraryEntry {
  const entry = Object.fromEntries(symbolLibraryFields.flatMap(field =>
    definition[field] === undefined ? [] : [[field, definition[field]]])) as unknown as SymbolLibraryEntry;
  if (definition.timeline?.frameScripts) entry.frameScripts = clone(definition.timeline.frameScripts);
  return entry;
}

/** A symbol without its Library entry and frame scripts: what only its own timeline changes. */
export function withoutLibraryEntry(definition: SymbolDefinition): Partial<SymbolDefinition> {
  const rest: Partial<SymbolDefinition> = clone(definition);
  for (const field of symbolLibraryFields) delete rest[field];
  if (rest.timeline) delete rest.timeline.frameScripts;
  return rest;
}

/** An asset may change only its Library name or, for a sound, its replaced recording. */
export function assetLibraryHeader(asset: Asset) {
  const header = clone(asset) as Asset;
  if (header.bitmap) delete (header.bitmap as { name?: string }).name;
  if (header.audio) { delete header.audio; delete (header as { path?: string }).path; }
  return header;
}

/** Library changes a symbol draft made to items it does not own. */
export function scopedLibraryChanges(original: Project, edited: Project): ScopedLibraryChanges {
  const ops = [...libraryOps(edited)];
  const base = replayLibraryOps(original, ops);
  const symbols: ScopedLibraryChanges['symbols'] = {};
  const owned = new Set((edited as { symbolSceneNestedIds?: string[] }).symbolSceneNestedIds ?? []);
  const withoutEntry = (definition: SymbolDefinition) => JSON.stringify(withoutLibraryEntry(definition));
  const ids = (p: Project) => (p.symbols ?? []).map(definition => definition.id).filter(id => !owned.has(id));
  if (JSON.stringify(ids(base)) !== JSON.stringify(ids(edited))) throw Error('This edit changes unowned library data.');
  for (const definition of base.symbols ?? []) {
    const next = edited.symbols!.find(symbol => symbol.id === definition.id)!;
    // Only a symbol's Library entry may change; its artwork belongs to its own timeline.
    if (!owned.has(definition.id) && withoutEntry(next) !== withoutEntry(definition))
      throw Error('This edit changes unowned library data.');
    if (JSON.stringify(libraryEntry(next)) !== JSON.stringify(libraryEntry(definition)))
      symbols[definition.id] = libraryEntry(next);
  }
  const assets = edited.assets.slice(0, base.assets.length);
  if (assets.length !== base.assets.length || assets.some((asset, i) => asset.id !== base.assets[i].id ||
      JSON.stringify(assetLibraryHeader(asset)) !== JSON.stringify(assetLibraryHeader(base.assets[i]))))
    throw Error('This edit changes unowned library assets.');
  return {
    ops,
    organization: Object.fromEntries(libraryOrganizationFields.flatMap(field =>
      edited[field] === undefined ? [] : [[field, clone(edited[field])]])) as ScopedLibraryChanges['organization'],
    symbols,
    assets: assets.filter((asset, i) => JSON.stringify(asset) !== JSON.stringify(base.assets[i])).map(asset => clone(asset)),
    ...(draftSceneScripts(edited) ? { scene: clone(draftSceneScripts(edited)!) } : {}),
  };
}

/** Publishes a symbol draft's Library changes to the project or, with `draft`, an
 * enclosing symbol draft, which then carries any scene script edits to the scene. */
export function applyScopedLibraryChanges(target: Project, changes: ScopedLibraryChanges, draft = false): Project {
  const result = replayLibraryOps(target, changes.ops);
  for (const field of libraryOrganizationFields) {
    const value = changes.organization[field];
    if (value === undefined) delete result[field];
    else (result as Record<string, unknown>)[field] = clone(value);
  }
  for (const definition of result.symbols ?? []) {
    const entry = changes.symbols[definition.id];
    if (!entry) continue;
    for (const field of symbolLibraryFields) {
      const value = entry[field];
      if (value === undefined) delete definition[field];
      else (definition as Record<string, unknown>)[field] = value;
    }
    if (entry.frameScripts) {
      if (!definition.timeline) throw Error('The symbol for these frame scripts has no timeline.');
      definition.timeline.frameScripts = clone(entry.frameScripts);
    } else if (definition.timeline) delete definition.timeline.frameScripts;
  }
  for (const asset of changes.assets) {
    const index = result.assets.findIndex(item => item.id === asset.id);
    if (index < 0) throw Error('A changed Library asset is missing.');
    result.assets[index] = clone(asset);
  }
  if (changes.scene) {
    if (draft) (result as { symbolSceneRootScripts?: SceneScriptsDraft }).symbolSceneRootScripts = clone(changes.scene);
    else if (changes.scene.frameScripts?.length) result.frameScripts = clone(changes.scene.frameScripts);
    else delete result.frameScripts;
  }
  return result;
}

/** True when the draft changed anything in the Library outside its own artwork. */
export function hasLibraryChanges(original: Project, changes: ScopedLibraryChanges) {
  return changes.ops.length > 0 || changes.scene !== undefined || Object.keys(changes.symbols).length > 0 || changes.assets.length > 0 ||
    libraryOrganizationFields.some(field => JSON.stringify(changes.organization[field]) !== JSON.stringify(original[field]));
}
