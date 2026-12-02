import { expect, test } from '@playwright/test';
import { newLayer, newProject, schemaVersionForSymbols, type Project, type Vector } from '../../packages/document/src';
import { symbolInstance } from '../../packages/geometry/src/symbols';
import { evaluate } from '../../packages/animation/src';
import { objectBounds } from '../../packages/geometry/src';

test('Visible unlocked layers uses the shared object and symbol Properties panels', async ({ page }) => {
  const project = newProject();
  project.width = 400;
  project.height = 300;
  const active = project.layers[0], owner = newLayer('Other layer');
  active.locked = true;
  owner.drawingMode = 'object';
  const shape: Vector = { id: 'rectangle', kind: 'rectangle', x: 35, y: 45, width: 65, height: 45,
    fill: '#ff0000', stroke: '#000000', strokeWidth: 0, rotation: 0, points: [] };
  const definition = { id: 'mark', name: 'Mark', width: 65, height: 45, shapes: [{ ...shape, x: 0, y: 0 }] };
  const instance = { ...symbolInstance(definition, 160, 80), opacity: 0.5 };
  project.symbols = [definition];
  const merge = newLayer('Merge paint');
  merge.drawingMode = 'merge';
  merge.keys[0].shapes = [{ ...shape, id: 'merge-fill', x: 30, y: 180 }];
  project.layers.push(owner, merge);
  owner.keys[0].shapes = [shape, instance];
  await page.addInitScript(project => localStorage.setItem('splash-recovery-v1',
    JSON.stringify({ project, folder: null, manifest: null })), project);
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await page.getByRole('combobox', { name: 'Zoom', exact: true }).selectOption('1');
  const selectionLayers = page.getByLabel('Selection layers', { exact: true });
  await selectionLayers.selectOption('visible');
  const stage = page.getByLabel('Drawing stage', { exact: true });
  const at = async (x: number, y: number) => {
    const box = (await stage.boundingBox())!;
    return [box.x + box.width / 2 - 200 + x, box.y + box.height / 2 - 150 + y] as const;
  };
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  await page.mouse.click(...await at(65, 65));
  const position = page.getByRole('region', { name: 'Position and size', exact: true });
  const align = page.getByRole('region', { name: 'Align and distribute', exact: true });
  await expect(position).toBeVisible();
  await expect(page.getByRole('region', { name: 'Transform', exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Group hierarchy', exact: true })).toBeVisible();
  const documentSettings = page.getByRole('region', { name: 'Document settings', exact: true });
  const x = position.getByLabel('Shape X', { exact: true });
  for (const mode of ['active', 'visible']) {
    await selectionLayers.selectOption(mode);
    await expect(x).toHaveValue('35');
    await expect(align).toBeVisible();
    await expect(page.getByLabel('Fill type', { exact: true })).toHaveValue('solid');
    await expect(documentSettings).toHaveCount(0);
  }
  await align.getByLabel('Align to stage', { exact: true }).check();
  await align.getByRole('button', { name: 'Align left', exact: true }).click();
  await expect(x).toHaveValue('0');
  await expect.poll(async () => (await read()).layers[1].keys[0].shapes[0].x).toBe(0);
  await x.fill('50');
  await x.press('Tab');
  await page.getByLabel('Fill type', { exact: true }).selectOption('linear');
  await expect(page.getByLabel('Gradient position 1', { exact: true })).toBeEnabled();
  await expect.poll(async () => (await read()).layers[1].keys[0].shapes[0]).toMatchObject({ x: 50, gradient: { kind: 'linear' } });
  await page.getByRole('button', { name: 'Flip horizontal', exact: true }).click();
  await expect.poll(async () => (await read()).layers[1].keys[0].shapes[0].transform?.[0]).toBe(-1);

  await page.mouse.click(...await at(55, 200));
  await expect(x).toHaveValue('30');
  await x.fill('45');
  await x.press('Tab');
  await expect.poll(async () => objectBounds((await read()).layers[2].keys[0].shapes[0]).left).toBe(45);
  await expect(position).toBeVisible();

  await page.mouse.click(...await at(183, 105));
  await expect(position).toHaveCount(0);
  await expect(page.getByLabel('Fill type', { exact: true })).toHaveCount(0);
  const panel = page.getByRole('region', { name: 'Symbol instance', exact: true });
  await expect(panel.getByLabel('Swap symbol')).toHaveValue('mark');
  const name = panel.getByLabel('Symbol instance name');
  await name.fill('Named from Properties');
  await name.press('Tab');
  await panel.getByLabel('Symbol playback').selectOption('single');
  const effect = page.getByLabel('Object opacity', { exact: true });
  await expect(effect).toHaveValue('50');
  await effect.fill('30');
  await effect.press('Tab');
  await expect.poll(async () => (await read()).layers[1].keys[0].shapes[1]).toMatchObject({
    instanceName: 'Named from Properties', symbolPlayback: { mode: 'single' }, opacity: .3,
  });
  await page.getByRole('button', { name: 'Opacity effect visibility', exact: true }).click();
  await expect.poll(async () => (await read()).layers[1].keys[0].shapes[1].instanceHiddenEffects).toEqual(['opacity']);
  for (const mode of ['active', 'visible']) {
    await selectionLayers.selectOption(mode);
    await expect(name).toHaveValue('Named from Properties');
    await expect(panel.getByLabel('Symbol playback')).toHaveValue('single');
    await expect(effect).toHaveValue('30');
    await expect(align).toBeVisible();
    await expect(documentSettings).toHaveCount(0);
  }
  expect((await read()).layers[0]).toEqual(active);
  await align.getByLabel('Align to stage', { exact: true }).check();
  await align.getByRole('button', { name: 'Align right', exact: true }).click();
  await expect.poll(async () => objectBounds((await read()).layers[1].keys[0].shapes[1]).right).toBe(400);
  await expect(name).toHaveValue('Named from Properties');
  await expect(effect).toHaveValue('30');
  expect((await read()).layers[0]).toEqual(active);
  await page.mouse.click(...await at(320, 200));
  await expect(panel).toHaveCount(0);
  await expect(align).toHaveCount(0);
  await expect(documentSettings).toBeVisible();
  await page.mouse.click(...await at(360, 105));
  await page.getByRole('button', { name: 'Edit symbol in stage context', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Save and return to scene', exact: true })).toBeVisible();
});

for (const kind of ['Graphic', 'Movie clip', 'Button'] as const)
  test(`${kind} rotation point is saved independently of symbol artwork`, async ({ page }) => {
    const project = newProject();
    project.width = 400;
    project.height = 300;
    const ink: Vector = { id: 'ink', kind: 'rectangle', x: 20, y: 10, width: 45, height: 32,
      fill: '#ff0000', stroke: '#000000', strokeWidth: 0, rotation: 0, points: [] };
    const definition = {
      id: 'pivot-test', name: 'Pivot test', width: 90, height: 80, shapes: [ink],
      ...(kind === 'Graphic' ? {} : { timeline: { duration: 1, keys: [] } }),
      ...(kind === 'Movie clip' ? { defaultPlayback: 'movie' as const } : {}),
      ...(kind === 'Button' ? { buttonStates: { up: 0, over: 0, down: 0, hit: 0 } } : {}),
    };
    project.symbols = [definition];
    project.layers[0].drawingMode = 'object';
    const instance = symbolInstance(definition, 100, 90);
    project.layers[0].keys[0].shapes = [instance];
    await page.addInitScript(project => {
      if (!sessionStorage.getItem('symbol-pivot-seeded')) {
        sessionStorage.setItem('symbol-pivot-seeded', '1');
        localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
      }
    }, project);
    const stage = page.getByLabel('Drawing stage', { exact: true });
    const open = async () => {
      await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
      await page.getByRole('combobox', { name: 'Zoom', exact: true }).selectOption('1');
      await page.getByLabel('Selection layers', { exact: true }).selectOption(kind === 'Movie clip' ? 'visible' : 'active');
    };
    await page.goto('/');
    await open();
    const at = async (x: number, y: number) => {
      const box = (await stage.boundingBox())!;
      return [box.x + box.width / 2 - 200 + x, box.y + box.height / 2 - 150 + y] as const;
    };
    const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
    const pivot = async () => (await read()).layers[0].keys[0].shapes[0].pivot;
    const panel = page.getByRole('region', { name: 'Symbol instance', exact: true });
    const x = panel.getByLabel('Rotation point X', { exact: true });
    const y = panel.getByLabel('Rotation point Y', { exact: true });
    await page.mouse.click(...await at(125, 110));
    await expect(x).toHaveValue('45');
    await expect(y).toHaveValue('40');
    await page.mouse.move(...await at(145, 130));
    await expect(stage).toHaveCSS('cursor', 'move');
    await page.mouse.down();
    await page.mouse.move(...await at(85, 70), { steps: 6 });
    await page.mouse.up();
    await expect.poll(pivot).toEqual({ x: -15, y: -20 });
    await expect(x).toHaveValue('-15');
    await x.fill('-30');
    await x.press('Tab');
    await expect.poll(pivot).toEqual({ x: -30, y: -20 });
    await page.mouse.move(...await at(70, 70));
    await expect(stage).toHaveCSS('cursor', 'move');

    await page.mouse.dblclick(...await at(125, 110));
    const save = page.getByRole('button', { name: 'Save and return to scene', exact: true });
    await expect(save).toBeVisible();
    await page.mouse.click(...await at(125, 110));
    await stage.press('ArrowRight');
    await save.click();
    await expect.poll(async () => (await read()).symbols![0].shapes[0].x).toBeGreaterThan(20);
    await expect.poll(pivot).toEqual({ x: -30, y: -20 });

    await page.reload();
    await open();
    await page.mouse.click(...await at(127, 110));
    await expect(x).toHaveValue('-30');
    await expect(y).toHaveValue('-20');
    await panel.getByRole('button', { name: 'Reset rotation point', exact: true }).click();
    await expect.poll(pivot).toBeUndefined();
    await expect(x).toHaveValue('45');
    await expect(y).toHaveValue('40');
    await stage.press('Control+z');
    await expect.poll(pivot).toEqual({ x: -30, y: -20 });
  });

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
  test(`symbol transform handles follow the displayed artwork in ${mode} layer mode`, async ({ page }) => {
    const project = newProject();
    project.width = 400;
    project.height = 300;
    project.duration = 3;
    const ink: Vector = { id: 'ink', kind: 'rectangle', x: 0, y: 0, width: 80, height: 70,
      rotation: 0, fill: '#ff0000', stroke: '#000000', strokeWidth: 0, points: [] };
    const pose = { ...ink, x: 115, y: 40, width: 36, height: 26 };
    const mask = newLayer('Internal mask');
    mask.keys[0].shapes = [{ ...pose, id: 'mask-ink' }];
    const definition = {
      id: 'clip', name: 'Changing artwork', width: 80, height: 70, shapes: [ink],
      timeline: { duration: 2, keys: [{ frame: 1, shapes: mode === 'visible'
        ? [pose, { ...pose, id: 'clipped-ink', x: 175 }] : [pose] }],
        ...(mode === 'visible' && { layers: [mask], layerMasks: [{ maskLayerId: mask.id, layerIds: ['@base'] }] }) },
    };
    project.symbols = [definition];
    project.schemaVersion = schemaVersionForSymbols(project.symbols, project.schemaVersion);
    const owner = mode === 'active' ? project.layers[0] : newLayer('Symbol');
    if (mode === 'visible') project.layers.push(owner);
    owner.drawingMode = 'object';
    const instance = symbolInstance(definition, 70, 60);
    instance.opacity = mode === 'active' ? 1 : 0;
    instance.symbolPlayback = mode === 'active' ? { mode: 'loop', firstFrame: 0 } : { mode: 'movie', firstFrame: 1 };
    owner.keys[0].shapes = [instance];
    await page.addInitScript(project => localStorage.setItem('splash-recovery-v1',
      JSON.stringify({ project, folder: null, manifest: null })), project);
    await page.goto('/');
    await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
    await page.getByRole('combobox', { name: 'Zoom', exact: true }).selectOption('1');
    await page.getByLabel('Selection layers', { exact: true }).selectOption(mode);
    const stage = page.getByLabel('Drawing stage', { exact: true });
    const timeline = page.getByLabel('Timeline frames', { exact: true });
    const box = (await stage.boundingBox())!;
    const at = (x: number, y: number) => [box.x + box.width / 2 - 200 + x, box.y + box.height / 2 - 150 + y] as const;
    const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
    await timeline.click({ position: { x: 27, y: 10 } });
    await page.mouse.click(...at(203, 113));
    const opacity = page.getByLabel('Object opacity', { exact: true });
    const crossSelection = page.getByRole('status').filter({ hasText: '1 cross-layer members selected' });
    const selection = mode === 'active' ? opacity : crossSelection;
    if (mode === 'active') {
      await opacity.fill('0');
      await opacity.press('Tab');
    }
    const hidden = () => read().then(saved =>
      saved.layers.find(layer => layer.id === owner.id)!.keys.flatMap(key => key.shapes)
        .find(shape => shape.opacity === 0));
    await expect.poll(hidden).toBeDefined();
    await page.mouse.move(...at(221, 113));
    await expect(stage).toHaveCSS('cursor', 'ew-resize', { timeout: 2000 });
    await page.mouse.click(...at(320, 200));
    await expect(selection).toHaveCount(0);
    const pixel = () => stage.evaluate((canvas: HTMLCanvasElement) => [...canvas.getContext('2d')!.getImageData(
      Math.round(canvas.width / 2 + 3 * devicePixelRatio),
      Math.round(canvas.height / 2 - 37 * devicePixelRatio), 1, 1).data]);
    await expect.poll(pixel).toEqual([255, 255, 255, 255]);
    await page.mouse.click(...at(120, 113));
    await expect(selection).toHaveCount(0);
    if (mode === 'visible') {
      await page.mouse.click(...at(260, 113));
      await expect(selection).toHaveCount(0);
    }
    await page.mouse.click(...at(203, 113));
    if (mode === 'active') await expect(opacity).toHaveValue('0');
    else await expect(crossSelection).toBeVisible();
    const transparent = await read();
    await page.mouse.move(...at(221, 113));
    await expect(stage).toHaveCSS('cursor', 'ew-resize', { timeout: 2000 });
    await page.mouse.down();
    await page.mouse.move(...at(257, 113), { steps: 5 });
    expect(await read()).toEqual(transparent);
    await page.mouse.up();
    await expect.poll(async () => {
      const saved = await read();
      return objectBounds(evaluate(saved, 1)[0]);
    }).toEqual({ left: 185, top: 100, right: 257, bottom: 126 });
    expect((await hidden())?.opacity).toBe(0);
    expect((await read()).symbols).toEqual(project.symbols);
    await stage.press('Control+z');
    await expect.poll(read).toEqual(transparent);
    if (mode === 'active') await stage.press('Control+z');
    await expect.poll(read).toEqual(project);
  });

for (const mode of ['active', 'visible'] as const)
  test(`Break apart removes parent effects and releases artwork in place in ${mode} layer mode`, async ({ page }) => {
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
    await stage.click({ button: 'right', position: position(115, 93) });
    const breakApart = page.getByRole('menuitem', { name: 'Break apart', exact: true });
    await expect(breakApart).toBeVisible({ timeout: 2500 });
    await breakApart.click();
    await expect.poll(async () => (await artwork()).map(shape => [shape.kind, shape.x, shape.y])).toEqual([
      ['rectangle', 100, 85], ['rectangle', 205, 85],
    ]);
    const pieces = await artwork();
    for (const piece of pieces) {
      expect(piece).toMatchObject({ groups: [], opacity: .8, transform: [1.5, 0, 0, 1] });
      expect(piece.blurRadius).toBeUndefined();
      expect(piece.tint).toBeUndefined();
      expect(piece.blendMode).toBeUndefined();
    }
    expect((await saved()).symbols).toEqual(project.symbols);

    await expect.poll(pixels).toEqual([[255, 51, 51, 255], [51, 51, 255, 255]]);
    if (mode === 'active') {
      expect((await saved()).opacityBindings).toBeUndefined();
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
