import { test, expect } from '@playwright/test';
import { newProject } from '../../packages/document/src';
test.use({ launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] } });

test('empty future frame clicks keep the scrolled timeline in place', async ({ page }) => {
  const project = newProject();
  project.duration = 100;
  await page.addInitScript(project => localStorage.setItem('splash-recovery-v1',
    JSON.stringify({ project, folder: null, manifest: null })), project);
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await expect(page.locator('[data-project-recovery]')).toHaveCount(0);
  await expect(page.getByLabel('Drawing stage', { exact: true })).toBeFocused();
  const rail = page.getByLabel('Timeline scroll', { exact: true });
  const frames = page.getByLabel('Timeline frames', { exact: true });
  await rail.press('End');
  await expect(rail).toHaveAttribute('aria-valuenow', '100');
  const box = (await frames.boundingBox())!;
  await page.mouse.move(box.x + 100, box.y + 39);
  await page.mouse.down();
  // Exercise the held-pointer autoscroll cadence, not only a fast click.
  await page.waitForTimeout(250);
  await expect(rail).toHaveAttribute('aria-valuenow', '100');
  await page.mouse.up();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project)).toEqual(project);
});

test('middle drag pans the timeline both ways without editing or moving the playhead', async ({ page }) => {
  const project = newProject();
  project.duration = 200;
  await page.addInitScript(project => localStorage.setItem('splash-recovery-v1',
    JSON.stringify({ project, folder: null, manifest: null })), project);
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await expect(page.locator('[data-project-recovery]')).toHaveCount(0);
  const rail = page.getByLabel('Timeline scroll', { exact: true });
  const frames = page.getByLabel('Timeline frames', { exact: true });
  const box = (await frames.boundingBox())!;
  await page.mouse.move(box.x + 400, box.y + 39);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(box.x + 220, box.y + 39, { steps: 5 });
  await expect(rail).toHaveAttribute('aria-valuenow', '10');
  await page.mouse.move(box.x + 310, box.y + 39, { steps: 5 });
  await expect(rail).toHaveAttribute('aria-valuenow', '5');
  await page.mouse.up({ button: 'middle' });
  await page.mouse.move(box.x + 100, box.y + 39);
  await expect(rail).toHaveAttribute('aria-valuenow', '5');
  await expect(page.locator('.frame-readout')).toHaveText('Frame 1 / 200');
  // Losing focus must end the gesture even if the mouse is still down.
  await page.mouse.down({ button: 'middle' });
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await page.mouse.move(box.x + 50, box.y + 39);
  await page.mouse.up({ button: 'middle' });
  await expect(rail).toHaveAttribute('aria-valuenow', '5');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project)).toEqual(project);
});

test('wheel zoom keeps the pointed-at frame and moves keyframes at the new scale', async ({ page }) => {
  const project = newProject();
  project.duration = 200;
  project.layers[0].keys.push({ frame: 30, shapes: [] }, { frame: 36, shapes: [] });
  await page.addInitScript(project => {
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
  }, project);
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await expect(page.locator('[data-project-recovery]')).toHaveCount(0);
  const frames = page.getByLabel('Timeline frames', { exact: true });
  const rail = page.getByLabel('Timeline scroll', { exact: true });
  const playhead = page.locator('.frame-readout');
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project);
  const box = (await frames.boundingBox())!;
  await rail.evaluate(element => { element.scrollLeft = 20 * 18; });
  await expect(rail).toHaveAttribute('aria-valuenow', '20');
  await page.mouse.move(box.x + 181, box.y + 10);
  await page.mouse.wheel(0, -100);
  await expect(rail).toHaveAttribute('aria-valuenow', '23');
  await expect.poll(() => rail.evaluate(element => element.scrollLeft)).toBe(23 * 24);
  expect(await frames.evaluate((element: HTMLCanvasElement) => {
    const ctx = element.getContext('2d')!;
    return [22, 23, 24].map(x =>
      ctx.getImageData(Math.floor(x * devicePixelRatio), Math.floor(28 * devicePixelRatio), 1, 1).data[3]);
  })).toEqual([255, 0, 255]);
  await expect(playhead).toHaveText('Frame 1 / 200');
  await page.mouse.click(box.x + 181, box.y + 10);
  await expect(playhead).toHaveText('Frame 31 / 200');
  await page.mouse.click(box.x + 205, box.y + 10);
  await expect(playhead).toHaveText('Frame 32 / 200');
  expect(await read()).toEqual(project);

  await page.mouse.click(box.x + 181, box.y + 39);
  await page.mouse.move(box.x + 181, box.y + 39);
  await page.mouse.down();
  await page.mouse.wheel(0, -100);
  await expect(rail).toHaveAttribute('aria-valuenow', '23');
  await page.mouse.move(box.x + 229, box.y + 39, { steps: 4 });
  await page.mouse.up();
  const moved = structuredClone(project);
  moved.layers[0].keys[1].frame = 32;
  await expect.poll(read).toEqual(moved);
  await frames.press('Control+z');
  await expect.poll(read).toEqual(project);
  await page.mouse.move(box.x + 181, box.y + 10);
  await page.mouse.wheel(0, 100);
  await expect(rail).toHaveAttribute('aria-valuenow', '20');
  await page.mouse.click(box.x + 181, box.y + 10);
  await expect(playhead).toHaveText('Frame 31 / 200');
});

