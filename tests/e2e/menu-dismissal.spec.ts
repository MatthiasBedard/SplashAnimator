import { expect, test } from './editor-test';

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
