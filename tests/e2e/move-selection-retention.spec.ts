import { test, expect, type Page } from '@playwright/test';
import { newProject, validateProject, type Project, type Point, type Vector } from '../../packages/document/src';
import { holdGeometry, pendingGeometry, releaseGeometry } from './held-worker';
import { worldPaths } from '../../packages/geometry/src/drawing';
import { DEFAULT_FRAME_WIDTH } from '../../apps/editor/src/timeline-zoom';

const rect = (id = 'art', x = 40, y = 60, fill = '#ff0000'): Vector => ({
  id,
  kind: 'rectangle',
  x,
  y,
  width: 100,
  height: 80,
  rotation: 0,
  fill,
  stroke: '#000000',
  strokeWidth: 0,
  points: [],
});
async function setup(
  page: Page,
  mode: 'object' | 'merge',
  kind = 'fill',
  multiple = false,
  held = false,
) {
  const p = newProject();
  p.width = 400;
  p.height = 260;
  p.layers[0].drawingMode = mode;
  const art = rect();
  if (kind === 'line' || kind.startsWith('crossing-lines') || kind === 'curve' || kind === 'curve-over-fill') {
    art.kind = kind === 'curve' || kind === 'curve-over-fill' ? 'bezier' : 'path';
    art.y = 80;
    art.fillEnabled = false;
    art.stroke = '#ff0000';
    art.strokeWidth = 6;
    art.points = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    ];
    if (kind === 'curve' || kind === 'curve-over-fill') {
      art.points = [];
      art.nodes = [
        { x: 0, y: 0, out: { x: 30, y: 10 } },
        { x: 100, y: 0, in: { x: 70, y: -10 } },
      ];
      art.drawingMode = 'merge';
    }
  }
  if (kind === 'symbol') {
    p.symbols = [
      { id: 'symbol', name: 'Art', width: 100, height: 80, shapes: [{ ...rect(), x: 0, y: 0 }] },
    ];
    art.kind = 'symbol';
    art.symbolId = 'symbol';
  }
  p.layers[0].keys[0].shapes = [art];
  if (kind.startsWith('crossing-lines'))
    p.layers[0].keys[0].shapes.push({ ...art, id:'vertical', x:260, y:60, width:0, height:100,
      points:[{x:0,y:0},{x:0,y:100}] });
  if (kind === 'crossing-lines-with-paint')
    p.layers[0].keys[0].shapes.push(rect('remote-paint',45,175,'#0000ff'));
  if (kind === 'curve-over-fill') p.layers[0].keys[0].shapes.push(rect('back',180,60,'#0000ff'));
  if (multiple) p.layers[0].keys[0].shapes.push(rect('second', 220));
  if (kind === 'overlap')
    p.layers[0].keys[0].shapes.push({ ...rect('above', 130, 60, '#0000ff'), width: 100 });
  validateProject(p);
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
  await page.getByRole('combobox', { name: 'Zoom', exact: true }).selectOption('1');
  const canvas = page.getByLabel('Drawing stage', { exact: true }),
    read = () =>
      page.evaluate(
        () => JSON.parse((document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Control',bubbles:true})),localStorage.getItem('splash-recovery-v1'))!).project as Project,
      );
  const screen = async (q: Point) => {
    const b = (await canvas.boundingBox())!;
    return { x: b.x + b.width / 2 + q.x - 200, y: b.y + b.height / 2 + q.y - 130 };
  };
  const drag = async (a: Point, b: Point) => {
    const x = await screen(a),
      y = await screen(b);
    await page.mouse.move(x.x, x.y);
    await page.mouse.down();
    await page.mouse.move(y.x, y.y, { steps: 5 });
    await page.mouse.up();
    if (!held) await expect(page.locator('main.editor')).not.toHaveAttribute('inert', '');
  };
  const pixel = (q: Point) =>
    canvas.evaluate((c, q) => {
      const n = c as HTMLCanvasElement;
      return Array.from(
        n
          .getContext('2d')!
          .getImageData(
            Math.round(n.width / 2 + (q.x - 200) * devicePixelRatio),
            Math.round(n.height / 2 + (q.y - 130) * devicePixelRatio),
            1,
            1,
          ).data,
      );
    }, q);
  return {
    p,
    canvas,
    read,
    screen,
    drag,
    pixel,
    settle: () => expect(page.locator('main.editor')).not.toHaveAttribute('inert', ''),
  };
}

for (const [mode, kind] of [
  ['object', 'fill'],
  ['merge', 'overlap'],
] as const) {
  test(`${mode} move on a held frame creates a new keyframe`, async ({ page }) => {
    const f = await setup(page, mode, kind, true);
    const timeline = page.getByLabel('Timeline frames', { exact: true });
    const at = { x: 65, y: 85 };
    const destination = { x: 115, y: 155 };
    const red = [255, 0, 0, 255];
    const white = [255, 255, 255, 255];
    const goTo = async (frame: number) => {
      await timeline.click({ position: { x: (frame + 0.5) * DEFAULT_FRAME_WIDTH, y: 10 } });
      await expect(page.getByLabel('Go to frame', { exact: true })).toHaveValue(String(frame + 1));
    };

    await goTo(5);
    const point = await f.screen(at);
    await page.mouse.click(point.x, point.y);
    await expect(page.getByLabel('Shape X', { exact: true })).toHaveValue('40');
    expect((await f.read()).layers[0].keys.map(key => key.frame)).toEqual([0]);
    await expect.poll(() => f.pixel(at)).toEqual(red);
    await expect.poll(() => f.pixel(destination)).toEqual(white);

    const end = await f.screen(destination);
    await page.mouse.move(point.x, point.y);
    await page.mouse.down();
    await page.mouse.move(end.x, end.y);
    await page.mouse.move(point.x, point.y);
    await page.mouse.up();
    expect(await f.read()).toEqual(f.p);
    await expect.poll(() => f.pixel(at)).toEqual(red);

    await f.drag(at, destination);
    await expect.poll(async () => (await f.read()).layers[0].keys.map(key => key.frame)).toEqual([0, 5]);
    const moved = await f.read();
    const original = f.p.layers[0].keys[0];
    expect(moved.layers[0].keys[0]).toEqual(original);
    expect(moved.layers[0].keys[1].shapes.find(shape => shape.id === 'art')).toMatchObject({ x: 90, y: 130 });
    expect(moved.layers[0].keys[1].shapes.filter(shape => shape.id !== 'art'))
      .toEqual(original.shapes.filter(shape => shape.id !== 'art'));
    await expect.poll(() => f.pixel(at)).toEqual(white);
    await expect.poll(() => f.pixel(destination)).toEqual(red);

    await goTo(0);
    await expect.poll(() => f.pixel(at)).toEqual(red);
    await expect.poll(() => f.pixel(destination)).toEqual(white);
    await goTo(5);
    await expect.poll(() => f.pixel(destination)).toEqual(red);
    await f.canvas.focus();
    await page.keyboard.press('Control+z');
    await expect.poll(f.read).toEqual(f.p);
    await expect.poll(() => f.pixel(at)).toEqual(red);

    await goTo(5);
    await page.mouse.click(point.x, point.y);
    await page.keyboard.press('ArrowRight');
    await expect.poll(async () => (await f.read()).layers[0].keys.map(key => key.frame)).toEqual([0, 5]);
    const nudged = (await f.read()).layers[0].keys;
    expect(nudged[0]).toEqual(original);
    expect(nudged[1].shapes.find(shape => shape.id === 'art')).toMatchObject({ x: 41, y: 60 });
    await page.keyboard.press('Control+z');
    await expect.poll(f.read).toEqual(f.p);
  });
}

for (const [mode, kind] of [
  ['merge', 'fill'],
  ['merge', 'line'],
  ['merge', 'curve'],
  ['object', 'fill'],
  ['object', 'symbol'],
] as const)
  test(`${mode} ${kind} retains selection for consecutive moves and keyboard nudges`, async ({
    page,
  }) => {
    const f = await setup(page, mode, kind),
      at = { x: 65, y: kind === 'line' || kind === 'curve' ? 80 : 85 };
    // The Selection tool bends a Merge Drawing line that is not selected, so select it first.
    if (mode === 'merge' && (kind === 'line' || kind === 'curve')) {
      const line = await f.screen(at);
      await page.mouse.click(line.x, line.y);
    }
    await f.drag(at, { x: at.x + 30, y: at.y + 20 });
    const x = page.getByLabel('Shape X', { exact: true });
    await expect(x).toHaveCount(1);
    await expect.poll(async () => Number(await x.inputValue())).toBeCloseTo(70, 4);
    const first = await f.read();
    await f.canvas.focus();
    await page.keyboard.press('ArrowRight');
    await f.settle();
    await expect.poll(async () => Number(await x.inputValue())).toBeCloseTo(71, 4);
    await f.drag({ x: at.x + 31, y: at.y + 20 }, { x: at.x + 51, y: at.y + 30 });
    await expect.poll(async () => Number(await x.inputValue())).toBeCloseTo(91, 4);
    expect(await f.read()).not.toEqual(first);
    await f.canvas.focus();
    // The nudge and the second drag move one floating selection, so they are one Undo step.
    await page.keyboard.press('Control+z');
    await expect.poll(f.read).toEqual(first);
    await page.keyboard.press('Control+z');
    await expect.poll(f.read).toEqual(f.p);
  });

test('dragging a Pencil curve onto a fill and off again leaves the original fill intact', async ({page}) => {
  const f = await setup(page,'merge','curve-over-fill');
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  // The Selection tool bends a Merge Drawing line that is not selected, so select it first. The
  // drag starts away from that click (not a double click) and from the handles at the middle.
  const curve = await f.screen({x:116,y:77});
  await page.mouse.click(curve.x,curve.y);
  await f.drag({x:64,y:83},{x:204,y:83});
  // The curve floats over the fill until it is deselected, so passing over it cuts nothing.
  await expect.poll(()=>f.pixel({x:204,y:83})).toEqual([255,0,0,255]);
  expect(await saved()).toEqual(f.p);
  await f.drag({x:204,y:83},{x:204,y:183});
  await expect.poll(()=>f.pixel({x:230,y:80})).toEqual([0,0,255,255]);
  expect(await saved()).toEqual(f.p);
  await f.canvas.press('Escape');
  await f.settle();
  await expect.poll(async()=>(await f.read()).layers[0].keys[0].shapes).toEqual([
    f.p.layers[0].keys[0].shapes[1], {...f.p.layers[0].keys[0].shapes[0],x:180,y:180}
  ]);
  await f.canvas.press('Control+z');
  await expect.poll(f.read).toEqual(f.p);
});

for (const deselect of ['Escape', 'click'] as const)
test(`deselecting a moved Pencil line with ${deselect} merges the crossing with one undo step`, async ({page}) => {
  await holdGeometry(page);
  const f = await setup(page, 'merge', 'crossing-lines', false, true);
  const readStrokes = async () => (await f.read()).layers[0].keys[0].shapes;
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  // The Selection tool bends a Merge Drawing line that is not selected, so select it first. The
  // drag starts away from that click (not a double click) and from the handles at the middle.
  const line = await f.screen({x:115,y:80});
  await page.mouse.click(line.x,line.y);
  await f.drag({x:65,y:80}, {x:235,y:125});
  // The moved line floats until it is deselected: nothing is published or merged before that.
  expect(await saved()).toEqual(f.p);
  expect(await pendingGeometry(page)).toBe(0);
  if (deselect === 'Escape') await f.canvas.press('Escape');
  else {
    const blank = await f.screen({x:170,y:180});
    await page.mouse.click(blank.x,blank.y);
  }
  await expect.poll(() => pendingGeometry(page)).toBe(1);
  await releaseGeometry(page);
  await expect.poll(async () => (await readStrokes()).length).toBe(4);
  const junction = {x:260,y:125};
  const strokes = await readStrokes();
  expect(strokes.every(shape => shape.kind === 'path' && shape.fillEnabled === false && shape.strokeWidth === 6)).toBe(true);
  for (const shape of strokes) {
    const [points] = worldPaths(shape);
    expect([points[0], points.at(-1)]).toContainEqual(junction);
  }
  const merged = await f.read();
  await f.canvas.press('Control+z');
  await expect.poll(f.read).toEqual(f.p);
  await f.canvas.press('Control+Shift+z');
  await expect.poll(f.read).toEqual(merged);
});

test('Pencil lines merge on deselection across distant paint in their stack', async ({page}) => {
  const f = await setup(page,'merge','crossing-lines-with-paint');
  const original = f.p.layers[0].keys[0].shapes;
  const readArtwork = async () => (await f.read()).layers[0].keys[0].shapes;
  // Select the line before dragging it, away from where the drag starts (not a double click)
  // and from the handles at the middle. The moved line floats until it is deselected, so it is
  // moved and merged in one step.
  const line = await f.screen({x:115,y:80});
  await page.mouse.click(line.x,line.y);
  await f.drag({x:65,y:80},{x:235,y:125});
  const blank = await f.screen({x:175,y:178});
  await page.mouse.click(blank.x,blank.y);
  await expect.poll(async()=>(await readArtwork()).length).toBe(5);
  const artwork = await readArtwork();
  expect(artwork.at(-1)).toEqual(original[2]);
  for (const stroke of artwork.slice(0,-1)) {
    const [points] = worldPaths(stroke);
    expect([points[0],points.at(-1)]).toContainEqual({x:260,y:125});
  }
  await f.canvas.press('Control+z');
  await expect.poll(f.read).toEqual(f.p);
});

test('a malformed stroke merge reply keeps both placed lines editable', async ({page}) => {
  await page.addInitScript(() => {
    const NativeWorker = Worker;
    window.Worker = class extends NativeWorker {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        this.addEventListener('message', event => {
          // A planar drop names the pieces each moved line became; point one at nothing.
          const replacement = event.data?.result?.replacements?.[0];
          if (replacement) replacement[1] = ['not-in-the-reply'];
        });
      }
    };
  });
  const f = await setup(page, 'merge', 'crossing-lines');
  const line = await f.screen({x:115,y:80});
  await page.mouse.click(line.x,line.y);
  await f.drag({x:65,y:80}, {x:235,y:125});
  const placed = await f.read();
  await f.canvas.press('Escape');
  await expect(page.getByRole('alert')).toContainText('invalid paint drop');
  expect(await f.read()).toEqual(placed);
  await f.canvas.press('Control+z');
  await expect.poll(f.read).toEqual(f.p);
});

