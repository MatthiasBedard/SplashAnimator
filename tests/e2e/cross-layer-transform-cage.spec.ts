import { expect, test, type Page } from '@playwright/test';
import { newLayer, newProject, type Point, type Project, type Vector } from '../../packages/document/src';
import { framePoint, selectionTransformFrame } from '../../apps/editor/src/selection-transform';

// The same artwork, either on one layer or split across two layers.
const box: Vector = {
  id: 'box', kind: 'rectangle', x: 60, y: 60, width: 100, height: 60, rotation: 0,
  fill: '#ff0000', stroke: '#000000', strokeWidth: 0, points: [],
};
const line: Vector = {
  id: 'line', kind: 'path', x: 200, y: 80, width: 100, height: 60, rotation: 0, fill: '#000000',
  stroke: '#0000ff', strokeWidth: 4, fillEnabled: false, closed: false,
  points: [{ x: 0, y: 0 }, { x: 100, y: 60 }],
};
function project(split: boolean) {
  const p = newProject();
  p.width = 400;
  p.height = 280;
  p.layers = split ? [newLayer('Box'), newLayer('Line')] : [newLayer('Art')];
  p.layers.forEach((layer, i) => {
    layer.id = 'l' + i;
    layer.drawingMode = 'object';
    layer.keys = [{ frame: 0, shapes: split ? [[box, line][i]] : [box, line] }];
  });
  return p;
}
async function open(page: Page, split: boolean, rotateSkewFirst = false) {
  await page.goto('/');
  await page.evaluate(p => localStorage.setItem('splash-recovery-v1',
    JSON.stringify({ project: p, folder: null, manifest: null })), project(split));
  await page.reload();
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await page.getByRole('combobox', { name: 'Zoom', exact: true }).selectOption('1');
  await page.getByRole('button', { name: 'Selection', exact: true }).click();
  const canvas = page.getByLabel('Drawing stage', { exact: true });
  const at = async (p: Point) => {
    const b = (await canvas.boundingBox())!;
    return [b.x + b.width / 2 - 200 + p.x, b.y + b.height / 2 - 140 + p.y] as const;
  };
  const drag = async (a: Point, z: Point) => {
    await page.mouse.move(...await at(a));
    await page.mouse.down();
    await page.mouse.move(...await at(z), { steps: 6 });
    await page.mouse.up();
  };
  const read = () => page.evaluate(() =>
    (JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project).layers.flatMap(l => l.keys[0].shapes));
  // Marquee both objects from empty space.
  if (rotateSkewFirst) {
    await drag({ x: 20, y: 20 }, { x: 380, y: 260 });
    await page.getByLabel('Selection transform mode', { exact: true }).selectOption('rotate-skew');
  }
  if (split) await page.getByLabel('Layers to select from', { exact: true }).selectOption('visible');
  await drag({ x: 20, y: 20 }, { x: 380, y: 260 });
  if (split) await expect(page.getByText('2 cross-layer members selected', { exact: true })).toBeVisible();
  return { canvas, at, drag, read };
}
const frame = selectionTransformFrame([box, line])!;
const pivot = framePoint(frame, '');
const around = (p: Point, degrees: number) => {
  const r = degrees * Math.PI / 180, dx = p.x - pivot.x, dy = p.y - pivot.y;
  return { x: pivot.x + dx * Math.cos(r) - dy * Math.sin(r), y: pivot.y + dx * Math.sin(r) + dy * Math.cos(r) };
};
const se = framePoint(frame, 'se'), ne = framePoint(frame, 'ne'), sw = framePoint(frame, 'sw');
const outsideNe = { x: ne.x + 8, y: ne.y - 8 }, bottomEdge = { x: sw.x + (se.x - sw.x) / 4, y: se.y };
const gestures: [string, Point, Point][] = [
  ['scales from a corner handle', se, { x: se.x + 40, y: se.y + 20 }],
  ['rotates from outside a corner', outsideNe, around(outsideNe, 30)],
  ['skews from an edge', bottomEdge, { x: bottomEdge.x + 30, y: bottomEdge.y }],
];

for (const [name, from, to] of gestures)
  test(`a visible-layers selection ${name} exactly like the active layer`, async ({ page }) => {
    const active = await open(page, false);
    await active.drag(from, to);
    await expect.poll(async () => JSON.stringify(await active.read()) !== JSON.stringify([box, line])).toBe(true);
    const expected = await active.read();
    const cross = await open(page, true);
    await cross.drag(from, to);
    await expect.poll(async () => JSON.stringify(await cross.read()) !== JSON.stringify([box, line])).toBe(true);
    const shapes = await cross.read();
    for (const id of ['box', 'line']) {
      const a = expected.find(s => s.id === id)!, b = shapes.find(s => s.id === id)!;
      for (const field of ['x', 'y', 'strokeWidth'] as const) expect(b[field]).toBeCloseTo(a[field], 6);
      (b.transform ?? [1, 0, 0, 1]).forEach((n, i) => expect(n).toBeCloseTo((a.transform ?? [1, 0, 0, 1])[i], 6));
      b.points.forEach((p, i) => { expect(p.x).toBeCloseTo(a.points[i].x, 6); expect(p.y).toBeCloseTo(a.points[i].y, 6); });
    }
    // Scaling and skewing keep the line width, as on the active layer.
    expect(shapes.find(s => s.id === 'line')!.strokeWidth).toBe(4);
  });