test('keyboard scene layer navigation scrolls only at the visible row boundaries', async ({ page }) => {
  const project = newProject();
  project.duration = 12;
  const layer = project.layers[0];
  project.layers = Array.from({ length: 20 }, (_, i) => ({
    ...structuredClone(layer), id: `layer-${i}`, name: `Track ${i}`,
  }));
  await page.addInitScript(project => {
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
  }, project);
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await expect(page.locator('[data-project-recovery]')).toHaveCount(0);
  const timeline = page.getByLabel('Timeline frames', { exact: true });
  const scroll = page.getByLabel('Timeline layer scroll', { exact: true });
  const rows = page.locator('.layer-list .layer-row');
  await expect(rows.first()).toHaveAttribute('data-context-id', 'layer-19');
  const count = await rows.count();
  expect(count).toBeGreaterThan(3);
  expect(count).toBeLessThan(19);
  await rows.first().locator('button.layer-name').click();
  for (let row = 1; row < count; row++) {
    await timeline.press('ArrowDown');
    await expect(timeline).toHaveAccessibleDescription(new RegExp(`Layer Track ${19 - row}\\.`));
    await expect(scroll).toHaveAccessibleDescription('First visible layer row 1');
  }
  const target = 19 - count;
  await timeline.press('ArrowDown');
  await expect(scroll).toHaveAccessibleDescription('First visible layer row 2');
  await expect(rows.last()).toHaveAttribute('data-context-id', `layer-${target}`);
  for (let row = 1; row < count; row++) {
    await timeline.press('ArrowUp');
    await expect(scroll).toHaveAccessibleDescription('First visible layer row 2');
  }
  await timeline.press('ArrowUp');
  await expect(scroll).toHaveAccessibleDescription('First visible layer row 1');
  await expect(timeline).toHaveAccessibleDescription(/Frame 1 of 12.*Layer Track 19\./);
  await expect(timeline).toBeFocused();
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project);
  expect(await read()).toEqual(project);
  await timeline.press('ArrowRight');
  await timeline.press('F6');
  const edited = structuredClone(project);
  edited.layers[19].keys.push({ frame: 1, shapes: [] });
  await expect.poll(read).toEqual(edited);
  await timeline.press('Control+z');
  await expect.poll(read).toEqual(project);
});

