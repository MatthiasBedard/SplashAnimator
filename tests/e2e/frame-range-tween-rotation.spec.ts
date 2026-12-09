import { test, expect } from '@playwright/test';
import { liveSplitFixture } from '../live-motion-split-fixture';
import type { Project } from '../../packages/document/src';

test('Keyframe and Frame Range panels edit the motion tween rotation as one undo step', async ({ page }) => {
  await page.setViewportSize({ width: 1500, height: 1100 });
  const p = liveSplitFixture();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript((p) => {
    if (!sessionStorage.getItem('seeded')) {
      sessionStorage.setItem('seeded', 'yes');
      localStorage.setItem('splash-recovery-v1', JSON.stringify({ project: p, folder: null, manifest: null }));
    }
  }, p);
  await page.goto('/');
  const splash = page.getByRole('button', { name: 'Open editor', exact: true });
  const recover = page.getByRole('button', { name: 'Recover changes', exact: true });
  await expect(splash.or(recover).first()).toBeVisible();
  if (await splash.isVisible()) await splash.click();
  await recover.click();
  const read = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);

  const timeline = page.getByLabel('Timeline frames', { exact: true });
  const cell = (at: number, modifiers: ('Shift')[] = []) =>
    timeline.click({ position: { x: 18 * at + 8, y: 40 }, modifiers });
  const direction = page.getByLabel('Tween rotation direction', { exact: true });
  await cell(0);
  await expect(direction).toBeVisible();
  await expect(direction).toHaveValue('shortest');
  await expect(page.getByLabel('Tween rotation extra turns', { exact: true })).toHaveCount(0);

  await direction.selectOption('clockwise');
  await expect.poll(async () => (await read()).layers[0].liveMotionSpans![0].rotation).toEqual({
    direction: 'clockwise',
    turns: 0,
  });
  const turns = page.getByLabel('Tween rotation extra turns', { exact: true });
  await turns.fill('2');
  await turns.press('Enter');
  await expect.poll(async () => (await read()).layers[0].liveMotionSpans![0].rotation?.turns).toBe(2);

  await page.getByLabel('Drawing stage', { exact: true }).focus();
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await read()).layers[0].liveMotionSpans![0].rotation?.turns).toBe(0);
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await read()).layers[0].liveMotionSpans![0].rotation).toBeUndefined();
  await expect(direction).toHaveValue('shortest');

  // A frame range inside the tween shows it once; a frame after the tween hides it.
  await cell(2);
  await cell(4, ['Shift']);
  await expect(direction).toHaveCount(1);
  await cell(10);
  await expect(direction).toHaveCount(0);
  expect(errors).toEqual([]);
});
