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
async function preview(page: Page) {
  await page.getByRole('button', { name: 'Control', exact: true }).click();
  await page.getByRole('button', { name: 'Preview saved scripts…', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Preview saved scripts', exact: true });
  await dialog.getByLabel('Render detached artwork').check();
  await dialog.getByRole('button', { name: 'Prepare script preview', exact: true }).click();
  await expect(dialog.getByRole('status')).toHaveText('Ready. No scripts have run.', { timeout: 30_000 });
  return dialog;
}

for (const button of [false, true])
test(`a script hides a tweened ${button ? 'button' : 'graphic'} instance for its whole tween, as in Flash`, async ({ page }) => {
  test.setTimeout(120_000);
  const errors = await setup(page, [
    "stage?.setVisible('Actor',false);",
    "state.during=stage?.getInstance('Actor')?.visible??null;", '', '',
    "state.next=stage?.getInstance('Actor')?.visible??null;timeline.stop();",
  ], button);
  const dialog = await preview(page), image = dialog.getByAltText('Script preview artwork');
  const pixel = () => image.evaluate(async (element: HTMLImageElement) => {
    await element.decode();
    const canvas = document.createElement('canvas');
    canvas.width = element.naturalWidth; canvas.height = element.naturalHeight;
    const context = canvas.getContext('2d')!;
    context.drawImage(element, 0, 0);
    return Array.from(context.getImageData(10, 10, 1, 1).data);
  });
  const red = [255, 0, 0, 255], white = [255, 255, 255, 255];
  await expect.poll(pixel).toEqual(red);
  const step = dialog.getByRole('button', { name: 'Step script tick', exact: true });
  for (let frame = 0; frame < 4; frame++) {
    await step.click();
    await expect.poll(pixel).toEqual(white);
  }
  await step.click();
  await expect.poll(pixel).toEqual(red);
  await expect(dialog.getByLabel('Script preview state')).toContainText('"during": false');
  await expect(dialog.getByLabel('Script preview state')).toContainText('"next": true');
  expect(errors).toEqual([]);
});

test('Preview saved scripts plays the whole movie from inside a symbol, like Test Movie', async ({ page }) => {
  const errors = await setup(page, ['state.scene=true;timeline.stop();']);
  await page.locator('#dock-body-library').getByRole('option', { name: 'Library item Graphic', exact: true }).dblclick();
  await expect(page.getByRole('main', { name: 'Symbol editing workspace', exact: true })).toBeVisible();
  const dialog = await preview(page);
  await dialog.getByRole('button', { name: 'Step script tick', exact: true }).click();
  await expect(dialog.getByLabel('Script preview state')).toContainText('"scene": true');
  expect(errors).toEqual([]);
});

test('a button inside a tweened movie clip keeps one script state for the whole tween', async ({ page }) => {
  test.setTimeout(120_000);
  const p = newProject();
  p.name = 'Tweened movie button scripts';
  p.duration = 6;
  p.width = 120;
  p.height = 80;
  const body = 'state.visits = Number(state.visits ?? 0) + 1;';
  p.symbols = [
    { id: 'button', name: 'Button', width: 20, height: 20, shapes: [art], buttonStates: { up: 0, over: 1, down: 2, hit: 3 },
      timeline: { duration: 4, keys: [1, 2, 3].map(frame => ({ frame, shapes: [art] })),
        frameScripts: [{ frame: 0, source: body }] } },
    { id: 'clip', name: 'Clip', width: 20, height: 20, defaultPlayback: 'movie',
      shapes: [{ ...art, id: 'inner', kind: 'symbol', symbolId: 'button', instanceName: 'Go' }] },
  ];
  const clip = { ...art, id: 'clip-instance', kind: 'symbol' as const, symbolId: 'clip', instanceName: 'Clip',
    symbolPlayback: { mode: 'movie' as const, firstFrame: 0 } };
  p.layers[0].keys = [{ frame: 0, shapes: [clip] }, { frame: 4, shapes: [{ ...clip, x: 40 }] }];
  p.layers[0].liveMotionSpans = [{ id: 'move', start: 0, end: 4, ease: 'linear', symbolContinuity: 'movies' }];
  p.frameScripts = [{ frame: 0, source: '' }];
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.stack ?? error.message));
  await page.addInitScript(project => window.top === window &&
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null })), p);
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await expect(page.locator('[data-project-recovery]')).toHaveCount(0);
  await page.getByRole('button', { name: 'Control', exact: true }).click();
  await page.getByRole('button', { name: 'Preview saved scripts…', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Preview saved scripts', exact: true });
  await dialog.getByLabel('Run placed symbol frame scripts').check();
  await dialog.getByLabel('Render detached artwork').check();
  await dialog.getByRole('button', { name: 'Prepare script preview', exact: true }).click();
  const status = dialog.getByRole('status');
  await expect(status).toHaveText('Ready. No scripts have run.', { timeout: 30_000 });
  const placed = dialog.getByLabel('Placed symbol script states', { exact: true });
  const button = async () => (JSON.parse((await placed.textContent())!) as { shapeId: string; state: { visits?: number } }[])
    .filter(entry => entry.shapeId.endsWith('inner'));
  // The button's Up frame script runs once on entering Up, as for a still button, and the
  // placement keeps its state while the clip moves.
  for (let tick = 1; tick <= 4; tick++) {
    await dialog.getByRole('button', { name: 'Step script tick', exact: true }).click();
    await expect(status).toHaveText('Completed 1 script tick.');
    const entries = await button();
    expect(entries).toHaveLength(1);
    expect(entries[0].state.visits).toBe(1);
  }
  expect(errors).toEqual([]);
});
