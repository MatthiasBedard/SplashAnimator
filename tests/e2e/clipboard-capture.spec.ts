import { test, expect, type Page } from '@playwright/test';
import { newProject } from '../../packages/document/src';

// A 600 × 360 white page with a red rectangle at (250,190), 40 × 30, shown at 100%.
async function setup(page: Page) {
  const project = newProject();
  project.width = 600;
  project.height = 360;
  project.layers[0].keys[0].shapes = [{
    id: 'art', kind: 'rectangle', x: 250, y: 190, width: 40, height: 30, rotation: 0,
    fill: '#ff0000', stroke: '#000000', strokeWidth: 0, points: [],
  }];
  await page.addInitScript(project => {
    if (!localStorage.getItem('splash-recovery-v1'))
      localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
  }, project);
  await page.goto('/');
  const recover = page.getByRole('button', { name: 'Recover changes', exact: true });
  await recover.click({ timeout: 30_000 });
  await expect(recover).toHaveCount(0);
  await page.getByRole('combobox', { name: 'Zoom', exact: true }).selectOption('1');
  const canvas = page.getByLabel('Drawing stage', { exact: true });
  const box = (await canvas.boundingBox())!;
  // The page is centred in the drawing area.
  const at = (x: number, y: number) => ({ x: box.x + box.width / 2 + x - 300, y: box.y + box.height / 2 + y - 180 });
  return { project, canvas, at };
}

async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2);
  await page.mouse.move(to.x, to.y);
  await page.mouse.up();
}

// The tool sits beside Export, which only a registered copy shows: pnpm test:licensing <this file>.
test.skip(!process.env.SPLASH_TEST_LICENSE, 'Run with the isolated licensing fixture.');

/** The PNG on the clipboard: its size and the colors of chosen pixels. */
function clipboardPicture(page: Page, points: [number, number][]) {
  return page.evaluate(async points => {
    const items = await navigator.clipboard.read();
    const item = items.find(item => item.types.includes('image/png'));
    if (!item) return null;
    const bitmap = await createImageBitmap(await item.getType('image/png'));
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height), ctx = canvas.getContext('2d')!;
    ctx.drawImage(bitmap, 0, 0);
    return {
      width: bitmap.width, height: bitmap.height,
      colors: points.map(([x, y]) => Array.from(ctx.getImageData(x, y, 1, 1).data)),
    };
  }, points);
}

test('Clipboard tool copies the marked area of the drawing as a picture', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const { canvas, at } = await setup(page);
  const tool = page.getByRole('button', { name: 'Clipboard', exact: true });
  const exportButton = page.locator('.menubar .publish');
  const actions = page.getByRole('group', { name: 'Clipboard', exact: true });
  const ok = actions.getByRole('button', { name: 'OK', exact: true });
  const cancel = actions.getByRole('button', { name: 'Cancel', exact: true });
  const area = page.locator('[data-capture-area]');
  const handles = page.getByRole('button', { name: /^Resize the area from / });

  // The icon sits directly left of Export.
  const toolBox = (await tool.boundingBox())!, exportBox = (await exportButton.boundingBox())!;
  expect(toolBox.x + toolBox.width).toBeLessThanOrEqual(exportBox.x);
  expect(exportBox.x - (toolBox.x + toolBox.width)).toBeLessThan(12);

  await canvas.click({ position: { x: 5, y: 5 } });
  await tool.click();
  await expect(tool).toHaveCount(0);
  await expect(cancel).toBeVisible();
  await expect(ok).toBeDisabled();
  await expect(area).toHaveCount(0);
  // Cancel and OK take the icon's place, still left of Export.
  const okBox = (await ok.boundingBox())!;
  expect(okBox.x + okBox.width).toBeLessThanOrEqual((await exportButton.boundingBox())!.x);

  // Draw, then draw again somewhere else: the second area replaces the first.
  await drag(page, at(20, 20), at(120, 90));
  await expect(area).toHaveCount(1);
  await expect(handles).toHaveCount(8);
  await expect(ok).toBeEnabled();
  await drag(page, at(230, 170), at(310, 240));
  await expect(area).toHaveCount(1);
  let box = (await area.boundingBox())!;
  expect([box.x, box.y, box.width, box.height].map(Math.round))
    .toEqual([at(230, 170).x, at(230, 170).y, 80, 70].map(Math.round));

  // Resize from a corner and move the whole area.
  const corner = (await page.getByRole('button', { name: 'Resize the area from bottom right', exact: true }).boundingBox())!;
  await drag(page, { x: corner.x + corner.width / 2, y: corner.y + corner.height / 2 },
    { x: corner.x + corner.width / 2 + 20, y: corner.y + corner.height / 2 + 10 });
  box = (await area.boundingBox())!;
  expect([box.width, box.height].map(Math.round)).toEqual([100, 80]);
  await drag(page, { x: box.x + 50, y: box.y + 40 }, { x: box.x + 40, y: box.y + 30 });
  box = (await area.boundingBox())!;
  expect([box.x, box.y, box.width, box.height].map(Math.round))
    .toEqual([at(220, 160).x, at(220, 160).y, 100, 80].map(Math.round));
  // A click beside the area keeps it.
  await page.mouse.click(at(20, 20).x, at(20, 20).y);
  await expect(area).toHaveCount(1);
  // Nothing was drawn, selected or changed in the project while marking the area.
  await expect(page.getByText(/^Copied/)).toHaveCount(0);

  await ok.click();
  await expect(page.getByText(/^Copied .* to the clipboard$/)).toBeVisible();
  await expect(actions).toHaveCount(0);
  await expect(area).toHaveCount(0);
  await expect(tool).toBeVisible();

  // The area starts at page point (220,160): the red rectangle is at (30,30)-(70,60) in it.
  const ratio = await page.evaluate(() => devicePixelRatio);
  const px = (value: number) => Math.round(value * ratio);
  const picture = await clipboardPicture(page, [[px(50), px(45)], [px(10), px(10)], [px(90), px(70)]]);
  expect(picture).toEqual({
    width: px(100), height: px(80),
    colors: [[255, 0, 0, 255], [255, 255, 255, 255], [255, 255, 255, 255]],
  });
});

