import type { Asset, Project, SymbolDefinition } from './index';

/**
 * Linked projects share their Library with this project.
 *
 * A linked project is stored as a reference (its folder), never as a copy. When an asset of
 * a linked project is used here, it is mirrored into this project's symbols/assets so that
 * every renderer, exporter and script keeps working with ordinary Library items. The mirror
 * stays owned by its source project:
 *  - `linkedAssets` remembers which local items mirror which source items;
 *  - saving this project writes edited mirrors back into the source project (`writeBackLinked`);
 *  - opening this project pulls items the source changed since the last sync (`pullLinked`).
 * "Clone Asset" copies items (and everything they use) as ordinary local items instead.
 */
export type LinkedProject = {
  id: string;
  name: string;
  /** Folder of the linked .spl project, as the storage layer names it. */
  location: string;
  /** Revision of the source project this project last synchronized with. */
  revision?: string;
};
export type LinkedAssetKind = 'symbol' | 'asset';
export type LinkedAsset = { project: string; kind: LinkedAssetKind; id: string; source: string };
export type LibraryRef = { kind: LinkedAssetKind; id: string };
/** An audio file to copy between project folders. */
export type AudioCopy = { from: string; to: string };

const uuid = () => crypto.randomUUID();
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const refKey = (ref: LibraryRef) => ref.kind + ':' + ref.id;

export const LINKED_ROOT = '@linked';
/** Library view ids for the virtual "Linked Projects" folders. */
export function linkedFolderId(linkId?: string, folderId = ''): string {
  return linkId === undefined ? LINKED_ROOT : `${LINKED_ROOT}/${linkId}/${folderId}`;
}
export function parseLinkedFolder(value: string): { linkId?: string; folderId: string } | undefined {
  if (value === LINKED_ROOT) return { folderId: '' };
  if (!value.startsWith(LINKED_ROOT + '/')) return undefined;
  const rest = value.slice(LINKED_ROOT.length + 1),
    cut = rest.indexOf('/');
  return cut < 0 ? { linkId: rest, folderId: '' } : { linkId: rest.slice(0, cut), folderId: rest.slice(cut + 1) };
}

function plain(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value) &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value));
}
function text(value: unknown, max = 4096): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max;
}

export function validateLinkedProjects(project: Pick<Project, 'linkedProjects' | 'linkedAssets'>): void {
  const links = project.linkedProjects,
    assets = project.linkedAssets;
  const ids = new Set<string>(),
    locations = new Set<string>();
  if (links !== undefined) {
    if (!Array.isArray(links) || links.length > 100) throw Error('Invalid linked project list.');
    for (const link of links) {
      if (!plain(link) || Object.keys(link).some((key) => !['id', 'name', 'location', 'revision'].includes(key)) ||
        !text(link.id, 200) || !text(link.name, 200) || !text(link.location) ||
        (link.revision !== undefined && !text(link.revision, 200)))
        throw Error('Invalid linked project.');
      if (ids.has(link.id) || locations.has(link.location)) throw Error('A project is linked more than once.');
      ids.add(link.id);
      locations.add(link.location);
    }
  }
  if (assets === undefined) return;
  if (!Array.isArray(assets) || assets.length > 20000) throw Error('Invalid linked asset list.');
  const locals = new Set<string>(),
    sources = new Set<string>();
  for (const entry of assets) {
    if (!plain(entry) || Object.keys(entry).length !== 4 || !ids.has(entry.project as string) ||
      (entry.kind !== 'symbol' && entry.kind !== 'asset') || !text(entry.id, 200) || !text(entry.source, 200))
      throw Error('Invalid linked asset.');
    const local = entry.kind + ':' + entry.id,
      source = JSON.stringify([entry.project, entry.kind, entry.source]);
    if (locals.has(local) || sources.has(source)) throw Error('A linked asset is listed more than once.');
    locals.add(local);
    sources.add(source);
  }
}

export function findItem(project: Project, ref: LibraryRef): SymbolDefinition | Asset | undefined {
  return ref.kind === 'symbol'
    ? project.symbols?.find((symbol) => symbol.id === ref.id)
    : project.assets.find((asset) => asset.id === ref.id);
}
/** The source of a local mirror, if this item mirrors a linked asset. */
export function linkedSourceOf(project: Project, kind: LinkedAssetKind, id: string): LinkedAsset | undefined {
  return project.linkedAssets?.find((entry) => entry.kind === kind && entry.id === id);
}
/** The local mirror of a linked project's item, if it was imported. */
export function linkedMirror(project: Project, linkId: string, kind: LinkedAssetKind, source: string): string | undefined {
  const entry = project.linkedAssets?.find((item) => item.project === linkId && item.kind === kind && item.source === source);
  return entry && findItem(project, { kind, id: entry.id }) ? entry.id : undefined;
}

