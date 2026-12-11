import { expect, test, type Page } from '@playwright/test';
import { newLayer, newProject, type Project, type Vector } from '../../packages/document/src';
import { worldPoint } from '../../packages/geometry/src';

const square = (id: string, x: number, y: number, fill: string): Vector => ({
  id, kind: 'rectangle', x, y, width: 80, height: 80, rotation: 0, fill, stroke: '#000000',
  strokeWidth: 0, points: [], drawingMode: 'merge',
});
function twoLayers() {
  const p = newProject();
  p.width = 400;
  p.height = 280;
  p.layers = [newLayer('Top'), newLayer('Bottom')];
  p.layers.forEach((layer, i) => { layer.id = 'l' + i; layer.drawingMode = 'merge'; });
  p.layers[0].keys = [{ frame: 0, shapes: [square('a', 40, 40, '#ff0000')] }];
  p.layers[1].keys = [{ frame: 0, shapes: [square('b', 60, 160, '#0000ff')] }];
  return p;
}
async function open(page: Page, project: Project) {
  await page.addInitScript(p => {
    if (sessionStorage.getItem('seeded')) return;
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project: p, folder: null, manifest: null }));
    sessionStorage.setItem('seeded', '1');
  }, project);
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await page.getByRole('combobox', { name: 'Zoom', exact: true }).selectOption('1');
  const canvas = page.getByLabel('Drawing stage', { exact: true }), box = (await canvas.boundingBox())!;
  const at = (x: number, y: number) => [box.x + box.width / 2 - 200 + x, box.y + box.height / 2 - 140 + y] as const;
  const read = () => page.evaluate(() =>
    (JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project).layers.map(l => l.keys[0].shapes));
  await page.getByRole('button', { name: 'Selection', exact: true }).click();
  return { canvas, at, read };
}
// World bounds of each fill on a layer, rounded and sorted.
const boxes = (shapes: Vector[]) => shapes.map(s => {
  const points = s.contours?.flat().map(p => worldPoint(s, p)) ?? [{ x: s.x, y: s.y }, { x: s.x + s.width, y: s.y + s.height }];
  const xs = points.map(p => p.x), ys = points.map(p => p.y);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].map(Math.round);
}).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
const across = (page: Page, count: number) => page.getByText(`${count} cross-layer members selected`, { exact: true });

const onLayer = (page: Page, count: number) => page.getByText(`${count} selected on layer`, { exact: true });
type Opened = Awaited<ReturnType<typeof open>>;
async function polygon(page: Page, f: Opened, corners: [number, number][], finish: 'first' | 'double' | 'enter') {
  for (const corner of corners) await page.mouse.click(...f.at(...corner));
  if (finish === 'first') await page.mouse.click(...f.at(...corners[0]));
  else if (finish === 'double') await page.mouse.dblclick(...f.at(...corners.at(-1)!));
  else await page.keyboard.press('Enter');
}
async function choose(page: Page, layers: 'active' | 'visible') {
  await page.getByLabel('Layers to select from', { exact: true }).selectOption(layers);
  await page.getByLabel('Selection drag gesture', { exact: true }).selectOption('polygon');
}
const leftStrip: [number, number][] = [[20, 20], [80, 20], [80, 260], [20, 260]];

// A Polygon selection is placed click by click and selects like the Lasso: part of Merge
// Drawing paint on each visible layer, then the shared move, cut on deselection and Undo.
for (const finish of ['first', 'double', 'enter'] as const)
  test(`a polygon across visible layers selects partial paint and finishes on ${finish}`, async ({ page }) => {
    const p = twoLayers(), f = await open(page, p);
    await choose(page, 'visible');
    await polygon(page, f, leftStrip, finish);
    await expect(across(page, 2)).toBeVisible();
    await f.canvas.press('Delete');
    await expect.poll(async () => (await f.read()).map(boxes)).toEqual([[[80, 40, 120, 120]], [[80, 160, 140, 240]]]);
    await f.canvas.press('Control+z');
    await expect.poll(f.read).toEqual(p.layers.map(l => l.keys[0].shapes));
  });

test('a polygon on the active Merge Drawing layer selects a paint region that moves', async ({ page }) => {
  const p = twoLayers(), f = await open(page, p);
  await choose(page, 'active');
  await polygon(page, f, [[20, 20], [80, 20], [80, 140], [20, 140]], 'double');
  await expect(page.getByText('Paint region ready: copy, cut or move.', { exact: true })).toBeVisible();
  await f.canvas.press('Delete');
  await expect.poll(async () => (await f.read()).map(boxes)).toEqual([[[80, 40, 120, 120]], [[60, 160, 140, 240]]]);
});

// Corners placed over artwork or the existing selection's cage do not pick or transform it.
test('polygon corners over artwork and the cage only shape the outline', async ({ page }) => {
  const p = twoLayers();
  p.layers.forEach(l => { l.drawingMode = 'object'; l.keys[0].shapes.forEach(s => s.drawingMode = 'object'); });
  const f = await open(page, p);
  await choose(page, 'active');
  await page.getByLabel('Selection drag gesture', { exact: true }).selectOption('box');
  await page.mouse.click(...f.at(80, 80));
  await expect(onLayer(page, 1)).toBeVisible();
  await page.getByLabel('Selection drag gesture', { exact: true }).selectOption('polygon');
  // The first corner starts from empty space; later corners land on the square and its cage.
  await polygon(page, f, [[20, 20], [120, 40], [120, 120], [40, 120], [20, 130]], 'first');
  await expect(onLayer(page, 1)).toBeVisible();
  expect(await f.read()).toEqual(p.layers.map(l => l.keys[0].shapes));
  // Backspace drops the last corner and Escape abandons the outline.
  await page.mouse.click(...f.at(200, 20));
  await page.mouse.click(...f.at(300, 20));
  await page.mouse.click(...f.at(380, 270));
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Finish polygon', exact: true })).toHaveCount(0);
  await expect(onLayer(page, 1)).toBeVisible();
});

test('a polygon around whole objects selects them in both Selection layers modes', async ({ page }) => {
  const p = twoLayers();
  p.layers.forEach(l => { l.drawingMode = 'object'; l.keys[0].shapes.forEach(s => s.drawingMode = 'object'); });
  const f = await open(page, p);
  await choose(page, 'active');
  await polygon(page, f, [[20, 20], [150, 20], [150, 150], [20, 150]], 'enter');
  await expect(onLayer(page, 1)).toBeVisible();
  await choose(page, 'visible');
  await polygon(page, f, [[20, 20], [380, 20], [380, 260], [20, 260]], 'double');
  await expect(across(page, 2)).toBeVisible();
  // Shift adds, as with the other gestures.
  await page.getByRole('button', { name: 'Clear cross-layer selection', exact: true }).click();
  await page.mouse.click(...f.at(80, 80));
  await expect(across(page, 1)).toBeVisible();
  await page.keyboard.down('Shift');
  await polygon(page, f, [[20, 140], [180, 140], [180, 270], [20, 270]], 'first');
  await page.keyboard.up('Shift');
  await expect(across(page, 2)).toBeVisible();
});

test('the Polygon gesture is remembered', async ({ page }) => {
  await open(page, twoLayers());
  await choose(page, 'active');
  await page.reload();
  const recover = page.getByRole('button', { name: 'Recover changes', exact: true });
  if (await recover.isVisible().catch(() => false)) await recover.click();
  await page.getByRole('button', { name: 'Selection', exact: true }).click();
  await expect(page.getByLabel('Selection drag gesture', { exact: true })).toHaveValue('polygon');
});
