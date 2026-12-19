import { test, expect, type Page } from '@playwright/test';
import { newProject } from '../../packages/document/src';

const art = { id: 'rect', kind: 'rectangle' as const, x: 0, y: 0, width: 20, height: 20, rotation: 0, fill: '#ff0000', stroke: '#000000', strokeWidth: 0, points: [] };

async function setup(page: Page, sources: string[], button = false) {
  const p = newProject();
  p.name = 'Tweened script instances';
  p.duration = 6;
  p.width = 120;
  p.height = 80;
  p.symbols = [{ id: 'graphic', name: 'Graphic', width: 20, height: 20, shapes: [art],
    ...(button ? { buttonStates: { up: 0, over: 0, down: 0, hit: 0 } } : {}) }];
  const actor = { ...art, id: 'actor', kind: 'symbol' as const, instanceName: 'Actor', symbolId: 'graphic' };
  p.layers[0].keys = [{ frame: 0, shapes: [actor] }, { frame: 4, shapes: [{ ...actor }] }];
  p.layers[0].liveMotionSpans = [{ id: 'move', start: 0, end: 4, ease: 'linear', symbolContinuity: 'graphics' }];
  p.frameScripts = sources.map((source, frame) => ({ frame, source }));
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.stack ?? error.message));
  await page.addInitScript(project => window.top === window &&
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null })), p);
  await page.goto('/');
  const recover = page.getByRole('button', { name: 'Recover changes', exact: true });
  await expect(recover).toBeVisible({ timeout: 30_000 });
  await recover.click();
  await expect(page.locator('[data-project-recovery]')).toHaveCount(0);
  return errors;
}
/** Open Test Movie, which runs the movie with its scripts. */
async function testMovie(page: Page) {
  await page.getByRole('button', { name: 'Control', exact: true }).click();
  await page.getByRole('button', { name: /^Test movie/ }).click();
  return page.getByRole('dialog', { name: 'Test Movie', exact: true });
}

for (const button of [false, true])
test(`a script hides a tweened ${button ? 'button' : 'graphic'} instance for its whole tween, as in Flash`, async ({ page }) => {
  test.setTimeout(120_000);
  // The scene's frame 6 shows it again and stops.
  const errors = await setup(page, [
    "const first = Actor; Actor.visible = false; trace('hidden', Actor.x);",
    '', "trace('during', Actor === first, Actor.visible);", '',
    "trace('end', Actor === first, Actor.visible);", "Actor.visible = true; trace('shown'); stop();",
  ], button);
  const dialog = await testMovie(page);
  await expect(dialog.getByText('hidden 0')).toBeVisible({ timeout: 60_000 });
  await expect(dialog.getByText('during true false')).toBeVisible();
  await expect(dialog.getByText('end true false')).toBeVisible();
  await expect(dialog.getByText('shown')).toBeVisible();
  const canvas = page.frameLocator('iframe[title]').locator('canvas');
  // The artwork is back: the stage's top left corner is red.
  await expect.poll(async () => {
    const shot = await canvas.screenshot();
    return page.evaluate(async (data) => {
      const image = await createImageBitmap(await (await fetch('data:image/png;base64,' + data)).blob());
      const context = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
      context.drawImage(image, 0, 0);
      return Array.from(context.getImageData(Math.round(image.width / 12), Math.round(image.height / 8), 1, 1).data);
    }, shot.toString('base64'));
  }).toEqual([255, 0, 0, 255]);
  expect(errors).toEqual([]);
});

test('Test Movie plays the whole movie from inside a symbol', async ({ page }) => {
  const errors = await setup(page, ["trace('scene', Actor.x); stop();"]);
  await page.locator('#dock-body-library').getByRole('option', { name: 'Library item Graphic', exact: true }).dblclick();
  await expect(page.getByRole('main', { name: 'Symbol editing workspace', exact: true })).toBeVisible();
  await expect((await testMovie(page)).getByText('scene 0')).toBeVisible({ timeout: 60_000 });
  expect(errors).toEqual([]);
});

test('a button inside a tweened movie clip keeps one script state for the whole tween', async ({ page }) => {
  test.setTimeout(120_000);
  const p = newProject();
  p.name = 'Tweened movie button scripts';
  p.duration = 6;
  p.width = 120;
  p.height = 80;
  p.symbols = [
    { id: 'button', name: 'Button', width: 20, height: 20, shapes: [art], buttonStates: { up: 0, over: 1, down: 2, hit: 3 },
      timeline: { duration: 4, keys: [1, 2, 3].map(frame => ({ frame, shapes: [art] })),
        frameScripts: [{ frame: 0, source: "let visits = 0; visits++; trace('button script', visits);" }] } },
    { id: 'clip', name: 'Clip', width: 20, height: 20, defaultPlayback: 'movie',
      shapes: [{ ...art, id: 'inner', kind: 'symbol', symbolId: 'button', instanceName: 'Go' }] },
  ];
  const clip = { ...art, id: 'clip-instance', kind: 'symbol' as const, symbolId: 'clip', instanceName: 'Clip',
    symbolPlayback: { mode: 'movie' as const, firstFrame: 0 } };
  p.layers[0].keys = [{ frame: 0, shapes: [clip] }, { frame: 4, shapes: [{ ...clip, x: 40 }] }];
  p.layers[0].liveMotionSpans = [{ id: 'move', start: 0, end: 4, ease: 'linear', symbolContinuity: 'movies' }];
  p.frameScripts = [{ frame: 0, source: 'const go = Clip.Go;' }, { frame: 4, source: "trace('same button', Clip.Go === go, Clip.x); stop();" }];
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.stack ?? error.message));
  await page.addInitScript(project => window.top === window &&
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null })), p);
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await expect(page.locator('[data-project-recovery]')).toHaveCount(0);
  const dialog = await testMovie(page);
  // The button's Up frame script runs once, and the button stays the same while its clip moves.
  await expect(dialog.getByText('same button true 40')).toBeVisible({ timeout: 60_000 });
  await expect(dialog.getByText('button script 1')).toHaveCount(1);
  expect(errors).toEqual([]);
});
