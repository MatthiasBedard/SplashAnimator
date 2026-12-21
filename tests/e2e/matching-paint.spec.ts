import { test, expect } from '@playwright/test';
import type { Project, Vector } from '../../packages/document/src';
import { objectBounds } from '../../packages/geometry/src';
test('matching fill and stroke selections drive edits without changing unselected paint', async ({
  page,
}) => {
  await page.goto('/');
  const stage = page.getByLabel('Drawing stage'),
    b = (await stage.boundingBox())!;
  const read = () =>
    page.evaluate(
      () =>
        (JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project).layers[0]
          .keys[0].shapes,
    );
  for (let i = 0; i < 3; i++) {
    await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
    await page.getByLabel('Drawing fill', { exact: true }).fill(i === 2 ? '#ff0000' : '#00ff00');
    await page.mouse.move(b.x + 200 + i * 130, b.y + 180);
    await page.mouse.down();
    await page.mouse.move(b.x + 280 + i * 130, b.y + 260);
    await page.mouse.up();
  }
  await page.getByRole('button', { name: 'Selection', exact: true }).click();
  const before = await read();
  // Merge Drawing keeps each rectangle as a fill and an outline whose points hold the position,
  // and settling rebuilds the outlines, so compare where each kind of piece sits.
  const lefts = (shapes: Vector[], kind: string, fill?: string) => shapes
    .filter((s) => s.kind === kind && (!fill || s.fill === fill))
    .map((s) => Math.round(objectBounds(s).left * 1000) / 1000)
    .sort((a, b) => a - b);
  const shifted = (kind: string, fill?: string) => lefts(before, kind, fill).map((x) => x + 1);
  for (const part of ['fill', 'stroke']) {
    // Pick the first rectangle's fill inside it, and its outline on its left edge.
    await page.mouse.click(b.x + (part === 'fill' ? 240 : 200), b.y + 220);
    await page.getByRole('button', { name: 'Edit', exact: true }).click();
    await page.getByRole('button', { name: `Select matching ${part} paint`, exact: true }).click();
    await stage.focus();
    await page.keyboard.press('ArrowRight');
    // The nudged paint floats until it is deselected.
    await page.keyboard.press('Escape');
    if (part === 'fill') {
      await expect.poll(async () => lefts(await read(), 'polygon', '#00ff00')).toEqual(shifted('polygon', '#00ff00'));
      expect(lefts(await read(), 'polygon', '#ff0000')).toEqual(lefts(before, 'polygon', '#ff0000'));
      expect(lefts(await read(), 'path')).toEqual(lefts(before, 'path'));
    } else {
      await expect.poll(async () => lefts(await read(), 'path')).toEqual(shifted('path'));
      expect(lefts(await read(), 'polygon')).toEqual(lefts(before, 'polygon'));
    }
    // Undo after the drop has settled: the editor ignores shortcuts while it is busy.
    await expect(page.locator('main.editor')).not.toHaveAttribute('inert', '');
    await page.keyboard.press('Control+z');
    await expect.poll(read).toEqual(before);
  }
  await expect(page.getByRole('alert')).toHaveCount(0);
});
