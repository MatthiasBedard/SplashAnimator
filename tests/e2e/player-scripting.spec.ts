import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { newProject, type Project } from '../../packages/document/src';
import { instance, layer, rectangle, symbol } from '../player/build';
import { samples } from '../player/sample-movies';
import { openExportSettings } from './export-settings';
import { readWebDownload } from './web-export-files';
import { expectSource, fillSource, sourceEditor } from './monaco-source';

async function open(page: Page, saved: Project) {
  await page.addInitScript((project) => {
    if (!location.hash.startsWith('#script-panel=') && !localStorage.getItem('splash-recovery-v1'))
      localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
  }, saved);
  await page.goto('/');
  const start = page.getByRole('button', { name: 'Open editor', exact: true }), recover = page.getByRole('button', { name: 'Recover changes', exact: true });
  await expect(start.or(recover).first()).toBeVisible({ timeout: 30_000 });
  if (await start.isVisible()) await start.click();
  await recover.click();
}
async function editFrame(page: Page) {
  await page.getByRole('button', { name: 'Control', exact: true }).click();
  await page.getByRole('button', { name: 'Edit current frame source…', exact: true }).click();
  const panel = page.getByRole('dialog', { name: 'Edit frame source', exact: true });
  return { panel, editor: sourceEditor(panel) };
}
const hero = symbol('Hero', [rectangle(0, 0, 40, 40, '#cc3344')]);
const scene = (source: string): Project => ({ ...newProject(), width: 400, height: 300,
  symbols: [hero], layers: [layer('hero', [0, [instance(hero, 100, 80, { instanceName: 'hero' })]])], ...(source ? { frameScripts: [{ frame: 0, source }] } : {}),
});

test('the script editor gives an AI assistant the API and the project', async ({ page, context }) => {
  test.setTimeout(120_000);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await open(page, scene('stop();'));
  const { panel } = await editFrame(page);
  await panel.getByRole('button', { name: 'Copy for AI' }).click();
  await expect(panel.getByRole('button', { name: 'Copied for AI' })).toBeVisible({ timeout: 60_000 });
  const text = await page.evaluate(() => navigator.clipboard.readText());
  expect(text).toContain('Named instances: hero (Hero)');
  expect(text).toContain('class MovieClip extends');
});
test('the script editor knows the stage and the API', async ({ page }) => {
  test.setTimeout(120_000);
  await open(page, scene('stop();'));
  const { panel, editor } = await editFrame(page);
  await fillSource(editor, 'her');
  await editor.press('Control+Space');
  const list = page.locator('.suggest-widget');
  await expect(list.getByRole('listitem', { name: /^hero/ })).toBeVisible({ timeout: 60_000 });
  await editor.press('Tab');
  await expectSource(editor, 'hero');
  await editor.press('Control+End');
  await page.keyboard.type('.gotoAndS');
  await expect(list.getByRole('listitem', { name: /gotoAndStop/ })).toBeVisible();
  await editor.press('Tab');
  await page.keyboard.type('(');
  await expect(page.locator('.parameter-hints-widget')).toContainText('frame: number | string');
  // Mistakes are marked while typing.
  await fillSource(editor, 'hero.x = "left";');
  await expect(panel.getByLabel('Code editor status')).toHaveText('1 source diagnostic.', { timeout: 30_000 });
  await panel.getByRole('button', { name: 'Check TypeScript', exact: true }).click();
  await expect(panel.getByRole('button', { name: /Line 1, column 1: Type 'string' is not assignable/ })).toBeVisible();
  // Snippets go in at the cursor with their first field selected.
  await fillSource(editor, '');
  await panel.getByRole('button', { name: 'Code snippets', exact: true }).click();
  await page.getByLabel('Search code snippets').fill('rotate');
  await page.getByRole('button', { name: 'Rotate continuously', exact: true }).click();
  await page.keyboard.type('hero');
  await expectSource(editor, "stage.on('update', (event) => {\n  hero.rotation += 90 * event.delta;\n});");
  await expect(panel.getByLabel('Code editor status')).toHaveText('Code editor ready. Source was not executed.');
  // A click beside a line sets a breakpoint, which follows its line.
  await panel.locator('.margin-view-overlays > div').nth(1).click({ position: { x: 8, y: 8 } });
  await expect(panel.locator('.script-breakpoint')).toHaveCount(1);
  await editor.press('Control+Home');
  await page.keyboard.type('// Spin.\n');
  const points = () => page.evaluate(() => Object.entries(localStorage).filter(([key]) => key.startsWith('splash-breakpoints:')).map(([, value]) => Object.values(JSON.parse(value) as object)));
  await expect.poll(points).toEqual([[[3]]]);
});

