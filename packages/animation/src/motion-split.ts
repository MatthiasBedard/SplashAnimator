import { symbolPlacementFields, allIntervalTimingFields, intervalKeys } from '../../document/src/live-motion';
import { splitMotionCurve, validateMotionEase } from '../../document/src/motion-ease';
import type { BasicMotionSpan } from '../../document/src';

/** Splitting a live tween keeps each half's keys and easing on its own timeline. */
type Ease = BasicMotionSpan['ease'];
type TimedTracks = Pick<import('../../document/src/live-motion').LiveMotionSpan,typeof allIntervalTimingFields[number]|typeof intervalKeys[keyof typeof intervalKeys]>;
export function splitSymbolPlacementKeys(span:TimedTracks & {start:number;end:number}, offset:number, halves:TimedTracks[]) {
  for (const field of symbolPlacementFields) {
    const left = halves[0][field], right = halves[1][field];
    if (left && right) {
      halves[0][field] = left.filter(key => key.offset < offset);
      halves[1][field] = right.filter(key => key.offset > offset)
        .map(key => ({...key, offset:key.offset-offset}));
    }
  }
  splitPositionTiming(span,offset,halves);
}
export function splitPositionTiming(span:TimedTracks & {start:number;end:number}, offset:number, halves:TimedTracks[]) {
  for (const field of allIntervalTimingFields) {
    const timing=span[field];
    if (!timing) continue;
    const keys=span[intervalKeys[field]]!;
    const [left,right]=splitIntervalEases(keys,span.end-span.start,offset,timing);
    halves[0][field]=left;
    halves[1][field]=right;
  }
}
export function splitIntervalEases(keys:readonly {offset:number}[],length:number,offset:number,timing:readonly Ease[]) {
  const ends=[...keys.map(key=>key.offset),length];
  const index=ends.findIndex(end=>end>=offset);
  if (ends[index]===offset) return [timing.slice(0,index+1),timing.slice(index+1)] as const;
  const from=ends[index-1]??0;
  const [left,right]=splitSimpleMotionEase(timing[index],(offset-from)/(ends[index]-from));
  return [[...timing.slice(0,index),left],[right,...timing.slice(index+1)]] as const;
}
/** Restrict simple motion easing; custom curves use bounded Bezier subdivision. */
export function splitSimpleMotionEase(ease: Ease, fraction: number): [Ease, Ease] {
  validateMotionEase(ease);
  if (!Number.isFinite(fraction) || fraction <= 0 || fraction >= 1)
    throw new Error('Choose an interior split fraction.');
  const quadratic = (linear: number): Ease => ({ kind: 'cubic', x1: 1 / 3, x2: 2 / 3,
    y1: linear / 3, y2: (1 + linear) / 3 });
  if (typeof ease === 'object' && ease.kind === 'curve') return splitMotionCurve(ease, fraction);
  if (typeof ease === 'object') {
    if (ease.x1 === ease.y1 && ease.x2 === ease.y2) return ['linear', 'linear'];
    const sample = (u: number) => 3 * (1-u)**2 * u * ease.x1 + 3 * (1-u) * u*u * ease.x2 + u**3;
    let low = 0, high = 1;
    for (let i = 0; i < 60; i++) {
      const u = (low + high) / 2;
      if (sample(u) < fraction) low = u; else high = u;
    }
    const u = (low + high) / 2;
    const split = (a: number, b: number) => {
      const p = u*a, q = (1-u)*a + u*b, r = (1-u)*b + u;
      const v = (1-u)*p + u*q, w = (1-u)*q + u*r;
      return [p, v, (1-u)*v + u*w, w, r];
    };
    const x = split(ease.x1, ease.x2), y = split(ease.y1, ease.y2);
    if (!(x[2] > 0 && x[2] < 1 && y[2] > 0 && y[2] < 1))
      throw new Error('Preserved cubic split has an unresolved time or progress interval.');
    const left: Ease = { kind: 'cubic', x1: x[0]/x[2], x2: x[1]/x[2], y1: y[0]/y[2], y2: y[1]/y[2] };
    const right: Ease = { kind: 'cubic', x1: (x[3]-x[2])/(1-x[2]), x2: (x[4]-x[2])/(1-x[2]),
      y1: (y[3]-y[2])/(1-y[2]), y2: (y[4]-y[2])/(1-y[2]) };
    try { validateMotionEase(left); validateMotionEase(right); }
    catch { throw new Error('Preserved cubic split requires representable controls between zero and one.'); }
    return [left, right];
  }
  if (ease === 'linear') return ['linear', 'linear'];
  if (ease === 'in') return ['in', quadratic(2 * fraction / (1 + fraction))];
  if (ease === 'out') return [quadratic(2 / (2 - fraction)), 'out'];
  if (ease === 'in-out' && fraction === 0.5) return ['in', 'out'];
  throw new Error('Preserved splits support Linear, Ease in, Ease out, the midpoint of Ease in-out, or representable custom cubic curves.');
}

