import { describe, expect, it } from 'vitest';
import { newProject, validateProject, type Project } from '../packages/document/src';
import { motionEaseTemplate } from '../packages/document/src/motion-ease-presets';
import { validateMotionEase, type CurveMotionEase } from '../packages/document/src/motion-ease';
import { createLiveMotionSpanSampler, prepareUpdateLiveMotionSpans } from '../packages/animation/src/live-motion';
import { layoutTimelineRows, timelineLanes, timelineRowAt, effectSpanValues } from '../apps/editor/src/timeline-lanes';
import { moveCurveHandle, moveCurvePoint, removeCurvePoint } from '../apps/editor/src/curve-lane-edit';

const art = { id: 'rect', kind: 'rectangle' as const, x: 0, y: 0, width: 20, height: 20, rotation: 0,
  fill: '#ff0000', stroke: '#000000', strokeWidth: 0, points: [] };
function blurTween(): Project {
  const p = newProject();
  p.duration = 12;
  p.symbols = [{ id: 'graphic', name: 'Graphic', width: 20, height: 20, shapes: [art] }];
  const actor = { ...art, id: 'actor', kind: 'symbol' as const, symbolId: 'graphic' };
  p.layers[0].keys = [{ frame: 0, shapes: [{ ...actor, instanceBlur: 2 }] }, { frame: 10, shapes: [{ ...actor, instanceBlur: 20 }] }];
  p.layers[0].liveMotionSpans = [{ id: 'move', start: 0, end: 10, ease: 'linear', symbolContinuity: 'graphics' }];
  return p;
}

describe('timeline lane layout', () => {
  const rows = ['a', 'b', 'c', 'd'].map(id => ({ id }));
  const lanes = () => [{ key: 'tween', kind: 'tween' as const, label: 'Tween easing' }];
  it('matches the fixed row grid when nothing is expanded', () => {
    const layout = layoutTimelineRows(rows, 0, 25 + 28 * 3 + 5, lanes, new Set(), () => 72);
    expect(layout.rows.map(box => box.top)).toEqual([25, 53, 81]);
    expect(layout.layerMax).toBe(1);
  });
  it('pushes later rows below an expanded layer and maps lane clicks to nothing', () => {
    const layout = layoutTimelineRows(rows, 0, 400, lanes, new Set(['a']), () => 60);
    expect(layout.rows.map(box => box.top)).toEqual([25, 113, 141, 169]);
    expect(layout.rows[0].lanes).toEqual([{ lane: lanes()[0], top: 53, height: 60 }]);
    const tops = layout.rows.map(box => box.top), bottoms = [113, 141, 169, 197];
    expect(timelineRowAt(tops, bottoms, 30)).toBe(0);
    expect(timelineRowAt(tops, bottoms, 80)).toBe(-1);
    expect(timelineRowAt(tops, bottoms, 80, 'owner')).toBe(0);
    expect(timelineRowAt(tops, bottoms, 120)).toBe(1);
    expect(timelineRowAt(tops, bottoms, 10)).toBe(-1);
  });
  it('lets the last rows scroll into view when lanes are tall', () => {
    const layout = layoutTimelineRows(rows, 0, 200, lanes, new Set(['d']), () => 150);
    expect(layout.layerMax).toBe(3);
  });
});

describe('timeline lanes offered for a layer', () => {
  it('lists tween, sound and changing effects', () => {
    const p = blurTween();
    p.assets.push({ id: 'beep', path: 'assets/audio/beep.wav', audio: { name: 'beep.wav', format: 'pcm16-wav', sampleRate: 8000, channels: 2, frames: 8000 } });
    p.audioClips = [{ id: 'c', assetId: 'beep', layerId: p.layers[0].id, startFrame: 0, offsetSamples: 0, gain: 1 }];
    expect(timelineLanes(p, p.layers[0]).map(lane => lane.key)).toEqual(['tween', 'volume', 'effect:blur']);
    p.audioClips[0].leftVolumeEnvelope = [{ sample: 0, gain: 1 }];
    expect(timelineLanes(p, p.layers[0]).map(lane => lane.key)).toEqual(['tween', 'volume-left', 'volume-right', 'effect:blur']);
    expect(effectSpanValues(p.layers[0], p.layers[0].liveMotionSpans![0], 'blur')).toMatchObject({ from: [{ label: 'Blur', value: 2 }], to: [{ label: 'Blur', value: 20 }] });
    expect(timelineLanes(newProject(), newProject().layers[0])).toEqual([]);
  });
});