test('multiple selected objects remain selected and move together after release', async ({
  page,
}) => {
  const f = await setup(page, 'object', 'fill', true);
  await f.canvas.focus();
  await page.keyboard.press('Control+a');
  await f.drag({ x: 65, y: 85 }, { x: 95, y: 105 });
  await f.canvas.focus();
  await page.keyboard.press('ArrowRight');
  await f.settle();
  await expect
    .poll(async () => (await f.read()).layers[0].keys[0].shapes.map((s) => s.x))
    .toEqual([71, 251]);
});

test('multiple rebuilt paint pieces stay selected and move together', async ({ page }) => {
  const f = await setup(page, 'merge', 'fill', true);
  await f.canvas.focus();
  await page.keyboard.press('Control+a');
  await f.drag({ x: 65, y: 85 }, { x: 95, y: 105 });
  await f.canvas.focus();
  await page.keyboard.press('ArrowRight');
  await f.settle();
  await expect.poll(() => f.pixel({ x: 74, y: 100 })).toEqual([255, 0, 0, 255]);
  await expect.poll(() => f.pixel({ x: 254, y: 100 })).toEqual([255, 0, 0, 255]);
  const before = await f.read();
  await page.keyboard.press('ArrowRight');
  await f.settle();
  await expect.poll(f.read).not.toEqual(before);
  expect((await f.read()).layers[0].keys[0].shapes.every((s) => s.x >= 72)).toBe(true);
});

