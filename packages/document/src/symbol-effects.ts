import type { Layer, Vector } from './index';
import { isBlendMode } from './blend-modes';
import { blurAxes, hasBlur, validBlur } from './blur';
import { FILTER_DEFAULTS, FILTER_FIELDS, pixelFilter, validInstanceFilter, type PixelFilter } from './filters';

// Keep the document's existing placement fields so saved artwork and renderer
// adapters can use the same representation for authored and sampled effects.
export const SYMBOL_EFFECTS = [
  { id: 'opacity', field: 'opacity', label: 'Opacity', initial: 1, buttons: true },
  { id: 'tint', field: 'instanceTint', label: 'Tint', initial: { color: '#ffffff', amount: 0.25 } },
  { id: 'blur', field: 'instanceBlur', label: 'Blur', initial: 4 },
  { id: 'blend', field: 'instanceBlend', label: 'Blend mode', initial: 'multiply' },
  // Filters. With Blur they run in the order of the effect list.
  { id: 'shadow', field: 'instanceShadow', label: 'Drop shadow', initial: FILTER_DEFAULTS.instanceShadow },
  { id: 'glow', field: 'instanceGlow', label: 'Glow', initial: FILTER_DEFAULTS.instanceGlow },
  { id: 'bevel', field: 'instanceBevel', label: 'Bevel', initial: FILTER_DEFAULTS.instanceBevel },
  { id: 'gradient-glow', field: 'instanceGradientGlow', label: 'Gradient glow', initial: FILTER_DEFAULTS.instanceGradientGlow },
  { id: 'gradient-bevel', field: 'instanceGradientBevel', label: 'Gradient bevel', initial: FILTER_DEFAULTS.instanceGradientBevel },
  { id: 'adjust-color', field: 'instanceAdjustColor', label: 'Adjust color', initial: FILTER_DEFAULTS.instanceAdjustColor },
] as const;

export type SymbolEffectId = (typeof SYMBOL_EFFECTS)[number]['id'];
type SymbolEffectField = (typeof SYMBOL_EFFECTS)[number]['field'];
export type SymbolEffectPatch = Partial<Pick<Vector, SymbolEffectField | 'instanceEffectOrder'>>;

const effectIds = new Set<string>(SYMBOL_EFFECTS.map(effect => effect.id));

export function appliedSymbolEffects(instance:Vector, button=false) {
  const order=instance.instanceEffectOrder??[];
  const rank=(id:SymbolEffectId)=>order.includes(id)?order.indexOf(id):order.length;
  return SYMBOL_EFFECTS.filter(effect=>(!button||'buttons' in effect)&&instance[effect.field]!==undefined)
    .sort((a,b)=>rank(a.id)-rank(b.id));
}

/** True when the instance has a filter other than Blur (hidden ones included). */
export function hasInstanceFilters(instance: Vector) {
  return FILTER_FIELDS.some(field => instance[field] !== undefined);
}

/**
 * The instance's filters as the painter runs them, in effect-list order. When there are any,
 * its Blur and Tint are among them (at their place in the list) and are not painted separately,
 * so a Tint listed after a Drop shadow colors the shadow too.
 */
export function instancePixelFilters(instance: Vector): PixelFilter[] | undefined {
  if (!hasInstanceFilters(instance)) return;
  const filters: PixelFilter[] = [];
  let any = false;
  for (const effect of appliedSymbolEffects(instance)) {
    if (effect.id === 'blur') {
      if (hasBlur(instance.instanceBlur)) {
        const { x, y } = blurAxes(instance.instanceBlur);
        filters.push({ kind: 'blur', blurX: x, blurY: y, passes: 1 });
      }
      continue;
    }
    if (effect.id === 'tint') {
      const tint = instance.instanceTint;
      if (tint?.amount) {
        const keep = 1 - tint.amount, rgb = parseInt(tint.color.slice(1), 16);
        const add = (channel: number) => channel * tint.amount;
        filters.push({ kind: 'color', matrix: [keep, 0, 0, 0, add(rgb >> 16), 0, keep, 0, 0, add((rgb >> 8) & 255), 0, 0, keep, 0, add(rgb & 255), 0, 0, 0, 1, 0] });
      }
      continue;
    }
    const field = FILTER_FIELDS.find(name => name === effect.field);
    const filter = field && pixelFilter(field, instance);
    if (filter) {
      filters.push(filter);
      any = true;
    }
  }
  return any ? filters : undefined;
}

