import { describe, expect, it } from 'vitest';
import { evaluatedMotionProgress, validateMotionEase, cloneMotionEase, type CurveMotionEase, type MotionEase } from '../packages/document/src/motion-ease';
import { MOTION_EASE_TEMPLATES, motionEaseCurvePoints, motionEaseTemplate, motionEaseTemplateOf } from '../packages/document/src/motion-ease-presets';
import { splitSimpleMotionEase } from '../packages/animation/src/motion-split';

const reference: Record<string, (t: number) => number> = {
  'sine-in': t => 1 - Math.cos(t * Math.PI / 2),
  'cubic-out': t => 1 - (1 - t) ** 3,
  'elastic-out': t => 2 ** (-10 * t) * Math.sin((t * 10 - 0.75) * (2 * Math.PI / 3)) + 1,
  'back-out': t => 1 + 2.70158 * (t - 1) ** 3 + 1.70158 * (t - 1) ** 2,
  'bounce-out': t => {
    const n = 7.5625, d = 2.75;
    if (t < 1 / d) return n * t * t;
    if (t < 2 / d) return n * (t -= 1.5 / d) * t + 0.75;
    if (t < 2.5 / d) return n * (t -= 2.25 / d) * t + 0.9375;
    return n * (t -= 2.625 / d) * t + 0.984375;
  },
};

describe('timeline easing curves', () => {
  it('every template is a valid ease that starts at 0 and ends at 1', () => {
    for (const { id } of MOTION_EASE_TEMPLATES) {
      const ease = motionEaseTemplate(id);
      expect(() => validateMotionEase(ease), id).not.toThrow();
      expect(evaluatedMotionProgress(0, ease)).toBe(0);
      expect(evaluatedMotionProgress(1, ease)).toBe(1);
      expect(motionEaseTemplateOf(ease)).toBe(id);
    }
  });

  it('fitted templates follow their reference functions', () => {
    for (const [id, f] of Object.entries(reference)) {
      const ease = motionEaseTemplate(id as never);
      for (let i = 1; i < 100; i++) expect(Math.abs(evaluatedMotionProgress(i / 100, ease) - f(i / 100)), `${id} at ${i}%`).toBeLessThan(0.02);
    }
  });

  it('editable knots of the simple easings reproduce them', () => {
    for (const ease of ['linear', 'in', 'out', 'in-out', { kind: 'cubic', x1: 0.3, y1: 0.1, x2: 0.4, y2: 1 }] as MotionEase[]) {
      const curve: CurveMotionEase = { kind: 'curve', points: motionEaseCurvePoints(ease) };
      validateMotionEase(curve);
      for (let i = 1; i < 20; i++)
        expect(evaluatedMotionProgress(i / 20, curve)).toBeCloseTo(evaluatedMotionProgress(i / 20, ease), 6);
    }
  });

  it('refuses a split whose half cannot be renormalized', () => {
    // After 30% Back out still overshoots by twice the remaining progress.
    expect(() => splitSimpleMotionEase(motionEaseTemplate('back-out'), 0.3)).toThrow(/split/);
  });

  it('rejects malformed curves', () => {
    const good = motionEaseTemplate('back-out') as CurveMotionEase;
    const bad = (change: (c: CurveMotionEase) => void) => { const c = cloneMotionEase(good) as CurveMotionEase; delete c.preset; change(c); return c; };
    expect(() => validateMotionEase(bad(c => { c.points[0].y = 0.1; }))).toThrow();
    expect(() => validateMotionEase(bad(c => { c.points.at(-1)!.x = 0.9; }))).toThrow();
    expect(() => validateMotionEase(bad(c => { c.points[1].x = 0; }))).toThrow();
    expect(() => validateMotionEase(bad(c => { c.points[1].y = 5; }))).toThrow();
    expect(() => validateMotionEase(bad(c => { c.points[0].ox = 2; }))).toThrow();
    expect(() => validateMotionEase(bad(c => { (c.points[1] as Record<string, number>).extra = 1; }))).toThrow();
    expect(() => validateMotionEase(bad(c => { (c as Record<string, unknown>).preset = 'wobble'; }))).toThrow();
  });

  it('splits a curve into halves that replay the original timing', () => {
    const cases = [['back-out', [0.5, 0.7]], ['bounce-out', [0.3]], ['sine-in-out', [0.3, 0.5, 0.7]]] as const;
    for (const [id, fractions] of cases) {
      const ease = motionEaseTemplate(id);
      for (const fraction of fractions) {
        const at = evaluatedMotionProgress(fraction, ease);
        const [left, right] = splitSimpleMotionEase(ease, fraction);
        for (let i = 1; i < 10; i++) {
          const t = i / 10;
          expect(at * evaluatedMotionProgress(t, left)).toBeCloseTo(evaluatedMotionProgress(t * fraction, ease), 4);
          expect(at + (1 - at) * evaluatedMotionProgress(t, right)).toBeCloseTo(evaluatedMotionProgress(fraction + t * (1 - fraction), ease), 4);
        }
      }
    }
  });
});