test('selection ownership does not transfer to overlapping unselected foreground paint', async ({
  page,
}) => {
  const f = await setup(page, 'merge', 'overlap');
  await f.drag({ x: 65, y: 85 }, { x: 105, y: 85 });
  // The moved red selection ends at x=180. Sample inside the stationary blue
  // artwork, clear of the antialiased selection outline.
  await expect.poll(() => f.pixel({ x: 185, y: 80 })).toEqual([0, 0, 255, 255]);
  await expect(page.getByLabel('Shape X', { exact: true })).toHaveCount(1);
  await f.drag({ x: 105, y: 85 }, { x: 135, y: 125 });
  await expect.poll(() => f.pixel({ x: 185, y: 80 })).toEqual([0, 0, 255, 255]);
  await expect(page.getByLabel('Shape X', { exact: true })).toHaveCount(1);
});

test('partial paint selection survives successive moves and nudge, and clears on clicking off', async ({
  page,
}) => {
  const f = await setup(page, 'merge');
  await f.drag({ x: 25, y: 45 }, { x: 90, y: 150 });
  await expect(
    page.getByText('Paint region ready: copy, cut or move.', { exact: true }),
  ).toBeVisible();
  await f.drag({ x: 65, y: 90 }, { x: 215, y: 120 });
  await expect.poll(() => f.pixel({ x: 200, y: 130 })).toEqual([255, 0, 0, 255]);
  await f.drag({ x: 215, y: 120 }, { x: 235, y: 135 });
  await expect.poll(() => f.pixel({ x: 214, y: 140 })).toEqual([255, 0, 0, 255]);
  await f.canvas.focus();
  await page.keyboard.press('Shift+ArrowRight');
  await f.settle();
  await expect.poll(() => f.pixel({ x: 214, y: 140 })).toEqual([255, 255, 255, 255]);
  await expect.poll(() => f.pixel({ x: 224, y: 140 })).toEqual([255, 0, 0, 255]);
  const before = await f.read();
  const blank = await f.screen({ x: 380, y: 230 });
  await page.mouse.click(blank.x, blank.y);
  await f.settle();
  // Dropping the region marks it as merged paint and changes nothing else.
  const dropped = await f.read();
  const plain = (project: Project) => project.layers[0].keys[0].shapes.map(({ drawingMode: _, ...shape }) => shape);
  expect(plain(dropped)).toEqual(plain(before));
  await page.keyboard.press('ArrowRight');
  await f.settle();
  expect(await f.read()).toEqual(dropped);
});

