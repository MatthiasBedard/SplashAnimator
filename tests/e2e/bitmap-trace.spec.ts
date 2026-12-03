import { test, expect, type Locator, type Page } from '@playwright/test';
import type { Project } from '../../packages/document/src';
import { holdGeometry, pendingGeometry, releaseGeometry } from './held-worker';

async function placeBitmap(page: Page, held = false) {
  await page.goto('/');
  const splash = page.getByRole('button', { name: 'Open editor', exact: true });
  const menu = page.getByRole('navigation', { name: 'Application menu', exact: true });
  await expect(splash.or(menu)).toBeVisible();
  if (await splash.isVisible()) await splash.click();
  const png = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 200;
    canvas.height = 100;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#ff0000';
    ctx.fillRect(0, 0, 130, 100);
    ctx.clearRect(30, 25, 70, 50);
    ctx.fillStyle = '#0000ff';
    ctx.fillRect(130, 0, 70, 50);
    return canvas.toDataURL().split(',')[1];
  });
  await page.getByLabel('Import bitmap', { exact: true }).setInputFiles({
    name: 'trace-source.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64'),
  });
  const read = () => page.evaluate(() =>
    JSON.parse(localStorage.getItem('splash-recovery-v1') ?? 'null')?.project as Project | undefined);
  const item = page.getByRole('option', { name: 'Library item trace-source.png', exact: true });
  await item.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Place bitmap on stage', exact: true }).click();
  if (held) {
    await expect.poll(() => pendingGeometry(page)).toBe(1);
    await releaseGeometry(page);
  }
  await expect.poll(async () => (await read())?.layers[0].keys[0].shapes.length).toBe(1);
  await page.getByRole('combobox', { name: 'Zoom', exact: true }).selectOption('1');
  const stage = page.getByLabel('Drawing stage', { exact: true });
  const dialog = page.getByRole('dialog', { name: 'Trace bitmap', exact: true });
  const open = async () => {
    await page.getByRole('button', { name: 'Trace bitmap…', exact: true }).click();
    await expect(dialog).toBeVisible();
  };
  return { read, stage, dialog, open };
}

/** Alpha of the trace preview at points given in source-bitmap pixels. */
const previewAlpha = (preview: Locator, points: [number, number][]) => preview.evaluate((canvas: HTMLCanvasElement, at) => {
  const ctx = canvas.getContext('2d')!, k = canvas.width / 200;
  return at.map(([x, y]) => ctx.getImageData(Math.floor(x * k), Math.floor(y * k), 1, 1).data[3]);
}, points);

