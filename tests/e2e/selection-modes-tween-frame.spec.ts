import { expect, test, type Page } from '@playwright/test';
import { newProject, newLayer, type Project, type Vector } from '../../packages/document/src';
import { prepareTimelineTween } from '../../apps/editor/src/timeline-tween';

// Active layer and Visible layers selection must behave the same on a frame where another
// layer shows a live tween's in-between pose; Visible only adds picks on other layers.
const rect = (x: number, fill: string, id = 'same'): Vector => ({
  id, kind: 'rectangle', x, y: 70, width: 40, height: 40, rotation: 0,
  fill, stroke: '#000000', strokeWidth: 0, points: [],
});
const red = [255, 0, 0, 255], white = [255, 255, 255, 255];

async function setup(page: Page, mode: 'active' | 'visible', drawingMode: 'object' | 'merge', tweenLocked: boolean) {
  let p = newProject();
  p.width = 400; p.height = 280; p.duration = 10;
  p.layers = [newLayer('Red'), newLayer('Blue')];
  for (const [i, l] of p.layers.entries()) {
    l.id = 'l' + i;
    l.drawingMode = drawingMode;
    l.keys = [{ frame: 0, shapes: [rect([40, 160][i], ['#ff0000', '#0000ff'][i])] }, { frame: 8, shapes: [] }];
  }
  // Blue moves from x 160 to 280 over frames 1-9, so frame 5 shows it sampled at x 220.
  p.layers[1].drawingMode = 'object';
  p.layers[1].keys[1].shapes = [rect(280, '#0000ff')];
  p = prepareTimelineTween(p, 'l1', {
    start: 0, end: 8, kind: 'motion', symbolize: true, ease: 'linear', affine: false, createEndpoints: false,
  });
  p.layers[1].locked = tweenLocked;
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.addInitScript(p => {
    if (!sessionStorage.getItem('tween-frame-seeded')) {
      localStorage.setItem('splash-recovery-v1', JSON.stringify({ project: p, folder: null, manifest: null }));
      sessionStorage.setItem('tween-frame-seeded', 'yes');
    }
  }, p);
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await page.getByRole('button', { name: '▱ Red', exact: true }).click();
  // Frame 5 on the Red row.
  await page.getByLabel('Timeline frames', { exact: true }).click({ position: { x: 4 * 18 + 9, y: 68 } });
  await expect(page.getByLabel('Go to frame', { exact: true })).toHaveValue('5');
  await page.getByRole('combobox', { name: 'Zoom', exact: true }).selectOption('1');
  await page.getByLabel('Layers to select from', { exact: true }).selectOption(mode);
  await expect(page.getByRole('status', { name: 'Live stage status' }))
    .toHaveText(/Click a tween symbol to select it/, { timeout: 30_000 });
  const canvas = page.getByLabel('Drawing stage', { exact: true });
  const read = () => page.evaluate(() => JSON.parse((document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Control', bubbles: true })), localStorage.getItem('splash-recovery-v1'))!).project as Project);
  const pos = async (x: number, y: number) => {
    const b = (await canvas.boundingBox())!;
    return { x: b.x + b.width / 2 - 200 + x, y: b.y + b.height / 2 - 140 + y };
  };
  const pixel = (x: number, y: number) => canvas.evaluate((n: HTMLCanvasElement, q) => {
    const r = n.getBoundingClientRect();
    return Array.from(n.getContext('2d')!.getImageData(
      ((r.width / 2 - 200 + q.x) * n.width) / r.width, ((r.height / 2 - 140 + q.y) * n.height) / r.height, 1, 1).data);
  }, { x, y });
  return { p, read, pos, pixel, errors };
}

for (const mode of ['active', 'visible'] as const) for (const drawingMode of ['object', 'merge'] as const)
  for (const tweenLocked of [false, true]) {
    test(`${mode} layer selection drags artwork on a frame where another ${tweenLocked ? 'locked ' : ''}layer is mid-tween (${drawingMode})`, async ({ page }) => {
      const f = await setup(page, mode, drawingMode, tweenLocked);
      const start = await f.pos(48, 78), end = await f.pos(168, 138);
      await page.mouse.click(start.x, start.y);
      await page.mouse.move(start.x, start.y);
      await page.mouse.down();
      await page.mouse.move(end.x, end.y, { steps: 5 });
      // The artwork itself follows the drag, not only its transform cage.
      await expect.poll(() => f.pixel(192, 162)).toEqual(red);
      expect(await f.pixel(52, 82)).toEqual(white);
      await page.mouse.up();
      await expect.poll(() => f.pixel(192, 162)).toEqual(red);
      expect(await f.pixel(52, 82)).toEqual(white);
      // Dropping the selection publishes the move as a keyframe at the playhead.
      const away = await f.pos(390, 270);
      await page.mouse.click(away.x, away.y);
      await expect.poll(async () => (await f.read()).layers[0].keys.map(key => key.frame)).toEqual([0, 4, 8]);
      const out = await f.read();
      expect(out.layers[0].keys[1].shapes.map(s => [s.x, s.y])).toEqual([[160, 130]]);
      expect(out.layers[0].keys[0]).toEqual(f.p.layers[0].keys[0]);
      expect(out.layers[1]).toEqual(f.p.layers[1]);
      expect(f.errors).toEqual([]);
    });
  }

test('a Visible layers marquee on a tween in-between frame leaves the sampled layer alone', async ({ page }) => {
  const f = await setup(page, 'visible', 'object', false);
  const a = await f.pos(20, 50), b = await f.pos(250, 140);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 5 });
  await page.mouse.up();
  // Blue's stored start key lies inside the marquee, but the stage shows it sampled elsewhere.
  await expect(page.getByText('1 cross-layer members selected', { exact: true })).toBeVisible();
  expect(f.errors).toEqual([]);
});
