import { test, expect, type Page } from '@playwright/test';
import { newProject, type Project, type Vector } from '../../packages/document/src';
import { symbolInstance } from '../../packages/geometry/src/symbols';
import { exportHTML } from '../../packages/export-web/src';

const square: Vector = { id: 'a', kind: 'rectangle', x: 0, y: 0, width: 100, height: 100, rotation: 0,
  fill: '#ff0000', stroke: '#000000', strokeWidth: 0, points: [] };

/** A Flash-style button (Up red, Over green, Down blue), still or moving slowly on a live tween,
 * directly or inside a movie clip that moves. */
function tweenedButton(kind: 'live' | 'still' | 'movie' = 'live') {
  const p = newProject();
  p.fps = 12;
  p.duration = 48;
  p.symbols = [{ id: 'b', name: 'Button', width: 100, height: 100, shapes: [square],
    buttonStates: { up: 0, over: 1, down: 2, hit: 3 },
    timeline: { duration: 4, keys: [
      { frame: 1, shapes: [{ ...square, fill: '#00ff00' }] },
      { frame: 2, shapes: [{ ...square, fill: '#0000ff' }] },
      { frame: 3, shapes: [{ ...square }] },
    ] } }];
  const instance = { ...symbolInstance(p.symbols[0], 100, 100), id: 'button', instanceName: 'Go' };
  p.layers[0].drawingMode = 'object';
  if (kind === 'movie') {
    p.symbols.push({ id: 'm', name: 'Clip', width: 100, height: 100, defaultPlayback: 'movie',
      shapes: [{ ...symbolInstance(p.symbols[0], 0, 0), id: 'inner', instanceName: 'Go' }] });
    const clip = { ...symbolInstance(p.symbols[1], 100, 100), id: 'clip', instanceName: 'Clip',
      symbolPlayback: { mode: 'movie' as const, firstFrame: 0 } };
    p.layers[0].keys = [{ frame: 0, shapes: [clip] }, { frame: 47, shapes: [{ ...clip, x: 140 }] }];
    p.layers[0].liveMotionSpans = [{ id: 'move', start: 0, end: 47, ease: 'linear', symbolContinuity: 'movies' }];
  } else if (kind === 'live') {
    p.layers[0].keys = [{ frame: 0, shapes: [instance] }, { frame: 47, shapes: [{ ...instance, x: 140 }] }];
    p.layers[0].liveMotionSpans = [{ id: 'move', start: 0, end: 47, ease: 'linear', symbolContinuity: 'graphics' }];
  } else p.layers[0].keys = [{ frame: 0, shapes: [instance] }];
  return p;
}

async function testMovie(page: Page, p: Project) {
  await page.addInitScript(p => localStorage.setItem('splash-recovery-v1', JSON.stringify({ project: p, folder: null, manifest: null })), p);
  await page.goto('/');
  const recover = page.getByRole('button', { name: 'Recover changes', exact: true });
  await expect(recover).toBeVisible({ timeout: 30_000 });
  await recover.click();
  await page.getByLabel('Drawing stage').focus();
  await page.keyboard.press('Control+Enter');
  // A project with live tweens plays in the live Test Movie window.
  const live = p.layers.some(layer => layer.liveMotionSpans?.length);
  const dialog = page.getByRole('dialog', { name: live ? 'Test live movie' : 'Test movie', exact: true });
  if (live) await expect(dialog.getByRole('status', { name: 'Live movie status' })).toContainText('Live movie ready');
  else await expect(page.getByText('WebGL · PixiJS', { exact: true })).toBeVisible();
  const canvas = live ? dialog.getByLabel('Live movie interaction', { exact: true }) : dialog.locator('canvas');
  const b = (await canvas.boundingBox())!;
  const at = (x: number, y: number) => ({ x: b.x + (x * b.width) / p.width, y: b.y + (y * b.height) / p.height });
  const pixel = async (x: number, y: number) => {
    const png = (await canvas.screenshot()).toString('base64');
    return page.evaluate(async ({ encoded, x, y, w, h }) => {
      const image = new Image();
      image.src = 'data:image/png;base64,' + encoded;
      await image.decode();
      const c = document.createElement('canvas');
      c.width = image.width; c.height = image.height;
      const ctx = c.getContext('2d')!;
      ctx.drawImage(image, 0, 0);
      return Array.from(ctx.getImageData((x * c.width) / w, (y * c.height) / h, 1, 1).data);
    }, { encoded: png, x, y, w: p.width, h: p.height });
  };
  return { dialog, at, pixel };
}

