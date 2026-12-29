import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import { expect, test } from './editor-test';

const examples = fileURLToPath(new URL('../../packages/plugin-api/examples/', import.meta.url));
const sandboxPages = fileURLToPath(new URL('../../apps/editor/src/plugins/', import.meta.url));

async function openPlugins(page: Page) {
  await page.getByRole('button', { name: 'Window', exact: true }).click();
  await page.getByRole('button', { name: 'Plugins…', exact: true }).click();
  return page.getByRole('dialog', { name: 'Plugins' });
}

async function openPluginPreferences(page: Page) {
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('button', { name: /Preferences/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Preferences' });
  await dialog.getByRole('tab', { name: 'Plugins', exact: true }).click();
  return dialog;
}

test('desktop discovers packages and remembers their enable state per folder', async ({ page }) => {
  await page.addInitScript(() => {
    const scans: (string | null)[] = [];
    Object.assign(window, { pluginScans: scans });
    Reflect.set(window, '__TAURI_INTERNALS__', {
      metadata: { currentWindow: { label: 'main' } },
      transformCallback: () => 0,
      async invoke(command: string, args?: { folder: string | null }) {
        if (command === 'web_server_status')
          return { running: false, port: 0, https: false, urls: [], qrSvg: null, clients: 0 };
        if (command === 'desktop_plugins_choose_folder') return 'D:/Plugins';
        if (command !== 'desktop_plugins_discover') return null;
        const folder = args?.folder ?? null;
        scans.push(folder);
        return {
          folder: folder ?? 'C:/Example/SplashAnimator/plugins',
          plugins: [{
            id: 'example.tools', name: 'Example Tools', version: '1.2.0', apiVersion: 1,
            description: '<img src="plugin.js">',
          }],
          issues: Reflect.get(window, 'pluginIssue') === false ? [] : ['Duplicate plugin ID: example.duplicate.'],
        };
      },
    });
  });
  await page.goto('/');
  const scans = () => page.evaluate(() => Reflect.get(window, 'pluginScans') as (string | null)[]);
  // The editor looks once at startup: enabled plugins add to its menus and Export window.
  await expect.poll(scans).toEqual([null]);

  const dialog = await openPlugins(page);
  await expect(dialog.getByRole('status')).toContainText('1 plugin. Plugins run in a sandbox');
  await expect(dialog.getByText('C:/Example/SplashAnimator/plugins')).toBeVisible();
  await expect(dialog.getByText('<img src="plugin.js">', { exact: true })).toBeVisible();
  await expect(dialog.locator('img')).toHaveCount(0);
  await dialog.getByText('Problems (1)').click();
  await expect(dialog.getByText('Duplicate plugin ID: example.duplicate.')).toBeVisible();
  const enable = dialog.getByRole('checkbox', { name: 'Enable Example Tools' });
  await expect(enable).not.toBeChecked();
  await enable.check();
  await page.evaluate(() => Reflect.set(window, 'pluginIssue', false));
  await dialog.getByRole('button', { name: 'Scan again' }).click();
  await expect(dialog.getByText('Problems (1)')).toHaveCount(0);
  await expect(enable).toBeChecked();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Window', exact: true })).toBeFocused();

  const preferences = await openPluginPreferences(page);
  await preferences.getByRole('button', { name: 'Choose folder…' }).click();
  await expect(preferences.getByText('D:/Plugins')).toBeVisible();
  await preferences.getByRole('button', { name: 'Done', exact: true }).click();

  await openPlugins(page);
  await expect(dialog.getByText('D:/Plugins')).toBeVisible();
  await expect(enable).not.toBeChecked();
  await dialog.getByRole('button', { name: 'Close Plugins' }).click();

  await openPluginPreferences(page);
  await expect(preferences.getByText('D:/Plugins')).toBeVisible();
  await preferences.getByRole('button', { name: 'Use default' }).click();
  await preferences.getByRole('button', { name: 'Done', exact: true }).click();

  await openPlugins(page);
  await expect(enable).toBeChecked();
  await enable.uncheck();
  await dialog.getByRole('button', { name: 'Close Plugins' }).click();
  await openPlugins(page);
  await expect(enable).not.toBeChecked();
  const seen = await scans();
  expect(seen).toContain('D:/Plugins');
  expect(seen.at(-1)).toBeNull();
});

// The desktop app serves the sandbox pages from its splash-plugin address with their policy as a
// header (src-tauri/src/plugin_sandbox.rs, whose tests check the same policy).
const desktopPolicy = (kind: 'sandbox' | 'panel') => {
  const scripts = `script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob:; worker-src blob:; connect-src 'none'`;
  return kind === 'sandbox'
    ? `sandbox allow-scripts; default-src 'none'; ${scripts}; base-uri 'none'; form-action 'none'`
    : `sandbox allow-scripts allow-forms; default-src 'none'; ${scripts}; style-src 'unsafe-inline' data: blob:; img-src data: blob:; font-src data: blob:; media-src data: blob:; base-uri 'none'; form-action 'none'`;
};

test('desktop reads a plugin from the plugin folder when it is first used and runs it from the plugin address', async ({ page }) => {
  const packages: Record<string, { manifest: { id: string }; files: Record<string, string> }> = {};
  for (const name of ['layout-tools', 'document-stats']) {
    const manifest = JSON.parse(await readFile(join(examples, name, 'plugin.json'), 'utf8'));
    const files: Record<string, string> = {};
    for (const file of ['main.js', 'panel.html']) await readFile(join(examples, name, file), 'utf8').then(text => { files[file] = text; }, () => {});
    packages[manifest.id] = { manifest, files };
  }
  const served: string[] = [];
  await page.route('http://splash-plugin.localhost/**', async route => {
    const url = new URL(route.request().url()), kind = url.pathname.slice(1);
    served.push(url.pathname + url.search);
    if (kind !== 'sandbox' && kind !== 'panel') return route.fulfill({ status: 404 });
    const html = await readFile(join(sandboxPages, kind === 'sandbox' ? 'sandbox.html' : 'panel.html'), 'utf8');
    return route.fulfill({ contentType: 'text/html; charset=utf-8', headers: { 'Content-Security-Policy': desktopPolicy(kind) }, body: html.replace('<!--splash-csp-->', '') });
  });
  await page.addInitScript(packages => {
    const loads: unknown[] = [];
    Object.assign(window, { pluginLoads: loads });
    Reflect.set(window, '__TAURI_INTERNALS__', {
      metadata: { currentWindow: { label: 'main' } },
      transformCallback: () => 0,
      convertFileSrc: (path: string, protocol: string) => `http://${protocol}.localhost/${encodeURIComponent(path)}`,
      async invoke(command: string, args?: { folder: string | null; id: string; paths: string[] }) {
        if (command === 'web_server_status')
          return { running: false, port: 0, https: false, urls: [], qrSvg: null, clients: 0 };
        if (command === 'desktop_plugins_discover')
          return { folder: 'C:/Plugins', plugins: Object.values(packages).map(item => item.manifest), issues: [] };
        if (command !== 'desktop_plugins_load' || !args) return null;
        loads.push(args);
        const item = packages[args.id];
        return { manifest: item.manifest, files: Object.fromEntries(args.paths.map(path => [path, item.files[path]])) };
      },
    });
  }, packages);
  await page.goto('/');
  const dialog = await openPlugins(page);
  await expect(dialog.getByRole('status')).toContainText('2 plugins.');
  await dialog.getByRole('checkbox', { name: 'Enable Layout Tools' }).check();
  await dialog.getByRole('checkbox', { name: 'Enable Document Stats' }).check();
  await dialog.getByRole('button', { name: 'Close Plugins' }).click();
  expect(await page.evaluate(() => Reflect.get(window, 'pluginLoads'))).toEqual([]);

  await page.getByRole('button', { name: 'Commands', exact: true }).click();
  await page.getByRole('button', { name: 'Add stage border…', exact: true }).click();
  await page.getByRole('dialog', { name: 'Add stage border' }).getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.locator('button.layer-name', { hasText: 'Border' })).toBeVisible();

  await page.getByRole('button', { name: 'Window', exact: true }).click();
  await page.getByRole('button', { name: 'Document stats', exact: true }).click();
  const panel = page.frameLocator('[data-plugin-panel="example.document-stats/stats"] iframe').frameLocator('iframe');
  await expect(panel.locator('#layers')).toHaveText('2');
  expect(await page.evaluate(() => Reflect.get(window, 'pluginLoads'))).toEqual([
    { folder: null, id: 'example.layout-tools', paths: ['main.js'] },
    { folder: null, id: 'example.document-stats', paths: ['main.js', 'panel.html'] },
  ]);
  expect(served.sort()).toEqual(['/panel?connect=', '/sandbox?connect=', '/sandbox?connect=']);
});
