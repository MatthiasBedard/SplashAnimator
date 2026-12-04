import { expect, it } from 'vitest';
import {
  createMovieStage,
  movieClipEvents,
  type MovieDescriptor,
  type MovieStep,
} from '../packages/scripting/src/movie-clip';

it('keeps listeners on their placement lifetime and bubbles nested click events in order', () => {
  const movie = createMovieStage(movieClipEvents, []);
  const parent: MovieDescriptor = {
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
