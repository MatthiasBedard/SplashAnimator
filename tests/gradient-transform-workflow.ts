import { expect, type Page } from '@playwright/test';
import { newProject, type Project, type Vector } from '../packages/document/src';
import { worldPoint } from '../packages/geometry/src';
import { gradientFrame, gradientHandles } from '../packages/geometry/src/gradient';

export function gradientTransformFixture(name?: string) {
  const project = newProject(name);
  project.width = 400;
  project.height = 300;
  const stops = [{ offset: 0, color: '#ff0000' }, { offset: .5, color: '#00ff00', opacity: .7 }, { offset: 1, color: '#0000ff' }];
  const radial: Vector = {
    id: 'radial', kind: 'rectangle', x: 30, y: 55, width: 150, height: 100, rotation: 0,
    fill: '#ff0000', stroke: '#000000', strokeWidth: 0, points: [],
    gradient: { kind: 'radial', from: { x: 58, y: 45 }, to: { x: 108, y: 45 }, transform: [1, .2, .3, .7], stops },
  };
  const linear: Vector = {
    ...radial, id: 'linear', x: 201, y: 104, transform: [1, .15, .18, 1],
    gradient: { kind: 'linear', from: { x: 25, y: 28 }, to: { x: 100, y: 28 }, transform: [1, .1, .1, 1], stops },
  };
  project.layers[0].drawingMode = 'object';
  project.layers[0].keys[0].shapes = [radial, linear];
  return project;
}

export async function verifyGradientTransform(page: Page, project: Project) {
  await page.getByRole('combobox', { name: 'Zoom', exact: true }).selectOption('1');
  const stage = page.getByLabel('Drawing stage', { exact: true });
  await page.getByRole('button', { name: 'Gradient transform', exact: true }).click();
  const rect = (await stage.boundingBox())!;
  const origin = { x: rect.x + (rect.width - project.width) / 2, y: rect.y + (rect.height - project.height) / 2 };
  const move = (point: { x: number; y: number }) => page.mouse.move(origin.x + point.x, origin.y + point.y, { steps: 5 });
  const pick = async (item: Vector) => {
    const point = worldPoint(item, { x: 15, y: 15 });
    await page.mouse.click(origin.x + point.x, origin.y + point.y);
  };
  const read = () => page.evaluate(() => (JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project).layers[0].keys[0].shapes);
  const [radial, linear] = project.layers[0].keys[0].shapes;
  const center = worldPoint(radial, radial.gradient!.from);
  await pick(radial);
  await move(center);
  await page.mouse.down();
  await page.keyboard.down('Alt');
  await move({ x: center.x + 18, y: center.y + 13 });
  await page.mouse.up();
  await page.keyboard.up('Alt');
  const [translated] = await read();
  expect(translated.gradient!.from).toEqual({ x: 76, y: 58 });
  expect(translated.gradient!.to).toEqual({ x: 126, y: 58 });
  expect({ ...translated.gradient, from: radial.gradient!.from, to: radial.gradient!.to }).toEqual(radial.gradient);
  expect({ ...translated, gradient: radial.gradient }).toEqual(radial);
  await stage.press('Control+z');
  await expect.poll(async () => (await read())[0]).toEqual(radial);
  await stage.press('Control+Shift+z');
  await expect.poll(async () => (await read())[0]).toEqual(translated);

  const handles = gradientHandles(linear.gradient!);
  const dx = handles.rotate.x - handles.center.x, dy = handles.rotate.y - handles.center.y;
  const turn = Math.PI / 4;
  const target = worldPoint(linear, {
    x: handles.center.x + dx * Math.cos(turn) - dy * Math.sin(turn),
    y: handles.center.y + dx * Math.sin(turn) + dy * Math.cos(turn),
  });
  await pick(linear);
  await move(worldPoint(linear, handles.rotate));
  await page.mouse.down();
  await page.keyboard.down('Shift');
  await move(target);
  await page.mouse.up();
  await page.keyboard.up('Shift');
  const [, angled] = await read();
  expect({ ...angled, gradient: linear.gradient }).toEqual(linear);
  const { origin: startLocal, axis } = gradientFrame(angled.gradient!);
  const start = worldPoint(angled, startLocal);
  const paintEnd = worldPoint(angled, { x: startLocal.x + axis.x, y: startLocal.y + axis.y });
  expect(Math.atan2(paintEnd.y - start.y, paintEnd.x - start.x)).toBeCloseTo(Math.PI / 4, 8);
  const original = gradientFrame(linear.gradient!);
  expect(Math.hypot(axis.x, axis.y)).toBeCloseTo(Math.hypot(original.axis.x, original.axis.y), 8);
  expect(startLocal.x + axis.x / 2).toBeCloseTo(handles.center.x, 8);
  expect(startLocal.y + axis.y / 2).toBeCloseTo(handles.center.y, 8);
  expect(angled.gradient!.stops).toEqual(linear.gradient!.stops);
  await stage.press('Control+z');
  await expect.poll(async () => (await read())[1]).toEqual(linear);
}

