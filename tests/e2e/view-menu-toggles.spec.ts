import { expect, test } from '@playwright/test';

// Every on/off item in the View menu shows a check mark while it is on.
test('View menu toggles show whether they are on', async ({ page }) => {
  await page.goto('/');
  const splash = page.getByRole('button', { name: 'Open editor', exact: true });
  const menu = page.getByRole('navigation', { name: 'Application menu', exact: true });
  await expect(splash.or(menu)).toBeVisible({ timeout: 30_000 });
  if (await splash.isVisible()) await splash.click();
  const view = page.getByRole('button', { name: 'View', exact: true });
  const item = (name: string) => page.getByRole('button', { name, exact: true });
  const open = async (name: string) => { if (!(await item(name).isVisible())) await view.click(); return item(name); };
  for (const name of ['Show rulers', 'Snap to grid', 'Snap to objects', 'Snap to guides', 'Show guides', 'Lock guides', 'Show grid', 'Show onion skin']) {
    const toggle = await open(name);
    const before = (await toggle.getAttribute('aria-pressed')) === 'true';
    await expect(toggle).toContainText(before ? '✓' : '　');
    await toggle.click();
    const after = await open(name);
    await expect(after).toHaveAttribute('aria-pressed', String(!before));
    await expect(after).toContainText(before ? '　' : '✓');
    await expect(after).not.toContainText(before ? '✓' : 'impossible');
    await after.click();
    await expect(await open(name)).toHaveAttribute('aria-pressed', String(before));
  }
});
