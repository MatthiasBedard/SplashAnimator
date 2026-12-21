import { sourceEditor, fillSource, expectSource } from './monaco-source';
import { expect, test } from '@playwright/test';
import { newProject, type Project, type Vector } from '../../packages/document/src';
import { frameScriptStarter } from '../../apps/editor/src/script-workspace';

function fixture() {
  const p = newProject();
  p.width = 200;
  p.height = 100;
  p.duration = 4;
  const art: Vector = {
    id: 'art',
    kind: 'rectangle',
    x: 0,
    y: 0,
    width: 20,
    height: 20,
    rotation: 0,
    fill: '#ff0000',
    stroke: '#000000',
    strokeWidth: 0,
    points: [],
  };
  p.symbols = [
    {
      id: 's',
      name: 'Local sources',
      width: 20,
      height: 20,
      shapes: [art],
      timeline: {
        duration: 3,
        keys: [{ frame: 1, shapes: [{ ...art, x: 10 }] }],
        frameScripts: [
          { frame: 0, source: 'throw new Error("symbol sources must stay inactive");' },
          { frame: 2, source: '\uFEFFlet incomplete =\r\n' },
        ],
      },
    },
  ];
  p.layers[0].keys = [
    {
      frame: 0,
      shapes: [
        {
          ...art,
          id: 'instance',
          kind: 'symbol',
          symbolId: 's',
          symbolPlayback: { mode: 'movie', firstFrame: 0 },
          x: 40,
          y: 20,
        },
      ],
    },
  ];
  return p;
}

