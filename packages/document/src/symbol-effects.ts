import type { Layer, Vector } from './index';
import { isBlendMode } from './blend-modes';
import { validBlur } from './blur';

// Keep the document's existing placement fields so saved artwork and renderer
// adapters can use the same representation for authored and sampled effects.
export const SYMBOL_EFFECTS = [
  { id: 'opacity', field: 'opacity', label: 'Opacity', initial: 1, buttons: true },
  { id: 'tint', field: 'instanceTint', label: 'Tint', initial: { color: '#ffffff', amount: 0.25 } },
  { id: 'blur', field: 'instanceBlur', label: 'Blur', initial: 4 },
  { id: 'blend', field: 'instanceBlend', label: 'Blend mode', initial: 'multiply' },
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
  if (tint !== undefined) {
    if (!tint || typeof tint !== 'object' || Array.isArray(tint)) throw Error('Invalid symbol motion tint.');
    const color = effectValue(tint, 'color');
    if (typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color) || !percent(effectValue(tint, 'amount')))
      throw Error('Invalid symbol motion tint.');
  }
}
