import { test, expect } from '@playwright/test';
import type { Project } from '../../packages/document/src';

test('color wells open the shared picker with hue, alpha slider and hex, one undo per choice', async ({ page }, testInfo) => {
  await page.goto('/');
  await page.getByLabel('Drawing mode', { exact: true }).selectOption('object');
  const canvas = page.getByLabel('Drawing stage', { exact: true });
  const box = (await canvas.boundingBox())!;
  const read = () => page.evaluate(() =>
    (JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project).layers[0].keys[0].shapes);
  const picker = page.getByRole('dialog', { name: 'Color picker', exact: true });

  // The toolbar fill well opens the picker, with an alpha slider, instead of the system dialog.
  await page.getByLabel('Drawing fill', { exact: true }).click();
  await expect(picker).toBeVisible();
  await expect(picker.getByLabel('Alpha', { exact: true })).toHaveValue('100');
  await picker.getByLabel('Hex color', { exact: true }).fill('#ff0000');
  await picker.getByLabel('Hex color', { exact: true }).press('Enter');
  await picker.getByLabel('Alpha', { exact: true }).fill('40');
  await expect(picker.getByLabel('Hex color', { exact: true })).toHaveValue('#FF000066');
  await page.screenshot({ path: testInfo.outputPath('picker.png') });
  await page.keyboard.press('Escape');
  await expect(picker).toBeHidden();

  // New artwork takes the translucent fill.
  await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
  await page.mouse.move(box.x + 300, box.y + 200);
  await page.mouse.down();
  await page.mouse.move(box.x + 450, box.y + 300, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => (await read())[0]?.fill).toBe('#ff000066');

  // A selected object's fill well: dragging in the color field is one edit on release.
  await page.getByLabel('Selected fill', { exact: true }).click();
  await expect(picker.getByLabel('Alpha', { exact: true })).toHaveValue('40');
  const field = (await picker.getByRole('slider', { name: 'Saturation and brightness' }).boundingBox())!;
  await page.mouse.move(field.x + 2, field.y + 2);
  await page.mouse.down();
  await page.mouse.move(field.x + 4, field.y + 3, { steps: 3 });
  await page.mouse.up();
  // Top-left of the field is white; the alpha is kept.
  await expect.poll(async () => {
    const fill = (await read())[0].fill;
    return fill.endsWith('66') && [1, 3, 5].every(i => parseInt(fill.slice(i, i + 2), 16) >= 0xf0);
  }).toBe(true);
  await picker.getByLabel('Alpha percent', { exact: true }).fill('100');
  await picker.getByLabel('Alpha percent', { exact: true }).press('Tab');
  await expect.poll(async () => (await read())[0].fill).toMatch(/^#[\da-f]{6}$/);
  await page.keyboard.press('Escape');
  // Each choice is one undo step: first the alpha change, then the drag.
  await canvas.press('Control+z');
  await expect.poll(async () => (await read())[0].fill).toMatch(/^#f[\da-f]{5}66$/);
  expect((await read())[0].fill).not.toBe('#ff000066');
  await canvas.press('Control+z');
  await expect.poll(async () => (await read())[0].fill).toBe('#ff000066');

  // RGB-only wells (stage color) show no alpha slider.
  await page.mouse.click(box.x + 30, box.y + 30);
  await page.getByLabel('Stage color', { exact: true }).click();
  await expect(picker).toBeVisible();
  await expect(picker.getByLabel('Alpha', { exact: true })).toHaveCount(0);
  await picker.getByLabel('Hex color', { exact: true }).fill('#123456');
  await picker.getByLabel('Hex color', { exact: true }).press('Enter');
  await expect.poll(async () => page.evaluate(() =>
    (JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project).background)).toBe('#123456');
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('the close button preserves the color and automatic closing only follows a swatch pick', async ({ page }, testInfo) => {
  await page.goto('/');
  const fill = page.getByLabel('Drawing fill', { exact: true });
  const picker = page.getByRole('dialog', { name: 'Color picker', exact: true });
  const close = picker.getByRole('button', { name: 'Close color picker' });
  const swatch = picker.getByRole('button', { name: 'Picker palette #2389ED', exact: true });
  await fill.click();
  await swatch.click();
  await expect(picker).toBeVisible();
  await picker.screenshot({ path: testInfo.outputPath('selector.png') });
  await close.click();
  await expect(picker).toBeHidden();
  await expect(fill).toHaveValue('#2389ed');
  await expect(fill).toBeFocused();

  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('button', { name: 'Preferences…', exact: true }).click();
  const preferences = page.getByRole('dialog', { name: 'Preferences', exact: true });
  const autoClose = preferences.getByLabel('Close color selector on color pick', { exact: true });
  await expect(autoClose).not.toBeChecked();
  await autoClose.check();
  await preferences.getByRole('button', { name: 'Done', exact: true }).click();
  await page.reload();
  await fill.click();
  const hex = picker.getByLabel('Hex color', { exact: true });
  await hex.fill('#ff0000');
  await hex.press('Enter');
  await picker.getByLabel('Alpha', { exact: true }).fill('40');
  await expect(hex).toHaveValue('#FF000066');
  await swatch.click();
  await expect(picker).toBeHidden();
  await expect(fill).toHaveValue('#2389ed');
  await expect(fill).toBeFocused();
});

test.describe('touch color selector', () => {
  test.use({ hasTouch: true, viewport: { width: 1024, height: 600 } });

  test('tapping a project color closes the popup, and the close button works independently', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('splash-editor-preferences-v1',
      JSON.stringify({ closeColorSelectorOnPick: true })));
    await page.goto('/');
    const fill = page.getByLabel('Drawing fill', { exact: true });
    const picker = page.getByRole('dialog', { name: 'Color picker', exact: true });
    await fill.tap();
    const swatch = picker.getByRole('group', { name: 'Picker project colors' }).getByRole('button').first();
    const color = await swatch.getAttribute('data-color');
    await swatch.tap();
    await expect(picker).toBeHidden();
    await expect(fill).toHaveValue(color!);
    await fill.tap();
    await picker.getByRole('button', { name: 'Close color picker' }).tap();
    await expect(picker).toBeHidden();
    await expect(fill).toHaveValue(color!);
  });
});

test('the picker stays on screen, scrolls all palette and project colors, and offers RGB, HSL and CMYK modes', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 620 });
  await page.goto('/');
  await page.getByLabel('Drawing mode', { exact: true }).selectOption('object');
  const canvas = page.getByLabel('Drawing stage', { exact: true });
  const box = (await canvas.boundingBox())!;
  const picker = page.getByRole('dialog', { name: 'Color picker', exact: true });
  const onScreen = async () => {
    const b = (await picker.boundingBox())!;
    expect(b.x).toBeGreaterThanOrEqual(0);
    expect(b.y).toBeGreaterThanOrEqual(0);
    expect(b.x + b.width).toBeLessThanOrEqual(1100);
    expect(b.y + b.height).toBeLessThanOrEqual(620);
  };
  // Draw a shape so its color becomes a project color.
  await page.getByLabel('Drawing fill', { exact: true }).fill('#13579b');
  await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  await page.mouse.move(cx - 6, cy - 4);
  await page.mouse.down();
  await page.mouse.move(cx + 6, cy + 4, { steps: 3 });
  await page.mouse.up();
  await expect(page.getByText('1 object at frame 1')).toBeVisible();

  // The stroke well sits low on the left; the selected fill well sits at the right edge.
  await page.getByLabel('Drawing stroke', { exact: true }).click();
  await expect(picker).toBeVisible();
  await onScreen();
  // Every palette swatch is present, in a scrolling area, along with the project colors.
  const scroll = picker.locator('.swatch-scroll');
  expect(await scroll.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
  await expect(picker.getByRole('group', { name: 'Picker palette', exact: true }).getByRole('button')).toHaveCount(48);
  await expect(picker.getByRole('button', { name: 'Picker project #13579B', exact: true })).toBeAttached();
  await page.keyboard.press('Escape');
  await page.getByLabel('Selected fill', { exact: true }).scrollIntoViewIfNeeded();
  await page.getByLabel('Selected fill', { exact: true }).click();
  await onScreen();

  // RGB: channel fields set the color directly.
  await picker.getByRole('tab', { name: 'RGB', exact: true }).click();
  await onScreen();
  for (const [name, value] of [['Red', '10'], ['Green', '200'], ['Blue', '30']]) {
    await picker.getByLabel(`${name} value`, { exact: true }).fill(value);
    await picker.getByLabel(`${name} value`, { exact: true }).press('Tab');
  }
  await expect(picker.getByLabel('Hex color', { exact: true })).toHaveValue('#0AC81E');
  // HSL reads the same color; Lightness 100 is white.
  await picker.getByRole('tab', { name: 'HSL', exact: true }).click();
  await expect(picker.getByLabel('Hue value', { exact: true })).toHaveValue('126');
  await picker.getByLabel('Lightness value', { exact: true }).fill('100');
  await picker.getByLabel('Lightness value', { exact: true }).press('Tab');
  await expect(picker.getByLabel('Hex color', { exact: true })).toHaveValue('#FFFFFF');
  // CMYK: full magenta and yellow on white make red.
  await picker.getByRole('tab', { name: 'CMYK', exact: true }).click();
  for (const name of ['Magenta', 'Yellow']) {
    await picker.getByLabel(`${name} value`, { exact: true }).fill('100');
    await picker.getByLabel(`${name} value`, { exact: true }).press('Tab');
  }
  await expect(picker.getByLabel('Hex color', { exact: true })).toHaveValue('#FF0000');
  await expect.poll(() => page.evaluate(() =>
    (JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project).layers[0].keys[0].shapes[0].fill)).toBe('#ff0000');
  // The chosen mode is remembered.
  await page.keyboard.press('Escape');
  await page.getByLabel('Selected fill', { exact: true }).click();
  await expect(picker.getByRole('tab', { name: 'CMYK', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('Color panel swatches: right-click to edit or remove, and drag to swap in edit mode', async ({ page }) => {
  await page.goto('/');
  const panel = page.locator('#dock-body-color');
  const grid = panel.getByRole('group', { name: 'Palette swatches', exact: true });
  const names = () => grid.getByRole('button').evaluateAll(buttons => buttons.map(b => b.getAttribute('aria-label')));
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('splash-color-swatches-v1') ?? '[]') as string[]);
  await grid.scrollIntoViewIfNeeded();
  const before = await names();
  expect(before.slice(0, 3)).toEqual(['Palette #FFFFFF', 'Palette #EEEEEE', 'Palette #CCCCCC']);

  // Right-click → Remove color.
  await grid.getByRole('button', { name: 'Palette #EEEEEE', exact: true }).click({ button: 'right' });
  const menu = page.getByRole('menu', { name: 'Palette swatch actions', exact: true });
  await expect(menu).toBeVisible();
  await menu.getByRole('menuitem', { name: 'Remove color' }).click();
  await expect(grid.getByRole('button', { name: 'Palette #EEEEEE', exact: true })).toHaveCount(0);
  expect((await saved()).includes('#eeeeee')).toBe(false);

  // Right-click → Edit color opens the picker on that swatch.
  await grid.getByRole('button', { name: 'Palette #CCCCCC', exact: true }).click({ button: 'right' });
  await menu.getByRole('menuitem', { name: 'Edit color…' }).click();
  const picker = page.getByRole('dialog', { name: 'Color picker', exact: true });
  await expect(picker).toBeVisible();
  await picker.getByLabel('Hex color', { exact: true }).fill('#12345680');
  await picker.getByLabel('Hex color', { exact: true }).press('Enter');
  await expect.poll(saved).toContain('#12345680');
  expect((await saved()).indexOf('#12345680')).toBe(1);
  await page.keyboard.press('Escape');

  // In edit mode, dropping a swatch on another swaps them.
  await expect(panel.getByRole('button', { name: 'Done editing' })).toBeVisible();
  const first = (await grid.getByRole('button', { name: 'Palette #FFFFFF', exact: true }).boundingBox())!;
  const third = (await grid.getByRole('button', { name: 'Palette #AAAAAA', exact: true }).boundingBox())!;
  await page.mouse.move(first.x + first.width / 2, first.y + first.height / 2);
  await page.mouse.down();
  await page.mouse.move(third.x + third.width / 2, third.y + third.height / 2, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await names()).slice(0, 3)).toEqual(['Palette #AAAAAA', 'Palette #12345680', 'Palette #FFFFFF']);
  expect((await saved()).slice(0, 3)).toEqual(['#aaaaaa', '#12345680', '#ffffff']);
  // Alt+arrow swaps with the neighbor from the keyboard.
  await grid.getByRole('button', { name: 'Palette #AAAAAA', exact: true }).focus();
  await page.keyboard.press('Alt+ArrowRight');
  await expect.poll(async () => (await names()).slice(0, 2)).toEqual(['Palette #12345680', 'Palette #AAAAAA']);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('Accessibility preference labels wide swatches with color names, or basic color and hex', async ({ page }, testInfo) => {
  await page.goto('/');
  const panel = page.locator('#dock-body-color');
  const grid = panel.getByRole('group', { name: 'Palette swatches', exact: true });
  await expect(grid.locator('.swatch-name')).toHaveCount(0);

  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('button', { name: 'Preferences…', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Preferences', exact: true });
  await dialog.getByRole('tab', { name: 'Accessibility', exact: true }).click();
  await dialog.getByLabel('Color-blind color palette', { exact: true }).check();
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();

  // Named colors show only their name; other colors show their basic color, then the hex code.
  await grid.scrollIntoViewIfNeeded();
  await expect(grid.getByRole('button', { name: 'Palette #FFFFFF', exact: true })).toHaveText('White');
  await expect(grid.getByRole('button', { name: 'Palette #000000', exact: true })).toHaveText('Black');
  await expect(grid.getByRole('button', { name: 'Palette #2389ED', exact: true })).toHaveText('Blue#2389ED');
  await expect(grid.getByRole('button', { name: 'Palette #743811', exact: true })).toHaveText('Brown#743811');
  // Swatches are wide enough for the text.
  const swatch = (await grid.getByRole('button', { name: 'Palette #2389ED', exact: true }).boundingBox())!;
  expect(swatch.width).toBeGreaterThanOrEqual(70);
  await page.screenshot({ path: testInfo.outputPath('labelled-panel.png') });
  // The selected color's name follows its hex code at the top of the Color panel.
  await expect(panel.getByLabel('Paint hex', { exact: true })).toHaveValue('#6D5EFC');
  await expect(panel.getByLabel('Paint hex', { exact: true })).toHaveAccessibleDescription('Purple');
  await panel.getByRole('button', { name: 'Palette #000000', exact: true }).click();
  await expect(panel.getByLabel('Paint hex', { exact: true })).toHaveAccessibleDescription('Black');

  // The picker uses the same labelled swatches.
  await page.getByLabel('Drawing fill', { exact: true }).click();
  const picker = page.getByRole('dialog', { name: 'Color picker', exact: true });
  await expect(picker.getByRole('button', { name: 'Picker palette #F34246', exact: true })).toHaveText('Red#F34246');
  // And in the picker, the name updates with the color.
  await expect(picker.getByLabel('Hex color', { exact: true })).toHaveAccessibleDescription('Black');
  await picker.getByRole('button', { name: 'Picker palette #2389ED', exact: true }).click();
  await expect(picker.getByLabel('Hex color', { exact: true })).toHaveAccessibleDescription('Blue');
  await picker.getByLabel('Hex color', { exact: true }).fill('#6495ED');
  await picker.getByLabel('Hex color', { exact: true }).press('Enter');
  await expect(picker.getByLabel('Hex color', { exact: true })).toHaveAccessibleDescription('Cornflower Blue');
  await picker.screenshot({ path: testInfo.outputPath('labelled-picker.png') });
  await page.keyboard.press('Escape');

  // The preference is remembered.
  await page.reload();
  await expect(page.locator('#dock-body-color').getByRole('button', { name: 'Palette #FFFFFF', exact: true })).toHaveText('White');
});

/** The editor with an opaque green rectangle 120 by 80 around the middle of the stage, not selected. */
async function greenRectangle(page: import('@playwright/test').Page) {
  await page.goto('/');
  const launch = page.getByRole('button', { name: 'Open editor', exact: true });
  const fill = page.getByLabel('Drawing fill', { exact: true });
  await expect(launch.or(fill).first()).toBeVisible({ timeout: 30_000 });
  if (await launch.isVisible()) await launch.click();
  await page.getByLabel('Drawing mode', { exact: true }).selectOption('object');
  const picker = page.getByRole('dialog', { name: 'Color picker', exact: true });
  const hex = picker.getByLabel('Hex color', { exact: true });
  await fill.click();
  await hex.fill('#12ab34');
  await hex.press('Enter');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
  const box = (await page.getByLabel('Drawing stage', { exact: true }).boundingBox())!;
  const middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(middle.x - 60, middle.y - 40);
  await page.mouse.down();
  await page.mouse.move(middle.x + 60, middle.y + 40, { steps: 4 });
  await page.mouse.up();
  await page.getByRole('button', { name: 'Selection', exact: true }).click();
  await page.mouse.click(middle.x - 150, middle.y);
  await expect(page.getByLabel('Selected fill', { exact: true })).toHaveCount(0);
  return { middle, fill, picker, hex };
}

test('Sample a color from the screen takes the next click in the window and leaves the view free to move', async ({ page }) => {
  const { middle, fill, picker, hex } = await greenRectangle(page);
  const sample = picker.getByRole('button', { name: 'Sample a color from the screen', exact: true });
  const lens = page.getByTestId('sampler-lens');
  const zoom = page.getByRole('combobox', { name: 'Zoom', exact: true });

  // The picker steps aside; the lens follows the pointer with the color and an enlarged view.
  await fill.click();
  await picker.getByLabel('Alpha', { exact: true }).fill('40');
  await sample.click();
  await expect(picker).toBeHidden();
  await page.mouse.move(middle.x + 31, middle.y + 17);
  await expect(lens).toBeVisible();
  await expect(page.getByTestId('sampler-color')).toHaveText('#12AB34');
  await expect(page.getByTestId('sampler-zoom')).toBeVisible();
  // The enlarged view shows the pixels there.
  const centre = () => page.getByTestId('sampler-zoom').locator('canvas').evaluate((canvas: HTMLCanvasElement) =>
    [...canvas.getContext('2d')!.getImageData(49, 49, 1, 1).data.slice(0, 3)]);
  expect(await centre()).toEqual([0x12, 0xab, 0x34]);

  // The wheel still zooms the stage while sampling, and the lens reads the new view.
  const before = await zoom.inputValue();
  await page.mouse.wheel(0, -240);
  await expect.poll(() => zoom.inputValue()).not.toBe(before);
  await expect(lens).toBeVisible();
  await expect(page.getByTestId('sampler-color')).toHaveText('#12AB34');

  // The click picks the color, keeps the alpha, and comes back to the same well.
  await page.mouse.down();
  await page.mouse.up();
  await expect(lens).toBeHidden();
  await expect(fill).toHaveValue('#12ab34');
  await expect(picker).toBeVisible();
  await expect(hex).toHaveValue('#12AB3466');
  // It picked a color and did nothing else: the rectangle is not selected.
  await expect(page.getByLabel('Selected fill', { exact: true })).toHaveCount(0);

  // Escape cancels and returns to the picker with the color as it was. So does a right-click.
  await sample.click();
  await page.mouse.move(middle.x - 300, middle.y - 200);
  await expect(lens).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(lens).toBeHidden();
  await expect(picker).toBeVisible();
  await expect(fill).toHaveValue('#12ab34');
  await sample.click();
  await page.mouse.move(middle.x - 300, middle.y - 200);
  await page.mouse.click(middle.x - 300, middle.y - 200, { button: 'right' });
  await expect(lens).toBeHidden();
  await expect(picker).toBeVisible();
  await expect(fill).toHaveValue('#12ab34');
  await expect(page.getByRole('menu')).toHaveCount(0);
});

test('the Eyedropper shows the color and an enlarged view at the pointer, and a right-click takes the stroke color', async ({ page }, testInfo) => {
  const { middle, fill } = await greenRectangle(page);
  const stroke = page.getByLabel('Drawing stroke', { exact: true });
  const lens = page.getByTestId('sampler-lens');
  await fill.fill('#000000');
  await expect(stroke).not.toHaveValue('#12ab34');
  await page.getByRole('button', { name: 'Eyedropper', exact: true }).click();
  await page.getByLabel('Keep sampling', { exact: true }).check();
  await expect(lens).toBeHidden();
  await page.mouse.move(middle.x + 20, middle.y + 10);
  await expect(lens).toBeVisible();
  await expect(page.getByTestId('sampler-color')).toHaveText('#12AB34');
  await expect(page.getByTestId('sampler-zoom')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('eyedropper-lens.png') });

  // The right button takes the color for the stroke, and opens no menu.
  await page.mouse.click(middle.x + 20, middle.y + 10, { button: 'right' });
  await expect(stroke).toHaveValue('#12ab34');
  await expect(fill).toHaveValue('#000000');
  await expect(page.getByRole('menu')).toHaveCount(0);
  // The left button takes the fill, as before.
  await page.mouse.click(middle.x + 20, middle.y + 10);
  await expect(fill).toHaveValue('#12ab34');

  // The lens leaves with the pointer, and the enlarged view can be turned off in Preferences.
  await page.mouse.move(middle.x, 5);
  await expect(lens).toBeHidden();
  await page.evaluate(() => {
    const key = 'splash-editor-preferences-v1';
    localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key) ?? '{}'), samplerZoom: false }));
  });
  await page.reload();
  const launch = page.getByRole('button', { name: 'Open editor', exact: true });
  const recover = page.getByRole('button', { name: 'Recover changes', exact: true });
  await expect(launch.or(recover).or(fill).first()).toBeVisible({ timeout: 30_000 });
  if (await launch.isVisible()) await launch.click();
  if (await recover.isVisible()) await recover.click();
  await page.getByRole('button', { name: 'Eyedropper', exact: true }).click();
  await page.mouse.move(middle.x + 20, middle.y + 10);
  await expect(lens).toBeVisible();
  await expect(page.getByTestId('sampler-zoom')).toHaveCount(0);
});

