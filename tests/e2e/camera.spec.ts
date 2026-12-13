import { pathToFileURL } from 'node:url';
import { exportHtmlFromShortcut } from './export-settings';
import { openWebExport, readWebDownload } from './web-export-files';
import { test, expect, type Locator, type Page } from '@playwright/test';
import { symbolInstance } from '../../packages/geometry/src/symbols';
import { newProject, validateProject } from '../../packages/document/src';
import { defaultCamera, defaultDepth } from '../../packages/document/src/camera';
import { exportHTML, exportInteractiveArtworkHTML, exportWebFolder } from '../../packages/export-web/src';

function scene() {
  const p = newProject();
  p.width = 400;
  p.height = 240;
  p.layers[0].keys[0].shapes = [
    {
      id: 'red',
      kind: 'rectangle',
      x: 180,
      y: 100,
      width: 40,
      height: 40,
      rotation: 0,
      fill: '#ff0000',
      stroke: '#000000',
      strokeWidth: 0,
      points: [],
    },
  ];
  return p;
}

function pixel(canvas: Locator, x: number, y = 120) {
  return canvas.evaluate(
    (c: HTMLCanvasElement, [x, y]) => Array.from(c.getContext('2d')!.getImageData(x, y, 1, 1).data),
    [x, y],
  );
}

test('published camera samples held depth, moves the shot, and applies lens effects', async ({
  page,
}) => {
  const p = scene();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  p.layers[0].keys[0].spatial = { depth: { ...defaultDepth, z: 100, resize: true } };
  p.camera = { ...defaultCamera, x: 100, fog: true, fogColor: '#0000ff' };
  await page.setContent(exportHTML(p, 0));
  const surface = page.locator('canvas').first();
  await expect.poll(async () => (await pixel(surface, 122))[0]).toBeLessThan(250);
  const [r, g, b] = await pixel(surface, 122);
  expect(g).toBe(0);
  expect(r).toBeGreaterThan(100);
  expect(b).toBeGreaterThan(20);
  expect(await pixel(surface, 200)).toEqual([255, 255, 255, 255]);
  expect(errors).toEqual([]);
});

test('published camera follows the timeline curve and individual overrides', async ({ page }) => {
  const p = scene();
  p.layers.push({
    ...p.layers[0],
    id: 'shot',
    name: 'Camera',
    cameraLayer: true,
    keys: [
      {
        frame: 0,
        shapes: [],
        spatial: {
          camera: { ...defaultCamera },
          interpolate: true,
          ease: 'out',
          cameraTweens: ['x'],
          cameraEases: {
            x: {
              kind: 'curve',
              points: [
                { x: 0, y: 0, ix: 0, iy: 0, ox: 1 / 3, oy: 0 },
                { x: 1, y: 1, ix: -1 / 3, iy: -2 / 3, ox: 0, oy: 0 },
              ],
            },
          },
        },
      },
      { frame: 10, shapes: [], spatial: { camera: { ...defaultCamera, x: 160, y: 120 } } },
    ],
  });
  await page.setContent(exportHTML(p, 5));
  const surface = page.locator('canvas').first();
  await expect.poll(() => pixel(surface, 160)).toEqual([255, 0, 0, 255]);
  expect(await pixel(surface, 120)).toEqual([255, 255, 255, 255]);
});

test('tilted movie clips use instance depth and focus before export', async ({ page }) => {
  const p = scene(),
    layer = p.layers[0];
  const symbol = {
    id: 'symbol',
    name: 'Card',
    width: 40,
    height: 40,
    defaultPlayback: 'movie' as const,
    shapes: [{ ...layer.keys[0].shapes[0], x: 0, y: 0 }],
  };
  p.symbols = [symbol];
  const card = symbolInstance(symbol, 180, 100);
  card.depth = { ...defaultDepth, z: 346, resize: true, tilt: true, ry: 45 };
  layer.keys[0].shapes = [card];
  p.camera = { ...defaultCamera, x: 80, dof: true, focus: 346, focusRange: 10, blur: 16 };
  await page.setContent(exportHTML(p, 0));
  const surface = page.locator('canvas').first();
  await expect.poll(() => pixel(surface, 160)).toEqual([255, 0, 0, 255]);
  expect(await pixel(surface, 172)).toEqual([255, 255, 255, 255]);
  const blurred = await page.context().newPage();
  p.camera.focus = 0;
  await blurred.setContent(exportHTML(p, 0));
  const blurredPixel = await pixel(blurred.locator('canvas').first(), 160);
  expect(blurredPixel[1]).toBeGreaterThan(0);
  expect(blurredPixel[1]).toBeLessThan(255);
});

