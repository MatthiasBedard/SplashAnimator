import { expect, test, type Page } from '@playwright/test';
import { newProject, type Point, type Project, type Vector } from '../../packages/document/src';
import { mapPoint, matrix } from '../../packages/geometry/src/affine';

// A horizontal line y=100 (x 50..350) crossing a vertical line x=200 (y 20..280).
function artwork(): Project {
  const project = newProject();
  project.width = 400;
  project.height = 300;
  project.layers[0].drawingMode = 'object';
  const base = { rotation: 0, fill: '#000000', stroke: '#000000', strokeWidth: 2, fillEnabled: false };
  project.layers[0].keys[0].shapes = [
    { ...base, id: 'across', kind: 'line', x: 50, y: 100, width: 300, height: 0,
      points: [{ x: 0, y: 0 }, { x: 300, y: 0 }] },
    { ...base, id: 'down', kind: 'line', x: 200, y: 20, width: 0, height: 260,
      points: [{ x: 0, y: 0 }, { x: 0, y: 260 }] },
  ] as Vector[];
  return project;
}

async function open(page: Page, tool: 'Line' | 'Pencil' | 'Pen' | 'Selection' | 'Subselection', project = artwork()) {
  await page.addInitScript(p => localStorage.setItem('splash-recovery-v1',
    JSON.stringify({ project: p, folder: null, manifest: null })), project);
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await page.getByRole('combobox', { name: 'Zoom', exact: true }).selectOption('1');
  await page.getByRole('button', { name: tool, exact: true }).click();
  const snap = page.getByLabel('Snap drawing to artwork', { exact: true });
  await expect(snap).not.toBeChecked();
  await snap.check();
  const stage = page.getByLabel('Drawing stage', { exact: true }), box = (await stage.boundingBox())!;
  const origin = { x: box.x + box.width / 2 - 200, y: box.y + box.height / 2 - 150 };
  const at = (x: number, y: number) => ({ x: origin.x + x, y: origin.y + y });
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  const shapes = async () => (await read()).layers[0].keys[0].shapes;
  const drag = async (from: Point, to: Point, alt = false) => {
    const a = at(from.x, from.y), b = at(to.x, to.y);
    if (alt) await page.keyboard.down('Alt');
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps: 12 });
    await page.mouse.up();
    if (alt) await page.keyboard.up('Alt');
  };
  return { stage, at, read, shapes, drag };
}

const ends = (shape: Vector) => {
  const nodes = shape.nodes ?? shape.points;
  return [mapPoint(matrix(shape), nodes[0]), mapPoint(matrix(shape), nodes.at(-1)!)];
};
const expectPoint = (actual: Point, x: number, y: number, digits = 6) => {
  expect(actual.x).toBeCloseTo(x, digits);
  expect(actual.y).toBeCloseTo(y, digits);
};

