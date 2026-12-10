import { test, expect } from '@playwright/test';
import { openLibraryRecord } from './library-helpers';

// Performance preferences set how imported images are kept and how much memory Undo uses.
test('image import size and Undo memory follow the Performance preferences', async ({ page }) => {
  await page.goto('/');
  const launch = page.getByRole('button', { name: 'Open editor', exact: true });
  const file = page.getByRole('button', { name: 'File', exact: true });
  await expect(launch.or(file).first()).toBeVisible({ timeout: 30_000 });
  if (await launch.isVisible()) await launch.click();
  await file.click();
  await page.getByRole('button', { name: 'Preferences…', exact: true }).click();
  const preferences = page.getByRole('dialog', { name: 'Preferences', exact: true });
  await preferences.getByRole('tab', { name: 'Performance', exact: true }).click();
  await preferences.getByLabel('Imported image size', { exact: true }).selectOption({ label: '1024 pixels per side' });
  const undo = preferences.getByLabel('Undo history memory', { exact: true });
  await undo.fill('64');
  await undo.press('Tab');
  await page.keyboard.press('Escape');
  await expect(preferences).toHaveCount(0);
  const saved = JSON.parse((await page.evaluate(() => localStorage.getItem('splash-editor-preferences-v1')))!);
  expect([saved.importImageSide, saved.undoHistoryMiB, saved.importImageFileMiB]).toEqual([1024, 64, 64]);

  const encoded = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 2000;
    canvas.height = 1000;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#3366cc';
    context.fillRect(0, 0, 2000, 1000);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  await page.getByLabel('Import bitmap', { exact: true }).setInputFiles({
    name: 'wide.png', mimeType: 'image/png', buffer: Buffer.from(encoded, 'base64'),
  });
  await openLibraryRecord(page);
  const image = page.getByRole('img', { name: 'wide.png', exact: true });
  await expect(image).toBeVisible();
  expect(await image.evaluate(async (n: HTMLImageElement) => {
    await n.decode();
    return [n.naturalWidth, n.naturalHeight];
  })).toEqual([1024, 512]);
});