for (const kind of ['still', 'live', 'movie'] as const)
  test(`a ${kind} button keeps its Over and Down states and clicks once in Test Movie`, async ({ page }) => {
    // As in Flash, a button moving on a motion tween stays one button for the whole tween.

    const { dialog, at, pixel } = await testMovie(page, tweenedButton(kind));
    // The button moves at most 40 px; its middle (150..190, 150) stays inside it.
    const inside = at(170, 150);
    await page.mouse.move(inside.x, inside.y);
    await expect.poll(() => pixel(175, 150)).toEqual([0, 255, 0, 255]);
    await page.mouse.down();
    await expect.poll(() => pixel(175, 150)).toEqual([0, 0, 255, 255]);
    // Several frames pass while the button is held.
    await page.waitForTimeout(600);
    expect(await pixel(175, 150)).toEqual([0, 0, 255, 255]);
    await page.mouse.up();
    await expect(dialog.getByText(/Activations:\s*1/)).toBeVisible();
    await expect.poll(() => pixel(175, 150)).toEqual([0, 255, 0, 255]);
  });

for (const kind of ['live', 'movie'] as const)
test(`a ${kind} button on a live tween keeps its Over and Down states and clicks once in exported HTML`, async ({ page }) => {
  const p = tweenedButton(kind);
  await page.setContent(exportHTML(p));
  const canvas = page.locator('canvas');
  await expect(canvas).toBeVisible();
  const b = (await canvas.boundingBox())!;
  const at = (x: number, y: number) => ({ x: b.x + (x * b.width) / p.width, y: b.y + (y * b.height) / p.height });
  const pixel = (x: number, y: number) => canvas.evaluate((c: HTMLCanvasElement, [x, y, w, h]) =>
    Array.from(c.getContext('2d')!.getImageData(Math.floor((x * c.width) / w), Math.floor((y * c.height) / h), 1, 1).data),
  [x, y, p.width, p.height]);
  // The button moves at most 40 px; its middle (150..190, 150) stays inside it.
  const inside = at(170, 150);
  await page.mouse.move(inside.x, inside.y);
  await expect.poll(() => pixel(175, 150)).toEqual([0, 255, 0, 255]);
  await page.mouse.down();
  await expect.poll(() => pixel(175, 150)).toEqual([0, 0, 255, 255]);
  // Several frames pass while the button is held.
  await page.waitForTimeout(600);
  expect(await pixel(175, 150)).toEqual([0, 0, 255, 255]);
  await page.mouse.up();
  await expect(canvas).toHaveAttribute('data-activations', '1');
  await expect.poll(() => pixel(175, 150)).toEqual([0, 255, 0, 255]);
});

