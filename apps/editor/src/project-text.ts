/**
 * The project's JSON text, built from pieces the editor already has.
 *
 * The editor compares, records and shares the project as its JSON text after every edit.
 * Serializing the whole project each time grows with the project, and through the editor's
 * reactive state it is slow: a few megabytes of artwork took over a second on a tablet,
 * after every stroke. Here each shape, keyframe, layer, symbol and scene keeps its own
 * text (see `ProjectTextCache`), so an edit serializes only what it changed and the rest
 * is joined from kept text.
 *
 * The result is exactly `JSON.stringify(project)`. Anything unusual (an accessor, a
 * `toJSON`, a sparse list) returns undefined: use `JSON.stringify` then.
 */
import type { Project, Vector } from '../../../packages/document/src';

export type ProjectTextCache = {
  /** The JSON text of one shape in a `shapes` list. */
  shape(shape: Vector): string | undefined;
  /**
   * The text of a keyframe, layer, symbol or scene: `encode(node)`, which the cache may
   * keep for as long as the node and everything in it are unchanged.
   */
  node(node: object, encode: (node: object) => string | undefined): string | undefined;
};

/** Lists whose items keep their own text, and records that only lead to such lists. */
const NODE_LISTS = new Set(['layers', 'keys', 'symbols', 'entries']);
const PASSAGES = new Set(['timeline', 'scenes', 'data']);

function ordinaryRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype &&
    typeof (value as { toJSON?: unknown }).toJSON !== 'function';
}

function ordinaryArray(value: unknown): value is unknown[] {
  return Array.isArray(value) && Object.getPrototypeOf(value) === Array.prototype &&
    typeof (value as { toJSON?: unknown }).toJSON !== 'function';
}

function ownDataField(record: object, name: string): boolean {
  const field = Object.getOwnPropertyDescriptor(record, name);
  return !!field?.enumerable && Object.prototype.hasOwnProperty.call(field, 'value');
}

// Pieces are joined with `+`: the engine keeps such text as a tree of its parts and copies
// the characters once, when something first reads them, instead of once per level here.
function encodeList(items: unknown, item: (value: unknown) => string | undefined): string | undefined {
  if (!ordinaryArray(items)) return;
  let text = '';
  for (let i = 0; i < items.length; i++) {
    const part = item(items[i]);
    if (part === undefined) return;
    text = i ? text + ',' + part : part;
  }
  return '[' + text + ']';
}

function encodeRecord(record: unknown, cache: ProjectTextCache): string | undefined {
  if (!ordinaryRecord(record)) return;
  const node = (value: unknown) => ordinaryRecord(value) ? cache.node(value, inner => encodeRecord(inner, cache)) : undefined;
  let text = '';
  for (const key of Object.keys(record)) {
    if (!ownDataField(record, key)) return;
    const value = record[key];
    let field: string | undefined;
    if (key === 'shapes' && Array.isArray(value)) {
      const list = encodeList(value, shape => ordinaryRecord(shape) ? cache.shape(shape as Vector) : undefined);
      if (list === undefined) return;
      field = '"shapes":' + list;
    } else if (NODE_LISTS.has(key) && Array.isArray(value)) {
      // A hole or an accessor in the list is left to the native serializer.
      for (let i = 0; i < value.length; i++) if (!ownDataField(value, String(i))) return;
      const list = encodeList(value, node);
      if (list === undefined) return;
      field = '"' + key + '":' + list;
    } else if (PASSAGES.has(key) && typeof value === 'object' && value !== null && !Array.isArray(value)) {
      const inner = encodeRecord(value, cache);
      if (inner === undefined) return;
      field = '"' + key + '":' + inner;
    } else {
      // Encode in an object so undefined fields and child toJSON keys behave
      // exactly as they do during the ordinary project serialization.
      const native = JSON.stringify({ [key]: value });
      if (native === '{}') continue;
      field = native.slice(1, -1);
    }
    text = text ? text + ',' + field : field;
  }
  return '{' + text + '}';
}

/** Exact project JSON, or undefined to ask for the native serializer. */
export function encodeProjectText(project: Project, cache: ProjectTextCache): string | undefined {
  return encodeRecord(project, cache);
}

/** A cache that keeps nothing: every piece is serialized again. For tests and one-off use. */
export const uncachedProjectText: ProjectTextCache = {
  shape: shape => JSON.stringify(shape),
  node: (node, encode) => encode(node),
};