/** Library items one item uses directly: nested symbols, bitmaps, sounds and embedded fonts. */
export function directDependencies(project: Project, item: SymbolDefinition | Asset): LibraryRef[] {
  const refs = new Map<string, LibraryRef>(),
    fonts = new Set<string>();
  const add = (ref: LibraryRef) => {
    if (findItem(project, ref)) refs.set(refKey(ref), ref);
  };
  const walk = (value: unknown, key = ''): void => {
    if (Array.isArray(value)) value.forEach((entry) => walk(entry));
    else if (value && typeof value === 'object') {
      for (const [name, child] of Object.entries(value)) {
        if (name === 'symbolId' && typeof child === 'string') add({ kind: 'symbol', id: child });
        else if (name === 'assetId' && typeof child === 'string') add({ kind: 'asset', id: child });
        else if (name === 'font' && typeof child === 'string') fonts.add(child.toLowerCase());
        else if (name === 'buttonSounds' && plain(child))
          Object.values(child).forEach((sound) => typeof sound === 'string' && add({ kind: 'asset', id: sound }));
        else walk(child, name);
      }
    }
    void key;
  };
  // Assets carry no references; a symbol's artwork, timeline and sounds do.
  if (!('path' in item)) walk(item);
  if (fonts.size)
    for (const asset of project.assets)
      if (asset.font && fonts.has(asset.font.family.toLowerCase())) add({ kind: 'asset', id: asset.id });
  return [...refs.values()];
}

/** The items and everything they use, dependencies before the items that use them. */
export function libraryDependencies(project: Project, roots: LibraryRef[]): LibraryRef[] {
  const done = new Set<string>(),
    visiting = new Set<string>(),
    order: LibraryRef[] = [];
  const visit = (ref: LibraryRef) => {
    const key = refKey(ref);
    if (done.has(key) || visiting.has(key)) return;
    const item = findItem(project, ref);
    if (!item) return;
    visiting.add(key);
    for (const dependency of directDependencies(project, item)) visit(dependency);
    visiting.delete(key);
    done.add(key);
    order.push({ kind: ref.kind, id: ref.id });
  };
  roots.forEach(visit);
  return order;
}

type IdMap = { symbol: Map<string, string>; asset: Map<string, string> };
/** Rewrites the Library references of a copied item. */
function remap<T>(value: T, ids: IdMap): T {
  const walk = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(walk);
    if (!node || typeof node !== 'object') return node;
    const result: Record<string, unknown> = {};
    for (const [name, child] of Object.entries(node)) {
      if (name === 'symbolId' && typeof child === 'string') result[name] = ids.symbol.get(child) ?? child;
      else if (name === 'assetId' && typeof child === 'string') result[name] = ids.asset.get(child) ?? child;
      else if (name === 'buttonSounds' && plain(child))
        result[name] = Object.fromEntries(Object.entries(child).map(([state, sound]) =>
          [state, typeof sound === 'string' ? ids.asset.get(sound) ?? sound : sound]));
      else result[name] = walk(child);
    }
    return result;
  };
  return walk(value) as T;
}

function itemName(item: SymbolDefinition | Asset): string {
  if (!('path' in item)) return item.name;
  return item.bitmap?.name ?? item.audio?.name ?? item.font?.name ?? item.id;
}
function setItemName(item: SymbolDefinition | Asset, name: string) {
  if (!('path' in item)) item.name = name;
  else if (item.bitmap) item.bitmap.name = name;
  else if (item.audio) item.audio.name = name;
  else if (item.font) item.font.name = name;
}
function uniqueName(name: string, taken: Set<string>): string {
  if (!taken.has(name.toLowerCase())) return name;
  const base = name.replace(/ \d+$/, '').slice(0, 190);
  for (let i = 2; ; i++) if (!taken.has(`${base} ${i}`.toLowerCase())) return `${base} ${i}`;
}
function assetPath(asset: Asset, id: string): string {
  const extension = asset.path.slice(asset.path.lastIndexOf('.'));
  const folder = asset.bitmap ? 'assets/bitmaps/' : asset.audio ? 'assets/audio/' : asset.font ? 'assets/fonts/' : 'assets/';
  return folder + id + extension;
}
function freeId(wanted: string, used: Set<string>): string {
  let next = wanted;
  while (used.has(next)) next = uuid();
  used.add(next);
  return next;
}

