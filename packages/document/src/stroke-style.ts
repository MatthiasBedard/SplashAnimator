/**
 * Line styles other than a solid line: dashed, dotted, ragged, stipple and hatched, each with its settings.
 * A shape without `strokeStyle` has a solid stroke.
 */
export const STROKE_STYLE_OPTIONS = {
  ragged: {
    pattern: ['solid', 'simple', 'random', 'dotted', 'random-dotted', 'triple-dotted', 'random-triple-dotted'],
    waveHeight: ['flat', 'wavy', 'very-wavy', 'wild'],
    waveLength: ['very-short', 'short', 'medium', 'long'],
  },
  stipple: {
    dotSize: ['tiny', 'small', 'medium', 'large'],
    variation: ['one-size', 'small', 'varied', 'random'],
    density: ['very-dense', 'dense', 'sparse', 'very-sparse'],
  },
  hatched: {
    thickness: ['hairline', 'thin', 'medium', 'thick'],
    space: ['very-close', 'close', 'distant', 'very-distant'],
    jiggle: ['none', 'bounce', 'loose', 'wild'],
    rotate: ['none', 'slight', 'medium', 'free'],
    curve: ['straight', 'slight', 'medium', 'very-curved'],
    length: ['equal', 'slight', 'medium', 'random'],
  },
} as const;

type Options<K extends keyof typeof STROKE_STYLE_OPTIONS> = {
  -readonly [F in keyof (typeof STROKE_STYLE_OPTIONS)[K]]: (typeof STROKE_STYLE_OPTIONS)[K][F] extends readonly (infer V)[] ? V : never;
};
export type DashedStroke = { kind: 'dashed'; dash: number; gap: number };
export type DottedStroke = { kind: 'dotted'; gap: number };
export type RaggedStroke = { kind: 'ragged' } & Options<'ragged'>;
export type StippleStroke = { kind: 'stipple' } & Options<'stipple'>;
export type HatchedStroke = { kind: 'hatched' } & Options<'hatched'>;
export type StrokeStyle = DashedStroke | DottedStroke | RaggedStroke | StippleStroke | HatchedStroke;
export type StrokeStyleKind = StrokeStyle['kind'];

export const MAX_STROKE_DASH = 1000;
export const strokeStyleKinds = [
  ['dashed', 'Dashed'],
  ['dotted', 'Dotted'],
  ['ragged', 'Ragged'],
  ['stipple', 'Stipple'],
  ['hatched', 'Hatched'],
] as const satisfies readonly (readonly [StrokeStyleKind, string])[];

/** The settings a style starts with. */
export function defaultStrokeStyle(kind: StrokeStyleKind): StrokeStyle {
  switch (kind) {
    case 'dashed': return { kind, dash: 6, gap: 6 };
    case 'dotted': return { kind, gap: 3 };
    case 'ragged': return { kind, pattern: 'simple', waveHeight: 'wavy', waveLength: 'short' };
    case 'stipple': return { kind, dotSize: 'small', variation: 'varied', density: 'sparse' };
    case 'hatched': return { kind, thickness: 'hairline', space: 'distant', jiggle: 'none', rotate: 'none', curve: 'straight', length: 'equal' };
  }
}

function data(value: object, field: string): unknown {
  const entry = Object.getOwnPropertyDescriptor(value, field);
  return entry?.enumerable && 'value' in entry ? entry.value : undefined;
}

/** Exactly the fields of one style, each within its range. */
export function validStrokeStyle(value: unknown): value is StrokeStyle {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const kind = data(value, 'kind');
  const length = (field: string, min: number) => {
    const n = data(value, field);
    return typeof n === 'number' && Number.isFinite(n) && n >= min && n <= MAX_STROKE_DASH;
  };
  const fields = (count: number) => Reflect.ownKeys(value).length === count + 1;
  if (kind === 'dashed') return fields(2) && length('dash', 0.1) && length('gap', 0.1);
  if (kind === 'dotted') return fields(1) && length('gap', 0);
  if (kind !== 'ragged' && kind !== 'stipple' && kind !== 'hatched') return false;
  const options = Object.entries(STROKE_STYLE_OPTIONS[kind]) as [string, readonly string[]][];
  return fields(options.length) && options.every(([field, choices]) => choices.includes(data(value, field) as string));
}

export function sameStrokeStyle(a: StrokeStyle | undefined, b: StrokeStyle | undefined) {
  if (a === b) return true;
  if (!a || !b) return false;
  const left = a as Record<string, unknown>, right = b as Record<string, unknown>;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every((key) => left[key] === right[key]);
}

/** A short stable text for signatures that compare stroke paint. */
export function strokeStyleKey(style: StrokeStyle | undefined) {
  return style ? Object.keys(style).sort().map((key) => `${key}:${(style as Record<string, unknown>)[key]}`).join(',') : '';
}
