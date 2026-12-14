import { expect, test, type Page } from '@playwright/test';
import { newLayer, newProject, type Project, type Vector } from '../../packages/document/src';

const square = (id: string, x: number, y: number, fill: string): Vector => ({
  id, kind: 'rectangle', x, y, width: 80, height: 80, rotation: 0, fill, stroke: '#000000',
  strokeWidth: 0, points: [], drawingMode: 'merge',
});
async function open(page: Page, project: Project, cross = false) {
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
  if (cross) await page.getByLabel('Layers to select from', { exact: true }).selectOption('visible');
  return { canvas, at, read };
}

// A rotated selection on Merge Drawing cuts what is beneath it only on deselection, in both
// Selection layers modes, and one Undo restores the original drawing.
for (const cross of [false, true])
  test(`rotating merged paint waits for deselection (${cross ? 'visible unlocked layers' : 'active layer'})`, async ({ page }) => {
    const p = newProject();
    p.width = 400;
    p.height = 280;
    p.layers = cross ? [newLayer('Other'), newLayer('Paint')] : [newLayer('Paint')];
    p.layers.forEach((layer, i) => { layer.id = 'l' + i; layer.drawingMode = 'merge'; });
    const paint = p.layers.at(-1)!;
    paint.keys = [{ frame: 0, shapes: [square('under', 140, 90, '#0000ff'), square('top', 100, 60, '#ff0000')] }];
    if (cross) p.layers[0].keys = [{ frame: 0, shapes: [square('other', 260, 160, '#00ff00')] }];
    const f = await open(page, p, cross);
    await page.mouse.click(...f.at(110, 70));
    // Rotate from just outside the top-right corner.
    await page.mouse.move(...f.at(188, 52));
    await page.mouse.down();
    await page.mouse.move(...f.at(200, 90), { steps: 6 });
    await page.mouse.up();
    await expect.poll(async () => (await f.read()).at(-1)!.find(s => s.id === 'top')?.transform).toBeTruthy();
    // Released, the rotated square sits above the blue one without cutting it.
    const placed = await f.read();
    expect(placed.at(-1)!.map(s => [s.id, s.kind])).toEqual([['under', 'rectangle'], ['top', 'rectangle']]);
    await page.mouse.click(...f.at(20, 260));
    await expect.poll(async () => (await f.read()).at(-1)!.some(s => s.id === 'under')).toBe(false);
    const settled = await f.read();
    expect(settled.at(-1)!.length).toBeGreaterThanOrEqual(2);
    if (cross) expect(settled[0]).toEqual(p.layers[0].keys[0].shapes);
    await f.canvas.press('Control+z');
    await expect.poll(async () => (await f.read()).at(-1)).toEqual(paint.keys[0].shapes);
  });

// A shape drawn on Merge Drawing keeps its fill and outline as separate artwork. Click selects
// the fill alone; double-click selects the fill with its outline.
test('a new filled and outlined shape selects its fill alone, and both on double-click', async ({ page }) => {
  const p = newProject();
  p.width = 400;
  p.height = 280;
  p.layers[0].drawingMode = 'merge';
  const f = await open(page, p);
  await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
  await page.mouse.move(...f.at(100, 80));
  await page.mouse.down();
  await page.mouse.move(...f.at(250, 200), { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await f.read())[0].length).toBe(2);
  const drawn = (await f.read())[0];
  expect(drawn.map(s => s.fillEnabled === false ? 'line' : s.strokeWidth ? 'fill and line' : 'fill').sort()).toEqual(['fill', 'line']);
  await page.getByRole('button', { name: 'Selection', exact: true }).click();
  await page.mouse.click(...f.at(175, 140));
  await expect(page.getByText('1 selected on layer', { exact: true })).toBeVisible();
  await f.canvas.press('Delete');
  await expect.poll(async () => (await f.read())[0].map(s => s.fillEnabled === false ? 'line' : 'fill')).toEqual(['line']);
  await f.canvas.press('Control+z');
  await expect.poll(async () => (await f.read())[0]).toEqual(drawn);
  // At the transform centre too: its pivot has not been moved, so the double-click is the fill's.
  await page.mouse.dblclick(...f.at(175, 140));
  await expect(page.getByText('2 selected on layer', { exact: true })).toBeVisible();
  await f.canvas.press('Delete');
  await expect.poll(async () => (await f.read())[0]).toEqual([]);
});

// Across visible unlocked layers, double-clicking a fill selects the lines touching it, and
// double-clicking a line selects the lines joined to it, as on the active layer.
test('double-click selects connected artwork across visible unlocked layers', async ({ page }) => {
  const p = newProject();
  p.width = 400;
  p.height = 280;
  p.layers = [newLayer('Other'), newLayer('Paint')];
  p.layers.forEach((layer, i) => { layer.id = 'l' + i; layer.drawingMode = 'merge'; });
  p.layers[0].keys = [{ frame: 0, shapes: [square('other', 300, 180, '#00ff00')] }];
  p.layers[1].keys = [{ frame: 0, shapes: [] }];
  const f = await open(page, p);
  await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
  await page.mouse.move(...f.at(100, 80));
  await page.mouse.down();
  await page.mouse.move(...f.at(250, 200), { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await f.read()).flat().length).toBe(3);
  const drawn = await f.read(), paint = drawn.findIndex(shapes => shapes.some(s => s.id !== 'other'));
  const other = 1 - paint, kept = drawn[paint].filter(s => s.id === 'other').length;
  await page.getByRole('button', { name: 'Selection', exact: true }).click();
  await page.getByLabel('Layers to select from', { exact: true }).selectOption('visible');
  await page.mouse.click(...f.at(175, 140));
  await expect(page.getByText('1 cross-layer members selected', { exact: true })).toBeVisible();
  await page.mouse.dblclick(...f.at(130, 110));
  await expect(page.getByText('Selected the paint and 1 touching line', { exact: true })).toBeVisible();
  await expect(page.getByText('2 cross-layer members selected', { exact: true })).toBeVisible();
  await f.canvas.press('Delete');
  await expect.poll(async () => (await f.read())[paint].length).toBe(kept);
  expect((await f.read())[other]).toEqual(drawn[other]);
  await f.canvas.press('Control+z');
  await expect.poll(f.read).toEqual(drawn);
  // A line double-click takes the joined outline but not the fill inside it.
  await page.mouse.click(...f.at(20, 260));
  await page.mouse.dblclick(...f.at(175, 80));
  await expect(page.getByText('Selected 1 connected lines', { exact: true })).toBeVisible();
  await expect(page.getByText('1 cross-layer members selected', { exact: true })).toBeVisible();
  await f.canvas.press('Delete');
  await expect.poll(async () => (await f.read())[paint].length).toBe(kept + 1);
  expect((await f.read())[paint].every(s => s.fillEnabled !== false)).toBe(true);
});
