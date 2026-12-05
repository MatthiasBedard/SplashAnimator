import { expect, it, vi } from 'vitest';
import { splitLiveMotionLayer as rootSplit } from '../packages/animation/src/live-motion-split';
import { splitLiveGroupMotionLayer as groupSplit } from '../packages/animation/src/live-group-motion-split';
import { splitLiveGraphicMotionLayer as graphicSplit } from '../packages/animation/src/live-graphic-motion-split';
import { captureLiveMotionTimeline } from '../packages/animation/src/live-motion';
import { prepareLiveMotionFrameCapture } from '../packages/animation/src/live-motion-presentation';
import { sameMotionArtwork } from '../packages/animation/src/motion-ownership';
import { evaluate } from '../packages/animation/src';
import { captureMoviePoseClock } from '../packages/animation/src/movie-pose-clock';
import { compileMovieClockPlan } from '../packages/animation/src/movie-clock-plan';
import { liveGraphicFixture, createLiveGraphics } from './live-graphics-fixture';
import { mapPoint, matrix } from '../packages/geometry/src/affine';
import type { LiveMotionSpan, Layer, Project, SymbolDefinition } from '../packages/document/src';

/** Helpers and cases shared by the movie and nested-movie split suites. Each
 * suite runs the cases against its own fixture and split function. */

export function projectWith(p: Project, layer: Layer) {
  return { ...p, layers: p.layers.map((l) => (l.id === layer.id ? layer : l)) };
}
export async function rendered(p: Project, frame: number) {
  const clock = captureMoviePoseClock(() => ({ project: p, revision: 0 }));
  try {
    const view = await prepareLiveMotionFrameCapture(() => ({ project: p, revision: 0 }), frame),
      time = clock.replay(clock.capture(view), frame);
    return evaluate(view, frame, time.frames);
  } finally {
    clock.dispose();
  }
}
export async function equivalent(p: Project, out: Project) {
  expect(compileMovieClockPlan(out)).toEqual(compileMovieClockPlan(p));
  const a = captureLiveMotionTimeline(() => ({ project: p, revision: 0 })),
    b = captureLiveMotionTimeline(() => ({ project: out, revision: 0 }));
  try {
    for (let f = 0; f < p.duration; f++) {
      expect(
        sameMotionArtwork(a.sample(f)[0].key.shapes, b.sample(f)[0].key.shapes),
        `frame ${f}`,
      ).toBe(true);
      const x = await rendered(p, f),
        y = await rendered(out, f);
      expect(y.length).toBe(x.length);
      for (let i = 0; i < x.length; i++) {
        const from = mapPoint(matrix(x[i]), { x: 1, y: 1 }),
          to = mapPoint(matrix(y[i]), { x: 1, y: 1 });
        expect(to.x).toBeCloseTo(from.x, 9);
        expect(to.y).toBeCloseTo(from.y, 9);
      }
    }
  } finally {
    a.dispose();
    b.dispose();
  }
}

export type MovieSplitSuite = {
  /** Mode 'one' | 'zero' | 'clamped' first frame, plus basis. */
  liveMovieFixture(mode?: string, basis?: string): { p: Project; span: LiveMotionSpan; definition: SymbolDefinition };
  createLiveMovies(p: Project, span: LiveMotionSpan): Project;
  split(p: Project, layer: Layer, span: LiveMotionSpan, at: number, id: string): Layer;
};

