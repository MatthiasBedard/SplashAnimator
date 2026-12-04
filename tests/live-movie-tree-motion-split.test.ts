import { expect, it, vi } from 'vitest';
import {
  equivalent,
  projectWith,
  rendered,
  sharedMovieSplitCases,
} from './live-movie-split-cases';
import {
  liveTreeFixture as originalMovieFixture,
  createLiveMovieTrees as createLiveMovies,
} from './live-tree-edit-fixture';
import { splitLiveMovieMotionLayer as movieSplit } from '../packages/animation/src/live-movie-motion-split';
import {
  liveMovieFixture as pureMovieFixture,
  createLiveMovies as createPureMovies,
} from './live-movies-fixture';
import { splitLiveMovieTreeMotionLayer as split } from '../packages/animation/src/live-movie-tree-motion-split';
import { splitLiveMotionLayer as rootSplit } from '../packages/animation/src/live-motion-split';
import { splitLiveGroupMotionLayer as groupSplit } from '../packages/animation/src/live-group-motion-split';
import { prepareLiveMotionFrameCapture } from '../packages/animation/src/live-motion-presentation';
import { evaluate } from '../packages/animation/src';
import { captureMoviePoseClock } from '../packages/animation/src/movie-pose-clock';
import { compileMovieClockPlan } from '../packages/animation/src/movie-clock-plan';
import * as clockPlans from '../packages/animation/src/movie-clock-plan';
import { mapPoint, matrix } from '../packages/geometry/src/affine';
import { symbolInstance } from '../packages/geometry/src/symbols';
import {
  validateProject,
  MAX_SYMBOL_ARTWORK,
  type Project,
  type Layer,
} from '../packages/document/src';
function liveMovieFixture(mode = 'one', basis = 'plain') {
  const value = originalMovieFixture(mode === 'zero' ? 0 : mode === 'clamped' ? 9998 : 1, basis);
  return { ...value, definition: value.p.symbols![1] };
}
function fixture(mode = 'one', basis = 'plain') {
  const { p, span } = liveMovieFixture(mode, basis);
  return createLiveMovies(p, span);
}
function operation(p: Project, at = 6, id = 'right') {
  return split(p, p.layers[0], p.layers[0].liveMotionSpans![0], at, id);
}
it('splits keyed movie placement intervals while retaining nested movie ages', async () => {
  const p = fixture(), span = p.layers[0].liveMotionSpans![0];
  Object.assign(span, {
    xKeys:[{offset:4,value:84}], xKeyEases:[{kind:'cubic',x1:0,y1:1,x2:1,y2:1},'out'],
    rotationKeys:[{offset:4,value:480}], rotation:{direction:'clockwise',turns:2},
    opacityKeys:[{offset:4,value:0.25}], scaleXKeys:[{offset:4,value:2}],
    scaleYKeys:[{offset:4,value:1.5}], shearKeys:[{offset:4,value:0.5}],
    options:{affine:true}
  });
  const source = structuredClone(p);
  for (const at of [4,6,8]) {
    const layer = operation(p,at);
    const shape = layer.keys.find(k=>k.frame===at)!.shapes[0];
    expect(shape.symbolPlayback).toEqual({mode:'movie',firstFrame:1});
    expect(shape.x).toBe(at===4?76:at===6?84:96);
    await equivalent(p, projectWith(p,layer));
  }
  expect(p).toEqual(source);
  span.path = {startX:0,startY:0,endX:0,endY:0};
  expect(()=>operation(p)).toThrow();
});

