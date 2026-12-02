import { expect, test } from '@playwright/test';
import { newLayer, newProject, type Project, type Vector } from '../../packages/document/src';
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

for (const mode of ['active', 'visible'] as const)
  test(`Break apart releases filtered symbol artwork in place in ${mode} layer mode`, async ({ page }) => {
    const project = newProject();
    project.width = 400;
    project.height = 300;
    project.duration = 3;
    const art: Vector = {
      id: 'red', kind: 'rectangle', x: 20, y: 20, width: 25, height: 20, rotation: 0,
      points: [], fill: '#ff0000', stroke: '#000000', strokeWidth: 0, opacity: .8,
    };
    const clip = {
      id: 'clip', name: 'Filtered artwork', width: 90, height: 80,
      shapes: [{ ...art, x: 0 }], timeline: {
        duration: 2, keys: [{ frame: 1, shapes: [art, { ...art, id: 'blue', x: 90, fill: '#0000ff' }] }],
      },
    };
    project.symbols = [clip];
    const instance: Vector = {
      ...symbolInstance(clip, 70, 65), width: 135, opacity: .65,
      symbolPlayback: { mode: mode === 'active' ? 'single' : 'movie', firstFrame: 1 },
      instanceBlur: { x: 4, y: 0 }, instanceTint: { color: '#00ff00', amount: .25 }, instanceBlend: 'multiply',
    };
    const owner = mode === 'active' ? project.layers[0] : newLayer('Clip artwork');
    if (mode === 'visible') project.layers.push(owner);
    owner.drawingMode = 'object';
    owner.keys[0].shapes = [instance];
    if (mode === 'active') project.opacityBindings = [{
      layerId: owner.id, shapeId: instance.id, start: 0, end: 2, keys: [
        { frame: 0, opacity: .5 }, { frame: 2, opacity: .75 },
      ],
    }];
    await page.addInitScript(project => localStorage.setItem('splash-recovery-v1',
      JSON.stringify({ project, folder: null, manifest: null })), project);
    await page.goto('/');
    await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
    await page.getByRole('combobox', { name: 'Zoom', exact: true }).selectOption('1');
    await page.getByLabel('Selection layers', { exact: true }).selectOption(mode);
    const stage = page.getByLabel('Drawing stage', { exact: true });
    const box = (await stage.boundingBox())!;
    const position = (x: number, y: number) => ({ x: box.width / 2 - 200 + x, y: box.height / 2 - 150 + y });
    const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
    const artwork = async () => (await saved()).layers.find(layer => layer.id === owner.id)!.keys[0].shapes;
    const pixels = () => stage.evaluate((canvas: HTMLCanvasElement) => [115, 220].map(x => [...canvas.getContext('2d')!.getImageData(
      Math.round(canvas.width / 2 + (x - 200) * devicePixelRatio),
      Math.round(canvas.height / 2 - 57 * devicePixelRatio), 1, 1).data]));

    await expect.poll(async () => (await pixels()).every(pixel => pixel.some(channel => channel < 255))).toBe(true);
    const originalPixels = await pixels();
    await stage.click({ button: 'right', position: position(115, 93) });
    const breakApart = page.getByRole('menuitem', { name: 'Break apart', exact: true });
    await expect(breakApart).toBeVisible({ timeout: 2500 });
    await breakApart.click();
    await expect.poll(async () => (await artwork()).map(shape => [shape.kind, shape.x, shape.y])).toEqual([
      ['rectangle', 100, 85], ['rectangle', 205, 85],
    ]);
    const pieces = await artwork();
    for (const piece of pieces) expect(piece).toMatchObject({
      groups: [], opacity: .8 * instance.opacity!, blurRadius: instance.instanceBlur,
      tint: instance.instanceTint, blendMode: instance.instanceBlend, transform: [1.5, 0, 0, 1],
    });
    expect((await saved()).symbols).toEqual(project.symbols);

    await expect.poll(async () => Math.max(...(await pixels()).flatMap((pixel, i) =>
      pixel.map((channel, j) => Math.abs(channel - originalPixels[i][j]))))).toBeLessThanOrEqual(2);
    if (mode === 'active') {
      expect((await saved()).opacityBindings).toEqual(pieces.map(piece => ({
        layerId: owner.id, shapeId: piece.id, start: 0, end: 2, keys: [
          { frame: 0, opacity: .5 * .8 }, { frame: 2, opacity: .75 * .8 },
        ],
      })));
    } else {
      await stage.click({ position: position(330, 210) });
      await stage.click({ position: position(220, 93) });
      await stage.press('Delete');
      await expect.poll(artwork).toEqual([pieces[0]]);
      await stage.press('Control+z');
      await expect.poll(artwork).toEqual(pieces);
    }
    await stage.press('Control+z');
    await expect.poll(artwork).toEqual([instance]);
    expect((await saved()).opacityBindings).toEqual(project.opacityBindings);
  });
