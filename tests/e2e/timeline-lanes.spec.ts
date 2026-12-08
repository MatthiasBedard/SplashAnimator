import { test, expect, type Page } from '@playwright/test';
import { newProject, newLayer, type Project } from '../../packages/document/src';

function fixture() {
  const p = newProject();
  p.width = 300;
  p.height = 200;
  p.duration = 24;
  p.fps = 8;
  const art = { id: 'art', kind: 'rectangle' as const, x: 20, y: 30, width: 40, height: 40, rotation: 0,
    fill: '#ff0000', stroke: '#000000', strokeWidth: 0, points: [] };
  p.layers[0].name = 'Artwork';
  p.layers[0].keys = [{ frame: 0, shapes: [art] }, { frame: 16, shapes: [{ ...structuredClone(art), x: 200 }] }];
  p.layers[0].liveMotionSpans = [{ id: 'move', start: 0, end: 16, ease: 'linear' }];
  const sound = newLayer('Sound', p.layers);
  sound.keys = [{ frame: 0, shapes: [] }];
  p.layers.push(sound);
  p.assets.push({ id: 'beep', path: 'assets/audio/beep.wav',
    audio: { name: 'beep.wav', format: 'pcm16-wav', sampleRate: 8000, channels: 2, frames: 16000 } });
  p.audioClips = [{ id: 'clip', assetId: 'beep', layerId: sound.id, startFrame: 0, offsetSamples: 0, gain: 1 }];
  return p;
}

async function setup(page: Page, p: Project) {
  await page.addInitScript(p => localStorage.setItem('splash-recovery-v1',
    JSON.stringify({ project: p, folder: null, manifest: null })), p);
  await page.goto('/');
  const splash = page.getByRole('button', { name: 'Open editor', exact: true });
  const recover = page.getByRole('button', { name: 'Recover changes', exact: true });
  await expect(splash.or(recover).first()).toBeVisible({ timeout: 30_000 });
  if (await splash.isVisible()) await splash.click();
  await recover.click();
  return () => page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
}

