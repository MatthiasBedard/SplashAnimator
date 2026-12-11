import { test, expect } from '@playwright/test';

test('Keyboard Shortcuts add command buttons to the Quick Menu, ordered before or after tool items', async ({ page }) => {
  await page.goto('/');
  const launch = page.getByRole('button', { name: 'Open editor', exact: true });
  const select = page.getByRole('button', { name: 'Selection', exact: true });
  await expect(launch.or(select).first()).toBeVisible({ timeout: 30_000 });
  if (await launch.isVisible()) await launch.click();
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('button', { name: 'Preferences…', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Preferences', exact: true });
  await dialog.getByRole('tab', { name: 'Keyboard Shortcuts' }).click();
  await dialog.getByRole('button', { name: 'Add Toggle onion skin to Quick Menu', exact: true }).click();
  await dialog.getByRole('button', { name: 'Add Pen tool to Quick Menu', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Remove Pen tool from Quick Menu', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await dialog.getByRole('tab', { name: 'Quick Menu' }).click();
  const order = dialog.getByRole('list', { name: 'Quick Menu shortcut buttons' });
  await expect(order.getByRole('listitem')).toHaveText([/Toggle onion skin/, /Pen tool/]);
  await dialog.getByRole('button', { name: 'Move Pen tool button earlier', exact: true }).click();
  await expect(order.getByRole('listitem')).toHaveText([/Pen tool/, /Toggle onion skin/]);
  await dialog.getByLabel('Shortcut buttons position', { exact: true }).selectOption('before');
  await dialog.getByRole('checkbox', { name: /Grow taller to fit every item/ }).check();
  await dialog.getByRole('button', { name: 'Close Preferences' }).click();

  const bar = page.getByRole('group', { name: 'Quick Menu' });
  const buttons = bar.locator('.quick-shortcut');
  await expect(buttons).toHaveText(['Pen tool', 'Toggle onion skin']);
  // Before the tool's items: the first shortcut button comes ahead of the first setting.
  const first = (await buttons.first().boundingBox())!, setting = (await bar.locator('.prop-row').first().boundingBox())!;
  expect(first.x).toBeLessThan(setting.x);
  const onion = page.getByRole('button', { name: 'Onion skin', exact: true });
  await expect(onion).toHaveAttribute('aria-pressed', 'false');
  await buttons.nth(1).click();
  await expect(onion).toHaveAttribute('aria-pressed', 'true');
  await buttons.first().click();
  await expect(bar.locator('strong')).toHaveText('Pen');
  await expect(bar).toHaveClass(/wrap/);
  await page.setViewportSize({ width: 800, height: 800 });
  await expect.poll(async () => (await bar.boundingBox())!.height).toBeGreaterThan(50);
});
