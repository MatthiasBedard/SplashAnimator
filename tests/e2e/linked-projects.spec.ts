import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { newProject, type Project, type Vector } from '../../packages/document/src';
import { createDirectory, NodeDirectoryStore } from '../../packages/document/src/node-store';
import { loadProject, saveProject } from '../../packages/document/src/storage';

// Library ＋ New → Link project shares another project's Library under a blue
// "Linked Projects" folder. Used assets stay owned by that project: edits are saved into it,
// and Clone Asset copies an asset with everything it uses into this project.
const rect = (id: string, fill: string): Vector => ({
  id, kind: 'rectangle', x: 0, y: 0, width: 40, height: 40, rotation: 0, fill, stroke: '#000000', strokeWidth: 0, points: [],
});
function sharedProject(): Project {
  const p = newProject('Shared');
  p.symbols = [
    { id: 'eye', name: 'Eye', width: 40, height: 40, shapes: [rect('eye-art', '#3366ff')] },
    { id: 'hero', name: 'Hero', width: 40, height: 40, shapes: [{ ...rect('hero-eye', '#000000'), kind: 'symbol', symbolId: 'eye' }, rect('hero-body', '#ff3300')] },
    { id: 'tree', name: 'Tree', width: 40, height: 40, shapes: [rect('trunk', '#228833')] },
  ];
  p.libraryFolders = [{ id: 'chars', name: 'Characters' }];
  p.libraryItems = [{ kind: 'symbol', id: 'hero', folderId: 'chars' }, { kind: 'symbol', id: 'eye', folderId: 'chars' }];
  return p;
}

async function setup(page: Page, testInfo: TestInfo) {
  const license = process.env.SPLASH_TEST_LICENSE;
  test.skip(!license, 'Run with the isolated licensing fixture.');
  await mkdir(testInfo.outputPath('folders'), { recursive: true });
  const stores: Record<string, NodeDirectoryStore> = {};
  for (const [name, project] of [['Game.spl', newProject('Game')], ['Shared.spl', sharedProject()]] as const) {
    const path = testInfo.outputPath('folders', name);
    await createDirectory(path);
    stores[name] = new NodeDirectoryStore(path);
    await saveProject(stores[name], project, null);
  }
  await page.route('**/api/projects', async route => {
    const { op, project, path, content, expected } = route.request().postDataJSON();
    try {
      let result: unknown;
      if (op === 'list') result = Object.keys(stores);
      else {
        const store = stores[project];
        if (!store) throw Error('Unknown fixture folder.');
        if (op === 'read') result = await store.read(path);
        else if (op === 'exists') result = await store.exists(path);
        else if (op === 'write') { await store.writeNew(path, content); result = true; }
        else if (op === 'commit') { await store.commit(path, content, expected); result = true; }
        else if (op === 'listScripts') result = [];
        else throw Error('Unexpected fixture operation ' + op);
      }
      await route.fulfill({ json: { result } });
    } catch (cause) { await route.fulfill({ json: { error: String(cause) } }); }
  });
  await page.addInitScript(license => localStorage.setItem('splash-license-v1', license!), license);
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  const splash = page.getByRole('button', { name: 'Open editor', exact: true });
  const menu = page.getByRole('navigation', { name: 'Application menu', exact: true });
  await expect(splash.or(menu)).toBeVisible({ timeout: 30_000 });
  if (await splash.isVisible()) await splash.click();
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('button', { name: /^Open \.spl folder/ }).click();
  await page.getByRole('button', { name: /Game\.spl/ }).click();
  await expect(page.getByRole('navigation', { name: 'Open documents', exact: true })
    .getByRole('button', { name: 'Switch to Game', exact: true })).toHaveAttribute('aria-current', 'page');
  return {
    read: async (name: string) => (await loadProject(stores[name])).project,
    library: page.getByRole('group', { name: 'Library browser', exact: true }),
  };
}

