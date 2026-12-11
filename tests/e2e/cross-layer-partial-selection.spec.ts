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
  const canvas = page.getByLabel('Drawing stage', { exact: true });
  // A reloaded editor sizes its stage a moment after the project opens. Measure it once it is settled.
  let box = (await canvas.boundingBox())!;
  await expect.poll(async () => {
    const before = box;
    await page.waitForTimeout(100);
    box = (await canvas.boundingBox())!;
    return box.y === before.y && box.height === before.height;
  }).toBe(true);
  const at = (x: number, y: number) => [box.x + box.width / 2 - 200 + x, box.y + box.height / 2 - 140 + y] as const;
  const read = () => page.evaluate(() =>
    (JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project).layers.map(l => l.keys[0].shapes));
  await page.getByRole('button', { name: 'Selection', exact: true }).click();
  await page.getByLabel('Layers to select from', { exact: true }).selectOption('visible');
  return { canvas, at, read };
}
// World bounds of each fill on a layer, rounded and sorted.
const boxes = (shapes: Vector[]) => shapes.map(s => {
  const points = s.contours?.flat().map(p => worldPoint(s, p)) ?? [{ x: s.x, y: s.y }, { x: s.x + s.width, y: s.y + s.height }];
  const xs = points.map(p => p.x), ys = points.map(p => p.y);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].map(Math.round);
}).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
const across = (page: Page, count: number) => page.getByText(`${count} cross-layer members selected`, { exact: true });
async function marquee(page: Page, f: Awaited<ReturnType<typeof open>>, a: [number, number], b: [number, number]) {
  await page.mouse.move(...f.at(...a));
  await page.mouse.down();
  await page.mouse.move(...f.at(...b), { steps: 6 });
  await page.mouse.up();
}

// A marquee across visible layers selects the part of each Merge Drawing fill it covers, and
// the pieces move, cut on deselection and come back with one Undo, as on the active layer.
test('a marquee selects part of Merge Drawing paint on each visible layer and moves it', async ({ page }) => {
  const p = twoLayers(), f = await open(page, p);
  await marquee(page, f, [20, 20], [80, 260]);
  await expect(across(page, 2)).toBeVisible();
  await expect(page.getByText('Paint selected across layers.', { exact: true })).toBeVisible();
  await page.mouse.move(...f.at(50, 80));
  await page.mouse.down();
  await page.mouse.move(...f.at(250, 80), { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await f.read()).map(boxes)).toEqual([
    [[80, 40, 120, 120], [240, 40, 280, 120]],
    [[80, 160, 140, 240], [260, 160, 280, 240]],
  ]);
  await page.mouse.click(...f.at(380, 20));
  await expect(across(page, 0)).toBeVisible();
  await expect(page.locator('main.editor')).not.toHaveAttribute('inert', '');
  await page.waitForTimeout(500);
  expect((await f.read()).map(boxes)).toEqual([
    [[80, 40, 120, 120], [240, 40, 280, 120]],
    [[80, 160, 140, 240], [260, 160, 280, 240]],
  ]);
  await f.canvas.press('Control+z');
  await expect.poll(f.read).toEqual(p.layers.map(l => l.keys[0].shapes));
});

test('a lasso selects part of Merge Drawing paint across layers and Delete removes only that part', async ({ page }) => {
  const p = twoLayers(), f = await open(page, p);
  await page.getByLabel('Selection drag gesture', { exact: true }).selectOption('lasso');
  await page.mouse.move(...f.at(20, 20));
  await page.mouse.down();
  for (const [x, y] of [[50, 20], [80, 20], [80, 140], [80, 260], [50, 260], [20, 260], [20, 140]] as const)
    await page.mouse.move(...f.at(x, y), { steps: 3 });
  await page.mouse.up();
  await expect(across(page, 2)).toBeVisible();
  await f.canvas.press('Delete');
  await expect.poll(async () => (await f.read()).map(boxes)).toEqual([[[80, 40, 120, 120]], [[80, 160, 140, 240]]]);
  await f.canvas.press('Control+z');
  await expect.poll(f.read).toEqual(p.layers.map(l => l.keys[0].shapes));
});

// Deselecting before any edit leaves the drawing exactly as it was, and clicking unselected
// paint selects the complete original fill.
test('an unused partial selection restores the original drawing', async ({ page }) => {
  const p = twoLayers(), f = await open(page, p);
  await marquee(page, f, [20, 20], [80, 260]);
  await expect(across(page, 2)).toBeVisible();
  await page.mouse.click(...f.at(100, 80));
  await expect(across(page, 1)).toBeVisible();
  await f.canvas.press('Delete');
  await expect.poll(f.read).toEqual([[], p.layers[1].keys[0].shapes]);
  await f.canvas.press('Control+z');
  await expect.poll(f.read).toEqual(p.layers.map(l => l.keys[0].shapes));
  await marquee(page, f, [20, 20], [80, 260]);
  await expect(across(page, 2)).toBeVisible();
  await page.mouse.click(...f.at(380, 20));
  await expect(across(page, 0)).toBeVisible();
  // A whole-object Delete now removes complete fills, proving the split was undone.
  await page.getByRole('button', { name: 'Select all visible artwork', exact: true }).click();
  await expect(across(page, 2)).toBeVisible();
});

