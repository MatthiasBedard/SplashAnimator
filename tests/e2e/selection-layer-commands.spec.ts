import { expect, test, type Page } from '@playwright/test';
import { newLayer, newProject, type Project, type Vector } from '../../packages/document/src';
import { symbolInstance } from '../../packages/geometry/src/symbols';

async function open(page: Page, mode: 'active' | 'visible') {
  const project = newProject();
  project.width = 400;
  project.height = 300;
  const rectangle: Vector = {
    id: 'rect', kind: 'rectangle', x: 50, y: 70, width: 60, height: 50, rotation: 0,
    points: [], fill: '#ff0000', stroke: '#000000', strokeWidth: 0,
  };
  const symbol = { id: 'badge', name: 'Badge', width: 60, height: 50, shapes: [{ ...rectangle, x: 0, y: 0 }] };
  project.symbols = [symbol];
  project.layers[0].drawingMode = 'object';
  project.layers[0].keys[0].shapes = [rectangle];
  const top = newLayer('Symbols');
  top.drawingMode = 'object';
  top.keys[0].shapes = [{ ...symbolInstance(symbol, 235, 70), id: 'badge-instance' }];
  project.layers.push(top);
  await page.addInitScript(project => localStorage.setItem('splash-recovery-v1',
    JSON.stringify({ project, folder: null, manifest: null })), project);
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await page.getByRole('combobox', { name: 'Zoom', exact: true }).selectOption('1');
  const layers = page.getByLabel('Layers to select from', { exact: true });
  await layers.selectOption(mode);
  const stage = page.getByLabel('Drawing stage', { exact: true });
  const box = (await stage.boundingBox())!;
  const at = (x: number, y: number) => ({ x: box.width / 2 - 200 + x, y: box.height / 2 - 150 + y });
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  return { project, stage, at, read, layers };
}

test('drops Library symbols at the pointer on the active layer in Visible unlocked layers mode', async ({ page }) => {
  const f = await open(page, 'visible');
  const row = page.getByRole('option', { name: 'Library item Badge', exact: true });
  await row.dragTo(f.stage, { targetPosition: f.at(140, 180) });
  const readShapes = async () => (await f.read()).layers[0].keys[0].shapes;
  await expect.poll(readShapes).toEqual([f.project.layers[0].keys[0].shapes[0], expect.objectContaining({
    kind: 'symbol', symbolId: 'badge',
  })]);
  const [, placed] = await readShapes();
  expect(Math.abs(placed.x - 110)).toBeLessThanOrEqual(1);
  expect(Math.abs(placed.y - 155)).toBeLessThanOrEqual(1);
  await expect(f.layers).toHaveValue('visible');
  await f.stage.press('Delete');
  await expect.poll(readShapes).toEqual(f.project.layers[0].keys[0].shapes);
  await f.stage.press('Control+z');
  await expect.poll(async () => (await readShapes()).length).toBe(2);
});

test('double-click edits a symbol on another layer and restores Visible unlocked layers on return', async ({ page }) => {
  const f = await open(page, 'visible');
  await f.stage.dblclick({ position: f.at(255, 87) });
  const editor = page.getByRole('main', { name: 'Symbol editing workspace', exact: true });
  await expect(editor).toBeVisible({ timeout: 2500 });
  await expect(page.getByRole('navigation', { name: 'Symbol edit breadcrumbs' })).toContainText('Badge');
  await editor.getByRole('button', { name: 'Cancel symbol editing', exact: true }).click();
  await expect(f.layers).toHaveValue('visible');
  expect(await f.read()).toEqual(f.project);
});

test('right-click switches to the artwork under the pointer and offers matching selection commands across layers', async ({ page }) => {
  const f = await open(page, 'visible');
  await f.stage.click({ position: f.at(78, 90) });
  await f.stage.click({ button: 'right', position: f.at(255, 87) });
  const menu = page.getByRole('menu', { name: 'Editing actions' });
  for (const name of ['Free transform selection', 'Rotate and skew selection', 'Delete'])
    await expect(menu.getByRole('menuitem', { name, exact: true })).toBeEnabled({ timeout: 2500 });
  await expect(menu.getByRole('menuitem', { name: 'Ungroup selection', exact: true })).toBeDisabled();
  await menu.getByRole('menuitem', { name: 'Delete', exact: true }).click();
  await expect.poll(async () => (await f.read()).layers.map(layer => layer.keys[0].shapes.map(shape => shape.id)))
    .toEqual([['rect'], []]);
});