test('camera layer, attach, preview controls and detached observer', async ({ page }) => {
  test.setTimeout(150000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript((project) => {
    if (!location.hash)
      localStorage.setItem(
        'splash-recovery-v1',
        JSON.stringify({ project, folder: null, manifest: null }),
      );
  }, scene());
  await page.goto('/');
  const splash = page.getByRole('button', { name: 'Open editor', exact: true });
  const recover = page.getByRole('button', { name: 'Recover changes', exact: true });
  await expect(splash.or(recover)).toBeVisible({ timeout: 100000 });
  if (await splash.isVisible()) await splash.click();
  await recover.click();
  await page.getByText('Canvas camera', { exact: true }).click();
  const projection = page.getByRole('checkbox', {
    name: 'Tween camera Orthographic projection',
    exact: true,
  });
  await expect(projection).not.toBeChecked();
  await projection.check();
  await page.getByRole('button', { name: 'Add camera layer', exact: true }).first().click();
  const attach = page.getByRole('button', { name: 'Attach to camera Layer 1' });
  await expect(attach).toHaveAttribute('aria-pressed', 'true');
  const panel = page.getByRole('region', { name: 'Camera', exact: true });
  const x = panel.getByLabel('Camera X', { exact: true });
  await expect(x).toBeVisible();
  const collapse = page.getByRole('button', { name: 'Collapse Camera panel' });
  await collapse.click();
  await expect(x).toBeHidden();
  await collapse.click();
  await page.getByLabel('Panel options Camera', { exact: true }).click();
  await expect(page.getByLabel('Tab Camera with', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(panel.getByRole('group', { name: 'Rotation', exact: true })).toBeVisible();
  await expect(panel.getByRole('group', { name: 'Lens', exact: true })).toBeVisible();
  await expect(panel.getByRole('group', { name: 'Effects', exact: true })).toBeVisible();
  const tweenBox = (name: string) =>
    panel.getByRole('checkbox', { name: 'Tween camera ' + name, exact: true });
  await expect(tweenBox('Orthographic projection')).toBeChecked();
  await tweenBox('Orthographic projection').uncheck();
  for (const field of ['X', 'Y', 'Z', 'Pitch', 'Yaw', 'Roll'])
    await expect(tweenBox(field)).toBeChecked();
  for (const field of [
    'Zoom',
    'Field of view',
    'Z distance multiplier',
    'Fog',
    'Depth of field',
    'Camera shake',
  ])
    await expect(tweenBox(field)).not.toBeChecked();
  await panel.getByRole('checkbox', { name: 'Fog', exact: true }).check();
  await expect(tweenBox('Fog color')).not.toBeChecked();
  await expect(tweenBox('Fog strength')).not.toBeChecked();
  expect(
    await panel
      .locator('.camera-value')
      .evaluateAll((rows) => rows.every((row) => row.scrollWidth <= row.clientWidth + 1)),
  ).toBe(true);
  await panel.getByRole('checkbox', { name: 'Fog', exact: true }).uncheck();
  await x.fill('80');
  await x.press('Enter');
  const timeline = page.getByLabel('Timeline frames', { exact: true });
  const seek = (frame: number) => timeline.click({ position: { x: frame * 18 + 9, y: 39 } });
  await seek(10);
  await page.keyboard.press('F6');
  await x.fill('160');
  await x.press('Enter');
  await seek(5);
  await expect(x).toHaveValue('120');
  const zoom = panel.getByLabel('Camera Zoom', { exact: true });
  await zoom.fill('135');
  await zoom.press('Enter');
  await seek(0);
  await expect(zoom).toHaveValue('135');
  await seek(10);
  await expect(zoom).toHaveValue('135');
  await seek(5);
  await timeline.press('Control+z');
  await expect(zoom).toHaveValue('100');
  const multiplier = panel.getByLabel('Camera Z distance multiplier', { exact: true });
  const scrub = panel.locator('[data-scrub-for="Camera Z distance multiplier"]');
  await scrub.dispatchEvent('wheel', { deltaY: -100 });
  await expect(multiplier).toHaveValue('1.05');
  await expect.poll(() => page.evaluate(() => {
    const project = JSON.parse(localStorage.getItem('splash-recovery-v1')!).project;
    return project.layers.find((layer: { cameraLayer?: boolean }) => layer.cameraLayer)
      ?.keys.map((key: { frame: number; spatial: { camera: { depthScale: number } } }) =>
        [key.frame, key.spatial.camera.depthScale]);
  })).toEqual([[0, 1.05], [10, 1.05]]);
  await scrub.scrollIntoViewIfNeeded();
  const handle = (await scrub.boundingBox())!;
  await page.mouse.move(handle.x + 4, handle.y + 4);
  await page.mouse.down();
  await page.mouse.move(handle.x + 5, handle.y + 4);
  await page.mouse.up();
  await expect(multiplier).toHaveValue('1.1');
  await timeline.press('Control+z');
  await expect(multiplier).toHaveValue('1.05');
  await timeline.press('Control+z');
  await expect(multiplier).toHaveValue('1');
  const arrowLine = () => pixel(timeline, 3 * 18 + 9, 42);
  const arrowHead = () => pixel(timeline, 10 * 18 - 2, 41);
  const cameraYellow = [246, 206, 83, 255],
    black = [0, 0, 0, 255];
  await expect.poll(arrowLine).toEqual(black);
  await expect.poll(arrowHead).toEqual(black);
  // The held-frame dash belongs after the last key, never under the tween arrow.
  expect(await pixel(timeline, 3 * 18 + 9, 44)).toEqual(cameraYellow);
  expect(await pixel(timeline, 11 * 18 + 9, 44)).toEqual(black);
  await expect(panel.getByRole('button', { name: 'Tween settings…' })).toHaveCount(0);
  await timeline.click({ button: 'right', position: { x: 99, y: 39 } });
  await page.getByRole('menuitem', { name: 'Advanced motion tween settings…', exact: true }).click();
  const tween = page.getByRole('dialog', { name: 'Convert to motion tween' });
  await expect(tween.getByLabel('Tween start frame')).toHaveValue('1');
  await expect(tween.getByLabel('Tween end frame')).toHaveValue('11');
  await tween.getByLabel('Tween easing', { exact: true }).selectOption('in');
  await tween.getByRole('button', { name: 'Create motion tween' }).click();
  await expect(x).toHaveValue('100');
  await timeline.focus();
  await page.keyboard.press('Control+z');
  await expect(x).toHaveValue('120');
  await page.keyboard.press('Control+Shift+z');
  await expect(x).toHaveValue('100');
  await page.getByRole('button', { name: 'Expand Camera editing lanes' }).click();
  const template = page.getByLabel('Tween easing easing template', { exact: true });
  await template.selectOption('out');
  await expect(x).toHaveValue('140');
  await page.getByLabel('Camera tween property').selectOption('x');
  await expect(template).toHaveValue('inherit');
  await template.selectOption('linear');
  await expect(x).toHaveValue('120');
  await tweenBox('X').uncheck();
  await expect(x).toHaveValue('120');
  await expect(template).toHaveValue('held');
  await expect(template).toBeDisabled();
  await tweenBox('X').check();
  await expect(x).toHaveValue('120');
  await expect(template).toHaveValue('linear');
  const segment = page.locator('[data-curve-segment="camera-0"] rect.span');
  const box = (await segment.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 4);
  await expect(template).toHaveValue('custom');
  await template.selectOption('inherit');
  await expect(x).toHaveValue('140');
  await page.getByRole('button', { name: 'Collapse Camera editing lanes' }).click();
  const context = () => timeline.click({ button: 'right', position: { x: 99, y: 39 } });
  await context();
  await page.getByRole('menuitem', { name: 'Edit motion tween easing', exact: true }).click();
  const edit = page.getByRole('dialog', { name: 'Edit motion tween easing' });
  await edit.getByLabel('Tween easing', { exact: true }).selectOption('in-out');
  await edit.getByRole('button', { name: 'Apply easing' }).click();
  await expect(x).toHaveValue('120');
  await context();
  await page.getByRole('menuitem', { name: 'Remove motion tween', exact: true }).click();
  await expect(x).toHaveValue('80');
  await expect.poll(arrowLine).toEqual(cameraYellow);
  await expect.poll(arrowHead).toEqual(cameraYellow);
  await context();
  await page.getByRole('menuitem', { name: 'Convert to motion tween', exact: true }).click();
  await expect(x).toHaveValue('120');
  await expect.poll(arrowHead).toEqual(black);
  await seek(0);
  await expect(x).toHaveValue('80');
  const direction = page.getByLabel('Tween rotation direction', { exact: true });
  await direction.selectOption('clockwise');
  const turns = page.getByLabel('Tween rotation extra turns', { exact: true });
  await turns.fill('1');
  await turns.press('Enter');
  await seek(5);
  await expect(panel.getByLabel('Camera Roll', { exact: true })).toHaveValue('180');
  await seek(0);
  await direction.selectOption('authored');
  await page.getByRole('button', { name: 'Control', exact: true }).click();
  await page.getByRole('button', { name: 'Edit live tween…', exact: true }).click();
  await edit.getByLabel('Tween easing', { exact: true }).selectOption('in');
  await edit.getByRole('button', { name: 'Apply easing' }).click();
  const open = async (name: string) => {
    await page.getByText('Window', { exact: true }).first().click();
    await page.getByRole('button', { name, exact: true }).click();
    return page.getByRole('dialog', { name, exact: true });
  };
  const preview = await open('Camera Preview');
  await expect(preview.getByRole('checkbox', { name: 'Camera path' })).toHaveCount(0);
  await seek(5);
  await expect(x).toHaveValue('100');
  await expect.poll(() => pixel(preview.locator('canvas'), 112)).toEqual([255, 0, 0, 255]);
  await seek(0);
  await expect.poll(() => pixel(preview.locator('canvas'), 120)).toEqual([255, 0, 0, 255]);
  await attach.click();
  await expect.poll(() => pixel(preview.locator('canvas'), 200)).toEqual([255, 0, 0, 255]);
  await attach.click();
  await preview.getByRole('button', { name: 'Control camera' }).click();
  await page.keyboard.down('d');
  await expect.poll(() => pixel(preview.locator('canvas'), 120)).toEqual([255, 255, 255, 255]);
  await page.keyboard.up('d');
  await page.keyboard.press('Escape');
  await expect.poll(async () => Number(await x.inputValue())).toBeGreaterThan(80);
  const observer = await open('3D Preview');
  const [popup] = await Promise.all([
    page.waitForEvent('popup', { timeout: 12000 }),
    observer.getByRole('button', { name: 'Open in its own window' }).click({ timeout: 5000 }),
  ]);
  await expect(popup.getByRole('button', { name: 'Control view' })).toBeVisible({ timeout: 15000 });
  await popup.getByRole('button', { name: 'Dock' }).click();
  await expect(observer).toBeVisible();
  await observer.getByRole('button', { name: 'Close 3D Preview' }).click();
  await preview.getByRole('button', { name: 'Close Camera Preview' }).click();
  await x.fill('80');
  await x.press('Enter');
  let files: Map<string, Buffer>;
  if (process.env.SPLASH_TEST_LICENSE) {
    await page.getByRole('button', { name: 'File', exact: true }).click();
    const [file] = await Promise.all([
      page.waitForEvent('download', { timeout: 20000 }),
      exportHtmlFromShortcut(
        page,
        page.getByRole('button', { name: 'Export HTML animation…', exact: true }),
      ),
    ]);
    files = await readWebDownload(file);
  } else {
    const source = await page.evaluate(
      () => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project,
    );
    files = new Map([...exportWebFolder(source)].map(([path, data]) => [path, Buffer.from(data)]));
  }
  const published = await page.context().newPage();
  published.on('pageerror', (error) => errors.push(error.message));
  await openWebExport(published, files);
  await expect
    .poll(() => pixel(published.locator('canvas').first(), 120))
    .toEqual([255, 0, 0, 255]);
  expect(errors).toEqual([]);
});

test('scrubbing layer and symbol Z updates both previews before release and reuses GPU textures', async ({
  page,
  context,
}) => {
  test.setTimeout(150000);
  await page.setViewportSize({ width: 1700, height: 960 });
  const p = scene(),
    layer = p.layers[0],
    key = layer.keys[0];
  // Detached previews must load their own bitmaps before reusing a texture.
  const dataUrl = await page.evaluate(() => {
    const tile = document.createElement('canvas');
    tile.width = tile.height = 40;
    const ctx = tile.getContext('2d')!;
    ctx.fillStyle = '#ff0000';
    ctx.fillRect(0, 0, 40, 40);
    return tile.toDataURL();
  });
  p.assets.push({
    id: 'tile',
    path: 'assets/bitmaps/tile.png',
    bitmap: { name: 'tile.png', width: 40, height: 40, dataUrl },
  });
  key.shapes[0].fill = '#0000ff';
  key.shapes[0].bitmap = { assetId: 'tile', x: 0, y: 0, width: 40, height: 40 };
  const def = {
    id: 'card',
    name: 'Card',
    width: 40,
    height: 40,
    shapes: [{ ...key.shapes[0], x: 0, y: 0 }],
  };
  p.symbols = [def];
  key.shapes = [symbolInstance(def, 180, 100)];
  layer.drawingMode = 'object';
  p.camera = { ...defaultCamera, x: 80 };
  await context.addInitScript((project) => {
    if (!location.hash)
      localStorage.setItem(
        'splash-recovery-v1',
        JSON.stringify({ project, folder: null, manifest: null }),
      );
    const proto = WebGL2RenderingContext.prototype,
      upload = proto.texImage2D;
    let count = 0;
    proto.texImage2D = new Proxy(upload, {
      apply(target, self, args) {
        document.documentElement.dataset.uploads = String(++count);
        return Reflect.apply(target, self, args);
      },
    });
  }, p);
  await page.goto('/');
  const splash = page.getByRole('button', { name: 'Open editor', exact: true });
  const recover = page.getByRole('button', { name: 'Recover changes', exact: true });
  await expect(splash.or(recover)).toBeVisible({ timeout: 100000 });
  if (await splash.isVisible()) await splash.click();
  await recover.click();
  await page.getByRole('combobox', { name: 'Zoom', exact: true }).selectOption('1');
  page.setDefaultTimeout(12000);
  const open = async (name: string) => {
    await page.getByText('Window', { exact: true }).first().click();
    await page.getByRole('button', { name, exact: true }).click();
    return page.getByRole('dialog', { name, exact: true });
  };
  const shot = await open('Camera Preview');
  const [popup] = await Promise.all([
    page.waitForEvent('popup'),
    shot.getByRole('button', { name: 'Open in its own window' }).click(),
  ]);
  const camera = popup.getByLabel('Preview viewport');
  const observer = (await open('3D Preview')).locator('canvas');
  const snapshot = () => observer.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
  const uploads = () =>
    Promise.all([page, popup].map((win) => win.locator('html').getAttribute('data-uploads')));
  const saved = () =>
    page.evaluate(
      () => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project.layers[0].keys[0],
    );
  for (const owner of ['Camera', 'Layer', 'Symbol']) {
    if (owner === 'Symbol') {
      const stage = (await page.getByLabel('Drawing stage', { exact: true }).boundingBox())!;
      await page.mouse.click(stage.x + stage.width / 2, stage.y + stage.height / 2);
    }
    const label = owner === 'Camera' ? 'Camera X' : owner + ' Z';
    await page
      .getByText(owner === 'Camera' ? 'Canvas camera' : owner + ' depth', { exact: true })
      .click();
    const handle = page.locator('[data-scrub-for="' + label + '"]');
    await handle.hover();
    await expect.poll(() => pixel(camera, 120)).toEqual([255, 0, 0, 255]);
    await expect.poll(uploads).toEqual([expect.any(String), expect.any(String)]);
    const before = await snapshot(),
      counts = await uploads(),
      box = (await handle.boundingBox())!;
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 82, box.y + box.height / 2, { steps: 5 });
    await expect.poll(() => pixel(camera, 120)).toEqual([255, 255, 255, 255]);
    await expect.poll(snapshot).not.toEqual(before);
    expect(await uploads()).toEqual(counts);
    expect((await saved()).spatial?.depth).toBeUndefined();
    expect((await saved()).shapes[0].depth).toBeUndefined();
    if (owner !== 'Symbol') {
      await page.keyboard.press('Escape');
      await page.mouse.up();
      await expect.poll(() => pixel(camera, 120)).toEqual([255, 0, 0, 255]);
      await expect.poll(snapshot).toEqual(before);
    } else {
      await page.mouse.up();
      await expect.poll(async () => (await saved()).shapes[0].depth?.z).toBeGreaterThan(300);
      await page.keyboard.press('Control+z');
      await expect.poll(() => pixel(camera, 120)).toEqual([255, 0, 0, 255]);
    }
  }
});

test('layer and symbol depth switches are independent across the timeline', async ({ page }) => {
  test.setTimeout(150000);
  const p = scene(), layer = p.layers[0];
  const def = { id: 'card', name: 'Card', width: 40, height: 40,
    shapes: [{ ...layer.keys[0].shapes[0], x: 0, y: 0 }] };
  p.symbols = [def];
  const first = symbolInstance(def, 180, 100), second = symbolInstance(def, 40, 100);
  layer.drawingMode = 'object';
  layer.keys = [
    { frame: 0, shapes: [first, second] },
    { frame: 10, shapes: [{ ...first, depth: { ...defaultDepth, z: 160 } }, second] },
  ];
  layer.liveMotionSpans = [
    { id: 'slide', start: 0, end: 10, ease: 'in', symbolContinuity: 'graphics' },
  ];
  validateProject(p);
  await page.addInitScript(project => {
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
  }, p);
  await page.goto('/');
  const splash = page.getByRole('button', { name: 'Open editor', exact: true });
  const recover = page.getByRole('button', { name: 'Recover changes', exact: true });
  await expect(splash.or(recover)).toBeVisible({ timeout: 100000 });
  if (await splash.isVisible()) await splash.click();
  await recover.click();
  await page.getByRole('combobox', { name: 'Zoom', exact: true }).selectOption('1');
  const timeline = page.getByLabel('Timeline frames', { exact: true });
  const seek = (frame: number) => timeline.click({ position: { x: frame * 18 + 9, y: 39 } });
  const stage = page.getByLabel('Drawing stage', { exact: true });
  const field = (name: string) => page.getByLabel(name, { exact: true });
  const write = async (name: string, value: string) => {
    await field(name).fill(value);
    await field(name).press('Enter');
  };
  await page.getByText('Layer depth', { exact: true }).click();
  await expect(field('Tween layer Z')).not.toBeChecked();
  await write('Layer Z', '35');
  await field('Layer Enable 3D rotation').check();
  await field('Tween layer Rotation Y').check();
  await seek(10);
  await expect(field('Layer Z')).toHaveValue('35');
  await write('Layer Rotation Y', '60');
  await write('Layer Rotation X', '12');
  const bounds = (await stage.boundingBox())!;
  const pick = () => page.mouse.click(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  await pick();
  await page.getByText('Symbol depth', { exact: true }).click();
  await expect(field('Tween symbol Z')).toBeChecked();
  await field('Symbol Enable 3D rotation').check();
  await expect(field('Tween symbol Rotation X')).not.toBeChecked();
  await expect(field('Tween symbol Rotation Y')).not.toBeChecked();
  await field('Tween symbol Rotation X').check();
  await write('Symbol Rotation X', '80');
  await write('Symbol Rotation Y', '13');
  await seek(5);
  await expect(field('Layer Rotation Y')).toHaveValue('30');
  await expect(field('Layer Rotation X')).toHaveValue('12');
  await pick();
  await expect(field('Symbol Z')).toHaveValue('40');
  await expect(field('Symbol Rotation X')).toHaveValue('20');
  await expect(field('Symbol Rotation Y')).toHaveValue('13');
  await field('Tween symbol Z').uncheck();
  await write('Symbol Z', '75');
  await seek(0);
  await pick();
  await expect(field('Symbol Z')).toHaveValue('75');
  await expect(field('Tween symbol Z')).not.toBeChecked();
  await expect(field('Symbol Rotation X')).toHaveValue('0');
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project.layers[0]);
  await expect.poll(async () => (await saved()).keys.map((key: typeof layer.keys[number]) =>
    [key.frame, key.shapes[0].depth?.z, key.shapes[1].depth ?? null, key.spatial?.depth?.z]
  )).toEqual([[0, 75, null, 35], [10, 75, null, 35]]);
  expect((await saved()).liveMotionSpans).toEqual(layer.liveMotionSpans);
});

test('Always face camera on one symbol preserves simultaneous tweens', async ({ page }) => {
  test.setTimeout(150000);
  const p = scene(),
    layer = p.layers[0],
    red = layer.keys[0].shapes[0];
  const def = { id: 'card', name: 'Card', width: 40, height: 40, shapes: [{ ...red, x: 0, y: 0 }] };
  p.symbols = [def];
  const card = symbolInstance(def, 180, 100);
  layer.drawingMode = 'object';
  layer.keys = [
    { frame: 0, shapes: [card] },
    { frame: 10, shapes: [{ ...card, x: 300 }] },
  ];
  layer.liveMotionSpans = [
    { id: 'slide', start: 0, end: 10, ease: 'linear', symbolContinuity: 'graphics' },
  ];
  const blue = { ...red, id: 'box', x: 20, y: 20, fill: '#0000ff' };
  p.layers.unshift({
    ...layer,
    id: 'other',
    name: 'Other',
    keys: [
      { frame: 0, shapes: [blue] },
      { frame: 10, shapes: [{ ...blue, x: 180 }] },
    ],
    liveMotionSpans: [{ id: 'other-slide', start: 0, end: 10, ease: 'in' }],
  });
  validateProject(p);
  await page.addInitScript((project) => {
    localStorage.setItem(
      'splash-recovery-v1',
      JSON.stringify({ project, folder: null, manifest: null }),
    );
  }, p);
  await page.goto('/');
  const splash = page.getByRole('button', { name: 'Open editor', exact: true });
  const recover = page.getByRole('button', { name: 'Recover changes', exact: true });
  await expect(splash.or(recover)).toBeVisible({ timeout: 100000 });
  if (await splash.isVisible()) await splash.click();
  await recover.click();
  page.setDefaultTimeout(10000);
  await page.getByRole('combobox', { name: 'Zoom', exact: true }).selectOption('1');
  const stage = page.getByLabel('Drawing stage', { exact: true });
  const timeline = page.getByLabel('Timeline frames', { exact: true });
  const seek = (at: number) => timeline.click({ position: { x: 18 * at + 9, y: 39 } });
  const stagePixel = (x: number, y: number) =>
    stage.evaluate(
      (c: HTMLCanvasElement, [x, y]) =>
        Array.from(
          c
            .getContext('2d')!
            .getImageData(
              c.width / 2 + (x - 200) * devicePixelRatio,
              c.height / 2 + (y - 120) * devicePixelRatio,
              1,
              1,
            ).data,
        ),
      [x, y],
    );
  const checkMidpoint = async () => {
    await seek(5);
    await expect.poll(() => stagePixel(260, 120)).toEqual([255, 0, 0, 255]);
    await expect.poll(() => stagePixel(80, 40)).toEqual([0, 0, 255, 255]);
  };
  await checkMidpoint();
  await seek(0);
  const box = (await stage.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.getByText('Symbol depth', { exact: true }).click();
  await page.getByRole('checkbox', { name: 'Symbol Always face camera' }).check();
  const saved = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project);
  await expect.poll(async () => (await saved()).layers[1].keys[0].shapes[0].depth?.face).toBe(true);
  await checkMidpoint();
  const current = await saved();
  expect(current.layers[0]).toEqual(p.layers[0]);
  expect(current.layers[1].liveMotionSpans).toEqual(layer.liveMotionSpans);
  const expected = structuredClone(layer);
  for (const key of expected.keys) key.shapes[0].depth = { ...defaultDepth, face: true };
  expect(current.layers[1]).toEqual(expected);

  // Editing the sampled symbol must preserve the two authored keys and the live span.
  await page.mouse.click(box.x + box.width / 2 + 60, box.y + box.height / 2);
  const name = page.getByLabel('Symbol instance name', { exact: true });
  await name.fill('hero');
  await name.press('Tab');
  const resize = page.getByRole('checkbox', { name: 'Symbol Resize with distance' });
  await expect(resize).toBeVisible();
  await resize.check();
  for (const key of expected.keys) {
    key.shapes[0].instanceName = 'hero';
    key.shapes[0].depth!.resize = true;
  }
  await expect.poll(async () => (await saved()).layers[1]).toEqual(expected);
  await seek(10);
  await page.mouse.click(box.x + box.width / 2 + 120, box.y + box.height / 2);
  await expect(name).toHaveValue('hero');
  await expect(resize).toBeVisible();
  await expect(resize).toBeChecked();
  await expect(page.getByRole('checkbox', { name: 'Symbol Always face camera' })).toBeChecked();
  const z = page.getByLabel('Symbol Z', { exact: true });
  await z.fill('125');
  await z.press('Enter');
  await page.getByRole('checkbox', { name: 'Symbol Use Z axis for draw order' }).check();
  await page.getByRole('checkbox', { name: 'Symbol Enable 3D rotation' }).check();
  for (const key of expected.keys) {
    Object.assign(key.shapes[0].depth!, { sort: true, tilt: true });
  }
  expected.keys[1].shapes[0].depth!.z = 125;
  await expect.poll(async () => (await saved()).layers[1]).toEqual(expected);
  await checkMidpoint();
  await page.mouse.click(box.x + box.width / 2 + 60, box.y + box.height / 2);
  await expect(z).toHaveValue('62.5');
  await z.fill('90');
  await z.press('Enter');
  await expect
    .poll(async () =>
      (await saved()).layers[1].keys.map((key: (typeof layer.keys)[number]) => [
        key.frame,
        key.shapes[0].depth?.z,
      ]),
    )
    .toEqual([
      [0, 0],
      [5, 90],
      [10, 125],
    ]);
  await stage.press('Control+z');
  await expect.poll(async () => (await saved()).layers[1]).toEqual(expected);
  await checkMidpoint();
  // The 2D stage stays at x=240..280. With Z=62.5 the shot projects to x=234..268.
  await page.getByText('Window', { exact: true }).first().click();
  await page.getByRole('button', { name: 'Camera Preview', exact: true }).click();
  const shot = page.getByRole('dialog', { name: 'Camera Preview', exact: true });
  await expect.poll(() => pixel(shot.locator('canvas'), 264)).toEqual([255, 0, 0, 255]);
  await expect.poll(() => pixel(shot.locator('canvas'), 274)).toEqual([255, 255, 255, 255]);
  await shot.getByRole('button', { name: 'Close Camera Preview' }).click();
  await seek(0);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(z).toHaveValue('0');
  await page.getByText('Symbol depth', { exact: true }).click();
  await page.mouse.click(box.x + box.width / 2 - 90, box.y + box.height / 2);
  await expect(name).toHaveCount(0);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(name).toHaveValue('hero');
  await expect(z).toBeHidden();
});

test('timeline Play keeps the stage in 2D while Camera Preview follows the shot', async ({
  page,
}) => {
  test.setTimeout(150000);
  const p = scene(),
    artwork = p.layers[0];
  p.fps = 8;
  p.duration = 32;
  artwork.drawingMode = 'object';
  artwork.keys.push({ frame: 12, shapes: [{ ...artwork.keys[0].shapes[0], x: 300 }] });
  artwork.liveMotionSpans = [{ id: 'move', start: 0, end: 12, ease: 'linear' }];
  // Track the moving rectangle so it stays centered at x=80 in the shot.
  p.layers.push({
    ...artwork,
    id: 'shot',
    name: 'Camera',
    cameraLayer: true,
    liveMotionSpans: [],
    keys: [0, 12].map((frame) => ({
      frame,
      shapes: [],
      spatial: { camera: { ...defaultCamera, x: 120 + frame * 10 }, interpolate: true },
    })),
  });
  await page.addInitScript((project) => {
    localStorage.setItem(
      'splash-recovery-v1',
      JSON.stringify({ project, folder: null, manifest: null }),
    );
  }, p);
  await page.goto('/');
  const splash = page.getByRole('button', { name: 'Open editor', exact: true });
  const recover = page.getByRole('button', { name: 'Recover changes', exact: true });
  await expect(splash.or(recover)).toBeVisible({ timeout: 100000 });
  if (await splash.isVisible()) await splash.click();
  await recover.click();
  await page.getByRole('combobox', { name: 'Zoom', exact: true }).selectOption('1');
  await page.getByText('Window', { exact: true }).first().click();
  await page.getByRole('button', { name: 'Camera Preview', exact: true }).click();
  const preview = page.getByRole('dialog', { name: 'Camera Preview' }).locator('canvas');
  const stage = page.getByLabel('Drawing stage', { exact: true });
  const stagePixel = (x: number) =>
    stage.evaluate(
      (c: HTMLCanvasElement, x) =>
        Array.from(
          c
            .getContext('2d')!
            .getImageData(
              Math.round(c.width / 2 + (x - 200) * devicePixelRatio),
              Math.round(c.height / 2),
              1,
              1,
            ).data,
        ),
      x,
    );
  const red = [255, 0, 0, 255];
  await expect.poll(() => stagePixel(200)).toEqual(red);
  await expect.poll(() => pixel(preview, 80)).toEqual(red);
  await page.getByRole('button', { name: 'Play animation', exact: true }).click();
  // The artwork crosses x=260 during the tween, then holds at x=320.
  await expect.poll(() => stagePixel(260), { intervals: [40] }).toEqual(red);
  await expect.poll(() => pixel(preview, 80)).toEqual(red);
  await expect(page.getByLabel('Timeline frames', { exact: true })).toHaveAccessibleDescription(
    /^Frame (1[3-9]|2\d) of 32\./,
  );
  await expect.poll(() => stagePixel(320), { intervals: [40] }).toEqual(red);
  await expect.poll(() => pixel(preview, 80)).toEqual(red);
  await page.getByRole('button', { name: 'Stop playback', exact: true }).click();
  await expect.poll(() => stagePixel(320)).toEqual(red);
});

async function openCameraPath(page: Page, positions: number[]) {
  const p = scene();
  p.background = '#303040';
  const camera = p.layers[0];
  camera.name = 'Camera';
  camera.cameraLayer = true;
  camera.keys = positions.map((x, i) => ({
    frame: i * 10,
    shapes: [],
    spatial: { camera: { ...defaultCamera, x, y: -130 }, interpolate: true },
  }));
  await page.addInitScript((project) => {
    if (!location.hash)
      localStorage.setItem(
        'splash-recovery-v1',
        JSON.stringify({ project, folder: null, manifest: null }),
      );
  }, p);
  await page.goto('/');
  const splash = page.getByRole('button', { name: 'Open editor', exact: true });
  const recover = page.getByRole('button', { name: 'Recover changes', exact: true });
  await expect(splash.or(recover)).toBeVisible({ timeout: 100000 });
  if (await splash.isVisible()) await splash.click();
  await recover.click();
  page.setDefaultTimeout(10000);
  await page.getByText('Window', { exact: true }).first().click();
  await page.getByRole('button', { name: '3D Preview', exact: true }).click();
  const observer = page.getByRole('dialog', { name: '3D Preview', exact: true });
  const canvas = observer.getByLabel('Preview viewport');
  return { observer, canvas };
}

test('3D Preview centers selected segments and zooms about their orbit point', async ({ page }) => {
  test.setTimeout(150000);
  const { observer, canvas } = await openCameraPath(page, [-300, -120, 60]);
  const center = observer.getByRole('checkbox', { name: 'Center selection' });
  await expect(center).not.toBeChecked();
  await observer.getByRole('button', { name: 'Edit camera path' }).click();
  const markers = (target: Locator) =>
    target.evaluate((surface: HTMLCanvasElement) => {
      const { width, height } = surface;
      const data = surface.getContext('2d')!.getImageData(0, 0, width, height).data;
      let left = width, right = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i] !== 255 || data[i + 1] !== 255 || data[i + 2] !== 255) continue;
        const x = (i / 4) % width;
        left = Math.min(left, x);
        right = Math.max(right, x);
      }
      return { left, right };
    });
  const centered = (target: Locator) =>
    expect.poll(() => pixel(target, 200, 120)).toEqual([255, 225, 138, 255]);
  await expect.poll(async () => (await markers(canvas)).right).toBeGreaterThan(290);
  await canvas.hover();
  await page.mouse.wheel(0, -180);
  await expect.poll(async () => (await markers(canvas)).right).toBeGreaterThan(320);
  await expect.poll(async () => (await pixel(canvas, 180, 125))[0]).toBeGreaterThan(220);
  await center.check();
  await centered(canvas);
  const first = await markers(canvas);
  await observer.getByRole('button', { name: 'Next camera segment' }).click();
  // The leftmost key leaves the viewport at this magnification. Track the rightmost one.
  await expect.poll(async () => (await markers(canvas)).right).toBeLessThan(first.right - 50);
  await centered(canvas);
  // Pick a point on the unselected cyan segment.
  const click = await canvas.evaluate((surface: HTMLCanvasElement) => {
    const box = surface.getBoundingClientRect();
    const scale = Math.min(box.width / 400, box.height / 240);
    const data = surface.getContext('2d')!.getImageData(0, 0, 400, 240).data;
    for (let x = 95; x < 140; x++)
      for (let y = 0; y < 240; y++) {
        const i = (y * 400 + x) * 4;
        if (data[i] < 110 && data[i + 1] > 190 && data[i + 2] > 230)
          return { x: box.x + box.width / 2 + (x - 200) * scale,
            y: box.y + box.height / 2 + (y - 120) * scale };
      }
    throw Error('Expected an unselected segment');
  });
  await page.mouse.click(click.x, click.y);
  await expect.poll(() => markers(canvas)).toEqual(first);
  await centered(canvas);
  const [popup] = await Promise.all([
    page.waitForEvent('popup'),
    observer.getByRole('button', { name: 'Open in its own window' }).click(),
  ]);
  await expect(popup.getByRole('checkbox', { name: 'Center selection' })).toBeChecked();
  await popup.getByRole('button', { name: 'Edit camera path' }).click();
  const remote = popup.getByLabel('Preview viewport');
  await centered(remote);
  await remote.hover();
  await popup.mouse.wheel(0, 180);
  await expect.poll(async () => (await markers(remote)).left).toBeGreaterThan(first.left + 8);
  await centered(remote);
  await popup.getByRole('button', { name: 'Control view' }).click();
  await remote.dispatchEvent('wheel', { deltaY: -120 });
  await expect(popup.getByText('1.2× · Wheel for speed')).toBeVisible();
  await popup.keyboard.press('Escape');
});

