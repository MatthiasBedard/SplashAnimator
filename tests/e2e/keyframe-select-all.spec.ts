import { expect, test, type Page } from '@playwright/test';
import { newLayer, newProject, type Project, type Vector } from '../../packages/document/src';

const box = (id: string, x: number, fill: string): Vector => ({
  id, kind: 'rectangle', x, y: 60, width: 40, height: 40, rotation: 0, fill, stroke: '#000000', strokeWidth: 0, points: [],
});
async function open(page: Page, lockLower = false) {
  const p = newProject();
  p.width = 400;
  p.height = 280;
  p.duration = 12;
  p.layers = [newLayer('Lower'), newLayer('Upper')];
  p.layers[0].id = 'lower';
  p.layers[1].id = 'upper';
  p.layers[0].keys = [{ frame: 0, shapes: [box('lower', 300, '#00aa00')] }];
  p.layers[0].locked = lockLower;
  p.layers[1].keys = [
    { frame: 0, shapes: [box('a', 40, '#ff0000')] },
    { frame: 4, shapes: [box('b', 100, '#0000ff'), box('c', 160, '#0000ff'), box('d', 220, '#0000ff')] },
  ];
  await page.addInitScript(
    (p) => localStorage.setItem('splash-recovery-v1', JSON.stringify({ project: p, folder: null, manifest: null })),
    p,
  );
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const b = (await page.getByLabel('Timeline frames').boundingBox())!;
  // Rows run from the top layer down, under the 25 px frame ruler.
  const cell = async (frame: number, row = 0, shift = false) => {
    if (shift) await page.keyboard.down('Shift');
    await page.mouse.click(b.x + frame * 18 + 9, b.y + 40 + row * 28);
    if (shift) await page.keyboard.up('Shift');
  };
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  const setPreference = async (on: boolean) => {
    await page.getByRole('button', { name: 'File', exact: true }).click();
    await page.getByRole('button', { name: 'Preferences…', exact: true }).click();
    const preferences = page.getByRole('dialog', { name: 'Preferences', exact: true });
    await preferences.getByLabel('Select all on keyframe select', { exact: true }).setChecked(on);
    await page.keyboard.press('Escape');
    await expect(preferences).toHaveCount(0);
  };
  return { p, cell, read, setPreference };
}

test('a keyframe click only moves the playhead until the preference is turned on', async ({ page }) => {
  const f = await open(page);
  await f.cell(4);
  await expect(page.getByText('Frame 5 / 12', { exact: true })).toBeVisible();
  await expect(page.getByText('3 objects', { exact: true })).toHaveCount(0);
  await expect(page.getByLabel('Shape X', { exact: true })).toHaveCount(0);

  await f.setPreference(true);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('splash-editor-preferences-v1')!).selectAllOnKeyframe)).toBe(true);
  await f.cell(0);
  await expect(page.getByText('Frame 1 / 12', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Shape X', { exact: true })).toHaveValue('40');
  await f.cell(4);
  await expect(page.getByText('Frame 5 / 12', { exact: true })).toBeVisible();
  await expect(page.getByText('3 objects', { exact: true })).toBeVisible();
  // The other layer's keyframe selects that layer's artwork.
  await f.cell(0, 1);
  await expect(page.getByLabel('Shape X', { exact: true })).toHaveValue('300');
  expect(await f.read()).toEqual(f.p);

  // The selection is the artwork's: Delete on the stage removes all of it from that keyframe.
  await f.cell(4);
  await expect(page.getByText('3 objects', { exact: true })).toBeVisible();
  await page.getByLabel('Drawing stage', { exact: true }).press('Delete');
  await expect.poll(async () => (await f.read()).layers[1].keys.map(key => key.shapes.map(shape => shape.id)))
    .toEqual([['a'], []]);
  expect((await f.read()).layers[0]).toEqual(f.p.layers[0]);

  await f.setPreference(false);
  await f.cell(0);
  await expect(page.getByText('Frame 1 / 12', { exact: true })).toBeVisible();
  await expect(page.getByLabel('Shape X', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('with the preference on, a frame between keyframes, a frame range and a locked layer select no artwork', async ({ page }) => {
  await page.addInitScript(() => {
    if (!localStorage.getItem('splash-editor-preferences-v1'))
      localStorage.setItem('splash-editor-preferences-v1', JSON.stringify({ selectAllOnKeyframe: true }));
  });
  const f = await open(page, true);
  const selection = page.getByLabel('Shape X', { exact: true });
  await f.cell(4);
  await expect(page.getByText('3 objects', { exact: true })).toBeVisible();
  // Frame 7 shows the keyframe at frame 5 but is not a keyframe itself.
  await f.cell(6);
  await expect(page.getByText('Frame 7 / 12', { exact: true })).toBeVisible();
  await expect(page.getByText('3 objects', { exact: true })).toHaveCount(0);
  await expect(selection).toHaveCount(0);
  await f.cell(0);
  await expect(selection).toHaveValue('40');
  await f.cell(4, 0, true);
  await expect(page.getByText('Frames 1–5 · 5 selected', { exact: true })).toBeVisible();
  await expect(selection).toHaveCount(0);
  await expect(page.getByText('3 objects', { exact: true })).toHaveCount(0);
  // The lower layer is locked.
  await f.cell(0, 1);
  await expect(page.getByText('Frame 1 / 12', { exact: true })).toBeVisible();
  await expect(selection).toHaveCount(0);
  expect(await f.read()).toEqual(f.p);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('with the preference on, a keyframe click selects its artwork when selecting across visible layers', async ({ page }) => {
  await page.addInitScript(() => {
    if (!localStorage.getItem('splash-editor-preferences-v1'))
      localStorage.setItem('splash-editor-preferences-v1', JSON.stringify({ selectAllOnKeyframe: true }));
  });
  const f = await open(page);
  await page.getByLabel('Layers to select from', { exact: true }).selectOption('visible');
  await f.cell(4);
  await expect(page.getByText('Frame 5 / 12', { exact: true })).toBeVisible();
  await expect(page.getByText('3 cross-layer members selected', { exact: true })).toBeVisible();
  await f.cell(6);
  await expect(page.getByText('3 cross-layer members selected', { exact: true })).toHaveCount(0);
  expect(await f.read()).toEqual(f.p);
  await expect(page.getByRole('alert')).toHaveCount(0);
});
