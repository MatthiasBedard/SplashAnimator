import { expect, it, vi } from 'vitest';

// Frame bodies are compiled in a browser worker; these tests only need their frame table.
vi.mock('../packages/scripting/src/compile-program', () => ({
  compileScriptProgram: async (config: { duration: number }, sources: { frame: number; source: string }[]) =>
    ({ diagnostics: [], program: { config, frames: sources.map(({ frame, source }) => ({ frame, source })) } }),
}));
import { newProject, type Project, type SymbolDefinition, type Vector } from '../packages/document/src';
import { captureStagePlacements, createInstanceLookup } from '../packages/scripting/src/stage-placements';
import { applyStagePresentation, createStageTransforms, placementTransformsKey, readPlacementTransforms } from '../packages/scripting/src/stage-transform';
import { applyStageVisibility, captureArtworkVisibility, createStageVisibility, hiddenPlacementKeys, hiddenPlacementsKey } from '../packages/scripting/src/stage-visibility';
import { prepareNestedGraphics } from '../packages/scripting/src/nested-graphics';
import { exportScriptReplayHTML } from '../packages/export-web/src';
import type { ScriptState } from '../packages/scripting/src/timeline';

const rect: Vector = { kind: 'rectangle', id: 'paint', x: 0, y: 0, width: 10, height: 10, rotation: 0, fill: '#ffffff', stroke: '#000000', strokeWidth: 0, points: [] };
const actor: Vector = { ...rect, kind: 'symbol', id: 'actor', symbolId: 'graphic', instanceName: 'Actor' };

function tweened(kind: 'live' | 'remembered') {
  const p = newProject();
  p.duration = 8;
  p.symbols = [{ id: 'graphic', name: 'Graphic', width: 10, height: 10, shapes: [rect] }];
  const layer = p.layers[0];
  if (kind === 'live') {
    layer.keys = [{ frame: 0, shapes: [actor] }, { frame: 4, shapes: [{ ...actor, x: 40 }] }];
    layer.liveMotionSpans = [{ id: 'move', start: 0, end: 4, ease: 'linear', symbolContinuity: 'graphics' }];
  } else {
    layer.keys = [0, 1, 2, 3, 4].map(frame => ({ frame, shapes: [{ ...actor, x: frame * 10 }] }));
    layer.motionSpans = [{ id: 'move', start: 0, end: 4, ease: 'linear', baseline: '' } as never];
  }
  return p;
}

for (const kind of ['live', 'remembered'] as const) {
  it(`keeps one ${kind}-tweened instance scriptable for the whole tween, as in Flash`, async () => {
    const p = tweened(kind), original = structuredClone(p);
    const table = (await captureStagePlacements(p.layers, p))!;
    const lookup = (frame: number) => createInstanceLookup(table.at(frame))('Actor');
    const key = lookup(0)!.visibilityKey;
    expect(key).toBeDefined();
    for (const frame of [1, 2, 3]) expect(lookup(frame)?.visibilityKey).toBe(key);
    expect(lookup(4)?.visibilityKey).not.toBe(key);
    // Hiding the instance mid-tween hides every frame of the tween and not the next key.
    const state: ScriptState = {};
    createStageVisibility(createInstanceLookup(table.at(2)), state, hiddenPlacementsKey, hiddenPlacementKeys).setVisible('Actor', false);
    expect(captureArtworkVisibility(p)(hiddenPlacementKeys(state[hiddenPlacementsKey]))).toMatchObject({ buttons: [] });
    const hidden = applyStageVisibility(p, state);
    expect(hidden.layers[0].liveMotionSpans).toBeUndefined();
    const opacity = (project: Project, frame: number) => project.layers[0].keys.find(item => item.frame === frame)!.shapes[0].opacity;
    for (const frame of [0, 1, 2, 3]) expect(opacity(hidden, frame)).toBe(0);
    expect(opacity(hidden, 4)).toBeUndefined();
    // A script transform takes over the instance for the rest of its tween.
    const moved: ScriptState = {};
    createStageTransforms(createInstanceLookup(table.at(1)), moved, placementTransformsKey, readPlacementTransforms)
      .setTransform('Actor', { x: 70, y: 5, rotation: 0 });
    const presented = applyStagePresentation(p, moved);
    const at = (frame: number) => presented.layers[0].keys.find(item => item.frame === frame)!.shapes[0];
    for (const frame of [0, 1, 2, 3]) expect(at(frame)).toMatchObject({ x: 70, y: 5 });
    expect(at(4).x).toBe(40);
    expect(p).toEqual(original);
    // Replayed presentations resolve the same owner in exported playback.
    const html = exportScriptReplayHTML(p, [{ frame: 0, tick: 0 }, { frame: 1, tick: 1, hiddenGraphics: hiddenPlacementKeys(state[hiddenPlacementsKey]) }]);
    expect(html).toContain('"visibilityOwner":0');
    const transforms = readPlacementTransforms(moved[placementTransformsKey]);
    expect(() => exportScriptReplayHTML(p, [{ frame: 0, tick: 0 }, { frame: 2, tick: 1, placementTransforms: transforms }])).not.toThrow();
  });
}