test('Clipboard tool leaves without copying on Cancel and Escape', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const { at } = await setup(page);
  await page.evaluate(() => navigator.clipboard.writeText('kept'));
  const tool = page.getByRole('button', { name: 'Clipboard', exact: true });
  const actions = page.getByRole('group', { name: 'Clipboard', exact: true });
  const area = page.locator('[data-capture-area]');

  await tool.click();
  await drag(page, at(20, 20), at(120, 90));
  await expect(area).toHaveCount(1);
  await actions.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(actions).toHaveCount(0);
  await expect(area).toHaveCount(0);
  await expect(tool).toBeFocused();

  await tool.click();
  await expect(area).toHaveCount(0); // A new use starts without the earlier area.
  await drag(page, at(20, 20), at(120, 90));
  await page.keyboard.press('Escape');
  await expect(actions).toHaveCount(0);
  await expect(tool).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('kept');

  // Enter sends the area, like OK.
  await tool.click();
  await drag(page, at(240, 180), at(300, 230));
  await page.keyboard.press('Enter');
  await expect(page.getByText(/^Copied .* to the clipboard$/)).toBeVisible();
  const ratio = await page.evaluate(() => devicePixelRatio);
  const picture = await clipboardPicture(page, [[Math.round(30 * ratio), Math.round(25 * ratio)]]);
  expect(picture).toEqual({ width: Math.round(60 * ratio), height: Math.round(50 * ratio), colors: [[255, 0, 0, 255]] });
});

test('Preferences turn the Clipboard tool off and on again', async ({ page }) => {
  await setup(page);
  const tool = page.getByRole('button', { name: 'Clipboard', exact: true });
  const publish = page.locator('.menubar .publish');
  await expect(tool).toBeVisible();
  const setting = async (on: boolean) => {
    await page.getByRole('button', { name: 'File', exact: true }).click();
    await page.getByRole('button', { name: 'Preferences…', exact: true }).click();
    const preferences = page.getByRole('dialog', { name: 'Preferences', exact: true });
    const shown = preferences.getByLabel('Show the Clipboard tool beside Export', { exact: true });
    await expect(shown).toBeChecked({ checked: !on });
    await shown.setChecked(on);
    await preferences.getByRole('button', { name: 'Done', exact: true }).click();
  };
  const right = async () => { const box = (await publish.boundingBox())!; return box.x + box.width; };
  const edge = await right();

  await setting(false);
  await expect(tool).toHaveCount(0);
  await expect(page.getByRole('group', { name: 'Clipboard', exact: true })).toHaveCount(0);
  // Export stays where it was, at the right end of the menu bar.
  await expect(publish).toBeVisible();
  expect(await right()).toBeCloseTo(edge, 0);

  // The choice is kept for the next start.
  await page.reload();
  await expect(publish).toBeVisible({ timeout: 30_000 });
  await expect(tool).toHaveCount(0);

  await setting(true);
  await expect(tool).toBeVisible();
  await tool.click();
  await expect(page.getByRole('group', { name: 'Clipboard', exact: true })).toBeVisible();
});