test('3D Preview projects the camera path and key dots, including in its own window', async ({
  page,
}) => {
  test.setTimeout(150000);
  const { observer, canvas } = await openCameraPath(page, [-300, 60]);
  const toggle = observer.getByRole('checkbox', { name: 'Camera path' });
  const dot = [255, 255, 255, 255];
  // The default observer projects the two keys to (134,133) and (298,106).
  await expect(toggle).toBeChecked();
  await expect.poll(() => pixel(canvas, 133, 133)).toEqual(dot);
  await expect.poll(() => pixel(canvas, 298, 106)).toEqual(dot);
  const mid = (target: Locator) => pixel(target, 226, 117);
  await expect.poll(async () => (await mid(canvas))[2]).toBeGreaterThan(230);
  await toggle.uncheck();
  await expect.poll(async () => (await mid(canvas))[2]).toBeLessThan(150);
  await expect.poll(() => pixel(canvas, 133, 133)).not.toEqual(dot);
  const [popup] = await Promise.all([
    page.waitForEvent('popup'),
    observer.getByRole('button', { name: 'Open in its own window' }).click(),
  ]);
  const remote = popup.getByLabel('Preview viewport');
  const remoteToggle = popup.getByRole('checkbox', { name: 'Camera path' });
  await expect(remoteToggle).not.toBeChecked();
  await remoteToggle.check();
  await expect.poll(() => pixel(remote, 298, 106)).toEqual(dot);
  await popup.getByRole('button', { name: 'Edit camera path' }).click();
  const handle = () =>
    remote.evaluate((canvas: HTMLCanvasElement) => {
      const box = canvas.getBoundingClientRect(),
        scale = Math.min(box.width / 400, box.height / 240);
      const data = canvas.getContext('2d')!.getImageData(0, 0, 400, 240).data;
      for (let y = 117; y < 135; y++)
        for (let x = 180; x < 196; x++) {
          const i = (y * 400 + x) * 4;
          if (data[i] === 255 && data[i + 1] === 191 && data[i + 2] === 82)
            return {
              x: box.x + box.width / 2 + (x - 200) * scale,
              y: box.y + box.height / 2 + (y - 120) * scale,
            };
        }
      return null;
    });
  await expect.poll(handle).toBeTruthy();
  const pos = (await handle())!;
  await popup.mouse.move(pos.x, pos.y);
  await popup.mouse.down();
  await popup.mouse.move(pos.x, pos.y - 54, { steps: 5 });
  const pathImage = () => remote.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
  await expect.poll(() => mid(remote)).toEqual([48, 48, 64, 255]);
  const dragged = await pathImage();
  // Keep the editor's reply in flight across multiple paints, as on a large project.
  await popup.evaluate(() => {
    const post = BroadcastChannel.prototype.postMessage;
    BroadcastChannel.prototype.postMessage = function (data) {
      if (data.type !== 'curve') return post.call(this, data);
      BroadcastChannel.prototype.postMessage = post;
      window.addEventListener('send-curve', () => post.call(this, data), { once: true });
    };
  });
  await popup.mouse.up();
  await popup.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  expect((await pathImage()) === dragged).toBe(true);
  await popup.evaluate(() => window.dispatchEvent(new Event('send-curve')));
  const savedCurve = () =>
    page.evaluate(
      () =>
        JSON.parse(localStorage.getItem('splash-recovery-v1')!).project.layers[0].keys[0].spatial
          .cameraCurve,
    );
  await expect.poll(savedCurve).toBeTruthy();
  await expect.poll(async () => (await pathImage()) === dragged).toBe(true);
  await popup.getByRole('button', { name: 'Straighten camera segment' }).click();
  await expect.poll(savedCurve).toBeUndefined();
  await popup.getByRole('button', { name: 'Edit camera path' }).click();
  await expect.poll(async () => (await mid(remote))[2]).toBeGreaterThan(230);
  const timeline = page.getByLabel('Timeline frames', { exact: true });
  await timeline.click({ position: { x: 5 * 18 + 9, y: 39 } });
  await page.keyboard.press('F6');
  await expect.poll(() => mid(remote)).toEqual(dot);
  const firstSegment = (target: Locator) =>
    target.evaluate((canvas: HTMLCanvasElement) => {
      const box = canvas.getBoundingClientRect();
      const scale = Math.min(box.width / 400, box.height / 240);
      return { x: box.x + box.width / 2 - 20 * scale, y: box.y + box.height / 2 + 5 * scale };
    });
  await popup.getByRole('button', { name: 'Edit camera path' }).click();
  const previous = popup.getByRole('button', { name: 'Previous camera segment' });
  const next = popup.getByRole('button', { name: 'Next camera segment' });
  await expect(previous).toBeEnabled();
  const first = await firstSegment(remote);
  await popup.mouse.click(first.x, first.y);
  await expect(previous).toBeDisabled();
  await expect(next).toBeEnabled();
  await next.click();
  await expect(previous).toBeEnabled();
  await expect(next).toBeDisabled();
  await previous.click();
  await expect(next).toBeEnabled();
  expect(await savedCurve()).toBeUndefined();
  // Orbit around the selected first segment while the playhead is on the second.
  await expect.poll(async () => (await pixel(remote, 180, 125))[0]).toBeGreaterThan(220);
  const initialView = await pathImage();
  await popup.mouse.move(first.x, first.y);
  await popup.mouse.down({ button: 'middle' });
  await popup.mouse.move(first.x + 170, first.y + 65, { steps: 6 });
  await expect.poll(() => pixel(remote, 298, 106)).not.toEqual(dot);
  await expect(previous).toBeDisabled();
  await popup.keyboard.press('Escape');
  await popup.mouse.up({ button: 'middle' });
  await expect.poll(async () => (await pathImage()) === initialView).toBe(true);
  await popup.getByRole('button', { name: 'Dock' }).click();
  await expect(toggle).toBeChecked();
  await expect.poll(() => mid(canvas)).toEqual(dot);
  await observer.getByRole('button', { name: 'Edit camera path' }).click();
  const prev = observer.getByRole('button', { name: 'Previous camera segment' });
  await expect(prev).toBeEnabled();
  const grab = await firstSegment(canvas);
  const pull = async () => {
    await page.mouse.move(grab.x, grab.y);
    await page.mouse.down();
    await page.mouse.move(grab.x, grab.y - 36, { steps: 5 });
    await expect(prev).toBeDisabled();
    await expect.poll(() => pixel(canvas, 180, 125)).toEqual([48, 48, 64, 255]);
  };
  await pull();
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect.poll(async () => (await pixel(canvas, 180, 125))[0]).toBeGreaterThan(220);
  expect(await savedCurve()).toBeUndefined();
  await observer.getByRole('button', { name: 'Next camera segment' }).click();
  await pull();
  await page.mouse.up();
  await expect.poll(async () => (await savedCurve())?.out.y).toBeLessThan(0);
  expect((await savedCurve()).in.y).toBeLessThan(0);
  await expect.poll(() => pixel(canvas, 180, 125)).toEqual([48, 48, 64, 255]);
  await timeline.press('Control+z');
  await expect.poll(savedCurve).toBeUndefined();
  await expect.poll(() => mid(canvas)).toEqual(dot);
  await timeline.press('Control+z');
  await expect.poll(() => mid(canvas)).not.toEqual(dot);
  const savedKeys = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project.layers[0].keys);
  await expect.poll(async () => (await savedKeys()).length).toBe(2);
  const keys = await savedKeys();
  await expect.poll(async () => (await mid(canvas))[0]).toBeGreaterThan(220);
  const endpoint = await pixel(canvas, 133, 133);
  await page.mouse.move(grab.x, grab.y);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(grab.x + 180, grab.y - 90, { steps: 8 });
  await page.mouse.up({ button: 'middle' });
  await expect.poll(() => pixel(canvas, 133, 133)).not.toEqual(endpoint);
  // The segment midpoint stays under the same pixel even when off-center.
  await expect.poll(async () => (await mid(canvas))[0]).toBeGreaterThan(220);
  expect(await savedKeys()).toEqual(keys);
});