test('a placed button shows its Up frame on the stage while the timeline plays, as in Flash', async ({ page }) => {
  const p = tweenedButton('still');
  await page.addInitScript(p => localStorage.setItem('splash-recovery-v1', JSON.stringify({ project: p, folder: null, manifest: null })), p);
  await page.goto('/');
  const recover = page.getByRole('button', { name: 'Recover changes', exact: true });
  await expect(recover).toBeVisible({ timeout: 30_000 });
  await recover.click();
  await page.getByRole('combobox', { name: 'Zoom', exact: true }).selectOption('1');
  const stage = page.getByLabel('Drawing stage', { exact: true });
  // The middle of the button, in document coordinates (150, 150).
  const pixel = () => stage.evaluate((canvas: HTMLCanvasElement, [x, y, w, h]) => [...canvas.getContext('2d')!.getImageData(
    Math.round(canvas.width / 2 + (x - w / 2) * devicePixelRatio),
    Math.round(canvas.height / 2 + (y - h / 2) * devicePixelRatio), 1, 1).data], [150, 150, p.width, p.height]);
  const red = [255, 0, 0, 255];
  await expect.poll(pixel).toEqual(red);
  // Frames 1-3 would be the Over, Down and Hit frames if the button played like a graphic.
  const timeline = page.getByLabel('Timeline frames', { exact: true });
  await timeline.focus();
  for (let frame = 1; frame <= 3; frame++) {
    await page.keyboard.press('ArrowRight');
    await expect(page.getByLabel('Go to frame', { exact: true })).toHaveValue(String(frame + 1));
    await expect.poll(pixel).toEqual(red);
  }
  await page.keyboard.press('Home');
  await page.keyboard.press('Enter');
  for (let i = 0; i < 5; i++) {
    await page.waitForTimeout(100);
    expect(await pixel()).toEqual(red);
  }
});

test('new buttons get Flash’s Up, Over, Down and Hit frames, from the Library and from a selection', async ({ page }) => {
  const p = newProject();
  p.layers[0].drawingMode = 'object';
  p.layers[0].keys = [{ frame: 0, shapes: [{ ...square, x: 40, y: 40 }] }];
  await page.addInitScript(p => {
    if (sessionStorage.getItem('buttons-seeded')) return;
    sessionStorage.setItem('buttons-seeded', '1');
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project: p, folder: null, manifest: null }));
  }, p);
  await page.goto('/');
  const recover = page.getByRole('button', { name: 'Recover changes', exact: true });
  await expect(recover).toBeVisible({ timeout: 30_000 });
  await recover.click();
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  const flash = { buttonStates: { up: 0, over: 1, down: 2, hit: 3 }, timeline: { duration: 4,
    frameLabels: [{ frame: 0, name: 'Up' }, { frame: 1, name: 'Over' }, { frame: 2, name: 'Down' }, { frame: 3, name: 'Hit' }] } };
  // Convert to symbol (F8) with the Button type: the selection becomes the Up frame.
  await page.getByLabel('Drawing stage').focus();
  await page.keyboard.press('Control+a');
  await page.keyboard.press('F8');
  const dialog = page.getByRole('dialog', { name: 'Convert selection to symbol', exact: true });
  await dialog.getByLabel('Symbol name', { exact: true }).fill('Play button');
  await dialog.getByLabel('Symbol type', { exact: true }).selectOption('button');
  await dialog.getByRole('button', { name: 'Convert selection', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const converted = (await read()).symbols![0];
  expect(converted).toMatchObject({ name: 'Play button', ...flash });
  expect(converted.shapes).toHaveLength(1);
  expect(converted.timeline!.keys).toEqual([]);
  // Library ＋ New → New button opens a four-frame button at its Up frame.
  const library = page.locator('#dock-body-library');
  await library.getByLabel('New library item', { exact: true }).click();
  await library.getByLabel('New symbol name', { exact: true }).fill('Stop button');
  await library.getByRole('button', { name: 'New button', exact: true }).click();
  const workspace = page.getByRole('main', { name: 'Symbol editing workspace', exact: true });
  await expect(workspace).toBeVisible();
  await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
  const stage = (await page.getByLabel('Drawing stage').boundingBox())!;
  await page.mouse.move(stage.x + stage.width / 2 - 30, stage.y + stage.height / 2 - 30);
  await page.mouse.down();
  await page.mouse.move(stage.x + stage.width / 2 + 30, stage.y + stage.height / 2 + 30, { steps: 4 });
  await page.mouse.up();
  await page.getByRole('button', { name: 'Save and return to scene', exact: true }).click();
  await expect(workspace).toHaveCount(0);
  const created = (await read()).symbols!.find(symbol => symbol.name === 'Stop button')!;
  expect(created).toMatchObject(flash);
  expect(created.shapes.length + created.timeline!.keys.flatMap(key => key.shapes).length).toBeGreaterThan(0);
});