for (const mode of ['zero', 'one', 'clamped'])
  for (const basis of ['plain', 'affine', 'reflected'])
    for (const at of [4, 6, 8])
      it(`restricts ${mode}/${basis} movies at ${at} without moving clocks or world artwork`, async () => {
        const p = fixture(mode, basis),
          before = structuredClone(p),
          layer = operation(p, at),
          out = projectWith(p, layer);
        validateProject(out);
        expect(p).toEqual(before);
        expect(layer.keys.map((k) => k.frame)).toEqual([0, 2, at, 10, 12]);
        expect(
          layer.liveMotionSpans!.map((s) => [s.id, s.start, s.end, s.symbolContinuity]),
        ).toEqual([
          ['live', 2, at, 'movie-trees'],
          ['right', at, 10, 'movie-trees'],
        ]);
        for (const k of before.layers[0].keys)
          expect(layer.keys.find((x) => x.frame === k.frame)).toEqual(k);
        await equivalent(p, out);
        await equivalent(p, JSON.parse(JSON.stringify(out)));
        // Independent oracle, not a comparison only against the original sampler.
        const pose = (await rendered(out, 6))[0],
          clock = (1 + 4) % 3,
          b = basis === 'plain' ? [1, 0, 0, 1] : [basis === 'reflected' ? -2 : 2, 0.25, 0.5, 3],
          u = b[0] * (clock * 10 + 1) + b[2],
          v = b[1] * (clock * 10 + 1) + b[3],
          point = mapPoint(matrix(pose), { x: 1, y: 1 });
        expect(point.x).toBeCloseTo(60 + (u - v) / Math.SQRT2, 9);
        expect(point.y).toBeCloseTo(50 + (u + v) / Math.SQRT2, 9);
        layer.keys[1].shapes[0].x++;
        layer.liveMotionSpans![0].ease = 'out';
        expect(p).toEqual(before);
      });
for (const ease of ['in', 'out', 'in-out'] as const)
  for (const at of [4, 8])
    it(`restricts ${ease} movie geometry independently from clocks at ${at}`, async () => {
      const p = fixture();
      p.layers[0].liveMotionSpans![0].ease = ease;
      if (ease === 'in-out') {
        const before = structuredClone(p);
        expect(() => operation(p, at)).toThrow(/midpoint/);
        expect(p).toEqual(before);
      } else await equivalent(p, projectWith(p, operation(p, at)));
    });
for (const holes of [false, true])
  it(`preserves nested pure graphic exposure/reentry ${holes}`, async () => {
    const { p, span, definition } = liveMovieFixture(),
      child = {
        ...symbolInstance(definition, 0, 0),
        id: 'child',
        symbolPlayback: { mode: 'once' as const, firstFrame: 2 },
      },
      wrapper = {
        id: 'wrapper',
        name: 'Wrapper',
        width: 60,
        height: 10,
        shapes: [child],
        timeline: {
          duration: 3,
          keys: holes
            ? [
                { frame: 1, shapes: [] },
                { frame: 2, shapes: [structuredClone(child)] },
              ]
            : [],
        },
      };
    p.symbols!.push(wrapper);
    for (const key of p.layers[0].keys) for (const s of key.shapes) s.symbolId = 'wrapper';
    p.layers[0].keys[2].shapes[0].symbolPlayback!.firstFrame = 1;
    const source = createLiveMovies(p, span);
    const out = projectWith(source, operation(source, 4));
    await equivalent(source, out);
    for (let frame = 2; frame < 12; frame++) {
      const phase = (1 + frame - 2) % 3,
        shapes = await rendered(out, frame);
      if (holes && phase === 1) {
        expect(shapes).toEqual([]);
        continue;
      }
      const clock = 2,
        t = Math.min((frame - 2) / 8, 1),
        angle = (t * Math.PI) / 2,
        point = mapPoint(matrix(shapes[0]), { x: 1, y: 1 }),
        x = clock * 10 + 1;
      expect(point.x).toBeCloseTo(20 + 80 * t + Math.cos(angle) * x - Math.sin(angle), 9);
      expect(point.y).toBeCloseTo(30 + 40 * t + Math.sin(angle) * x + Math.cos(angle), 9);
    }
  });
