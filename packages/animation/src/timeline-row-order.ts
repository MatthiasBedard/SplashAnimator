import { validateProject, type Layer, type LayerFolder, type Project } from '@splash/document';
import { folderMembers, folderPath, folderSiblings } from './folders';
import { prepareLayerReorder } from './layers';

type Row = Layer | LayerFolder;
type TimelineRowRef = { kind: 'folder' | 'layer'; id: string };

function rowFor(project: Project, ref: TimelineRowRef): Row {
  const row = (ref.kind === 'layer' ? project.layers : project.folders)?.find(item => item.id === ref.id);
  if (!row) throw Error('The timeline row no longer exists.');
  return row;
}

const parentOf = (row: Row) => 'keys' in row ? row.folderId : row.parentId;

/** Move a row at a sibling boundary. Preserve the stack order of the moving
 * artwork and of every layer outside the move, including hidden descendants. */
export function prepareTimelineRowReorder(project: Project, from: TimelineRowRef, to: TimelineRowRef, side: 'above' | 'below'): Project {
  const layerOnly = from.kind === 'layer' && to.kind === 'layer';
  if (layerOnly && !project.folders?.some(folder => folder.afterLayerId !== undefined))
    return prepareLayerReorder(project, from.id, to.id, side);

  validateProject(project);
  const source = rowFor(project, from), target = rowFor(project, to);
  if (source === target) return project;
  const oldParent = parentOf(source), parent = parentOf(target);
  if (from.kind === 'folder' && folderPath(project, parent).includes(source.id))
    throw Error('Moving a folder beside its descendant would create a cycle.');

  const maskFor = (id: string) => project.layerMasks?.find(mask => mask.maskLayerId === id || mask.layerIds.includes(id));
  const mask = from.kind === 'layer' ? maskFor(source.id) : undefined;
  const targetMask = to.kind === 'layer' ? maskFor(target.id) : undefined;
  if (mask && mask.maskLayerId !== source.id && mask !== targetMask)
    throw Error('Keep masked layers inside their mask group when reordering.');
  const members = 'keys' in source
    ? project.layers.filter(layer => layer === source || (mask?.maskLayerId === source.id && mask.layerIds.includes(layer.id)))
    : folderMembers(project, source.id);
  if ('keys' in target && members.includes(target)) return project;
  if (members.some(layer => layer.locked)) throw Error('Unlock the layer group before reordering.');
  const movingRows = 'keys' in source ? [...members].reverse() : [source];
  const removing = new Set<Row>(movingRows);
  const siblings = folderSiblings(project, parent).filter(row => !removing.has(row));
  const boundary = targetMask && targetMask !== mask
    ? project.layers.find(layer => layer.id === (side === 'above' ? targetMask.maskLayerId : targetMask.layerIds[0]))!
    : target;
  const at = siblings.indexOf(boundary) + (side === 'below' ? 1 : 0);
  const ordered = [...siblings.slice(0, at), ...movingRows, ...siblings.slice(at)];

  let next: Project;
  if (layerOnly) {
    next = prepareLayerReorder(project, from.id, to.id, side);
  } else {
    const moving = new Set(members);
    const remaining = project.layers.filter(layer => !moving.has(layer));
    // Resolve an empty header against the next occupied sibling, or the
    // preceding sibling at the bottom. A folder may also contain the source.
    const edges = new Map<Row, { above: number; below: number }>();
    const byId = new Map(project.folders?.map(folder => [folder.id, folder]));
    let gap = 0;
    for (const layer of project.layers) {
      const below = gap;
      if (!moving.has(layer)) gap++;
      edges.set(layer, { below, above: gap });
      for (let folder = byId.get(layer.folderId ?? ''); folder; folder = byId.get(folder.parentId ?? '')) {
        edges.set(folder, { below: edges.get(folder)?.below ?? below, above: gap });
      }
    }
    let edge = edges.get(boundary)?.[side];
    for (let i = at; edge === undefined && i < siblings.length; i++) edge = edges.get(siblings[i])?.above;
    for (let i = at - 1; edge === undefined && i >= 0; i--) edge = edges.get(siblings[i])?.below;
    const above = siblings.slice(0, at).reverse().find((row): row is Layer => 'keys' in row);
    const below = siblings.slice(at).find((row): row is Layer => 'keys' in row);
    const lower = below ? remaining.indexOf(below) + 1 : 0;
    const upper = above ? remaining.indexOf(above) : remaining.length;
    const index = Math.min(upper, Math.max(lower, edge ?? upper));
    const moved = members.map(layer => {
      if (from.kind === 'folder' || layer.folderId === parent) return layer;
      const copy = { ...layer };
      if (parent === undefined) delete copy.folderId;
      else copy.folderId = parent;
      return copy;
    });
    remaining.splice(index, 0, ...moved);
    next = { ...project, layers: remaining };
  }

  // Re-encode just the affected sibling lists. Layer order is already carried
  // by the paint stack, so only headers need a saved insertion point.
  const lists = new Map<string | undefined, Row[]>([[parent, ordered]]);
  if (oldParent !== parent)
    lists.set(oldParent, folderSiblings(project, oldParent).filter(row => !removing.has(row)));
  const headers = new Map<string | undefined, LayerFolder[]>();
  for (const [parentId, rows] of lists) {
    const folders: LayerFolder[] = [];
    let afterLayerId: string | undefined;
    for (const row of rows) {
      if ('keys' in row) afterLayerId = row.id;
      else if (row.afterLayerId === afterLayerId && row.parentId === parentId) folders.push(row);
      else {
        const folder = { ...row };
        if (afterLayerId === undefined) delete folder.afterLayerId;
        else folder.afterLayerId = afterLayerId;
        if (parentId === undefined) delete folder.parentId;
        else folder.parentId = parentId;
        folders.push(folder);
      }
    }
    headers.set(parentId, folders);
  }
  const folders = project.folders!.map(folder => {
    const queue = headers.get(folder === source ? parent : folder.parentId);
    return queue ? queue.shift()! : folder;
  });
  if (folders.every((folder, i) => folder === project.folders![i]) && next.layers.every((layer, i) => layer === project.layers[i])) return project;
  next = { ...next, folders };
  validateProject(next);
  return next;
}
