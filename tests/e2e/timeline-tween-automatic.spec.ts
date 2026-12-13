import { test, expect, type Locator, type Page } from '@playwright/test';
import { newProject, type Project, type Vector, newLayer } from '../../packages/document/src';
import { symbolInstance } from '../../packages/geometry/src/symbols';
const openPropertyGroups = (page: import('@playwright/test').Page) =>
  page.evaluate(() => {
    // Frame Range keeps its less common tools in collapsed sections.
    const titles = ['Advanced', 'Multi-frame editing', 'Numeric transform', 'Bake motion in-betweens', 'Node matching', 'Gradient matching', 'Validation'];
    for (const d of document.querySelectorAll<HTMLDetailsElement>('details.prop-group'))
      if (titles.includes(d.querySelector('summary')?.textContent?.trim() ?? '')) d.open = true;
  });

async function setup(
  page: Page,
  mode: 'object' | 'merge' | 'symbol' | 'movie' | 'clips' | 'nested-clips' = 'object',
  end = true,
  one = false,
  shapePaint = false,
  artwork: 'plain' | 'paint' | 'bitmap' = 'plain',
  animatedGraphic = false,
  otherTrack?: 'artwork' | 'blank',
) {
  const p = newProject();
  p.width = 300;
  p.height = 200;
  p.duration = one ? 1 : 12;
  p.fps = 4;
  const art: Vector = {
    id: 'art',
    kind: 'rectangle',
    x: 20,
    y: 30,
    width: 40,
    height: 40,
    rotation: 0,
    fill: '#ff0000',
    stroke: '#000000',
    strokeWidth: 0,
    points: [],
  };
  let shapes = [art];
  if (artwork === 'paint')
    shapes = [
      {
        ...art,
        kind: 'polygon',
        fillRule: 'evenodd',
        width: 80,
        height: 60,
        contours: [
          [
            { x: 0, y: 0 },
            { x: 80, y: 0 },
            { x: 80, y: 60 },
            { x: 0, y: 60 },
          ],
          [
            { x: 20, y: 20 },
            { x: 40, y: 20 },
            { x: 40, y: 40 },
            { x: 20, y: 40 },
          ],
        ],
        drawingMode: 'merge',
      },
      {
        ...art,
        id: 'pencil',
        kind: 'bezier',
        x: 120,
        width: 60,
        height: 30,
        fillEnabled: false,
        stroke: '#0000ff',
        strokeWidth: 4,
        nodes: [
          { x: 0, y: 0, out: { x: 20, y: 30 } },
          { x: 60, y: 0, in: { x: 40, y: 30 } },
        ],
        drawingMode: 'merge',
      },
    ];
  if (artwork === 'bitmap') {
    const dataUrl = await page.evaluate(() => {
      const c = document.createElement('canvas');
      c.width = c.height = 2;
      const ctx = c.getContext('2d')!;
      ctx.fillStyle = '#0000ff';
      ctx.fillRect(0, 0, 2, 2);
      return c.toDataURL();
    });
    p.assets = [
      {
        id: 'bitmap',
        path: 'assets/bitmaps/bitmap.png',
        bitmap: { name: 'Blue', width: 2, height: 2, dataUrl },
      },
    ];
    shapes = [{ ...art, bitmap: { assetId: 'bitmap', x: 0, y: 0, width: 40, height: 40 } }];
  }
  if (mode === 'symbol' || mode === 'movie' || mode === 'clips' || mode === 'nested-clips') {
    const definition = {
      id: 'existing',
      name: 'Existing',
      width: 40,
      height: 40,
      shapes: [{ ...art, x: 0, y: 0 }],
      ...(animatedGraphic ? {
        timeline: { duration: 2, keys: [{ frame: 1, shapes: [{ ...art, x: 0, y: 0, fill: '#0000ff' }] }] },
      } : {}),
    };
    p.symbols = [definition];
    const instance = symbolInstance(definition, 20, 30);
    instance.symbolPlayback = { mode: mode === 'symbol' ? (animatedGraphic ? 'loop' : 'single') : 'movie', firstFrame: 0 };
    shapes = [instance];
    if (mode === 'clips' || mode === 'nested-clips') {
      const other = {
        ...definition, id: 'other-clip', name: 'Other Clip',
        shapes: [{ ...definition.shapes[0], fill: '#0000ff' }],
      };
      p.symbols.push(other);
      const second = symbolInstance(other, 75, 30);
      second.symbolPlayback = { mode: 'movie', firstFrame: 0 };
      shapes.push(second);
      if (mode === 'nested-clips') {
        const parent = { id: 'parent', name: 'Parent', width: 120, height: 80, shapes };
        p.symbols.push(parent);
        shapes = [symbolInstance(parent, 0, 0)];
      }
    }
  }
  p.layers[0].drawingMode = mode === 'merge' ? 'merge' : 'object';
  p.layers[0].keys = [
    { frame: 0, shapes },
    ...(end && !one
      ? [
          {
            frame: 8,
            shapes: shapes.map((s) => ({
              ...structuredClone(s),
              x: mode === 'clips' ? s.x + 80 : 100,
              y: mode === 'clips' ? s.y + 40 : 70,
              ...(shapePaint ? { width: 80, height: 60, fill: '#0000ff' } : {}),
            })),
          },
          { frame: 10, shapes: [] },
        ]
      : []),
  ];
  const other = newLayer('Other');
  if (otherTrack === 'artwork') {
    other.drawingMode = p.layers[0].drawingMode;
    other.keys = p.layers[0].keys.map(key => ({
      ...key,
      shapes: key.shapes.map(shape => ({ ...shape, id: 'blue', y: shape.y + 80, fill: '#0000ff' })),
    }));
  }
  p.layers.push(other);
  if (otherTrack === 'blank') p.layers.reverse();
  if (otherTrack) p.layers.unshift(newLayer('Outside selection'));
  await page.addInitScript(
    (p) =>
      localStorage.setItem(
        'splash-recovery-v1',
        JSON.stringify({ project: p, folder: null, manifest: null }),
      ),
    p,
  );
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await expect(page.getByLabel('Drawing stage', { exact: true })).toBeFocused();
  await page.getByRole('button', { name: 'Fit', exact: true }).click();
  await page.getByRole('combobox', { name: 'Zoom', exact: true }).selectOption('1');
  const timeline = page.getByLabel('Timeline frames', { exact: true }),
    canvas = page.getByLabel('Drawing stage', { exact: true });
  const read = () =>
    page.evaluate(() => JSON.parse((document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Control',bubbles:true})),localStorage.getItem('splash-recovery-v1'))!).project as Project);
  async function point(at: number, row = 1) {
    const b = (await timeline.boundingBox())!;
    return { x: b.x + at * 18 + 9, y: b.y + 25 + row * 28 + 14 };
  }
  async function seek(at: number) {
    const q = await point(at);
    await page.mouse.click(q.x, q.y);
  }
  async function convert(kind: 'motion' | 'shape', at = 0, row = 1) {
    const q = await point(at, row);
    await page.mouse.click(q.x, q.y, { button: 'right' });
    await page.getByRole('menuitem', { name: `Convert to ${kind} tween`, exact: true }).click();
  }
  const pixel = (x: number, y: number) =>
    canvas.evaluate(
      (c: HTMLCanvasElement, { x, y }) =>
        Array.from(
          c
            .getContext('2d')!
            .getImageData(
              Math.round(c.width / 2 + (x - 150) * devicePixelRatio),
              Math.round(c.height / 2 + (y - 100) * devicePixelRatio),
              1,
              1,
            ).data,
        ),
      { x, y },
    );
  return { p, timeline, canvas, point, seek, convert, read, pixel };
}

async function selectTweenBlock(page: Page, f: Awaited<ReturnType<typeof setup>>) {
  const start = await f.point(0, 0), end = await f.point(8, 1);
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 5 });
  await page.mouse.up();
  await expect(f.timeline).toHaveAccessibleDescription(/Frames 1 to 9 selected across 2 layers/);
}

for (const kind of ['motion', 'shape'] as const) {
  test(`converts a selected block across layers to a ${kind} tween`, async ({ page }) => {
    const f = await setup(page, kind === 'motion' ? 'object' : 'merge', true, false, false, 'plain', false, 'artwork');
    await selectTweenBlock(page, f);
    await f.convert(kind, 4, 1);

    await expect.poll(async () => (await f.read()).layers.map(layer =>
      layer.liveMotionSpans?.map(({ start, end }) => [start, end]) ?? [],
    )).toEqual([[], [[0, 8]], [[0, 8]]]);
    const converted = await f.read();
    expect(converted.layers[0]).toEqual(f.p.layers[0]);
    expect(converted.layers.slice(1).map(layer => layer.keys[2])).toEqual(f.p.layers.slice(1).map(layer => layer.keys[2]));
    expect(converted.layers.slice(1).map(layer => layer.keys[0].shapes[0].kind))
      .toEqual(kind === 'motion' ? ['symbol', 'symbol'] : ['rectangle', 'rectangle']);
    await expect(f.timeline).toHaveAccessibleDescription(/Frames 1 to 9 selected across 2 layers/);
    await f.timeline.press('Control+z');
    await expect.poll(f.read).toEqual(f.p);
    await f.timeline.press('Control+Shift+z');
    await expect.poll(f.read).toEqual(converted);
    await f.timeline.click({ position: { x: 4 * 18 + 9, y: 10 } });
    await expect.poll(() => f.pixel(80, 70)).toEqual([255, 0, 0, 255]);
    await expect.poll(() => f.pixel(80, 150)).toEqual([0, 0, 255, 255]);
  });
}

test('a blank selected layer rejects the whole tween conversion', async ({ page }) => {
  const f = await setup(page, 'object', true, false, false, 'plain', false, 'blank');
  await selectTweenBlock(page, f);
  await f.convert('motion', 4, 0);
  await expect(page.getByRole('alert')).toContainText('Other');
  expect(await f.read()).toEqual(f.p);
});

test('wraps multiple Movie Clips in one editable motion tween', async ({ page }) => {
  const f = await setup(page, 'clips');
  await f.convert('motion');
  await expect.poll(async () => (await f.read()).symbols?.length).toBe(3);
  const converted = await f.read();
  const wrapper = converted.symbols![2];
  expect(converted.symbols!.slice(0, 2)).toEqual(f.p.symbols);
  expect(wrapper.shapes.map(shape => shape.symbolId)).toEqual(['existing', 'other-clip']);
  expect(converted.layers[0].keys.slice(0, 2).map(key => key.shapes.map(shape => shape.symbolId)))
    .toEqual([[wrapper.id], [wrapper.id]]);
  await f.timeline.click({ position: { x: 4 * 18 + 9, y: 10 } });
  await expect.poll(() => f.pixel(80, 70)).toEqual([255, 0, 0, 255]);
  await expect.poll(() => f.pixel(135, 70)).toEqual([0, 0, 255, 255]);
  await f.timeline.press('Control+z');
  await expect.poll(f.read).toEqual(f.p);
  await f.timeline.press('Control+Shift+z');
  await expect.poll(f.read).toEqual(converted);
});

test('saves a tween wrapper after dragging its endpoint inside a symbol in the shared editor', async ({ page }) => {
  const f = await setup(page, 'nested-clips', false);
  const stage = (await f.canvas.boundingBox())!;
  await page.mouse.dblclick(stage.x + stage.width / 2 - 110, stage.y + stage.height / 2 - 50);
  const save = page.getByRole('button', { name: 'Save and return to scene', exact: true });
  await expect(save).toBeVisible();
  await f.convert('motion', 0, 0);
  const end = await f.point(4, 0);
  await page.mouse.click(end.x, end.y, { button: 'right' });
  await page.getByRole('menuitem', { name: 'Insert keyframe', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  const key = await f.point(4, 0), destination = await f.point(3, 0);
  await page.mouse.click(key.x, key.y);
  await page.mouse.move(key.x, key.y);
  await page.mouse.down();
  await page.mouse.move(destination.x, destination.y, { steps: 4 });
  await page.mouse.up();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await save.click();
  await expect.poll(async () => (await f.read()).symbols?.length).toBe(4);
  const result = await f.read();
  const [parent, wrapper] = result.symbols!.slice(2);
  expect(parent.shapes.map(shape => shape.symbolId)).toEqual([wrapper.id]);
  expect(parent.timeline?.liveMotionSpans?.map(({ start, end }) => [start, end])).toEqual([[0, 3]]);
  expect(wrapper.shapes.map(shape => shape.symbolId)).toEqual(['existing', 'other-clip']);
  expect(result.layers).toEqual(f.p.layers);
});

for (const mode of ['symbol', 'movie'] as const) {
  test(`Effects track ${mode} keyframes in a live motion tween`, async ({ page }) => {
    const f = await setup(page, mode, true, false, false, 'plain', false);
    await f.convert('motion');
    const add = page.getByLabel('Add effect', { exact: true });
    const opacity = page.getByLabel('Object opacity', { exact: true });
    const tint = page.getByLabel('Instance tint amount', { exact: true });
    const blur = page.getByLabel(mode === 'movie' ? 'Movie clip blur radius' : 'Graphic blur radius', { exact: true });
    const editNumber = async (field: typeof opacity, value: string) => {
      await field.fill(value);
      await field.press('Tab');
    };
    async function editFrame(frame: number, x: number, y: number, amount: string, radius: string) {
      await f.seek(frame);
      const box = (await f.canvas.boundingBox())!;
      await page.mouse.click(box.x + box.width / 2 + x - 150, box.y + box.height / 2 + y - 100);
      await expect(add).toBeEnabled();
      await expect(opacity).toHaveCount(0);
      await expect(tint).toHaveCount(0);
      await expect(blur).toHaveCount(0);
      await add.selectOption('opacity');
      await editNumber(opacity, amount);
      await add.selectOption('tint');
      await page.getByLabel('Instance tint color', { exact: true }).fill('#0000ff');
      await editNumber(tint, amount);
      await add.selectOption('blur');
      await editNumber(blur, radius);
    }
    await editFrame(0, 38, 48, '100', '4');
    await editFrame(8, 115, 87, '20', '12');
    const track = (await f.read()).layers[0];
    const pose = (at: number) => track.keys.find(key => key.frame === at)!.shapes[0];
    expect(pose(0)).toMatchObject({ opacity: 1, instanceTint: { color: '#0000ff', amount: 1 }, instanceBlur: 4 });
    expect(pose(8)).toMatchObject({ opacity: 0.2, instanceTint: { color: '#0000ff', amount: 0.2 }, instanceBlur: 12 });
    expect(track.keys.map(key => key.frame)).toEqual([0, 8, 10]);
    await f.seek(4);
    await expect.poll(() => f.pixel(80, 69)).toEqual([163, 102, 194, 255]);
    await f.seek(8);
    await f.canvas.press('Control+z');
    await expect.poll(async () => (await f.read()).layers[0].keys.find(key => key.frame === 8)!.shapes[0].instanceBlur).toBe(4);
  });
}
test('live symbol blend uses the stage backdrop and switches at the destination key', async ({ page }) => {
  const f = await setup(page, 'symbol');
  await f.convert('motion');
  await f.seek(0);
  const box = (await f.canvas.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2 - 112, box.y + box.height / 2 - 52);
  await page.getByLabel('Add effect', { exact: true }).selectOption('blend');
  await page.getByLabel('Instance blend mode', { exact: true }).selectOption('screen');
  await f.seek(4);
  await expect.poll(() => f.pixel(80, 69)).toEqual([255, 255, 255, 255]);
  await f.seek(8);
  await expect.poll(() => f.pixel(120, 90)).toEqual([255, 0, 0, 255]);
});

for (const mode of ['object', 'merge', 'symbol'] as const)
  test(`one-click ${mode} motion tween has no options, uses one shared symbol, renders motion and has exact history`, async ({
    page,
  }) => {
    const f = await setup(page, mode);
    await f.convert('motion');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByRole('alert')).toHaveCount(0);
    const q = await f.read(),
      a = q.layers[0].keys[0].shapes[0],
      b = q.layers[0].keys[1].shapes[0];
    expect(q.symbols).toHaveLength(1);
    expect(a.kind).toBe('symbol');
    expect(a.symbolPlayback).toEqual({ mode: mode === 'symbol' ? 'single' : 'loop', firstFrame: 0 });
    expect(b.symbolPlayback).toEqual(a.symbolPlayback);
    expect(a.symbolId).toBe(b.symbolId);
    expect(a.id).toBe(b.id);
    expect(q.layers[0].liveMotionSpans).toHaveLength(1);
    expect(q.layers[0].keys.map((k) => k.frame)).toEqual([0, 8, 10]);
    expect(q.layers[0].keys[2]).toEqual(f.p.layers[0].keys[2]);
    expect(q.layers[1]).toEqual(f.p.layers[1]);
    await expect
      .poll(() =>
        f.timeline.evaluate((c: HTMLCanvasElement) => {
          const b = c.getBoundingClientRect();
          return Array.from(
            c
              .getContext('2d')!
              .getImageData(
                Math.floor((57 * c.width) / b.width),
                Math.floor((59 * c.height) / b.height),
                1,
                1,
              ).data,
          );
        }),
      )
      .toEqual([96, 165, 250, 255]);
    if (mode === 'symbol') expect(q.symbols).toEqual(f.p.symbols);
    else
      expect(q.libraryLinks).toContainEqual(
        expect.objectContaining({ kind: 'symbol', id: a.symbolId }),
      );
    await f.seek(4);
    await expect.poll(() => f.pixel(80, 65)).toEqual([255, 0, 0, 255]);
    await f.canvas.focus();
    await page.keyboard.press('Control+z');
    await expect.poll(f.read).toEqual(f.p);
    await page.keyboard.press('Control+Shift+z');
    await expect.poll(f.read).toEqual(q);
  });
for (const kind of ['motion', 'shape'] as const)
  test(`single-key ${kind} conversion sets the tween exposure without a popup`, async ({
    page,
  }) => {
    const f = await setup(page, 'object', false);
    await f.convert(kind);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const q = await f.read();
    expect(q.layers[0].keys.map((k) => k.frame)).toEqual(kind === 'motion' ? [0] : [0, 11]);
    expect(q.duration).toBe(12);
    expect(q.layers[1]).toEqual(f.p.layers[1]);
    if (kind === 'shape') {
      expect(q.symbols).toEqual(f.p.symbols);
      expect(q.layers[0].keys[0]).toEqual(f.p.layers[0].keys[0]);
    }
    await f.seek(11);
    await expect.poll(() => f.pixel(35, 45)).toEqual([255, 0, 0, 255]);
    if (kind === 'motion') {
      expect(q.layers[0].liveMotionSpans).toBeUndefined();
      await openPropertyGroups(page);
      await expect(page.getByLabel('Motion tween layer', { exact: true })).toBeVisible();
      await f.seek(8);
      await f.timeline.press('F6');
      const finished = await f.read();
      expect(finished.layers[0].keys.map(key => key.frame)).toEqual([0, 8]);
      expect(finished.layers[0].liveMotionSpans).toEqual([expect.objectContaining({ start: 0, end: 8 })]);
      const position = page.getByLabel('Shape X', { exact: true });
      await position.fill('100');
      await position.press('Tab');
      await f.seek(4);
      await expect.poll(() => f.pixel(75, 45)).toEqual([255, 0, 0, 255]);
      await f.canvas.press('Control+z');
      await f.canvas.press('Control+z');
      await expect.poll(f.read).toEqual(q);
      const cell = await f.point(5);
      await page.mouse.click(cell.x, cell.y, { button: 'right' });
      await page.getByRole('menuitem', { name: 'Remove motion tween', exact: true }).click();
      const unmarked = await f.read();
      expect(unmarked.layers[0].keys.map(key => key.frame)).toEqual([0]);
      expect(unmarked.layers[0].keys[0].openMotionTween).toBeUndefined();
    }
  });

test('one-click shape tween renders changing geometry/paint and the green span without symbol conversion', async ({
  page,
}) => {
  const f = await setup(page, 'object', true, false, true);
  await f.convert('shape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const q = await f.read();
  expect(q.layers[0].keys).toEqual(f.p.layers[0].keys);
  expect(q.symbols).toEqual(f.p.symbols);
  await f.seek(4);
  await expect.poll(() => f.pixel(85, 65)).toEqual([128, 0, 128, 255]);
  await expect
    .poll(() =>
      f.timeline.evaluate((c: HTMLCanvasElement) => {
        const b = c.getBoundingClientRect();
        return Array.from(
          c
            .getContext('2d')!
            .getImageData(
              Math.floor((57 * c.width) / b.width),
              Math.floor((59 * c.height) / b.height),
              1,
              1,
            ).data,
        );
      }),
    )
    .toEqual([74, 222, 128, 255]);
});
for (const kind of ['motion', 'shape'] as const)
  test(`one-frame ${kind} conversion uses the expected timeline duration`, async ({ page }) => {
    const f = await setup(page, 'object', false, true);
    await f.convert(kind);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const q = await f.read();
    expect(q.duration).toBe(kind === 'motion' ? 1 : 4);
    expect(q.layers[0].keys.map((k) => k.frame)).toEqual(kind === 'motion' ? [0] : [0, 3]);
    if (kind === 'motion') expect(q.layers[0].liveMotionSpans).toBeUndefined();
    else expect(q.layers[0].liveMotionSpans![0]).toMatchObject({ start: 0, end: 3 });
    await f.canvas.focus();
    await page.keyboard.press('Control+z');
    await expect.poll(f.read).toEqual(f.p);
  });
test('visible unlocked selection keeps timeline tween and audio commands available', async ({ page }) => {
  const f = await setup(page);
  const selectionLayers = page.getByLabel('Layers to select from', { exact: true });
  await selectionLayers.selectOption('visible');
  await f.convert('motion');
  const converted = await f.read();
  expect(converted.layers[0].liveMotionSpans).toEqual([expect.objectContaining({ start: 0, end: 8 })]);

  const menu = async (at: number, row: number, name: string) => {
    const cell = await f.point(at, row);
    await page.mouse.click(cell.x, cell.y, { button: 'right' });
    if (name === 'Import audio here…') await page.getByRole('menuitem', { name: 'Audio', exact: true }).press('ArrowRight');
    await page.getByRole('menuitem', { name, exact: true }).click();
  };
  await menu(4, 0, 'Insert blank keyframe');
  const keyed = await f.read();
  expect(keyed.layers[1].keys.map(key => key.frame)).toEqual([0, 4]);
  await menu(4, 0, 'Import audio here…');
  const audio = page.getByRole('dialog', { name: 'Import audio', exact: true });
  await expect(audio.getByLabel('Audio file')).toBeFocused();
  await audio.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await expect(audio).toHaveCount(0);

  await menu(4, 1, 'Remove motion tween');
  const removed = await f.read();
  expect(removed.layers[0].liveMotionSpans).toBeUndefined();
  expect(removed.layers[1]).toEqual(keyed.layers[1]);
  await f.timeline.press('Control+z');
  await expect.poll(f.read).toEqual(keyed);
  await expect(selectionLayers).toHaveValue('visible');
});

test('repeating conversion does not create another symbol or history entry', async ({ page }) => {
  const f = await setup(page);
  await f.convert('motion');
  const converted = await f.read();
  await f.convert('motion');
  expect(await f.read()).toEqual(converted);
  await f.canvas.focus();
  await page.keyboard.press('Control+z');
  await expect.poll(f.read).toEqual(f.p);
});
test('deleting frames removes a complete live tween and shortens it for a partial selection', async ({ page }) => {
  const f = await setup(page);
  await f.convert('motion');
  const before = await f.read();
  const select = async (start: number, end: number) => {
    const a = await f.point(start);
    const b = await f.point(end);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps: 5 });
    await page.mouse.up();
  };
  await select(2, 4);
  await f.timeline.press('Shift+F5');
  // As inside a symbol, deleting frames inside the tween shortens it.
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect.poll(async () => (await f.read()).layers[0].liveMotionSpans?.map(span => [span.start, span.end]))
    .toEqual([[0, 5]]);
  const shortened = await f.read();
  expect(shortened.layers[0].keys).toEqual([...before.layers[0].keys.map(key =>
    key.frame > 4 ? { ...key, frame: key.frame - 3 } : key), { frame: 9, shapes: [], endOfLayer: true }]);
  await f.timeline.press('Control+z');
  await expect.poll(f.read).toEqual(before);
  await select(0, 8);
  await f.timeline.press('Shift+F5');
  const after = await f.read();
  expect(after.layers[0].liveMotionSpans).toBeUndefined();
  expect(after.layers[0].keys).toEqual([
    { ...before.layers[0].keys[1], frame: 0 },
    { frame: 1, shapes: [] },
    { frame: 3, shapes: [], endOfLayer: true },
  ]);
  expect(after.layers[1]).toEqual(before.layers[1]);
  await f.timeline.press('Control+z');
  await expect.poll(f.read).toEqual(before);
});
test('mixed merged paint and Pencil curves keep visible colors, holes and editable contour/handle data', async ({
  page,
}) => {
  const f = await setup(page, 'merge', false, false, false, 'paint');
  await f.convert('motion');
  await expect(page.getByRole('alert')).toHaveCount(0);
  const q = await f.read();
  expect(q.symbols![0].shapes).toHaveLength(2);
  expect(q.symbols![0].shapes[0].contours).toEqual(f.p.layers[0].keys[0].shapes[0].contours);
  expect(q.symbols![0].shapes[1].nodes).toEqual(f.p.layers[0].keys[0].shapes[1].nodes);
  await expect.poll(() => f.pixel(30, 40)).toEqual([255, 0, 0, 255]);
  await expect.poll(() => f.pixel(50, 60)).toEqual([255, 255, 255, 255]);
  await expect.poll(() => f.pixel(150, 53)).toEqual([0, 0, 255, 255]);
  await expect
    .poll(() =>
      f.canvas.evaluate((c: HTMLCanvasElement) => {
        const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
        let blue = 0;
        for (let i = 0; i < d.length; i += 4)
          if (d[i] < 80 && d[i + 1] < 80 && d[i + 2] > 180) blue++;
        return blue;
      }),
    )
    .toBeGreaterThan(50);
  await f.canvas.focus();
  await page.keyboard.press('Control+z');
  await expect.poll(f.read).toEqual(f.p);
  await page.keyboard.press('Control+Shift+z');
  await expect.poll(f.read).toEqual(q);
});
test('bitmap artwork converts without replacing the image, its Library asset or its mapping', async ({
  page,
}) => {
  const f = await setup(page, 'object', false, false, false, 'bitmap');
  await expect.poll(() => f.pixel(35, 45)).toEqual([0, 0, 255, 255]);
  await f.convert('motion');
  await expect(page.getByRole('alert')).toHaveCount(0);
  const q = await f.read();
  expect(q.assets).toEqual(f.p.assets);
  expect(q.symbols![0].shapes[0].bitmap).toEqual(f.p.layers[0].keys[0].shapes[0].bitmap);
  await f.seek(11);
  await expect.poll(() => f.pixel(35, 45)).toEqual([0, 0, 255, 255]);
});
for (const at of [1, 4, 7])
  test(`F6 inside an automatically symbolized motion tween retains the shared symbol at frame ${at}`, async ({
    page,
  }) => {
    const f = await setup(page);
    await f.convert('motion');
    const before = await f.read();
    await f.seek(at);
    await f.timeline.focus();
    await page.keyboard.press('F6');
    await expect(page.getByRole('alert')).toHaveCount(0);
    const q = await f.read(),
      key = q.layers[0].keys.find((k) => k.frame === at)!;
    expect(key).toBeTruthy();
    expect(key.shapes[0].symbolId).toBe(before.layers[0].keys[0].shapes[0].symbolId);
    expect(q.symbols).toEqual(before.symbols);
    await expect.poll(() => f.pixel(25 + at * 10, 35 + at * 5)).toEqual([255, 0, 0, 255]);
    await page.keyboard.press('Control+z');
    await expect.poll(f.read).toEqual(before);
    await page.keyboard.press('Control+Shift+z');
    await expect.poll(f.read).toEqual(q);
  });
test('changing an inserted symbol key updates the real tween on both sides', async ({ page }) => {
  const f = await setup(page);
  await f.convert('motion');
  await f.seek(4);
  await f.timeline.focus();
  await page.keyboard.press('F6');
  const b = (await f.canvas.boundingBox())!;
  await page.mouse.click(b.x + b.width / 2 - 150 + 75, b.y + b.height / 2 - 100 + 65);
  await page.getByLabel('Shape X', { exact: true }).fill('80');
  await page.getByLabel('Shape X', { exact: true }).press('Tab');
  await expect(page.getByRole('alert')).toHaveCount(0);
  const q = await f.read();
  expect(q.layers[0].keys.find((k) => k.frame === 4)!.shapes[0].x).toBe(80);
  await f.seek(2);
  await expect.poll(() => f.pixel(55, 45)).toEqual([255, 0, 0, 255]);
  await f.seek(6);
  await expect.poll(() => f.pixel(95, 65)).toEqual([255, 0, 0, 255]);
});

async function tweenSymbolPoint(canvas: Locator) {
  const box = (await canvas.boundingBox())!;
  return [box.x + box.width / 2 - 75, box.y + box.height / 2 - 35] as const;
}

for (const mode of ['active', 'visible'] as const) {
  test(`clicking empty stage space on a non-keyframe leaves the timeline alone in ${mode} mode`, async ({ page }) => {
    const f = await setup(page, 'symbol');
    await f.convert('motion');
    const before = await f.read();
    await page.getByLabel('Layers to select from', { exact: true }).selectOption(mode);
    // Frame 10 holds the last authored pose. Frame 5 is interpolated.
    for (const frame of [9, 4]) {
      await f.seek(frame);
      await expect(page.getByRole('alert')).toHaveCount(0);
      expect(await f.read()).toEqual(before);
    }
    await expect.poll(() => f.pixel(75, 65)).toEqual([255, 0, 0, 255]);
    const box = (await f.canvas.boundingBox())!;
    const blank = [box.x + box.width / 2 + 70, box.y + box.height / 2 + 50] as const;
    await page.mouse.click(...blank);
    await expect(page.getByRole('alert')).toHaveCount(0);
    await page.mouse.click(...await tweenSymbolPoint(f.canvas));
    await expect(page.getByLabel('Shape X', { exact: true })).toHaveValue('60');
    await page.mouse.click(...blank);
    await expect(page.getByLabel('Shape X', { exact: true })).toHaveCount(0);
    await page.mouse.click(...blank);
    await expect(page.getByRole('alert')).toHaveCount(0);
    expect(await f.read()).toEqual(before);
  });
}

test('F7 starts a blank exposure inside a live tween and supports undo and redo', async ({page}) => {
  const f = await setup(page, 'symbol');
  await f.convert('motion');
  const before = await f.read();
  await f.seek(4);
  await f.timeline.press('F7');
  await expect(page.getByRole('alert')).toHaveCount(0);
  const edited = await f.read();
  expect(edited.layers[0].keys.map(key => key.frame)).toEqual([0, 3, 4, 8, 10]);
  expect(edited.layers[0].keys.find(key => key.frame === 4)?.shapes).toEqual([]);
  expect(edited.layers[0].liveMotionSpans?.map(span => [span.start, span.end])).toEqual([[0, 3]]);
  expect(edited.layers[0].keys.find(key => key.frame === 8)).toEqual(before.layers[0].keys[1]);
  expect(edited.duration).toBe(before.duration);
  await f.timeline.press('Control+z');
  await expect.poll(f.read).toEqual(before);
  await f.timeline.press('Control+Shift+z');
  await expect.poll(f.read).toEqual(edited);
});

test('Add new folder works between tween keys without changing the animation', async ({ page }) => {
  const f = await setup(page, 'symbol');
  await f.convert('motion');
  await f.seek(4);
  await expect(page.getByLabel('Live stage status')).toContainText('read-only');
  const before = await f.read();
  await page.getByRole('button', { name: 'Add new folder', exact: true }).click();
  await page.getByLabel('Folder name', { exact: true }).fill('Characters');
  await page.getByRole('button', { name: 'Create folder', exact: true }).click();
  const row = page.getByRole('group', { name: 'Folder row Characters', exact: true });
  await expect(row).toBeVisible();
  const created = await f.read();
  expect(created).toEqual({ ...before, folders: [{ id: expect.any(String), name: 'Characters' }] });

  await row.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Folder properties…', exact: true }).click();
  await page.getByLabel('Folder name', { exact: true }).fill('Cast');
  await page.getByRole('button', { name: 'Update folder', exact: true }).click();
  await expect(page.getByRole('group', { name: 'Folder row Cast', exact: true })).toBeVisible();
  expect(await f.read()).toEqual({ ...created, folders: [{ ...created.folders![0], name: 'Cast' }] });
  await f.timeline.press('Control+z');
  await expect.poll(f.read).toEqual(created);
  await f.timeline.press('Control+z');
  await expect.poll(f.read).toEqual(before);
  await f.timeline.press('Control+Shift+z');
  await expect.poll(f.read).toEqual(created);
});

for (const layers of ['active', 'visible'] as const) {
  test(`selecting a live tween symbol in ${layers} layers authors a key only on edit`, async ({ page }) => {
    const f = await setup(page, 'symbol');
    await f.convert('motion');
    const original = await f.read();
    await page.getByLabel('Layers to select from', { exact: true }).selectOption(layers);
    await f.seek(4);
    if (layers === 'visible') {
      const other = await f.point(4, 0);
      await page.mouse.click(other.x, other.y);
    }
    await expect(page.getByLabel('Live stage status')).toContainText('read-only');
    await expect.poll(() => f.pixel(75, 65)).toEqual([255, 0, 0, 255]);
    await page.mouse.move(...await tweenSymbolPoint(f.canvas));
    await page.mouse.down();
    await f.canvas.press('Escape');
    await page.mouse.up();
    expect(await f.read()).toEqual(original);
    const point = await tweenSymbolPoint(f.canvas);
    await page.mouse.click(...point);

    const x = page.getByLabel('Shape X', { exact: true });
    await expect(x).toHaveValue('60');
    await expect(x).toBeEnabled();
    expect(await f.read()).toEqual(original);
    await x.focus();
    await x.press('Tab');
    expect(await f.read()).toEqual(original);
    await expect.poll(async () => {
      const [red, green, blue, alpha] = await f.pixel(75, 65);
      return red > 200 && green < 60 && blue < 60 && alpha === 255;
    }).toBe(true);

    await x.fill('80');
    await x.press('Tab');
    await expect.poll(async () => (await f.read()).layers[0].keys[1].shapes[0].x).toBe(80);
    await expect(page.getByRole('alert')).toHaveCount(0);
    await f.canvas.press('Control+z');
    await expect.poll(f.read).toEqual(original);
    await f.canvas.press('Control+Shift+z');
    await expect.poll(async () => (await f.read()).layers[0].keys[1].shapes[0].x).toBe(80);
    const keyed = await f.read();
    expect(keyed.layers[0].keys.map(key => key.frame)).toEqual([0, 4, 8, 10]);
    expect(keyed.layers[0].keys[1].shapes[0]).toMatchObject({ kind: 'symbol', x: 80, y: 50 });
    expect(keyed.layers[0].keys.filter(key => key.frame !== 4)).toEqual(original.layers[0].keys);
    expect(keyed.layers[0].liveMotionSpans?.map(({ start, end }) => [start, end])).toEqual([[0, 4], [4, 8]]);
    expect(keyed.layers[1]).toEqual(original.layers[1]);
    expect(keyed.symbols).toEqual(original.symbols);
    await f.canvas.press('Control+z');
    await expect.poll(f.read).toEqual(original);
  });
}

for (const layers of ['active', 'visible'] as const) {
  test(`renaming a held symbol in ${layers} layers updates its placement without adding a key`, async ({ page }) => {
    const f = await setup(page, 'symbol');
    await page.getByLabel('Layers to select from', { exact: true }).selectOption(layers);
    await f.seek(4);
    const original = await f.read();
    const box = (await f.canvas.boundingBox())!;
    await page.mouse.click(box.x + box.width / 2 - 115, box.y + box.height / 2 - 55);
    const name = page.getByLabel('Symbol instance name', { exact: true });
    await expect(name).toBeEnabled();
    expect(await f.read()).toEqual(original);
    await name.fill('hero');
    await name.press('Tab');
    const renamed = structuredClone(original);
    for (const key of renamed.layers[0].keys) {
      if (key.shapes.length) key.shapes[0].instanceName = 'hero';
    }
    await expect.poll(f.read).toEqual(renamed);
    await name.fill('');
    await name.press('Tab');
    await expect.poll(f.read).toEqual(original);
    await f.canvas.press('Control+z');
    await expect.poll(f.read).toEqual(renamed);
    await f.canvas.press('Control+z');
    await expect.poll(f.read).toEqual(original);
  });
}

for (const layers of ['active', 'visible'] as const) {
  test(`moving a held symbol in ${layers} layers keys the move at the playhead`, async ({ page }) => {
    const f = await setup(page, 'symbol');
    await page.getByLabel('Layers to select from', { exact: true }).selectOption(layers);
    await f.seek(4);
    const original = await f.read();
    const box = (await f.canvas.boundingBox())!;
    const x = box.x + box.width / 2 - 118, y = box.y + box.height / 2 - 58;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 24, y + 8, { steps: 4 });
    await page.mouse.up();
    await expect.poll(async () => (await f.read()).layers[0].keys.find(key => key.frame === 4)?.shapes[0].x).toBe(44);
    const after = await f.read();
    expect(after.layers[0].keys.filter(key => key.frame !== 4)).toEqual(original.layers[0].keys);
    await f.canvas.press('Control+z');
    await expect.poll(f.read).toEqual(original);
  });
}