it('keeps root/group split default scopes separate', () => {
  const p = fixture(),
    layer = p.layers[0],
    span = layer.liveMotionSpans![0];
  expect(() => rootSplit(p, layer, span, 6, 'right')).toThrow(/graphic/);
  expect(() => groupSplit(p, layer, span, 6, 'right')).toThrow(/group/);
  expect(() => movieSplit(p, layer, span, 6, 'right')).toThrow();
  const plain = pureMovieFixture(),
    pure = createPureMovies(plain.p, plain.span);
  expect(() => operation(pure)).toThrow();
});
for (const field of ['get', 'prototype', 'NaN', 'Infinity'])
  it(`rejects raw library ${field} before transport`, () => {
    const p = fixture();
    let reads = 0;
    if (field === 'get')
      Object.defineProperty(p.symbols![0].timeline, 'duration', {
        enumerable: true,
        get() {
          reads++;
          return 5;
        },
      });
    if (field === 'prototype')
      Object.setPrototypeOf(p.symbols![0], {
        get unknown() {
          reads++;
          return 1;
        },
      });
    if (field === 'NaN') p.symbols![0].shapes[0].x = NaN;
    if (field === 'Infinity') p.symbols![0].shapes[0].x = Infinity;
    expect(() => operation(p)).toThrow();
    expect(reads).toBe(0);
  });
for (const hook of ['source', 'output', 'candidate'])
  it(`rejects actual late ${hook} changes and preserves separate source edits`, () => {
    const p = fixture(),
      before = structuredClone(p),
      clone = structuredClone;
    let hit = false;
    vi.stubGlobal('structuredClone', (v: unknown) => {
      const out = clone(v),
        q = v as Layer;
      if (!hit && q?.liveMotionSpans?.length === 2 && q.liveMotionSpans[1].id === 'right') {
        hit = true;
        if (hook === 'source') p.symbols![0].name = 'Separate source edit';
        if (hook === 'output') (out as Layer).keys[2].shapes[0].x++;
        if (hook === 'candidate') q.keys[2].shapes[0].x++;
      }
      return out;
    });
    try {
      expect(() => operation(p)).toThrow();
      expect(hit).toBe(true);
      if (hook === 'source') before.symbols![0].name = 'Separate source edit';
      expect(p).toEqual(before);
    } finally {
      vi.unstubAllGlobals();
    }
  });
it('admits the original aggregate library capacity and rejects overflow without per-frame duplication', () => {
  const { p, span, definition } = liveMovieFixture(),
    art = definition.shapes[0];
  definition.shapes = Array.from({ length: MAX_SYMBOL_ARTWORK - 3 }, (_, i) => ({
    ...art,
    id: 'art' + i,
    points: [],
  }));
  const source = createLiveMovies(p, span),
    layer = operation(source);
  expect(layer.keys.map((k) => k.frame)).toEqual([0, 2, 6, 10, 12]);
  source.symbols![0].shapes.push({ ...art, id: 'overflow' });
  expect(() => operation(source)).toThrow(/budget/);
}, 480_000);

for (const scale of [1e-4, 1e4])
  it(`preserves relative movie geometry scale ${scale}`, async () => {
    const p = fixture();
    for (const key of p.layers[0].keys)
      for (const shape of key.shapes) {
        shape.x *= scale;
        shape.y *= scale;
        shape.transform = [scale, 0, 0, scale];
      }
    const layer = operation(p, 4),
      out = projectWith(p, layer);
    await equivalent(p, out);
    const shape = (await rendered(out, 6))[0],
      point = mapPoint(matrix(shape), { x: 1, y: 1 });
    for (const [actual, expected] of [
      [point.x, (60 + 20 / Math.SQRT2) * scale],
      [point.y, (50 + 22 / Math.SQRT2) * scale],
    ])
      expect(Math.abs(actual - expected)).toBeLessThanOrEqual(
        32 * Number.EPSILON * Math.max(1, Math.abs(expected)),
      );
  });
for (const direction of ['clockwise', 'counterclockwise'] as const)
  it(`restricts directed movie ${direction} turns`, async () => {
    const p = fixture();
    p.layers[0].liveMotionSpans![0].rotation = { direction, turns: 1 };
    await equivalent(p, projectWith(p, operation(p)));
  });
