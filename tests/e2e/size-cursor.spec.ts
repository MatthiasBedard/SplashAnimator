import { fillDrawingStrokeWidth } from './drawing-stroke-width';
import { expect, test, type Page } from '@playwright/test';

// With the preference on, Brush and Pencil outline the stroke they will draw around the pointer:
// the Brush at its full-pressure width and nib shape, the Pencil at its line width, both scaled
// by the zoom.
async function open(page: Page, preferences: Record<string, unknown>) {
  await page.addInitScript(p => localStorage.setItem('splash-editor-preferences-v1', JSON.stringify(p)), preferences);
  await page.goto('/');
  const launch = page.getByRole('button', { name: 'Open editor', exact: true });
  const brush = page.getByRole('button', { name: 'Brush', exact: true });
  await expect(launch.or(brush).first()).toBeVisible({ timeout: 30_000 });
  if (await launch.isVisible()) await launch.click();
  await page.getByRole('combobox', { name: 'Zoom', exact: true }).selectOption('1');
}

const outline = (page: Page) => page.getByTestId('size-cursor');
const cursor = (page: Page) => page.getByLabel('Drawing stage', { exact: true }).evaluate(n => getComputedStyle(n).cursor);
const size = (page: Page) => outline(page).evaluate(n => [parseFloat((n as HTMLElement).style.width), parseFloat((n as HTMLElement).style.height)]);

test('Brush and Pencil show their stroke size as the cursor when the preference is on', async ({ page }) => {
  await open(page, { brushSizeCursor: true, pencilSizeCursor: true });
  const canvas = page.getByLabel('Drawing stage', { exact: true });
  const box = (await canvas.boundingBox())!;
  await page.getByRole('button', { name: 'Brush', exact: true }).click();
  await page.getByLabel('Brush size', { exact: true }).first().fill('30');
  await page.getByLabel('Brush size', { exact: true }).first().press('Tab');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect(outline(page)).toBeVisible();
  // The outline replaces the pointer: no crosshair on top of it.
  expect(await cursor(page)).toBe('none');
  expect(await size(page)).toEqual([30, 30]);

  await page.getByLabel('Brush nib', { exact: true }).selectOption({ label: 'Calligraphy' });
  await page.mouse.move(box.x + box.width / 2 + 5, box.y + box.height / 2);
  expect(await size(page)).toEqual([30, 9]);

  await page.getByRole('combobox', { name: 'Zoom', exact: true }).selectOption('2');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  expect((await size(page))[0]).toBe(60);

  await page.getByRole('button', { name: 'Pencil', exact: true }).click();
  await fillDrawingStrokeWidth(page, '5');
  await page.getByLabel('Drawing stroke width', { exact: true }).press('Tab');
  await page.mouse.move(box.x + box.width / 2 + 5, box.y + box.height / 2);
  expect(await size(page)).toEqual([10, 10]);
  expect(await cursor(page)).toBe('none');

  await page.mouse.move(box.x - 40, box.y - 40);
  await expect(outline(page)).toHaveCount(0);
});

test('the size cursor stays off unless chosen in Preferences', async ({ page }) => {
  await open(page, {});
  const canvas = page.getByLabel('Drawing stage', { exact: true });
  const box = (await canvas.boundingBox())!;
  await page.getByRole('button', { name: 'Brush', exact: true }).click();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await expect(outline(page)).toHaveCount(0);
  expect(await cursor(page)).not.toBe('none');
});
