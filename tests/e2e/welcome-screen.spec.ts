import type { TestInfo } from '../../node_modules/@playwright/test/index.js';
import { expect, test, type Page } from './editor-test';
import { mkdir } from 'node:fs/promises';
import { newProject } from '../../packages/document/src';
import { createDirectory, NodeDirectoryStore } from '../../packages/document/src/node-store';
import { saveProject } from '../../packages/document/src/storage';

// The welcome screen takes the place of the new project when the app opens
// (Preferences > General > On app open). These tests start as a first launch does.
test.use({ onAppOpen: 'default' });

const RECENT_KEY = 'splash-recent-projects-v1';
const APP_OPEN_KEY = 'splash-on-app-open-v1';
const screenshots = process.env.SPLASH_WELCOME_SCREENSHOTS;

/** Project folders served in place of the development project directory. */
async function projectFolders(page: Page, testInfo: TestInfo, names: string[]) {
  await mkdir(testInfo.outputPath('folders'), { recursive: true });
  const stores: Record<string, NodeDirectoryStore> = {};
  for (const name of names) {
    const path = testInfo.outputPath('folders', name + '.spl');
    await createDirectory(path);
    stores[name + '.spl'] = new NodeDirectoryStore(path);
    const project = newProject(name);
    project.width = 640;
    project.height = 360;
    await saveProject(stores[name + '.spl'], project, null);
  }
  await page.route('**/api/projects', async route => {
    const { op, project, path } = route.request().postDataJSON();
    try {
      let result: unknown;
      if (op === 'list') result = Object.keys(stores);
      else {
        const store = stores[project];
        if (!store) throw Error('The project folder does not exist.');
        if (op === 'read') result = await store.read(path);
        else if (op === 'exists') result = await store.exists(path);
        else if (op === 'listScripts') result = [];
        else throw Error('Unexpected fixture operation ' + op);
      }
      await route.fulfill({ json: { result } });
    } catch (cause) { await route.fulfill({ json: { error: String(cause) } }); }
  });
}

const welcome = (page: Page) => page.getByRole('region', { name: 'Start a project', exact: true });
const stage = (page: Page) => page.getByLabel('Drawing stage', { exact: true });
const tabs = (page: Page) => page.getByRole('navigation', { name: 'Open documents', exact: true });
const recentProjects = (page: Page) => page.evaluate(key => JSON.parse(localStorage.getItem(key) ?? '[]') as { folder: string; name: string; at: number }[], RECENT_KEY);
/** Stage size and frame rate of the open project, from its recovery snapshot after one edit. */
async function documentSettings(page: Page) {
  await expect(stage(page)).toBeVisible();
  await page.keyboard.press('r');
  const box = (await stage(page).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2 - 20, box.y + box.height / 2 - 20);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 20, box.y + box.height / 2 + 20, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => page.evaluate(() => localStorage.getItem('splash-recovery-v1'))).not.toBeNull();
  const { project } = await page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!));
  return { width: project.width, height: project.height, fps: project.fps, name: project.name };
}

test('a first launch shows the welcome screen over the new project', async ({ page }) => {
  await page.goto('/');
  const screen = welcome(page);
  await expect(screen).toBeVisible({ timeout: 30_000 });
  await expect(screen.getByRole('heading', { name: 'Start new', exact: true })).toBeVisible();
  await expect(screen.getByRole('heading', { name: 'Recent projects', exact: true })).toBeVisible();
  await expect(screen.getByRole('button', { name: 'Open project…', exact: true })).toBeVisible();
  await expect(screen.locator('[data-template]')).toHaveText([
    /Full HD\s*1920 × 1080 · 24 fps/, /HD\s*1280 × 720 · 30 fps/, /Mobile portrait\s*1080 × 1920 · 30 fps/, /Square\s*1080 × 1080 · 30 fps/,
  ]);
  await expect(screen.getByText('Projects you open or save are listed here.', { exact: true })).toBeVisible();
  // Start new comes first, then the recent projects with Open project.
  const order = await screen.locator('h2').allTextContents();
  expect(order).toEqual(['Start new', 'Recent projects']);
  // The workspace under it is laid out but out of reach.
  await expect(stage(page)).toBeHidden();
  await expect(tabs(page)).toHaveText('Welcome');
  await expect(tabs(page).getByRole('button')).toHaveCount(0);
  for (const name of ['Edit', 'View', 'Insert', 'Control', 'Window'])
    await expect(page.getByRole('button', { name, exact: true })).toBeDisabled();
  await page.keyboard.press('b');
  await page.keyboard.press('Control+a');
  await expect(screen).toBeVisible();
  // File keeps the commands that make sense before a project is chosen.
  await page.getByRole('button', { name: 'File', exact: true }).click();
  const file = page.locator('#application-menu-File');
  await expect(file.getByRole('button')).toHaveText([/^New project/, /^Open \.spl folder…/, /^Preferences…/]);
  await page.keyboard.press('Escape');
  if (screenshots) await page.screenshot({ path: `${screenshots}/welcome-screen-first-launch.png` });
});

