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
  // Effect lanes draw in orange so they read apart from the blue tween lane.
  await expect(page.locator('[data-lane-effect="blur"] path.curve')).toHaveCSS('stroke', 'rgb(251, 146, 60)');
  await expect(page.locator('[data-lane="tween"] path.curve')).toHaveCSS('stroke', 'rgb(112, 200, 255)');
  // Hovering a point shows its value at once, and dragging updates it live.
  const end = page.locator('[data-lane-effect="blur"] circle.point').last();
  const tip = page.locator('[data-lane-effect="blur"] [data-point-tip]');
  await end.hover();
  await expect(tip).toHaveText('Blur 20 px', { timeout: 500 });
  await page.mouse.move(0, 0);
  await expect(tip).toHaveCount(0);
  // Back to two points so a click in the middle adds one (Expo is already dense).
  await template.selectOption('linear');
  const lane = (await page.locator('[data-lane-effect="blur"] [data-curve-segment="move"] rect.span').boundingBox())!;
  await page.mouse.move(lane.x + lane.width / 2, lane.y + lane.height / 2);
  await page.mouse.down();
  const first = await tip.textContent();
  await page.mouse.move(lane.x + lane.width / 2, lane.y + lane.height * 0.15, { steps: 3 });
  await expect(tip).not.toHaveText(first!);
  await expect(tip).toHaveText(/^Blur \d+ px$/);
  await page.mouse.up();
  await page.mouse.move(0, 0);
  await expect(tip).toHaveCount(0);
});

test('curve points are removed with a right-click, not a double-click', async ({ page }) => {
  const read = await setup(page, fixture());
  await page.getByRole('button', { name: 'Expand Artwork editing lanes', exact: true }).click();
  await page.getByRole('combobox', { name: 'Tween easing easing template', exact: true }).selectOption('back-out');
  const count = async () => {
    const ease = (await read()).layers[0].liveMotionSpans![0].ease;
    return typeof ease === 'object' && ease.kind === 'curve' ? ease.points.length : 0;
  };
  await expect.poll(count).toBeGreaterThan(2);
  const before = await count();
  const point = page.locator('[data-lane="tween"] circle.point').nth(1);
  await point.dblclick();
  expect(await count()).toBe(before);
  await point.click({ button: 'right' });
  await expect.poll(count).toBe(before - 1);
  // The fixed end points stay.
  await page.locator('[data-lane="tween"] circle.point').first().click({ button: 'right' });
  expect(await count()).toBe(before - 1);
  await expect(page.getByRole('menu')).toHaveCount(0);
});

test('right-clicking anywhere in the expanded lanes opens no menu', async ({ page }) => {
  const read = await setup(page, fixture());
  await page.getByRole('button', { name: 'Expand Artwork editing lanes', exact: true }).click();
  await page.getByRole('button', { name: 'Expand Sound editing lanes', exact: true }).click();
  const before = JSON.stringify(await read());
  for (const kind of ['tween', 'volume']) {
    const lane = page.locator(`[data-lane="${kind}"]`).first();
    await expect(lane).toBeVisible();
    const box = (await lane.boundingBox())!;
    for (const x of [30, box.width / 2, box.width - 10]) {
      await page.mouse.click(box.x + x, box.y + box.height / 2, { button: 'right' });
      await expect(page.getByRole('menu')).toHaveCount(0);
    }
  }
  expect(JSON.stringify(await read())).toBe(before);
});

test('wheel zoom and middle-button pan also work over the expanded lanes', async ({ page }) => {
  const p = fixture();
  p.duration = 200;
  const read = await setup(page, p);
  await page.getByRole('button', { name: 'Expand Artwork editing lanes', exact: true }).click();
  const before = JSON.stringify(await read());
  const rail = page.getByLabel('Timeline scroll', { exact: true });
  const lane = (await page.locator('[data-lane="tween"]').boundingBox())!;
  const cells = async () => Number(await rail.evaluate(element => element.scrollWidth));
  const wide = await cells();
  await page.mouse.move(lane.x + 40, lane.y + lane.height / 2);
  await page.mouse.wheel(0, -100);
  await expect.poll(cells).toBeGreaterThan(wide);
  await page.mouse.wheel(0, 100);
  await expect.poll(cells).toBe(wide);

  await expect(rail).toHaveAttribute('aria-valuenow', '0');
  await page.mouse.move(lane.x + 400, lane.y + lane.height / 2);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(lane.x + 400 - 18 * 10, lane.y + lane.height / 2, { steps: 4 });
  await page.mouse.up({ button: 'middle' });
  await expect(rail).toHaveAttribute('aria-valuenow', '10');
  // Neither gesture edits the curve.
  expect(JSON.stringify(await read())).toBe(before);
});