it('runs a placed symbol’s frame scripts on a tweened layer with one continuous clock', async () => {
  for (const kind of ['live', 'remembered'] as const) {
    const p = tweened(kind);
    p.symbols![0].timeline = { duration: 8, keys: [], frameScripts: [{ frame: 7, source: 'export default function frame() {}' }] };
    const nested = await prepareNestedGraphics(p, 24, 1, {});
    let items = await nested.advance([], 0, 0);
    for (let frame = 1; frame < 4; frame++) {
      const next = await nested.advance(items.nestedGraphics, frame, frame);
      expect(next.nestedGraphics.map(item => [item.shapeId, item.frame])).toEqual([['actor', frame]]);
      expect(next.nestedGraphics[0].key).toBe(items.nestedGraphics[0].key);
      items = next;
    }
  }
});

it('lists named children on a tweened symbol layer once per tween, like the main timeline', async () => {
  const child: Vector = { ...actor, id: 'hand', instanceName: 'Hand', symbolId: 'graphic' };
  const panel: SymbolDefinition = { id: 'panel', name: 'Panel', width: 10, height: 10, shapes: [], timeline: {
    duration: 6, keys: [], layers: [{ id: 'arm', name: 'Arm', visible: true, locked: false,
      keys: [0, 1, 2, 3].map(frame => ({ frame, shapes: [{ ...child, x: frame }] })),
      liveMotionSpans: [{ id: 'swing', start: 0, end: 3, ease: 'linear' }] }] } };
  const p = newProject();
  p.duration = 6;
  p.symbols = [{ id: 'graphic', name: 'Graphic', width: 10, height: 10, shapes: [rect] }, panel];
  p.layers[0].keys = [{ frame: 0, shapes: [{ ...actor, id: 'parent', instanceName: 'Parent', symbolId: 'panel' }] }];
  const table = (await captureStagePlacements(p.layers, p))!;
  const lookup = (frame: number) => createInstanceLookup(table.at(frame))('Hand', undefined, 'Parent');
  for (const frame of [0, 1, 2]) expect(lookup(frame)?.id).toBe('parent/arm/hand');
  // The parent on a tweened root layer keeps its children too.
  p.layers[0].keys.push({ frame: 4, shapes: [{ ...actor, id: 'parent', instanceName: 'Parent', symbolId: 'panel', x: 30 }] });
  p.layers[0].liveMotionSpans = [{ id: 'move', start: 0, end: 4, ease: 'linear', symbolContinuity: 'graphics' }];
  const moving = (await captureStagePlacements(p.layers, p))!;
  expect(createInstanceLookup(moving.at(2))('Hand', undefined, 'Parent')?.id).toBe('parent/arm/hand');
});