// Shift adds another region to a partial selection, as on the active layer.
test('Shift-marquee adds paint to a partial selection across layers', async ({ page }) => {
  const p = twoLayers(), f = await open(page, p);
  await marquee(page, f, [20, 20], [60, 260]);
  await expect(across(page, 1)).toBeVisible();
  await page.keyboard.down('Shift');
  await marquee(page, f, [100, 20], [160, 260]);
  await page.keyboard.up('Shift');
  await expect(across(page, 3)).toBeVisible();
  await f.canvas.press('Delete');
  await expect.poll(async () => (await f.read()).map(boxes)).toEqual([[[60, 40, 100, 120]], [[60, 160, 100, 240]]]);
});

// The same partial selection and edit give the same drawing in both Selection layers modes.
for (const edit of ['move', 'scale'] as const)
  test(`a partial ${edit} matches the active layer`, async ({ page }) => {
    const p = twoLayers();
    p.layers = [p.layers[0]];
    const results: Buffer[] = [];
    let initial: Buffer | undefined;
    for (const cross of [false, true]) {
      const f = await open(page, p);
      if (!cross) await page.getByLabel('Layers to select from', { exact: true }).selectOption('active');
      const [x, y] = f.at(0, 0);
      initial ??= await page.screenshot({ clip: { x, y, width: 400, height: 280 } });
      await marquee(page, f, [20, 20], [80, 140]);
      if (cross) await expect(across(page, 1)).toBeVisible();
      else await expect(page.getByText('Paint region ready: copy, cut or move.', { exact: true })).toBeVisible();
      const [from, to]: [number, number][] = edit === 'move' ? [[50, 65], [50, 185]] : [[80, 120], [100, 160]];
      await page.mouse.move(...f.at(from[0], from[1]));
      await page.mouse.down();
      await page.mouse.move(...f.at(to[0], to[1]), { steps: 8 });
      await page.mouse.up();
      await expect(page.locator('main.editor')).not.toHaveAttribute('inert', '');
      await page.waitForTimeout(400);
      await page.mouse.click(...f.at(380, 20));
      await expect(page.locator('main.editor')).not.toHaveAttribute('inert', '');
      await page.waitForTimeout(600);
      results.push(await page.screenshot({ clip: { x, y, width: 400, height: 280 } }));
      await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
    }
    expect(results[0].equals(initial!)).toBe(false);
    expect(results[1].equals(results[0])).toBe(true);
  });

// A partial selection shows the same dashed paint border and cage in both Selection
// layers modes, and the unedited split shows no seam.
for (const lasso of [true, false])
test(`a partial ${lasso ? 'lasso' : 'marquee'} selection looks the same in both Selection layers modes`, async ({ page }) => {
  const p = twoLayers();
  p.layers = [p.layers[0]];
  const shots: Buffer[] = [];
  let unselected: Buffer | undefined;
  for (const cross of [false, true]) {
    const f = await open(page, p);
    if (!cross) await page.getByLabel('Layers to select from', { exact: true }).selectOption('active');
    if (lasso) await page.getByLabel('Selection drag gesture', { exact: true }).selectOption('lasso');
    const [x, y] = f.at(0, 0), clip = { x, y, width: 400, height: 280 };
    unselected ??= await page.screenshot({ clip });
    await page.mouse.move(...f.at(20, 20));
    await page.mouse.down();
    for (const [px, py] of lasso ? [[60, 20], [100, 20], [140, 20], [100, 140], [60, 260], [20, 260], [20, 140]] as const : [[100, 100]] as const)
      await page.mouse.move(...f.at(px, py), { steps: 3 });
    await page.mouse.up();
    if (cross) await expect(across(page, 1)).toBeVisible();
    else await expect(page.getByText('Paint region ready: copy, cut or move.', { exact: true })).toBeVisible();
    await page.mouse.move(...f.at(390, 270));
    await expect(page.locator('main.editor')).not.toHaveAttribute('inert', '');
    await page.waitForTimeout(400);
    shots.push(await page.screenshot({ clip }));
    await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
  }
  expect(shots[0].equals(unselected!)).toBe(false);
  expect(shots[1].equals(shots[0])).toBe(true);
});