test('middle-button drag also scrolls a tall timeline up and down', async ({ page }) => {
  const p = fixture();
  p.duration = 200;
  for (let i = 0; i < 30; i++) p.layers.push(newLayer(`Extra ${i + 1}`, p.layers));
  const read = await setup(page, p);
  const before = JSON.stringify(await read());
  const rows = page.getByLabel('Timeline layer scroll', { exact: true });
  const rail = page.getByLabel('Timeline scroll', { exact: true });
  await expect(rows).toHaveAttribute('aria-valuenow', '0');
  const grid = (await page.getByLabel('Timeline frames', { exact: true }).boundingBox())!;
  const x = grid.x + 300, y = grid.y + grid.height - 20;
  await page.mouse.move(x, y);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(x - 18 * 4, y - 28 * 3, { steps: 4 });
  await expect(rows).toHaveAttribute('aria-valuenow', '3');
  await expect(rail).toHaveAttribute('aria-valuenow', '4');
  await page.mouse.move(x - 18 * 4, y + 28 * 5, { steps: 4 });
  await page.mouse.up({ button: 'middle' });
  // It stops at the first layer.
  await expect(rows).toHaveAttribute('aria-valuenow', '0');
  expect(JSON.stringify(await read())).toBe(before);
});

test('editing one effect lane keeps the curves other effects already have', async ({ page }) => {
  const p = newProject();
  p.duration = 12;
  const art = { id: 'rect', kind: 'rectangle' as const, x: 0, y: 0, width: 20, height: 20, rotation: 0,
    fill: '#ff0000', stroke: '#000000', strokeWidth: 0, points: [] };
  p.symbols = [{ id: 'graphic', name: 'Graphic', width: 20, height: 20, shapes: [art] }];
  const actor = { ...art, id: 'actor', kind: 'symbol' as const, symbolId: 'graphic' };
  p.layers[0].name = 'Actor';
  p.layers[0].keys = [
    { frame: 0, shapes: [{ ...actor, instanceBlur: 2, instanceTint: { color: '#ff0000', amount: 0 } }] },
    { frame: 10, shapes: [{ ...actor, x: 60, instanceBlur: 20, instanceTint: { color: '#ff0000', amount: 1 } }] },
  ];
  const tint = { kind: 'curve' as const, points: [{ x: 0, y: 0, ix: 0, iy: 0, ox: 0.2, oy: 0 }, { x: 1, y: 1, ix: -0.2, iy: 0, ox: 0, oy: 0 }] };
  p.layers[0].liveMotionSpans = [{ id: 'move', start: 0, end: 10, ease: 'linear', symbolContinuity: 'graphics',
    effectEases: { tint, blur: 'in' } }];
  const read = await setup(page, p);
  await page.getByRole('button', { name: 'Expand Actor editing lanes', exact: true }).click();
  const lane = (await page.locator('[data-lane-effect="blur"] [data-curve-segment="move"] rect.span').boundingBox())!;
  await page.mouse.move(lane.x + lane.width / 2, lane.y + lane.height / 2);
  await page.mouse.down();
  await page.mouse.move(lane.x + lane.width / 2, lane.y + lane.height * 0.3, { steps: 3 });
  await page.mouse.up();
  await expect.poll(async () => {
    const blur = (await read()).layers[0].liveMotionSpans![0].effectEases?.blur;
    return typeof blur === 'object' && blur.kind === 'curve' ? blur.points.length : 0;
  }).toBeGreaterThan(2);
  expect((await read()).layers[0].liveMotionSpans![0].effectEases?.tint).toEqual(tint);
  await expect(page.getByRole('alert')).toHaveCount(0);
});
