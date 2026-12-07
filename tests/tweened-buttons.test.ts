import { expect, it } from 'vitest';
import { newProject, validateProject, type Project, type Vector } from '../packages/document/src';
import { symbolExposures, symbolInstance } from '../packages/geometry/src/symbols';
import { createGraphicButtonView } from '../packages/animation/src/button-preview';
import { captureLiveMotionStage } from '../packages/animation/src/live-motion-stage';
import { liveTweenRanges } from '../packages/animation/src/placement-exposure';
import { exportHTML } from '../packages/export-web/src';
import { prepareTimelineTween } from '../apps/editor/src/timeline-tween';
import { liveGraphicFixture, createLiveGraphics } from './live-graphics-fixture';

const square: Vector = { id: 'a', kind: 'rectangle', x: 0, y: 0, width: 100, height: 100, rotation: 0,
  fill: '#ff0000', stroke: '#000000', strokeWidth: 0, points: [] };

/** A Flash-style button moving on a live tween from frame 0 to 47, directly or inside a movie clip. */
function tweenedButton(inMovie = false): Project {
  const p = newProject();
  p.fps = 12;
  p.duration = 48;
  p.symbols = [{ id: 'b', name: 'Button', width: 100, height: 100, shapes: [square],
    buttonStates: { up: 0, over: 1, down: 2, hit: 3 },
    timeline: { duration: 4, keys: [1, 2, 3].map(frame => ({ frame, shapes: [{ ...square }] })) } }];
  const instance = { ...symbolInstance(p.symbols[0], 100, 100), id: 'button', instanceName: 'Go' };
  p.layers[0].drawingMode = 'object';
  if (inMovie) {
    p.symbols.push({ id: 'm', name: 'Clip', width: 100, height: 100, defaultPlayback: 'movie', shapes: [instance] });
    const clip = { ...symbolInstance(p.symbols[1], 100, 100), id: 'clip', symbolPlayback: { mode: 'movie' as const, firstFrame: 0 } };
    p.layers[0].keys = [{ frame: 0, shapes: [clip] }, { frame: 47, shapes: [{ ...clip, x: 140 }] }];
    p.layers[0].liveMotionSpans = [{ id: 'move', start: 0, end: 47, ease: 'linear', symbolContinuity: 'movies' }];
  } else {
    p.layers[0].keys = [{ frame: 0, shapes: [instance] }, { frame: 47, shapes: [{ ...instance, x: 140 }] }];
    p.layers[0].liveMotionSpans = [{ id: 'move', start: 0, end: 47, ease: 'linear', symbolContinuity: 'graphics' }];
  }
  return validateProject(p);
}

it('admits a button as the tweened instance itself, as in Flash', () => {
  const { p, span } = liveGraphicFixture();
  p.symbols![0].buttonStates = { up: 0, over: 1, down: 2, hit: 3 };
  expect(() => createLiveGraphics(p, span)).not.toThrow();
  // Convert to motion tween on a button instance creates a live tween.
  const source = tweenedButton();
  delete source.layers[0].liveMotionSpans;
  const tweened = prepareTimelineTween(source, source.layers[0].id,
    { start: 0, end: 47, kind: 'motion', affine: false, createEndpoints: false, ease: 'linear' });
  expect(tweened.layers[0].liveMotionSpans).toMatchObject([{ start: 0, end: 47, symbolContinuity: 'graphics' }]);
});

it('keeps one button identity for every frame of a live tween in the sampled stage', () => {
  const p = tweenedButton(), roots = captureLiveMotionStage(() => ({ project: p, revision: 0 }));
  try {
    const tokens = [0, 5, 6, 46].map(frame => {
      const [button] = createGraphicButtonView(roots.sample(frame).project, liveTweenRanges(p.layers)).sample(frame).buttons;
      expect([button.start, button.end]).toEqual([0, 47]);
      return button.token;
    });
    expect(new Set(tokens).size).toBe(1);
    // Without the tween ranges, each sampled frame is its own exposure.
    expect(createGraphicButtonView(roots.sample(5).project).sample(5).buttons[0].token).not.toBe(tokens[0]);
  } finally {
    roots.dispose();
  }
});

it('exports one button token and exposure for the whole tween, with a Hit pose per frame', () => {
  const html = exportHTML(tweenedButton());
  const data = JSON.parse(html.slice(html.indexOf('const p=') + 8, html.indexOf(',c=document.querySelector')));
  const buttons = data.buttons as { token: string; exposure: { start: number; end: number }; poses: { hit: { x: number }[] } }[];
  // Frames 0-46 are the tween; the end key at 47 starts its own exposure.
  const tween = buttons.filter(button => button.exposure.start === 0);
  expect(tween).toHaveLength(47);
  expect(tween.every(button => button.exposure.end === 47 && button.token === tween[0].token)).toBe(true);
  expect(buttons.filter(button => button.token !== tween[0].token)).toHaveLength(1);
  // Each frame keeps the Hit geometry of its own pose.
  expect(tween[0].poses.hit[0].x).not.toBe(tween.at(-1)!.poses.hit[0].x);
});

it('admits a button inside a tweened movie clip and exports it under one token', () => {
  const source = tweenedButton(true);
  delete source.layers[0].liveMotionSpans;
  const tweened = prepareTimelineTween(source, source.layers[0].id,
    { start: 0, end: 47, kind: 'motion', affine: false, createEndpoints: false, ease: 'linear' });
  expect(tweened.layers[0].liveMotionSpans).toMatchObject([{ start: 0, end: 47 }]);
  const html = exportHTML(tweenedButton(true));
  const data = JSON.parse(html.slice(html.indexOf('const p=') + 8, html.indexOf(',c=document.querySelector')));
  const buttons = data.buttons as { token: string; poses: { hit: { x: number }[] } }[];
  // One button for the clip's whole tween, with the Hit geometry of each pose.
  expect(new Set(buttons.map(button => button.token)).size).toBe(1);
  expect(buttons.length).toBeGreaterThan(1);
  expect(buttons[0].poses.hit[0].x).not.toBe(buttons.at(-1)!.poses.hit[0].x);
});

it('shows a placed button on its Up frame unless a player asks for a state frame', () => {
  const definition = { ...tweenedButton().symbols![0], buttonStates: { up: 1, over: 2, down: 3, hit: 0 } };
  const frameShown = (frame: number, playback?: Vector['symbolPlayback']) =>
    symbolExposures(definition, frame, playback)[0].shapes;
  const up = frameShown(0, { mode: 'single', firstFrame: 1 });
  for (const frame of [0, 1, 2, 5])
    for (const playback of [undefined, { mode: 'loop' as const, firstFrame: 0 }, { mode: 'movie' as const, firstFrame: 2 }])
      expect(frameShown(frame, playback)).toBe(up);
  // Players map a state to its frame with single playback.
  expect(frameShown(0, { mode: 'single', firstFrame: 2 })).toBe(definition.timeline!.keys[1].shapes);
});