test('the splash screen hands the keyboard to the welcome screen', async ({ page }) => {
  await page.goto('/');
  await expect(welcome(page)).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('#startup-screen')).toHaveCount(0);
  await expect(welcome(page).locator('[data-template="full-hd"]')).toBeFocused();
});

for (const [id, name, width, height, fps] of [
  ['full-hd', 'Full HD', 1920, 1080, 24],
  ['mobile-portrait', 'Mobile portrait', 1080, 1920, 30],
] as const)
  test(`Start new ${name} replaces the new project with a ${width} × ${height} project at ${fps} fps`, async ({ page }) => {
    await page.goto('/');
    await welcome(page).locator(`[data-template="${id}"]`).click();
    await expect(welcome(page)).toHaveCount(0);
    await expect(stage(page)).toBeFocused();
    await expect(page.locator('.status-message').first()).toContainText(`New ${name} project · ${width} × ${height} · ${fps} fps`);
    // One document, not a second tab beside the untouched one.
    await expect(tabs(page).getByRole('button', { name: /^Switch to / })).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'Edit', exact: true })).toBeEnabled();
    expect(await documentSettings(page)).toEqual({ width, height, fps, name: 'Untitled' });
  });

test('Blank project, Escape and File > New project keep the new project', async ({ page }) => {
  await page.goto('/');
  await welcome(page).getByRole('button', { name: /^Blank project · 960 × 540 · 24 fps$/ }).click();
  await expect(welcome(page)).toHaveCount(0);
  await expect(stage(page)).toBeFocused();
  expect(await documentSettings(page)).toEqual({ width: 960, height: 540, fps: 24, name: 'Untitled' });

  await page.evaluate(() => localStorage.removeItem('splash-recovery-v1'));
  await page.reload();
  await expect(welcome(page)).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press('Escape');
  await expect(welcome(page)).toHaveCount(0);
  await expect(stage(page)).toBeVisible();

  await page.reload();
  await expect(welcome(page)).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('button', { name: 'New project', exact: true }).click();
  await expect(welcome(page)).toHaveCount(0);
  await expect(tabs(page).getByRole('button', { name: /^Switch to / })).toHaveText([/Untitled/]);
});

