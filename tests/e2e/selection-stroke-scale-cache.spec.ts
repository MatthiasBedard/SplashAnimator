import { expect, test } from '@playwright/test';
import { newLayer, newProject, type Vector } from '../../packages/document/src';

// A scaled selection is previewed from its cached raster, strokes included, as a move or a
// rotation is: no stroke rebuilds its geometry on a drag step. Release still keeps stroke widths.
const stroke = (i: number): Vector => ({
  id: 's' + i, kind: 'path', x: 40 + (i % 10) * 20, y: 40 + Math.floor(i / 10) * 12, width: 30, height: 8,
  rotation: i % 2 ? 30 : 0, fill: '#000000', fillEnabled: false, stroke: '#000000', strokeWidth: 2,
  points: Array.from({ length: 20 }, (_, k) => ({ x: k * 1.5, y: Math.sin(k / 3 + i) * 4 })),
} as Vector);

for (const mode of ['active', 'visible'] as const)
  test(`scaling strokes with ${mode} selection layers previews them from the cached raster`, async ({ page }) => {
    const p = newProject();
    p.width = 400; p.height = 280;
    p.layers = [newLayer('Ink')];
    p.layers[0].drawingMode = 'object';
    p.layers[0].keys = [{ frame: 0, shapes: Array.from({ length: 100 }, (_, i) => stroke(i)) }];
    await page.addInitScript(p => {
      if (!sessionStorage.getItem('seeded')) {
        localStorage.setItem('splash-recovery-v1', JSON.stringify({ project: p, folder: null, manifest: null }));
        sessionStorage.setItem('seeded', 'yes');
      }
      // Count path building during the drag.
      const lineTo = Path2D.prototype.lineTo;
      Path2D.prototype.lineTo = function (this: Path2D, x: number, y: number) {
        (globalThis as { built?: number }).built = ((globalThis as { built?: number }).built ?? 0) + 1;
        return lineTo.call(this, x, y);
      };
    }, p);
    await page.goto('/');
    const splash = page.getByRole('button', { name: 'Open editor', exact: true });
    const recover = page.getByRole('button', { name: 'Recover changes', exact: true });
    await expect(splash.or(recover)).toBeVisible({ timeout: 30_000 });
    if (await splash.isVisible()) await splash.click();
    await recover.click();
    await page.getByRole('combobox', { name: 'Zoom', exact: true }).selectOption('1');
    await page.getByRole('button', { name: 'Selection', exact: true }).click();
    await page.getByLabel('Layers to select from', { exact: true }).selectOption(mode);
    const canvas = page.getByLabel('Drawing stage', { exact: true });
    await canvas.focus();
    await page.keyboard.press('Control+a');
    await page.waitForTimeout(500);
    // The bottom-right handle: the lowest, rightmost pixel of the cage's color.
    const corner = await canvas.evaluate((n: HTMLCanvasElement) => {
      const r = n.getBoundingClientRect(), k = n.width / r.width, d = n.getContext('2d')!.getImageData(0, 0, n.width, n.height).data;
      let best = [0, 0];
      for (let y = 0; y < n.height; y++) for (let x = 0; x < n.width; x++) {
        const i = (y * n.width + x) * 4;
        if (Math.abs(d[i] - 135) < 25 && Math.abs(d[i + 1] - 122) < 25 && d[i + 2] > 230 && x + y > best[0] + best[1]) best = [x, y];
      }
      return [r.x + best[0] / k - 2, r.y + best[1] / k - 2] as const;
    });
    const before = JSON.stringify(await page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project.layers[0].keys[0].shapes));
    await page.mouse.move(...corner);
    await page.mouse.down();
    await page.mouse.move(corner[0] + 10, corner[1] + 10, { steps: 2 });
    await page.waitForTimeout(200);
    await page.evaluate(() => { (globalThis as { built?: number }).built = 0; });
    await page.mouse.move(corner[0] + 60, corner[1] + 50, { steps: 6 });
    await page.waitForTimeout(200);
    expect(await page.evaluate(() => (globalThis as { built?: number }).built)).toBe(0);
    await page.mouse.up();
    // The scale still edits the strokes.
    await expect.poll(async () => JSON.stringify(await page.evaluate(() =>
      JSON.parse(localStorage.getItem('splash-recovery-v1')!).project.layers[0].keys[0].shapes))).not.toBe(before);
  });
