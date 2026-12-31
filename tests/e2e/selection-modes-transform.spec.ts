import { expect, test, type Page } from '@playwright/test';
import { newProject, newLayer, type Project, type Vector } from '../../packages/document/src';
import { chooseAppOpen } from '../app-open-choice';

// Active layer and Visible layers selection draw a resize, rotate or move the same way:
// the picked artwork is cached and posed by the drag, and the result is the same.
const shape = (id: string, x: number, y: number, fill: string, strokeWidth = 6): Vector => ({
  id, kind: 'rectangle', x, y, width: 80, height: 60, rotation: 0,
  fill, stroke: '#000000', strokeWidth, points: [],
});

async function setup(page: Page, mode: 'active' | 'visible', drawingMode: 'object' | 'merge') {
  const p = newProject();
  p.width = 400; p.height = 280;
  p.layers = [newLayer('Art')];
  p.layers[0].id = 'art';
  p.layers[0].drawingMode = drawingMode;
  p.layers[0].keys = [{ frame: 0, shapes: [shape('blue', 150, 120, '#0000ff', 0), shape('red', 80, 80, '#ff0000')] }];
  await page.addInitScript(p => {
    if (!sessionStorage.getItem('seeded')) {
      localStorage.setItem('splash-recovery-v1', JSON.stringify({ project: p, folder: null, manifest: null }));
      sessionStorage.setItem('seeded', 'yes');
    }
  }, p);
  await page.goto('/');
  const splash = page.getByRole('button', { name: 'Open editor', exact: true });
  const recover = page.getByRole('button', { name: 'Recover changes', exact: true });
  await expect(splash.or(recover)).toBeVisible({ timeout: 30_000 });
  if (await splash.isVisible()) await splash.click();
  await recover.click();
  await page.getByRole('combobox', { name: 'Zoom', exact: true }).selectOption('1');
  await page.getByLabel('Layers to select from', { exact: true }).selectOption(mode);
  const canvas = page.getByLabel('Drawing stage', { exact: true });
  const pos = async (x: number, y: number) => {
    const b = (await canvas.boundingBox())!;
    return { x: b.x + b.width / 2 - 200 + x, y: b.y + b.height / 2 - 140 + y };
  };
  const image = () => canvas.evaluate((n: HTMLCanvasElement) => {
    const r = n.getBoundingClientRect(), sx = n.width / r.width;
    const x0 = Math.round((r.width / 2 - 200) * sx), y0 = Math.round((r.height / 2 - 140) * sx);
    const data = n.getContext('2d')!.getImageData(x0, y0, Math.round(400 * sx), Math.round(280 * sx)).data;
    // Pixel colors as a coarse signature, robust to the selection cage overlay colors.
    const out: string[] = [];
    for (let i = 0; i < data.length; i += 4 * 7) {
      const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
      out.push(r > 200 && g < 60 && b < 60 ? 'R' : b > 200 && r < 60 && g < 60 ? 'B' : r < 40 && g < 40 && b < 40 ? 'K' : '.');
    }
    return out.join('');
  });
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  return { pos, image, read };
}

async function drag(page: Page, f: Awaited<ReturnType<typeof setup>>, gesture: 'resize' | 'rotate' | 'move') {
  const red = await f.pos(100, 100);
  await page.mouse.click(red.x, red.y);
  // The bottom-right handle of the red rectangle's cage (stroke included), its rotation knob, or its middle.
  const from = gesture === 'resize' ? await f.pos(163, 143) : gesture === 'rotate' ? await f.pos(120, 53) : red;
  const to = gesture === 'resize' ? await f.pos(223, 183) : gesture === 'rotate' ? await f.pos(190, 70) : await f.pos(140, 130);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await page.waitForTimeout(150);
  const during = await f.image();
  await page.mouse.up();
  const away = await f.pos(390, 270);
  await page.mouse.click(away.x, away.y);
  await page.waitForTimeout(300);
  return { during, after: await f.image(), project: await f.read() };
}

for (const drawingMode of ['object', 'merge'] as const)
  for (const gesture of ['resize', 'rotate', 'move'] as const)
    test(`${gesture} looks and ends the same in both selection modes (${drawingMode})`, async ({ browser }) => {
      test.setTimeout(120_000);
      const results = [];
      for (const mode of ['active', 'visible'] as const) {
        const page = await browser.newPage({ baseURL: test.info().project.use.baseURL, viewport: test.info().project.use.viewport });
        await chooseAppOpen(page, 'new');
        const f = await setup(page, mode, drawingMode);
        results.push(await drag(page, f, gesture));
        await page.close();
      }
      const [active, visible] = results;
      expect(active.during.includes('R')).toBe(true);
      // Equal up to antialiasing at an edge or two: Visible layers composites the drag through the
      // stage's cached backdrop.
      expect([...visible.during].filter((c, i) => c !== active.during[i]).length).toBeLessThanOrEqual(2);
      expect(visible.after).toBe(active.after);
      const shapes = (p: Project) => p.layers[0].keys[0].shapes.map(s => ({ ...s, id: '' }));
      expect(shapes(visible.project)).toEqual(shapes(active.project));
      // The gesture really edited the artwork.
      const untouched = { ...shape('red', 80, 80, '#ff0000'), id: '' };
      expect(shapes(active.project).some(s => s.fill === '#ff0000' && JSON.stringify(s) === JSON.stringify(untouched))).toBe(false);
    });