test('timeline Script attaches a starter and saves on blur, tab switch and window exit', async ({ page }) => {
  const project = fixture();
  // Frame scripts and labels show on the layer that owns them, at one of that layer's keys.
  const layerId = project.layers[0].id;
  project.frameScripts = [{ frame: 0, source: 'timeline.stop();', layerId }];
  project.frameLabels = [{ frame: 0, name: 'intro', layerId }, { frame: 1, name: 'beat', layerId }];
  await page.addInitScript(project => localStorage.setItem(
    'splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }),
  ), project);
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const timeline = page.getByLabel('Timeline frames', { exact: true });
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  const pixel = (at: number, x: number, y: number) => timeline.evaluate((canvas: HTMLCanvasElement, { at, x, y }) => [
    ...canvas.getContext('2d')!.getImageData(
      Math.round((at * 18 + x) * devicePixelRatio),
      Math.round(y * devicePixelRatio), 1, 1,
    ).data,
  ], { at, x, y });
  // The script badge sits at the right of its cell.
  const badge = (at: number) => pixel(at, 15, 27);
  const color = [22, 78, 99, 255];
  await expect.poll(() => badge(0)).toEqual(color);
  await expect(timeline).toHaveAccessibleDescription(/Frame 1 of 4.*Frame script attached/);
  expect(await badge(1)).not.toEqual(color);

  await timeline.click({ button: 'right', position: { x: 27, y: 38 } });
  await expect(page.getByRole('menuitem', { name: 'Script…', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await timeline.click({ position: { x: 9, y: 10 } });
  await timeline.click({ button: 'right', position: { x: 27, y: 19 } });
  await page.getByRole('menuitem', { name: 'Script…', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Edit frame source', exact: true });
  await expect(editor.getByRole('heading', { name: 'TypeScript for main frame 2' })).toBeVisible();
  await expect(timeline).toHaveAccessibleDescription(/Frame 1 of 4/);
  const explorer = editor.getByRole('region', { name: 'Frame scripts', exact: true });
  const frameTwo = explorer.locator('[data-path="Frames/Frame 2"]');
  await expect(explorer.locator('[data-path="Frames/Frame 1"]')).toBeVisible();
  await expect(frameTwo).toBeVisible();
  await expectSource(sourceEditor(editor), frameScriptStarter);
  await expect.poll(async () => (await read()).frameScripts?.[1]?.source).toBe(frameScriptStarter);
  await expect.poll(() => badge(1)).toEqual(color);
  expect(await pixel(1, 11, 27)).toEqual(color);
  expect(await pixel(1, 8, 26)).not.toEqual(color);
  expect(await pixel(1, 10, 17)).not.toEqual(color);
  expect(await pixel(1, 1, 47)).toEqual([255, 210, 119, 255]);
  await fillSource(sourceEditor(editor), 'state.clicked = true;');
  expect((await read()).frameScripts?.[1]?.source).toBe(frameScriptStarter);
  await editor.getByRole('button', { name: 'Check TypeScript', exact: true }).focus();
  await expect.poll(async () => (await read()).frameScripts?.[1]?.source).toBe('state.clicked = true;');

  const [popup] = await Promise.all([
    page.waitForEvent('popup'),
    editor.getByRole('button', { name: 'Pop Out', exact: true }).click(),
  ]);
  const detached = popup.getByRole('dialog', { name: 'Edit frame source', exact: true });
  const detachedFrame = detached.locator('[data-path="Frames/Frame 2"]');
  await expect(detachedFrame).toBeVisible();
  await expectSource(sourceEditor(detached), 'state.clicked = true;');
  await fillSource(sourceEditor(detached), 'state.clicked = false;');
  expect((await read()).frameScripts?.[1]?.source).toBe('state.clicked = true;');
  await Promise.all([
    popup.waitForEvent('close'),
    detached.getByLabel('Script editor location').selectOption('canvas'),
  ]);
  await expect.poll(async () => (await read()).frameScripts?.[1]?.source).toBe('state.clicked = false;');
  await editor.getByRole('button', { name: 'Remove frame source', exact: true }).click();
  await expect(frameTwo).toHaveCount(0);
  await expect.poll(() => badge(1)).not.toEqual(color);
  await expect(explorer.getByRole('button', { name: 'Local sources', exact: true })).toBeVisible();
  await explorer.getByRole('button', { name: 'Frame 3', exact: true }).click();
  await expectSource(sourceEditor(editor), '\uFEFFlet incomplete =\r\n');
  await fillSource(sourceEditor(editor), 'timeline.play();');
  expect((await read()).symbols?.[0].timeline?.frameScripts?.[1].source).toBe('﻿let incomplete =\r\n');
  await editor.getByRole('tab', { name: 'Frame 2', exact: true }).click();
  await expect.poll(() => page.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project;
    return { main: saved.frameScripts, symbol: saved.symbols?.[0].timeline?.frameScripts?.[1] };
  })).toEqual({
    main: project.frameScripts,
    symbol: { frame: 2, source: '\uFEFFtimeline.play();' },
  });
  await explorer.getByRole('button', { name: 'Frame 3', exact: true }).click();
  const [separate] = await Promise.all([
    page.waitForEvent('popup'),
    editor.getByRole('button', { name: 'Pop Out', exact: true }).click(),
  ]);
  const separateEditor = separate.getByRole('dialog', { name: 'Edit frame source', exact: true });
  await fillSource(sourceEditor(separateEditor), 'timeline.stop();');
  await Promise.all([separate.waitForEvent('close'), separate.evaluate(() => window.close())]);
  await expect.poll(async () => (await read()).symbols?.[0].timeline?.frameScripts?.[1].source)
    .toBe('\uFEFFtimeline.stop();');
  // Closing a floating script window closes its editor too.
  await expect(editor).toHaveCount(0);
});
test('root source Apply Undo and recovery preserve complete inactive symbol-local bodies', async ({
  page,
}) => {
  const p = fixture(),
    errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript((p) => {
    if (!sessionStorage.getItem('symbol-source-initialized')) {
      localStorage.setItem(
        'splash-recovery-v1',
        JSON.stringify({ project: p, folder: null, manifest: null }),
      );
      sessionStorage.setItem('symbol-source-initialized', 'true');
    }
  }, p);
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const read = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  await page.getByRole('button', { name: 'Control', exact: true }).click();
  await page.getByRole('button', { name: 'Edit current frame source…', exact: true }).click();
  const d = page.getByRole('dialog', { name: 'Edit frame source', exact: true });
  await fillSource(sourceEditor(d), 'timeline.stop();');
  await d.getByRole('button', { name: 'Apply frame source', exact: true }).click();
  await expect(d.getByRole('status')).toContainText('Frame source applied');
  const saved = await read();
  expect(saved.symbols).toEqual(p.symbols);
  expect(saved.layers).toEqual(p.layers);
  // The applied script names the layer it belongs to.
  expect(saved.frameScripts).toEqual([{ frame: 0, source: 'timeline.stop();', layerId: p.layers[0].id }]);
  await d.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await page.getByLabel('Drawing stage', { exact: true }).focus();
  await page.keyboard.press('Control+z');
  await expect.poll(read).toEqual(p);
  await page.keyboard.press('Control+Shift+z');
  await expect.poll(read).toEqual(saved);
  await page.reload();
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  expect((await read()).symbols).toEqual(p.symbols);
  expect(errors).toEqual([]);
});

test('the scene’s frame scripts are listed and edited from inside a symbol, then saved with it', async ({ page }) => {
  const project = fixture();
  project.frameScripts = [{ frame: 0, source: 'timeline.stop();' }];
  await page.addInitScript(project => {
    if (sessionStorage.getItem('scene-scripts-seeded')) return;
    sessionStorage.setItem('scene-scripts-seeded', '1');
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
  }, project);
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  await page.locator('#dock-body-library').getByRole('option', { name: 'Library item Local sources', exact: true }).dblclick();
  const workspace = page.getByRole('main', { name: 'Symbol editing workspace', exact: true });
  await expect(workspace).toBeVisible();
  const timeline = page.getByLabel('Timeline frames', { exact: true });
  await timeline.click({ button: 'right', position: { x: 9, y: 38 } });
  await page.getByRole('menuitem', { name: 'Script…', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Edit frame source', exact: true });
  const explorer = editor.getByRole('region', { name: 'Frame scripts', exact: true });
  const sceneFrame = explorer.locator('[data-path="Frames/Scene/Frame 1"]');
  await expect(sceneFrame).toBeVisible();
  await sceneFrame.click();
  await expectSource(sourceEditor(editor), 'timeline.stop();');
  await fillSource(sourceEditor(editor), 'timeline.play();');
  await editor.getByRole('button', { name: 'Check TypeScript', exact: true }).focus();
  // Still a draft: the scene changes when the symbol is saved.
  await page.waitForTimeout(300);
  expect((await read()).frameScripts).toEqual([{ frame: 0, source: 'timeline.stop();' }]);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Save and return to scene', exact: true }).click();
  await expect(workspace).toHaveCount(0);
  await expect.poll(async () => (await read()).frameScripts).toEqual([{ frame: 0, source: 'timeline.play();' }]);
});