test('Line ends snap to anchors, crossings and lines; Alt bypasses', async ({ page }) => {
  const { shapes, drag } = await open(page, 'Line');
  await drag({ x: 100, y: 200 }, { x: 353, y: 103 });
  await expect.poll(async () => (await shapes()).length).toBe(3);
  const [start, first] = ends((await shapes())[2]);
  expectPoint(start, 100, 200);
  expectPoint(first, 350, 100);

  await drag({ x: 300, y: 250 }, { x: 203, y: 104 });
  await expect.poll(async () => (await shapes()).length).toBe(4);
  let [, end] = ends((await shapes())[3]);
  expectPoint(end, 200, 100);

  await drag({ x: 120, y: 250 }, { x: 150, y: 104 });
  await expect.poll(async () => (await shapes()).length).toBe(5);
  [, end] = ends((await shapes())[4]);
  expectPoint(end, 150, 100);

  await drag({ x: 120, y: 260 }, { x: 203, y: 103 }, true);
  await expect.poll(async () => (await shapes()).length).toBe(6);
  [, end] = ends((await shapes())[5]);
  expectPoint(end, 203, 103, 1);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('Pencil start and end join existing lines exactly; Alt bypasses', async ({ page }) => {
  const { shapes, drag } = await open(page, 'Pencil');
  await page.getByLabel('Separate Pencil objects', { exact: true }).check();
  await drag({ x: 100, y: 104 }, { x: 196, y: 230 });
  await expect.poll(async () => (await shapes()).length).toBe(3);
  const [start, end] = ends((await shapes())[2]);
  expectPoint(start, 100, 100);
  expectPoint(end, 200, 230);

  await drag({ x: 110, y: 104 }, { x: 196, y: 240 }, true);
  await expect.poll(async () => (await shapes()).length).toBe(4);
  const [free, freeEnd] = ends((await shapes())[3]);
  expectPoint(free, 110, 104, 1);
  expectPoint(freeEnd, 196, 240, 1);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('Pen anchors snap to straight-line crossings and onto lines', async ({ page }) => {
  const { stage, at, shapes } = await open(page, 'Pen');
  const click = async (x: number, y: number) => { const p = at(x, y); await page.mouse.click(p.x, p.y); };
  await click(203, 103);
  await click(304, 103);
  await stage.press('Enter');
  await expect.poll(async () => (await shapes()).length).toBe(3);
  const [start, end] = ends((await shapes())[2]);
  expectPoint(start, 200, 100);
  expectPoint(end, 304, 100);
});

test('Snap distance threshold is adjustable from the tool options and persists', async ({ page }) => {
  const { shapes, drag } = await open(page, 'Line');
  const distance = page.getByLabel('Drawing snap distance', { exact: true });
  await expect(distance).toHaveValue('6');
  await distance.fill('2');
  await distance.press('Tab');
  await drag({ x: 100, y: 220 }, { x: 150, y: 105 });
  await expect.poll(async () => (await shapes()).length).toBe(3);
  expectPoint(ends((await shapes())[2])[1], 150, 105, 1);

  await distance.fill('10');
  await distance.press('Tab');
  // Start clear of the previous line's selection handles.
  await drag({ x: 300, y: 240 }, { x: 250, y: 108 });
  await expect.poll(async () => (await shapes()).length).toBe(4);
  expectPoint(ends((await shapes())[3])[1], 250, 100);

  await distance.fill('500');
  await distance.press('Tab');
  await expect(distance).toHaveValue('32');
  await expect(page.getByLabel('Drawing snap distance slider', { exact: true })).toHaveValue('32');
  await page.reload();
  await page.getByRole('button', { name: 'Line', exact: true }).click();
  await expect(page.getByLabel('Drawing snap distance', { exact: true })).toHaveValue('32');
  await expect(page.getByLabel('Snap drawing to artwork', { exact: true })).toBeChecked();
});

test('Selection moves snap the grabbed point onto lines and any point onto anchors; Alt bypasses', async ({ page }) => {
  const project = artwork();
  const base = { rotation: 0, fill: '#3366ff', stroke: '#000000', strokeWidth: 2, fillEnabled: false };
  project.layers[0].keys[0].shapes.push(
    { ...base, id: 'grab', kind: 'line', x: 20, y: 200, width: 40, height: 0, points: [{ x: 0, y: 0 }, { x: 40, y: 0 }] },
    { ...base, id: 'middle', kind: 'line', x: 20, y: 250, width: 40, height: 0, points: [{ x: 0, y: 0 }, { x: 40, y: 0 }] },
    { ...base, id: 'box', kind: 'rectangle', x: 300, y: 200, width: 40, height: 20, strokeWidth: 0, fillEnabled: true, points: [] },
  );
  const { stage, at, shapes } = await open(page, 'Selection', project);
  const move = async (from: Point, to: Point, alt = false) => {
    const a = at(from.x, from.y), b = at(to.x, to.y);
    if (alt) await page.keyboard.down('Alt');
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps: 12 });
    await page.mouse.up();
    if (alt) await page.keyboard.up('Alt');
  };
  const shape = async (id: string) => (await shapes()).find(s => s.id === id)!;
  const before = await shapes();

  // Pressed on its left end: that end lands exactly on the horizontal line.
  await move({ x: 21, y: 200 }, { x: 101, y: 103 });
  await expect.poll(async () => (await shape('grab')).y).toBeCloseTo(100, 6);
  const [start, grabbedEnd] = ends(await shape('grab'));
  expectPoint(start, 100, 100);
  expectPoint(grabbedEnd, 140, 100);

  // Pressed in the middle: the right end lands on the crossing of the two lines.
  await move({ x: 40, y: 250 }, { x: 183, y: 103 });
  await expect.poll(async () => (await shape('middle')).y).toBeCloseTo(100, 6);
  const [, end] = ends(await shape('middle'));
  expectPoint(end, 200, 100);

  // A fill's corner lands on the end anchor of the horizontal line.
  await move({ x: 301, y: 201 }, { x: 353, y: 104 });
  await expect.poll(async () => (await shape('box')).x).toBeCloseTo(350, 6);
  expect((await shape('box')).y).toBeCloseTo(100, 6);

  await stage.press('Control+z');
  await expect.poll(async () => (await shape('box')).x).toBe(300);
  await move({ x: 301, y: 201 }, { x: 353, y: 104 }, true);
  await expect.poll(async () => (await shape('box')).x).toBeCloseTo(352, 0);
  expect((await shape('box')).y).toBeCloseTo(103, 0);
  for (const id of ['across', 'down']) expect(await shape(id)).toEqual(before.find(s => s.id === id));
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('Subselection and Selection show the shared snapping controls', async ({ page }) => {
  await open(page, 'Subselection');
  await expect(page.getByLabel('Drawing snap distance', { exact: true })).toHaveValue('6');
  await page.getByLabel('Drawing snap distance', { exact: true }).fill('12');
  await page.getByLabel('Drawing snap distance', { exact: true }).press('Tab');
  await page.getByRole('button', { name: 'Selection', exact: true }).click();
  await expect(page.getByLabel('Snap drawing to artwork', { exact: true })).toBeChecked();
  await expect(page.getByLabel('Drawing snap distance', { exact: true })).toHaveValue('12');
});

test('Visible-layer selections snap onto artwork on other layers', async ({ page }) => {
  const project = artwork();
  const upper = structuredClone(project.layers[0]);
  upper.id = 'upper';
  upper.name = 'Upper';
  upper.keys[0].shapes = [{ id: 'piece', kind: 'line', x: 20, y: 200, width: 40, height: 0, rotation: 0,
    fill: '#000000', stroke: '#ff0000', strokeWidth: 2, fillEnabled: false,
    points: [{ x: 0, y: 0 }, { x: 40, y: 0 }] }];
  project.layers.push(upper);
  const { at, read } = await open(page, 'Selection', project);
  await page.getByLabel('Selection layers', { exact: true }).selectOption('visible');
  const piece = async () => (await read()).layers.find(l => l.id === 'upper')!.keys[0].shapes[0];
  const a = at(21, 200), b = at(101, 103);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 12 });
  await page.mouse.up();
  await expect.poll(async () => (await piece()).y).toBeCloseTo(100, 6);
  const [start, end] = ends(await piece());
  expectPoint(start, 100, 100);
  expectPoint(end, 140, 100);
  await expect(page.getByRole('alert')).toHaveCount(0);
});
