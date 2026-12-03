import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { newProject } from '../../packages/document/src';

const storageKey = 'splash-shortcuts-v1';
async function setup(page: Page) {
  const project = newProject('Shortcut fixture');
  project.layers[0].keys[0].shapes = [{
    id: 'square', kind: 'rectangle', x: 100, y: 100, width: 50, height: 40,
    fill: '#ff0000', stroke: '#000000', strokeWidth: 0, rotation: 0, points: [],
  }];
  await page.addInitScript(project => {
    if (!localStorage.getItem('splash-recovery-v1'))
      localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
  }, project);
  const recover = page.getByRole('button', { name: 'Recover changes', exact: true });
  const launch = page.getByRole('button', { name: 'Open editor', exact: true });
  async function enter() {
    await expect(launch.or(recover).first()).toBeVisible({ timeout: 15_000 });
    if (await launch.isVisible()) await launch.click();
    await recover.click();
    await expect(page.getByLabel('Drawing stage', { exact: true })).toBeFocused();
  }
  await page.goto('/');
  await enter();
  return { enter, stage: page.getByLabel('Drawing stage', { exact: true }) };
}

test('Edit displays the redo shortcuts and Ctrl+Y restores a real edit', async ({ page }) => {
  const { stage } = await setup(page);
  const artwork = () => page.evaluate(() =>
    JSON.parse(localStorage.getItem('splash-recovery-v1')!).project.layers[0].keys[0].shapes,
  );
  const original = await artwork();
  await stage.press('Control+a');
  await stage.press('Delete');
  await expect.poll(artwork).toEqual([]);
  await stage.press('Control+z');
  await expect.poll(artwork).toEqual(original);

  const edit = page.getByRole('button', { name: 'Edit', exact: true });
  await edit.click();
  const redo = page.getByRole('button', { name: /^Redo / });
  await expect(redo).toBeEnabled();
  await expect(redo.locator('kbd')).toHaveText('Ctrl Shift Z / Ctrl Y');
  await edit.click();
  await stage.press('Control+y');
  await expect.poll(artwork).toEqual([]);
  await stage.press('Control+z');
  await expect.poll(artwork).toEqual(original);
  await stage.press('Control+Shift+z');
  await expect.poll(artwork).toEqual([]);
});

async function openShortcutPreferences(page: Page) {
  const fileMenu = page.getByRole('button', { name: 'File', exact: true });
  await fileMenu.press('Enter');
  await page.getByRole('button', { name: 'Preferences…', exact: true }).press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Preferences', exact: true });
  const shortcutTab = dialog.getByRole('tab', { name: 'Keyboard Shortcuts', exact: true });
  await shortcutTab.click();
  return { dialog, fileMenu, shortcutTab };
}

