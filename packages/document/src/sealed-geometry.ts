/**
 * A large shape's point lists (`points`, `contours`) are values: the drawing tools replace
 * them, they do not change one in place. Sealing them says so, and it is what keeps a large
 * drawing fast. A sealed list is ordinary data, frozen all the way down. The editor's
 * reactive state does not track what cannot change: it hands the rings and points of a
 * frozen list out as they are, so reading, drawing and serializing a 50,000-point outline
 * costs what it costs on plain data, not many times more, and the reactive wrappers for
 * every point are never made.
 *
 * A sealed list must not be changed in place. Code that edits a shape's points in place
 * (node editing, scaling, `normalizeVector`) calls `editableGeometry(shape)` first, which
 * gives the shape ordinary lists again. Moving a point of a sealed list throws a TypeError.
 * Adding to or removing from one through the editor's reactive state is worse: the state
 * and the list then disagree and reading it fails from then on. A copy (`clone`,
 * `JSON.parse`, `structuredClone`, `[...list]`, `list.map(...)`) is never sealed.
 *
 * Seal artwork where it is made (a worker's reply, parsed text), before the editor holds it.
 */

/** Shapes with fewer anchors than this stay ordinary: there is nothing to gain. */
export const SEAL_FROM = 64;

const isShape = (value: Record<string, unknown>) =>
  typeof value.kind === 'string' && typeof value.id === 'string' && typeof value.strokeWidth === 'number';

function freezeDeep(value: unknown): void {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return;
  if (Array.isArray(value)) for (let i = 0; i < value.length; i++) freezeDeep(value[i]);
  else for (const key in value) freezeDeep((value as Record<string, unknown>)[key]);
  Object.freeze(value);
}

/** Anchors in a point list or a list of contours. */
function anchors(list: unknown[]) {
  let count = 0;
  for (const item of list) count += Array.isArray(item) ? item.length : 1;
  return count;
}

function seal(value: unknown, from: number): void {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) seal(value[i], from);
    return;
  }
  const record = value as Record<string, unknown>, shape = isShape(record);
  for (const key in record) {
    const child = record[key];
    if (shape && (key === 'points' || key === 'contours') && Array.isArray(child)) {
      if (child.length && anchors(child) >= from) freezeDeep(child);
    } else seal(child, from);
  }
}

/**
 * Seals the point lists of every shape with at least `from` anchors anywhere inside
 * `value`, and returns `value`.
 */
export function sealGeometry<T>(value: T, from = SEAL_FROM): T {
  seal(value, from);
  return value;
}

/** Whether a point list is sealed. Also true for the list as the editor's reactive state shows it. */
export const isSealedGeometry = (list: unknown): boolean =>
  // An ordinary list fails at its first item, without a look at the rest.
  Array.isArray(list) && list.length > 0 && Object.isFrozen(list[0]) && Object.isFrozen(list);

function plain<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(plain) as T;
  const copy: Record<string, unknown> = {};
  for (const key in value) copy[key] = plain((value as Record<string, unknown>)[key]);
  return copy as T;
}

/**
 * Call before changing a shape's points in place: sealed lists become ordinary copies.
 * Costs nothing for a shape that is not sealed. Returns `shape`.
 */
export function editableGeometry<T extends { points?: unknown; contours?: unknown }>(shape: T): T {
  if (isSealedGeometry(shape.points)) shape.points = plain(shape.points);
  if (isSealedGeometry(shape.contours)) shape.contours = plain(shape.contours);
  return shape;
}