function targetScene() {
  const p = scene();
  const def = {
    id: 'actor',
    name: 'Actor',
    width: 40,
    height: 40,
    shapes: [{ ...p.layers[0].keys[0].shapes[0], x: 0, y: 0 }],
  };
  p.symbols = [def];
  p.layers[0].keys[0].shapes = [{ ...symbolInstance(def, 280, 100), instanceName: 'Hero' }];
  return p;
}

test('Test Movie can select a named Movie Clip through a camera variable', async ({ page }) => {
  test.setTimeout(150000);
  const p = targetScene();
  p.symbols![0].defaultPlayback = 'movie';
  p.layers[0].keys[0].shapes[0].symbolPlayback = { mode: 'movie', firstFrame: 0 };
  p.camera = { ...defaultCamera, target: { kind: 'variable', name: 'focusActor' } };
  p.frameScripts = [{
    frame: 0,
    source: 'if (stage?.getMovieClip("Hero")) splashCamera.setTarget("focusActor","Hero"); timeline.stop();',
  }];
  validateProject(p);
  await page.addInitScript((project) => {
    if (window === window.top)
      localStorage.setItem(
        'splash-recovery-v1',
        JSON.stringify({ project, folder: null, manifest: null }),
      );
  }, p);
  await page.goto('/');
  const splash = page.getByRole('button', { name: 'Open editor', exact: true });
  const recover = page.getByRole('button', { name: 'Recover changes', exact: true });
  await expect(splash.or(recover)).toBeVisible({ timeout: 100000 });
  if (await splash.isVisible()) await splash.click();
  await recover.click();
  await page.getByRole('button', { name: 'Control', exact: true }).click();
  await page.getByRole('button', { name: 'Test movie' }).first().click();
  const canvas = page.frameLocator('iframe[title="Interactive Movie Clip playback"]').locator('canvas');
  await expect(canvas).toHaveAttribute('data-script-artwork', 'ready', { timeout: 15000 });
  await expect.poll(() => pixel(canvas, 200), { timeout: 10000 }).toEqual([255, 0, 0, 255]);
});