test('native timeline scrollbars independently scroll columns and synchronized layer rows without document edits', async ({
  page,
}) => {
  const project = newProject();
  project.duration = 200;
  const layer = project.layers[0];
  project.layers = Array.from({ length: 20 }, (_, i) => ({
    ...structuredClone(layer),
    id: `layer-${i}`,
    name: `Track ${i}`,
  }));
  await page.addInitScript(
    (project) =>
      localStorage.setItem(
        'splash-recovery-v1',
        JSON.stringify({ project, folder: null, manifest: null }),
      ),
    project,
  );
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await expect(page.locator('[data-project-recovery]')).toHaveCount(0);
  const horizontal = page.getByLabel('Timeline scroll', { exact: true });
  const vertical = page.getByLabel('Timeline layer scroll', { exact: true });
  await expect(horizontal).toHaveAttribute('aria-controls', 'timeline-panel');
  await expect(vertical).toHaveAttribute('aria-controls', 'timeline-panel');
  await expect(horizontal).toHaveAccessibleDescription('First visible frame 1');
  await expect(vertical).toHaveAccessibleDescription('First visible layer row 1');
  await horizontal.press('ArrowRight');
  await expect(horizontal).toHaveAccessibleDescription('First visible frame 2');
  await horizontal.press('Home');
  await expect(horizontal).toHaveAccessibleDescription('First visible frame 1');
  const frames = page.getByLabel('Timeline frames', { exact: true });
  const firstRow = page.locator('.layer-list .layer-row').first();
  await expect(firstRow).toContainText('Track 19');
  expect(
    await horizontal.evaluate((el) => [
      getComputedStyle(el).overflowX,
      el.scrollWidth > el.clientWidth,
    ]),
  ).toEqual(['scroll', true]);
  expect(
    await vertical.evaluate((el) => [
      getComputedStyle(el).overflowY,
      el.scrollHeight > el.clientHeight,
    ]),
  ).toEqual(['scroll', true]);
  const h = (await horizontal.boundingBox())!;
  const v = (await vertical.boundingBox())!;
  const b = (await frames.boundingBox())!;
  expect(h.x).toBe(b.x);
  expect(Math.abs(h.width - b.width)).toBeLessThan(2);
  expect(v.x).toBeCloseTo(b.x + b.width, 0);
  // Drag the actual native thumb, not a synthetic range input.
  await page.mouse.move(h.x + 25, h.y + h.height - 7);
  await page.mouse.down();
  await page.mouse.move(h.x + 180, h.y + h.height - 7, { steps: 8 });
  await page.mouse.up();
  await expect.poll(() => horizontal.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
  await expect(firstRow).toContainText('Track 19');
  // Native thumb movement can still be settling after mouseup.
  let lastOffset = -1, stableReads = 0;
  await expect.poll(async () => {
    const current = await horizontal.evaluate(el => el.scrollLeft);
    stableReads = current === lastOffset ? stableReads + 1 : 0;
    lastOffset = current;
    return stableReads;
  }, { intervals: [50] }).toBeGreaterThanOrEqual(3);
  const offset = await horizontal.evaluate((el) => Math.round(el.scrollLeft / 18));
  await page.mouse.click(b.x + 9, b.y + 10);
  await expect(page.getByLabel('Go to frame', { exact: true })).toHaveValue(String(offset + 1));
  await page.mouse.move(v.x + v.width - 7, v.y + 25);
  await page.mouse.down();
  await page.mouse.move(v.x + v.width - 7, v.y + 110, { steps: 8 });
  await page.mouse.up();
  await expect.poll(() => vertical.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  const row = await vertical.evaluate((el) => Math.round(el.scrollTop / 28));
  await expect(firstRow).toContainText(`Track ${19 - row}`);
  expect(await horizontal.evaluate((el) => Math.round(el.scrollLeft / 18))).toBe(offset);
  await page.mouse.click(b.x + 9, b.y + 39);
  await expect(page.locator('.layer-row.current')).toContainText(`Track ${19 - row}`);
  await horizontal.focus();
  await horizontal.press('End');
  await expect
    .poll(() => horizontal.evaluate((el) => el.scrollLeft === el.scrollWidth - el.clientWidth))
    .toBe(true);
  await vertical.focus();
  await vertical.press('End');
  await expect
    .poll(() => vertical.evaluate((el) => el.scrollTop === el.scrollHeight - el.clientHeight))
    .toBe(true);
  await expect(page.locator('.layer-list .layer-row').last()).toContainText('Track 0');
  const lastPage = Number(await vertical.getAttribute('aria-valuemax'));
  await expect(vertical).toHaveAccessibleDescription('First visible layer row ' + (lastPage + 1));
  expect(
    await page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project),
  ).toEqual(project);
});

test('short timelines retain native rails without scrolling or changing frame selection', async ({
  page,
}) => {
  const project = newProject();
  project.duration = 10;
  await page.addInitScript(
    (project) =>
      localStorage.setItem(
        'splash-recovery-v1',
        JSON.stringify({ project, folder: null, manifest: null }),
      ),
    project,
  );
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await expect(page.locator('[data-project-recovery]')).toHaveCount(0);
  const h = page.getByLabel('Timeline scroll', { exact: true }),
    v = page.getByLabel('Timeline layer scroll', { exact: true });
  expect(await h.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  expect(await v.evaluate((el) => el.scrollHeight - el.clientHeight)).toBe(0);
  await h.evaluate((el) => (el.scrollLeft = 1000));
  await v.evaluate((el) => (el.scrollTop = 1000));
  await expect(page.locator('.frame-readout')).toContainText('Frame 1');
});

// A desktop draws scrollbars that take room in the rails. A touch device gives them none (at best
// a hairline over the content, which a tablet's web view may show only while scrolling), so there
// the rails draw their own thumbs. Reported on Android, Jan 2027.
async function openLongTimeline(page: import('@playwright/test').Page, frames = 200, layers = 20) {
  const project = newProject();
  project.duration = frames;
  const layer = project.layers[0];
  project.layers = Array.from({ length: layers }, (_, i) => ({ ...structuredClone(layer), id: `layer-${i}`, name: `Track ${i}` }));
  await page.addInitScript(project => localStorage.setItem('splash-recovery-v1',
    JSON.stringify({ project, folder: null, manifest: null })), project);
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click({ timeout: 30_000 });
  await expect(page.locator('[data-project-recovery]')).toHaveCount(0);
  return project;
}

test('system scrollbars that take room keep the rails to themselves', async ({ page }) => {
  await openLongTimeline(page);
  const rail = page.getByLabel('Timeline scroll', { exact: true });
  expect(await rail.evaluate((el: HTMLElement) => el.offsetHeight - el.clientHeight)).toBeGreaterThan(0);
  await expect(page.locator('[data-timeline-scroll-thumb]')).toHaveCount(0);
});

test.describe('where the system gives the scrollbars no room', () => {
  test.use({ viewport: { width: 1280, height: 800 }, isMobile: true, hasTouch: true });

  type At = { x: number; y: number };
  /** A real finger as the browser sees it: it may turn the drag into a scroll, which a made-up pointer event never does. */
  async function finger(page: import('@playwright/test').Page) {
    const cdp = await page.context().newCDPSession(page);
    const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', at?: At) =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints: at ? [{ x: Math.round(at.x), y: Math.round(at.y), id: 1 }] : [] });
    return {
      down: (at: At) => send('touchStart', at),
      async move(from: At, to: At, steps = 8) {
        for (let i = 1; i <= steps; i++) await send('touchMove', { x: from.x + (to.x - from.x) * i / steps, y: from.y + (to.y - from.y) * i / steps });
      },
      up: () => send('touchEnd'),
    };
  }
  const centre = async (locator: import('@playwright/test').Locator) => {
    const box = (await locator.boundingBox())!;
    return { x: box.x + box.width / 2, y: box.y + box.height / 2, box };
  };

  test('the rails draw thumbs that a finger drags, and a tap beside one moves a screenful', async ({ page }) => {
    const project = await openLongTimeline(page);
    const frames = page.getByLabel('Timeline scroll', { exact: true });
    const layers = page.getByLabel('Timeline layer scroll', { exact: true });
    // No room from the system, and still the same named, scrollable rails.
    expect(await frames.evaluate((el: HTMLElement) => [el.offsetHeight - el.clientHeight, el.scrollWidth > el.clientWidth])).toEqual([0, true]);
    expect(await layers.evaluate((el: HTMLElement) => [el.offsetWidth - el.clientWidth, el.scrollHeight > el.clientHeight])).toEqual([0, true]);
    const frameThumb = page.locator('[data-timeline-scroll-thumb="frames"] .timeline-scroll-thumb');
    const layerThumb = page.locator('[data-timeline-scroll-thumb="layers"] .timeline-scroll-thumb');
    await expect(frameThumb).toBeVisible();
    await expect(layerThumb).toBeVisible();
    const touch = await finger(page);

    const from = await centre(frameThumb);
    const track = (await page.locator('[data-timeline-scroll-thumb="frames"]').boundingBox())!;
    const travel = track.width - from.box.width;
    await touch.down(from);
    await touch.move(from, { x: from.x + 200, y: from.y });
    await touch.up();
    const dragged = Number(await frames.getAttribute('aria-valuenow'));
    console.log('finger drag: frames', dragged, 'travel', Math.round(travel), 'expected', Math.round((200 / travel) * 200));
    expect(Math.abs(dragged - (200 / travel) * 200)).toBeLessThanOrEqual(2);
    expect(await frames.evaluate(el => el.scrollLeft)).toBeGreaterThan(0);
    expect(Math.abs((await centre(frameThumb)).x - (from.x + 200))).toBeLessThanOrEqual(4);

    const top = await centre(layerThumb);
    await touch.down(top);
    await touch.move(top, { x: top.x, y: top.y + 60 });
    await touch.up();
    const rows = Number(await layers.getAttribute('aria-valuenow'));
    console.log('finger drag: layers', rows);
    expect(rows).toBeGreaterThan(0);
    await expect(page.locator('.layer-list .layer-row').first()).not.toContainText('Track 19');

    // A tap on the track after the thumb moves on by what fits in the view.
    const before = Number(await frames.getAttribute('aria-valuenow'));
    const end = { x: track.x + track.width - 6, y: track.y + track.height / 2 };
    await touch.down(end);
    await touch.up();
    const paged = Number(await frames.getAttribute('aria-valuenow'));
    console.log('tap beside the thumb: frames', before, '->', paged);
    expect(paged).toBeGreaterThan(before + 5);
    // Scrolling is a view change only.
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project)).toEqual(project);
  });

  test('a timeline that fits draws no thumb', async ({ page }) => {
    await openLongTimeline(page, 10, 1);
    await expect(page.getByLabel('Timeline scroll', { exact: true })).toHaveAttribute('aria-valuemax', '0');
    await expect(page.locator('[data-timeline-scroll-thumb]')).toHaveCount(0);
  });
});