test('a visible-layers selection defaults to free transform', async ({ page }) => {
  const active = await open(page, false);
  await active.drag(se, { x: se.x + 40, y: se.y + 20 });
  await expect.poll(async () => JSON.stringify(await active.read()) !== JSON.stringify([box, line])).toBe(true);
  const expected = await active.read();
  // Rotate and skew chosen on the active layer does not carry over.
  const cross = await open(page, true, true);
  await expect(page.getByLabel('Cross-layer transform mode', { exact: true })).toHaveCount(0);
  await cross.drag(se, { x: se.x + 40, y: se.y + 20 });
  await expect.poll(async () => JSON.stringify(await cross.read()) !== JSON.stringify([box, line])).toBe(true);
  const shapes = await cross.read();
  for (const id of ['box', 'line']) {
    const a = expected.find(s => s.id === id)!, b = shapes.find(s => s.id === id)!;
    for (const field of ['x', 'y'] as const) expect(b[field]).toBeCloseTo(a[field], 6);
    (b.transform ?? [1, 0, 0, 1]).forEach((n, i) => expect(n).toBeCloseTo((a.transform ?? [1, 0, 0, 1])[i], 6));
  }
});

test('the visible-layers context menu switches the cage to rotate and skew', async ({ page }) => {
  const active = await open(page, false, true);
  await active.drag(ne, around(ne, 30));
  await expect.poll(async () => (await active.read())[0].transform).toBeDefined();
  const expected = await active.read();

  const cross = await open(page, true);
  const [x, y] = await cross.at({ x: 90, y: 85 });
  await page.mouse.click(x, y, { button: 'right' });
  await page.getByRole('menuitem', { name: 'Rotate and skew selection', exact: true }).click();
  await cross.drag(ne, around(ne, 30));
  await expect.poll(async () => (await cross.read())[0].transform).toBeDefined();
  const actual = await cross.read();
  for (const [i, shape] of actual.entries()) {
    expect(shape.x).toBeCloseTo(expected[i].x, 6);
    expect(shape.y).toBeCloseTo(expected[i].y, 6);
    shape.transform!.forEach((value, axis) => expect(value).toBeCloseTo(expected[i].transform![axis], 6));
  }
});

test('visible-layers selection offers marquee and lasso, and pressing on artwork selects and moves it', async ({ page }) => {
  const cross = await open(page, true);
  const gesture = page.getByLabel('Selection drag gesture', { exact: true });
  await expect(gesture.locator('option')).toHaveText(['Marquee', 'Lasso', 'Polygon']);
  await expect(gesture).toHaveValue('box');
  await page.getByRole('button', { name: 'Clear cross-layer selection', exact: true }).click();
  await expect(page.getByText('0 cross-layer members selected', { exact: true })).toBeVisible();
  // With Lasso chosen, pressing on the box still selects and drags just the box.
  await gesture.selectOption('lasso');
  await cross.drag({ x: 100, y: 90 }, { x: 130, y: 110 });
  await expect(page.getByText('1 cross-layer members selected', { exact: true })).toBeVisible();
  await expect.poll(async () => (await cross.read()).map(s => [s.id, s.x, s.y])).toEqual([['box', 90, 80], ['line', 200, 80]]);
  // Pressing on empty space starts the lasso, which replaces the selection.
  for (const [i, p] of [{ x: 190, y: 60 }, { x: 330, y: 60 }, { x: 330, y: 160 }, { x: 190, y: 160 }].entries()) {
    if (!i) { await page.mouse.move(...await cross.at(p)); await page.mouse.down(); }
    else await page.mouse.move(...await cross.at(p), { steps: 4 });
  }
  await page.mouse.up();
  await expect(page.getByText('1 cross-layer members selected', { exact: true })).toBeVisible();
  // Press on the line away from the pivot at its centre.
  await cross.drag({ x: 225, y: 95 }, { x: 225, y: 115 });
  await expect.poll(async () => (await cross.read()).map(s => [s.id, s.x, s.y])).toEqual([['box', 90, 80], ['line', 200, 100]]);
});

test('active-layer selection offers the same gesture and selection options', async ({ page }) => {
  const active = await open(page, false);
  const gesture = page.getByLabel('Selection drag gesture', { exact: true });
  await expect(gesture.locator('option')).toHaveText(['Marquee', 'Lasso', 'Polygon']);
  await expect(page.getByText('2 selected on layer', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Clear selection', exact: true }).click();
  await expect(page.getByText('0 selected on layer', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Select all on layer', exact: true }).click();
  await expect(page.getByText('2 selected on layer', { exact: true })).toBeVisible();
  // A lasso from empty space selects only the enclosed line.
  await gesture.selectOption('lasso');
  // Start outside the selection's transform box so the press is not a handle.
  for (const [i, p] of [{ x: 185, y: 30 }, { x: 340, y: 30 }, { x: 340, y: 170 }, { x: 185, y: 170 }, { x: 185, y: 40 }].entries()) {
    if (!i) { await page.mouse.move(...await active.at(p)); await page.mouse.down(); }
    else await page.mouse.move(...await active.at(p), { steps: 4 });
  }
  await page.mouse.up();
  await expect(page.getByText('1 selected on layer', { exact: true })).toBeVisible();
  // Pressing on artwork still selects and moves it.
  await active.drag({ x: 100, y: 90 }, { x: 130, y: 110 });
  await expect.poll(async () => (await active.read()).map(s => [s.id, s.x, s.y])).toEqual([['box', 90, 80], ['line', 200, 80]]);
  await expect(page.getByText('1 selected on layer', { exact: true })).toBeVisible();
});