test('interactive artwork can retarget its camera and return to manual aim', async ({ page }) => {
  const p = targetScene();
  p.camera = { ...defaultCamera, target: { kind: 'variable', name: 'focusActor' } };
  await page.setContent(exportInteractiveArtworkHTML(p));
  const canvas = page.locator('canvas').first();
  await expect(canvas).toHaveAttribute('data-script-artwork', 'ready');
  const present = (name: string) =>
    canvas.evaluate((c: HTMLCanvasElement & {
      splashPresentScriptFrame: (f: number, t: number, b: Record<string, string>) => void;
    }, focusActor) => c.splashPresentScriptFrame(0, 1, { focusActor }), name);
  await present('Hero');
  expect(await pixel(canvas, 200)).toEqual([255, 0, 0, 255]);
  await present('');
  expect(await pixel(canvas, 300)).toEqual([255, 0, 0, 255]);
});

test('published camera follows a cubic arc between matching endpoints', async ({ page }) => {
  const p = scene();
  p.layers.push({
    ...p.layers[0],
    id: 'shot',
    name: 'Camera',
    cameraLayer: true,
    keys: [
      {
        frame: 0,
        shapes: [],
        spatial: {
          camera: { ...defaultCamera },
          interpolate: true,
          cameraCurve: { out: { x: 0, y: 80, z: 0 }, in: { x: 0, y: 80, z: 0 } },
        },
      },
      { frame: 10, shapes: [], spatial: { camera: { ...defaultCamera } } },
    ],
  });
  await page.setContent(exportHTML(p, 5));
  const surface = page.locator('canvas').first();
  await expect.poll(() => pixel(surface, 200, 60)).toEqual([255, 0, 0, 255]);
  expect(await pixel(surface, 200)).toEqual([255, 255, 255, 255]);
});