export function validSymbolEffectIds(value: unknown): value is SymbolEffectId[] {
  if (!Array.isArray(value) || value.length > effectIds.size) return false;
  const seen = new Set<string>();
  for (let i = 0; i < value.length; i++) {
    const entry = Object.getOwnPropertyDescriptor(value, String(i));
    if (!entry?.enumerable || !('value' in entry) || !effectIds.has(entry.value) || seen.has(entry.value))
      return false;
    seen.add(entry.value);
  }
  return true;
}

export function symbolEffectVisible(shape: Vector, effect: SymbolEffectId) {
  return !shape.instanceHiddenEffects?.includes(effect);
}

/** Same-ID key exposures belong to one placement on the track. Preserve every keyed value. */
export function setSymbolEffectVisibility(layer: Layer, instanceId: string, effect: SymbolEffectId, visible: boolean) {
  for (const key of layer.keys) for (const shape of key.shapes) {
    if (shape.kind !== 'symbol' || shape.id !== instanceId || symbolEffectVisible(shape, effect) === visible) continue;
    const hidden = shape.instanceHiddenEffects ?? [];
    const next = visible ? hidden.filter(id => id !== effect) : [...hidden, effect];
    if (next.length) shape.instanceHiddenEffects = next;
    else delete shape.instanceHiddenEffects;
  }
}

/** Resolve authored visibility before composing placement effects with ancestor paint. */
export function visibleSymbolEffects(shape: Vector): Vector {
  if (shape.kind !== 'symbol' || !shape.instanceHiddenEffects?.length) return shape;
  const paint = { ...shape };
  for (const { id, field } of SYMBOL_EFFECTS) if (!symbolEffectVisible(shape, id)) delete paint[field];
  delete paint.instanceHiddenEffects;
  return paint;
}

export function applySymbolEffectPatch(shape: Vector, patch: SymbolEffectPatch) {
  if (patch.instanceEffectOrder) shape.instanceEffectOrder = [...patch.instanceEffectOrder];
  for (const { field } of SYMBOL_EFFECTS) {
    if (!Object.hasOwn(patch, field)) continue;
    if (patch[field] === undefined) delete shape[field];
    else Object.assign(shape, { [field]: patch[field] });
  }
}

function effectValue(object: object, field: string): unknown {
  const entry = Object.getOwnPropertyDescriptor(object, field);
  if (!entry && !(field in object)) return undefined;
  if (!entry?.enumerable || !('value' in entry))
    throw Error('Symbol motion effects require original data values.');
  return entry.value;
}

export function validateSymbolMotionEffects(shape: Vector) {
  if (shape.kind !== 'symbol') return;
  const opacity = effectValue(shape, 'opacity');
  const blur = effectValue(shape, 'instanceBlur');
  const blend = effectValue(shape, 'instanceBlend');
  const tint = effectValue(shape, 'instanceTint');
  const order = effectValue(shape, 'instanceEffectOrder');
  const hidden = effectValue(shape, 'instanceHiddenEffects');
  if (order !== undefined && !validSymbolEffectIds(order)) throw Error('Invalid symbol effect order.');
  if (hidden !== undefined && !validSymbolEffectIds(hidden)) throw Error('Invalid hidden symbol effects.');
  const percent = (value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;
  if (opacity !== undefined && !percent(opacity)) throw Error('Invalid symbol motion opacity.');
  if (blur !== undefined && !validBlur(blur))
    throw Error('Invalid symbol motion blur.');
  if (blend !== undefined && !isBlendMode(blend))
    throw Error('Invalid symbol motion blend mode.');
  for (const field of FILTER_FIELDS) {
    const filter = effectValue(shape, field);
    if (filter !== undefined && !validInstanceFilter(field, filter)) throw Error('Invalid symbol motion filter.');
  }
  if (tint !== undefined) {
    if (!tint || typeof tint !== 'object' || Array.isArray(tint)) throw Error('Invalid symbol motion tint.');
    const color = effectValue(tint, 'color');
    if (typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color) || !percent(effectValue(tint, 'amount')))
      throw Error('Invalid symbol motion tint.');
  }
}
