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

/** Alpha of the trace preview at points given in source-bitmap pixels; the canvas says where it drew the image. */
const previewAlpha = (preview: Locator, points: [number, number][]) => preview.evaluate((canvas: HTMLCanvasElement, at) => {
  const ctx = canvas.getContext('2d')!, k = Number(canvas.dataset.scale), left = Number(canvas.dataset.left), top = Number(canvas.dataset.top);
  return at.map(([x, y]) => ctx.getImageData(Math.floor(left + x * k), Math.floor(top + y * k), 1, 1).data[3]);
}, points);
/** Where the preview draws the image: device pixels per image pixel and the image's top left corner. */
const placement = (preview: Locator) => preview.evaluate((canvas: HTMLCanvasElement) =>
  ({ scale: Number(canvas.dataset.scale), left: Number(canvas.dataset.left), top: Number(canvas.dataset.top), width: canvas.width, height: canvas.height }));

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

test('previews fill the resized window, pan by dragging and zoom with the wheel', async ({ page }) => {
  const f = await placeBitmap(page);
  await f.open();
  const original = f.dialog.getByLabel('Original bitmap', { exact: true });
  const preview = f.dialog.getByLabel('Bitmap trace preview', { exact: true });
  const zoom = f.dialog.getByLabel('Preview zoom', { exact: true });
  await expect(f.dialog.getByRole('button', { name: 'Apply', exact: true })).toBeEnabled();
  const before = (await preview.boundingBox())!;
  // Dragging the window's corner gives the extra room to both panes.
  const corner = (await f.dialog.locator('.popup-resize').boundingBox())!;
  await page.mouse.move(corner.x + 8, corner.y + 8);
  await page.mouse.down();
  await page.mouse.move(corner.x - 192, corner.y - 112, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => (await preview.boundingBox())!.width).toBeLessThan(before.width - 60);
  const smaller = (await preview.boundingBox())!;
  expect(smaller.height).toBeLessThan(before.height - 60);
  expect((await original.boundingBox())!.width).toBeCloseTo(smaller.width, 0);
  // The whole image still fits the smaller pane, and both panes show the same part of it.
  await expect.poll(async () => { const p = await placement(preview); return p.left >= 0 && p.left + 200 * p.scale <= p.width + 1; }).toBe(true);
  expect(await placement(original)).toEqual(await placement(preview));
  await expect.poll(() => previewAlpha(preview, [[15, 15], [65, 50], [170, 20], [180, 80]])).toEqual([255, 0, 255, 0]);

  // The wheel zooms around the pointer: the image point under it stays put.
  const fit = await placement(preview), ratio = await page.evaluate(() => devicePixelRatio);
  const at = { x: smaller.x + smaller.width * 0.3, y: smaller.y + smaller.height * 0.4 };
  const under = (p: typeof fit) => [((at.x - smaller.x) * ratio - p.left) / p.scale, ((at.y - smaller.y) * ratio - p.top) / p.scale];
  await page.mouse.move(at.x, at.y);
  await page.mouse.wheel(0, -400);
  await expect.poll(async () => (await placement(preview)).scale).toBeGreaterThan(fit.scale * 1.8);
  const zoomed = await placement(preview);
  expect(Math.abs(under(zoomed)[0] - under(fit)[0])).toBeLessThan(0.5);
  expect(Math.abs(under(zoomed)[1] - under(fit)[1])).toBeLessThan(0.5);
  expect(await placement(original)).toEqual(zoomed);
  await expect(zoom).not.toHaveValue('1');
  // Dragging moves the image with the pointer, in both panes.
  await page.mouse.down();
  await page.mouse.move(at.x + 30, at.y - 20, { steps: 3 });
  await page.mouse.up();
  await expect.poll(async () => (await placement(preview)).left).toBeCloseTo(zoomed.left + 30 * ratio, 0);
  const moved = await placement(preview);
  expect(moved.top).toBeCloseTo(zoomed.top - 20 * ratio, 0);
  expect(moved.scale).toBe(zoomed.scale);
  expect(await placement(original)).toEqual(moved);
  // Zooming back out with the wheel ends at the fitted view; the other views keep working the same way.
  await page.mouse.wheel(0, 4000);
  await expect(zoom).toHaveValue('1');
  expect(await placement(preview)).toEqual(fit);
  await f.dialog.getByRole('radio', { name: 'Compare', exact: true }).click();
  const compare = f.dialog.getByRole('group', { name: 'Compare preview', exact: true });
  const box = (await compare.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.75, box.y + box.height / 2);
  await page.mouse.wheel(0, -300);
  await expect(zoom).not.toHaveValue('1');
  // Dragging the divider moves the comparison; dragging elsewhere moves the image.
  const position = f.dialog.getByLabel('Compare position', { exact: true });
  await expect(position).toHaveValue('50');
  await page.mouse.move(box.x + box.width / 2, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.25, box.y + 20, { steps: 3 });
  await page.mouse.up();
  await expect(position).toHaveValue('25');
  const held = await placement(preview);
  await page.mouse.move(box.x + box.width * 0.75, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.75 - 25, box.y + box.height / 2, { steps: 3 });
  await page.mouse.up();
  await expect.poll(async () => (await placement(preview)).left).toBeCloseTo(held.left - 25 * ratio, 0);
  await expect(position).toHaveValue('25');
  await f.dialog.getByRole('button', { name: 'Fit', exact: true }).click();
  await expect(zoom).toHaveValue('1');
});

