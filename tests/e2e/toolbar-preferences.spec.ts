import { test, expect } from '@playwright/test';

test('Preferences → Toolbar hides, orders and resizes the left toolbar tools and keeps them', async ({ page }) => {
  await page.goto('/');
  const launch = page.getByRole('button', { name: 'Open editor', exact: true });
  const select = page.getByRole('button', { name: 'Selection', exact: true });
  await expect(launch.or(select).first()).toBeVisible({ timeout: 30_000 });
  if (await launch.isVisible()) await launch.click();
  const toolbar = page.getByRole('complementary', { name: 'Drawing tools', exact: true });
  const toolButtons = toolbar.locator('button[data-drawing-tool]');
  await expect(toolButtons.nth(1)).toHaveAttribute('aria-label', 'Subselection');

  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('button', { name: 'Preferences…', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Preferences', exact: true });
  await dialog.getByRole('tab', { name: 'Toolbar' }).click();
  await expect(dialog.getByRole('checkbox', { name: 'Show Selection', exact: true })).toBeDisabled();
  await dialog.getByRole('checkbox', { name: 'Show Lasso', exact: true }).uncheck();
  await dialog.getByRole('button', { name: 'Move Brush up', exact: true }).click();
  await dialog.getByLabel('Toolbar icon size', { exact: true }).selectOption('large');
  await dialog.getByRole('checkbox', { name: 'Show toolbar drawing mode', exact: true }).uncheck();
  await dialog.getByRole('button', { name: 'Close Preferences' }).click();

  await expect(toolbar.getByRole('button', { name: 'Lasso', exact: true })).toHaveCount(0);
  const labels = await toolButtons.evaluateAll(buttons => buttons.map(button => button.getAttribute('aria-label')));
  expect(labels.indexOf('Brush')).toBe(labels.indexOf('Pencil') - 1);
  expect((await toolButtons.first().boundingBox())!.width).toBe(44);
  await expect(toolbar.locator('.tool-mode')).toHaveCount(0);
  // A hidden tool's shortcut still chooses it.
  await page.getByLabel('Drawing stage').focus();
  await page.keyboard.press('l');
  await expect(page.getByRole('heading', { name: 'LASSO', exact: true })).toBeVisible();

  await page.reload();
  if (await launch.isVisible()) await launch.click();
  await expect(toolbar.getByRole('button', { name: 'Lasso', exact: true })).toHaveCount(0);
  expect((await toolButtons.first().boundingBox())!.width).toBe(44);
});
