import { test, expect, type Page } from '@playwright/test';
import { newProject, validateProject, type Point, type Project, type Vector } from '../../packages/document/src';
import { holdGeometry, pendingGeometry, releaseGeometry } from './held-worker';

const rect = (id: string, x: number, y: number, fill: string, width = 100): Vector => ({
  id, kind: 'rectangle', x, y, width, height: 80, rotation: 0, fill, stroke: '#000000', strokeWidth: 0, points: [],
});

async function setup(page: Page, mode: 'merge' | 'object', shapes: Vector[], cross = false) {
  const p = newProject();
  p.width = 400;
  p.height = 260;
  p.layers[0].drawingMode = mode;
  p.layers[0].keys[0].shapes = shapes;
  validateProject(p);
  await page.addInitScript(p => {
    if (sessionStorage.getItem('seeded')) return;
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project: p, folder: null, manifest: null }));
    sessionStorage.setItem('seeded', '1');
  }, p);
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await page.getByRole('combobox', { name: 'Zoom', exact: true }).selectOption('1');
  await page.getByRole('button', { name: 'Selection', exact: true }).click();
  if (cross) await page.getByLabel('Layers to select from', { exact: true }).selectOption('visible');
  const canvas = page.getByLabel('Drawing stage', { exact: true });
  const screen = async (q: Point) => {
    const b = (await canvas.boundingBox())!;
    return { x: b.x + b.width / 2 + q.x - 200, y: b.y + b.height / 2 + q.y - 130 };
  };
  const read = () => page.evaluate(() => JSON.parse(
    (document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Control', bubbles: true })),
    localStorage.getItem('splash-recovery-v1'))!).project as Project);
  const drag = async (a: Point, b: Point) => {
    const x = await screen(a), y = await screen(b);
    await page.mouse.move(x.x, x.y);
    await page.mouse.down();
    await page.mouse.move(y.x, y.y, { steps: 5 });
    await page.mouse.up();
  };
  const click = async (q: Point) => {
    const x = await screen(q);
    await page.mouse.click(x.x, x.y);
  };
  return { canvas, read, drag, click };
}

const settled = (page: Page) => expect(page.locator('main.editor')).not.toHaveAttribute('inert', '');

// Dropping the moved red fill onto the blue one cuts the blue fill into new pieces. A click on the
// blue fill while that drop settles must stay selected as what is left of it.
for (const cross of [false, true])
  test(`Merge: paint clicked while a moved selection settles onto it stays selected (${cross ? 'visible layers' : 'active layer'})`, async ({ page }) => {
    await holdGeometry(page);
    const f = await setup(page, 'merge', [rect('moved', 40, 60, '#ff0000'), rect('next', 220, 60, '#0000ff')], cross);
    await f.drag({ x: 60, y: 100 }, { x: 160, y: 100 });
    await expect(page.getByLabel('Shape X', { exact: true })).toHaveCount(1);
    expect(await pendingGeometry(page)).toBe(0);
    await f.click({ x: 300, y: 100 });
    await expect.poll(() => pendingGeometry(page)).toBeGreaterThan(0);
    await releaseGeometry(page);
    await settled(page);
    await expect.poll(async () => (await f.read()).layers[0].keys[0].shapes.some(s => s.id === 'next')).toBe(false);
    expect((await f.read()).layers[0].keys[0].shapes.some(s => s.fill === '#0000ff')).toBe(true);
    await expect(page.getByLabel('Shape X', { exact: true })).toHaveCount(1);
    // The selection is the blue paint that is left: Delete removes it and keeps the red paint.
    await f.canvas.focus();
    await page.keyboard.press('Delete');
    await expect.poll(async () => {
      // Visible-layers deletes run in the held worker too.
      await releaseGeometry(page);
      return (await f.read()).layers[0].keys[0].shapes.map(s => s.fill).sort();
    }).toEqual(['#ff0000']);
  });

// With Visible unlocked layers, settling the drop starts a new Undo step. A selection of paint the
// drop never touched must survive it too.
test('Visible layers: an untouched object clicked after a move stays selected once the drop settles', async ({ page }) => {
  const f = await setup(page, 'merge', [rect('moved', 40, 60, '#ff0000', 60), rect('next', 260, 60, '#0000ff', 60)], true);
  await f.drag({ x: 60, y: 100 }, { x: 140, y: 100 });
  await expect(page.getByText('1 cross-layer members selected', { exact: true })).toBeVisible();
  await f.click({ x: 290, y: 100 });
  await settled(page);
  await expect.poll(async () => (await f.read()).layers[0].keys[0].shapes.find(s => s.id === 'moved')?.x).toBe(120);
  await expect(page.getByText('1 cross-layer members selected', { exact: true })).toBeVisible();
  await f.canvas.focus();
  await page.keyboard.press('Delete');
  await expect.poll(async () => (await f.read()).layers[0].keys[0].shapes.map(s => s.id)).toEqual(['moved']);
});

test('Object: selecting another object after a move keeps it selected', async ({ page }) => {
  const f = await setup(page, 'object', [rect('moved', 40, 60, '#ff0000'), rect('next', 220, 60, '#0000ff')]);
  await f.drag({ x: 60, y: 100 }, { x: 160, y: 100 });
  await settled(page);
  await f.click({ x: 300, y: 100 });
  await settled(page);
  await expect(page.getByLabel('Shape X', { exact: true })).toHaveValue('220');
});