test('Test Movie runs scripts and errors lead back to their line', async ({ page }) => {
  test.setTimeout(120_000);
  await open(page, scene("trace('Hero at', hero.x);\nstage.on('click', () => {\n  hero.nothing.x = 1;\n});"));
  await page.getByRole('button', { name: 'Control', exact: true }).click();
  await page.getByRole('button', { name: /^Test movie/ }).click();
  const win = page.getByRole('dialog', { name: 'Test Movie', exact: true });
  await expect(win.getByText('Hero at 100')).toBeVisible({ timeout: 60_000 });
  const movie = page.frameLocator('iframe[title]');
  await movie.locator('canvas').click();
  await page.screenshot({ path: 'test-results/test-movie.png' });
  await win.getByRole('button', { name: 'Scene 1, frame 1, line 3', exact: true }).click();
  await expect(win).toBeHidden();
  const panel = page.getByRole('dialog', { name: 'Edit frame source', exact: true });
  await expect(panel.locator('.view-line', { hasText: 'nothing' })).toBeVisible({ timeout: 30_000 });
  await expect(sourceEditor(panel)).toBeFocused();
  // The check lists mistakes of all scripts.
  await fillSource(sourceEditor(panel), 'hero.x = "left";');
  await page.keyboard.press('Control+Enter');
  await expect(win).toBeVisible();
  await win.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('button', { name: 'Control', exact: true }).click();
  await page.getByRole('button', { name: 'Check scripts…', exact: true }).click();
  await expect(page.getByRole('button', { name: /^Scene 1, frame 1, line 1: Type 'string'/ })).toBeVisible({ timeout: 30_000 });
});

for (const files of ['html', 'web-folder'] as const)
  test(`the ${files === 'html' ? 'HTML file' : 'web folder'} export plays the movie with its scripts`, async ({ page, browser }) => {
    const license = process.env.SPLASH_TEST_LICENSE;
    test.skip(!license, 'Requires a signed export fixture.');
    await page.addInitScript((value) => localStorage.setItem('splash-license-v1', value!), license);
    await open(page, scene("stop();\nstage.on('keyDown', (e) => { if (e.key === 'ArrowRight') { hero.x += 200; trace('moved'); } });"));
    const settings = await openExportSettings(page, 'splash');
    await settings.getByLabel('Export format').selectOption('html');
    await settings.getByLabel('HTML export files').selectOption(files);
    await settings.getByLabel('HTML export name').fill('my game');
    const [download] = await Promise.all([page.waitForEvent('download', { timeout: 30_000 }), settings.getByRole('button', { name: 'Export movie…', exact: true }).click()]);
    expect(download.suggestedFilename()).toBe(files === 'html' ? 'my game.html' : 'my game.zip');
    const made = files === 'html' ? new Map([['index.html', await readFile((await download.path())!)]]) : await readWebDownload(download);
    if (files === 'web-folder') expect([...made.keys()].sort()).toEqual(['index.html', 'movie.js']);
    // Only the parts in use are published, and nothing of the test tools.
    const size = [...made.values()].reduce((sum, bytes) => sum + bytes.length, 0);
    expect(size).toBeLessThan(130_000);
    const viewer = await browser.newPage({ viewport: { width: 400, height: 300 } }), logs: string[] = [], errors: string[] = [];
    viewer.on('console', (m) => logs.push(m.text()));
    viewer.on('pageerror', (e) => errors.push(String(e)));
    await viewer.route('http://game.test/**', (route) => {
      const name = new URL(route.request().url()).pathname.slice(1), body = made.get(name);
      return body ? route.fulfill({ body, contentType: name.endsWith('.js') ? 'text/javascript' : 'text/html' }) : route.fulfill({ status: 404 });
    });
    await viewer.goto('http://game.test/index.html');
    await expect(viewer.locator('canvas')).toBeVisible();
    await viewer.keyboard.press('ArrowRight');
    await expect.poll(() => logs.includes('moved')).toBe(true);
    expect(errors).toEqual([]);
    await viewer.close();
  });

test('the desktop app saves the one HTML file as a file, not as a folder', async ({ page }) => {
  const license = process.env.SPLASH_TEST_LICENSE;
  test.skip(!license, 'Requires a signed export fixture.');
  await page.addInitScript((token) => {
    const saved: { command: string; name?: string; start?: string; op?: string }[] = [];
    Object.assign(window, { savedExports: saved });
    Reflect.set(window, '__TAURI_INTERNALS__', {
      metadata: { currentWindow: { label: 'main' } },
      invoke: (command: string, args?: ArrayBuffer | { request?: { op: string } }, options?: { headers?: Record<string, string> }) => {
        if (command === 'read_license') return Promise.resolve(token);
        if (command === 'save_image_export') {
          saved.push({ command, name: options?.headers?.['x-splash-filename'], start: new TextDecoder().decode((args as ArrayBuffer).slice(0, 15)) });
          return Promise.resolve(true);
        }
        if (command === 'project_operation' && (args as { request: { op: string } }).request.op.startsWith('export')) saved.push({ command, op: (args as { request: { op: string } }).request.op });
        return Promise.resolve(null);
      },
    });
  }, license);
  await open(page, scene('stop();'));
  const settings = await openExportSettings(page, 'splash');
  await settings.getByLabel('Export format').selectOption('html');
  await settings.getByLabel('HTML export files').selectOption('html');
  await settings.getByLabel('HTML export name').fill('my game');
  await settings.getByRole('button', { name: 'Export movie…', exact: true }).click();
  await expect(page.getByText('Exported HTML file', { exact: true })).toBeVisible({ timeout: 30_000 });
  expect(await page.evaluate(() => Reflect.get(window, 'savedExports'))).toEqual([{ command: 'save_image_export', name: 'my game.html', start: '<!doctype html>' }]);
});

