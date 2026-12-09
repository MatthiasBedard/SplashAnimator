import { expect, test } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { newProject } from '../../packages/document/src';
import { createDirectory, NodeDirectoryStore } from '../../packages/document/src/node-store';
import { loadProject, saveProject } from '../../packages/document/src/storage';

// Autosave used to mark the whole editor busy for every write, every 15 s while the project
// had unsaved changes, even with nothing new to save, which made the UI flash.
async function setup(page: import('@playwright/test').Page, testInfo: import('@playwright/test').TestInfo, hold: boolean, preferences?: object) {
  const license = process.env.SPLASH_TEST_LICENSE;
  test.skip(!license, 'Run with the isolated licensing fixture.');
  await mkdir(testInfo.outputPath('folders'), { recursive: true });
  const path = testInfo.outputPath('folders', 'Alpha.spl');
  await createDirectory(path);
  const store = new NodeDirectoryStore(path);
  await saveProject(store, newProject('Alpha'), null);
  let autosaves = 0, release: (() => void) | undefined;
  await page.route('**/api/projects', async route => {
    const { op, project, path, content, expected } = route.request().postDataJSON();
    try {
      let result: unknown;
      if (op === 'list') result = ['Alpha.spl'];
      else {
        if (project !== 'Alpha.spl') throw Error('Unknown fixture folder.');
        if (op === 'read') result = await store.read(path);
        else if (op === 'exists') result = await store.exists(path);
        else if (op === 'write') { await store.writeNew(path, content); result = true; }
        else if (op === 'commit') {
          if (path === '.splash/autosaves/latest.json') {
            autosaves++;
            // Hold the first snapshot to look at the editor while it is being written.
            if (hold && autosaves === 1) await new Promise<void>(resolve => { release = resolve; });
          }
          await store.commit(path, content, expected);
          result = true;
        } else throw Error('Unexpected fixture operation.');
      }
      await route.fulfill({ json: { result } });
    } catch (cause) { await route.fulfill({ json: { error: String(cause) } }); }
  });
  await page.clock.install();
  await page.addInitScript(({ license, preferences }) => {
    localStorage.setItem('splash-license-v1', license!);
    if (preferences) localStorage.setItem('splash-editor-preferences-v1', JSON.stringify(preferences));
  }, { license, preferences });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  const splash = page.getByRole('button', { name: 'Open editor', exact: true });
  const menu = page.getByRole('navigation', { name: 'Application menu', exact: true });
  await expect(splash.or(menu)).toBeVisible({ timeout: 30_000 });
  if (await splash.isVisible()) await splash.click();
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('button', { name: /^Open \.spl folder/ }).click();
  await page.getByRole('button', { name: /Alpha\.spl/ }).click();
  await expect(page.getByRole('navigation', { name: 'Open documents', exact: true })
    .getByRole('button', { name: 'Switch to Alpha', exact: true })).toHaveAttribute('aria-current', 'page');
  const addLayer = page.getByRole('button', { name: 'Add layer', exact: true });
  await addLayer.click();
  return { store, addLayer, count: () => autosaves, release: () => release!() };
}

test('autosave writes in the background and only after a change', async ({ page }, testInfo) => {
  const workers: string[] = [];
  page.on('worker', worker => workers.push(worker.url()));
  const { store, addLayer, count, release } = await setup(page, testInfo, true);

  await page.clock.fastForward(15_000);
  await expect.poll(count).toBe(1);
  // The snapshot was prepared off the editor's thread.
  expect(workers.some(url => url.includes('autosave-worker'))).toBe(true);
  // While the snapshot is written, the editor stays usable.
  const editor = page.locator('main.editor');
  expect(await editor.evaluate(element => (element as HTMLElement).inert)).toBe(false);
  await expect(addLayer).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Rectangle', exact: true })).toBeEnabled();
  release();
  await expect(page.locator('.status-message').first()).toContainText('Recovery snapshot saved');
  const snapshot = await loadProject(store, true);
  expect(snapshot.project.layers).toHaveLength(2);

  // Nothing changed, so no further snapshots.
  await page.clock.fastForward(15_000);
  await page.clock.fastForward(15_000);
  await page.waitForTimeout(500);
  expect(count()).toBe(1);

  await addLayer.click();
  await page.clock.fastForward(15_000);
  await expect.poll(count).toBe(2);
  await expect.poll(async () => (await loadProject(store, true)).project.layers.length).toBe(3);
});

test('autosave can be turned off or slowed down in Preferences', async ({ page }, testInfo) => {
  const { addLayer, count } = await setup(page, testInfo, false, { autosaveSeconds: 0 });
  await page.clock.fastForward(120_000);
  await page.waitForTimeout(500);
  expect(count()).toBe(0);
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('button', { name: 'Preferences…', exact: true }).click();
  const preferences = page.getByRole('dialog', { name: 'Preferences', exact: true });
  const autosave = preferences.getByLabel('Autosave', { exact: true });
  await expect(autosave).toHaveValue('0');
  await autosave.selectOption({ label: 'Every minute' });
  await page.keyboard.press('Escape');
  await expect(preferences).toHaveCount(0);
  await addLayer.click();
  await page.clock.fastForward(30_000);
  await page.waitForTimeout(500);
  expect(count()).toBe(0);
  await page.clock.fastForward(31_000);
  await expect.poll(count).toBe(1);
  expect(JSON.parse((await page.evaluate(() => localStorage.getItem('splash-editor-preferences-v1')))!).autosaveSeconds).toBe(60);
});