test('picked colors are kept exactly and the new options retrace the preview', async ({ page }) => {
  const f = await placeBitmap(page);
  await f.open();
  const apply = f.dialog.getByRole('button', { name: 'Apply', exact: true });
  const summary = f.dialog.locator('.summary');
  await expect(apply).toBeEnabled();
  await expect(f.dialog.getByLabel('Colors', { exact: true })).toHaveAttribute('max', '256');
  // Pick the blue from the original: it becomes a color the trace must use.
  await f.dialog.getByRole('button', { name: 'Pick colors from image', exact: true }).click();
  const original = f.dialog.getByLabel('Original bitmap', { exact: true });
  const p = await placement(original), box = (await original.boundingBox())!, ratio = await page.evaluate(() => devicePixelRatio);
  await page.mouse.click(box.x + (p.left + 170 * p.scale) / ratio, box.y + (p.top + 20 * p.scale) / ratio);
  const chip = f.dialog.getByRole('button', { name: 'Remove picked color #0000FF', exact: true });
  await expect(chip).toBeVisible();
  await expect(f.dialog.getByLabel('Trace preset', { exact: true })).toHaveValue('default');
  await expect(apply).toBeEnabled();
  await expect(summary).toContainText('2 colors');
  // Each new option is a setting like the others: changing it retraces.
  for (const [label, value] of [['Clean up image', 'medium'], ['Edge cleanup', 'strong'], ['Trace detail', '2048']] as const) {
    await f.dialog.getByLabel(label, { exact: true }).selectOption(value);
    await expect(apply).toBeEnabled();
  }
  await f.dialog.getByLabel('Straighten lines', { exact: true }).check();
  await f.dialog.getByLabel('Merge similar colors value', { exact: true }).fill('20');
  await f.dialog.getByLabel('Merge similar colors value', { exact: true }).press('Enter');
  await expect(apply).toBeEnabled();
  await chip.click();
  await expect(chip).toHaveCount(0);
  await expect(apply).toBeEnabled();
  await apply.click();
  await expect(f.dialog).toHaveCount(0);
  const artwork = (await f.read())!.layers[0].keys[0].shapes;
  expect(artwork.map(shape => [shape.kind, shape.fill, shape.contours?.length]))
    .toEqual([['polygon', '#ff0000', 2], ['polygon', '#0000ff', 1]]);
});