describe('curve lane edits keep saved curves valid', () => {
  const base = (motionEaseTemplate('back-out') as CurveMotionEase).points;
  const valid = (points: CurveMotionEase['points']) => validateMotionEase({ kind: 'curve', points });
  it('clamps moved points between neighbors and keeps the ends fixed', () => {
    valid(moveCurvePoint(base, 1, 5, 9));
    valid(moveCurvePoint(base, 1, -3, -9));
    expect(moveCurvePoint(base, 0, 0.5, 0.5)[0]).toEqual(base[0]);
  });
  it('mirrors the opposite handle unless broken', () => {
    const smooth = moveCurveHandle(base, 1, 'out', 0.1, 0.2);
    valid(smooth);
    const p = smooth[1];
    expect(p.ix / p.iy).toBeCloseTo(p.ox / p.oy, 6);
    const broken = moveCurveHandle(base, 1, 'out', 0.1, 0.2, true);
    expect(broken[1].ix).toBe(base[1].ix);
    valid(moveCurveHandle(base, 1, 'in', -5, 5));
  });
  it('removes interior points only', () => {
    expect(removeCurvePoint(base, 1)).toHaveLength(base.length - 1);
    valid(removeCurvePoint(base, 1));
    expect(removeCurvePoint(base, 0)).toHaveLength(base.length);
  });
});

describe('effect timing from the lanes', () => {
  it('samples blur on its own curve while position keeps the main ease', () => {
    const p = blurTween();
    validateProject(structuredClone(p));
    const updated = prepareUpdateLiveMotionSpans(p, [{ layerId: p.layers[0].id, spanId: 'move', changes: { effectEases: { blur: motionEaseTemplate('expo-in') } } }]);
    validateProject(structuredClone(updated));
    const span = updated.layers[0].liveMotionSpans![0];
    expect(span.effectEases?.blur).toMatchObject({ kind: 'curve', preset: 'expo-in' });
    const sampler = createLiveMotionSpanSampler(updated, updated.layers[0].id, span);
    try {
      const blur = sampler.sample(5)[0].instanceBlur as number;
      expect(blur).toBeLessThan(4); // expo-in barely moves by halfway; linear would be 11
    } finally { sampler.dispose(); }
  });
  it('accepts a timeline curve on the main ease through tween updates', () => {
    const p = blurTween();
    const updated = prepareUpdateLiveMotionSpans(p, [{ layerId: p.layers[0].id, spanId: 'move', changes: { ease: motionEaseTemplate('bounce-out'), opacityEase: motionEaseTemplate('sine-in') } }]);
    validateProject(structuredClone(updated));
    expect(updated.layers[0].liveMotionSpans![0].ease).toMatchObject({ kind: 'curve', preset: 'bounce-out' });
  });
});

describe('plugin effects use the same lane and timing path', () => {
  it('gives a registered effect a lane and samples it on its own curve', async () => {
    const { registerEffectTween, mixEffectChannel } = await import('../packages/animation/src/effect-tweens');
    type Glow = { glow?: number };
    const off = registerEffectTween({
      id: 'test.glow', label: 'Glow',
      channels: s => (s as Glow).glow === undefined ? undefined : [{ label: 'Glow', value: (s as Glow).glow!, min: 0 }],
      sample(result, from, to, t) { (result as Glow).glow = mixEffectChannel((from as Glow).glow ?? 0, (to as Glow).glow ?? 0, t, 0); },
    });
    try {
      const p = blurTween();
      (p.layers[0].keys[0].shapes[0] as Glow).glow = 0;
      (p.layers[0].keys[1].shapes[0] as Glow).glow = 10;
      const span = p.layers[0].liveMotionSpans![0];
      expect(timelineLanes(p, p.layers[0]).map(lane => lane.key)).toContain('effect:test.glow');
      const { sampleSymbolEffects } = await import('../packages/animation/src/motion-symbol-effects');
      const from = p.layers[0].keys[0].shapes[0], to = p.layers[0].keys[1].shapes[0];
      const result = { ...from };
      sampleSymbolEffects(result, from, to, 0.5, a => a, id => id === 'test.glow' ? 0.2 : 0.5);
      expect((result as Glow).glow).toBeCloseTo(2);
      expect(result.instanceBlur).toBe(11);
      const clean = blurTween(); // an unknown id is saved and kept even before its plugin loads
      validateProject(structuredClone(prepareUpdateLiveMotionSpans(clean, [{ layerId: clean.layers[0].id, spanId: span.id,
        changes: { effectEases: { 'test.glow': motionEaseTemplate('sine-in') } } }])));
    } finally { off(); }
  });
});