for (const mode of ['active', 'visible'] as const)
test(`a fully transparent tween symbol can be selected at its sampled position in ${mode} mode`, async ({ page }) => {
  const f = await setup(page, 'symbol');
  await f.convert('motion');
  for (const [frame, x, y] of [[0, 38, 48], [8, 115, 87]]) {
    await f.seek(frame);
    const box = (await f.canvas.boundingBox())!;
    await page.mouse.click(box.x + box.width / 2 + x - 150, box.y + box.height / 2 + y - 100);
    await page.getByLabel('Add effect', { exact: true }).selectOption('opacity');
    const opacity = page.getByLabel('Object opacity', { exact: true });
    await opacity.fill('0');
    await opacity.press('Tab');
  }
  const before = await f.read();
  await page.getByLabel('Layers to select from', { exact: true }).selectOption(mode);
  await f.seek(4);
  await expect(page.getByLabel('Live stage status')).toContainText('Click a tween symbol');
  await expect.poll(() => f.pixel(75, 65)).toEqual([255, 255, 255, 255]);
  const [x, y] = await tweenSymbolPoint(f.canvas);
  await page.mouse.click(x - 45, y);
  expect(await f.read()).toEqual(before);
  await page.mouse.click(...await tweenSymbolPoint(f.canvas));
  await expect(page.getByLabel('Shape X', { exact: true })).toHaveValue('60');
  expect(await f.read()).toEqual(before);
  await f.canvas.press('ArrowRight');
  await expect.poll(async () => (await f.read()).layers[0].keys.find(key => key.frame === 4)?.shapes[0]).toMatchObject({ kind: 'symbol', opacity: 0, x: 61 });
  await f.canvas.press('Control+z');
  await expect.poll(f.read).toEqual(before);
});

