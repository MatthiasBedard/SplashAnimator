import { expect, test } from '@playwright/test';
import { newProject } from '../../packages/document/src';
import { openExportSettings } from './export-settings';

test('export setup and dismissal stay accessible across window sizes', async ({ page }, testInfo) => {
  await page.addInitScript(project => {
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
  }, newProject());
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const dialog = await openExportSettings(page);
  const format = dialog.getByLabel('Export format');
  const close = dialog.getByRole('button', { name: 'Close export', exact: true });
  await format.selectOption('html');
  await expect(dialog.getByLabel('HTML canvas size')).toBeVisible();
  await dialog.screenshot({ path: testInfo.outputPath('html.png') });

  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 720 });
    await format.selectOption('all');
    const scroller = dialog.locator(width > 700 ? '.export-options' : '.export-layout');
    expect(await scroller.evaluate(el => {
      el.scrollTop = el.scrollHeight;
      return el.scrollTop > 0 && el.scrollWidth <= el.clientWidth + 1;
    })).toBe(true);
    await expect(close).toBeInViewport();
  }
  await format.selectOption('ivf');
  await dialog.screenshot({ path: testInfo.outputPath('narrow-video.png') });
  await close.click();
  await expect(dialog).toBeHidden();
});
