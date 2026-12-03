import { test, expect, type Page } from '@playwright/test';
import { newProject, newLayer, type Project, type Vector } from '../../packages/document/src';

for (const mode of ['active', 'visible'] as const) test(`external frame JSON inserts a complete timed layer block with fresh IDs and atomic history in ${mode} mode`, async ({ page, context }) => {
  const p = newProject();
  p.duration = 16;
  p.layers = ['Untouched', 'Merge destination', 'Object destination', 'Merge source', 'Object source'].map(newLayer);
  p.layers[1].drawingMode = p.layers[3].drawingMode = 'merge';
  const shape = (id: string, x: number): Vector => ({
    id, kind: 'rectangle', x, y: 50, width: 25, height: 20, rotation: 0,
    fill: '#e04000', stroke: '#000000', strokeWidth: 0, points: [],
  });
  p.layers[4].keys = [{ frame: 0, shapes: [{ ...shape('object', 100), groups: ['source-group'] }] },
    { frame: 3, shapes: [] }, { frame: 4, shapes: [{ ...shape('object', 140), groups: ['source-group'] }] }];
  p.layers[3].keys = [{ frame: 0, shapes: [shape('merge', 200)] }, { frame: 3, shapes: [] },
    { frame: 4, shapes: [shape('merge', 220)] }];
  p.layers[2].keys = [{ frame: 0, shapes: [shape('held', 320)] }, { frame: 8, shapes: [] }];
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.addInitScript(project => {
    if (!localStorage.getItem('splash-recovery-v1'))
      localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
  }, p);
  await recoverProject(page);
  await page.getByLabel('Selection layers', { exact: true }).selectOption(mode);
  const timeline = page.getByLabel('Timeline frames', { exact: true });
  const b = (await timeline.boundingBox())!;
  const x = (frame: number) => b.x + 18 * frame + 9;
  const y = (row: number) => b.y + 25 + 28 * row + 14;
  const action = async (name: 'Copy' | 'Insert', at: number, row: number) => {
    await page.mouse.click(x(at), y(row), { button: 'right' });
    await page.getByRole('menuitem', { name: name + ' Splash Frame JSON', exact: true }).click();
  };
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  await page.mouse.move(x(1), y(0));
  await page.mouse.down();
  await page.mouse.move(x(4), y(1), { steps: 5 });
  await page.mouse.up();
  await action('Copy', 2, 0);
  await expect(page.getByText('Copied Splash Frame JSON', { exact: true })).toBeVisible();
  const clipboard = JSON.parse(await page.evaluate(() => navigator.clipboard.readText()));
  expect(clipboard).toMatchObject({ format: 'splash-frames-1', duration: 4, tracks: [
    { mode: 'object', keys: [{ frame: 0 }, { frame: 2, shapes: [] }, { frame: 3 }] },
    { mode: 'merge', keys: [{ frame: 0 }, { frame: 2, shapes: [] }, { frame: 3 }] },
  ] });
  expect(clipboard.tracks[0].keys[0].shapes).toEqual(p.layers[4].keys[0].shapes);
  expect(await read()).toEqual(p);
  clipboard.tracks[0].keys[0].shapes[0].fill = '#0040d0';
  await page.evaluate(text => navigator.clipboard.writeText(text), JSON.stringify(clipboard));
  await action('Insert', 6, 2);
  await expect(page.getByText('Inserted Splash Frame JSON', { exact: true })).toBeVisible();
  const pasted = await read();
  expect(pasted.duration).toBe(20);
  expect(pasted.layers.slice(3)).toEqual(p.layers.slice(3));
  expect(pasted.layers[0]).toEqual(p.layers[0]);
  const a = pasted.layers[2].keys, m = pasted.layers[1].keys;
  expect(a.map(k => k.frame)).toEqual([0, 6, 8, 9, 10, 12]);
  expect(m.map(k => k.frame)).toEqual([0, 6, 8, 9, 10]);
  expect(a[2].shapes).toEqual([]);
  expect(m[2].shapes).toEqual([]);
  expect(a[4].shapes).toEqual(p.layers[2].keys[0].shapes);
  expect(a[1].shapes[0]).toMatchObject({ fill: '#0040d0', x: 100 });
  expect(a[1].shapes[0].id).not.toBe('object');
  expect(a[1].shapes[0].id).toBe(a[3].shapes[0].id);
  expect(a[1].shapes[0].groups).toEqual(a[3].shapes[0].groups);
  expect(a[1].shapes[0].groups).not.toEqual(['source-group']);
  expect(m[1].shapes[0].id).not.toBe('merge');
  expect(m[1].shapes[0].id).toBe(m[3].shapes[0].id);
  await timeline.press('Control+z');
  await expect.poll(read).toEqual(p);
  await timeline.press('Control+Shift+z');
  await expect.poll(read).toEqual(pasted);
  const lock = page.getByRole('button', { name: 'Toggle lock Merge destination', exact: true });
  await lock.click();
  const locked = await read();
  await action('Insert', 7, 2);
  await expect(page.getByRole('alert')).toContainText('unlocked timeline layers');
  expect(await read()).toEqual(locked);
  await page.getByRole('button', { name: 'Dismiss', exact: true }).click();
  await timeline.press('Control+z');
  await expect.poll(read).toEqual(pasted);

  await page.evaluate(() => {
    const read = navigator.clipboard.readText.bind(navigator.clipboard);
    navigator.clipboard.readText = async () => {
      const text = await read();
      await new Promise<void>(resolve => {
        document.documentElement.dataset.framesPending = 'true';
        document.addEventListener('release-frame-clipboard', () => resolve(), { once: true });
      });
      return text;
    };
  });
  await action('Insert', 7, 2);
  await expect(page.locator('html')).toHaveAttribute('data-frames-pending', 'true');
  await page.mouse.click(x(8), y(2));
  await page.evaluate(() => document.dispatchEvent(new Event('release-frame-clipboard')));
  await expect(page.getByRole('alert')).toContainText('frame paste destination changed');
  expect(await read()).toEqual(pasted);
});

async function recoverProject(page: Page) {
  await page.goto('/');
  const splash = page.getByRole('button', { name: 'Open editor', exact: true });
  const recover = page.getByRole('button', { name: 'Recover changes', exact: true });
  await expect(splash.or(recover)).toBeVisible();
  if (await splash.isVisible()) await splash.click();
  await recover.click();
  await expect(page.getByLabel('Drawing stage', { exact: true })).toBeFocused();
}

