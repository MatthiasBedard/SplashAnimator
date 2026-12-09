import { expect, test } from '@playwright/test';
import { newProject, type Project } from '../../packages/document/src';
import { NodeDirectoryStore, createDirectory } from '../../packages/document/src/node-store';

// The Script Editor's Project Explorer: right-click menus for files and folders,
// drag and drop to organize scripts, and deleting (only) frame scripts.
test('explorer rows have right-click menus, drag to move, and frame scripts can be deleted', async ({ page }, info) => {
  test.skip(!process.env.SPLASH_TEST_LICENSE, 'Run with the isolated licensing fixture.');
  const root = info.outputPath('Explorer.spl');
  await createDirectory(root);
  const store = new NodeDirectoryStore(root);
  await store.scriptEntry('mkdir', 'scripts/actors', true);
  await store.scriptEntry('mkdir', 'scripts/lib', true);
  // A new project folder already has scripts/main.ts.
  await store.commit('scripts/lib/util.ts', 'export const util = 1;\n', null);
  const project = newProject();
  project.frameScripts = [{ frame: 0, source: '// frame one\n' }];
  await page.addInitScript(({ project, license }) => {
    localStorage.setItem('splash-license-v1', license!);
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: 'Explorer.spl', manifest: null }));
  }, { project, license: process.env.SPLASH_TEST_LICENSE });
  await page.route('**/api/projects', async route => {
    const q = route.request().postDataJSON();
    try {
      const result = q.op === 'scriptEntry' ? await store.scriptEntry(q.content, q.path, q.directory, q.source, q.expected)
        : q.op === 'listScripts' ? await store.listScripts(true) : q.op === 'commit' ? await store.commit(q.path, q.content, q.expected)
          : q.op === 'read' ? await store.read(q.path) : null;
      await route.fulfill({ json: { result: result ?? null } });
    } catch (error) { await route.fulfill({ json: { error: String(error) } }); }
  });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  const splash = page.getByRole('button', { name: 'Open editor', exact: true });
  const recover = page.getByRole('button', { name: 'Recover changes', exact: true });
  await expect(splash.or(recover)).toBeVisible({ timeout: 30_000 });
  if (await splash.isVisible()) await splash.click();
  await recover.click();
  await page.getByRole('button', { name: 'Window', exact: true }).click();
  await page.getByRole('button', { name: 'Script Editor', exact: true }).click();
  const panel = page.getByRole('dialog', { name: 'Edit frame source' });
  const files = panel.getByRole('navigation', { name: 'Project files' });
  const row = (name: string) => files.getByRole('button', { name, exact: true });
  const menu = page.getByRole('menu');
  const items = async (name: string) => {
    await row(name).click({ button: 'right' });
    await expect(menu).toBeVisible();
    const labels = (await menu.getByRole('menuitem').allTextContents()).map(text => text.replace(/\s+/g, ' ').trim());
    return labels;
  };
  await expect(row('main.ts')).toBeVisible();

  // A file: open, rename, delete, copy path.
  expect(await items('main.ts')).toEqual(['Open', 'Rename…F2', 'Delete…Delete', 'Copy path']);
  await menu.getByRole('menuitem', { name: /^Rename/ }).click();
  await panel.getByLabel('New name').fill('game.ts');
  await panel.getByRole('button', { name: 'Rename', exact: true }).click();
  await expect.poll(() => store.exists('scripts/game.ts')).toBe(true);
  expect(await store.exists('scripts/main.ts')).toBe(false);

  // A folder: new file or folder inside it, rename, delete; the scripts root can't be renamed or deleted.
  expect(await items('lib')).toEqual(['New file…', 'New folder…', 'Rename…F2', 'Delete…Delete', 'Copy path']);
  await page.keyboard.press('Escape');
  expect(await items('scripts')).toEqual(['New file…', 'New folder…', 'Copy path']);
  await menu.getByRole('menuitem', { name: 'New file…' }).click();
  await expect(panel.getByLabel('New file path')).toHaveValue('');
  await panel.getByRole('button', { name: 'Cancel', exact: true }).click();

  // Drag a file into a folder, then a folder into another folder.
  await row('game.ts').dragTo(row('actors'));
  await expect.poll(() => store.exists('scripts/actors/game.ts')).toBe(true);
  await row('lib').dragTo(row('actors'));
  await expect.poll(() => store.exists('scripts/actors/lib/util.ts')).toBe(true);
  expect(await store.exists('scripts/lib/util.ts')).toBe(false);
  // Dropping onto a file puts it in that file's folder.
  await row('util.ts').dragTo(row('game.ts'));
  await expect.poll(() => store.exists('scripts/actors/util.ts')).toBe(true);

  // Frame scripts: open and delete only, and they can't be dragged.
  expect(await items('Frame 1')).toEqual(['Open', 'Delete…Delete']);
  await menu.getByRole('menuitem', { name: /^Delete/ }).click();
  await panel.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(row('Frame 1')).toHaveCount(0);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  expect(saved.frameScripts ?? []).toEqual([]);
});
