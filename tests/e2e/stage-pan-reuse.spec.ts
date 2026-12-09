import { expect, test, type Page } from '@playwright/test';
import { newLayer, newProject, type Vector } from '../../packages/document/src';

// Dense artwork stays responsive while the view moves: the stage keeps a margin of painted
// scene around the viewport, a pan draws it shifted and a zoom draws it scaled until the view
// rests. What shows must match a fresh paint of the same view.
const stroke = (i: number): Vector => ({
  id: 's' + i, kind: 'path', x: -60 + (i % 30) * 18, y: -40 + Math.floor(i / 30) * 14, width: 40, height: 10,
  rotation: 0, fill: '#000000', fillEnabled: false, stroke: i % 3 ? '#cc2200' : '#0044cc', strokeWidth: 2,
  points: Array.from({ length: 12 }, (_, k) => ({ x: k * 3.5, y: Math.sin(k / 2 + i) * 5 })),
} as Vector);

async function open(page: Page) {
  const p = newProject();
  p.width = 400; p.height = 280;
  p.layers = [newLayer('Ink')];
  p.layers[0].drawingMode = 'object';
  p.layers[0].keys = [{ frame: 0, shapes: Array.from({ length: 900 }, (_, i) => stroke(i)) }];
  await page.addInitScript(p => {
    if (sessionStorage.getItem('seeded')) return;
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project: p, folder: null, manifest: null }));
    sessionStorage.setItem('seeded', 'yes');
  }, p);
  await page.goto('/');
  const splash = page.getByRole('button', { name: 'Open editor', exact: true });
  const recover = page.getByRole('button', { name: 'Recover changes', exact: true });
  await expect(splash.or(recover)).toBeVisible({ timeout: 30_000 });
  if (await splash.isVisible()) await splash.click();
  await recover.click();
  await page.getByRole('combobox', { name: 'Zoom', exact: true }).selectOption('1');
  const canvas = page.getByLabel('Drawing stage', { exact: true });
  const pixels = () => canvas.evaluate((n: HTMLCanvasElement) =>
    Array.from(n.getContext('2d')!.getImageData(0, 0, n.width, n.height).data));
  // Toggling the grid off and on repaints the whole scene for the current view.
  const repaint = async () => {
    for (let i = 0; i < 2; i++) {
      await page.getByRole('button', { name: 'View', exact: true }).click();
      await page.getByRole('button', { name: 'Show grid', exact: true }).click();
    }
  };
  return { canvas, pixels, repaint, box: (await canvas.boundingBox())! };
}
const differing = (a: number[], b: number[]) => a.filter((v, i) => Math.abs(v - b[i]) > 2).length;

test('a pan shows the same stage as a fresh paint of the panned view', async ({ page }) => {
  const f = await open(page);
  const cx = f.box.x + f.box.width / 2, cy = f.box.y + f.box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down({ button: 'middle' });
  for (let i = 1; i <= 6; i++) await page.mouse.move(cx + i * 20, cy + i * 12);
  await page.mouse.up({ button: 'middle' });
  await page.mouse.move(f.box.x + 5, f.box.y + f.box.height - 5);
  await page.waitForTimeout(300);
  const panned = await f.pixels();
  await f.repaint();
  await page.mouse.move(f.box.x + 5, f.box.y + f.box.height - 5);
  await page.waitForTimeout(300);
  expect(differing(panned, await f.pixels())).toBe(0);
});

test('a zoom settles to the same stage as a fresh paint of the zoomed view', async ({ page }) => {
  const f = await open(page);
  await page.mouse.move(f.box.x + f.box.width / 2 + 40, f.box.y + f.box.height / 2 + 20);
  for (let i = 0; i < 3; i++) {
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, -100);
    await page.keyboard.up('Control');
  }
  await page.mouse.move(f.box.x + 5, f.box.y + f.box.height - 5);
  await page.waitForTimeout(500);
  const zoomed = await f.pixels();
  await f.repaint();
  await page.mouse.move(f.box.x + 5, f.box.y + f.box.height - 5);
  await page.waitForTimeout(300);
  expect(differing(zoomed, await f.pixels())).toBe(0);
});

test('a zoom out shows the whole page at once while the artwork catches up', async ({ page }) => {
  // A long redraw delay keeps the scaled image on screen long enough to look at it.
  await page.addInitScript(() => localStorage.setItem('splash-editor-preferences-v1', JSON.stringify({ viewSettleDelay: 2000 })));
  const p = newProject();
  p.width = 4000; p.height = 3000;
  p.layers = [newLayer('Ink')];
  p.layers[0].drawingMode = 'object';
  p.layers[0].keys = [{ frame: 0, shapes: Array.from({ length: 300 }, (_, i) => stroke(i)) }];
  await page.addInitScript(p => {
    if (sessionStorage.getItem('seeded')) return;
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project: p, folder: null, manifest: null }));
    sessionStorage.setItem('seeded', 'yes');
  }, p);
  await page.goto('/');
  const splash = page.getByRole('button', { name: 'Open editor', exact: true });
  const recover = page.getByRole('button', { name: 'Recover changes', exact: true });
  await expect(splash.or(recover)).toBeVisible({ timeout: 30_000 });
  if (await splash.isVisible()) await splash.click();
  await recover.click();
  await page.getByRole('combobox', { name: 'Zoom', exact: true }).selectOption('1');
  const canvas = page.getByLabel('Drawing stage', { exact: true });
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  // Let the view at 100% settle, so the cached image covers only part of the page.
  await page.waitForTimeout(2500);
  await page.keyboard.down('Control');
  for (let i = 0; i < 12; i++) await page.mouse.wheel(0, 100);
  await page.keyboard.up('Control');
  const alpha = () => canvas.evaluate((n: HTMLCanvasElement) =>
    Array.from(n.getContext('2d')!.getImageData(0, 0, n.width, n.height).data.filter((_, i) => i % 4 === 3)));
  const during = await alpha();
  await page.waitForTimeout(2500);
  const settled = await alpha();
  // Every pixel of the page that shows once the view settles already showed during the zoom.
  expect(settled.filter(a => a === 255).length).toBeGreaterThan(during.length / 20);
  expect(settled.filter((a, i) => a === 255 && during[i] === 0).length).toBe(0);
});