test('shortcut edits run real commands and round-trip through files without changing the document', async ({ page }) => {
  const { enter, stage } = await setup(page);
  const windowMenu = page.getByRole('button', { name: 'Window', exact: true });
  await windowMenu.press('Enter');
  await expect(page.getByRole('button', { name: 'Keyboard Shortcuts…', exact: true })).toHaveCount(0);
  await windowMenu.press('Enter');

  const { dialog, fileMenu, shortcutTab } = await openShortcutPreferences(page);
  const list = dialog.getByRole('region', { name: 'Shortcut commands', exact: true });
  const first = dialog.getByRole('button', { name: 'Set shortcut for Open project', exact: true });
  const brush = list.getByRole('row').filter({ has: page.getByRole('rowheader', { name: 'Brush tool', exact: true }) });
  const set = brush.getByRole('button', { name: 'Set shortcut for Brush tool', exact: true });
  const binding = brush.getByRole('cell').first();
  const unsaved = await page.evaluate(() => localStorage.getItem('splash-recovery-v1'));
  const prefs = () => page.evaluate(key => localStorage.getItem(key), storageKey);
  async function bind(key: string) {
    await set.click();
    await expect(binding).toHaveText('Press a shortcut…');
    await set.press(key);
  }
  const close = dialog.getByRole('button', { name: 'Close Preferences', exact: true });
  const done = dialog.getByRole('button', { name: 'Done', exact: true });
  const reset = dialog.getByRole('button', { name: 'Reset defaults', exact: true });
  await page.keyboard.press('Shift+Tab');
  await expect(close).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(done).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(close).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(shortcutTab).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(first).toBeFocused();
  await list.hover();
  await page.mouse.wheel(0, 600);
  await expect.poll(() => list.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
  await expect(list.getByRole('columnheader', { name: 'Command', exact: true })).toBeInViewport();
  const clear = brush.getByRole('button', { name: 'Clear shortcut for Brush tool', exact: true });
  await expect(binding).toHaveText('B');
  await clear.press('Enter');
  await expect(dialog.getByRole('status')).toHaveText('Shortcut removed.');
  await expect(clear).toBeDisabled();
  await expect(binding).toHaveText('Unassigned');
  await expect(set).toBeFocused();
  await reset.press('Enter');
  const resetPrefs = await prefs();
  await bind('v');
  await expect(dialog.getByRole('alert')).toContainText('Selection tool');
  await bind('Control+w');
  await expect(dialog.getByRole('alert')).toContainText('reserved');
  await bind('Escape');
  await expect(dialog).toBeVisible();
  expect(await prefs()).toBe(resetPrefs);
  await bind('u');
  await expect(dialog.getByRole('status')).toHaveText('Shortcut saved.');
  const saved = await prefs();
  expect(JSON.parse(saved!).bindings).toEqual({ 'tool:brush': 'u' });
  await expect(binding).toHaveText('U');

  const [download] = await Promise.all([
    page.waitForEvent('download'), dialog.getByRole('button', { name: 'Export shortcuts' }).click(),
  ]);
  const exported = await readFile((await download.path())!, 'utf8');
  expect(exported).toBe(saved);
  const file = dialog.getByLabel('Shortcut mapping file', { exact: true });
  await file.setInputFiles({
    name: 'invalid.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ version: 1, bindings: { 'tool:brush': 'v' } })),
  });
  await expect(dialog.getByRole('alert')).toContainText('conflicts');
  expect(await prefs()).toBe(saved);
  await dialog.getByRole('button', { name: 'Reset defaults' }).click();
  await expect(dialog.getByRole('status')).toHaveText('Default shortcuts restored.');
  expect(JSON.parse((await prefs())!).bindings).toEqual({});
  await file.setInputFiles({ name: 'splash-shortcuts.json', mimeType: 'application/json', buffer: Buffer.from(exported) });
  await expect(dialog.getByRole('status')).toHaveText('Shortcuts imported.');
  expect(await prefs()).toBe(saved);
  await set.press('Escape');
  await expect(fileMenu).toBeFocused();
  await expect(page.getByRole('button', { name: 'Brush', exact: true })).toHaveAttribute('title', 'Brush (U)');

  const librarySearch = page.getByLabel('Search library', { exact: true });
  await librarySearch.press('u');
  await expect(librarySearch).toHaveValue('u');
  await expect(page.getByRole('button', { name: 'Selection', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await stage.press('b');
  await expect(page.getByRole('button', { name: 'Selection', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await stage.press('u');
  await expect(page.getByRole('button', { name: 'Brush', exact: true })).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => localStorage.getItem('splash-recovery-v1'))).toBe(unsaved);

  await page.reload();
  await enter();
  await stage.press('u');
  await expect(page.getByRole('button', { name: 'Brush', exact: true })).toHaveAttribute('aria-pressed', 'true');
});

test('Keyboard Shortcuts keeps keyboard focus during a pending shortcut import', async ({ page }) => {
  await page.addInitScript(() => {
    const read = File.prototype.text;
    File.prototype.text = function () {
      if (this.name !== 'held-shortcuts.json') return read.call(this);
      return new Promise(resolve => {
        window.addEventListener('release-shortcut-import', () => void read.call(this).then(resolve), { once: true });
      });
    };
  });
  const { stage } = await setup(page);
  const recovery = () => page.evaluate(() => localStorage.getItem('splash-recovery-v1'));
  const original = await recovery();
  const { dialog, fileMenu } = await openShortcutPreferences(page);
  const importButton = dialog.getByRole('button', { name: 'Import shortcuts…', exact: true });
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    importButton.press('Enter'),
  ]);
  try {
    await chooser.setFiles({
      name: 'held-shortcuts.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ version: 1, bindings: { 'tool:brush': 'u' } })),
    });
    await expect(importButton).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(dialog.getByRole('button', { name: 'Export shortcuts', exact: true })).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(importButton).toBeFocused();
    await expect(dialog.getByRole('status')).toHaveText('Importing shortcuts…');
    await expect(importButton).toHaveAttribute('aria-disabled', 'true');
    const duplicate = page.waitForEvent('filechooser', { timeout: 250 }).catch(() => null);
    await page.keyboard.press('Enter');
    expect(await duplicate).toBeNull();
  } finally {
    await page.evaluate(() => window.dispatchEvent(new Event('release-shortcut-import')));
  }
  await expect(dialog.getByRole('status')).toHaveText('Shortcuts imported.');
  await expect(importButton).toBeEnabled();
  await expect(importButton).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(fileMenu).toBeFocused();
  await stage.press('u');
  await expect(page.getByRole('button', { name: 'Brush', exact: true })).toHaveAttribute('aria-pressed', 'true');
  expect(await recovery()).toBe(original);
});

test('default F8 and F9 open the existing symbol conversion and Script Editor', async ({ page }) => {
  const { stage } = await setup(page);
  await stage.press('Control+a');
  await stage.press('F8');
  const convert = page.getByRole('dialog', { name: 'Convert selection to symbol', exact: true });
  await expect(convert).toBeVisible();
  await convert.getByRole('button', { name: 'Cancel', exact: true }).click();
  await stage.press('F9');
  await expect(page.getByRole('dialog', { name: 'Edit frame source', exact: true })).toBeVisible();
});

test('timeline assignments update navigation, tooltips and right-aligned menu hints', async ({ page }) => {
  const { stage } = await setup(page);
  const timeline = page.getByLabel('Timeline frames', { exact: true });
  const first = page.getByRole('button', { name: 'First frame', exact: true });
  const onion = page.getByRole('button', { name: 'Onion skin', exact: true });
  const readout = page.locator('.frame-readout');
  await expect(first).toHaveAttribute('title', 'First frame (Home)');
  const { dialog } = await openShortcutPreferences(page);
  for (const [label, key] of [['First frame','Shift+j'],['Toggle onion skin','Shift+k'],['Insert frame','Shift+u']]) {
    const set = dialog.getByRole('button', { name: 'Set shortcut for ' + label, exact: true });
    await set.click();
    await set.press(key);
    await expect(dialog.getByRole('status')).toHaveText('Shortcut saved.');
  }
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(first).toHaveAttribute('title', 'First frame (Shift J)');
  await timeline.press('ArrowRight');
  await timeline.press('Home');
  await expect(readout).toContainText('Frame 2');
  await timeline.press('Shift+j');
  await expect(readout).toContainText('Frame 1');
  const prior = await onion.getAttribute('aria-pressed');
  await stage.press('Shift+k');
  await expect(onion).toHaveAttribute('aria-pressed', String(prior !== 'true'));
  await expect(onion).toHaveAttribute('title', 'Toggle onion skin (Shift K)');
  const insert = page.getByRole('button', { name: 'Insert', exact: true });
  await insert.click();
  const menu = page.locator('.dropdown');
  const frameKey = menu.getByRole('button', { name: /^Frame / }).locator('kbd');
  const otherKey = menu.getByRole('button', { name: /^Keyframe / }).locator('kbd');
  await expect(frameKey).toHaveText('Shift U');
  const right = (key: typeof frameKey) => key.evaluate(el => el.getBoundingClientRect().right);
  expect(await right(frameKey)).toBeCloseTo(await right(otherKey), 0);
  await insert.click();
  await timeline.click({ button: 'right', position: { x: 9, y: 40 } });
  const item = page.getByRole('menuitem', { name: 'Insert frame', exact: true });
  await expect(item.locator('kbd')).toHaveText('Shift U');
  await expect(item).toHaveAttribute('title', 'Insert frame (Shift U)');
  await page.keyboard.press('Escape');
  const next = await openShortcutPreferences(page);
  await next.dialog.getByRole('button', { name: 'Clear shortcut for First frame', exact: true }).click();
  await next.dialog.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(first).toHaveAttribute('title', 'First frame');
  await timeline.press('ArrowRight');
  await timeline.press('Shift+j');
  await expect(readout).toContainText('Frame 2');
});

test('custom copy and paste operate on artwork and leave typing in fields alone', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('splash-shortcuts-v1', JSON.stringify({
    version: 1, bindings: { copy: 'Shift+j', paste: 'Shift+k' },
  })));
  const { stage } = await setup(page);
  const shapes = () => page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project.layers[0].keys[0].shapes.length);
  await stage.press('Control+a');
  await stage.press('Shift+j');
  await stage.press('Delete');
  await expect.poll(shapes).toBe(0);
  await stage.press('Shift+k');
  await expect.poll(shapes).toBe(1);
  const search = page.getByLabel('Search library', { exact: true });
  await search.press('Shift+K');
  await expect(search).toHaveValue('K');
  await expect.poll(shapes).toBe(1);
});
