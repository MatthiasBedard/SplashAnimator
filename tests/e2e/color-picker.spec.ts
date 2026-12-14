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

test('Sample a color from the screen uses the system sampler, or the window sampler where that is not available', async ({ page }) => {
  // A stand-in for the system sampler: the test decides when and what it picks.
  await page.addInitScript(() => {
    type Pick = { resolve: (value: { sRGBHex: string }) => void; reject: (cause: unknown) => void };
    const state = window as unknown as { samplerPick?: Pick; EyeDropper: unknown };
    state.EyeDropper = class {
      open() {
        return new Promise<{ sRGBHex: string }>((resolve, reject) => { state.samplerPick = { resolve, reject }; });
      }
    };
  });
  const settle = (how: 'resolve' | 'reject', value: unknown) => page.evaluate(([how, value]) => {
    const pick = (window as unknown as { samplerPick: Record<string, (value: unknown) => void> }).samplerPick;
    pick[how as string](how === 'reject' ? Object.assign(new Error('failed'), { name: value as string }) : value);
  }, [how, value] as const);
  await page.goto('/');
  const launch = page.getByRole('button', { name: 'Open editor', exact: true });
  const fill = page.getByLabel('Drawing fill', { exact: true });
  await expect(launch.or(fill).first()).toBeVisible({ timeout: 30_000 });
  if (await launch.isVisible()) await launch.click();
  await page.getByLabel('Drawing mode', { exact: true }).selectOption('object');
  const picker = page.getByRole('dialog', { name: 'Color picker', exact: true });
  const sample = picker.getByRole('button', { name: 'Sample a color from the screen', exact: true });
  const windowSampler = page.getByRole('application', { name: 'Click a color in the window to sample it. Escape cancels.' });
  const hex = picker.getByLabel('Hex color', { exact: true });

  // A rectangle to sample from.
  await fill.click();
  await hex.fill('#12ab34');
  await hex.press('Enter');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
  const canvas = page.getByLabel('Drawing stage', { exact: true });
  const box = (await canvas.boundingBox())!;
  const middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(middle.x - 60, middle.y - 40);
  await page.mouse.down();
  await page.mouse.move(middle.x + 60, middle.y + 40, { steps: 4 });
  await page.mouse.up();
  await page.getByRole('button', { name: 'Selection', exact: true }).click();
  await page.mouse.click(middle.x - 150, middle.y);
  await expect(page.getByLabel('Selected fill', { exact: true })).toHaveCount(0);

  // The system sampler, with the picker staying open or closed by the pick: the color arrives,
  // the alpha is kept, and the picker is on the same well afterwards.
  await fill.click();
  await picker.getByLabel('Alpha', { exact: true }).fill('40');
  await sample.click();
  await settle('resolve', { sRGBHex: '#3366CC' });
  await expect(fill).toHaveValue('#3366cc');
  await expect(hex).toHaveValue('#3366CC66');
  await sample.click();
  await page.keyboard.press('Escape');
  await expect(picker).toBeHidden();
  await settle('resolve', { sRGBHex: '#aa5500' });
  await expect(fill).toHaveValue('#aa5500');
  await expect(picker).toBeVisible();
  await expect(hex).toHaveValue('#AA550066');
  await expect(windowSampler).toBeHidden();

  // A system sampler that gives up at once (as in the desktop app) hands over to the window
  // sampler: the picker steps aside, and a click anywhere in the window picks the color there.
  await sample.click();
  await settle('reject', 'AbortError');
  await expect(windowSampler).toBeVisible();
  await expect(picker).toBeHidden();
  await page.mouse.move(middle.x + 31, middle.y + 17);
  await expect(windowSampler).toContainText('#12AB34');
  await page.mouse.down();
  await page.mouse.up();
  await expect(windowSampler).toBeHidden();
  await expect(fill).toHaveValue('#12ab34');
  await expect(picker).toBeVisible();
  await expect(hex).toHaveValue('#12AB3466');
  // The click picked a color and did nothing else: the rectangle is not selected.
  await expect(page.getByLabel('Selected fill', { exact: true })).toHaveCount(0);

  // Escape cancels and returns to the picker with the color as it was.
  await sample.click();
  await settle('reject', 'NotAllowedError');
  await expect(windowSampler).toBeVisible();
  await page.mouse.move(middle.x - 150, middle.y);
  await expect(windowSampler).toContainText('#FFFFFF');
  await page.keyboard.press('Escape');
  await expect(windowSampler).toBeHidden();
  await expect(picker).toBeVisible();
  await expect(fill).toHaveValue('#12ab34');

  // With no system sampler at all, the button still samples from the window.
  await page.evaluate(() => { delete (window as unknown as { EyeDropper?: unknown }).EyeDropper; });
  await sample.click();
  await expect(windowSampler).toBeVisible();
  await page.mouse.click(middle.x - 150, middle.y);
  await expect(fill).toHaveValue('#ffffff');
  await expect(hex).toHaveValue('#FFFFFF66');
});
