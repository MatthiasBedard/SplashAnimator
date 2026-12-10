/**
 * Compact storage for compiled HTML artwork.
 *
 * Baked tweens repeat the same path geometry on every frame, often with only the
 * position changing. The first shape with a given geometry is written in full
 * and marked `$def`; every later one is written as `$ref` plus the fields that
 * differ (and `$del` for fields it lacks). The player expands them on load with
 * `expandAnimationPaint`, sharing one `commands` array per geometry.
 *
 * Exported shapes also drop the editor's source geometry (`contours`, `nodes`,
 * `points`): the player paints and hit-tests from `commands` only.
 */

export type WebDataOptions = {
  /** Decimal places kept for path coordinates and x/y; undefined keeps full precision. */
  decimals?: number;
  /** Write repeated geometry once and later shapes as references. */
  shareArtwork: boolean;
  /** Write data/local-media.js, a copy of the media that lets index.html play when opened
   * from disk. A website never loads it. Defaults to true. */
  playFromDisk?: boolean;
};
export const defaultWebDataOptions: WebDataOptions = { decimals: 3, shareArtwork: true };

type Fields = Record<string, unknown>;
type Template = { index: number; fields: Map<string, string> };


const SOURCE_GEOMETRY = new Set(['contours', 'nodes', 'points']);

function isPaint(value: object): value is Fields & { commands: unknown[]; kind: string } {
  const fields = value as Fields;
  return Array.isArray(fields.commands) && typeof fields.kind === 'string';
}

export function compactAnimationPaint<T>(data: T, options: WebDataOptions = defaultWebDataOptions): T {
  const templates = new Map<string, Template>();
  const { decimals, shareArtwork } = options;
  if (decimals !== undefined && !(Number.isInteger(decimals) && decimals >= 0 && decimals <= 10))
    throw Error('Web export coordinate precision must be 0 to 10 decimal places.');
  const scale = decimals === undefined ? 0 : 10 ** decimals;
  const roundCoordinate = (value: unknown) =>
    scale && typeof value === 'number' && Number.isFinite(value) ? Math.round(value * scale) / scale || 0 : value;
  const roundCommands = (commands: unknown) =>
    scale && Array.isArray(commands)
      ? commands.map((command) => (Array.isArray(command) ? command.map(roundCoordinate) : command))
      : commands;

  function compactShape(source: Fields): Fields {
    const shape: Fields = {};
    for (const [key, value] of Object.entries(source)) {
      if (value === undefined || SOURCE_GEOMETRY.has(key)) continue;
      if (key === 'commands') shape.commands = roundCommands(value);
      else if (key === 'x' || key === 'y') shape[key] = roundCoordinate(value);
      else if (key === 'pressurePaint' && Array.isArray(value))
        shape.pressurePaint = value.map((part) =>
          part && typeof part === 'object' && !Array.isArray(part)
            ? { ...part, commands: roundCommands((part as Fields).commands) }
            : part,
        );
      else shape[key] = value;
    }
    if (!shareArtwork) return shape;
    const fields = new Map<string, string>();
    for (const [key, value] of Object.entries(shape)) {
      const json = JSON.stringify(value);
      // Values JSON cannot write (functions) are left as they were.
      if (json === undefined) delete shape[key];
      else fields.set(key, json);
    }
    const geometry = `${shape.kind as string}:${fields.get('commands')}`;
    const template = templates.get(geometry);
    if (!template) {
      const index = templates.size;
      templates.set(geometry, { index, fields });
      return { $def: index, ...shape };
    }
    const diff: Fields = {};
    let full = 0,
      compact = 12;
    for (const [key, json] of fields) {
      full += key.length + json.length + 4;
      if (template.fields.get(key) !== json) {
        diff[key] = shape[key];
        compact += key.length + json.length + 4;
      }
    }
    const removed = [...template.fields.keys()].filter((key) => !fields.has(key));
    for (const key of removed) compact += key.length + 3;
    if (compact >= full) return shape;
    return { $ref: template.index, ...diff, ...(removed.length ? { $del: removed } : {}) };
  }

  function visit(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(visit);
    if (!value || typeof value !== 'object') return value;
    if (isPaint(value)) return compactShape(value);
    const out: Fields = {};
    for (const [key, child] of Object.entries(value)) out[key] = visit(child);
    return out;
  }

  return visit(data) as T;
}

/**
 * Self-contained: embedded in HTML exports with toString(), so it may not use
 * anything from this module. Expands `compactAnimationPaint` data in place.
 */
export function expandAnimationPaint(data: unknown): void {
  const templates: Record<string, unknown>[] = [];
  const collect = (value: unknown): void => {
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value)) {
      for (const item of value) collect(item);
      return;
    }
    const fields = value as Record<string, unknown>;
    if (typeof fields.$def === 'number') {
      templates[fields.$def] = fields;
      delete fields.$def;
      return;
    }
    for (const key in fields) collect(fields[key]);
  };
  const expand = (value: unknown): unknown => {
    if (!value || typeof value !== 'object') return value;
    if (Array.isArray(value)) {
      for (let index = 0; index < value.length; index++) value[index] = expand(value[index]);
      return value;
    }
    const fields = value as Record<string, unknown>;
    if (typeof fields.$ref === 'number') {
      const template = templates[fields.$ref];
      const removed = Array.isArray(fields.$del) ? fields.$del : [];
      const shape: Record<string, unknown> = {};
      for (const key in template) {
        if (removed.includes(key)) continue;
        const shared = template[key];
        // Geometry is read-only and shared, so painted paths stay cached per geometry.
        shape[key] = key === 'commands' || key === 'pressurePaint' || !shared || typeof shared !== 'object'
          ? shared
          : structuredClone(shared);
      }
      for (const key in fields) if (key !== '$ref' && key !== '$del') shape[key] = fields[key];
      return shape;
    }
    if (Array.isArray(fields.commands)) return fields;
    for (const key in fields) fields[key] = expand(fields[key]);
    return fields;
  };
  collect(data);
  expand(data);
}
