import { expect, test } from '@playwright/test';
import { newProject, type Project, type Vector } from '../../packages/document/src';
import { symbolInstance } from '../../packages/geometry/src/symbols';

for (const mode of ['active', 'visible'] as const)
  test(`Movie Clip selection follows displayed artwork in ${mode} layer mode`, async ({ page }) => {
    const project = newProject();
    project.width = 400;
    project.height = 300;
    project.duration = 3;
    const art: Vector = {
      id: 'ink', kind: 'ellipse', x: 0, y: 0, width: 28, height: 24, rotation: 0,
      points: [], fill: '#ff0000', stroke: '#000000', strokeWidth: 0,
    };
    const clip = {
      id: 'clip', name: 'Moving artwork', width: 90, height: 80, defaultPlayback: 'movie' as const,
      shapes: [art], timeline: { duration: 2, keys: [{ frame: 1, shapes: [{ ...art, x: 115, y: 20 }] }] },
    };
    project.symbols = [clip];
    const instance = symbolInstance(clip, 80, 70);
    const layer = project.layers[0];
    layer.drawingMode = 'object';
    layer.keys = [
      { frame: 0, shapes: [instance] },
      { frame: 1, shapes: [{ ...instance, symbolPlayback: { mode: 'movie', firstFrame: 1 } }] },
    ];
    await page.addInitScript(project => localStorage.setItem('splash-recovery-v1',
      JSON.stringify({ project, folder: null, manifest: null })), project);
    await page.goto('/');
    await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
    await page.getByRole('combobox', { name: 'Zoom', exact: true }).selectOption('1');
    await page.getByLabel('Selection layers', { exact: true }).selectOption(mode);
    const stage = page.getByLabel('Drawing stage', { exact: true });
    const timeline = page.getByLabel('Timeline frames', { exact: true });
    const box = (await stage.boundingBox())!;
    const position = (x: number, y: number) => ({ x: box.width / 2 - 200 + x, y: box.height / 2 - 150 + y });
    const saved = () => page.evaluate(() => (JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project)
      .layers[0].keys[1].shapes);
    await timeline.click({ position: { x: 27, y: 38 } });

    await stage.click({ position: position(94, 82) });
    await stage.press('Delete');
    expect(await saved()).toEqual(layer.keys[1].shapes);

    await stage.click({ position: position(210, 102) });
    await stage.press('Delete');
    await expect.poll(saved).toEqual([]);
    await stage.press('Control+z');
    await expect.poll(saved).toEqual(layer.keys[1].shapes);

    const start = position(192, 87), end = position(226, 118);
    await page.mouse.move(box.x + start.x, box.y + start.y);
    await page.mouse.down();
    await page.mouse.move(box.x + end.x, box.y + end.y, { steps: 5 });
    await page.mouse.up();
    await stage.press('Delete');
    await expect.poll(saved).toEqual([]);
  });
