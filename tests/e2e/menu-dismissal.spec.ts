import { expect, test } from './editor-test';
import { openExportSettings, previousHtmlPlayer } from './export-settings';

test('application dropdown dismisses on a non-focusable surface and switches on the first click', async ({ page }) => {
  await page.goto('/');
  const bar = page.getByRole('navigation', { name: 'Application menu' });
  const file = bar.getByRole('button', { name: 'File', exact: true });
  const edit = bar.getByRole('button', { name: 'Edit', exact: true });
  const brand = bar.getByRole('img', { name: 'Splash Animator' });
  await file.click();
  await expect(file).toHaveAttribute('aria-expanded', 'true');
  await brand.click();
  await expect(file).toHaveAttribute('aria-expanded', 'false');
  await file.click();
  await edit.click();
  await expect(edit).toHaveAttribute('aria-expanded', 'true');
  await expect(file).toHaveAttribute('aria-expanded', 'false');
  await edit.click();
  await expect(edit).toHaveAttribute('aria-expanded', 'false');
});

test('clicks beside a native dropdown do not activate it', async ({ page }) => {
  await page.goto('/');
  const dialog = await openExportSettings(page);
  await dialog.getByLabel('Export format').selectOption('html');
  await previousHtmlPlayer(page);
  const select = dialog.getByLabel('HTML canvas size');
  const label = select.locator('..');
  const box = (await select.boundingBox())!;
  const row = (await label.boundingBox())!;
  // Count native label forwarding as well as checking the visible picker state.
  await select.evaluate(el => el.addEventListener('click', () => el.setAttribute('data-clicked', 'yes')));
  for (const x of [row.x + 2, box.x - 4]) {
    await page.mouse.click(x, box.y + box.height / 2);
    await expect(select).not.toHaveAttribute('data-clicked', 'yes');
    expect(await select.evaluate(el => el.matches(':open'))).toBe(false);
  }
  await select.click();
  expect(await select.evaluate(el => el.matches(':open'))).toBe(true);
  await page.keyboard.press('Escape');
  await select.focus();
  await page.keyboard.press('End');
  await expect(select).toHaveValue('actual');
});