export type LinkedImport = {
  project: Project;
  /** Local ids of the requested items, in request order. */
  imported: LibraryRef[];
  /** Sound files the target folder needs from the source folder. */
  audio: AudioCopy[];
};

/**
 * Brings linked items, and everything they use, into `target`.
 * - `mirror`: the copies stay owned by the linked project (`linkedAssets`); items already
 *   mirrored are reused, and source ids are kept when this project does not use them.
 * - `clone`: ordinary local copies with new ids and unique names (Clone Asset).
 * Embedded fonts are matched by family, so a font this project already has is reused.
 */
export function importLinkedItems(
  target: Project,
  linkId: string,
  source: Project,
  roots: LibraryRef[],
  mode: 'mirror' | 'clone',
  folderId?: string,
): LinkedImport {
  const project = copy(target);
  if (mode === 'mirror' && !project.linkedProjects?.some((link) => link.id === linkId))
    throw Error('Link the project before importing its assets.');
  const ids: IdMap = { symbol: new Map(), asset: new Map() };
  const usedSymbols = new Set((project.symbols ?? []).map((symbol) => symbol.id));
  const usedAssets = new Set(project.assets.map((asset) => asset.id));
  const usedPaths = new Set(project.assets.map((asset) => asset.path));
  const names = new Set([
    ...(project.symbols ?? []).map((symbol) => symbol.name.toLowerCase()),
    ...project.assets.map((asset) => itemName(asset).toLowerCase()),
  ]);
  const audio: AudioCopy[] = [];
  const added: { ref: LibraryRef; source: string }[] = [];
  const order = libraryDependencies(source, roots);
  for (const ref of order) {
    const item = findItem(source, ref)!;
    if (mode === 'mirror') {
      const existing = linkedMirror(project, linkId, ref.kind, ref.id);
      if (existing) {
        ids[ref.kind].set(ref.id, existing);
        continue;
      }
    }
    if ('path' in item && item.font) {
      const family = item.font.family.toLowerCase();
      const same = project.assets.find((asset) => asset.font?.family.toLowerCase() === family);
      if (same) {
        ids.asset.set(item.id, same.id);
        continue;
      }
    }
    if (ref.kind === 'symbol') {
      const local = freeId(mode === 'mirror' ? ref.id : uuid(), usedSymbols);
      ids.symbol.set(ref.id, local);
      added.push({ ref: { kind: 'symbol', id: local }, source: ref.id });
    } else {
      const local = freeId(mode === 'mirror' ? ref.id : uuid(), usedAssets);
      ids.asset.set(ref.id, local);
      added.push({ ref: { kind: 'asset', id: local }, source: ref.id });
    }
  }
  for (const { ref, source: sourceId } of added) {
    const original = findItem(source, { kind: ref.kind, id: sourceId })!;
    const item = remap(copy(original), ids);
    item.id = ref.id;
    if (mode === 'clone') {
      setItemName(item, uniqueName(itemName(item), names));
      if (!('path' in item)) delete item.scriptClass;
    }
    names.add(itemName(item).toLowerCase());
    if ('path' in item) {
      const asset = item as Asset;
      if (usedPaths.has(asset.path)) asset.path = assetPath(asset, uuid());
      usedPaths.add(asset.path);
      if (asset.audio) audio.push({ from: (original as Asset).path, to: asset.path });
      project.assets.push(asset);
    } else {
      project.symbols = [...(project.symbols ?? []), item as SymbolDefinition];
    }
    if (mode === 'mirror')
      project.linkedAssets = [...(project.linkedAssets ?? []), { project: linkId, kind: ref.kind, id: ref.id, source: sourceId }];
    else if (folderId && project.libraryFolders?.some((folder) => folder.id === folderId) && (ref.kind === 'symbol' || !(item as Asset).font)) {
      const kind = ref.kind === 'symbol' ? 'symbol' : (item as Asset).audio ? 'audio' : 'bitmap';
      project.libraryItems = [...(project.libraryItems ?? []), { kind, id: ref.id, folderId }];
    }
  }
  return { project, imported: roots.map((ref) => ({ kind: ref.kind, id: ids[ref.kind].get(ref.id) ?? ref.id })), audio };
}