test('tween lane: expand, pick a template, edit the curve and resize', async ({ page }) => {
  const read = await setup(page, fixture());
  const expand = page.getByRole('button', { name: 'Expand Artwork editing lanes', exact: true });
  await expect(expand).toBeVisible();
  await expand.click();
  const template = page.getByRole('combobox', { name: 'Tween easing easing template', exact: true });
  await expect(template).toHaveValue('linear');

  await template.selectOption('back-out');
  await expect.poll(async () => {
    const ease = (await read()).layers[0].liveMotionSpans![0].ease;
    return typeof ease === 'object' && ease.kind === 'curve' ? ease.preset : ease;
  }).toBe('back-out');
  await expect(template).toHaveValue('back-out');

  // Clicking inside the tween adds a point; dragging it turns the template into Custom.
  const lane = page.locator('[data-lane="tween"]');
  const box = (await lane.boundingBox())!;
  const span = (await lane.locator('[data-curve-segment="move"] rect.span').boundingBox())!;
  const x = span.x + span.width * 0.5;
  await page.mouse.move(x, box.y + box.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(x, box.y + box.height * 0.2, { steps: 4 });
  await page.mouse.up();
  await expect(template).toHaveValue('custom');
  const edited = (await read()).layers[0].liveMotionSpans![0].ease;
  expect(typeof edited === 'object' && edited.kind === 'curve' && edited.points.length).toBe(4);
  expect(typeof edited === 'object' && edited.kind === 'curve' && edited.preset).toBeFalsy();

  // Drag the lane's bottom border to make it taller.
  const handle = page.getByRole('separator', { name: 'Resize Tween easing', exact: true });
  const h = (await handle.boundingBox())!;
  await page.mouse.move(h.x + 20, h.y + h.height / 2);
  await page.mouse.down();
  await page.mouse.move(h.x + 20, h.y + h.height / 2 + 60, { steps: 3 });
  await page.mouse.up();
  await expect.poll(async () => Math.round((await lane.boundingBox())!.height)).toBe(Math.round(box.height + 60));

  // Undo restores the template curve.
  await page.keyboard.press('Control+z');
  await expect(template).toHaveValue('back-out');

  await expand.or(page.getByRole('button', { name: 'Collapse Artwork editing lanes', exact: true })).click();
  await expect(lane).toHaveCount(0);
});

test('sound lane: draw a volume line, then split left and right channels', async ({ page }) => {
  const read = await setup(page, fixture());
  await page.getByRole('button', { name: 'Expand Sound editing lanes', exact: true }).click();
  const lane = page.locator('[data-lane="volume"]');
  await expect(lane).toBeVisible();
  const span = (await lane.locator('rect.span').boundingBox())!;
  await page.mouse.click(span.x + span.width * 0.5, span.y + span.height * 0.5);
  await expect.poll(async () => (await read()).audioClips![0].volumeEnvelope?.length).toBe(1);
  const gain = (await read()).audioClips![0].volumeEnvelope![0].gain;
  expect(gain).toBeGreaterThan(0.3);
  expect(gain).toBeLessThan(0.7);

  await page.getByRole('combobox', { name: 'Volume channels', exact: true }).selectOption('split');
  const left = page.locator('[data-lane="volume-left"]'), right = page.locator('[data-lane="volume-right"]');
  await expect(left).toBeVisible();
  await expect(right).toBeVisible();
  let clip = (await read()).audioClips![0];
  expect(clip.volumeEnvelope).toBeUndefined();
  expect(clip.leftVolumeEnvelope).toEqual(clip.rightVolumeEnvelope);

  // Pull the right channel's point down; the left keeps its level.
  const point = right.locator('circle.point').first();
  const p = (await point.boundingBox())!;
  await page.mouse.move(p.x + p.width / 2, p.y + p.height / 2);
  await page.mouse.down();
  await page.mouse.move(p.x + p.width / 2, (await right.boundingBox())!.y + (await right.boundingBox())!.height - 2, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => (await read()).audioClips![0].rightVolumeEnvelope![0].gain).toBeLessThan(0.1);
  clip = (await read()).audioClips![0];
  expect(clip.leftVolumeEnvelope![0].gain).toBeCloseTo(gain, 2);

  await page.getByRole('combobox', { name: 'Left volume channels', exact: true }).selectOption('linked');
  await expect(lane).toBeVisible();
  clip = (await read()).audioClips![0];
  expect(clip.leftVolumeEnvelope).toBeUndefined();
  expect(clip.volumeEnvelope![0].gain).toBeCloseTo(gain / 2, 1);
});

test('expanded lanes push later layer rows down for clicks on the frame grid', async ({ page }) => {
  await setup(page, fixture());
  await page.getByRole('button', { name: 'Expand Sound editing lanes', exact: true }).click();
  await page.getByRole('button', { name: 'Expand Artwork editing lanes', exact: true }).click();
  // The Sound row is above Artwork; its lane sits between them.
  const artworkRow = page.getByRole('group', { name: 'Layer row Artwork', exact: true });
  const frames = page.getByLabel('Timeline frames', { exact: true });
  const row = (await artworkRow.boundingBox())!, grid = (await frames.boundingBox())!;
  await page.mouse.click(grid.x + 4 * 18 + 9, row.y + row.height / 2);
  await expect(page.getByLabel('Timeline frames', { exact: true })).toBeFocused();
  await expect(page.locator('.timeline .frame-readout')).toContainText('Frame 5');
  await expect(artworkRow).toHaveClass(/current/);
});

test('effect lane: a symbol blur change gets its own timing curve', async ({ page }) => {
  const p = newProject();
  p.duration = 12;
  const art = { id: 'rect', kind: 'rectangle' as const, x: 0, y: 0, width: 20, height: 20, rotation: 0,
    fill: '#ff0000', stroke: '#000000', strokeWidth: 0, points: [] };
  p.symbols = [{ id: 'graphic', name: 'Graphic', width: 20, height: 20, shapes: [art] }];
  const actor = { ...art, id: 'actor', kind: 'symbol' as const, symbolId: 'graphic' };
  p.layers[0].name = 'Actor';
  p.layers[0].keys = [{ frame: 0, shapes: [{ ...actor, instanceBlur: 2 }] }, { frame: 10, shapes: [{ ...actor, x: 60, instanceBlur: 20 }] }];
  p.layers[0].liveMotionSpans = [{ id: 'move', start: 0, end: 10, ease: 'linear', symbolContinuity: 'graphics' }];
  const read = await setup(page, p);
  await page.getByRole('button', { name: 'Expand Actor editing lanes', exact: true }).click();
  await expect(page.locator('[data-lane-effect="blur"]')).toBeVisible();
  const template = page.getByRole('combobox', { name: 'Blur effect easing template', exact: true });
  await expect(template).toHaveValue('linear');
  await template.selectOption('expo-in');
  await expect.poll(async () => {
    const span = (await read()).layers[0].liveMotionSpans![0];
    const blur = span.effectEases?.blur;
    return [span.ease, typeof blur === 'object' && blur.kind === 'curve' ? blur.preset : blur];
  }).toEqual(['linear', 'expo-in']);
  // The point readout speaks in the effect's own units.
  await expect(page.locator('[data-lane-effect="blur"] circle.point').last()).toHaveAttribute('aria-label', /Blur 20 px/);
});
