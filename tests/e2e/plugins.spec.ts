import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { newProject, type Project } from '../../packages/document/src';
import { openExportSettings } from './export-settings';

// Plugins in a browser: installed from their folder, enabled, then used from the Commands menu,
// the Window menu and the Export window. The example plugins are the ones in the authoring package.
const examples = fileURLToPath(new URL('../../packages/plugin-api/examples/', import.meta.url));

function rectangle(id: string, x: number, y: number, width: number, height: number) {
  return { id, kind: 'rectangle' as const, x, y, width, height, rotation: 0, fill: '#3366ff', stroke: '#000000', strokeWidth: 0, points: [] };
}

async function openProject(page: Page, project: Project) {
  await page.addInitScript(project => {
    if (window === window.top) localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
  }, project);
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
}

async function openPlugins(page: Page) {
  await page.getByRole('button', { name: 'Window', exact: true }).click();
  await page.getByRole('button', { name: 'Plugins…', exact: true }).click();
  return page.getByRole('dialog', { name: 'Plugins' });
}

async function installPlugin(page: Page, folder: string, name: string) {
  const dialog = await openPlugins(page);
  await dialog.getByLabel('Plugin folder').setInputFiles(folder);
  await expect(dialog.getByText(new RegExp(`^Installed ${name} \\S+\\. Enable it to use it\\.$`))).toBeVisible();
  await dialog.getByRole('checkbox', { name: `Enable ${name}` }).check();
  await dialog.getByRole('button', { name: 'Close Plugins' }).click();
  await expect(dialog).toHaveCount(0);
}

async function runCommand(page: Page, title: string) {
  await page.getByRole('button', { name: 'Commands', exact: true }).click();
  await page.getByRole('button', { name: title, exact: true }).click();
}

async function undo(page: Page, label: string) {
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByRole('button', { name: new RegExp(`^Undo ${label}`) }).click();
}

/** The document as the editor last kept it for recovery. */
const saved = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
const panelFrame = (page: Page, key: string) => page.frameLocator(`[data-plugin-panel="${key}"] iframe`).frameLocator('iframe');

test('plugin commands and panels change the document with one Undo step each', async ({ page }) => {
  const project = newProject('Layout');
  project.layers[0].keys[0].shapes = [rectangle('wide', 10, 10, 100, 50), rectangle('tall', 200, 100, 50, 130)];
  await openProject(page, project);
  const dialog = await openPlugins(page);
  await expect(dialog.getByRole('status')).toHaveText('No plugins installed in this browser.');
  await dialog.getByRole('button', { name: 'Close Plugins' }).click();
  await page.getByRole('button', { name: 'Commands', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Center on stage', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Commands', exact: true }).click();
  await installPlugin(page, examples + 'layout-tools', 'Layout Tools');
  await installPlugin(page, examples + 'document-stats', 'Document Stats');

  // The panel counts what is in the document and selects through its plugin.
  await page.getByRole('button', { name: 'Window', exact: true }).click();
  await page.getByRole('button', { name: 'Document stats', exact: true }).click();
  const panel = panelFrame(page, 'example.document-stats/stats');
  await expect(panel.locator('#shapes')).toHaveText('2');
  await expect(panel.locator('#selected')).toHaveText('0');
  await panel.getByRole('button', { name: 'Select all on frame' }).click();
  await expect(panel.locator('#selected')).toHaveText('2');

  const positions = async () => (await saved(page)).layers.map(layer => layer.keys[0].shapes.map(shape => [shape.x, shape.y]));
  await runCommand(page, 'Center on stage');
  await expect.poll(positions).toEqual([[[360, 160], [550, 250]]]);
  // A finished command leaves nothing to stop.
  await expect(page.locator('.statusbar button', { hasText: /^Stop / })).toHaveCount(0);
  await undo(page, 'Layout Tools: Center on stage');
  await expect.poll(positions).toEqual([[[10, 10], [200, 100]]]);

  // A command may ask with a form; its new layer goes at the top.
  await runCommand(page, 'Add stage border…');
  const form = page.getByRole('dialog', { name: 'Add stage border' });
  await form.getByLabel('Width').fill('6');
  await form.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByText('Layout Tools: Added a Border layer at the top.')).toBeVisible();
  await expect(page.locator('button.layer-name', { hasText: 'Border' })).toBeVisible();
  await expect(panel.locator('#layers')).toHaveText('2');
  await expect.poll(async () => (await saved(page)).layers[0]).toMatchObject({
    name: 'Border', keys: [{ frame: 0, shapes: [{ kind: 'rectangle', x: 3, y: 3, width: 954, height: 534, stroke: '#000000', strokeWidth: 6 }] }],
  });
  await undo(page, 'Layout Tools: Add stage border');
  await expect(page.locator('button.layer-name', { hasText: 'Border' })).toHaveCount(0);
  await expect(panel.locator('#layers')).toHaveText('1');

  // A refusal reaches the user as the plugin's message.
  await panel.getByRole('button', { name: 'Select none' }).click();
  await expect(panel.locator('#selected')).toHaveText('0');
  await runCommand(page, 'Center on stage');
  await expect(page.locator('.notice.error')).toContainText('Select some shapes first.');
});

