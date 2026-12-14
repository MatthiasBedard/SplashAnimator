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
 *
 * With a coordinate precision, every pixel-space value (path commands, position,
 * size, stroke width, corner radius, pivot, blur radii, gradient points, bitmap
 * placement and the translation of shared symbol placements) is rounded to it.
 * Values that are not pixels keep a fixed precision: 5 decimals for matrix
 * scale/skew terms and the radial focal point, 3 for rotation in degrees and for
 * opacity, brightness, tint amounts and gradient stops. Text layout, script-facing
 * movie clip properties and camera culling bounds stay exact. Full precision
 * rounds nothing.
 */

export type WebDataOptions = {
  /** Decimal places kept for pixel-space values; undefined keeps every value at full precision. */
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

type Rounder = (value: unknown) => unknown;

const isRecord = (value: unknown): value is Fields =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const keep: Rounder = (value) => value;
/** Round finite numbers to `decimals` places without writing -0; undefined keeps full precision.
 * `step` picks the direction: nearest by default, or floor/ceil to widen bounds. */
function rounder(decimals: number | undefined, step: (value: number) => number = Math.round): Rounder {
  if (decimals === undefined) return keep;
  const scale = 10 ** decimals;
  return (value) =>
    typeof value === 'number' && Number.isFinite(value) ? step(value * scale) / scale || 0 : value;
}
const each = (round: Rounder): Rounder => (value) => (Array.isArray(value) ? value.map(round) : value);
/** Round every value of a record, such as per-channel eases. */
const values = (round: Rounder): Rounder => (value) =>
  isRecord(value) ? Object.fromEntries(Object.entries(value).map(([key, child]) => [key, round(child)])) : value;
/** Round the named fields an object has and keep the others as they are. */
function roundFields(spec: Record<string, Rounder>): Rounder {
  return (value) => {
    if (!isRecord(value)) return value;
    const out: Fields = {};
    for (const [key, child] of Object.entries(value)) out[key] = Object.hasOwn(spec, key) ? spec[key](child) : child;
    return out;
  };
}

function roundingSpecs(decimals: number | undefined) {
  const pixel = rounder(decimals);
  // Values that are not pixels keep their own precision, or the coordinate precision when finer.
  const fixed = (places: number) => rounder(decimals === undefined ? undefined : Math.max(places, decimals));
  const basis = fixed(5), angle = fixed(3), amount = fixed(3);
  const point = roundFields({ x: pixel, y: pixel });
  const blur: Rounder = (value) => (typeof value === 'number' ? pixel(value) : point(value));
  const tint = roundFields({ amount });
  const gradient = roundFields({
    from: point, to: point, transform: each(basis), focal: basis,
    stops: each(roundFields({ offset: amount, opacity: amount })),
  });
  const commands = each(each(pixel));
  // Culling and effect bounds are widened, never narrowed, so nothing visible is cut off.
  const lower = rounder(decimals, Math.floor), upper = rounder(decimals, Math.ceil);
  const bounds = roundFields({ left: lower, top: lower, right: upper, bottom: upper });
  // The browser lays out text, so its measurements keep 3 decimals: line breaks stay where they were.
  const textSize = fixed(3);
  const textStyle = roundFields({ size: textSize, letterSpacing: textSize, wordSpacing: textSize });
  const text = roundFields({
    size: textSize, wrapWidth: textSize, letterSpacing: textSize, wordSpacing: textSize, lineHeight: amount,
    indent: textSize, marginLeft: textSize, marginRight: textSize, leading: textSize,
    scaleX: basis, scaleY: basis, border: roundFields({ width: textSize }),
    runs: each(roundFields({ style: textStyle })),
  });
  const depth = roundFields({
    z: pixel, rx: angle, ry: angle, tweenValues: roundFields({ z: pixel, rx: angle, ry: angle }),
  });
  // Easing curves are unit-square timing curves.
  const ease = roundFields({
    x1: basis, y1: basis, x2: basis, y2: basis,
    points: each(roundFields({ x: basis, y: basis, ix: basis, iy: basis, ox: basis, oy: basis })),
  });
  const camera = roundFields({
    x: pixel, y: pixel, z: pixel, near: pixel, far: pixel, focus: pixel, focusRange: pixel, blur: pixel,
    intensity: pixel, targetOffsetX: pixel, targetOffsetY: pixel, targetOffsetZ: pixel,
    pitch: angle, yaw: angle, roll: angle, fov: angle,
    zoom: amount, fogStrength: amount, frequency: amount, duration: amount, targetEase: amount, depthScale: basis,
  });
  const point3 = roundFields({ x: pixel, y: pixel, z: pixel });
  const spatial = roundFields({
    camera, cameraTweenValues: camera, depth, ease, cameraEases: values(ease),
    cameraCurve: roundFields({ in: point3, out: point3 }), cameraSwitchAt: basis,
  });
  // Movie clip properties the scripted player draws from and scripts read. Flash itself
  // keeps clip positions in twentieths of a pixel, so this is finer than scripts expect.
  const clip = roundFields({
    x: pixel, y: pixel, width: pixel, height: pixel, pivotX: pixel, pivotY: pixel, registration: point,
    blurX: pixel, blurY: pixel, rotation: angle, basis: each(basis), scaleX: basis, scaleY: basis,
    alpha: amount, inheritedAlpha: amount, tintAmount: amount,
  });
  const shape: Record<string, Rounder> = {
    commands,
    x: pixel, y: pixel, width: pixel, height: pixel, strokeWidth: pixel, cornerRadius: pixel, pivot: point,
    rotation: angle, transform: each(basis),
    opacity: amount, paintBrightness: amount, tint, instanceTint: tint,
    blurRadius: blur, instanceBlur: blur, groupBlur: roundFields({ radius: blur, tint }),
    gradient, strokeGradient: gradient,
    bitmap: roundFields({ x: pixel, y: pixel, width: pixel, height: pixel, transform: each(basis) }),
    pressurePaint: each(roundFields({ commands })),
    strokeParts: roundFields({ stroke: commands, fill: commands, width: pixel }),
    text, depth, clip, cameraBounds: bounds,
  };
  // A shared symbol placement is a full matrix: scale/skew terms, then the pixel translation.
  const placement: Rounder = (value) =>
    Array.isArray(value) ? value.map((term, index) => (index < 4 ? basis : pixel)(term)) : value;
  // The camera's copy of each layer: keyframe camera settings and placements of depth artwork.
  const rigShape = roundFields({
    x: pixel, y: pixel, width: pixel, height: pixel, pivot: point, rotation: angle, transform: each(basis), depth,
  });
  const rig = roundFields({
    camera,
    layers: each(roundFields({ keys: each(roundFields({ spatial, shapes: each(rigShape) })) })),
  });
  return {
    enabled: decimals !== undefined,
    shape,
    sharedPlacement: { placement, opacity: amount } as Record<string, Rounder>,
    maskedGroup: { opacity: amount, blurRadius: blur, tint, worldBounds: bounds } as Record<string, Rounder>,
    // Fields rounded wherever they appear outside paint.
    anywhere: { spatial, clip, cameraBounds: bounds, rig } as Record<string, Rounder>,
  };
}

export function compactAnimationPaint<T>(data: T, options: WebDataOptions = defaultWebDataOptions): T {
  const templates = new Map<string, Template>();
  const { decimals, shareArtwork } = options;
  if (decimals !== undefined && !(Number.isInteger(decimals) && decimals >= 0 && decimals <= 10))
    throw Error('Web export coordinate precision must be 0 to 10 decimal places.');
  const round = roundingSpecs(decimals);

  function compactShape(source: Fields): Fields {
    const shape: Fields = {};
    for (const [key, value] of Object.entries(source)) {
      if (value === undefined || SOURCE_GEOMETRY.has(key)) continue;
      shape[key] = round.enabled && Object.hasOwn(round.shape, key) ? round.shape[key](value) : value;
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
    const source = value as Fields;
    // Shared symbol placements and masked groups are not paint but carry placement and effects.
    const spec = !round.enabled ? undefined
      : typeof source.sharedSymbol === 'number' && Array.isArray(source.placement) ? round.sharedPlacement
      : Array.isArray(source.maskLayers) ? round.maskedGroup
      : undefined;
    const out: Fields = {};
    for (const [key, child] of Object.entries(source))
      out[key] = spec && Object.hasOwn(spec, key) ? spec[key](child)
        : round.enabled && Object.hasOwn(round.anywhere, key) ? round.anywhere[key](child)
        : visit(child);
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
