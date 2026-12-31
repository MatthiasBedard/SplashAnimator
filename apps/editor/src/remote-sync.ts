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
 *
 * On the wire a changed keyframe travels as the shape-level changes inside it (an `x`
 * operation) instead of all of its artwork, so one new stroke on a busy keyframe is a few
 * kilobytes. The receiver rebuilds the whole keyframe from the version both sides last
 * shared, so a keyframe is still replaced as a whole when two devices edit it at once.
 * When the host no longer has that version (it changed the keyframe since), it asks the
 * browser to send the edit again in full.
 *
 * A large value inside such a keyframe (a paint shape a stroke merged into gets a new
 * outline that is mostly the old one) travels as pieces of the keyframe's shared text plus
 * what is new (`packOps`, text-delta.ts), so a stroke costs what the stroke adds, not
 * what the drawing has grown to. Only the wire knows this form: `unpackOps` turns it back
 * before anything else reads the operations.
 *
 * Keyframes are matched by frame number, so Insert Frame, Remove Frame and a dragged
 * keyframe would re-send every keyframe whose number changed. With `moves`, a keyframe
 * whose artwork is found at another frame travels as that renumbering (an `m` operation,
 * a few bytes) and the receiver keeps the keyframe's objects. A new keyframe that copies
 * its neighbour travels as pieces of the neighbour's text.
 */
import type { Project } from '../../../packages/document/src/index';
import { applyTextDelta, DeltaSource, textDelta, textHash, type TextDelta } from './text-delta';

export type PathKey = string | { k: string | number };
export type SyncOp =
  | { p: PathKey[]; v: unknown }
  | { p: PathKey[]; d: 1 }
  | { p: PathKey[]; o: (string | number)[] }
  /** The changes inside a keyframe, relative to the version both sides last shared. */
  | { p: PathKey[]; x: SyncOp[] }
  /**
   * Keyframes of the list at `p` change their frame number, all at once: [from, to]. A
   * keyframe that is not renumbered and sits at a `to` frame is replaced. The operations
   * after this one name those keyframes by their new frames.
   */
  | { p: PathKey[]; m: [number, number][] };

/**
 * Operations as they travel. Inside a keyframe's changes, `c` is a value written as
 * pieces of the text of that keyframe in the shared version; `h` is that text's hash.
 */
export type WireOp =
  | Exclude<SyncOp, { x: SyncOp[] }>
  | { p: PathKey[]; x: (SyncOp | { p: PathKey[]; c: TextDelta })[]; h?: number }
  /** A whole new keyframe as pieces of the text of the keyframe at frame `s` of the same list. */
  | { p: PathKey[]; c: TextDelta; s: number; h: number };

export type RemoteDocument = { id: string; name: string; rev: number; project: Project };

/** Messages from the host to browsers. */
export type HostMessage =
  /** `delta`: this host reads operations packed by `packOps`, and `m` operations. */
  | { t: 'welcome'; you: string; documents: RemoteDocument[]; active: string; delta?: 1 }
  | { t: 'documents'; documents: { id: string; name: string }[] }
  | { t: 'snapshot'; doc: RemoteDocument; reason?: string }
  /**
   * `same`: sent only to the device whose edit this answers, when the result is exactly
   * that edit. `ops` is then empty: the device applies the edit it sent.
   */
  | { t: 'update'; doc: string; rev: number; ops: WireOp[]; origin: string; seq?: number; same?: 1 }
  | { t: 'saved'; doc: string; error?: string }
  | { t: 'audio'; req: number; data?: string; error?: string }
  /** The host could not rebuild a keyframe of this edit: send it again with whole keyframes. */
  | { t: 'resend'; doc: string; seq: number };

/** Messages from browsers to the host. */
export type ClientMessage =
  /** `delta`: this browser reads operations packed by `packOps`, and `m` operations. */
  | { t: 'hello'; client: string; delta?: 1 }
  | { t: 'edit'; doc: string; base: number; seq: number; ts: number; ops: WireOp[]; full?: boolean }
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

/** Deep equality of JSON values, without building strings. Keys set to undefined count as absent. */
export function sameJson(a: Json, b: Json): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!sameJson(a[i] ?? null, b[i] ?? null)) return false;
    return true;
  }
  if (Array.isArray(b)) return false;
  const x = a as Record<string, Json>, y = b as Record<string, Json>;
  let count = 0;
  for (const key in x) {
    if (x[key] === undefined) continue;
    count++;
    if (!sameJson(x[key], y[key])) return false;
  }
  for (const key in y) if (y[key] !== undefined) count--;
  return count === 0;
}