it('preserves pre-span births, paused movie age, blanks/reentry and exact loop origins independently', async () => {
  const p = fixture();
  p.fps = 10;
  p.layers[0].keys.splice(1, 0, { frame: 1, shapes: structuredClone(p.layers[0].keys[1].shapes) });
  const before = structuredClone(p),
    out = projectWith(p, operation(p)),
    clock = captureMoviePoseClock(() => ({ project: p, revision: 0 }));
  let born: number | undefined,
    previous = -1;
  for (let tick = 0; tick < 42; tick++) {
    const position = tick <= 18 ? tick : tick <= 21 ? 18 : tick - 3,
      frame = position % 14;
    if (frame === 1 && position !== previous) born = tick;
    const view = await prepareLiveMotionFrameCapture(() => ({ project: out, revision: 0 }), frame),
      time = clock.sample(clock.capture(view), frame, tick / 10, position);
    if (frame >= 1 && frame < 12) {
      expect(time.frames).toEqual({
        'track/instance/graphic': tick - born!,
        'track/instance/nested/leaf': tick - born!,
      });
      expect(time.origins).toEqual({
        'track/instance/graphic': born! / 10,
        'track/instance/nested/leaf': born! / 10,
      });
    } else {
      expect(time.frames).toEqual({});
      expect(time.origins).toEqual({});
    }
    previous = position;
  }
  expect(p).toEqual(before);
  expect(compileMovieClockPlan(out)).toEqual(compileMovieClockPlan(p));
  clock.dispose();
});

it('rejects swallowed split reentry after complete detached layer construction and permits fresh retry', () => {
  const p = fixture(),
    before = structuredClone(p),
    clone = structuredClone;
  let hit = false;
  vi.stubGlobal('structuredClone', (value: unknown) => {
    const output = clone(value),
      layer = value as Layer;
    if (!hit && layer?.liveMotionSpans?.length === 2) {
      hit = true;
      expect(() => operation(p)).toThrow(/reenter/);
    }
    return output;
  });
  try {
    expect(() => operation(p)).toThrow(/reenter/);
    expect(hit).toBe(true);
    expect(p).toEqual(before);
  } finally {
    vi.unstubAllGlobals();
  }
  expect(operation(p).keys.map((k) => k.frame)).toEqual([0, 2, 6, 10, 12]);
});

for (const phase of [1, 2])
  it(`rejects altered compiled clock topology at admission phase${phase}`, () => {
    const p = fixture(),
      before = structuredClone(p),
      compile = clockPlans.compileMovieClockPlan;
    let calls = 0,
      hit = false;
    vi.spyOn(clockPlans, 'compileMovieClockPlan').mockImplementation((value) => {
      const plan = compile(value);
      if (value.layers[0].liveMotionSpans?.length === 2 && ++calls === phase) {
        hit = true;
        plan.layers[0].keys[1].frame++;
      }
      return plan;
    });
    try {
      expect(() => operation(p)).toThrow(/topology|lifetimes/);
      expect(hit).toBe(true);
      expect(p).toEqual(before);
    } finally {
      vi.restoreAllMocks();
    }
    expect(operation(p).keys).toHaveLength(5);
  });