async function setup(page: Page, mergeTrack?: number, frameLabels?: Project['frameLabels'], blankTail = false) {
  const p = newProject();
  p.duration = 24;
  if (frameLabels) p.frameLabels = frameLabels;
  p.layers = Array.from({ length: 4 }, (_, i) => {
    const l = newLayer('Track ' + i);
    l.id = 'track' + i;
    if (i === mergeTrack) l.drawingMode = 'merge';
    l.keys = [0, 2, 4, 6, 8, 12].map((frame) => ({
      frame,
      shapes: [
        {
          id: `art${i}-${frame}`,
          kind: 'rectangle' as const,
          x: i * 40 + frame,
          y: 20,
          width: 20,
          height: 20,
          rotation: 0,
          fill: '#ff0000',
          stroke: '#000000',
          strokeWidth: 0,
          points: [],
        },
      ],
    }));
    if (blankTail && i === 3) l.keys.push({ frame: 20, shapes: [] });
    return l;
  });
  await page.addInitScript(
    (p) =>
      localStorage.setItem(
        'splash-recovery-v1',
        JSON.stringify({ project: p, folder: null, manifest: null }),
      ),
    p,
  );
  await recoverProject(page);
  const timeline = page.getByLabel('Timeline frames', { exact: true });
  const point = async (frame: number, row: number) => {
    const b = (await timeline.boundingBox())!;
    return { x: b.x + frame * 18 + 9, y: b.y + 25 + row * 28 + 14 };
  };
  const drag = async (a: number, r: number, b: number, s: number) => {
    const from = await point(a, r),
      to = await point(b, s);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 5 });
    await page.mouse.up();
  };
  const read = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  const pixel = (f: number, row: number) =>
    timeline.evaluate(
      (node, { f, row }) => {
        const c = node as HTMLCanvasElement,
          r = c.getBoundingClientRect();
        return [
          ...c
            .getContext('2d')!
            .getImageData(
              Math.floor(((f * 18 + 2) * c.width) / r.width),
              Math.floor(((25 + row * 28 + 3) * c.height) / r.height),
              1,
              1,
            ).data,
        ];
      },
      { f, row },
    );
  return { p, timeline, point, drag, read, pixel };
}

test('stage labels follow their recorded key and retain their names across copies and duration edits', async ({ page }) => {
  const labels = [{ frame: 2, name: 'Source', layerId: 'track3' }, { frame: 4, name: 'Unassigned' }, { frame: 18, name: 'Tail' }];
  const f = await setup(page, undefined, labels);
  const selectBlock = () => f.drag(2, 0, 5, 1);
  await selectBlock();
  await f.drag(3, 0, 9, 1);
  const moved = await f.read();
  expect(moved.layers[2].keys.find(key => key.frame === 8)?.shapes[0].x).toBe(122);
  expect(moved.frameLabels).toEqual([labels[1], { frame: 8, name: 'Source', layerId: 'track2' }, labels[2]]);
  await f.timeline.press('Control+z');
  await expect.poll(f.read).toEqual(f.p);

  await selectBlock();
  await f.timeline.press('Control+c');
  const destination = await f.point(14, 2);
  await page.mouse.click(destination.x, destination.y);
  await f.timeline.press('Control+v');
  const copied = await f.read();
  expect(copied.layers[1].keys.find(key => key.frame === 14)?.shapes[0].x).toBe(122);
  expect(copied.frameLabels).toEqual(labels);
  await f.timeline.press('Control+z');
  await expect.poll(f.read).toEqual(f.p);

  const duration = page.getByRole('spinbutton', { name: 'Frames', exact: true });
  await duration.fill('18');
  await duration.press('Tab');
  await expect(page.getByRole('alert')).toContainText('Remove frame labels beyond the new duration first.');
  await expect(duration).toHaveValue('24');
  expect(await f.read()).toEqual(f.p);
  await page.getByRole('button', { name: 'Dismiss', exact: true }).click();
  await duration.fill('19');
  await duration.press('Tab');
  await expect.poll(f.read).toEqual({ ...f.p, duration: 19 });
  await f.timeline.press('Control+z');
  await expect.poll(f.read).toEqual(f.p);
});