test('Run command file runs a script once, as one Undo step', async ({ page }) => {
  await openProject(page, newProject('Script'));
  await page.getByRole('button', { name: 'Commands', exact: true }).click();
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Run command file…', exact: true }).click(),
  ]);
  await chooser.setFiles({ name: 'rename-layer.js', mimeType: 'text/javascript', buffer: Buffer.from(
    "const project = await splash.document.edit('Rename the first layer', project => { project.layers[0].name = 'Renamed by a script'; });\n" +
    "console.log('Layers:', project.layers.length);\n") });
  await expect(page.locator('button.layer-name', { hasText: 'Renamed by a script' })).toBeVisible();
  await expect(page.locator('.statusbar')).toContainText('rename-layer: Rename the first layer');
  await undo(page, 'rename-layer: Rename the first layer');
  await expect(page.locator('button.layer-name', { hasText: 'Layer 1' })).toBeVisible();
  await expect(page.locator('button.layer-name', { hasText: 'Renamed by a script' })).toHaveCount(0);
});

test('a plugin exporter saves its files from the Export window', async ({ page }) => {
  test.skip(!process.env.SPLASH_TEST_LICENSE, 'Requires the signed export fixture.');
  const project = newProject('Sprites');
  project.duration = 3;
  project.layers[0].keys[0].shapes = [rectangle('box', 100, 100, 200, 100)];
  await openProject(page, project);
  await installPlugin(page, examples + 'sprite-sheet', 'Sprite Sheet');
  const settings = await openExportSettings(page);
  await settings.getByLabel('Export format', { exact: true }).selectOption('plugin:example.sprite-sheet/sprite-sheet');
  const options = settings.locator('fieldset.plugin-export');
  await expect(options.locator('legend')).toHaveText('Sprite sheet (PNG + JSON)');
  await options.getByLabel('Scale').fill('0.25');
  await options.getByLabel('Columns').fill('3');
  const [download] = await Promise.all([page.waitForEvent('download'), options.getByRole('button', { name: 'Export…', exact: true }).click()]);
  expect(download.suggestedFilename()).toBe('Sprites-sprite-sheet.zip');
  const files = readStoredZip(await readFile((await download.path())!));
  expect([...files.keys()].sort()).toEqual(['Sprites.json', 'Sprites.png']);
  const atlas = JSON.parse(files.get('Sprites.json')!.toString('utf8'));
  expect(atlas).toMatchObject({ image: 'Sprites.png', width: 732, height: 139, frameRate: 24, scale: 0.25 });
  expect(atlas.frames).toEqual([1, 2, 3].map((frame, index) => ({ frame, x: index * 244 + 2, y: 2, width: 240, height: 135 })));
  const png = files.get('Sprites.png')!;
  expect(png.subarray(1, 4).toString('latin1')).toBe('PNG');
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([732, 139]);
  await expect(page.getByRole('dialog', { name: 'Export', exact: true })).toHaveCount(0);
});

