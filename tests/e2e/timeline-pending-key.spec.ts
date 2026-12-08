import { test, expect } from '@playwright/test';
import { newProject, type Project } from '../../packages/document/src';

// Dragging artwork on a held frame floats the move until it is deselected; only
// then is the key written. The timeline shows that key while the move floats.
test('a floating move on a held frame shows its key on the timeline at once', async ({ page }) => {
  const p = newProject();
  p.width = 300;
  p.height = 200;
  p.duration = 24;
  const art = { id: 'rect', kind: 'rectangle' as const, x: 0, y: 0, width: 40, height: 40, rotation: 0,
    fill: '#ff0000', stroke: '#000000', strokeWidth: 0, points: [] };
  p.symbols = [{ id: 'graphic', name: 'Graphic', width: 40, height: 40, shapes: [art] }];
  const actor = { ...art, id: 'actor', kind: 'symbol' as const, symbolId: 'graphic', x: 20, y: 80 };
  p.layers[0].name = 'Actor';
  p.layers[0].keys = [{ frame: 0, shapes: [actor] }, { frame: 10, shapes: [{ ...actor, x: 200 }] }];
  p.layers[0].liveMotionSpans = [{ id: 'move', start: 0, end: 10, ease: 'linear', symbolContinuity: 'graphics' }];
  await page.addInitScript(p => localStorage.setItem('splash-recovery-v1',
    JSON.stringify({ project: p, folder: null, manifest: null })), p);
  await page.goto('/');
  const splash = page.getByRole('button', { name: 'Open editor', exact: true });
  const recover = page.getByRole('button', { name: 'Recover changes', exact: true });
  await expect(splash.or(recover).first()).toBeVisible({ timeout: 30_000 });
  if (await splash.isVisible()) await splash.click();
  await recover.click();
  await page.getByRole('combobox', { name: 'Zoom', exact: true }).selectOption('1');
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  const timeline = page.getByLabel('Timeline frames', { exact: true });
  const t = (await timeline.boundingBox())!;
  const held = 20;
  await page.mouse.click(t.x + held * 18 + 9, t.y + 10);
  await expect(page.locator('.frame-readout')).toHaveText(/^Frame 21 /);
  // The key dot's centre in the held cell (row 0).
  const dot = () => timeline.evaluate((canvas: HTMLCanvasElement, x: number) => Array.from(canvas.getContext('2d')!
    .getImageData(Math.round(x * devicePixelRatio), Math.round((25 + 17) * devicePixelRatio), 1, 1).data), held * 18 + 8 - 3);
  const empty = await dot();
  // A pixel on the tween arrow line halfway between the open key (10) and the held frame.
  const arrow = () => timeline.evaluate((canvas: HTMLCanvasElement) => Array.from(canvas.getContext('2d')!
    .getImageData(Math.round((15 * 18 + 9) * devicePixelRatio), Math.round((25 + 17.5) * devicePixelRatio), 1, 1).data));
  const noArrow = await arrow();

  const stage = (await page.getByLabel('Drawing stage', { exact: true }).boundingBox())!;
  const at = (x: number, y: number) => ({ x: stage.x + stage.width / 2 + x - p.width / 2, y: stage.y + stage.height / 2 + y - p.height / 2 });
  const from = at(220, 100);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x - 40, from.y + 30, { steps: 5 });
  await page.mouse.up();
  // Still floating: the document has no key yet, but the timeline shows one.
  expect((await read()).layers[0].keys.map(k => k.frame)).toEqual([0, 10]);
  await expect.poll(dot).not.toEqual(empty);
  // The key closes the open motion tween from frame 11, so its arrow shows too.
  await expect.poll(arrow).not.toEqual(noArrow);
  const pendingArrow = await arrow();

  // Deselecting writes the key where the timeline already showed it.
  const away = at(-60, -60);
  await page.mouse.click(away.x, away.y);
  await expect.poll(async () => (await read()).layers[0].keys.map(k => k.frame)).toEqual([0, 10, held]);
  await expect.poll(dot).not.toEqual(empty);
  expect((await read()).layers[0].liveMotionSpans!.map(span => [span.start, span.end])).toEqual([[0, 10], [10, held]]);
  await expect.poll(arrow).toEqual(pendingArrow);
});