test('recent projects list what was opened, newest first, and open with a click', async ({ page }, testInfo) => {
  await projectFolders(page, testInfo, ['Robot', 'Bird']);
  await page.goto('/');
  const screen = welcome(page);
  await expect(screen).toBeVisible({ timeout: 30_000 });

  // Open project… uses the File > Open flow; the opened project is remembered.
  await screen.getByRole('button', { name: 'Open project…', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Open project', exact: true });
  await dialog.getByRole('button', { name: /Robot\.spl/ }).click();
  await expect(tabs(page).getByRole('button', { name: 'Switch to Robot', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(screen).toHaveCount(0);
  expect((await recentProjects(page)).map(entry => [entry.folder, entry.name])).toEqual([['Robot.spl', 'Robot']]);
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('button', { name: /^Open \.spl folder/ }).click();
  await dialog.getByRole('button', { name: /Bird\.spl/ }).click();
  await expect(tabs(page).getByRole('button', { name: 'Switch to Bird', exact: true })).toHaveAttribute('aria-current', 'page');
  expect((await recentProjects(page)).map(entry => entry.name)).toEqual(['Bird', 'Robot']);

  await page.reload();
  await expect(screen).toBeVisible({ timeout: 30_000 });
  const rows = screen.getByRole('list', { name: 'Recent projects' }).getByRole('listitem');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText('Bird');
  await expect(rows.nth(0)).toContainText('Bird.spl');
  await expect(rows.nth(1)).toContainText('Robot');
  await expect(rows.nth(0).locator('time')).toBeVisible();
  if (screenshots) await page.screenshot({ path: `${screenshots}/welcome-screen.png` });

  await rows.nth(1).getByRole('button', { name: /^Robot/ }).click();
  await expect(screen).toHaveCount(0);
  await expect(page.locator('.status-message').first()).toContainText('Opened Robot');
  await expect(tabs(page).getByRole('button', { name: /^Switch to / })).toHaveText([/Robot/]);
  expect((await recentProjects(page)).map(entry => entry.name)).toEqual(['Robot', 'Bird']);
});

test('a recent project whose folder is gone says so and can be removed', async ({ page }, testInfo) => {
  await projectFolders(page, testInfo, ['Robot']);
  await page.addInitScript(key => {
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify([
      { folder: 'Deleted.spl', name: 'Deleted', at: Date.now() - 60_000 },
      { folder: 'Robot.spl', name: 'Robot', at: Date.now() - 120_000 },
    ]));
  }, RECENT_KEY);
  await page.goto('/');
  const screen = welcome(page);
  await expect(screen).toBeVisible({ timeout: 30_000 });
  const rows = screen.getByRole('list', { name: 'Recent projects' }).getByRole('listitem');
  await rows.nth(0).getByRole('button', { name: /^Deleted/ }).click();
  await expect(rows.nth(0).getByRole('alert')).toContainText('This project could not be opened.');
  await expect(screen).toBeVisible();
  // The failure stays with the list; the document underneath reports nothing.
  await expect(page.locator('.notice.error')).toHaveCount(0);
  if (screenshots) await page.screenshot({ path: `${screenshots}/welcome-screen-missing-project.png` });
  await rows.nth(0).getByRole('button', { name: 'Remove Deleted from recent projects', exact: true }).click();
  await expect(rows).toHaveCount(1);
  expect((await recentProjects(page)).map(entry => entry.name)).toEqual(['Robot']);
  await rows.nth(0).getByRole('button', { name: /^Robot/ }).click();
  await expect(tabs(page).getByRole('button', { name: 'Switch to Robot', exact: true })).toBeVisible();
});

test('Preferences > General > On app open chooses Welcome screen, New project or Last project', async ({ page }, testInfo) => {
  await projectFolders(page, testInfo, ['Robot']);
  await page.goto('/');
  const screen = welcome(page);
  await expect(screen).toBeVisible({ timeout: 30_000 });
  // The welcome screen links to the preference.
  await screen.getByRole('button', { name: 'Preferences › General › On app open', exact: true }).click();
  const preferences = page.getByRole('dialog', { name: 'Preferences', exact: true });
  const choice = preferences.getByRole('combobox', { name: 'On app open', exact: true });
  await expect(choice.locator('option')).toHaveText(['Welcome screen', 'New project', 'Last project']);
  await expect(choice).toHaveValue('welcome');
  if (screenshots) await page.screenshot({ path: `${screenshots}/welcome-screen-preference.png` });
  await choice.selectOption({ label: 'New project' });
  await preferences.getByRole('button', { name: 'Done', exact: true }).click();
  expect(await page.evaluate(key => localStorage.getItem(key), APP_OPEN_KEY)).toBe('new');
  // The choice applies the next time the app opens.
  await expect(screen).toBeVisible();

  await page.reload();
  await expect(stage(page)).toBeVisible({ timeout: 30_000 });
  await expect(screen).toHaveCount(0);
  await expect(tabs(page).getByRole('button', { name: 'Switch to Untitled', exact: true })).toBeVisible();

  // Last project with nothing to reopen shows the welcome screen.
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('button', { name: /^Preferences…/ }).click();
  await expect(choice).toHaveValue('new');
  await choice.selectOption({ label: 'Last project' });
  await preferences.getByRole('button', { name: 'Done', exact: true }).click();
  await page.reload();
  await expect(screen).toBeVisible({ timeout: 30_000 });

  // After a project was opened, the next launch reopens it.
  await screen.getByRole('button', { name: 'Open project…', exact: true }).click();
  await page.getByRole('dialog', { name: 'Open project', exact: true }).getByRole('button', { name: /Robot\.spl/ }).click();
  await expect(tabs(page).getByRole('button', { name: 'Switch to Robot', exact: true })).toBeVisible();
  await page.reload();
  await expect(tabs(page).getByRole('button', { name: 'Switch to Robot', exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.status-message').first()).toContainText('Opened Robot');
  await expect(screen).toHaveCount(0);
  await expect(stage(page)).toBeVisible();
});

test('Last project shows the welcome screen when the project cannot be reopened', async ({ page }, testInfo) => {
  await projectFolders(page, testInfo, []);
  await page.addInitScript(({ recent, appOpen }) => {
    localStorage.setItem(appOpen, 'last');
    localStorage.setItem(recent, JSON.stringify([{ folder: 'Deleted.spl', name: 'Deleted', at: Date.now() - 60_000 }]));
  }, { recent: RECENT_KEY, appOpen: APP_OPEN_KEY });
  await page.goto('/');
  const screen = welcome(page);
  await expect(screen).toBeVisible({ timeout: 30_000 });
  await expect(screen.getByRole('status')).toHaveText('Deleted could not be reopened, so the welcome screen is shown instead.');
  await expect(screen.getByRole('list', { name: 'Recent projects' }).getByRole('listitem').first().getByRole('alert'))
    .toContainText('This project could not be opened.');
  await expect(page.locator('.notice.error')).toHaveCount(0);
  await screen.locator('[data-template="square"]').click();
  await expect(screen).toHaveCount(0);
  expect(await documentSettings(page)).toEqual({ width: 1080, height: 1080, fps: 30, name: 'Untitled' });
});

test('recovering unsaved work takes the place of the welcome screen', async ({ page }) => {
  const project = newProject('Unsaved sketch');
  await page.addInitScript(project => {
    if (!localStorage.getItem('splash-recovery-v1'))
      localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
  }, project);
  await page.goto('/');
  await expect(welcome(page)).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await expect(welcome(page)).toHaveCount(0);
  await expect(tabs(page).getByRole('button', { name: 'Switch to Unsaved sketch', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(stage(page)).toBeVisible();
});
