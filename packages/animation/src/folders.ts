import { clone, id, validateProject, type Project, type LayerFolder, type Layer } from '@splash/document';
export function folderPath(project: Project, folderId?: string): string[] {
  const result: string[] = [];
  let current = folderId;
  while (current && result.length < 8) {
    const f = project.folders?.find((f) => f.id === current);
    if (!f) break;
    result.unshift(f.id);
    current = f.parentId;
  }
  return result;
}
export function folderLabel(project: Project, folderId?: string): string {
  return folderPath(project, folderId)
    .map((id) => project.folders!.find((f) => f.id === id)!.name)
    .join(' / ');
}
export function folderEdit(project: Project, fn: (next: Project) => void) {
  const next = clone(project);
  fn(next);
  validateProject(next);
  project.folders = next.folders;
  project.layers = next.layers;
}
export function createFolder(project: Project, name: string, parentId?: string): string {
  const folderId = id();
  folderEdit(project, (next) => {
    next.folders ??= [];
    next.folders.push({ id: folderId, name, parentId });
  });
  return folderId;
}
export function updateFolder(project: Project, folderId: string, name: string, parentId?: string) {
  folderEdit(project, (next) => {
    const f = next.folders?.find((f) => f.id === folderId);
    if (!f) throw new Error('Folder missing.');
    if (f.parentId !== parentId) delete f.afterLayerId;
    f.name = name;
    f.parentId = parentId;
  });
}
export function assignFolder(project: Project, layerId: string, folderId?: string) {
  folderEdit(project, (next) => {
    const l = next.layers.find((l) => l.id === layerId);
    if (!l) throw new Error('Layer missing.');
    if (l.folderId !== folderId) releaseFolderAnchor(next, l);
    l.folderId = folderId;
  });
}
export function removeFolder(project: Project, folderId: string) {
  folderEdit(project, (next) => {
    const f = next.folders?.find((f) => f.id === folderId);
    if (!f) throw new Error('Folder missing.');
    for (const l of next.layers) if (l.folderId === folderId) l.folderId = f.parentId;
    for (const child of next.folders!) if (child.parentId === folderId) child.parentId = f.parentId;
    next.folders = next.folders!.filter((f) => f.id !== folderId);
  });
}
export function folderMembers(project: Project, folderId: string) {
  return project.layers.filter((l) => folderPath(project, l.folderId).includes(folderId));
}

// Headers share the gap after a sibling layer, in folder-array order. An absent
// anchor places the header before the first layer, including in an empty folder.
export function folderSiblings(project: Project, parentId?: string): (Layer | LayerFolder)[] {
  const layers = project.layers.filter(layer => layer.folderId === parentId).reverse();
  const layerIds = new Set(layers.map(layer => layer.id));
  const gaps = new Map<string | undefined, LayerFolder[]>();
  for (const folder of project.folders ?? []) {
    if (folder.parentId !== parentId) continue;
    const anchor = folder.afterLayerId && layerIds.has(folder.afterLayerId) ? folder.afterLayerId : undefined;
    const group = gaps.get(anchor);
    if (group) group.push(folder);
    else gaps.set(anchor, [folder]);
  }
  const rows: (Layer | LayerFolder)[] = [...(gaps.get(undefined) ?? [])];
  for (const layer of layers) rows.push(layer, ...(gaps.get(layer.id) ?? []));
  return rows;
}

export function releaseFolderAnchor(project: Project, layer: Layer) {
  const anchored = project.folders?.filter(folder => folder.parentId === layer.folderId && folder.afterLayerId === layer.id);
  if (!anchored?.length) return;
  const above = project.layers.slice(project.layers.indexOf(layer) + 1).find(other => other.folderId === layer.folderId);
  for (const folder of anchored) {
    if (above) folder.afterLayerId = above.id;
    else delete folder.afterLayerId;
  }
}

export type FolderRow = Layer & { folderRowId?: string };
export function folderRows(project: Project, collapsed: readonly string[] = []): FolderRow[] {
  if (!project.folders?.length) return [...project.layers].reverse();
  const rows: FolderRow[] = [];
  const visit = (parentId?: string) => {
    for (const item of folderSiblings(project, parentId)) {
      if ('keys' in item) rows.push(item);
      else {
        rows.push({ id: 'folder:' + item.id, folderRowId: item.id, name: item.name, visible: true, locked: false, keys: [] });
        if (!collapsed.includes(item.id)) visit(item.id);
      }
    }
  };
  visit();
  return rows;
}

/** Reorder sibling folder headers without changing global paint order. */
export function orderFolder(project: Project, folderId: string, direction: -1 | 1) {
  const folders = project.folders ?? [],
    index = folders.findIndex((f) => f.id === folderId);
  if (index < 0) throw new Error('Folder missing.');
  const siblings = folderSiblings(project, folders[index].parentId).filter((row): row is LayerFolder => !('keys' in row));
  const adjacent = siblings[siblings.findIndex((f) => f.id === folderId) + direction];
  if (!adjacent) return;
  const other = folders.findIndex((f) => f.id === adjacent.id);
  const first = folders[index], second = folders[other];
  if (first.afterLayerId !== second.afterLayerId)
    [first.afterLayerId, second.afterLayerId] = [second.afterLayerId, first.afterLayerId];
  [folders[index], folders[other]] = [folders[other], folders[index]];
}
/** Move all descendant layers as a stable block in the actual paint stack. */
export function positionFolder(project: Project, folderId: string, edge: 'top' | 'bottom') {
  if (!project.folders?.some((f) => f.id === folderId)) throw new Error('Folder missing.');
  const members = folderMembers(project, folderId);
  if (members.some((l) => l.locked))
    throw new Error('Unlock all folder layers before changing their stack order.');
  const ids = new Set(members.map((l) => l.id));
  const rest = project.layers.filter((l) => !ids.has(l.id));
  project.layers = edge === 'top' ? [...rest, ...members] : [...members, ...rest];
}