for (const layers of ['active', 'visible'] as const) {
  test(`dragging a sampled symbol scale handle in ${layers} layers keys only a changed transform`, async ({ page }) => {
    const f = await setup(page, 'symbol');
    await f.convert('motion');
    await page.getByLabel('Layers to select from', { exact: true }).selectOption(layers);
    await f.seek(4);
    await expect.poll(() => f.pixel(75, 65)).toEqual([255, 0, 0, 255]);
    const original = await f.read();
    await page.mouse.click(...await tweenSymbolPoint(f.canvas));
    const [x, y] = await tweenSymbolPoint(f.canvas);
    const corner = { x: x + 25, y: y + 25 };
    await page.mouse.move(corner.x, corner.y);
    await page.mouse.down();
    await page.mouse.move(corner.x + 12, corner.y + 12);
    await page.mouse.move(corner.x, corner.y);
    await page.mouse.up();
    expect(await f.read()).toEqual(original);
    await page.mouse.down();
    await page.mouse.move(corner.x + 12, corner.y + 12);
    await page.mouse.up();
    await expect.poll(async () => (await f.read()).layers[0].keys.find(key => key.frame === 4)?.shapes[0].transform?.[0] ?? 1).toBeGreaterThan(1);
    await f.canvas.press('Control+z');
    await expect.poll(f.read).toEqual(original);
  });
}