const copy = <T>(value: T): T => (value === undefined ? value : JSON.parse(JSON.stringify(value)) as T);

const frameOf = (item: Json) => (isObject(item) && typeof item.frame === 'number' ? item.frame : undefined);

/** A frame-keyed list after an `m` operation. Keyframes keep their place in the list. */
function renumber(list: readonly Json[], moves: readonly (readonly [number, number])[]): Json[] {
  const present = new Set(list.map(frameOf));
  const to = new Map<number, number>();
  for (const [from, frame] of moves) if (present.has(from)) to.set(from, frame);
  const taken = new Set(to.values());
  const moved: Json[] = [];
  for (const item of list) {
    const frame = frameOf(item);
    if (frame === undefined) moved.push(item);
    else if (to.has(frame)) moved.push({ ...(item as Record<string, Json>), frame: to.get(frame)! });
    else if (!taken.has(frame)) moved.push(item);
  }
  return moved;
}

/**
 * Keyframes of `a` whose artwork is at another frame in `b`, as [from, to]. Looked for only
 * when the two lists do not hold the same frames, so an edit inside a keyframe costs nothing.
 */
function movedKeyframes(a: readonly Json[], b: readonly Json[]): [number, number][] | undefined {
  const before = new Map(a.map(item => [frameOf(item)!, item]));
  const after = new Map(b.map(item => [frameOf(item)!, item]));
  if (before.size === after.size && [...before.keys()].every(frame => after.has(frame))) return;
  const prints = new Map<Json, string | undefined>();
  // What tells one keyframe's artwork from another's: its text, as a length and a hash.
  const print = (item: Json) => {
    if (!prints.has(item)) {
      const text = isObject(item) && Array.isArray(item.shapes) ? JSON.stringify(item.shapes) : undefined;
      prints.set(item, text === undefined ? undefined : `${text.length}:${textHash(text)}`);
    }
    return prints.get(item);
  };
  // A keyframe whose artwork is at its frame on both sides stays; the others can be sources.
  const sources = new Map<string, number[]>();
  for (const [frame, item] of before) {
    const text = print(item);
    if (text === undefined || (after.has(frame) && print(after.get(frame)) === text)) continue;
    const frames = sources.get(text);
    if (frames) frames.push(frame);
    else sources.set(text, [frame]);
  }
  if (!sources.size) return;
  const moves: [number, number][] = [];
  for (const [frame, item] of after) {
    const text = print(item);
    if (text === undefined || (before.has(frame) && print(before.get(frame)) === text)) continue;
    const frames = sources.get(text);
    if (!frames?.length) continue;
    // Equal artwork at several frames: the nearest one, so a shift stays a shift.
    let at = 0;
    for (let i = 1; i < frames.length; i++) if (Math.abs(frames[i] - frame) < Math.abs(frames[at] - frame)) at = i;
    moves.push([frames.splice(at, 1)[0], frame]);
  }
  return moves.length ? moves : undefined;
}

type How = { compact: boolean; moves: boolean };

