/**
 * Live project sync between the desktop editor (the host) and browsers on the LAN.
 *
 * Every committed edit becomes a list of structural operations between two project
 * snapshots. Arrays whose items all carry a unique `id` (layers, symbols, shapes...)
 * or a unique `frame` (keyframes) are diffed item by item, so edits on different
 * layers or keyframes merge. A keyframe is replaced as a whole: merge-mode artwork
 * on one keyframe is only valid as a set, so it never mixes shapes from two devices.
 * The host owns the document: it applies each browser's operations to its current
 * project, records one Undo step, and broadcasts the resulting operations to everyone.
 */
import type { Project } from '../../../packages/document/src/index';

export type PathKey = string | { k: string | number };
export type SyncOp =
  | { p: PathKey[]; v: unknown }
  | { p: PathKey[]; d: 1 }
  | { p: PathKey[]; o: (string | number)[] };

export type RemoteDocument = { id: string; name: string; rev: number; project: Project };

/** Messages from the host to browsers. */
export type HostMessage =
  | { t: 'welcome'; you: string; documents: RemoteDocument[]; active: string }
  | { t: 'documents'; documents: { id: string; name: string }[] }
  | { t: 'snapshot'; doc: RemoteDocument; reason?: string }
  | { t: 'update'; doc: string; rev: number; ops: SyncOp[]; origin: string; seq?: number }
  | { t: 'saved'; doc: string; error?: string }
  | { t: 'audio'; req: number; data?: string; error?: string };

/** Messages from browsers to the host. */
export type ClientMessage =
  | { t: 'hello'; client: string }
  | { t: 'edit'; doc: string; base: number; seq: number; ts: number; ops: SyncOp[] }
  | { t: 'resync'; doc: string }
  | { t: 'save'; doc: string }
  | { t: 'audio'; req: number; doc: string; path: string };

type Json = unknown;
const isObject = (value: Json): value is Record<string, Json> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const keyName = (segment: PathKey) => (typeof segment === 'string' ? segment : segment.k);

/** Keyframes are atomic: their artwork only makes sense as one set. */
function atomic(value: Record<string, Json>) {
  return Array.isArray(value.shapes);
}

/** How array items are matched across revisions, or undefined for a plain value. */
function arrayKey(items: readonly Json[]): 'id' | 'frame' | undefined {
  if (!items.length) return;
  for (const field of ['id', 'frame'] as const) {
    const seen = new Set<string | number>();
    if (items.every(item => {
      if (!isObject(item)) return false;
      const key = item[field];
      if ((field === 'id' ? typeof key !== 'string' : typeof key !== 'number') || seen.has(key as string | number)) return false;
      seen.add(key as string | number);
      return true;
    })) return field;
  }
}

