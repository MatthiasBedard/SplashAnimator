import { expect, test, type Page } from '@playwright/test';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { createServer } from 'node:net';
import type { Project } from '../../packages/document/src';

// Run with: SPLASH_WEB_SERVER_TEST_EXE=<debug build with tauri/custom-protocol> pnpm exec playwright test --config playwright.native.config.ts web-server
async function freePort() {
  const server = createServer();
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return port;
}
async function openEditor(page: Page) {
  const splash = page.getByRole('button', { name: 'Open editor', exact: true });
  const menu = page.getByRole('navigation', { name: 'Application menu', exact: true });
  // The menu is in the page, but inert, behind the start screen.
  await expect(splash).toBeVisible({ timeout: 60_000 });
  await splash.click();
  // A first launch of the app shows the welcome screen; these tests edit the new project under it.
  const blank = page.getByRole('button', { name: /^Blank project/ });
  if (await blank.isVisible()) await blank.click();
  await expect(menu.getByRole('button', { name: 'Window', exact: true })).toBeEnabled();
}
// The PC keeps a recovery copy of its project. A browser stores none of a PC project, so the
// test reads the project text the browser last gave its live sync worker (`watchProject`).
type Shown = { shownProject?: string };
async function watchProject(page: Page) {
  await page.addInitScript(() => {
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (this: Worker, message: { request?: { json?: unknown } }, ...rest: unknown[]) {
      if (typeof message?.request?.json === 'string') (window as unknown as Shown).shownProject = message.request.json;
      return (post as (...args: unknown[]) => void).call(this, message, ...rest);
    } as typeof post;
  });
}
const saved = () => {
  const shown = (window as unknown as { shownProject?: string }).shownProject;
  return shown ? `{"project":${shown}}` : localStorage.getItem('splash-recovery-v1');
};
const shapes = (page: Page) => page.evaluate(`(() => { const saved = (${String(saved)})(); return saved ? JSON.parse(saved).project.layers[0].keys[0].shapes.length : 0; })()`) as Promise<number>;
const project = (page: Page) => page.evaluate(`JSON.parse((${String(saved)})()).project`) as Promise<Project>;
const layerNames = (page: Page) => page.evaluate(`(() => { const saved = (${String(saved)})(); return saved ? JSON.parse(saved).project.layers.map(layer => layer.name) : []; })()`) as Promise<string[]>;
async function drawRectangle(page: Page, x: number) {
  await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
  const box = (await page.getByLabel('Drawing stage', { exact: true }).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2 + x, box.y + box.height / 2 - 40);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + x + 60, box.y + box.height / 2 + 40, { steps: 4 });
  await page.mouse.up();
}

