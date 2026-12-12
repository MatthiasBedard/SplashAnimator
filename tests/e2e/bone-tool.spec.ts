import { expect, test } from '@playwright/test';
import { newProject, type Project, type Vector } from '../../packages/document/src';

function box(id: string, x: number, fill: string): Vector {
  return { id, kind: 'rectangle', x, y: 40, width: 40, height: 20, rotation: 0, fill, stroke: '#000000',
    strokeWidth: 0, drawingMode: 'object', points: [] };
}

test('Bone tool joins instances, poses them with IK, takes drawing and bone settings, and deletes bones', async ({ page }) => {
  const p = newProject();
  p.width = 300;
  p.height = 200;
  p.duration = 20;
  p.layers[0].drawingMode = 'object';
  p.layers[0].keys[0].shapes = [box('A', 40, '#cc3333'), box('B', 120, '#33aa55'), box('C', 200, '#3355cc')];
  await page.addInitScript(project => {
    if (!localStorage.getItem('splash-recovery-v1'))
      localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
  }, p);
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  const splash = page.getByRole('button', { name: 'Open editor', exact: true });
  const recover = page.getByRole('button', { name: 'Recover changes', exact: true });
  await expect(splash.or(recover)).toBeVisible({ timeout: 30_000 });
  if (await splash.isVisible()) await splash.click();
  await recover.click();
  await page.getByRole('combobox', { name: 'Zoom', exact: true }).selectOption('1');
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  const stage = page.getByLabel('Drawing stage', { exact: true });
  const at = async ([x, y]: [number, number]) => {
    const rect = (await stage.boundingBox())!;
    return [rect.x + rect.width / 2 + x - 150, rect.y + rect.height / 2 + y - 100] as const;
  };
  const drag = async (from: [number, number], to: [number, number], shift = false) => {
    const [ax, ay] = await at(from), [bx, by] = await at(to);
    if (shift) await page.keyboard.down('Shift');
    await page.mouse.move(ax, ay);
    await page.mouse.down();
    for (let i = 1; i <= 8; i++) await page.mouse.move(ax + (bx - ax) * i / 8, ay + (by - ay) * i / 8);
    await page.mouse.up();
    if (shift) await page.keyboard.up('Shift');
  };

  await stage.focus();
  await page.keyboard.press('m');
  // Shoulder in A, elbow in B, then a forearm from the elbow joint to C.
  await drag([45, 50], [140, 50]);
  await expect.poll(async () => (await read()).layers.length).toBe(2);
  await drag([140, 50], [220, 50]);
  await expect.poll(async () => (await read()).layers[1].armature?.bones.length).toBe(2);
  let saved = await read();
  const armature = saved.layers[1].armature!;
  expect(saved.layers[0].keys[0].shapes).toEqual([]);
  expect(armature.bindings).toEqual([
    { shapeId: 'A', boneId: armature.bones[0].id },
    { shapeId: 'B', boneId: armature.bones[1].id },
    { shapeId: 'C', boneId: armature.bones[1].id },
  ]);
  await expect(page.getByRole('combobox', { name: 'Selected bone' })).toBeVisible();

  // Go to frame 10 and drag the forearm tail down: IK bends both bones and adds a pose keyframe.
  await page.getByLabel('Timeline frames', { exact: true }).click({ position: { x: 9 * 18 + 9, y: 40 } });
  await expect(page.getByText('Frame 10 of 20.', { exact: false })).toBeVisible();
  // Posing uses the Selection tool, as in Flash; the Bone tool would start a new bone at the tail.
  await stage.focus();
  await page.keyboard.press('v');
  await drag([220, 50], [150, 140]);
  await expect.poll(async () => (await read()).layers[1].armature?.poses.length).toBe(2);
  saved = await read();
  const layer = saved.layers[1];
  expect(layer.armature!.poses.map(pose => pose.frame)).toEqual([0, 9]);
  expect(layer.keys.map(key => key.frame)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
  const [shoulder, elbow] = layer.armature!.poses[1].angles;
  expect(Math.abs(shoulder) + Math.abs(elbow)).toBeGreaterThan(20);

  // Undo removes the pose; redo brings it back.
  await stage.focus();
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await read()).layers[1].armature?.poses.length).toBe(1);
  await page.keyboard.press('Control+Shift+z');
  await expect.poll(async () => (await read()).layers[1].armature?.poses.length).toBe(2);

  // Timeline commands treat the pose span like a tween: Insert frame stretches it, and its easing
  // comes from the same presets and curve lane as tweens.
  const frames = page.getByLabel('Timeline frames', { exact: true });
  const menuItem = (name: string) => page.getByRole('menuitem', { name, exact: true });
  await frames.click({ position: { x: 4 * 18 + 9, y: 40 }, button: 'right' });
  await menuItem('Insert frame').click();
  await expect.poll(async () => (await read()).layers[1].armature?.poses.map(pose => pose.frame)).toEqual([0, 10]);
  expect((await read()).layers[1].keys.length).toBe(11);
  await frames.click({ position: { x: 2 * 18 + 9, y: 40 }, button: 'right' });
  await menuItem('Pose easing').hover();
  await menuItem('Ease in').click();
  await expect.poll(async () => (await read()).layers[1].armature?.poses[0].curve).toBe('in');
  await frames.click({ position: { x: 2 * 18 + 9, y: 40 }, button: 'right' });
  await menuItem('Edit pose easing curve').click();
  await expect(page.getByText('Pose easing', { exact: true }).first()).toBeVisible();
  await frames.click({ position: { x: 2 * 18 + 9, y: 40 }, button: 'right' });
  await menuItem('Hide pose easing curve').click();
  await stage.focus();
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await read()).layers[1].armature?.poses.map(pose => [pose.frame, pose.curve]))
    .toEqual([[0, undefined], [9, undefined]]);
  expect((await read()).layers[1].keys.length).toBe(10);

  // Joint limits from the panel.
  await page.getByRole('combobox', { name: 'Selected bone' }).selectOption({ label: 'Bone_2' });
  await page.getByLabel('Bone name', { exact: true }).fill('Forearm');
  await page.getByLabel('Bone name', { exact: true }).press('Enter');
  await expect.poll(async () => (await read()).layers[1].armature?.bones[1].name).toBe('Forearm');

  // Pin and spring settings from the panel.
  await page.getByLabel('Pin bone', { exact: true }).check();
  await expect.poll(async () => (await read()).layers[1].armature?.bones[1].pinned).toBe(true);
  await page.getByLabel('Pin bone', { exact: true }).uncheck();
  await expect.poll(async () => (await read()).layers[1].armature?.bones[1].pinned).toBeUndefined();
  await page.getByLabel('Joint X translation enabled', { exact: true }).check();
  await expect.poll(async () => (await read()).layers[1].armature?.bones[1].slideX).toEqual({ min: -20, max: 20 });

  // Drawing on a posed frame adds the new artwork to the rig: it follows the nearest bone.
  await stage.focus();
  await page.keyboard.press('r');
  await drag([20, 150], [40, 170]);
  await expect.poll(async () => (await read()).layers[1].armature?.artwork.length).toBe(4);
  saved = await read();
  const added = saved.layers[1].armature!.artwork.find(shape => !['A', 'B', 'C'].includes(shape.id))!;
  expect(saved.layers[1].armature!.bindings.some(binding => binding.shapeId === added.id)).toBe(true);
  expect(saved.layers[1].keys[0].shapes.some(shape => shape.id === added.id)).toBe(true);
  expect(saved.layers[1].keys.length).toBe(10);

  // Deleting the root removes the armature and keeps the animation as keys.
  await page.getByRole('combobox', { name: 'Selected bone' }).selectOption({ label: 'Bone_1' });
  await page.getByRole('button', { name: 'Delete bone', exact: true }).click();
  await expect.poll(async () => (await read()).layers[1].armature).toBeUndefined();
  expect((await read()).layers[1].keys.length).toBe(10);
});
