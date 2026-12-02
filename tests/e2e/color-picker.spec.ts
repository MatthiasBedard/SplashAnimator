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
  await canvas.press('Control+z');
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