/** Comparable form of an item: session image tokens compare by content already. */
function same(a: unknown, b: unknown) {
  return JSON.stringify(a) === JSON.stringify(b);
}
function audioChanged(a: Asset, b: Asset) {
  return !same(a.audio, b.audio);
}

export type LinkedWriteBack = {
  /** The source project with this project's edits, or undefined when nothing changed. */
  source?: Project;
  /** This project with any items that moved into the linked project tagged as mirrors. */
  project: Project;
  /** Sound files the source folder needs from this project's folder. */
  audio: AudioCopy[];
  /** Names of the source items that changed. */
  changed: string[];
};

/**
 * Writes the mirrors of `linkId` back into its source project. Items a mirror now uses that
 * are not in the source yet (a local symbol dropped into a linked symbol, for example) move
 * into the source too and become mirrors. Deleting a mirror here never deletes the source item.
 */
export function writeBackLinked(local: Project, linkId: string, source: Project): LinkedWriteBack {
  const project = copy(local),
    next = copy(source);
  const mirrors = (project.linkedAssets ?? []).filter((entry) => entry.project === linkId && findItem(project, entry));
  const ids: IdMap = { symbol: new Map(), asset: new Map() };
  for (const entry of mirrors) ids[entry.kind].set(entry.id, entry.source);
  const usedSymbols = new Set((next.symbols ?? []).map((symbol) => symbol.id));
  const usedAssets = new Set(next.assets.map((asset) => asset.id));
  const usedPaths = new Set(next.assets.map((asset) => asset.path));
  const order = libraryDependencies(project, mirrors.map((entry) => ({ kind: entry.kind, id: entry.id })));
  const audio: AudioCopy[] = [],
    changed: string[] = [];
  // Dependencies that are not mirrors of this link move into the source project.
  for (const ref of order) {
    if (ids[ref.kind].has(ref.id)) continue;
    const item = findItem(project, ref)!;
    if ('path' in item && item.font) {
      const family = item.font.family.toLowerCase();
      const existing = next.assets.find((asset) => asset.font?.family.toLowerCase() === family);
      if (existing) {
        ids.asset.set(ref.id, existing.id);
        continue;
      }
    }
    const other = linkedSourceOf(project, ref.kind, ref.id);
    if (other && other.project !== linkId) {
      const owner = project.linkedProjects?.find((link) => link.id === other.project)?.name ?? 'another linked project';
      throw Error(`"${itemName(item)}" belongs to ${owner}. Clone it into this project before using it in a linked asset.`);
    }
    const sourceId = freeId(ref.id, ref.kind === 'symbol' ? usedSymbols : usedAssets);
    ids[ref.kind].set(ref.id, sourceId);
    if (!('path' in item) || !item.font) {
      project.linkedAssets = [...(project.linkedAssets ?? []), { project: linkId, kind: ref.kind, id: ref.id, source: sourceId }];
    }
  }
  for (const ref of order) {
    const sourceId = ids[ref.kind].get(ref.id)!;
    const item = findItem(project, ref)!;
    const current = findItem(next, { kind: ref.kind, id: sourceId });
    if (current && 'path' in current && current.font && 'path' in item && item.font) continue;
    const updated = remap(copy(item), ids);
    updated.id = sourceId;
    if ('path' in updated) {
      const asset = updated as Asset,
        localAsset = item as Asset,
        sourceAsset = current as Asset | undefined;
      // Image and sound files are written once; changed content needs a new file.
      const keepPath = sourceAsset && same(sourceAsset.bitmap, asset.bitmap) && !audioChanged(sourceAsset, asset) && same(sourceAsset.font, asset.font);
      if (keepPath) asset.path = sourceAsset.path;
      else {
        if (sourceAsset) usedPaths.delete(sourceAsset.path);
        if (usedPaths.has(asset.path) || sourceAsset) asset.path = assetPath(asset, uuid());
        usedPaths.add(asset.path);
        if (asset.audio) audio.push({ from: localAsset.path, to: asset.path });
      }
    }
    if (current && same(current, updated)) continue;
    changed.push(itemName(updated));
    if (ref.kind === 'symbol') {
      const symbols = next.symbols ?? [];
      const index = symbols.findIndex((symbol) => symbol.id === sourceId);
      if (index < 0) symbols.push(updated as SymbolDefinition);
      else symbols[index] = updated as SymbolDefinition;
      next.symbols = symbols;
    } else {
      const index = next.assets.findIndex((asset) => asset.id === sourceId);
      if (index < 0) next.assets.push(updated as Asset);
      else next.assets[index] = updated as Asset;
    }
  }
  return { source: changed.length ? next : undefined, project, audio, changed };
}

