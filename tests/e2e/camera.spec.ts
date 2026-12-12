import { exportHtmlFromShortcut } from './export-settings';
import { openWebExport, readWebDownload } from './web-export-files';
import { test, expect, type Locator } from '@playwright/test';
import { symbolInstance } from '../../packages/geometry/src/symbols';
import { newProject } from '../../packages/document/src';
import { defaultCamera, defaultDepth } from '../../packages/document/src/camera';
import { exportHTML, exportWebFolder } from '../../packages/export-web/src';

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
  test.setTimeout(90000);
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
  await expect(splash.or(recover)).toBeVisible({ timeout: 40000 });
  if (await splash.isVisible()) await splash.click();
  await recover.click();
  await page.getByRole('button', { name: 'Add camera layer', exact: true }).first().click();
  const attach = page.getByRole('button', { name: 'Attach to camera Layer 1' });
  await expect(attach).toHaveAttribute('aria-pressed', 'true');
  const x = page.getByLabel('Camera X', { exact: true });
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
  await seek(0);
  await expect(x).toHaveValue('80');
  const open = async (name: string) => {
    await page.getByText('Window', { exact: true }).first().click();
    await page.getByRole('button', { name, exact: true }).click();
    return page.getByRole('dialog', { name, exact: true });
  };
  const preview = await open('Camera Preview');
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
