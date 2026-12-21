import { expect, test, type Page } from '@playwright/test';
import { symbolStageSimplifyFixture } from '../symbol-stage-simplify-fixture';
import type { Project } from '../../packages/document/src';
import type { prepareSmoothSelection } from '../../packages/geometry/src/smooth-selection';
import { holdGeometry, pendingGeometry, releaseGeometry } from './held-worker';
import { bundleForPage } from './page-bundle';
const issues = new WeakMap<Page, string[]>();
test.afterEach(async ({ page }) => expect(issues.get(page) ?? []).toEqual([]));
test('shared nested single-frame Button Simplify can cancel and retry before saving', async ({ page }) => {
  const errors: string[] = [];
  issues.set(page, errors);
  page.on('pageerror', error => errors.push(String(error)));
  const project = symbolStageSimplifyFixture(true).input.project;
  const button = project.symbols![0];
  button.buttonStates = { up: 0, over: 0, down: 0, hit: 0 };
  const expected = structuredClone(project);
  await holdGeometry(page);
  await page.addInitScript(p => localStorage.setItem('splash-recovery-v1', JSON.stringify({ project: p, folder: null, manifest: null })), project);
  await page.goto('/');
  // Work the expected result out in the browser that runs the app's worker: rounding there can
  // remove one vertex more or fewer than Node does for this artwork.
  await page.addScriptTag({ content: await bundleForPage({ 'packages/geometry/src/smooth-selection.ts': ['prepareSmoothSelection'] }) });
  const reduced = await page.evaluate(shapes => (window as unknown as { prepareSmoothSelection: typeof prepareSmoothSelection })
    .prepareSmoothSelection(shapes, { selected: shapes.map(shape => shape.id), simplify: true }), button.shapes);
  expect(reduced.removed).toBeGreaterThan(0);
  expected.symbols![0].shapes = reduced.artwork;
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await page.getByRole('combobox', { name: 'Zoom', exact: true }).selectOption('1');
  const stage = page.getByLabel('Drawing stage', { exact: true });
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  const edit = page.getByRole('button', { name: 'Edit symbol in stage context', exact: true });
  for (const name of ['Stage parent', button.name]) {
    await stage.press('Control+a');
    await edit.click();
    await expect(page.getByRole('navigation', { name: 'Symbol edit breadcrumbs' })).toContainText(name);
  }
  const pixels = () => stage.evaluate((canvas: HTMLCanvasElement) => {
    const c = canvas.getContext('2d')!, d = c.getImageData(0, 0, canvas.width, canvas.height).data;
    const scale = canvas.width / canvas.getBoundingClientRect().width;
    let red = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] > 160 && d[i + 1] < 90 && d[i + 2] < 90) red++;
    return { red, reference: Array.from(c.getImageData(Math.floor(canvas.width / 2 + 210 * scale), Math.floor(canvas.height / 2 + 95 * scale), 1, 1).data) };
  });
  await stage.press('Control+a');
  const simplify = page.getByRole('button', { name: 'Simplify selected artwork', exact: true });
  await expect(simplify).toBeEnabled();
  await expect.poll(async () => (await pixels()).red).toBeGreaterThan(200);
  const before = await pixels();
  expect(before.reference).toEqual([178, 178, 255, 255]);
  await simplify.click();
  await expect.poll(() => pendingGeometry(page)).toBe(1);
  await page.getByRole('button', { name: 'Cancel simplification', exact: true }).click();
  expect(await read()).toEqual(project);
  await expect.poll(pixels).toEqual(before);
  await simplify.click();
  await expect.poll(() => pendingGeometry(page)).toBe(2);
  await stage.press('Escape');
  await expect(simplify).toBeEnabled();
  await simplify.click();
  await expect.poll(() => pendingGeometry(page)).toBe(3);
  await releaseGeometry(page);
  await expect(page.getByText(`Removed ${reduced.removed} vertices from selection`, { exact: true })).toBeVisible();
  expect(await read()).toEqual(project);
  await expect.poll(async () => (await pixels()).red).not.toBe(before.red);
  const after = await pixels();
  expect(after.reference).toEqual(before.reference);
  await stage.press('Control+z');
  await stage.press('Control+a');
  await expect.poll(pixels).toEqual(before);
  await stage.press('Control+Shift+z');
  await stage.press('Control+a');
  await expect.poll(pixels).toEqual(after);
  await page.getByRole('button', { name: 'Save and return to scene', exact: true }).click();
  await expect.poll(read).toEqual(expected);
  await stage.press('Control+z');
  await expect.poll(read).toEqual(project);
});