test('frame label and comment dialogs support keyboard editing and return to the timeline', async ({ page }) => {
  const f = await setup(page);
  const open = async (kind: 'label' | 'comment') => {
    await f.timeline.press('Shift+F10');
    const item = page.getByRole('menuitem', { name: `Edit frame ${kind}…`, exact: true });
    for (let i = 0; i < 30 && !await item.evaluate(element => element === document.activeElement); i++) {
      await page.keyboard.press('ArrowDown');
    }
    await expect(item).toBeFocused();
    await page.keyboard.press('Enter');
    return page.getByRole('dialog', { name: `Edit frame ${kind}`, exact: true });
  };
  const label = await open('label');
  await expect(label.getByRole('textbox', { name: 'Frame label name', exact: true })).toBeFocused();
  await page.keyboard.insertText('Cancelled label');
  await page.keyboard.press('Shift+Tab');
  await expect(label.getByRole('button', { name: 'Close dialog', exact: true })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(label.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(label).toHaveCount(0);
  await expect(f.timeline).toBeFocused();
  expect(await f.read()).toEqual(f.p);

  await open('label');
  await expect(label.getByRole('textbox')).toBeFocused();
  await page.keyboard.insertText('Start');
  await page.keyboard.press('Enter');
  await expect(f.timeline).toBeFocused();
  const labeled = { ...f.p, frameLabels: [{ frame: 0, name: 'Start', layerId: 'track0' }] };
  expect(await f.read()).toEqual(labeled);

  const comment = await open('comment');
  await expect(comment.getByRole('textbox', { name: 'Frame comment text', exact: true })).toBeFocused();
  await page.keyboard.insertText('Hold the pose');
  await page.keyboard.press('Enter');
  await page.keyboard.insertText('Then move left');
  await page.keyboard.press('Tab');
  await expect(comment.getByRole('button', { name: 'Save frame comment', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(f.timeline).toBeFocused();
  expect(await f.read()).toEqual({ ...labeled, frameComments: [{ frame: 0, text: 'Hold the pose\nThen move left', layerId: 'track0' }] });
  await page.keyboard.press('Control+z');
  await expect.poll(f.read).toEqual(labeled);
});

test('scene frame comments follow their keyframes through edits, Undo and recovery', async ({ page }) => {
  const f = await setup(page);
  const contextAt = async (frame: number, item: string) => {
    const { x, y } = await f.point(frame, 0);
    await page.mouse.click(x, y, { button: 'right' });
    await page.getByRole('menuitem', { name: item, exact: true }).click();
  };
  const open = async (frame: number) => {
    await contextAt(frame, 'Edit frame comment…');
    return page.getByRole('dialog', { name: 'Edit frame comment', exact: true });
  };
  const text = 'Hold the pose\nThen move left';
  const dialog = await open(2);
  const field = dialog.getByRole('textbox', { name: 'Frame comment text' });
  await field.fill('  ');
  await dialog.getByRole('button', { name: 'Save frame comment' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Enter a comment');
  expect(await f.read()).toEqual(f.p);
  await field.fill(text);
  await dialog.getByRole('button', { name: 'Save frame comment' }).click();
  const comments = [{ frame: 2, text, layerId: 'track3' }], saved = { ...f.p, frameComments: comments };
  await expect.poll(f.read).toEqual(saved);
  const current = page.getByLabel('Current frame comment');
  await expect(current).toHaveAttribute('title', text);
  const marker = (at: number, y: number) => f.timeline.evaluate((node: HTMLCanvasElement, { at, y }) => {
    const d = node.width / node.getBoundingClientRect().width;
    return Array.from(node.getContext('2d')!.getImageData(Math.floor((18 * at + 4) * d), Math.floor(y * d), 1, 1).data);
  }, { at, y });
  const cyan = [112, 217, 239, 255];
  await expect.poll(() => marker(2, 28)).toEqual(cyan);
  await expect.poll(() => marker(2, 3)).not.toEqual(cyan);
  await expect.poll(() => marker(2, 56)).not.toEqual(cyan);

  const reopened = await open(2);
  await reopened.getByRole('textbox').fill('Revised');
  await reopened.getByRole('button', { name: 'Save frame comment' }).click();
  await expect(current).toHaveText('Revised');
  await f.timeline.press('Control+z');
  await expect.poll(f.read).toEqual(saved);
  await (await open(2)).getByRole('button', { name: 'Remove frame comment' }).click();
  await expect(current).toHaveCount(0);
  expect(await f.read()).toEqual(f.p);
  await f.timeline.press('Control+z');
  await expect.poll(f.read).toEqual(saved);

  await contextAt(2, 'Insert frame');
  const inserted = await f.read();
  expect(inserted.duration).toBeGreaterThan(saved.duration);
  expect(inserted.frameComments).toEqual(comments);
  await f.timeline.press('Control+z');
  await expect.poll(f.read).toEqual(saved);
  await contextAt(2, 'Remove keyframes');
  const removed = await f.read();
  expect(removed.layers[3].keys.some(key => key.frame === 2)).toBe(false);
  expect(removed.frameComments).toBeUndefined();
  await f.timeline.press('Control+z');
  await expect.poll(f.read).toEqual(saved);

  await f.drag(2, 0, 5, 1);
  await f.drag(3, 0, 9, 1);
  expect((await f.read()).layers[2].keys.find(key => key.frame === 8)?.shapes[0].x).toBe(122);
  expect((await f.read()).frameComments).toEqual([{ frame: 8, text, layerId: 'track2' }]);
  await expect.poll(() => marker(8, 56)).toEqual(cyan);
  await expect.poll(() => marker(2, 28)).not.toEqual(cyan);
  await f.timeline.press('Control+z');
  await f.drag(2, 0, 5, 1);
  await f.timeline.press('Control+c');
  const destination = await f.point(14, 2);
  await page.mouse.click(destination.x, destination.y);
  await f.timeline.press('Control+v');
  expect((await f.read()).layers[1].keys.find(key => key.frame === 14)?.shapes[0].x).toBe(122);
  expect((await f.read()).frameComments).toEqual(comments);
  await f.timeline.press('Control+z');
  await expect.poll(f.read).toEqual(saved);

  const tail = await open(18);
  await tail.getByRole('textbox').fill('Final cue');
  await tail.getByRole('button', { name: 'Save frame comment' }).click();
  const duration = page.getByRole('spinbutton', { name: 'Frames', exact: true });
  await duration.fill('18');
  await duration.press('Tab');
  await expect(page.getByRole('alert')).toContainText('Remove keyframes beyond the new duration first.');
  await expect(duration).toHaveValue('24');
  expect((await f.read()).frameComments).toEqual([...comments, { frame: 18, text: 'Final cue', layerId: 'track3' }]);
  await page.getByRole('button', { name: 'Dismiss', exact: true }).click();
  await duration.fill('19');
  await duration.press('Tab');
  expect((await f.read()).duration).toBe(19);
  expect((await f.read()).frameComments?.at(-1)).toEqual({ frame: 18, text: 'Final cue', layerId: 'track3' });
  await f.timeline.press('Control+z');
  await f.timeline.press('Control+z');
  await expect.poll(f.read).toEqual(saved);

  const recoveryPage = await page.context().newPage();
  await recoverProject(recoveryPage);
  const restored = recoveryPage.getByLabel('Timeline frames', { exact: true });
  await restored.click({ position: { x: 44, y: 40 } });
  await expect(recoveryPage.getByLabel('Current frame comment')).toHaveAttribute('title', text);
  await recoveryPage.close();
});

test('stage frame label text sits beside its flag and stops at the next artwork keyframe', async ({ page }) => {
  const f = await setup(page, undefined, [
    { frame: 2, name: 'MMMMMMMMMMMMMMMMMMMM', layerId: 'track3' },
    { frame: 8, name: 'Unassigned' },
  ]);
  const goldPixels = (left: number, top: number, width: number, height: number) => f.timeline.evaluate(
    (canvas: HTMLCanvasElement, { left, top, width, height }) => {
      const data = canvas.getContext('2d')!.getImageData(left, top, width, height).data;
      let count = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i] > 220 && data[i + 1] > 175 && data[i + 2] < 150) count++;
      }
      return count;
    },
    { left, top, width, height },
  );
  await expect.poll(() => goldPixels(45, 44, 9, 8)).toBeGreaterThan(0);
  expect(await goldPixels(54, 44, 18, 8)).toBeGreaterThan(0);
  expect(await goldPixels(72, 44, 18, 8)).toBe(0);
  expect(await goldPixels(36, 25, 36, 19)).toBe(0);
  expect(await goldPixels(36, 0, 36, 25)).toBe(0);
  expect(await goldPixels(37, 45, 1, 6)).toBe(6);
  expect(await goldPixels(8 * 18, 25, 18, 27)).toBe(0);
});

test('stage frame labels display, reject duplicate names, recover, rename and undo removal', async ({ page }) => {
  const f = await setup(page);
  const open = async (frame: number) => {
    const p = await f.point(frame, 0);
    await page.mouse.click(p.x, p.y, { button: 'right' });
    await page.getByRole('menuitem', { name: 'Edit frame label…', exact: true }).click();
    return page.getByRole('dialog', { name: 'Edit frame label', exact: true });
  };
  const save = async (frame: number, name: string) => {
    const dialog = await open(frame);
    await dialog.getByLabel('Frame label name').fill(name);
    await dialog.getByRole('button', { name: 'Save frame label' }).click();
    return dialog;
  };
  const current = page.getByLabel('Current frame label', { exact: true });
  const original = await save(2, 'Reveal');
  await expect(original).toHaveCount(0);
  await expect(current).toHaveText('Reveal');
  const added = { ...f.p, frameLabels: [{ frame: 2, name: 'Reveal', layerId: 'track3' }] };
  expect(await f.read()).toEqual(added);
  expect(await f.timeline.evaluate((node: HTMLCanvasElement) =>
    Array.from(node.getContext('2d')!.getImageData(37, 47, 1, 1).data)))
    .toEqual([255, 210, 119, 255]);
  const duplicate = await save(4, 'Reveal');
  await expect(duplicate.getByRole('alert')).toContainText('unique');
  expect(await f.read()).toEqual(added);
  await duplicate.getByRole('button', { name: 'Cancel', exact: true }).click();
  await save(2, 'Reveal motion');
  const renamed = { ...f.p, frameLabels: [{ frame: 2, name: 'Reveal motion', layerId: 'track3' }] };
  await expect(current).toHaveText('Reveal motion');
  expect(await f.read()).toEqual(renamed);
  const dialog = await open(2);
  await dialog.getByRole('button', { name: 'Remove frame label' }).click();
  await expect(current).toHaveCount(0);
  expect(await f.read()).toEqual(f.p);
  await f.timeline.press('Control+z');
  await expect.poll(f.read).toEqual(renamed);
  // Use a fresh page in the same storage context to avoid a fixture reseed on reload.
  const recovered = await page.context().newPage();
  await recoverProject(recovered);
  await recovered.getByLabel('Timeline frames', { exact: true }).click({ position: { x: 45, y: 40 } });
  await expect(recovered.getByLabel('Current frame label', { exact: true })).toHaveText('Reveal motion');
  await recovered.close();
});

test('label text and script badge render on the owning keyframe and move together across layers', async ({ page }) => {
  const f = await setup(page);
  const start = await f.point(2, 1);
  await page.mouse.click(start.x, start.y);
  const panel = page.locator('[data-keyframe-properties]');
  const label = panel.getByLabel('Frame label name');
  await label.fill('Cue');
  await label.press('Enter');
  await panel.getByRole('button', { name: 'Open frame script' }).click();
  await page.getByRole('dialog', { name: 'Edit frame source' }).getByRole('button', { name: 'Close dialog' }).click();
  const before = await f.read();
  expect(before.frameLabels).toEqual([{ frame: 2, name: 'Cue', layerId: 'track2' }]);
  expect(before.frameScripts).toEqual([{ frame: 2, source: '// Code goes here.\n', layerId: 'track2' }]);
  const markers = (frame: number, row: number) => f.timeline.evaluate(
    (canvas: HTMLCanvasElement, { frame, row }) => {
      const top = row < 0 ? 0 : 25 + 28 * row;
      const ctx = canvas.getContext('2d')!;
      const labelBytes = ctx.getImageData(18 * frame + 9, top + 19, 9, 8).data;
      const scriptBytes = ctx.getImageData(18 * frame, top, 18, 15).data;
      let gold = false, script = false;
      for (let i = 0; i < labelBytes.length; i += 4)
        gold ||= labelBytes[i] > 220 && labelBytes[i + 1] > 175 && labelBytes[i + 2] < 150;
      for (let i = 0; i < scriptBytes.length; i += 4)
        script ||= scriptBytes[i] === 22 && scriptBytes[i + 1] === 78 && scriptBytes[i + 2] === 99;
      return { gold, script };
    }, { frame, row },
  );
  await expect.poll(() => markers(2, 1)).toEqual({ gold: true, script: true });
  expect(await markers(2, 0)).toEqual({ gold: false, script: false });
  expect(await markers(2, -1)).toEqual({ gold: false, script: false });
  await page.mouse.click(start.x, start.y);
  await f.drag(2, 1, 5, 2);
  const moved = await f.read();
  expect(moved.frameLabels).toEqual([{ frame: 5, name: 'Cue', layerId: 'track1' }]);
  expect(moved.frameScripts).toEqual([{ frame: 5, source: '// Code goes here.\n', layerId: 'track1' }]);
  expect(moved.layers[1].keys.some(key => key.frame === 5)).toBe(true);
  await expect.poll(() => markers(5, 2)).toEqual({ gold: true, script: true });
  expect(await markers(2, 1)).toEqual({ gold: false, script: false });
  await f.timeline.press('Control+z');
  await expect.poll(f.read).toEqual(before);
  await expect.poll(() => markers(2, 1)).toEqual({ gold: true, script: true });
  await f.timeline.press('Control+Shift+z');
  await expect.poll(f.read).toEqual(moved);
  const recovered = await page.context().newPage();
  await recoverProject(recovered);
  const reopened = await recovered.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project);
  expect(reopened).toEqual(moved);
  await recovered.close();

  const held = await f.point(7, 3);
  await page.mouse.click(held.x, held.y, { button: 'right' });
  await page.getByRole('menuitem', { name: 'Script…', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Edit frame source' })).toBeVisible();
  const attached = await f.read();
  expect(attached.frameScripts?.at(-1)).toEqual({ frame: 7, source: '// Code goes here.\n', layerId: 'track0' });
  expect(attached.layers[0].keys.find(key => key.frame === 7)?.shapes)
    .toEqual(moved.layers[0].keys.find(key => key.frame === 6)?.shapes);
});

for (const mergeTrack of [2, 3]) {
  test(`frame drag crosses drawing modes with Merge Drawing on track ${mergeTrack}`, async ({ page }) => {
    const f = await setup(page, mergeTrack);
    await f.drag(2, 0, 2, 0);
    await f.drag(2, 0, 4, 1);
    const out = await f.read();
    const expected = structuredClone(f.p);
    const key = expected.layers[3].keys.splice(1, 1)[0];
    const received = out.layers[2].keys.find(key => key.frame === 4)!;
    expect(received.shapes[0].id).not.toBe(key.shapes[0].id);
    key.frame = 4;
    key.shapes[0].id = received.shapes[0].id;
    expected.layers[2].keys[2] = key;
    expect(out).toEqual(expected);
    await f.timeline.press('Control+z');
    await expect.poll(f.read).toEqual(f.p);
    await f.timeline.press('Control+Shift+z');
    await expect.poll(f.read).toEqual(out);
  });
}

test('first drag selects a rectangular block without edits, second drag moves it across overlapping layers with one Undo', async ({
  page,
}) => {
  const f = await setup(page);
  const unselected = await f.pixel(5, 1);
  await f.drag(2, 0, 5, 1);
  await expect(f.timeline).toHaveAccessibleDescription(/Frames 3 to 6 selected across 2 layers\./);
  await expect(f.timeline).toBeFocused();
  await expect(page.getByRole('status').filter({ hasText: 'Frames 3 to 6 selected across 2 layers.' })).toHaveAttribute('aria-live', 'polite');
  expect(await f.read()).toEqual(f.p);
  await expect.poll(() => f.pixel(5, 1)).not.toEqual(unselected);
  const selected = await f.pixel(5, 1);
  for (const row of [0, 1])
    for (const frame of [2, 5]) expect(await f.pixel(frame, row)).toEqual(selected);
  await f.drag(3, 0, 9, 1);
  const out = await f.read();
  expect(out).not.toEqual(f.p);
  // Display rows are top-to-bottom: track3/track2 move to track2/track1.
  expect(out.layers[2].keys.find((k) => k.frame === 8)!.shapes[0].x).toBe(122);
  expect(out.layers[1].keys.find((k) => k.frame === 8)!.shapes[0].x).toBe(82);
  expect(out.layers[0]).toEqual(f.p.layers[0]);
  expect(out.duration).toBe(f.p.duration);
  expect(out.layers[3].keys).toEqual(
    f.p.layers[3].keys.filter((k) => k.frame !== 2 && k.frame !== 4),
  );
  expect(out.layers[2].keys.map((k) => k.frame)).toEqual([0, 6, 8, 10, 12]);
  expect(out.layers[1].keys.map((k) => k.frame)).toEqual([0, 2, 4, 6, 8, 10, 12]);
  await f.timeline.focus();
  await page.keyboard.press('Control+z');
  await expect.poll(f.read).toEqual(f.p);
  await page.keyboard.press('Control+Shift+z');
  await expect.poll(f.read).toEqual(out);
  await f.timeline.press('Home');
  await expect(f.timeline).not.toHaveAccessibleDescription(/selected across/);
});
test('keyboard layer navigation replaces the old block before a keyframe edit', async ({ page }) => {
  const f = await setup(page);
  await f.drag(2, 0, 6, 1);
  await expect(f.timeline).toHaveAccessibleDescription(/Frames 3 to 7 selected across 2 layers\./);
  await f.timeline.press('ArrowDown');
  await f.timeline.press('ArrowDown');
  await expect(f.timeline).toHaveAccessibleDescription(/Frame 7 of 24\. Layer Track 1\./);
  await expect(f.timeline).not.toHaveAccessibleDescription(/selected across/);
  expect(await f.read()).toEqual(f.p);

  await f.timeline.press('Shift+F6');
  const expected = structuredClone(f.p);
  expected.layers[1].keys = expected.layers[1].keys.filter(key => key.frame !== 6);
  await expect.poll(f.read).toEqual(expected);
  await f.timeline.press('Control+z');
  await expect.poll(f.read).toEqual(f.p);
});

test('dragging from a newly inserted keyframe starts a fresh range selection', async ({ page }) => {
  const f = await setup(page);
  await f.drag(3, 0, 3, 0);
  await f.timeline.press('F6');
  await expect.poll(async () => (await f.read()).layers[3].keys.map(key => key.frame)).toContain(3);
  const inserted = await f.read();

  await f.drag(3, 0, 9, 1);
  expect(await f.read()).toEqual(inserted);
  await expect(f.timeline).toHaveAccessibleDescription(/Frames 4 to 10 selected across 2 layers/);
});

for (const mode of ['Drag selected frames', 'Drag active range between layers', 'Drag selected layer ranges together']) {
  test(`can select a new frame block after moving with ${mode} enabled`, async ({ page }) => {
    const f = await setup(page);
    await f.drag(2, 0, 5, 0);
    if (mode === 'Drag selected layer ranges together')
      await page.getByText('Multi-layer frame edits', { exact: true }).click();
    await page.getByLabel(mode, { exact: true }).check();
    await f.drag(3, 0, 15, 0);
    await expect.poll(async () => (await f.read()).layers[3].keys.map(key => key.frame)).toContain(14);
    const moved = await f.read();

    await f.drag(6, 0, 10, 1);
    await expect(f.timeline).toHaveAccessibleDescription(/Frames 7 to 11 selected across 2 layers/);
    expect(await f.read()).toEqual(moved);
  });
}

test('a new range drag works after the timeline misses a ruler release', async ({ page }) => {
  const f = await setup(page);
  await f.timeline.evaluate(canvas => {
    // Simulate an interrupted gesture whose release never reached the editor.
    for (const type of ['pointerup', 'lostpointercapture'])
      canvas.addEventListener(type, event => event.stopImmediatePropagation(), { capture: true, once: true });
  });
  const point = await f.point(2, 0);
  await page.mouse.move(point.x, point.y - 28);
  await page.mouse.down();
  await page.mouse.up();
  await f.drag(4, 0, 8, 1);
  await expect(f.timeline).toHaveAccessibleDescription(/Frames 5 to 9 selected across 2 layers/);
  expect(await f.read()).toEqual(f.p);
});

test('Escape dismisses a completed timeline range without moving the playhead or editing keys', async ({ page }) => {
  const f = await setup(page);
  await f.drag(2, 0, 6, 1);
  await expect(f.timeline).toHaveAccessibleDescription(/Frames 3 to 7 selected across 2 layers/);
  await f.timeline.press('Escape');
  await expect(f.timeline).toBeFocused();
  await expect(f.timeline).toHaveAccessibleDescription(/Frame 7 of 24\. Layer Track 3\./);
  await expect(f.timeline).not.toHaveAccessibleDescription(/ selected across /);
  expect(await f.read()).toEqual(f.p);
  await f.timeline.press('Shift+F6');
  const expected = structuredClone(f.p);
  expected.layers[3].keys = expected.layers[3].keys.filter(key => key.frame !== 6);
  await expect.poll(f.read).toEqual(expected);
  await f.timeline.press('Control+z');
  await expect.poll(f.read).toEqual(f.p);
});

test('multi-layer Copy and Paste route the whole block to the clicked destination rows', async ({
  page,
}) => {
  const f = await setup(page);
  await f.drag(2, 0, 5, 1);
  await f.timeline.focus();
  await page.keyboard.press('Control+c');
  expect(await f.read()).toEqual(f.p);
  const dest = await f.point(14, 2);
  await page.mouse.click(dest.x, dest.y);
  await page.keyboard.press('Control+v');
  const out = await f.read();
  expect(out.layers[1].keys.find((k) => k.frame === 14)!.shapes[0].x).toBe(122);
  expect(out.layers[0].keys.find((k) => k.frame === 14)!.shapes[0].x).toBe(82);
  expect(out.layers[1].keys.map(key => key.frame)).toEqual([0, 2, 4, 6, 8, 12, 14, 16]);
  expect(out.layers[0].keys.map(key => key.frame)).toEqual([0, 2, 4, 6, 8, 12, 14, 16]);
  expect(out.layers[3]).toEqual(f.p.layers[3]);
  expect(out.layers[2]).toEqual(f.p.layers[2]);
});
test('Delete frames closes painted and empty holds without authoring new keys', async ({ page }) => {
  const f = await setup(page, undefined, undefined, true);
  const remove = async (at: number, throughMenu: boolean) => {
    const point = await f.point(at, 0);
    await page.mouse.click(point.x, point.y, { button: throughMenu ? 'right' : 'left' });
    if (throughMenu) await page.getByRole('menuitem', { name: 'Delete frames', exact: true }).click();
    else await f.timeline.press('Shift+F5');
  };
  const expected = structuredClone(f.p);
  expected.schemaVersion = 72;
  expected.layers[3].keys = expected.layers[3].keys.map(key =>
    key.frame > 9 ? { ...key, frame: key.frame - 1 } : key);
  expected.layers[3].keys.push({ frame: 23, shapes: [], endOfLayer: true });
  await remove(9, true);
  await expect.poll(f.read).toEqual(expected);

  const shortened = structuredClone(expected);
  shortened.layers[3].keys.at(-1)!.frame = 22;
  await remove(20, false);
  await expect.poll(f.read).toEqual(shortened);
  await f.timeline.press('Control+z');
  await expect.poll(f.read).toEqual(expected);
  await f.timeline.press('Control+Shift+z');
  await expect.poll(f.read).toEqual(shortened);

  // Deleting the blank hold's first frame still leaves later blank frames.
  // Their boundary keeps the previous artwork from extending into them.
  const retainedBlank = structuredClone(shortened);
  retainedBlank.layers[3].keys.at(-1)!.frame = 21;
  await remove(19, true);
  await expect.poll(f.read).toEqual(retainedBlank);
});

for (const command of ['Shift+F5', 'context menu'] as const) {
  test(`${command} shortens only its layer after deleting trailing blank frames`, async ({ page }) => {
    const f = await setup(page, undefined, undefined, true);
    await f.drag(20, 0, 23, 0);
    if (command === 'Shift+F5') await f.timeline.press(command);
    else {
      const point = await f.point(22, 0);
      await page.mouse.click(point.x, point.y, { button: 'right' });
      await page.getByRole('menuitem', { name: 'Delete frames', exact: true }).click();
    }

    const expected = structuredClone(f.p);
    expected.schemaVersion = 72;
    expected.layers[3].keys.at(-1)!.endOfLayer = true;
    await expect.poll(f.read).toEqual(expected);
    await expect(page.getByText(/Frame 21\s*\/\s*24/)).toBeVisible();
    await f.timeline.press('Control+z');
    await expect.poll(f.read).toEqual(f.p);
    await f.timeline.press('Control+Shift+z');
    await expect.poll(f.read).toEqual(expected);

    const last = await f.point(19, 0);
    await page.mouse.click(last.x, last.y);
    await f.timeline.press('F5');
    await expect.poll(async () => (await f.read()).layers[3].keys.at(-1)!.frame).toBe(21);
    const added = await f.point(20, 0);
    await page.mouse.click(added.x, added.y);
    await f.timeline.press('Shift+F5');
    await expect.poll(f.read).toEqual(expected);
  });

  test(`${command} deletes the selected frame block and closes the gap on both tracks`, async ({ page }) => {
    const f = await setup(page);
    await f.drag(2, 0, 5, 1);
    if (command === 'Shift+F5') await f.timeline.press(command);
    else {
      const point = await f.point(3, 1);
      const items = page.getByRole('menu', { name: 'Editing actions' }).getByRole('menuitem');
      const menuState = () => items.evaluateAll(buttons => buttons.map(button => ({
        label: button.textContent,
        disabled: (button as HTMLButtonElement).disabled,
      })));
      await page.mouse.click(point.x, point.y, { button: 'right' });
      const activeMenu = await menuState();
      expect(activeMenu).toContainEqual({ label: 'Delete frames', disabled: false });
      const selectionLayers = page.getByLabel('Selection layers', { exact: true });
      await page.keyboard.press('Escape');
      await selectionLayers.selectOption('visible');
      const outside = await f.point(0, 3);
      await page.mouse.click(outside.x, outside.y);
      await f.drag(2, 0, 5, 1);
      await expect(f.timeline).toHaveAccessibleDescription(/Frames 3 to 6 selected across 2 layers/);
      await page.mouse.click(point.x, point.y, { button: 'right' });
      await expect(f.timeline).toHaveAccessibleDescription(/Frames 3 to 6 selected across 2 layers/);
      expect(await menuState()).toEqual(activeMenu);
      await items.filter({ hasText: /^Delete frames$/ }).click();
      await expect(selectionLayers).toHaveValue('visible');
    }
    const expected = structuredClone(f.p);
    for (const track of expected.layers.slice(2)) {
      track.keys = track.keys.filter(key => key.frame < 2 || key.frame > 5)
        .map(key => ({ ...key, frame: key.frame > 5 ? key.frame - 4 : key.frame }));
      track.keys.push({ frame: expected.duration - 4, shapes: [], endOfLayer: true });
      expected.schemaVersion = 72;
    }
    await expect.poll(f.read).toEqual(expected);
    await f.timeline.press('Control+z');
    await expect.poll(f.read).toEqual(f.p);
    await f.timeline.press('Control+Shift+z');
    await expect.poll(f.read).toEqual(expected);
  });
}
for (const destination of [
  { at: 21, name: 'blank hold' },
  { at: 9, name: 'painted hold' },
  { at: 12, name: 'cell with an authored key' },
]) test(`cutting one key and pasting into a ${destination.name} adds no trailing key`, async ({ page }) => {
  const f = await setup(page, undefined, undefined, true);
  const original = f.p.layers[3];
  const menu = async (at: number, command: string) => {
    const point = await f.point(at, 0);
    await page.mouse.click(point.x, point.y, { button: 'right' });
    await page.getByRole('menuitem', { name: command, exact: true }).click();
  };
  await menu(2, 'Cut frames');
  const cut = structuredClone(f.p);
  cut.layers[3].keys = original.keys.filter(key => key.frame !== 2);
  await expect.poll(f.read).toEqual(cut);
  await menu(destination.at, 'Paste frames');
  const pasted = structuredClone(cut);
  pasted.duration++;
  pasted.layers[3].keys = [
    ...cut.layers[3].keys.map(key => key.frame < destination.at ? key : { ...key, frame: key.frame + 1 }),
    { ...original.keys[1], frame: destination.at },
  ].sort((a, b) => a.frame - b.frame);
  await expect.poll(f.read).toEqual(pasted);
  await f.timeline.press('Control+z');
  await expect.poll(f.read).toEqual(cut);
  await f.timeline.press('Control+z');
  await expect.poll(f.read).toEqual(f.p);
  await f.timeline.press('Control+Shift+z');
  await f.timeline.press('Control+Shift+z');
  await expect.poll(f.read).toEqual(pasted);
});

for (const mode of ['active', 'visible'] as const) {
  test(`context paste inside a selected range uses the clicked column in ${mode} mode`, async ({ page }) => {
    const f = await setup(page);
    await page.getByLabel('Selection layers', { exact: true }).selectOption(mode);
    await f.drag(2, 0, 2, 0);
    await f.timeline.press('Control+c');
    await f.drag(7, 1, 11, 1);
    const target = await f.point(9, 1);
    await page.mouse.click(target.x, target.y, { button: 'right' });
    await page.getByRole('menuitem', { name: 'Paste frames', exact: true }).click();
    const pasted = await f.read();
    expect(pasted.layers[2].keys.find(key => key.frame === 9)?.shapes[0]?.x).toBe(122);
    expect(pasted.layers[2].keys.some(key => key.frame === 11)).toBe(false);
    expect(pasted.layers[3]).toEqual(f.p.layers[3]);
    await f.timeline.press('Control+z');
    await expect.poll(f.read).toEqual(f.p);
    await f.timeline.press('Control+Shift+z');
    await expect.poll(f.read).toEqual(pasted);
  });
}

test('multi-layer context Cut preserves the selected rectangle and can paste all its tracks', async ({
  page,
}) => {
  const f = await setup(page);
  await page.getByLabel('Selection layers', { exact: true }).selectOption('visible');
  await f.drag(2, 0, 5, 1);
  const point = await f.point(3, 1);
  await page.mouse.click(point.x, point.y, { button: 'right' });
  await page.getByRole('menuitem', { name: 'Cut frames', exact: true }).click();
  const cut = await f.read();
  expect(cut.layers[3].keys.find((k) => k.frame === 2)!.shapes).toEqual([]);
  expect(cut.layers[2].keys.find((k) => k.frame === 2)!.shapes).toEqual([]);
  const dest = await f.point(14, 2);
  await page.mouse.click(dest.x, dest.y, { button: 'right' });
  await page.getByRole('menuitem', { name: 'Paste frames', exact: true }).click();
  const out = await f.read();
  expect(out.layers[1].keys.find((k) => k.frame === 14)!.shapes[0].x).toBe(122);
  expect(out.layers[0].keys.find((k) => k.frame === 14)!.shapes[0].x).toBe(82);
});
for (const command of ['Shift+F6', 'context menu'] as const) {
  test(`${command} removes keyframes across selected layers without moving later keys`, async ({ page }) => {
    const f = await setup(page);
    if (command === 'context menu') await page.getByLabel('Selection layers', { exact: true }).selectOption('visible');
    await f.drag(0, 0, 5, 1);
    if (command === 'Shift+F6') await f.timeline.press(command);
    else {
      const point = await f.point(3, 1);
      await page.mouse.click(point.x, point.y, { button: 'right' });
      await page.getByRole('menuitem', { name: 'Remove keyframes', exact: true }).click();
    }
    const expected = structuredClone(f.p);
    for (const track of expected.layers.slice(2))
      track.keys = track.keys.filter(key => key.frame === 0 || key.frame > 5);
    await expect.poll(f.read).toEqual(expected);
    await f.timeline.press('Control+z');
    await expect.poll(f.read).toEqual(f.p);
    await f.timeline.press('Control+Shift+z');
    await expect.poll(f.read).toEqual(expected);
  });
}
test('modifier dragging copies a selected block; Escape cancels an initial marquee without writes', async ({
  page,
}) => {
  const f = await setup(page);
  await f.drag(2, 0, 5, 1);
  await page.keyboard.down('Alt');
  await f.drag(3, 0, 11, 2);
  await page.keyboard.up('Alt');
  const out = await f.read();
  expect(out.layers[3]).toEqual(f.p.layers[3]);
  expect(out.layers[2]).toEqual(f.p.layers[2]);
  expect(out.layers[1].keys.find((k) => k.frame === 10)!.shapes[0].x).toBe(122);
  const from = await f.point(18, 0),
    to = await f.point(20, 2);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  expect(await f.read()).toEqual(out);
});

test('history changes during a block drag cannot move stale frames', async ({ page }) => {
  const f = await setup(page);
  await f.drag(2, 0, 5, 1);
  const from = await f.point(3, 0),
    to = await f.point(9, 1);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y);
  await page.getByLabel('Layer name', { exact: true }).evaluate((node) => {
    const input = node as HTMLInputElement;
    input.value = 'User layer edit';
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await page.mouse.up();
  const expected = structuredClone(f.p);
  expected.layers[3].name = 'User layer edit';
  expect(await f.read()).toEqual(expected);
});
test('Escape restores the previous frame rectangle and releases native pointer capture', async ({
  page,
}) => {
  const f = await setup(page);
  await f.drag(2, 0, 5, 1);
  const selected = await f.pixel(2, 0);
  const from = await f.point(14, 0),
    to = await f.point(18, 2);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  expect(await f.pixel(2, 0)).toEqual(selected);
  expect(await f.pixel(5, 1)).toEqual(selected);
  expect(await f.read()).toEqual(f.p);
  expect(await f.timeline.evaluate((n) => n.hasPointerCapture(1))).toBe(false);
});

test('same-layer block movement retains artwork identities without source or destination boundary keys', async ({
  page,
}) => {
  const f = await setup(page);
  await f.drag(2, 0, 5, 0);
  await f.drag(3, 0, 9, 0);
  const out = await f.read();
  expect(out.layers[3].keys.find((k) => k.frame === 8)!.shapes[0].id).toBe('art3-2');
  expect(out.layers[3].keys.map((k) => k.frame)).toEqual([0, 6, 8, 10, 12]);
  expect(out.layers[2]).toEqual(f.p.layers[2]);
  expect(out.duration).toBe(f.p.duration);
});

test('moving a single keyframe adds no source blank or destination restoration key', async ({
  page,
}) => {
  const f = await setup(page);
  await f.drag(2, 0, 2, 0);
  await f.drag(2, 0, 9, 0);
  const out = await f.read();
  expect(out.layers[3].keys).toEqual(
    [
      ...f.p.layers[3].keys.filter((k) => k.frame !== 2),
      { ...f.p.layers[3].keys.find((k) => k.frame === 2)!, frame: 9 },
    ].sort((a, b) => a.frame - b.frame),
  );
  expect(out.duration).toBe(f.p.duration);
  await f.timeline.focus();
  await page.keyboard.press('Control+z');
  await expect.poll(f.read).toEqual(f.p);
  await page.keyboard.press('Control+Shift+z');
  await expect.poll(f.read).toEqual(out);
});

test('dropping onto existing keyframes replaces them without inserting or shifting any outside keys', async ({
  page,
}) => {
  const f = await setup(page);
  await f.drag(2, 0, 2, 0);
  await f.drag(2, 0, 8, 0);
  const out = await f.read();
  expect(out.layers[3].keys).toEqual(
    [
      ...f.p.layers[3].keys.filter((k) => k.frame !== 2 && k.frame !== 8),
      { ...f.p.layers[3].keys.find((k) => k.frame === 2)!, frame: 8 },
    ].sort((a, b) => a.frame - b.frame),
  );
  expect(out.duration).toBe(f.p.duration);
  expect(out.layers.slice(0, 3)).toEqual(f.p.layers.slice(0, 3));
  await f.timeline.focus();
  await page.keyboard.press('Control+z');
  await expect.poll(f.read).toEqual(f.p);
  await page.keyboard.press('Control+Shift+z');
  await expect.poll(f.read).toEqual(out);
});

test('moving the first frame adds only the required blank frame zero', async ({ page }) => {
  const f = await setup(page);
  await f.drag(0, 0, 0, 0);
  await f.drag(0, 0, 9, 0);
  const out = await f.read();
  expect(out.layers[3].keys).toEqual(
    [
      { frame: 0, shapes: [] },
      ...f.p.layers[3].keys.slice(1),
      { ...f.p.layers[3].keys[0], frame: 9 },
    ].sort((a, b) => a.frame - b.frame),
  );
  expect(out.duration).toBe(f.p.duration);
  await f.timeline.focus();
  await page.keyboard.press('Control+z');
  await expect.poll(f.read).toEqual(f.p);
});

test('moving overlapping rows at the same time reads original keys and creates no padding', async ({
  page,
}) => {
  const f = await setup(page);
  await f.drag(2, 0, 5, 1);
  await f.drag(3, 0, 3, 1);
  const out = await f.read();
  expect(out.layers[3].keys.map((k) => k.frame)).toEqual([0, 6, 8, 12]);
  for (const row of [1, 2])
    expect(out.layers[row].keys.map((k) => k.frame)).toEqual([0, 2, 4, 6, 8, 12]);
  expect(out.layers[2].keys[1].shapes[0].x).toBe(122);
  expect(out.layers[1].keys[1].shapes[0].x).toBe(82);
  expect(out.duration).toBe(f.p.duration);
});

test('dragging held cells does not manufacture keyframes', async ({ page }) => {
  const f = await setup(page);
  await f.drag(3, 0, 3, 0);
  await f.drag(3, 0, 9, 0);
  expect(await f.read()).toEqual(f.p);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('Escape releases frame selection and movement captures while preserving the previous block', async ({ page }) => {
  const f = await setup(page);
  const unselected = await f.pixel(2, 0);
  await f.drag(2, 0, 5, 1);
  await expect.poll(() => f.pixel(2, 0)).not.toEqual(unselected);
  const selected = await f.pixel(2, 0);
  async function cancel(from: [number, number], to: [number, number]) {
    const a = await f.point(...from), b = await f.point(...to);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    expect(await f.timeline.evaluate(node => node.hasPointerCapture(1))).toBe(true);
    await page.mouse.move(b.x, b.y, { steps: 3 });
    await page.keyboard.press('Escape');
    expect(await f.timeline.evaluate(node => node.hasPointerCapture(1))).toBe(false);
    await page.mouse.up();
    await expect.poll(() => f.pixel(2, 0)).toEqual(selected);
    await expect.poll(() => f.pixel(5, 1)).toEqual(selected);
    expect(await f.read()).toEqual(f.p);
  }
  await cancel([6, 2], [8, 3]);
  await cancel([3, 0], [9, 1]);
  await f.drag(3, 0, 9, 1);
  await expect.poll(async () => (await f.read()).layers[2].keys.some(k => k.frame === 8 && k.shapes[0]?.x === 122)).toBe(true);
  await f.timeline.press('Control+z');
  expect(await f.read()).toEqual(f.p);
});
