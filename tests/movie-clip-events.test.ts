import { expect, it } from 'vitest';
import {
  createMovieStage,
  movieClipEvents,
  type MovieDescriptor,
  type MovieStep,
} from '../packages/scripting/src/movie-clip';

const parent: MovieDescriptor = {
  appliedEffects: [],
  token: 'a',
  id: 'a',
  name: 'menu',
  symbolId: 'menu',
  layerId: 'layer',
  currentFrame: 0,
  totalFrames: 5,
  mouseChildren: true,
  buttonMode: false,
  useHandCursor: true,
  visible: true,
  alpha: 1,
  mouseEnabled: true,
  x: 0,
  y: 0,
  width: 40,
  height: 20,
  scaleX: 1,
  scaleY: 1,
  pivotX: 0,
  pivotY: 0,
  rotation: 0,
  tintColor: '#ffffff',
  tintAmount: 0,
  blendMode: 'normal',
  blurX: 0,
  blurY: 0,
};

it('keeps listeners on their placement lifetime and bubbles nested click events in order', () => {
  const movie = createMovieStage(movieClipEvents, []);
  const child = {
    ...parent,
    token: 'a/b',
    id: 'a/b',
    name: 'start',
    parentToken: 'a',
    labels: [{ name: 'over', frame: 2 }],
  };
  const step: MovieStep = {
    clips: [parent, child],
    events: [],
    frame: 0,
    enter: true,
    tick: false,
  };
  const calls: string[] = [];
  function setup() {
    const menu = movie.stage.getMovieClip('menu')!,
      start = menu.getChildMovieClip('start')!;
    expect(movie.stage.getMovieClip('start')).toBeUndefined();
    start.addEventListener('click', () => {
      calls.push('start');
      start.gotoAndStop('over');
    });
    menu.addEventListener('click', () => calls.push('menu'));
    start.addEventListener('removedFromStage', () => calls.push('removed'));
  }
  movie.step(step, setup);
  movie.step(step, setup);
  const changes = movie.step(
    { ...step, enter: false, events: [{ type: 'click', token: child.token }] },
    () => {},
  );
  expect(calls).toEqual(['start', 'menu']);
  expect(changes).toMatchObject([{ token: child.token, frame: 2 }]);
  movie.step({ ...step, enter: false, clips: [parent] }, () => {});
  movie.step({ ...step, enter: false, events: [{ type: 'click', token: child.token }] }, () => {});
  expect(calls).toEqual(['start', 'menu', 'removed', 'menu']);
});

it('exposes only applied effects and drops script overrides when a key removes the effect', () => {
  const movie = createMovieStage(movieClipEvents, []);
  const step: MovieStep = {
    clips: [{ ...parent, appliedEffects: ['blur', 'opacity'], hiddenEffects: ['blur'] }],
    events: [],
    frame: 0,
    enter: false,
    tick: false,
  };
  movie.step(step, () => {});
  const clip = movie.stage.getMovieClip('menu')!;
  expect(Object.keys(clip.effects)).toEqual(['blur', 'opacity']);
  for (const key of ['alpha', 'blurX', 'blurY', 'tintColor', 'tintAmount', 'blendMode'])
    expect(key in clip).toBe(false);
  const blur = clip.effects.blur as { x: number; y: number };
  const edited = movie.step(step, () => {
    blur.x = 7;
    blur.y = 2;
  });
  expect(edited[0].values).toEqual({ blurX: 7, blurY: 2 });
  const removed = movie.step({ ...step, clips: [parent] }, () => {});
  expect(removed).toEqual([]);
  expect(Object.keys(clip.effects)).toEqual([]);
  expect(() => {
    blur.x = 12;
  }).toThrow('no longer applied');
  movie.step(step, () => {});
  expect(clip.effects.blur).toMatchObject({ x: 0, y: 0 });
});