export async function verifyGradientRamp(page: Page, project: Project) {
  await page.getByRole('combobox', { name: 'Zoom', exact: true }).selectOption('1');
  const stage = page.getByLabel('Drawing stage', { exact: true });
  const bounds = (await stage.boundingBox())!;
  const pick = () => page.mouse.click(bounds.x + (bounds.width - project.width) / 2 + 75,
    bounds.y + (bounds.height - project.height) / 2 + 90);
  await pick();
  const read = () => page.evaluate(() => (JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project).layers[0].keys[0].shapes[0]);
  const ramp = page.getByRole('button', { name: 'Add stop on gradient ramp', exact: true });
  await expect(ramp).toBeVisible({ timeout: 3000 });
  await expect(ramp).toHaveCSS('background-image', /linear-gradient/);
  await ramp.scrollIntoViewIfNeeded();
  const bar = (await ramp.boundingBox())!;
  await page.mouse.click(bar.x + bar.width / 4, bar.y + bar.height / 2);
  const inserted = await read();
  expect(inserted.gradient!.stops).toHaveLength(4);
  const added = inserted.gradient!.stops[1];
  expect(Math.abs(added.offset - .25) * bar.width).toBeLessThanOrEqual(1);
  expect(added.opacity).toBeCloseTo(1 - added.offset * .6, 12);
  expect({ ...inserted, gradient: project.layers[0].keys[0].shapes[0].gradient }).toEqual(project.layers[0].keys[0].shapes[0]);

  const handle = page.getByRole('button', { name: /^Gradient ramp stop 2,/ });
  const start = (await handle.boundingBox())!;
  const beginDrag = async () => {
    await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
    await page.mouse.down();
    await page.mouse.move(bar.x + bar.width * .75, start.y + start.height / 2, { steps: 8 });
  };
  await beginDrag();
  await handle.press('Escape');
  await page.mouse.up();
  expect(await read()).toEqual(inserted);

  await beginDrag();
  expect(await read()).toEqual(inserted);
  await page.mouse.up();
  const reordered = await read();
  expect(Math.abs(reordered.gradient!.stops[2].offset - .75) * bar.width).toBeLessThanOrEqual(2);
  expect(reordered.gradient!.stops[2].color).toBe(inserted.gradient!.stops[1].color);
  await stage.press('Control+z');
  await expect.poll(read).toEqual(inserted);
  await stage.press('Control+Shift+z');
  await expect.poll(read).toEqual(reordered);
  await pick();

  const moved = page.getByRole('button', { name: /^Gradient ramp stop 3,/ });
  await moved.hover();
  const box = (await moved.boundingBox())!;
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y + 48, { steps: 5 });
  await expect(moved).toHaveClass(/removing/);
  await page.mouse.up();
  await expect.poll(read).toEqual(project.layers[0].keys[0].shapes[0]);
  await stage.press('Control+z');
  await expect.poll(read).toEqual(reordered);
  await stage.press('Control+z');
  await expect.poll(read).toEqual(inserted);
  await stage.press('Control+z');
  await expect.poll(read).toEqual(project.layers[0].keys[0].shapes[0]);
}