test('a failed deselection merge keeps the drop and allows the artwork to be moved again', async ({
  page,
}) => {
  await holdGeometry(page);
  const f = await setup(page, 'merge', 'fill', false, true);
  await f.drag({ x: 65, y: 85 }, { x: 95, y: 105 });
  await expect(page.getByLabel('Shape X', { exact: true })).toHaveValue('70');
  const placed = await f.read();
  expect(await pendingGeometry(page)).toBe(0);
  await f.canvas.press('Escape');
  await expect.poll(() => pendingGeometry(page)).toBe(1);
  await releaseGeometry(page, true);
  await expect(page.getByRole('alert')).toContainText('Simulated merge failure');
  expect(await f.read()).toEqual(placed);
  await page.getByRole('button', { name: 'Dismiss', exact: true }).click();
  await f.drag({ x: 95, y: 105 }, { x: 125, y: 125 });
  await expect(page.getByLabel('Shape X', { exact: true })).toHaveValue('100');
  await f.canvas.press('Escape');
  await expect.poll(() => pendingGeometry(page)).toBe(1);
  await releaseGeometry(page);
  await f.settle();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('malformed rebuilt selection cannot publish artwork and leaves the original selection usable', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const NativeWorker = Worker;
    let invalid = true;
    window.Worker = class extends NativeWorker {
      postMessage(message: unknown, transfer: Transferable[] | StructuredSerializeOptions = []) {
        const m = message as { id: number; shapes: unknown[]; editedPieces?: string[]; planarDrop?: unknown };
        if (invalid && (m.editedPieces || m.planarDrop)) {
          invalid = false;
          document.documentElement.dataset.badMoveSelection = 'yes';
          queueMicrotask(() =>
            this.dispatchEvent(
              new MessageEvent('message', {
                data: { id: m.id, result: { artwork: m.shapes, clearMargin: false, preservedDestination: false } },
              }),
            ),
          );
          return;
        }
        if (Array.isArray(transfer)) super.postMessage(message, transfer);
        else super.postMessage(message, transfer);
      }
    };
  });
  const f = await setup(page, 'merge');
  await f.drag({ x: 65, y: 85 }, { x: 95, y: 105 });
  const placed = await f.read();
  await f.canvas.press('Escape');
  await expect(page.getByRole('alert')).toContainText('invalid paint drop');
  expect(await page.evaluate(() => document.documentElement.dataset.badMoveSelection)).toBe('yes');
  expect(await f.read()).toEqual(placed);
  await page.getByRole('button', { name: 'Dismiss', exact: true }).click();
  await f.drag({ x: 95, y: 105 }, { x: 125, y: 125 });
  await expect(page.getByLabel('Shape X', { exact: true })).toHaveValue('100');
});
