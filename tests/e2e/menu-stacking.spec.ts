import { expect, test } from '@playwright/test';

// Open application menus cover everything under them: resize borders and other
// workspace controls must not show through or take clicks.
test('application menus sit above workspace resize borders', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 520 });
  await page.goto('/');
  const splash = page.getByRole('button', { name: 'Open editor', exact: true });
  const menubar = page.getByRole('navigation', { name: 'Application menu', exact: true });
  await expect(splash.or(menubar)).toBeVisible({ timeout: 30_000 });
  if (await splash.isVisible()) await splash.click();
  for (const name of ['File', 'Edit', 'View', 'Insert', 'Modify', 'Commands', 'Control', 'Window']) {
    const trigger = menubar.getByRole('button', { name, exact: true });
    if (!(await trigger.count())) continue;
    await trigger.click();
    const dropdown = page.locator(`#application-menu-${name}`);
    await expect(dropdown).toBeVisible();
    const covered = await dropdown.evaluate(menu => {
      const box = menu.getBoundingClientRect(), misses: string[] = [];
      for (let y = box.top + 2; y < Math.min(box.bottom, innerHeight) - 2; y += 3)
        for (const x of [box.left + 4, (box.left + box.right) / 2, box.right - 4]) {
          const hit = document.elementFromPoint(x, y);
          if (hit && !menu.contains(hit)) misses.push(`${Math.round(x)},${Math.round(y)} ${hit.className || hit.tagName}`);
        }
      return misses;
    });
    expect(covered, `${name} menu`).toEqual([]);
    await trigger.click();
  }
});
