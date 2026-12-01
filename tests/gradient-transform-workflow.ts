import { expect, type Page } from '@playwright/test';
import { newProject, type Project, type Vector } from '../packages/document/src';
import { worldPoint } from '../packages/geometry/src';
import { gradientPoint } from '../packages/geometry/src/gradient';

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

  const start = worldPoint(linear, linear.gradient!.from);
  const endpoint = worldPoint(linear, gradientPoint(linear.gradient!, linear.gradient!.to));
  await pick(linear);
  await move(endpoint);
  await page.mouse.down();
  await page.keyboard.down('Shift');
  await move({ x: start.x + 65, y: start.y + 49 });
  await page.mouse.up();
  await page.keyboard.up('Shift');
  const [, angled] = await read();
  expect({ ...angled, gradient: linear.gradient }).toEqual(linear);
  const paintEnd = worldPoint(angled, gradientPoint(angled.gradient!, angled.gradient!.to));
  expect(Math.atan2(paintEnd.y - start.y, paintEnd.x - start.x)).toBeCloseTo(Math.PI / 4, 8);
  expect(Math.hypot(paintEnd.x - start.x, paintEnd.y - start.y)).toBeCloseTo(Math.hypot(65, 49), 0);
  expect({ ...angled.gradient, to: linear.gradient!.to }).toEqual(linear.gradient);
  await stage.press('Control+z');
  await expect.poll(async () => (await read())[1]).toEqual(linear);
}
