import { expect, test, type Page } from '@playwright/test';
import { newLayer, newProject, type Project, type Vector } from '../../packages/document/src';

const square = (id: string, x: number, y: number, fill: string): Vector => ({
  id, kind: 'rectangle', x, y, width: 80, height: 80, rotation: 0, fill, stroke: '#000000',
  strokeWidth: 0, points: [], drawingMode: 'merge',
});
function twoLayers(merge = false) {
  const p = newProject();
  p.width = 400;
  p.height = 280;
  p.layers = [newLayer('Top'), newLayer('Bottom')];
  p.layers.forEach((layer, i) => { layer.id = 'l' + i; if (merge) layer.drawingMode = 'merge'; });
  p.layers[0].keys = [{ frame: 0, shapes: [square('a', 40, 40, '#ff0000')] }];
  p.layers[1].keys = [{ frame: 0, shapes: [square('b', 260, 160, '#0000ff')] }];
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
  const layers = page.getByLabel('Layers to select from', { exact: true });
  return { canvas, at, read, layers };
}
const onLayer = (page: Page, count: number) => page.getByText(`${count} selected on layer`, { exact: true });
const across = (page: Page, count: number) => page.getByText(`${count} cross-layer members selected`, { exact: true });

// Switching Selection layers modes keeps a selection that lies on one layer.
test('an active-layer selection stays selected in Visible unlocked layers mode', async ({ page }) => {
  const p = twoLayers(), f = await open(page, p);
  await page.mouse.click(...f.at(80, 80));
  await expect(onLayer(page, 1)).toBeVisible();
  await f.layers.selectOption('visible');
  await expect(across(page, 1)).toBeVisible();
  await f.canvas.press('Delete');
  await expect.poll(f.read).toEqual([[], p.layers[1].keys[0].shapes]);
});

test('a one-layer visible-layers selection stays selected on that layer in Active layer mode', async ({ page }) => {
  const p = twoLayers(), f = await open(page, p);
  await f.layers.selectOption('visible');
  await page.mouse.click(...f.at(300, 200));
  await expect(across(page, 1)).toBeVisible();
  await f.layers.selectOption('active');
  await expect(onLayer(page, 1)).toBeVisible();
  await expect(page.getByText('Layer Bottom.', { exact: false }).first()).toBeVisible();
  await f.canvas.press('Delete');
  await expect.poll(f.read).toEqual([p.layers[0].keys[0].shapes, []]);
  // A selection spanning two layers has no single layer to keep, so it clears.
  await f.layers.selectOption('visible');
  await page.getByRole('button', { name: 'Select all visible artwork', exact: true }).click();
  await expect(across(page, 1)).toBeVisible();
  await f.canvas.press('Control+z');
  await expect.poll(f.read).toEqual(p.layers.map(l => l.keys[0].shapes));
  await page.getByRole('button', { name: 'Select all visible artwork', exact: true }).click();
  await expect(across(page, 2)).toBeVisible();
  await f.layers.selectOption('active');
  await expect(onLayer(page, 0)).toBeVisible();
});

// A moved Merge Drawing selection keeps its held cut through the mode switch, and the cut runs
// on deselection with one Undo step.
for (const cross of [false, true])
  test(`a held Merge Drawing move survives switching ${cross ? 'to Active layer' : 'to Visible unlocked layers'}`, async ({ page }) => {
    const p = twoLayers(true);
    p.layers[0].keys[0].shapes.unshift(square('under', 120, 60, '#00ff00'));
    const f = await open(page, p);
    if (cross) await f.layers.selectOption('visible');
    await page.mouse.move(...f.at(60, 60));
    await page.mouse.down();
    await page.mouse.move(...f.at(110, 80), { steps: 6 });
    await page.mouse.up();
    await expect.poll(async () => (await f.read())[0].find(s => s.id === 'a')?.x).toBe(90);
    const placed = await f.read();
    await f.layers.selectOption(cross ? 'active' : 'visible');
    await expect(cross ? onLayer(page, 1) : across(page, 1)).toBeVisible();
    await page.waitForTimeout(300);
    expect(await f.read()).toEqual(placed);
    await page.mouse.click(...f.at(380, 20));
    await expect.poll(async () => (await f.read())[0].some(s => s.id === 'under')).toBe(false);
    await f.canvas.press('Control+z');
    await expect.poll(f.read).toEqual(p.layers.map(l => l.keys[0].shapes));
  });

// The Selection layers mode and Gesture stay as chosen across tools and reloads.
test('the Selection layers mode and Gesture are remembered', async ({ page }) => {
  const f = await open(page, twoLayers());
  const gesture = page.getByLabel('Selection drag gesture', { exact: true });
  await f.layers.selectOption('visible');
  await gesture.selectOption('lasso');
  await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
  await page.getByRole('button', { name: 'Selection', exact: true }).click();
  await expect(f.layers).toHaveValue('visible');
  await expect(gesture).toHaveValue('lasso');
  await page.reload();
  const recover = page.getByRole('button', { name: 'Recover changes', exact: true });
  if (await recover.isVisible().catch(() => false)) await recover.click();
  await page.getByRole('button', { name: 'Selection', exact: true }).click();
  await expect(f.layers).toHaveValue('visible');
  await expect(gesture).toHaveValue('lasso');
  await f.layers.selectOption('active');
  await gesture.selectOption('box');
  await page.reload();
  if (await recover.isVisible().catch(() => false)) await recover.click();
  await page.getByRole('button', { name: 'Selection', exact: true }).click();
  await expect(f.layers).toHaveValue('active');
  await expect(gesture).toHaveValue('box');
});