test('camera target choices follow named instances and script variables in rendered frames', async ({
  page,
}, testInfo) => {
  const fixture = process.env.SPLASH_TEST_LICENSE;
  if (fixture)
    await page.addInitScript((token) => localStorage.setItem('splash-license-v1', token), fixture);
  test.setTimeout(150000);
  const p = targetScene();
  p.layers.push({
    id: 'camera',
    name: 'Camera',
    cameraLayer: true,
    locked: false,
    visible: true,
    drawingMode: 'object',
    keys: [{ frame: 0, shapes: [], spatial: { camera: { ...defaultCamera }, interpolate: true } }],
  });
  p.frameScripts = [
    { frame: 0, source: 'splashCamera.setTarget("focusActor","Hero"); timeline.stop();' },
  ];
  validateProject(p);
  await page.addInitScript((project) => {
    if (!location.hash)
      localStorage.setItem(
        'splash-recovery-v1',
        JSON.stringify({ project, folder: null, manifest: null }),
      );
  }, p);
  await page.goto('/');
  const splash = page.getByRole('button', { name: 'Open editor', exact: true });
  const recover = page.getByRole('button', { name: 'Recover changes', exact: true });
  await expect(splash.or(recover)).toBeVisible({ timeout: 100000 });
  if (await splash.isVisible()) await splash.click();
  await recover.click();
  page.setDefaultTimeout(10000);
  const timeline = page.getByLabel('Timeline frames', { exact: true });
  await timeline.click({ position: { x: 9, y: 39 } });
  const field = page.getByLabel('Camera target', { exact: true });
  const saved = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project);
  await expect(field).toHaveRole('combobox');
  await field.fill('FutureActor');
  await field.press('Enter');
  await expect
    .poll(async () => (await saved()).layers[1].keys[0].spatial.camera.target?.name)
    .toBe('FutureActor');
  await field.fill('Cancel me');
  await field.press('Escape');
  await expect(field).toHaveValue('FutureActor');
  await page.getByRole('button', { name: 'Show Look at options' }).click();
  const menu = page.getByRole('listbox', { name: 'Look at options' });
  await expect(menu).toBeVisible();
  await expect(menu).toHaveClass(/prop-combo-list/);
  await field.fill('ero');
  await menu.getByRole('option', { name: 'Hero', exact: true }).click();
  await expect(menu).toBeHidden();
  await expect(field).toHaveValue('Hero');
  await field.fill('');
  await field.press('Tab');
  await expect.poll(async () => (await saved()).layers[1].keys[0].spatial.camera.target).toBeUndefined();
  await field.fill('ero');
  await field.press('ArrowDown');
  await field.press('Enter');
  await expect
    .poll(async () => (await saved()).layers[1].keys[0].spatial.camera.target?.name)
    .toBe('Hero');
  for (const label of ['Target offset X', 'Target offset Y', 'Target offset Z', 'Target easing'])
    await expect(page.getByLabel('Tween camera ' + label, { exact: true })).not.toBeChecked();
  await page.getByText('Window', { exact: true }).first().click();
  await page.getByRole('button', { name: 'Camera Preview', exact: true }).click();
  const shot = page.getByRole('dialog', { name: 'Camera Preview', exact: true });
  await expect.poll(() => pixel(shot.locator('canvas'), 200)).toEqual([255, 0, 0, 255]);
  await shot.getByRole('button', { name: 'Close Camera Preview' }).click();
  await page.getByLabel('Camera target variable', { exact: true }).check();
  await expect(field).toHaveClass(/prop-text/);
  await field.fill('focusActor');
  await field.press('Enter');
  await expect
    .poll(async () => (await saved()).layers[1].keys[0].spatial.camera.target)
    .toEqual({ kind: 'variable', name: 'focusActor' });
  await page.getByRole('button', { name: 'Control', exact: true }).click();
  await page.getByRole('button', { name: 'Preview saved scripts…', exact: true }).click();
  const preview = page.getByRole('dialog', { name: 'Preview saved scripts', exact: true });
  await preview.getByRole('checkbox', { name: 'Render detached artwork' }).check();
  await preview.getByRole('button', { name: 'Prepare script preview' }).click();
  const image = preview.getByRole('img', { name: 'Script preview artwork' });
  await expect(image).toBeVisible({ timeout: 15000 });
  const center = () =>
    image.evaluate(async (img: HTMLImageElement) => {
      await img.decode();
      const c = document.createElement('canvas');
      c.width = 400;
      c.height = 240;
      const ctx = c.getContext('2d')!;
      ctx.drawImage(img, 0, 0);
      return [...ctx.getImageData(200, 120, 1, 1).data];
    });
  expect(await center()).toEqual([255, 255, 255, 255]);
  await preview.getByRole('button', { name: 'Step script tick' }).click();
  await expect.poll(center, { timeout: 10000 }).toEqual([255, 0, 0, 255]);

  const interactive = preview.getByRole('button', { name: 'Download interactive script HTML' });
  if (fixture && (await interactive.getAttribute('title')) !== 'Requires a built editor') {
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      interactive.click(),
    ]);
    const output = testInfo.outputPath('camera.html');
    await download.saveAs(output);
    const offline = await page.context().browser()!.newContext({ offline: true });
    try {
      const player = await offline.newPage();
      await player.goto(pathToFileURL(output).href);
      const canvas = player.locator('canvas');
      await expect(canvas).toHaveAttribute('data-tick', '0');
      expect(await pixel(canvas, 200)).toEqual([255, 255, 255, 255]);
      await player.getByRole('button', { name: 'Step script', exact: true }).click();
      await expect(canvas).toHaveAttribute('data-tick', '1');
      expect(await pixel(canvas, 200)).toEqual([255, 0, 0, 255]);
    } finally {
      await offline.close();
    }
  }
});