export type LinkedPull = { project: Project; audio: AudioCopy[]; changed: string[] };

/**
 * Updates the mirrors of `linkId` from its source project (the source changed since the last
 * sync). Mirrors whose source item was deleted stay as they are, so nothing on stage breaks.
 */
export function pullLinked(local: Project, linkId: string, source: Project): LinkedPull {
  let project = copy(local);
  const mirrors = (project.linkedAssets ?? []).filter((entry) => entry.project === linkId && findItem(project, entry));
  const roots = mirrors.filter((entry) => findItem(source, { kind: entry.kind, id: entry.source }))
    .map((entry) => ({ kind: entry.kind, id: entry.source }));
  // Items the source items use now but this project does not have yet are imported first.
  const imported = importLinkedItems(project, linkId, source, roots, 'mirror');
  project = imported.project;
  const audio = [...imported.audio],
    changed: string[] = [];
  const ids: IdMap = { symbol: new Map(), asset: new Map() };
  for (const entry of project.linkedAssets ?? [])
    if (entry.project === linkId) ids[entry.kind].set(entry.source, entry.id);
  const usedPaths = new Set(project.assets.map((asset) => asset.path));
  for (const entry of mirrors) {
    const original = findItem(source, { kind: entry.kind, id: entry.source });
    if (!original) continue;
    const updated = remap(copy(original), ids);
    updated.id = entry.id;
    const current = findItem(project, entry)!;
    if ('path' in updated) {
      const asset = updated as Asset,
        localAsset = current as Asset;
      const keepPath = same(localAsset.bitmap, asset.bitmap) && !audioChanged(localAsset, asset) && same(localAsset.font, asset.font);
      if (keepPath) asset.path = localAsset.path;
      else {
        usedPaths.delete(localAsset.path);
        asset.path = assetPath(asset, uuid());
        usedPaths.add(asset.path);
        if (asset.audio) audio.push({ from: (original as Asset).path, to: asset.path });
      }
    }
    if (same(current, updated)) continue;
    changed.push(itemName(updated));
    if (entry.kind === 'symbol') project.symbols = project.symbols!.map((symbol) => symbol.id === entry.id ? updated as SymbolDefinition : symbol);
    else project.assets = project.assets.map((asset) => asset.id === entry.id ? updated as Asset : asset);
  }
  return { project, audio, changed };
}

/** Removes a link. Mirrors become ordinary local items, so nothing on stage breaks. */
export function unlinkProject(local: Project, linkId: string): Project {
  const project = copy(local);
  project.linkedProjects = project.linkedProjects?.filter((link) => link.id !== linkId);
  project.linkedAssets = project.linkedAssets?.filter((entry) => entry.project !== linkId);
  if (!project.linkedProjects?.length) delete project.linkedProjects;
  if (!project.linkedAssets?.length) delete project.linkedAssets;
  return project;
}

/** Drops records of mirrors that were deleted from the Library. */
export function pruneLinkedAssets(project: Project): void {
  if (!project.linkedAssets) return;
  const kept = project.linkedAssets.filter((entry) => findItem(project, entry));
  if (kept.length !== project.linkedAssets.length) {
    if (kept.length) project.linkedAssets = kept;
    else delete project.linkedAssets;
  }
}

export function addLinkedProject(project: Project, link: Omit<LinkedProject, 'id'>, own?: string): LinkedProject {
  if (own !== undefined && link.location === own) throw Error('A project cannot link to itself.');
  if (project.linkedProjects?.some((entry) => entry.location === link.location))
    throw Error(`${link.name} is already linked.`);
  const entry: LinkedProject = { id: uuid(), name: link.name.slice(0, 200) || 'Linked project', location: link.location,
    ...(link.revision ? { revision: link.revision } : {}) };
  const next = [...(project.linkedProjects ?? []), entry];
  validateLinkedProjects({ linkedProjects: next, linkedAssets: project.linkedAssets });
  project.linkedProjects = next;
  return entry;
}
