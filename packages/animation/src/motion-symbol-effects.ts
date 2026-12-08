import type { Vector } from '@splash/document';
import { effectTweens } from './effect-tweens';

/** Blend every registered tweenable effect. `progressOf(id)` is that effect's
 * timing (its lane curve, else the tween's main progress). Opacity has its own
 * channel in the shared sampler; Blend is discrete and inherits the source until
 * the exact destination key. */
export function sampleSymbolEffects(
  result: Vector,
  from: Vector,
  to: Vector,
  progress: number,
  mixColor: (from: string, to: string, progress: number) => string,
  progressOf: (id: string) => number = () => progress,
) {
  for (const effect of effectTweens()) effect.sample?.(result, from, to, progressOf(effect.id), mixColor);
}
