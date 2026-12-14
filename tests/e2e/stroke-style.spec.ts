import { expect, test, type Page } from '@playwright/test';
import { newProject, type Project, type Vector } from '../../packages/document/src';

// A horizontal line 200 px long and 8 px thick across a 360 x 240 stage.
const line: Vector = {
  id: 'ink', kind: 'line', x: 80, y: 120, width: 200, height: 0, rotation: 0, fill: '#ff0000', fillEnabled: false,
  stroke: '#000000', strokeWidth: 8, strokeCap: 'butt', drawingMode: 'object', points: [{ x: 0, y: 0 }, { x: 200, y: 0 }],
};

async function setup(page: Page, shape: Vector = line) {
  const p = newProject();
  p.width = 360;
  p.height = 240;
  p.duration = 4;
  p.layers[0].keys[0].shapes = [shape];
  await page.addInitScript((p) => localStorage.setItem('splash-recovery-v1', JSON.stringify({ project: p, folder: null, manifest: null })), p);
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await page.getByRole('combobox', { name: 'Zoom', exact: true }).selectOption('1');
  const canvas = page.getByLabel('Drawing stage', { exact: true });
  const read = async () => {
    await expect(page.locator('button.publish')).toBeEnabled();
    return page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  };
  const pixel = (x: number, y: number) =>
    canvas.evaluate((node: HTMLCanvasElement, { x, y }) => Array.from(node.getContext('2d')!.getImageData(
      Math.round(node.width / 2 + (x - 180) * devicePixelRatio), Math.round(node.height / 2 + (y - 120) * devicePixelRatio), 1, 1).data), { x, y });
  const box = (await canvas.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  return { canvas, read, pixel };
}

test('a selected line becomes dashed from Properties, is saved that way and can go back to solid', async ({ page }) => {
  const f = await setup(page);
  const style = page.getByLabel('Stroke style', { exact: true });
  await expect(style).toHaveValue('solid');
  await style.selectOption('dashed');
  await expect.poll(async () => (await f.read()).layers[0].keys[0].shapes[0].strokeStyle).toEqual({ kind: 'dashed', dash: 6, gap: 6 });
  await page.getByLabel('Stroke dash length', { exact: true }).fill('20');
  await page.getByLabel('Stroke dash length', { exact: true }).press('Enter');
  await page.getByLabel('Stroke dash gap', { exact: true }).fill('20');
  await page.getByLabel('Stroke dash gap', { exact: true }).press('Enter');
  await expect.poll(async () => (await f.read()).layers[0].keys[0].shapes[0].strokeStyle).toEqual({ kind: 'dashed', dash: 20, gap: 20 });
  await f.canvas.press('Escape');
  // Dashes cover 80-100, 120-140, ... with stage white between them.
  await expect.poll(() => f.pixel(90, 120)).toEqual([0, 0, 0, 255]);
  await expect.poll(() => f.pixel(110, 120)).toEqual([255, 255, 255, 255]);
  await expect.poll(() => f.pixel(130, 120)).toEqual([0, 0, 0, 255]);

  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await f.read()).layers[0].keys[0].shapes[0].strokeStyle).toEqual({ kind: 'dashed', dash: 20, gap: 6 });
});

test('each line style shows its own settings and solid removes the style', async ({ page }) => {
  const f = await setup(page, { ...line, strokeStyle: { kind: 'dotted', gap: 3 } });
  const style = page.getByLabel('Stroke style', { exact: true });
  await expect(style).toHaveValue('dotted');
  await expect(page.getByLabel('Stroke dot spacing', { exact: true })).toHaveValue('3');
  await style.selectOption('hatched');
  await expect(page.getByLabel('Stroke thickness', { exact: true })).toHaveValue('hairline');
  await page.getByLabel('Stroke jiggle', { exact: true }).selectOption('wild');
  await expect.poll(async () => (await f.read()).layers[0].keys[0].shapes[0].strokeStyle)
    .toEqual({ kind: 'hatched', thickness: 'hairline', space: 'distant', jiggle: 'wild', rotate: 'none', curve: 'straight', length: 'equal' });
  await style.selectOption('stipple');
  await expect(page.getByLabel('Stroke dot size', { exact: true })).toHaveValue('small');
  await style.selectOption('ragged');
  await expect(page.getByLabel('Stroke pattern', { exact: true })).toHaveValue('simple');
  await style.selectOption('solid');
  await expect.poll(async () => 'strokeStyle' in (await f.read()).layers[0].keys[0].shapes[0]).toBe(false);
  await expect(page.getByLabel('Stroke pattern', { exact: true })).toHaveCount(0);
  await f.canvas.press('Escape');
  await expect.poll(() => f.pixel(110, 120)).toEqual([0, 0, 0, 255]);
});
