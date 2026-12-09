import { expect, test } from '@playwright/test';
import { newProject, validateProject } from '../../packages/document/src';

// Play moves only the playhead. A frame clicked before Play stays the only selected frame
// instead of anchoring a range that grows with every played frame.
test('playing the timeline after clicking a frame selects no frame range', async ({ page }) => {
  const project = newProject();
  project.duration = 48;
  validateProject(project);
  await page.addInitScript(project => {
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
  }, project);
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Recover changes', exact: true })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const grid = page.getByLabel('Timeline frames', { exact: true });
  const box = (await grid.boundingBox())!;
  await page.mouse.click(box.x + 2 * 18 + 8, box.y + 39);
  await expect(grid).toHaveAccessibleDescription(/^Frame 3 of 48\./);
  await page.getByRole('button', { name: 'Play animation', exact: true }).click();
  await expect(grid).not.toHaveAccessibleDescription(/^Frame 3 of 48\./);
  await page.waitForTimeout(400);
  await page.getByRole('button', { name: 'Stop playback', exact: true }).click();
  await expect(grid).toHaveAccessibleDescription(/^Frame \d+ of 48\. Layer Layer 1\. Previous frame/);
});