test('3D preview follows consecutive tween samples, playback and live edits', async ({ page }) => {
  test.setTimeout(150000);
  const p = scene(),
    layer = p.layers[0];
  p.fps = 8;
  p.duration = 17;
  layer.drawingMode = 'object';
  layer.keys.push({ frame: 16, shapes: [{ ...layer.keys[0].shapes[0], x: 340 }] });
  layer.liveMotionSpans = [{ id: 'move', start: 0, end: 16, ease: 'linear' }];
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await page.addInitScript((project) => {
    if (!location.hash)
      localStorage.setItem(
        'splash-recovery-v1',
        JSON.stringify({ project, folder: null, manifest: null }),
      );
    let scenes = 0;
    const send = BroadcastChannel.prototype.postMessage;
    BroadcastChannel.prototype.postMessage = function (data) {
      if (this.name.startsWith('preview-') && data.project)
        document.documentElement.dataset.previewScenes = String(++scenes);
      send.call(this, data);
    };
  }, p);
  await page.goto('/');
  const splash = page.getByRole('button', { name: 'Open editor', exact: true });
  const recover = page.getByRole('button', { name: 'Recover changes', exact: true });
  await expect(splash.or(recover)).toBeVisible({ timeout: 100000 });
  if (await splash.isVisible()) await splash.click();
  await recover.click();
  page.setDefaultTimeout(8000);
  await page.getByRole('combobox', { name: 'Zoom', exact: true }).selectOption('1');
  const open = async (name: string) => {
    await page.getByText('Window', { exact: true }).first().click();
    await page.getByRole('button', { name, exact: true }).click();
    return page.getByRole('dialog', { name, exact: true });
  };
  const shot = await open('Camera Preview'),
    camera = shot.locator('canvas');
  const other = await open('3D Preview');
  const [popup] = await Promise.all([
    page.waitForEvent('popup'),
    other.getByRole('button', { name: 'Open in its own window' }).click(),
  ]);
  popup.on('pageerror', (err) => errors.push(err.message));
  const observer = popup.getByLabel('Preview viewport');
  const timeline = page.getByLabel('Timeline frames', { exact: true });
  const seek = (frame: number) => timeline.click({ position: { x: frame * 18 + 9, y: 39 } });
  const redCenter = (canvas: Locator) =>
    canvas.evaluate((c: HTMLCanvasElement) => {
      const data = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
      let sum = 0,
        count = 0;
      for (let i = 0; i < data.length; i += 4)
        if (data[i] > 200 && data[i + 1] < 70 && data[i + 2] < 70) {
          sum += (i / 4) % c.width;
          count++;
        }
      return count ? Math.round(sum / count) : -1;
    });
  await expect.poll(() => redCenter(observer)).toBeGreaterThan(0);
  const initial = await redCenter(observer);
  for (const at of [3, 7, 12]) {
    await seek(at);
    await expect.poll(() => redCenter(camera)).toBe(200 + 10 * at);
    await expect.poll(() => redCenter(observer)).toBeGreaterThan(initial + at * 1.5);
    expect(errors).toEqual([]);
  }
  await seek(0);
  await expect.poll(() => redCenter(observer)).toBe(initial);
  const control = async (name: string) => {
    await page.getByRole('button', { name: 'Control', exact: true }).click();
    await page
      .getByRole('button', { name: new RegExp('^' + name + '( |$)') })
      .first()
      .click();
  };
  await control('Play');
  await expect.poll(() => redCenter(observer)).toBeGreaterThan(initial + 8);
  await control('Stop');
  await expect(page.locator('html')).toHaveAttribute('data-preview-scenes', '1');
  await seek(0);
  await expect.poll(() => redCenter(observer)).toBe(initial);
  const stage = (await page.getByLabel('Drawing stage', { exact: true }).boundingBox())!;
  await page.mouse.move(stage.x + stage.width / 2, stage.y + stage.height / 2);
  await page.mouse.down();
  await page.mouse.move(stage.x + stage.width / 2 + 70, stage.y + stage.height / 2, { steps: 5 });
  await expect.poll(() => redCenter(observer)).toBeGreaterThan(initial + 10);
  await expect.poll(() => redCenter(camera)).toBe(270);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect.poll(() => redCenter(observer)).toBe(initial);
  const snapshot = () => observer.evaluate((c: HTMLCanvasElement) => c.toDataURL());
  const before = await snapshot();
  await shot.getByRole('button', { name: 'Control camera' }).click();
  await page.keyboard.down('d');
  await expect.poll(snapshot).not.toEqual(before);
  await page.keyboard.up('d');
  await page.keyboard.press('Escape');
  expect(errors).toEqual([]);
});

test('published tilted planes fall back when WebGL2 is unavailable', async ({ page }) => {
  const p = scene();
  p.layers[0].keys[0].spatial = { depth: { ...defaultDepth, tilt: true, ry: 30 } };
  await page.evaluate(() => {
    const proto = HTMLCanvasElement.prototype,
      original = proto.getContext;
    proto.getContext = new Proxy(original, {
      apply(target, self, args) {
        return args[0] === 'webgl2' ? null : Reflect.apply(target, self, args);
      },
    });
  });
  await page.setContent(exportHTML(p, 0));
  await expect.poll(() => pixel(page.locator('canvas').first(), 200)).toEqual([255, 0, 0, 255]);
});