for (const kind of [
  'nestedButton',
  'missingPlayback',
  'missingOffset',
  'unequalClampedOffsets',
  'group',
] as const)
  it(`rejects unsupported original movie split ${kind} without writes`, () => {
    const p = fixture(),
      root = p.layers[0].keys[1].shapes[0],
      end = p.layers[0].keys[2].shapes[0];
    if (kind === 'missingPlayback') delete root.symbolPlayback;
    if (kind === 'missingOffset')
      delete (root.symbolPlayback as { firstFrame?: number }).firstFrame;
    if (kind === 'unequalClampedOffsets') {
      root.symbolPlayback!.firstFrame = 9998;
      end.symbolPlayback!.firstFrame = 9999;
    }
    if (kind === 'group') root.groups = end.groups = ['outer'];
    if (kind === 'nestedButton') {
      const leaf = { ...structuredClone(p.symbols![0]), id: 'wrapper' };
      p.symbols!.push(leaf);
      p.symbols![0].shapes = [
        {
          ...symbolInstance(leaf, 0, 0),
          symbolPlayback: { mode: 'loop', firstFrame: 0 },
        },
      ];
      if (kind === 'nestedButton') leaf.buttonStates = { up: 0, over: 0, down: 0, hit: 0 };
    }
    const before = structuredClone(p);
    expect(() => operation(p)).toThrow();
    expect(p).toEqual(before);
  });

it('preserves deeper independent movie boundaries and their original namespaces', async () => {
  const p = fixture(),
    parent = p.symbols![0],
    wrapper = { ...structuredClone(parent), id: 'wrapper' };
  p.symbols!.push(wrapper);
  parent.shapes = [
    {
      ...symbolInstance(wrapper, 0, 0),
      id: 'wrapper-child',
      symbolPlayback: { mode: 'movie', firstFrame: 2 },
    },
  ];
  const out = projectWith(p, operation(p));
  await equivalent(p, out);
  const clock = captureMoviePoseClock(() => ({ project: p, revision: 0 })),
    view = await prepareLiveMotionFrameCapture(() => ({ project: out, revision: 0 }), 6),
    time = clock.replay(clock.capture(view), 6);
  expect(time.frames).toEqual({
    'track/instance/graphic': 4,
    'track/instance/wrapper-child/wrapper': 4,
    'track/instance/wrapper-child/nested/leaf': 4,
  });
  expect(out.symbols).toEqual(p.symbols);
  clock.dispose();
});

for (const mode of ['loop', 'once', 'single'] as const)
  it(`preserves actual independent child births through ${mode} graphic intermediary reentry`, async () => {
    const p = fixture(),
      parent = p.symbols![0],
      bridge = {
        id: 'bridge',
        name: 'Bridge',
        width: 60,
        height: 10,
        shapes: parent.shapes,
        timeline: {
          duration: 4,
          keys: [
            { frame: 2, shapes: [] },
            { frame: 3, shapes: parent.shapes },
          ],
        },
      };
    parent.shapes = [
      {
        ...symbolInstance(bridge, 0, 0),
        id: 'bridge-instance',
        symbolPlayback: { mode, firstFrame: 0 },
      },
    ];
    p.symbols!.push(bridge);
    const out = projectWith(p, operation(p)),
      clock = captureMoviePoseClock(() => ({ project: p, revision: 0 }));
    await equivalent(p, out);
    let birth = 2,
      previous = false;
    for (let frame = 2; frame < 12; frame++) {
      const age = frame - 2,
        phase = (1 + age) % 5,
        local = mode === 'single' ? 0 : mode === 'once' ? Math.min(phase, 3) : phase % 4,
        view = await prepareLiveMotionFrameCapture(() => ({ project: out, revision: 0 }), frame),
        time = clock.replay(clock.capture(view), frame),
        art = evaluate(view, frame, time.frames),
        child = Object.keys(time.frames).find((id) => id.endsWith('/nested/leaf'));
      if (local === 2) {
        expect(art).toEqual([]);
        expect(child).toBeUndefined();
        previous = false;
        continue;
      }
      if (!previous) birth = frame;
      previous = true;
      expect(time.frames[child!]).toBe(frame - birth);
      expect(time.origins[child!]).toBeCloseTo(birth / p.fps, 12);
      const leafPhase = (1 + frame - birth) % 3,
        t = Math.min(age / 8, 1),
        r = (t * Math.PI) / 2,
        point = mapPoint(matrix(art[0]), { x: 1, y: 1 }),
        x = leafPhase * 10 + 1;
      expect(point.x).toBeCloseTo(20 + 80 * t + Math.cos(r) * x - Math.sin(r), 9);
      expect(point.y).toBeCloseTo(30 + 40 * t + Math.sin(r) * x + Math.cos(r), 9);
    }
    clock.dispose();
  });

