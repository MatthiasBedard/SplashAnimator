import { expect, type Locator, type Page } from '@playwright/test';

export async function openHtmlShortcut(
  page: Page,
  shortcut: Locator = page.getByRole('button', { name: 'Export', exact: true }),
) {
  await shortcut.click();
  const dialog = page.getByRole('dialog', { name: 'Export', exact: true });
  await expect(dialog.getByLabel('Export format')).toHaveValue('html');
  return dialog;
}

export async function exportHtmlFromShortcut(page: Page, shortcut?: Locator) {
  const dialog = await openHtmlShortcut(page, shortcut);
  await dialog.getByRole('button', { name: 'Export HTML animation…', exact: true }).click();
}

/** Open the central exporter; existing codec tests exercise every legacy setting. */
export async function openExportSettings(page: Page) {
  const dialog = page.getByRole('dialog', { name: 'Export', exact: true });
  if (!(await dialog.isVisible())) {
    const command = page.getByRole('button', { name: 'Export…', exact: true });
    if (!(await command.isVisible()))
      await page.getByRole('button', { name: 'File', exact: true }).click();
    await command.click();
    await dialog.waitFor({ state: 'visible' });
  }
  const format = dialog.getByLabel('Export format', { exact: true });
  if (await format.isEnabled()) await format.selectOption('all');
  return dialog;
}

export async function openVideoSettings(page: Page, format: 'mp4' | 'webm' | 'ivf', range?: readonly [number, number] | false) {
  const settings = await openExportSettings(page);
  await settings.getByLabel('Export format', { exact: true }).selectOption(format);
  const advanced = settings.locator('details.video-advanced');
  if (await advanced.count() && await advanced.getAttribute('open') === null) await advanced.locator('summary').click();
  if (range) {
    await settings.getByLabel('Export start frame').fill(String(range[0]));
    await settings.getByLabel('Export end frame').fill(String(range[1]));
  }
  return settings;
}

export async function prepareSelectedAudioExport(
  settings: Locator, format: 'wav' | 'opus', firstFrame: number, lastFrame: number,
) {
  await settings.getByLabel('Export format', { exact: true }).selectOption(format);
  await settings.getByLabel('Export start frame', { exact: true }).fill(String(firstFrame), { timeout: 5000 });
  await settings.getByLabel('Export end frame', { exact: true }).fill(String(lastFrame));
  await settings.getByRole('button', { name: 'Use frame range', exact: true }).click();
  const label = format === 'wav' ? 'WAV' : 'Opus';
  const action = settings.getByRole('button', { name: `Prepare selected ${label} audio…`, exact: true });
  await action.click();
  return action;
}

export async function expectExportStatus(page: Page, text: string) {
  await expect
    .poll(async () => {
      const dialog = page.getByRole('dialog', { name: 'Export', exact: true });
      return (await dialog.isVisible())
        ? dialog.getByRole('status').innerText()
        : page.locator('footer.statusbar').innerText();
    })
    .toContain(text);
}
