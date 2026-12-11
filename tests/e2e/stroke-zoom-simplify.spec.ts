import { expect, test, type Page } from '@playwright/test';
import { newProject, type Project, type Vector } from '../../packages/document/src';

// One on-screen gesture with whole-pixel pointer jitter.
let seed = 9;
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const gesture = Array.from({ length: 161 }, (_, i) => {
  const t = i / 160;
  return [Math.round(600 * t + (random() - .5) * 3), Math.round(120 * Math.sin(t * Math.PI * 2) + (random() - .5) * 3)] as const;
});
const anchors = (shape: Vector) =>
  shape.nodes?.length ?? shape.contours?.reduce((count, ring) => count + ring.length, 0) ?? shape.points.length;

async function drawAt(page: Page, tool: 'Brush' | 'Pencil', zoom: string, lockBrushToCanvas = false) {
  const project = newProject();
  project.width = 960; project.height = 540; project.layers[0].drawingMode = 'merge';
  await page.addInitScript(p => localStorage.setItem('splash-recovery-v1',
    JSON.stringify({ project: p, folder: null, manifest: null })), project);
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await page.getByRole('combobox', { name: 'Zoom', exact: true }).selectOption(zoom);
  await page.getByRole('button', { name: tool, exact: true }).click();
  if (tool === 'Brush') await page.getByRole('checkbox', { name: 'Brush lock size to canvas in Properties', exact: true }).setChecked(lockBrushToCanvas);
  const box = (await page.getByLabel('Drawing stage').boundingBox())!;
  const left = box.x + box.width / 2 - 300, middle = box.y + box.height / 2;
  await page.mouse.move(left + gesture[0][0], middle + gesture[0][1]);
  await page.mouse.down();
  for (const [x, y] of gesture.slice(1)) await page.mouse.move(left + x, middle + y);
  await page.mouse.up();
  const read = () => page.evaluate(() =>
    (JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project).layers.flatMap(l => l.keys[0].shapes));
  await expect.poll(async () => (await read()).length).toBe(1);
  return anchors((await read())[0]);
}

// Simplify allowances are screen distances. Zoomed out, the same gesture kept
// every pointer step; zoomed in, it collapsed the curve.
for (const tool of ['Brush', 'Pencil'] as const)
  for (const zoom of ['0.05', '20'])
    test(`${tool} Simplify finishes the same gesture alike at ${Number(zoom) * 100}% and 100%`, async ({ page }) => {
      // Each load recovers the same blank project.
      const reference = await drawAt(page, tool, '1');
      const anchorsAtZoom = await drawAt(page, tool, zoom);
      expect(anchorsAtZoom / reference).toBeGreaterThan(.75);
      expect(anchorsAtZoom / reference).toBeLessThan(1.35);
    });

// The default 24-unit Brush locked to the canvas is 1.2 pixels wide at 5%.
// Its outline cannot absorb pointer steps, so its path is steadied instead.
test('a thin canvas-sized Brush drawn at 5% is smoothed', async ({ page }) => {
  // The original release kept 333 outline anchors for this gesture.
  expect(await drawAt(page, 'Brush', '0.05', true)).toBeLessThan(120);
});