test('link a project, use and edit its assets, and clone one with its dependencies', async ({ page }, testInfo) => {
  const f = await setup(page, testInfo);
  await page.getByRole('button', { name: 'New library item' }).or(page.locator('summary[aria-label="New library item"]')).first().click();
  await page.getByRole('button', { name: 'Link project…', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Link project', exact: true });
  await expect(dialog.getByRole('button', { name: /Game\.spl/ })).toHaveCount(0);
  await dialog.getByRole('button', { name: /Shared\.spl/ }).click();
  await expect(dialog).toHaveCount(0);

  // The link opens its project's folder; the root has the blue Linked Projects folder.
  await expect(f.library.getByText('Assets stay in')).toBeVisible();
  await f.library.getByRole('button', { name: 'Up one library folder', exact: true }).click();
  await f.library.getByRole('button', { name: 'Up one library folder', exact: true }).click();
  const linkedRoot = f.library.getByRole('button', { name: 'Open library folder Linked Projects', exact: true });
  await expect(linkedRoot).toBeVisible();
  await expect(linkedRoot).toHaveCSS('color', 'rgb(111, 179, 255)');
  if (process.env.SPLASH_LINKED_SCREENSHOTS)
    await page.locator('[data-panel-id="library"], .library-browser').first().screenshot({ path: process.env.SPLASH_LINKED_SCREENSHOTS + '/shared-library-linked-projects-root.png' });
  await linkedRoot.click();
  await f.library.getByRole('button', { name: 'Open linked project Shared', exact: true }).click();
  await expect(f.library.getByRole('option', { name: 'Linked item Tree', exact: true })).toBeVisible();
  await f.library.getByRole('button', { name: 'Open library folder Characters', exact: true }).click();
  await expect(f.library.getByRole('option', { name: 'Linked item Hero', exact: true })).toBeVisible();
  if (process.env.SPLASH_LINKED_SCREENSHOTS)
    await page.locator('.library-browser').first().screenshot({ path: process.env.SPLASH_LINKED_SCREENSHOTS + '/shared-library-linked-projects.png' });

  // Clone Asset copies Hero and the Eye symbol it uses as ordinary items.
  await f.library.getByRole('option', { name: 'Linked item Hero', exact: true }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Clone Asset', exact: true }).click();
  await expect(f.library.getByRole('option', { name: 'Library item Hero', exact: true })).toBeVisible();

  // Import Tree (stays linked) and rename it from its properties.
  await f.library.getByLabel('Library folder', { exact: true }).selectOption({ label: 'Linked Projects / Shared' });
  await f.library.getByRole('option', { name: 'Linked item Tree', exact: true }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Import to project', exact: true }).click();
  const tree = f.library.getByRole('option', { name: 'Library item Tree', exact: true });
  await expect(tree).toBeVisible();
  await tree.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Properties…', exact: true }).click();
  const properties = page.getByRole('dialog', { name: 'Library properties Tree', exact: true });
  await expect(properties.getByText('Linked from Shared.')).toBeVisible();
  // Clone Asset lives in the right-click menu, not in the properties window.
  await expect(properties.getByRole('button', { name: 'Clone Asset', exact: true })).toHaveCount(0);
  if (process.env.SPLASH_LINKED_SCREENSHOTS)
    await properties.screenshot({ path: process.env.SPLASH_LINKED_SCREENSHOTS + '/shared-library-properties.png' });
  await properties.getByLabel('Symbol name', { exact: true }).fill('Big tree');
  await properties.getByLabel('Symbol name', { exact: true }).press('Enter');
  await page.getByRole('dialog', { name: 'Library properties Big tree', exact: true }).getByRole('button', { name: 'Close library properties', exact: true }).click();

  // Saving writes the edited linked symbol back into Shared.
  await expect(f.library.getByRole('option', { name: 'Library item Big tree', exact: true })).toHaveClass(/library-linked/);
  await f.library.getByRole('option', { name: 'Library item Big tree', exact: true }).click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Clone Asset', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('button', { name: /^Save Ctrl S$/ }).click();
  await expect.poll(async () => (await f.read('Shared.spl')).symbols!.find(symbol => symbol.id === 'tree')?.name).toBe('Big tree');
  const game = await f.read('Game.spl');
  expect(game.linkedProjects).toEqual([expect.objectContaining({ name: 'Shared', location: 'Shared.spl' })]);
  expect(game.linkedAssets).toEqual([{ project: game.linkedProjects![0].id, kind: 'symbol', id: 'tree', source: 'tree' }]);
  const hero = game.symbols!.find(symbol => symbol.name === 'Hero')!;
  expect(hero.id).not.toBe('hero');
  const eye = game.symbols!.find(symbol => symbol.id === hero.shapes[0].symbolId)!;
  expect(eye.name).toBe('Eye');
  expect(game.linkedAssets!.some(entry => entry.id === hero.id || entry.id === eye.id)).toBe(false);
  // The source project was not otherwise changed.
  const shared = await f.read('Shared.spl');
  expect(shared.symbols!.map(symbol => symbol.id).sort()).toEqual(['eye', 'hero', 'tree']);
});