function sameJson(a: Json, b: Json) {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

const copy = <T>(value: T): T => (value === undefined ? value : JSON.parse(JSON.stringify(value)) as T);

function diffInto(a: Json, b: Json, path: PathKey[], ops: SyncOp[]) {
  if (a === b) return;
  if (isObject(a) && isObject(b) && !atomic(a) && !atomic(b)) {
    for (const key of Object.keys(a)) if (!(key in b) || b[key] === undefined) {
      if (a[key] !== undefined) ops.push({ p: [...path, key], d: 1 });
    }
    for (const key of Object.keys(b)) {
      if (b[key] === undefined) continue;
      if (!(key in a) || a[key] === undefined) ops.push({ p: [...path, key], v: copy(b[key]) });
      else diffInto(a[key], b[key], [...path, key], ops);
    }
    return;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    const field = arrayKey(b);
    if (field && (a.length === 0 || arrayKey(a) === field)) {
      const before = new Map(a.map(item => [(item as Record<string, string | number>)[field], item]));
      const after = new Map(b.map(item => [(item as Record<string, string | number>)[field], item]));
      for (const key of before.keys()) if (!after.has(key)) ops.push({ p: [...path, { k: key }], d: 1 });
      for (const [key, item] of after) {
        if (!before.has(key)) ops.push({ p: [...path, { k: key }], v: copy(item) });
        else diffInto(before.get(key), item, [...path, { k: key }], ops);
      }
      const order = [...after.keys()];
      // Inserts land at the end; only send an order when that is not already right.
      const replayed = [...[...before.keys()].filter(key => after.has(key)), ...order.filter(key => !before.has(key))];
      if (order.some((key, i) => key !== replayed[i])) ops.push({ p: path, o: order });
      return;
    }
  }
  if (!sameJson(a, b)) ops.push({ p: path, v: copy(b) });
}

/** Operations that turn `before` into `after`. Neither input is changed. */
export function diffProjects(before: Project, after: Project): SyncOp[] {
  const ops: SyncOp[] = [];
  diffInto(before, after, [], ops);
  return ops;
}

type Container = Record<string, Json> | Json[];
function child(container: Json, segment: PathKey): Json {
  if (typeof segment === 'string') return isObject(container) ? container[segment] : undefined;
  if (!Array.isArray(container)) return undefined;
  return container.find(item => isObject(item) && (item.id === segment.k || item.frame === segment.k));
}
function indexOf(list: Json[], key: string | number) {
  return list.findIndex(item => isObject(item) && (item.id === key || item.frame === key));
}

/**
 * Apply operations to a copy of `project`. Operations whose parent was removed by a
 * concurrent edit are skipped: a deletion wins over an edit inside what it deleted.
 */
export function applyOps<T extends Project>(project: T, ops: readonly SyncOp[]): T {
  const root = copy(project) as unknown as Json;
  let result = root;
  for (const op of ops) {
    if (!op.p.length) {
      if ('v' in op) result = copy(op.v);
      continue;
    }
    let parent: Json = result;
    for (const segment of op.p.slice(0, -1)) {
      parent = child(parent, segment);
      if (parent === undefined) break;
    }
    if (parent === undefined || typeof parent !== 'object' || parent === null) continue;
    const last = op.p.at(-1)!;
    if ('o' in op) {
      const list = child(parent, last);
      if (!Array.isArray(list)) continue;
      const rank = new Map(op.o.map((key, i) => [key, i]));
      const keyed = (item: Json) => (isObject(item) ? (item.id ?? item.frame) : undefined) as string | number | undefined;
      // Items the order does not know (a concurrent insert) keep their place at the end.
      const sorted = list.map((item, i) => ({ item, i, r: rank.get(keyed(item)!) ?? op.o.length + i }))
        .sort((x, y) => x.r - y.r || x.i - y.i).map(entry => entry.item);
      list.splice(0, list.length, ...sorted);
      continue;
    }
    const container = parent as Container;
    if (typeof last === 'string') {
      if (Array.isArray(container)) continue;
      if ('d' in op) delete container[last];
      else container[last] = copy(op.v);
      continue;
    }
    if (!Array.isArray(container)) continue;
    const at = indexOf(container, last.k);
    if ('d' in op) {
      if (at >= 0) container.splice(at, 1);
    } else if (at >= 0) container[at] = copy(op.v);
    else container.push(copy(op.v));
  }
  return result as T;
}

export function opPaths(ops: readonly SyncOp[]) {
  return ops.map(op => op.p.map(keyName).join('/'));
}

/** Host-side bookkeeping for one shared document. */
export class HostDocument {
  rev = 0;
  private shadow: Project;
  constructor(readonly id: string, project: Project) {
    this.shadow = copy(project);
  }
  /** The project as browsers last heard it. */
  get shared() { return this.shadow; }
  /** Operations for a local host edit, or undefined when nothing browsers see changed. */
  publishLocal(current: Project): SyncOp[] | undefined {
    const ops = diffProjects(this.shadow, current);
    if (!ops.length) return;
    this.rev++;
    this.shadow = copy(current);
    return ops;
  }
  /**
   * Merge a browser edit onto the host's current project (which `publishLocal` has
   * already shared). Returns the merged project and the operations to broadcast.
   */
  merge(current: Project, ops: readonly SyncOp[], validate: (project: Project) => void) {
    const merged = applyOps(current, ops);
    validate(merged);
    const result = diffProjects(this.shadow, merged);
    this.rev++;
    this.shadow = copy(merged);
    return { project: merged, ops: result, rev: this.rev };
  }
  reset(project: Project) {
    this.shadow = copy(project);
    this.rev++;
  }
}

/** Browser-side bookkeeping for one shared document. */
export class ClientDocument {
  private base: Project;
  private inflight: { seq: number; ops: SyncOp[] } | undefined;
  private seq = 0;
  constructor(readonly id: string, project: Project, public rev: number) {
    this.base = copy(project);
  }
  get waiting() { return !!this.inflight; }
  /** The edit to send for the local project, if one can go now. */
  nextEdit(local: Project): Extract<ClientMessage, { t: 'edit' }> | undefined {
    if (this.inflight) return;
    const ops = diffProjects(this.base, local);
    if (!ops.length) return;
    this.inflight = { seq: ++this.seq, ops };
    return { t: 'edit', doc: this.id, base: this.rev, seq: this.seq, ts: Date.now(), ops };
  }
  /**
   * Take a host update. Returns the project the browser should now show, keeping its
   * edits that the host has not seen yet on top of the host's version.
   */
  receive(local: Project, update: Extract<HostMessage, { t: 'update' }>, client: string) {
    const next = this.after(local, update, client);
    this.commit(next, update);
    return next.project;
  }
  /**
   * Take a host update only if the browser's project stays as it is, such as the host
   * confirming this browser's own edit. Lets edits keep flowing while the editor is busy
   * (a dropped selection still floating) without changing what it shows.
   */
  settle(local: Project, update: Extract<HostMessage, { t: 'update' }>, client: string) {
    const next = this.after(local, update, client);
    if (diffProjects(local, next.project).length) return false;
    this.commit(next, update);
    return true;
  }
  private after(local: Project, update: Extract<HostMessage, { t: 'update' }>, client: string) {
    const expected = this.inflight ? applyOps(this.base, this.inflight.ops) : this.base;
    const unsent = diffProjects(expected, local);
    const base = applyOps(this.base, update.ops);
    const inflight = update.origin === client && update.seq === this.inflight?.seq ? undefined : this.inflight;
    const pending = inflight ? applyOps(base, inflight.ops) : base;
    return { base, inflight, project: unsent.length ? applyOps(pending, unsent) : pending };
  }
  private commit(next: { base: Project; inflight: ClientDocument['inflight'] }, update: { rev: number }) {
    this.base = next.base;
    this.rev = update.rev;
    this.inflight = next.inflight;
  }
  reset(project: Project, rev: number) {
    this.base = copy(project);
    this.rev = rev;
    this.inflight = undefined;
  }
}