test('colors drag from one color well to another and from the palette onto a well', async ({ page }) => {
  const { fill, picker, hex } = await greenRectangle(page);
  const stroke = page.getByLabel('Drawing stroke', { exact: true });
  await expect(fill).toHaveValue('#12ab34');
  await expect(stroke).not.toHaveValue('#12ab34');
  const centre = async (locator: import('@playwright/test').Locator) => {
    const box = (await locator.boundingBox())!;
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  const drag = async (from: import('@playwright/test').Locator, to: import('@playwright/test').Locator) => {
    const a = await centre(from), b = await centre(to);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2 + 12, { steps: 3 });
    await expect(page.getByTestId('carried-color')).toBeVisible();
    await page.mouse.move(b.x, b.y, { steps: 3 });
    await page.mouse.up();
    await expect(page.getByTestId('carried-color')).toHaveCount(0);
  };

  // The fill color goes to the stroke well, and no picker opens for either.
  await drag(fill, stroke);
  await expect(stroke).toHaveValue('#12ab34');
  await expect(fill).toHaveValue('#12ab34');
  await expect(picker).toBeHidden();

  // A translucent color keeps its alpha on the way.
  await fill.click();
  await hex.fill('#3366cc80');
  await hex.press('Enter');
  await page.keyboard.press('Escape');
  await drag(fill, stroke);
  await expect(stroke).toHaveValue('#3366cc');
  await expect(stroke).toHaveAttribute('data-paint', '#3366cc80');

  // A palette swatch dropped on a well sets it; the swatch is not otherwise chosen.
  const swatch = page.locator('#dock-body-color').getByRole('button', { name: 'Palette #FFFFFF', exact: true });
  await swatch.scrollIntoViewIfNeeded();
  await drag(swatch, fill);
  await expect(fill).toHaveValue('#ffffff');
  await expect(stroke).toHaveValue('#3366cc');

  // A plain click on a well still opens the picker, and Escape gives up a drag.
  const a = await centre(stroke), b = await centre(fill);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 3 });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(fill).toHaveValue('#ffffff');
  await fill.click();
  await expect(picker).toBeVisible();
});