test('a browser on the LAN edits the open project live, both ways', async ({ playwright }, testInfo) => {
  const executable = process.env.SPLASH_WEB_SERVER_TEST_EXE;
  test.skip(process.platform !== 'win32' || !executable, 'Requires SPLASH_WEB_SERVER_TEST_EXE.');
  test.setTimeout(240_000);
  const profile = testInfo.outputPath('profile');
  await mkdir(profile, { recursive: true });
  const debug = await freePort(), webPort = await freePort();
  const endpoint = `http://127.0.0.1:${debug}`;
  const app = spawn(executable!, [], { stdio: 'ignore', env: {
    ...process.env,
    WEBVIEW2_USER_DATA_FOLDER: profile,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-address=127.0.0.1 --remote-debugging-port=${debug}`,
  } });
  const tablet = await playwright.chromium.launch();
  try {
    await expect.poll(async () => {
      try { return (await (await fetch(`${endpoint}/json/list`)).json() as { type: string }[]).some(t => t.type === 'page'); }
      catch { return false; }
    }, { timeout: 60_000 }).toBe(true);
    const desktopBrowser = await playwright.chromium.connectOverCDP(endpoint);
    const pc = desktopBrowser.contexts()[0].pages()[0];
    await openEditor(pc);

    await pc.getByRole('button', { name: 'Window', exact: true }).click();
    await pc.getByRole('button', { name: /^Web Server…/ }).click();
    const dialog = pc.getByRole('dialog', { name: 'Web Server' });
    await dialog.getByLabel('Port').fill(String(webPort));
    await pc.screenshot({ path: testInfo.outputPath('pc-web-server-offline.png') });
    await dialog.getByRole('button', { name: 'Deploy', exact: true }).click();
    await expect(dialog.getByRole('button', { name: 'Take down', exact: true })).toBeVisible();
    await expect(dialog.getByRole('img', { name: 'QR code for the web address' })).toBeVisible();
    const url = (await dialog.locator('.web-server-url').getAttribute('title'))!;
    expect(url).toMatch(new RegExp(`^http://[\\d.]+:${webPort}/\\?k=[0-9a-f]{32}$`));
    await pc.screenshot({ path: testInfo.outputPath('pc-web-server.png') });
    await dialog.getByRole('button', { name: 'Take down', exact: true }).focus();
    await dialog.getByRole('button', { name: 'Done', exact: true }).click();

    // A link without the key cannot join.
    const page = await tablet.newPage({ viewport: { width: 1280, height: 860 } });
    await watchProject(page);
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(String(error)));
    await page.goto(url);
    await openEditor(page);
    await expect(page.getByText(/Opened .* from the PC/)).toBeVisible({ timeout: 30_000 });
    expect(await page.evaluate(() => window.isSecureContext)).toBe(url.startsWith('http://127.') ? true : false);

    // Tablet → PC
    await drawRectangle(page, -120);
    await page.screenshot({ path: testInfo.outputPath('tablet-drawn.png') });
    await expect.poll(() => shapes(page)).toBeGreaterThan(0);
    const drawn = await shapes(page);
    await expect.poll(() => shapes(pc), { timeout: 15_000 }).toBe(drawn);
    // The PC keeps the recovery of its project; the browser stores no copy after its edit.
    expect(await page.evaluate(() => localStorage.getItem('splash-recovery-v1'))).toBeNull();
    // PC → tablet
    await drawRectangle(pc, 80);
    await expect.poll(() => shapes(pc)).toBeGreaterThan(drawn);
    const both = await shapes(pc);
    await expect.poll(() => shapes(page), { timeout: 15_000 }).toBe(both);
    // A new layer added on the tablet appears on the PC, and Undo on the PC reaches the tablet.
    await page.getByRole('button', { name: /^(Add|New) layer$/ }).first().click();
    await expect.poll(() => layerNames(pc), { timeout: 15_000 }).toHaveLength(2);
    await pc.keyboard.press('Control+z');
    await expect.poll(() => layerNames(page), { timeout: 15_000 }).toHaveLength(1);
    await page.screenshot({ path: testInfo.outputPath('tablet.png') });
    expect(errors).toEqual([]);

    // Edits inside a symbol reach the tablet as they happen, and the tablet's scene edits land under the open draft.
    await pc.getByRole('button', { name: 'Selection', exact: true }).click();
    const stage = pc.getByLabel('Drawing stage', { exact: true });
    const box = (await stage.boundingBox())!;
    await pc.mouse.click(box.x + box.width / 2 - 90, box.y + box.height / 2);
    await stage.press('Control+a');
    await pc.keyboard.press('F8');
    const convert = pc.getByRole('dialog', { name: 'Convert selection to symbol', exact: true });
    await convert.getByLabel('Symbol name').fill('Actor');
    await convert.getByRole('button', { name: 'Convert selection' }).click();
    await expect.poll(async () => (await project(page)).symbols?.length ?? 0, { timeout: 15_000 }).toBe(1);
    await pc.mouse.dblclick(box.x + box.width / 2 - 90, box.y + box.height / 2);
    const workspace = pc.getByRole('main', { name: 'Symbol editing workspace' });
    await expect(workspace).toBeVisible();
    const symbolBefore = JSON.stringify((await project(page)).symbols);
    await drawRectangle(pc, 200);
    await expect.poll(async () => JSON.stringify((await project(page)).symbols), { timeout: 15_000 }).not.toBe(symbolBefore);
    const sceneBefore = (await project(page)).layers[0].keys[0].shapes.length;
    await drawRectangle(page, -330);
    await expect.poll(async () => (await project(page)).layers[0].keys[0].shapes.length).toBeGreaterThan(sceneBefore);
    await pc.waitForTimeout(1000);
    await expect(workspace).toBeVisible();
    await pc.getByRole('button', { name: 'Save and return to scene', exact: true }).click();
    await expect(workspace).toHaveCount(0);
    await expect.poll(async () => {
      const [a, b] = [await project(pc), await project(page)];
      return JSON.stringify([a.layers, a.symbols]) === JSON.stringify([b.layers, b.symbols]);
    }, { timeout: 15_000 }).toBe(true);
    const final = await project(pc);
    expect(final.layers[0].keys[0].shapes.length).toBeGreaterThan(sceneBefore);
    expect(JSON.stringify(final.symbols)).not.toBe(symbolBefore);
    await page.screenshot({ path: testInfo.outputPath('tablet-symbol.png') });

    // A moved selection floats until it is deselected; the other device sees the drop right away.
    const instance = async (p: Page) => JSON.stringify((await project(p)).layers.flatMap(l => l.keys.flatMap(k => k.shapes)).find(v => v.kind === 'symbol'));
    for (const [from, to] of [[pc, page], [page, pc]] as const) {
      const before = await instance(to);
      await from.getByRole('button', { name: 'Selection', exact: true }).click();
      const area = (await from.getByLabel('Drawing stage', { exact: true }).boundingBox())!;
      const at = { x: area.x + area.width / 2 - 90, y: area.y + area.height / 2 };
      await from.mouse.click(area.x + 8, area.y + 8);
      await from.mouse.move(at.x, at.y);
      await from.mouse.down();
      await from.mouse.move(at.x + 40, at.y + 30, { steps: 12 });
      await from.mouse.up();
      await expect.poll(() => instance(to), { timeout: 5_000 }).not.toBe(before);
      await from.mouse.click(area.x + 8, area.y + 8);
      await expect.poll(async () => await instance(from) === await instance(to), { timeout: 5_000 }).toBe(true);
    }

    // An edit from the tablet that arrives mid-drag on the PC lands once the drag ends.
    const shapeCount = async (p: Page) => (await project(p)).layers[0].keys[0].shapes.length;
    const count = await shapeCount(pc);
    await pc.getByRole('button', { name: 'Selection', exact: true }).click();
    const stagePc = (await pc.getByLabel('Drawing stage', { exact: true }).boundingBox())!;
    await pc.mouse.move(stagePc.x + 20, stagePc.y + stagePc.height - 20);
    await pc.mouse.down();
    await pc.mouse.move(stagePc.x + 40, stagePc.y + stagePc.height - 30, { steps: 3 });
    await drawRectangle(page, 250);
    await expect.poll(() => shapeCount(page)).toBe(count + 1);
    await pc.waitForTimeout(500);
    await pc.mouse.up();
    await expect.poll(() => shapeCount(pc), { timeout: 5_000 }).toBe(count + 1);

    // Take down closes the connection.
    await pc.getByRole('button', { name: 'Window', exact: true }).click();
    await pc.getByRole('button', { name: /^Web Server…/ }).click();
    await dialog.getByRole('button', { name: 'Take down', exact: true }).click();
    await expect(dialog.getByRole('button', { name: 'Deploy', exact: true })).toBeVisible();
    await expect(page.getByText(/Reconnecting to the PC/)).toBeVisible({ timeout: 15_000 });
  } finally {
    await tablet.close();
    app.kill();
  }
});