export function sharedMovieSplitCases(suite: MovieSplitSuite) {
  const { liveMovieFixture, createLiveMovies, split } = suite;
  function fixture(mode = 'one', basis = 'plain') {
    const { p, span } = liveMovieFixture(mode, basis);
    return createLiveMovies(p, span);
  }
  function operation(p: Project, at = 6, id = 'right') {
    return split(p, p.layers[0], p.layers[0].liveMotionSpans![0], at, id);
  }
  it('preserves high authored movie offsets after clamping without changing saved values', async () => {
    const p = fixture('clamped');
    await equivalent(p, projectWith(p, operation(p, 8)));
  });
  it('preserves absent and own undefined authored endpoint pivot metadata', async () => {
    const { p, span } = liveMovieFixture();
    span.end = 7;
    p.layers[0].keys[2].frame = 7;
    p.layers[0].keys[1].shapes[0].pivot = undefined;
    const source = createLiveMovies(p, span),
      layer = operation(source, 4);
    expect(Object.hasOwn(layer.keys.find((k) => k.frame === 2)!.shapes[0], 'pivot')).toBe(true);
    expect(Object.hasOwn(layer.keys.find((k) => k.frame === 7)!.shapes[0], 'pivot')).toBe(false);
    await equivalent(source, projectWith(source, layer));
  });
  it('preserves plain companions, pivots, options, settings and independently timed opacity', async () => {
    const { p, span } = liveMovieFixture();
    span.ease = 'in';
    span.opacityEase = 'out';
    span.options = { affine: false, paint: false };
    for (const key of p.layers[0].keys)
      if (key.shapes.length) {
        key.shapes[0].opacity = key.frame === 2 ? 0 : 1;
        key.shapes[0].pivot = { x: 2, y: -4 };
        key.shapes.push({
          id: 'plain',
          kind: 'rectangle',
          x: key.shapes[0].x,
          y: 100,
          width: 8,
          height: 8,
          rotation: 0,
          fill: '#0000ff',
          stroke: '#000000',
          strokeWidth: 0,
          points: [],
        });
      }
    const source = createLiveMovies(p, span),
      layer = operation(source, 4);
    expect(layer.liveMotionSpans!.map((s) => s.options)).toEqual([span.options, span.options]);
    await equivalent(source, projectWith(source, layer));
  });
  for (const path of ['cubic', 'straightDistance', 'curvedDistance'])
    it(`keeps existing ${path} restriction arithmetic`, async () => {
      const p = fixture(),
        s = p.layers[0].liveMotionSpans![0];
      s.path =
        path === 'cubic'
          ? { startX: 0, startY: 20, endX: 0, endY: 20 }
          : path === 'straightDistance'
            ? { startX: 80 / 3, startY: 40 / 3, endX: -80 / 3, endY: -40 / 3, distance: true }
            : { startX: 0, startY: 80, endX: 0, endY: -40, distance: true };
      const before = structuredClone(p);
      if (path === 'curvedDistance') expect(() => operation(p)).toThrow(/reproduce|unresolved/);
      else await equivalent(p, projectWith(p, operation(p)));
      expect(p).toEqual(before);
    });
  for (const failure of [
    'clock',
    'button',
    'graphic',
    'plain',
    'foreignLayer',
    'foreignSpan',
    'occupied',
    'early',
    'fraction',
    'sameID',
  ])
    it(`rejects original ${failure} admission without writes`, () => {
      const p = fixture(),
        layer = p.layers[0],
        span = layer.liveMotionSpans![0];
      if (failure === 'clock') layer.keys[2].shapes[0].symbolPlayback!.firstFrame = 2;
      if (failure === 'button') p.symbols![0].buttonStates = { up: 0, over: 1, down: 2, hit: 3 };
      if (failure === 'graphic') layer.keys[1].shapes[0].symbolPlayback!.mode = 'loop';
      if (failure === 'plain') delete span.symbolContinuity;
      if (failure === 'occupied') layer.keys.splice(2, 0, { frame: 6, shapes: [] });
      const before = structuredClone(p);
      expect(() =>
        split(
          p,
          failure === 'foreignLayer' ? structuredClone(layer) : layer,
          failure === 'foreignSpan' ? structuredClone(span) : span,
          failure === 'early' ? 3 : failure === 'fraction' ? 5.5 : 6,
          failure === 'sameID' ? 'live' : 'right',
        ),
      ).toThrow();
      expect(p).toEqual(before);
    });
  it('preserves independent clocks on multiple original movie instances', async () => {
    const p = fixture();
    for (const key of p.layers[0].keys)
      if (key.shapes.length) {
        const other = structuredClone(key.shapes[0]);
        other.id = 'other';
        other.y += 20;
        other.symbolPlayback!.firstFrame = 2;
        key.shapes.push(other);
      }
    const layer = operation(p, 8);
    expect(layer.keys.find((k) => k.frame === 8)!.shapes.map((s) => s.id)).toEqual([
      'instance',
      'other',
    ]);
    await equivalent(p, projectWith(p, layer));
  });
  it('retains actual curved compound symbol artwork without flattening the library', async () => {
    const { p, span, definition } = liveMovieFixture('once');
    for (const artwork of [definition.shapes, ...definition.timeline!.keys.map((k) => k.shapes)])
      for (const shape of artwork) {
        shape.kind = 'polygon';
        shape.fillRule = 'evenodd';
        shape.contours = [
          [
            { x: 0, y: 0, out: { x: 2, y: -1 } },
            { x: 4, y: 0 },
            { x: 4, y: 4 },
            { x: 0, y: 4 },
          ],
          [
            { x: 1, y: 1 },
            { x: 1, y: 3 },
            { x: 3, y: 3 },
            { x: 3, y: 1 },
          ],
        ];
      }
    const source = createLiveMovies(p, span),
      before = structuredClone(source),
      layer = operation(source, 8);
    await equivalent(source, projectWith(source, layer));
    expect(source).toEqual(before);
  });
  it('rejects genuine interpolation overflow without modifying source', () => {
    const p = fixture();
    p.layers[0].keys[1].shapes[0].x = 1e308;
    p.layers[0].keys[2].shapes[0].x = -1e308;
    const before = structuredClone(p);
    expect(() => operation(p)).toThrow();
    expect(p).toEqual(before);
  });
  it('rejects a late complete-candidate validation mutation and allows a fresh retry', () => {
    const p = fixture(),
      before = structuredClone(p),
      stringify = JSON.stringify;
    let hit = false;
    vi.spyOn(JSON, 'stringify').mockImplementation(((...args: Parameters<typeof stringify>) => {
      const out = stringify(...args),
        q = args[0] as Project;
      if (!hit && q?.layers?.[0]?.liveMotionSpans?.length === 2) {
        hit = true;
        q.layers[0].keys[2].shapes[0].symbolPlayback!.firstFrame = 3;
      }
      return out;
    }) as typeof stringify);
    try {
      expect(() => operation(p)).toThrow();
      expect(hit).toBe(true);
      expect(p).toEqual(before);
    } finally {
      vi.restoreAllMocks();
    }
    expect(operation(p).keys.map((k) => k.frame)).toEqual([0, 2, 6, 10, 12]);
  });
  it('retains the original representable in-out midpoint restriction', async () => {
    const p = fixture();
    p.layers[0].liveMotionSpans![0].ease = 'in-out';
    await equivalent(p, projectWith(p, operation(p, 6)));
  });

  for (const scale of [1e-6, 1e6])
    it(`retains existing document affine rejection for scale ${scale}`, () => {
      const p = fixture();
      for (const key of p.layers[0].keys)
        for (const shape of key.shapes) shape.transform = [scale, 0, 0, scale];
      const before = structuredClone(p);
      expect(() => operation(p)).toThrow(/affine transform/);
      expect(p).toEqual(before);
    });
  it('keeps graphic, root and group kernel scopes separate in both directions', () => {
    const p = fixture(),
      layer = p.layers[0],
      span = layer.liveMotionSpans![0];
    expect(() => graphicSplit(p, layer, span, 6, 'right')).toThrow(/graphic/);
    const graphic = liveGraphicFixture(),
      source = createLiveGraphics(graphic.p, graphic.span);
    expect(() => operation(source)).toThrow(/movie/);
    const before = structuredClone(source);
    expect(() => rootSplit(p, layer, span, 6, 'right')).toThrow();
    expect(() => groupSplit(p, layer, span, 6, 'right')).toThrow();
    expect(source).toEqual(before);
  });
  it('reopens and splits a preserved half again without baking or changing movie clocks', async () => {
    const p = fixture(),
      out = projectWith(p, operation(p)),
      reopened = JSON.parse(JSON.stringify(out)) as Project,
      next = split(
        reopened,
        reopened.layers[0],
        reopened.layers[0].liveMotionSpans![0],
        4,
        'quarter',
      );
    expect(next.keys.map((k) => k.frame)).toEqual([0, 2, 4, 6, 10, 12]);
    expect(next.liveMotionSpans!.map((s) => [s.id, s.start, s.end])).toEqual([
      ['live', 2, 4],
      ['quarter', 4, 6],
      ['right', 6, 10],
    ]);
    await equivalent(p, projectWith(reopened, next));
  });
  it('prepares multiple layers without publishing earlier output when a later split rejects', () => {
    const p = fixture(),
      later = { ...structuredClone(p.layers[0]), id: 'later' };
    p.layers.push(later);
    later.keys[2].shapes[0].width++;
    const before = structuredClone(p),
      first = operation(p),
      prepared = structuredClone(first);
    expect(() => split(p, later, later.liveMotionSpans![0], 6, 'later-right')).toThrow();
    expect(p).toEqual(before);
    expect(first).toEqual(prepared);
  });
  it.each(['hidden', 'locked'] as const)(
    'rejects original %s movie tracks without source writes',
    (kind) => {
      const p = fixture();
      if (kind === 'hidden') p.layers[0].visible = false;
      else p.layers[0].locked = true;
      const before = structuredClone(p);
      expect(() => operation(p)).toThrow(/visible unlocked/);
      expect(p).toEqual(before);
    },
  );
  it.each([-1, NaN, Infinity, 6.5, 2, 10, Number.MAX_SAFE_INTEGER])(
    'rejects invalid exact split target %s without source writes',
    (at) => {
      const p = fixture(),
        before = structuredClone(p);
      expect(() => operation(p, at)).toThrow();
      expect(p).toEqual(before);
    },
  );
}