test('double-clicking a live tween symbol opens the shared editor from its current pose', async ({ page }) => {
  const f = await setup(page, 'symbol');
  await f.convert('motion');
  await page.getByLabel('Layers to select from', { exact: true }).selectOption('visible');
  await f.seek(4);
  await expect(page.getByLabel('Live stage status')).toContainText('read-only');
  await expect.poll(() => f.pixel(75, 65)).toEqual([255, 0, 0, 255]);
  await page.mouse.dblclick(...await tweenSymbolPoint(f.canvas));
  await expect(page.getByRole('main', { name: 'Symbol editing workspace', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Cancel symbol editing', exact: true }).click();
  expect((await f.read()).layers[0].keys.map(key => key.frame)).toEqual([0, 8, 10]);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('nudging on the frame after an open motion tween carries its settings to the new key', async ({ page }) => {
  const f = await setup(page, 'object', false);
  await f.convert('motion');
  const opened = await f.read();
  const start = opened.layers[0].keys[0];
  expect(start.openMotionTween).toBeDefined();
  await f.seek(1);
  const box = (await f.canvas.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2 - 150 + 30, box.y + box.height / 2 - 100 + 40);
  await f.canvas.press('ArrowRight');
  await expect.poll(async () => (await f.read()).layers[0].keys.map(key => key.frame)).toEqual([0, 1]);
  const [original, moved] = (await f.read()).layers[0].keys;
  expect(original).toEqual(start);
  expect(moved.openMotionTween).toEqual(start.openMotionTween);
  expect(moved.shapes[0].x).toBe(start.shapes[0].x + 1);
  await f.canvas.press('Control+z');
  await expect.poll(f.read).toEqual(opened);
});

test('dragging on an automatically converted tween inserts a key and updates both sides', async ({ page }) => {
  const f = await setup(page);
  await f.convert('motion');
  await f.seek(4);
  await expect(page.getByLabel('Live stage status', { exact: true })).toContainText('read-only');
  const before = await f.read();
  const b = (await f.canvas.boundingBox())!;
  const x = b.x + b.width / 2 - 150 + 75, y = b.y + b.height / 2 - 100 + 65;
  await page.keyboard.down('Alt');
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 20, y, { steps: 3 });
  await page.mouse.up();
  await page.keyboard.up('Alt');
  const edited = await f.read();
  expect(edited.layers[0].keys.map(key => key.frame)).toEqual([0, 4, 8, 10]);
  expect(edited.layers[0].keys[1].shapes[0].x).toBe(80);
  expect(edited.layers[0].keys.filter(key => key.frame !== 4)).toEqual(before.layers[0].keys);
  expect(edited.symbols).toEqual(before.symbols);
  await f.seek(2);
  await expect.poll(() => f.pixel(55, 45)).toEqual([255, 0, 0, 255]);
  await f.seek(6);
  await expect.poll(() => f.pixel(95, 65)).toEqual([255, 0, 0, 255]);
});

for (const command of ['keyboard', 'context menu']) {
  test(`clearing a moved motion tween key rejoins the tween using the ${command}`, async ({ page }) => {
    const f = await setup(page);
    await f.convert('motion');
    const original = await f.read();
    await f.seek(4);
    await expect(page.getByLabel('Live stage status', { exact: true })).toContainText('read-only');
    const b = (await f.canvas.boundingBox())!;
    const x = b.x + b.width / 2 - 150 + 75, y = b.y + b.height / 2 - 100 + 65;
    await page.keyboard.down('Alt');
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 20, y);
    await page.mouse.up();
    await page.keyboard.up('Alt');
    const moved = await f.read();
    expect(moved.layers[0].keys.map(key => key.frame)).toEqual([0, 4, 8, 10]);
    await f.seek(4);
    if (command === 'keyboard') {
      await f.timeline.focus();
      await page.keyboard.press('Shift+F6');
    } else {
      const p = await f.point(4);
      await page.mouse.click(p.x, p.y, { button: 'right' });
      await page.getByRole('menuitem', { name: 'Remove keyframes', exact: true }).click();
    }
    await expect(page.getByRole('alert')).toHaveCount(0);
    await expect.poll(f.read).toEqual(original);
    await page.keyboard.press('Control+z');
    await expect.poll(f.read).toEqual(moved);
    await page.keyboard.press('Control+Shift+z');
    await expect.poll(f.read).toEqual(original);
  });
}

test('lengthening the animation inside a tweened symbol keeps it visible on its parent timeline', async ({ page }) => {
  const f = await setup(page, 'symbol', true, false, false, 'plain', true);
  await f.convert('motion');
  const before = await f.read();
  const stage = (await f.canvas.boundingBox())!;
  await page.mouse.dblclick(stage.x + stage.width / 2 - 110, stage.y + stage.height / 2 - 50);
  const save = page.getByRole('button', { name: 'Save and return to scene', exact: true });
  await expect(save).toBeVisible();
  const last = await f.point(1, 0);
  await page.mouse.click(last.x, last.y);
  await f.timeline.press('F5');
  await save.click();
  await expect(save).toHaveCount(0);
  expect((await f.read()).symbols![0].timeline!.duration).toBe(3);
  for (const [frame, color] of [[3, [255, 0, 0, 255]], [4, [0, 0, 255, 255]], [8, [255, 0, 0, 255]]] as const) {
    await f.seek(frame);
    await expect.poll(() => f.pixel(25 + frame * 10, 35 + frame * 5)).toEqual([...color]);
  }
  await f.canvas.press('Control+z');
  await expect.poll(f.read).toEqual(before);
});

test('changing a tween key from Graphic to Movie Clip keeps its motion and neighboring instance types', async ({ page }) => {
  const f = await setup(page, 'symbol', true, false, false, 'plain', true);
  await f.convert('motion');
  await f.seek(6);
  await f.timeline.press('F6');
  await f.seek(4);
  await f.timeline.press('F6');
  const before = await f.read();
  const type = page.getByLabel('Symbol instance type', { exact: true });
  await type.selectOption('movie');
  await expect(page.getByRole('alert')).toHaveCount(0);
  const converted = await f.read();
  const keys = converted.layers[0].keys;
  expect(keys.map(key => [key.frame, key.shapes[0]?.symbolPlayback?.mode]))
    .toEqual([[0, 'loop'], [4, 'movie'], [6, 'loop'], [8, 'loop'], [10, undefined]]);
  expect(converted.layers[0].liveMotionSpans?.map(span => span.id))
    .toEqual(before.layers[0].liveMotionSpans?.map(span => span.id));
  expect(converted.symbols).toEqual(before.symbols);
  await type.selectOption('graphic');
  await expect.poll(async () => (await f.read()).layers[0].keys[1].shapes[0].symbolPlayback?.mode).toBe('loop');
  await f.canvas.press('Control+z');
  await expect.poll(f.read).toEqual(converted);
  await f.canvas.press('Control+z');
  await expect.poll(f.read).toEqual(before);
  await f.canvas.press('Control+Shift+z');
  await expect.poll(f.read).toEqual(converted);
  for (const frame of [3, 5, 7]) {
    await f.seek(frame);
    await expect.poll(async () => {
      const [r, g, b, a] = await f.pixel(25 + frame * 10, 35 + frame * 5);
      return g === 0 && a === 255 && ((r === 255 && b === 0) || (r === 0 && b === 255));
    }).toBe(true);
  }
  await f.seek(5);
  await f.timeline.press('F6');
  await expect.poll(async () => (await f.read()).layers[0].keys.find(key => key.frame === 5)?.shapes[0].symbolPlayback)
    .toEqual({ mode: 'movie', firstFrame: 0 });
  await f.canvas.press('Control+z');
  await expect.poll(f.read).toEqual(converted);
});

test('a graphic playback change at a tween key takes effect at that key', async ({ page }) => {
  const f = await setup(page, 'symbol', true, false, false, 'plain', true);
  await f.convert('motion');
  const before = await f.read();
  await f.seek(4);
  await f.timeline.press('F6');
  const split = await f.read();
  const playback = page.getByLabel('Symbol playback', { exact: true });
  await playback.selectOption('single');
  await expect(playback).toHaveValue('single');
  const edited = await f.read();
  expect(edited.layers[0].keys.map(key => key.shapes[0]?.symbolPlayback?.mode))
    .toEqual(['loop', 'single', 'loop', undefined]);
  for (const [frame, color] of [[3, [0, 0, 255, 255]], [4, [255, 0, 0, 255]],
    [5, [255, 0, 0, 255]], [9, [0, 0, 255, 255]]] as const) {
    await f.seek(frame);
    await expect.poll(() => f.pixel(25 + Math.min(frame, 8) * 10, 35 + Math.min(frame, 8) * 5))
      .toEqual([...color]);
  }
  await f.seek(6);
  await f.timeline.press('F6');
  expect((await f.read()).layers[0].keys.map(key => key.frame)).toEqual([0, 4, 6, 8, 10]);
  await f.seek(7);
  await expect.poll(() => f.pixel(95, 70)).toEqual([255, 0, 0, 255]);
  await f.canvas.press('Control+z');
  await expect.poll(f.read).toEqual(edited);
  await f.canvas.press('Control+z');
  await expect.poll(f.read).toEqual(split);
  await f.canvas.press('Control+z');
  await expect.poll(f.read).toEqual(before);
});
test('a source edit after detached symbol/span creation rejects the entire automatic publication', async ({
  page,
}) => {
  const f = await setup(page);
  await page.evaluate(() => {
    const native = structuredClone;
    Object.assign(window, { autoTweenHook: 0 });
    window.structuredClone = ((value: unknown, ...rest: unknown[]) => {
      const result = Reflect.apply(native, window, [value, ...rest]) as Project;
      if (
        !(window as unknown as { autoTweenHook: number }).autoTweenHook &&
        result?.symbols?.some((s) => s.name === 'Tween 1') &&
        result.layers?.[0]?.liveMotionSpans?.length
      ) {
        (window as unknown as { autoTweenHook: number }).autoTweenHook++;
        const input = document.querySelector('[aria-label="Layer name"]') as HTMLInputElement;
        input.value = 'User layer edit';
        input.dispatchEvent(new Event('change', { bubbles: true }));
      }
      return result;
    }) as typeof native;
  });
  await f.convert('motion');
  expect(
    await page.evaluate(() => (window as unknown as { autoTweenHook: number }).autoTweenHook),
  ).toBe(1);
  const expected = structuredClone(f.p);
  expected.layers[0].name = 'User layer edit';
  expect(await f.read()).toEqual(expected);
  await expect(page.getByRole('alert')).toBeVisible();
});

for (const layers of ['active', 'visible'] as const)
  test(`a selection converted to a motion tween in ${layers} layers can be transformed at once`, async ({ page }) => {
    const f = await setup(page, 'object');
    await page.getByLabel('Layers to select from', { exact: true }).selectOption(layers);
    const box = (await f.canvas.boundingBox())!;
    const at = (x: number, y: number) => ({ x: box.x + box.width / 2 + x - 150, y: box.y + box.height / 2 + y - 100 });
    const art = at(40, 50);
    await page.mouse.click(art.x, art.y);
    await f.convert('motion');
    // The new tween symbol replaces the old selection, so its handles respond.
    await expect(page.getByText(layers === 'visible' ? '1 cross-layer members selected' : '1 selected on layer', { exact: true })).toBeVisible();
    const corner = at(60, 70);
    await page.mouse.move(corner.x, corner.y);
    await page.mouse.down();
    await page.mouse.move(corner.x + 20, corner.y + 20, { steps: 4 });
    await page.mouse.up();
    await expect.poll(async () => (await f.read()).layers[0].keys[0].shapes[0]).toMatchObject({ kind: 'symbol', transform: [1.5, 0, 0, 1.5] });
    // Effects apply to the new symbol straight away, Opacity included.
    await page.getByLabel('Add effect', { exact: true }).selectOption('opacity');
    const opacity = page.getByLabel('Object opacity', { exact: true });
    await opacity.fill('40');
    await opacity.press('Enter');
    await expect.poll(async () => (await f.read()).layers[0].keys[0].shapes[0].opacity).toBe(0.4);
  });