test('an export with a mistake in a script says where it is', async ({ page }) => {
  const license = process.env.SPLASH_TEST_LICENSE;
  test.skip(!license, 'Requires a signed export fixture.');
  await page.addInitScript((value) => localStorage.setItem('splash-license-v1', value!), license);
  await open(page, scene('stop();\nhero.x = ;'));
  const settings = await openExportSettings(page, 'splash');
  await settings.getByLabel('Export format').selectOption('html');
  await settings.getByRole('button', { name: 'Export movie…', exact: true }).click();
  await expect(page.getByText(/Scene 1, frame 1, line 2:/).first()).toBeVisible({ timeout: 30_000 });
});

test('the File menu links to the sample projects, and such a project plays', async ({ page, context }) => {
  // The samples are kept in a repository of their own. The test never leaves this computer.
  await context.route('https://github.com/**', (route) => route.fulfill({ contentType: 'text/html', body: '<title>Samples</title>' }));
  await open(page, samples[0].make());
  await expect(page.getByRole('button', { name: 'Switch to Lantern Valley' })).toBeVisible();
  await page.locator('[data-application-menu="File"]').click();
  const [linked] = await Promise.all([page.waitForEvent('popup'), page.getByRole('button', { name: 'Sample projects…', exact: true }).click()]);
  await expect.poll(() => linked.url()).toBe('https://github.com/MatthiasBedard/SplashAnimator-Samples');
  await linked.close();
  await expect(page.locator('footer.statusbar')).toContainText('open its .spl folder');
  await page.getByLabel('Drawing stage').focus();
  await page.keyboard.press('Control+Enter');
  const win = page.getByRole('dialog', { name: 'Test Movie', exact: true }), movie = page.frameLocator('iframe[title]').locator('canvas');
  await expect(movie).toBeVisible({ timeout: 30_000 });
  const box = (await movie.boundingBox())!;
  await page.waitForTimeout(500);
  await page.mouse.click(box.x + box.width / 2, box.y + (box.height * 330) / 540);
  await page.waitForTimeout(500);
  await page.screenshot({ path: 'test-results/sample.png' });
  await expect(win).not.toContainText('Error');
});

test('a button moves the movie on without any code', async ({ page }) => {
  test.setTimeout(120_000);
  const pad = symbol('Pad', [rectangle(0, 0, 80, 40, '#3366cc')], { buttonStates: { up: 0, over: 0, down: 0, hit: 0 } });
  await open(page, { ...newProject(), width: 400, height: 300, duration: 2, symbols: [pad],
    layers: [layer('pad', [0, [instance(pad, 100, 80, { id: 'go' })]])], frameScripts: [{ frame: 1, source: "trace('arrived'); stop();" }] });
  // The movie waits on frame 1.
  const frames = page.getByLabel('Timeline frames', { exact: true });
  await frames.click({ button: 'right', position: { x: 9, y: 10 } });
  await page.getByRole('menuitem', { name: 'Stop movie here', exact: true }).click();
  await expect(page.locator('footer.statusbar')).toContainText('The movie stops on frame 1.');
  // The button's click goes to frame 2.
  await page.getByLabel('Drawing stage').focus();
  await page.keyboard.press('Control+a');
  const action = page.getByLabel('Click action', { exact: true });
  await action.selectOption('gotoAndPlay');
  const target = page.getByLabel('Click action frame', { exact: true });
  await target.fill('2');
  await target.press('Enter');
  await action.selectOption('url');
  await expect(page.getByLabel('Click action web address', { exact: true })).toHaveValue('https://example.com');
  await action.selectOption('gotoAndStop');
  await expect(target).toHaveValue('1');
  await target.fill('2');
  await target.press('Enter');
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  expect(saved.layers[0].keys[0].shapes[0].clickAction).toEqual({ kind: 'gotoAndStop', target: '2' });
  expect(saved.frameScripts).toEqual([{ frame: 0, source: 'stop();\n', layerId: 'pad' }, { frame: 1, source: "trace('arrived'); stop();" }]);
  await page.getByRole('button', { name: 'Control', exact: true }).click();
  await page.getByRole('button', { name: /^Test movie/ }).click();
  const win = page.getByRole('dialog', { name: 'Test Movie', exact: true }), canvas = page.frameLocator('iframe[title]').locator('canvas');
  await expect(canvas).toBeVisible({ timeout: 60_000 });
  await page.waitForTimeout(700);
  await expect(win.getByText('arrived')).toHaveCount(0);
  const box = (await canvas.boundingBox())!;
  await canvas.click({ position: { x: box.width * 140 / 400, y: box.height * 100 / 300 } });
  await expect(win.getByText('arrived')).toBeVisible();
});