it('preserves independently offset sibling movie descendants and their world positions', async () => {
  const p = fixture(),
    parent = p.symbols![0],
    leaf = p.symbols![1];
  parent.shapes.push({
    ...symbolInstance(leaf, 60, 0),
    id: 'sibling',
    symbolPlayback: { mode: 'movie', firstFrame: 2 },
  });
  const out = projectWith(p, operation(p)),
    clock = captureMoviePoseClock(() => ({ project: p, revision: 0 })),
    view = await prepareLiveMotionFrameCapture(() => ({ project: out, revision: 0 }), 6),
    time = clock.replay(clock.capture(view), 6),
    art = evaluate(view, 6, time.frames);
  expect(time.frames).toEqual({
    'track/instance/graphic': 4,
    'track/instance/nested/leaf': 4,
    'track/instance/sibling/leaf': 4,
  });
  for (const [i, x] of [21, 61].entries()) {
    const point = mapPoint(matrix(art[i]), { x: 1, y: 1 });
    expect(point.x).toBeCloseTo(60 + (x - 1) / Math.SQRT2, 9);
    expect(point.y).toBeCloseTo(50 + (x + 1) / Math.SQRT2, 9);
  }
  await equivalent(p, out);
  clock.dispose();
});

it('keeps complete real-library cloning constant as the integer proof grows', () => {
  const counts: number[] = [];
  for (const end of [10, 82]) {
    const p = fixture();
    p.duration = end + 4;
    p.layers[0].keys[2].frame = end;
    p.layers[0].keys[3].frame = end + 2;
    p.layers[0].liveMotionSpans![0].end = end;
    const clone = globalThis.structuredClone;
    let count = 0;
    vi.spyOn(globalThis, 'structuredClone').mockImplementation((value, options) => {
      if (
        value &&
        typeof value === 'object' &&
        'symbols' in value &&
        (value as Project).symbols?.some((d) => d.id === 'leaf' && d.timeline?.keys.length === 2)
      )
        count++;
      return clone(value, options);
    });
    try {
      expect(operation(p, (end + 2) / 2).keys).toHaveLength(5);
    } finally {
      vi.restoreAllMocks();
    }
    counts.push(count);
  }
  expect(counts).toEqual([2, 2]);
});

for (const defaults of [false, true])
  it(`preserves explicit ${defaults ? 'default reflected' : 'saved'} pivot interpolation without moving nested artwork`, async () => {
    const p = fixture('one', defaults ? 'reflected' : 'plain'),
      span = p.layers[0].liveMotionSpans![0];
    span.options = { pivots: true, ...(defaults ? { defaultPivots: true, affine: true } : {}) };
    if (!defaults) {
      p.layers[0].keys[1].shapes[0].pivot = { x: -3, y: 2 };
      p.layers[0].keys[2].shapes[0].pivot = { x: 5, y: 12 };
    }
    const before = structuredClone(p),
      layer = operation(p),
      out = projectWith(p, layer);
    expect(layer.keys.find((k) => k.frame === 6)!.shapes[0].pivot).toEqual(
      defaults ? { x: 30, y: 5 } : { x: 1, y: 7 },
    );
    for (const key of p.layers[0].keys)
      expect(layer.keys.find((k) => k.frame === key.frame)).toEqual(key);
    await equivalent(p, out);
    expect(p).toEqual(before);
  });

it('does not enable missing pivot dependencies during nested split preparation', () => {
  const p = fixture();
  p.layers[0].liveMotionSpans![0].options = { defaultPivots: true };
  const before = structuredClone(p);
  expect(() => operation(p)).toThrow();
  expect(p).toEqual(before);
});

sharedMovieSplitCases({ liveMovieFixture, createLiveMovies, split });
