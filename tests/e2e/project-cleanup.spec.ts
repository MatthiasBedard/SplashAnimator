import { expect, test, type Page } from './editor-test';
import { newProject } from '../../packages/document/src';
import { createDirectory, NodeDirectoryStore } from '../../packages/document/src/node-store';
import { cleanupProject } from '../../packages/document/src/node-cleanup';
import { loadProject, saveProject } from '../../packages/document/src/storage';

async function openCleanup(page: Page) {
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('button', { name: 'Cleanup Project…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Cleanup Project' });
  await expect(dialog).toBeVisible();
  return dialog;
}

test('clearing undo and redo leaves the active unsaved drawing in place', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByLabel('Drawing stage', { exact: true })).toBeVisible({ timeout: 30000 });
  for (let i = 0; i < 2; i++) {
    await page.getByRole('button', { name: 'Insert', exact: true }).click();
    await page.locator('#application-menu-Insert button[title^="Add layer"]').click();
  }
  await page.keyboard.press('Control+z');
  const dialog = await openCleanup(page);
  await expect(dialog).toContainText('1 Undo · 1 Redo');
  await expect(dialog).toContainText('Save the project to a folder');
  const before = await page.evaluate(() => localStorage.getItem('splash-recovery-v1'));
  expect(before).toBeTruthy();
  await dialog.getByRole('checkbox', { name: /Undo and Redo/ }).check();
  await dialog.getByRole('button', { name: /Review cleanup/ }).click();
  await dialog.getByRole('button', { name: 'Clean up project' }).click();
  await expect(dialog).toBeHidden();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  for (const name of [/^Undo/, /^Redo/]) await expect(page.getByRole('button', { name }).first()).toBeDisabled();
  expect(await page.evaluate(() => localStorage.getItem('splash-recovery-v1'))).toBe(before);
});

test('preview, cancel, then remove only selected recovery revisions', async ({ page }, info) => {
  const path = info.outputPath('Drawing.spl');
  await createDirectory(path);
  const store = new NodeDirectoryStore(path);
  const drawing = newProject('Drawing');
  let raw: string | null = null;
  for (let i = 0; i < 4; i++) raw = await saveProject(store, drawing, raw);
  await page.route('**/api/projects', async route => {
    const q = route.request().postDataJSON();
    try {
      let result: unknown;
      if (q.op === 'list') result = ['Drawing.spl'];
      else if (q.op === 'read') result = await store.read(q.path);
      else if (q.op === 'exists') result = await store.exists(q.path);
      else if (q.op === 'listScripts') result = [];
      else if (q.op === 'cleanup') result = await cleanupProject(store, q.revision, q.cleanup);
      else throw Error('Unexpected fixture operation ' + q.op);
      await route.fulfill({ json: { result } });
    } catch (cause) { await route.fulfill({ json: { error: String(cause) } }); }
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('button', { name: /^Open \.spl folder/ }).click();
  await page.getByRole('button', { name: /Drawing\.spl/ }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const dialog = await openCleanup(page);
  const review = dialog.getByRole('button', { name: /Review cleanup/ });
  const history = dialog.getByRole('checkbox', { name: /Recovery history/ });
  await expect(history).toBeEnabled();
  await expect(review).toBeDisabled();
  await expect(dialog).toContainText('3 previous revisions');
  await history.check();
  await expect(dialog).toContainText('Oldest revision kept');
  if (process.env.SPLASH_CLEANUP_SCREENSHOT) await dialog.screenshot({ path: info.outputPath('cleanup.png') });
  await review.click();
  await expect(dialog).toContainText('Delete 2 previous revisions');
  await dialog.getByRole('button', { name: 'Back' }).click();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await openCleanup(page);
  await expect(dialog).toContainText('3 previous revisions');
  await history.check();
  await review.click();
  // A separate writer publishes an autosave between the review and confirmation.
  const auto = await saveProject(store, drawing, null, true);
  await dialog.getByRole('button', { name: 'Clean up project' }).click();
  await expect(dialog.getByRole('alert')).toContainText('project changed');
  await dialog.getByRole('button', { name: 'Scan again' }).click();
  await expect(dialog).toContainText('3 previous revisions');
  await expect(review).toBeDisabled();
  await history.check();
  await review.click();
  await dialog.getByRole('button', { name: 'Clean up project' }).click();
  await expect(dialog).toBeHidden();
  expect((await loadProject(store)).manifest).toBe(raw);
  expect((await loadProject(store, true)).manifest).toBe(auto);
  await openCleanup(page);
  await expect(dialog).toContainText('1 previous revision.');
});
