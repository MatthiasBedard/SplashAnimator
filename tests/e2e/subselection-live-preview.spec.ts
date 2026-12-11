import { test, expect, type Page } from '@playwright/test';
import { newProject, type Vector } from '../../packages/document/src';

// Dragging an anchor or a handle reshapes the artwork on screen during the drag, not only on release.
const blob = (id: string, x: number, fill: string): Vector => ({
  id, kind: 'polygon', x, y: 60, width: 100, height: 100, rotation: 0, fill, stroke: '#223344', strokeWidth: 0,
  fillEnabled: true, closed: true, fillRule: 'evenodd', points: [],
  contours: [[
    { x: 50, y: 0, in: { x: 20, y: 0 }, out: { x: 80, y: 0 } },
    { x: 100, y: 50, in: { x: 100, y: 20 }, out: { x: 100, y: 80 } },
    { x: 50, y: 100, in: { x: 80, y: 100 }, out: { x: 20, y: 100 } },
    { x: 0, y: 50, in: { x: 0, y: 80 }, out: { x: 0, y: 20 } },
  ]],
});

async function setup(page: Page, mode: 'merge' | 'object') {
  const p = newProject();
  p.width = 320;
  p.height = 240;
  p.layers[0].drawingMode = mode;
  p.layers[0].keys[0].shapes = [blob('a', 40, '#ff0000'), blob('b', 200, '#0000ff')];
  await page.addInitScript(p => localStorage.setItem('splash-recovery-v1',
    JSON.stringify({ project: p, folder: null, manifest: null })), p);
  await page.goto('/');
  const launch = page.getByRole('button', { name: 'Open editor', exact: true });
  const recover = page.getByRole('button', { name: 'Recover changes', exact: true });
  await expect(launch.or(recover).first()).toBeVisible({ timeout: 30_000 });
  if (await launch.isVisible()) await launch.click();
  await recover.click();
  await page.getByRole('combobox', { name: 'Zoom', exact: true }).selectOption('1');
  const canvas = page.getByLabel('Drawing stage', { exact: true });
  const pos = async (x: number, y: number) => {
    const r = (await canvas.boundingBox())!;
    return { x: r.x + r.width / 2 - 160 + x, y: r.y + r.height / 2 - 120 + y };
  };
  const pixel = (x: number, y: number) => canvas.evaluate((element, [x, y]) => {
    const c = element as HTMLCanvasElement, scale = devicePixelRatio;
    return Array.from(c.getContext('2d')!.getImageData(c.width / 2 + (x - 160) * scale,
      c.height / 2 + (y - 120) * scale, 1, 1).data).slice(0, 3);
  }, [x, y]);
  return { pos, pixel };
}

for (const mode of ['object', 'merge'] as const)
  for (const part of ['anchor', 'handle'] as const)
    test(`Subselection reshapes ${mode} artwork live while dragging an ${part}`, async ({ page }) => {
      const f = await setup(page, mode);
      await page.getByRole('button', { name: 'Subselection', exact: true }).click();
      const body = await f.pos(90, 110);
      await page.mouse.click(body.x, body.y);
      // The right anchor of the red blob is at (140, 110); its lower handle at (140, 140).
      let start = await f.pos(140, 110);
      if (part === 'handle') {
        await page.mouse.click(start.x, start.y);
        start = await f.pos(140, 140);
      }
      await page.mouse.move(start.x, start.y);
      await page.mouse.down();
      await page.mouse.move(start.x + 48, start.y + 32, { steps: 8 });
      // Still dragging: the outline has already followed the pointer.
      const probe = part === 'anchor' ? [170, 130] as const : [146, 144] as const;
      const before = [255, 255, 255];
      await expect.poll(() => f.pixel(probe[0], probe[1])).not.toEqual(before);
      await page.mouse.up();
    });