test('the plugin sandbox keeps plugins away from the editor, its storage and the network', async ({ page }, testInfo) => {
  // Anything that leaves the sandbox for the editor's own address is counted here.
  const escaped: string[] = [];
  await page.route('**/probe-*', route => {
    escaped.push(route.request().url());
    const url = route.request().url();
    if (url.endsWith('.png')) return route.fulfill({ contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') });
    if (url.endsWith('.js')) return route.fulfill({ contentType: 'text/javascript', body: 'self.escaped = 1;' });
    return route.fulfill({ contentType: 'text/html', body: 'escaped' });
  });
  await openProject(page, newProject('Probe'));
  const editor = new URL(page.url()).origin;
  const folder = testInfo.outputPath('sandbox-probe');
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, 'plugin.json'), JSON.stringify({
    id: 'test.sandbox-probe', name: 'Sandbox Probe', version: '1.0.0', apiVersion: 1, main: 'main.js',
    contributes: {
      commands: [{ id: 'probe', title: 'Probe the sandbox' }, { id: 'spin', title: 'Spin forever' }, { id: 'fail', title: 'Fail on purpose' }],
      panels: [{ id: 'probe', title: 'Probe panel', html: 'panel.html' }],
    },
  }));
  const attempt = `async function attempt(run) {
  try { return 'allowed: ' + String(await run()); } catch (error) { return 'refused: ' + (error && error.name) + ': ' + (error && error.message); }
}
const editor = ${JSON.stringify(editor)};
const openDatabase = () => new Promise((resolve, reject) => {
  const request = indexedDB.open('probe');
  request.onsuccess = () => resolve('opened');
  request.onerror = () => reject(request.error);
});
const loadImage = () => new Promise((resolve, reject) => {
  const image = new Image();
  image.onload = () => resolve('loaded');
  image.onerror = () => reject(new Error('not loaded'));
  image.src = editor + '/probe-image.png';
});`;
  await writeFile(join(folder, 'main.js'), `'use strict';
${attempt}
splash.commands.register('probe', async () => {
  const project = await splash.document.get();
  await splash.storage.set('worker', {
    window: typeof window, document: typeof document, localStorage: typeof localStorage, origin: self.origin,
    fetch: await attempt(async () => (await fetch(editor + '/probe-fetch')).status),
    importScripts: await attempt(() => { importScripts(editor + '/probe-script.js'); return 'loaded'; }),
    indexedDB: await attempt(openDatabase),
    caches: await attempt(async () => { await caches.open('probe'); return 'opened'; }),
    update: await attempt(() => splash.document.update(project, 'Probe')),
    writeScript: await attempt(() => splash.scripts.write('probe.ts', '')),
  });
});
splash.commands.register('spin', () => { for (;;) {} });
splash.commands.register('fail', function failOnPurpose() { throw new TypeError('Probe failure'); });
splash.on('panelmessage', ({ data }) => splash.storage.set('panel', data));
`);
  await writeFile(join(folder, 'panel.html'), `<p id="state">Probing</p><script>
${attempt}
(async () => {
  splashPanel.post({
    parent: await attempt(() => parent.document.title),
    top: await attempt(() => top.document.title),
    topAddress: await attempt(() => top.location.href),
    localStorage: await attempt(() => localStorage.length),
    cookie: await attempt(() => document.cookie),
    indexedDB: await attempt(openDatabase),
    fetch: await attempt(async () => (await fetch(editor + '/probe-fetch')).status),
    image: await attempt(loadImage),
    popup: await attempt(() => { if (!window.open(editor + '/probe-popup')) throw new Error('No window.'); return 'opened'; }),
    navigateTop: await attempt(() => { top.location.href = editor + '/probe-top'; return 'navigated'; }),
  });
  document.getElementById('state').textContent = 'Done';
  // Last, as it would end this page: a panel may not load another address.
  location.href = editor + '/probe-navigation';
})();
</script>`);
  await installPlugin(page, folder, 'Sandbox Probe');
  const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem('splash-plugin-storage-v1:test.sandbox-probe') ?? '{}'));

  // A plugin that never returns runs beside the editor until the user stops it.
  await runCommand(page, 'Spin forever');
  const stop = page.getByRole('button', { name: 'Stop Spin forever', exact: true });
  await expect(stop).toBeVisible();
  await page.getByRole('button', { name: 'Window', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Plugins…', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await stop.click();
  await expect(stop).toHaveCount(0);
  await expect(page.getByText('Stopped Sandbox Probe', { exact: true })).toBeVisible();
  await expect(page.locator('.notice.error')).toHaveCount(0);

  // The next command starts it again.
  await runCommand(page, 'Probe the sandbox');
  await expect.poll(async () => (await stored()).worker).toBeTruthy();
  const worker = (await stored()).worker;
  expect(worker).toMatchObject({ window: 'undefined', document: 'undefined', localStorage: 'undefined', origin: 'null' });
  for (const name of ['fetch', 'importScripts', 'indexedDB', 'caches']) expect(worker[name], name).toMatch(/^refused: /);
  expect(worker.update).toContain('The plugin did not ask for the "document.write" permission in its plugin.json.');
  expect(worker.writeScript).toContain('The plugin did not ask for the "scripts.write" permission in its plugin.json.');

  await page.getByRole('button', { name: 'Window', exact: true }).click();
  await page.getByRole('button', { name: 'Probe panel', exact: true }).click();
  await expect.poll(async () => (await stored()).panel).toBeTruthy();
  const panel = (await stored()).panel;
  for (const [name, outcome] of Object.entries(panel)) expect(outcome, name).toMatch(/^refused: /);
  expect(Object.keys(panel)).toHaveLength(10);
  // Its last try, loading another address in the panel, never reaches the network either.
  await page.waitForTimeout(500);
  expect(page.url()).toBe(editor + '/');
  expect(escaped).toEqual([]);

  // An error shows its message; its stack, with the plugin's file, goes to the plugin's output.
  await runCommand(page, 'Fail on purpose');
  await expect(page.locator('.notice.error')).toContainText('TypeError: Probe failure');
  const plugins = await openPlugins(page);
  await plugins.getByRole('button', { name: /^Output/ }).click();
  const output = plugins.getByLabel('Sandbox Probe output');
  await expect(output).toContainText('Cancelled.');
  await expect(output).toContainText(/failOnPurpose \(main\.js:\d+/);
});

/** The files of a ZIP that stores them uncompressed, as plugin exports are saved. */
function readStoredZip(bytes: Buffer) {
  const files = new Map<string, Buffer>();
  for (let offset = 0; bytes.readUInt32LE(offset) === 0x04034b50;) {
    if (bytes.readUInt16LE(offset + 8) !== 0) throw Error('Expected a stored ZIP entry.');
    const size = bytes.readUInt32LE(offset + 18), nameLength = bytes.readUInt16LE(offset + 26);
    const start = offset + 30 + nameLength + bytes.readUInt16LE(offset + 28);
    files.set(bytes.toString('utf8', offset + 30, offset + 30 + nameLength), bytes.subarray(start, start + size));
    offset = start + size;
  }
  return files;
}