/** `inside`: a and b are the keyframe being described by its inner changes. */
function diffInto(a: Json, b: Json, path: PathKey[], ops: SyncOp[], how: How, inside = false) {
  const { compact } = how;
  if (a === b) return;
  if (isObject(a) && isObject(b) && (compact || (!atomic(a) && !atomic(b)))) {
    if (compact && !inside && atomic(a) && atomic(b)) {
      // Whole-keyframe replacement, sent as the changes inside it.
      const inner: SyncOp[] = [];
      diffInto(a, b, [], inner, how, true);
      for (const op of inner) if ('v' in op && isObject(op.v) && atomic(op.v)) {
        // A keyframe nested inside a keyframe never happens; keep the plain form if it does.
        ops.push({ p: path, v: copy(b) });
        return;
      }
      if (inner.length) ops.push({ p: path, x: inner });
      return;
    }
    for (const key of Object.keys(a)) if (!(key in b) || b[key] === undefined) {
      if (a[key] !== undefined) ops.push({ p: [...path, key], d: 1 });
    }
    for (const key of Object.keys(b)) {
      if (b[key] === undefined) continue;
      if (!(key in a) || a[key] === undefined) ops.push({ p: [...path, key], v: copy(b[key]) });
      else diffInto(a[key], b[key], [...path, key], ops, how);
    }
    return;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    const field = arrayKey(b);
    if (field && (a.length === 0 || arrayKey(a) === field)) {
      if (how.moves && field === 'frame' && a.length) {
        const moves = movedKeyframes(a, b);
        if (moves) {
          ops.push({ p: path, m: moves });
          a = renumber(a, moves);
        }
      }
      const before = new Map((a as Json[]).map(item => [(item as Record<string, string | number>)[field], item]));
      const after = new Map(b.map(item => [(item as Record<string, string | number>)[field], item]));
      for (const key of before.keys()) if (!after.has(key)) ops.push({ p: [...path, { k: key }], d: 1 });
      for (const [key, item] of after) {
        if (!before.has(key)) ops.push({ p: [...path, { k: key }], v: copy(item) });
        else diffInto(before.get(key), item, [...path, { k: key }], ops, how);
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

/**
 * Operations that turn `before` into `after`. Neither input is changed. With `compact`,
 * changed keyframes are described by the changes inside them (for the wire); otherwise
 * each changed keyframe is sent whole. With `moves`, keyframes that only changed their
 * frame number are renumbered (`m`): only for a reader that knows the operation.
 */
export function diffProjects(before: Project, after: Project, compact = false, moves = false): SyncOp[] {
  const ops: SyncOp[] = [];
  diffInto(before, after, [], ops, { compact, moves });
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

/** The value at `path` in `root`, or undefined. */
function valueAt(root: Json, path: readonly PathKey[]): Json {
  let node = root;
  for (const segment of path) {
    node = child(node, segment);
    if (node === undefined) return undefined;
  }
  return node;
}

/**
 * Turn `x` operations into whole-keyframe values, rebuilt from `base`: the version the
 * operations were made against. Returns undefined when a keyframe is missing from it.
 */
export function resolveOps(ops: readonly SyncOp[], base: Project): SyncOp[] | undefined {
  if (!ops.some(op => 'x' in op)) return ops as SyncOp[];
  const resolved: SyncOp[] = [];
  for (const op of ops) {
    // What follows a renumbering names keyframes by their new frames.
    if ('m' in op) base = applyShared(base, [op]);
    if (!('x' in op)) { resolved.push(op); continue; }
    const before = valueAt(base, op.p);
    if (!isObject(before)) return;
    resolved.push({ p: op.p, v: applyShared(before, op.x) });
  }
  return resolved;
}

/** Values shorter than this as text travel as they are. */
const PACK_FROM = 2048;
const sources = new WeakMap<object, { source: DeltaSource; hash?: number }>();
/** The text of a keyframe of a shared version, kept while that version is. */
function keyframeSource(keyframe: object) {
  let kept = sources.get(keyframe);
  if (!kept) sources.set(keyframe, kept = { source: new DeltaSource(JSON.stringify(keyframe)) });
  return kept;
}

/**
 * The operations for the wire: large values inside a changed keyframe become pieces of
 * that keyframe's text in `base`, the version the operations were made against and the
 * receiver holds too. Returns `ops` itself when nothing got shorter.
 */
export function packOps(ops: readonly SyncOp[], base: Project): WireOp[] {
  let packed: WireOp[] | undefined;
  ops.forEach((op, at) => {
    // What follows a renumbering is packed against the renumbered keyframes.
    if ('m' in op) base = applyShared(base, [op]);
    if ('v' in op) {
      // A new keyframe is most often a copy of the one before it.
      const frame = op.p.at(-1);
      if (!isObject(op.v) || !atomic(op.v) || typeof frame !== 'object' || typeof frame.k !== 'number') return;
      const text = JSON.stringify(op.v);
      const list = text.length < PACK_FROM ? undefined : valueAt(base, op.p.slice(0, -1));
      if (!Array.isArray(list)) return;
      let from: Record<string, Json> | undefined;
      for (const item of list) {
        const there = frameOf(item);
        if (there === undefined || there === frame.k || !atomic(item as Record<string, Json>)) continue;
        const nearer = from === undefined || (there < frame.k
          ? (from.frame as number) > frame.k || there > (from.frame as number)
          : (from.frame as number) > frame.k && there < (from.frame as number));
        if (nearer) from = item as Record<string, Json>;
      }
      if (!from) return;
      const kept = keyframeSource(from), delta = textDelta(kept.source, text);
      if (!delta || applyTextDelta(kept.source.text, delta) !== text) return;
      (packed ??= [...ops])[at] = { p: op.p, c: delta, s: from.frame as number, h: kept.hash ??= textHash(kept.source.text) };
      return;
    }
    if (!('x' in op)) return;
    let kept: ReturnType<typeof keyframeSource> | undefined;
    let inner: Extract<WireOp, { x: unknown }>['x'] | undefined;
    op.x.forEach((change, i) => {
      if (!('v' in change) || typeof change.v !== 'object' || change.v === null) return;
      const text = JSON.stringify(change.v);
      if (text.length < PACK_FROM) return;
      if (!kept) {
        const before = valueAt(base, op.p);
        if (!isObject(before)) return;
        kept = keyframeSource(before);
      }
      const delta = textDelta(kept.source, text);
      if (!delta || applyTextDelta(kept.source.text, delta) !== text) return;
      (inner ??= [...op.x])[i] = { p: change.p, c: delta };
    });
    if (inner && kept) (packed ??= [...ops])[at] = { p: op.p, x: inner, h: kept.hash ??= textHash(kept.source.text) };
  });
  return packed ?? (ops as WireOp[]);
}

/** Packed operations do not fit this side's version of a keyframe. */
export class StaleDelta extends Error {}

/**
 * Operations from the wire as plain operations, their packed values rebuilt from `base`.
 * Throws StaleDelta when `base` is not the version they were packed against.
 */
export function unpackOps(ops: readonly WireOp[], base: Project): SyncOp[] {
  return ops.map(op => {
    if ('m' in op) base = applyShared(base, [op]);
    if ('c' in op) {
      const from = valueAt(base, [...op.p.slice(0, -1), { k: op.s }]);
      if (!isObject(from)) throw new StaleDelta();
      const kept = keyframeSource(from);
      if ((kept.hash ??= textHash(kept.source.text)) !== op.h) throw new StaleDelta();
      try {
        return { p: op.p, v: JSON.parse(applyTextDelta(kept.source.text, op.c)) as unknown };
      } catch { throw new StaleDelta(); }
    }
    if (!('x' in op) || !op.x.some(change => 'c' in change)) return op as SyncOp;
    const before = valueAt(base, op.p);
    if (!isObject(before)) throw new StaleDelta();
    const kept = keyframeSource(before);
    if ((kept.hash ??= textHash(kept.source.text)) !== op.h) throw new StaleDelta();
    try {
      return { p: op.p, x: op.x.map(change => 'c' in change
        ? { p: change.p, v: JSON.parse(applyTextDelta(kept.source.text, change.c)) as unknown } : change) };
    } catch { throw new StaleDelta(); }
  });
}

/**
 * Apply operations, copying only the objects and arrays on the changed paths: the result
 * shares everything else with `project` and with the operations' values. Neither input
 * is changed, but the result must not be mutated in place.
 */
export function applyShared<T>(project: T, ops: readonly SyncOp[]): T {
  const fresh = new WeakSet<object>();
  const own = <C extends Container>(value: C): C => {
    if (fresh.has(value)) return value;
    const made = (Array.isArray(value) ? [...value] : { ...value }) as C;
    fresh.add(made);
    return made;
  };
  let result = project as unknown as Json;
  for (const op of ops) {
    if (!op.p.length) {
      if ('v' in op) result = op.v;
      else if ('x' in op && isObject(result)) result = applyShared(result, op.x);
      else if ('m' in op && Array.isArray(result)) result = renumber(result, op.m);
      continue;
    }
    if (typeof result !== 'object' || result === null) continue;
    // Copy each container on the way down so the change does not reach the input.
    result = own(result as Container);
    let parent = result as Container;
    let missing = false;
    for (const segment of op.p.slice(0, -1)) {
      const node = child(parent, segment);
      if (typeof node !== 'object' || node === null) { missing = true; break; }
      const copied = own(node as Container);
      if (typeof segment === 'string') {
        if (Array.isArray(parent)) { missing = true; break; }
        parent[segment] = copied;
      } else {
        if (!Array.isArray(parent)) { missing = true; break; }
        parent[indexOf(parent, segment.k)] = copied;
      }
      parent = copied;
    }
    if (missing) continue;
    const last = op.p.at(-1)!;
    if ('m' in op) {
      const list = child(parent, last);
      if (!Array.isArray(list)) continue;
      // Renumbered keyframes are new objects around the same artwork.
      const moved = renumber(list, op.m);
      fresh.add(moved);
      if (typeof last === 'string') { if (!Array.isArray(parent)) parent[last] = moved; }
      else if (Array.isArray(parent)) parent[indexOf(parent, last.k)] = moved;
      continue;
    }
    if ('o' in op) {
      const list = child(parent, last);
      if (!Array.isArray(list)) continue;
      const rank = new Map(op.o.map((key, i) => [key, i]));
      const keyed = (item: Json) => (isObject(item) ? (item.id ?? item.frame) : undefined) as string | number | undefined;
      // Items the order does not know (a concurrent insert) keep their place at the end.
      const sorted = list.map((item, i) => ({ item, i, r: rank.get(keyed(item)!) ?? op.o.length + i }))
        .sort((x, y) => x.r - y.r || x.i - y.i).map(entry => entry.item);
      const placed = own(list);
      placed.splice(0, placed.length, ...sorted);
      if (typeof last === 'string') { if (!Array.isArray(parent)) parent[last] = placed; }
      else if (Array.isArray(parent)) parent[indexOf(parent, last.k)] = placed;
      continue;
    }
    // An `x` operation applied here rebuilds the keyframe from the one in `project`.
    const value = 'x' in op ? (() => {
      const before = child(parent, last);
      return isObject(before) ? applyShared(before, op.x) : undefined;
    })() : 'v' in op ? op.v : undefined;
    if ('x' in op && value === undefined) continue;
    if (typeof last === 'string') {
      if (Array.isArray(parent)) continue;
      if ('d' in op) delete parent[last];
      else parent[last] = value;
      continue;
    }
    if (!Array.isArray(parent)) continue;
    const at = indexOf(parent, last.k);
    if ('d' in op) {
      if (at >= 0) parent.splice(at, 1);
    } else if (at >= 0) parent[at] = value;
    else parent.push(value);
  }
  return result as T;
}

/**
 * Apply operations to a copy of `project`. Operations whose parent was removed by a
 * concurrent edit are skipped: a deletion wins over an edit inside what it deleted.
 * An `x` operation rebuilds its keyframe from the one in `project`.
 */
export function applyOps<T extends Project>(project: T, ops: readonly SyncOp[]): T {
  return copy(applyShared(project, ops));
}

export function opPaths(ops: readonly SyncOp[]) {
  return ops.map(op => op.p.map(keyName).join('/'));
}

/** Path text of an operation, for telling whether two changes touch the same place. */
const pathText = (path: readonly PathKey[]) => path.map(keyName).join('\u0000') + '\u0000';

/** The host could not rebuild a keyframe of a browser edit; ask the browser for it in full. */
export class ResendNeeded extends Error {}

/** Host-side bookkeeping for one shared document. */
export class HostDocument {
  rev = 0;
  private shadow: Project;
  /** Recent changes to the shared project by revision, to know whether a browser's base is still current. */
  private changes: { rev: number; path: string }[] = [];
  /** Revisions before this one are not in `changes`. */
  private known = 0;
  /** Every browser reads `m` operations: renumbered keyframes are sent as that. */
  moves = false;
  constructor(readonly id: string, project: Project) {
    this.shadow = copy(project);
  }
  /** The project as browsers last heard it. */
  get shared() { return this.shadow; }
  private record(ops: readonly SyncOp[]) {
    for (const op of ops) this.changes.push({ rev: this.rev, path: pathText(op.p) });
    if (this.changes.length > 4000) {
      const dropped = this.changes.splice(0, this.changes.length - 2000);
      this.known = dropped.at(-1)!.rev + 1;
    }
  }
  /** Operations for a local host edit, or undefined when nothing browsers see changed. */
  publishLocal(current: Project): SyncOp[] | undefined {
    const ops = diffProjects(this.shadow, current, true, this.moves);
    if (!ops.length) return;
    this.rev++;
    // The operations carry copies of what changed, so the shadow can share the rest.
    this.shadow = applyShared(this.shadow, ops);
    this.record(ops);
    return ops;
  }
  /** Rebuild the keyframes of a browser edit made against revision `base` from the shadow. */
  private resolve(ops: readonly SyncOp[], base: number) {
    if (!ops.some(op => 'x' in op)) return ops as SyncOp[];
    if (base < this.known) throw new ResendNeeded();
    const later = this.changes.filter(change => change.rev > base);
    for (const op of ops) {
      if (!('x' in op)) continue;
      const path = pathText(op.p);
      // The keyframe, or something holding it, changed since the browser's version.
      if (later.some(change => change.path.startsWith(path) || path.startsWith(change.path))) throw new ResendNeeded();
    }
    const resolved = resolveOps(ops, this.shadow);
    if (!resolved) throw new ResendNeeded();
    return resolved;
  }
  /**
   * Work out a browser edit on top of the host's current project (which `publishLocal`
   * has already shared) without taking it yet: `commit` does that once the editor shows
   * the result. `project` shares everything the edit left alone with `current` and must not
   * be changed in place; `ops` are the operations to broadcast. `base` is the revision the
   * edit was made against; throws ResendNeeded when a changed keyframe can no longer be
   * rebuilt from it.
   */
  prepare(current: Project, ops: readonly SyncOp[], validate: (project: Project) => void, base = this.rev) {
    const project = applyShared(current, this.resolve(ops, base));
    validate(project);
    return { project, ops: diffProjects(this.shadow, project, true, this.moves) };
  }
  /** Take a prepared edit: browsers hear its operations as the next revision. */
  commit(prepared: { ops: SyncOp[] }) {
    this.rev++;
    this.shadow = applyShared(this.shadow, prepared.ops);
    this.record(prepared.ops);
    return this.rev;
  }
  /** `prepare` and `commit` in one step. The merged project is a copy the caller may change. */
  merge(current: Project, ops: readonly SyncOp[], validate: (project: Project) => void, base = this.rev) {
    const prepared = this.prepare(current, ops, validate, base);
    return { project: copy(prepared.project), ops: prepared.ops, rev: this.commit(prepared) };
  }
  reset(project: Project) {
    this.shadow = copy(project);
    this.rev++;
    this.changes = [];
    this.known = this.rev;
  }
}

/** A host update whose operations are unpacked. */
export type PlainUpdate = Extract<HostMessage, { t: 'update' }> & { ops: SyncOp[] };

/** Browser-side bookkeeping for one shared document. */
export class ClientDocument {
  private base: Project;
  /** The edit waiting for the host's answer, with whole keyframes, and as it was sent. */
  private inflight: { seq: number; ops: SyncOp[]; sent: SyncOp[]; rev: number } | undefined;
  private seq = 0;
  /** The host reads `m` operations: renumbered keyframes are sent as that. */
  moves = false;
  constructor(readonly id: string, project: Project, public rev: number) {
    this.base = copy(project);
  }
  get waiting() { return !!this.inflight; }
  /** The project as the host last confirmed it. */
  get shared() { return this.base; }
  /** The edit to send for the local project, if one can go now. */
  nextEdit(local: Project): (Extract<ClientMessage, { t: 'edit' }> & { ops: SyncOp[] }) | undefined {
    if (this.inflight) return;
    const sent = diffProjects(this.base, local, true, this.moves);
    if (!sent.length) return;
    this.inflight = { seq: ++this.seq, ops: resolveOps(sent, this.base)!, sent, rev: this.rev };
    return { t: 'edit', doc: this.id, base: this.rev, seq: this.seq, ts: Date.now(), ops: sent };
  }
  /** The waiting edit again with whole keyframes, after the host asked for it. */
  resend(seq: number): (Extract<ClientMessage, { t: 'edit' }> & { ops: SyncOp[] }) | undefined {
    if (this.inflight?.seq !== seq) return;
    return { t: 'edit', doc: this.id, base: this.inflight.rev, seq, ts: Date.now(), ops: this.inflight.ops, full: true };
  }
  /**
   * Take a host update. Returns the project the browser should now show, keeping its
   * edits that the host has not seen yet on top of the host's version.
   */
  receive(local: Project, update: PlainUpdate, client: string) {
    const next = this.after(local, update, client);
    this.commit(next, update);
    return next.changed ? copy(next.project) : local;
  }
  /**
   * Take a host update only if the browser's project stays as it is, such as the host
   * confirming this browser's own edit. Lets edits keep flowing while the editor is busy
   * (a dropped selection still floating) without changing what it shows.
   */
  settle(local: Project, update: PlainUpdate, client: string) {
    const next = this.after(local, update, client);
    if (next.changed) return false;
    this.commit(next, update);
    return true;
  }
  private after(local: Project, update: PlainUpdate, client: string) {
    const expected = this.inflight ? applyShared(this.base, this.inflight.ops) : this.base;
    const unsent = diffProjects(expected, local);
    // The host's `x` operations rebuild keyframes from the version this browser last heard.
    const answered = update.origin === client && update.seq === this.inflight?.seq;
    const base = applyShared(this.base, update.same && answered ? this.inflight!.ops : update.ops);
    const inflight = answered ? undefined : this.inflight;
    const pending = inflight ? applyShared(base, inflight.ops) : base;
    const project = unsent.length ? applyShared(pending, unsent) : pending;
    return { base, inflight, project, changed: !sameJson(project, local) };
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
