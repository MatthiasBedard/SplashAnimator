import { createCollisionQueries } from '../packages/scripting/src/movie-collision';
import { expect, it } from 'vitest';
import {
  createMovieStage,
  movieClipEvents,
  movieEffectDefaults,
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
  const movie = createMovieStage(movieClipEvents, [], movieEffectDefaults);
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
  const movie = createMovieStage(movieClipEvents, [], movieEffectDefaults);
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

it('adds one effect per kind and keeps runtime presence changes local to a placement lifetime', () => {
  const movie = createMovieStage(movieClipEvents, ['multiply'], movieEffectDefaults);
  const step: MovieStep = { clips: [parent], events: [], tick: false, enter: false, frame: 0 };
  movie.step(step, () => {});
  const effects = movie.stage.getMovieClip('menu')!.effects;
  expect(effects.remove('tint')).toBe(false);
  const blur = effects.add('blur') as { x: number; y: number };
  expect(blur).toMatchObject({ x: 4, y: 4 });
  blur.x = 9;
  expect(effects.add('blur')).toBe(blur);
  expect(effects.blur).toBe(blur);
  expect(effects.add('tint')).toMatchObject({ color: '#ffffff', amount: 0.25 });
  expect(effects.add('opacity')).toMatchObject({ value: 1 });
  expect(effects.add('blend')).toMatchObject({ mode: 'multiply' });
  expect(effects.remove('blur')).toBe(true);
  expect(effects.blur).toBeUndefined();
  expect(() => {
    blur.y = 10;
  }).toThrow();
  const next = { ...step, clips: [{ ...parent, appliedEffects: ['blur' as const] }] };
  expect(movie.step(next, () => {})[0].effects?.blur).toBe(false);
  expect(effects.add('blur')).toMatchObject({ x: 4, y: 4 });
  movie.step({ ...step, clips: [] }, () => {});
  expect(() => effects.add('blur')).toThrow();
  movie.step(step, () => {});
  expect(Object.keys(movie.stage.getMovieClip('menu')!.effects)).toEqual([]);
});

it('updates nested stage-space collision after writes, seeks and spatial-index invalidation', () => {
  const queries = createCollisionQueries([
    {
      id: 'child',
      keys: [
        {
          frame: 0,
          shapes: [
            [
              [
                [0, 0],
                [10, 0],
                [0, 10],
              ],
            ],
          ],
        },
        { frame: 1, shapes: [] },
      ],
    },
  ]);
  const movie = createMovieStage(movieClipEvents, [], movieEffectDefaults, queries);
  const child = {
    ...parent,
    token: 'child',
    id: 'child',
    symbolId: 'child',
    name: 'child',
    parentToken: parent.token,
    x: 100,
  };
  const other = {
    ...parent,
    id: 'other',
    token: 'other',
    name: 'other',
    x: 210,
    width: 3,
    height: 3,
  };
  const far = Array.from({ length: 35 }, (_, i) => ({
    ...other,
    name: 'far' + i,
    id: 'f' + i,
    token: 'f' + i,
    x: 2000 + i * 100,
  }));
  movie.step(
    { clips: [parent, child, other, ...far], events: [], frame: 0, tick: false, enter: false },
    () => {},
  );
  const root = movie.stage.getMovieClip('menu')! as ReturnType<typeof movie.stage.getMovieClip> & {
    x: number;
  };
  const target = movie.stage.getMovieClip('other')!;
  const nested = root!.getChildMovieClip('child')!;
  expect(nested.getBounds()).toEqual({ x: 100, y: 0, width: 10, height: 10 });
  expect(nested.hitTestObject()).toBe(false);
  root!.x = 110;
  expect(nested.hitTestPoint(211, 1)).toBe(true);
  expect(nested.hitTestPoint(219, 9)).toBe(false);
  expect(nested.hitTestObject(target)).toBe(true);
  expect(nested.hitTestObject()).toBe(true);
  nested.gotoAndStop(1);
  expect(nested.hitTestObject(target)).toBe(false);
  expect(nested.getBounds().width).toBe(0);
});