test('traces with presets, a live before and after preview, and one Apply history step', async ({ page }) => {
  const f = await placeBitmap(page), before = (await f.read())!;
  const pixels = () => f.stage.evaluate((canvas: HTMLCanvasElement) => {
    const ctx = canvas.getContext('2d')!;
    return [[15, 15], [65, 50], [170, 20], [180, 80]].map(([x, y]) => Array.from(ctx.getImageData(
      canvas.width / 2 + (x - 100) * devicePixelRatio, canvas.height / 2 + (y - 50) * devicePixelRatio, 1, 1).data));
  });
  const colors = [[255, 0, 0, 255], [255, 255, 255, 255], [0, 0, 255, 255], [255, 255, 255, 255]];
  await expect.poll(pixels).toEqual(colors);
  await f.open();
  const preset = f.dialog.getByLabel('Trace preset', { exact: true });
  const preview = f.dialog.getByLabel('Bitmap trace preview', { exact: true });
  const apply = f.dialog.getByRole('button', { name: 'Apply', exact: true });
  const summary = f.dialog.locator('.summary');
  await expect(preset).toBeFocused();
  await expect(preset).toHaveValue('default');
  await expect(f.dialog.getByLabel('Original bitmap', { exact: true })).toBeVisible();
  // Live preview traces as soon as the dialog opens.
  await expect(apply).toBeEnabled();
  await expect(summary).toContainText('2 colors');
  await expect.poll(() => previewAlpha(preview, [[15, 15], [65, 50], [170, 20], [180, 80]])).toEqual([255, 0, 255, 0]);

  await preset.selectOption('pixel-art');
  await expect(f.dialog.getByLabel('Curve fit', { exact: true })).toHaveValue('pixels');
  await expect(f.dialog.getByLabel('Corner threshold', { exact: true })).toBeDisabled();
  await expect(f.dialog.getByLabel('Method', { exact: true })).toHaveValue('abutting');
  await expect(summary).toContainText('2 colors · 3 paths · 12 anchor points');
  await f.dialog.getByLabel('Colors value', { exact: true }).fill('3');
  await f.dialog.getByLabel('Colors value', { exact: true }).press('Enter');
  await expect(preset).toHaveValue('custom');
  await preset.selectOption('pixel-art');
  await expect(apply).toBeEnabled();

  // Every view shows the same trace.
  const compare = f.dialog.getByRole('radio', { name: 'Compare', exact: true });
  await expect(compare).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await compare.click();
  await expect(f.dialog.getByLabel('Compare position', { exact: true })).toBeVisible();
  await f.dialog.getByRole('radio', { name: 'Outlines', exact: true }).click();
  await expect(f.dialog.getByLabel('Bitmap trace outlines', { exact: true })).toBeVisible();
  await f.dialog.getByRole('radio', { name: 'Side by side', exact: true }).click();
  await expect(preview).toBeVisible();

  // With live preview off a change waits for Preview, and Apply waits for a current trace.
  await f.dialog.getByLabel('Live preview', { exact: true }).uncheck();
  await f.dialog.getByLabel('Trace detail', { exact: true }).selectOption('128');
  await expect(apply).toBeDisabled();
  await expect(summary).toContainText('(previous settings)');
  await f.dialog.getByRole('button', { name: 'Preview', exact: true }).click();
  await expect(apply).toBeEnabled();
  await f.dialog.getByLabel('Trace detail', { exact: true }).selectOption('512');
  await f.dialog.getByRole('button', { name: 'Preview', exact: true }).click();
  await expect(apply).toBeEnabled();
  expect(await f.read()).toEqual(before);

  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Trace bitmap…', exact: true })).toBeFocused();
  expect(await f.read()).toEqual(before);
  // The settings are remembered for the next trace.
  await f.open();
  await expect(preset).toHaveValue('pixel-art');
  await expect(apply).toBeEnabled();
  await page.keyboard.press('Shift+Tab');
  await expect(f.dialog.getByRole('button', { name: 'Close dialog', exact: true })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(f.dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(apply).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(f.dialog).toHaveCount(0);
  await expect(f.stage).toBeFocused();
  const after = (await f.read())!, artwork = after.layers[0].keys[0].shapes;
  expect(after.assets).toEqual(before.assets);
  expect(after.libraryLinks).toEqual(before.libraryLinks);
  expect(artwork.map(shape => [shape.kind, shape.fill, shape.contours?.map(ring => ring.length), shape.bitmap]))
    .toEqual([['polygon', '#ff0000', [4, 4], undefined], ['polygon', '#0000ff', [4], undefined]]);
  await f.stage.press('Escape');
  await expect.poll(pixels).toEqual(colors);
  await f.stage.press('Control+z');
  await expect.poll(f.read).toEqual(before);
  await f.stage.press('Control+Shift+z');
  await expect.poll(f.read).toEqual(after);
});

test('the default stacked trace keeps each color and leaves the hole empty', async ({ page }) => {
  const f = await placeBitmap(page);
  await f.open();
  await f.dialog.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(f.dialog).toHaveCount(0);
  const artwork = (await f.read())!.layers[0].keys[0].shapes;
  expect(artwork.map(shape => [shape.kind, shape.fill, shape.fillRule, shape.contours?.length]))
    .toEqual([['polygon', '#ff0000', 'evenodd', 2], ['polygon', '#0000ff', 'evenodd', 1]]);
  await f.stage.press('Escape');
  await expect.poll(() => f.stage.evaluate((canvas: HTMLCanvasElement) => {
    const ctx = canvas.getContext('2d')!;
    return [[15, 15], [65, 50], [170, 20], [180, 80]].map(([x, y]) => Array.from(ctx.getImageData(
      canvas.width / 2 + (x - 100) * devicePixelRatio, canvas.height / 2 + (y - 50) * devicePixelRatio, 1, 1).data));
  })).toEqual([[255, 0, 0, 255], [255, 255, 255, 255], [0, 0, 255, 255], [255, 255, 255, 255]]);
});

test('trace worker failure and cancellation leave the bitmap and history intact', async ({ page }) => {
  await holdGeometry(page);
  const f = await placeBitmap(page, true), before = await f.read();
  await f.open();
  const apply = f.dialog.getByRole('button', { name: 'Apply', exact: true });
  await expect.poll(() => pendingGeometry(page)).toBe(1);
  await expect(f.dialog.getByRole('status').filter({ hasText: 'Tracing…' })).toBeVisible();
  await releaseGeometry(page, true);
  await expect(f.dialog.getByRole('alert')).toContainText('Simulated merge failure');
  await expect(apply).toBeDisabled();
  // A settings change retries; closing mid-trace abandons it.
  await f.dialog.getByLabel('Colors value', { exact: true }).fill('4');
  await f.dialog.getByLabel('Colors value', { exact: true }).press('Enter');
  await expect.poll(() => pendingGeometry(page)).toBe(1);
  await expect(f.dialog.getByRole('alert')).toHaveCount(0);
  await expect(apply).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(f.dialog).toHaveCount(0);
  await releaseGeometry(page, true);
  expect(await f.read()).toEqual(before);
  await f.open();
  await expect.poll(() => pendingGeometry(page)).toBe(1);
  await releaseGeometry(page);
  await apply.click();
  await expect.poll(f.read).not.toEqual(before);
  await f.stage.press('Control+z');
  await expect.poll(f.read).toEqual(before);
  await f.stage.press('Control+z');
  await expect.poll(async () => (await f.read())?.layers[0].keys[0].shapes).toEqual([]);
});

test('a late layer edit invalidates bitmap Apply without consuming history', async ({ page }) => {
  const f = await placeBitmap(page), before = (await f.read())!;
  await f.open();
  const apply = f.dialog.getByRole('button', { name: 'Apply', exact: true });
  await expect(apply).toBeEnabled();
  // Inject a source edit while the modal keeps normal timeline interaction inert.
  await page.getByLabel(`Toggle outline ${before.layers[0].name}`, { exact: true }).dispatchEvent('click');
  const layerEdit = (await f.read())!;
  expect(layerEdit.layers[0].outline).toBe(true);
  await apply.click();
  await expect(f.dialog.getByRole('alert')).toContainText('The original bitmap selection changed');
  expect(await f.read()).toEqual(layerEdit);
  await f.dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await f.stage.press('Control+z');
  await expect.poll(f.read).toEqual(before);
});
