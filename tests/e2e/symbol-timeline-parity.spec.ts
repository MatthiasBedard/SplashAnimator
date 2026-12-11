import { expect, test, type Page } from '@playwright/test';
import { newProject, type Project, type SymbolDefinition, type Vector } from '../../packages/document/src';
import { symbolInstance } from '../../packages/geometry/src/symbols';

// The same timeline command must do the same thing on the scene timeline and
// inside a symbol's timeline.

const art: Vector = {
  id: 'leaf', kind: 'rectangle', x: 0, y: 0, width: 60, height: 40, rotation: 0, opacity: 1,
  fill: '#ff0000', stroke: '#000000', strokeWidth: 0, points: [],
};

async function setup(page: Page) {
  const issues: string[] = [];
  page.on('pageerror', error => issues.push(String(error)));
  const p = newProject();
  p.width = 500;
  p.height = 300;
  p.duration = 8;
  p.layers[0].drawingMode = 'object';
  // Scene and symbol hold the same two-key animation of the same artwork.
  const keys = [
    { frame: 0, shapes: [structuredClone(art)] },
    { frame: 4, shapes: [{ ...structuredClone(art), x: 40 }] },
  ];
  p.layers[0].keys = structuredClone(keys);
  const definition: SymbolDefinition = {
    id: 'clip', name: 'Parity clip', width: 100, height: 80, shapes: structuredClone(keys[0].shapes),
    timeline: { duration: 8, keys: structuredClone(keys.slice(1)) },
  };
  p.symbols = [definition];
  p.layers.push({
    ...structuredClone(p.layers[0]), id: 'placed', name: 'Placed', locked: true,
    keys: [{ frame: 0, shapes: [symbolInstance(definition, 300, 150)] }],
  });
  await page.addInitScript(project => {
    if (sessionStorage.getItem('parity-seeded')) return;
    sessionStorage.setItem('parity-seeded', '1');
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
  }, p);
  await page.goto('/');
  const splash = page.getByRole('button', { name: 'Open editor', exact: true });
  const recover = page.getByRole('button', { name: 'Recover changes', exact: true });
  await expect(splash.or(recover)).toBeVisible({ timeout: 30_000 });
  if (await splash.isVisible()) await splash.click();
  await recover.click();
  await expect(page.locator('[data-project-recovery]')).toHaveCount(0);
  const read = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  const timeline = page.getByLabel('Timeline frames', { exact: true });
  const workspace = page.getByRole('main', { name: 'Symbol editing workspace', exact: true });
  const openSymbol = async () => {
    const row = page.getByRole('option', { name: `Library item ${definition.name}`, exact: true });
    await row.scrollIntoViewIfNeeded();
    await row.dblclick();
    await expect(workspace).toBeVisible();
  };
  return { p, read, timeline, openSymbol, issues };
}

async function convertAt(page: Page, timeline: ReturnType<Page['getByLabel']>, row: number) {
  await timeline.click({ button: 'right', position: { x: 9, y: 39 + row * 28 } });
  await page.getByRole('menuitem', { name: 'Convert to motion tween', exact: true }).click();
  await expect(page.getByText(/^Error:/).first()).not.toBeVisible();
}

test('Convert to motion tween wraps raw artwork in a new symbol inside a symbol, as on the scene', async ({ page }) => {
  const f = await setup(page);
  // Scene timeline: rows are listed top-down, so the scene's first layer is row 1.
  await convertAt(page, f.timeline, 1);
  await expect.poll(async () => (await f.read()).symbols?.length).toBe(2);
  const scene = await f.read();
  const sceneWrapper = scene.symbols![1];
  expect(sceneWrapper.shapes).toEqual([expect.objectContaining({ id: 'leaf', kind: 'rectangle' })]);
  expect(scene.layers[0].keys.filter(key => key.shapes.length).map(key =>
    key.shapes.map(shape => [shape.kind, shape.symbolId, shape.x]))).toEqual([
    [['symbol', sceneWrapper.id, 0]], [['symbol', sceneWrapper.id, 40]],
  ]);
  await page.keyboard.press('Control+z');
  await expect.poll(f.read).toEqual(f.p);

  // Symbol timeline: the same command makes the same conversion.
  await f.openSymbol();
  await convertAt(page, f.timeline, 0);
  await page.getByRole('button', { name: 'Save and return to scene', exact: true }).click();
  await expect.poll(async () => (await f.read()).symbols?.length).toBe(2);
  const saved = await f.read();
  expect(saved.layers).toEqual(f.p.layers);
  const [clip, wrapper] = saved.symbols!;
  expect(wrapper.shapes).toEqual(sceneWrapper.shapes);
  expect(clip.shapes).toEqual([expect.objectContaining({ kind: 'symbol', symbolId: wrapper.id, x: 0 })]);
  expect(clip.timeline!.keys.map(key => [key.frame, key.shapes.map(shape => [shape.kind, shape.symbolId])]))
    .toEqual([1, 2, 3, 4].map(frame => [frame, [['symbol', wrapper.id]]]));
  expect(clip.timeline!.keys.at(-1)!.shapes[0].x).toBe(40);
  expect(clip.timeline!.liveMotionSpans).toEqual([expect.objectContaining({ start: 0, end: 4 })]);
  expect(f.issues).toEqual([]);
});

test('Advanced motion tween settings create the same tween inside a symbol as on the scene', async ({ page }) => {
  const f = await setup(page);
  const open = async (row: number) => {
    await f.timeline.click({ position: { x: 9, y: 39 + row * 28 } });
    await page.getByRole('button', { name: 'Control', exact: true }).click();
    await page.getByRole('button', { name: 'Advanced motion tween settings…', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Convert to motion tween', exact: true });
    await expect(dialog.getByLabel('Tween start frame', { exact: true })).toHaveValue('1');
    await expect(dialog.getByLabel('Tween end frame', { exact: true })).toHaveValue('5');
    await dialog.getByRole('button', { name: 'Create motion tween', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText(/^Error:/).first()).not.toBeVisible();
  };
  await open(1);
  await expect.poll(async () => (await f.read()).layers[0].liveMotionSpans?.length).toBe(1);
  expect((await f.read()).layers[0].liveMotionSpans!.map(span => [span.start, span.end])).toEqual([[0, 4]]);
  await page.keyboard.press('Control+z');
  await expect.poll(f.read).toEqual(f.p);

  await f.openSymbol();
  await open(0);
  await page.getByRole('button', { name: 'Save and return to scene', exact: true }).click();
  await expect.poll(async () => (await f.read()).symbols![0].timeline?.liveMotionSpans?.length).toBe(1);
  const clip = (await f.read()).symbols![0];
  expect(clip.timeline!.liveMotionSpans!.map(span => [span.start, span.end])).toEqual([[0, 4]]);
  expect(clip.timeline!.keys.map(key => [key.frame, key.shapes[0].x])).toEqual([[1, 10], [2, 20], [3, 30], [4, 40]]);
  expect(f.issues).toEqual([]);
});

type Step = { name: string; run: (page: Page, timeline: ReturnType<Page['getByLabel']>, row: number) => Promise<void> };
const cell = (timeline: ReturnType<Page['getByLabel']>, at: number, row: number, button: 'left' | 'right' = 'left') =>
  timeline.click({ button, position: { x: at * 18 + 9, y: 39 + row * 28 } });
const menu = (page: Page, name: string) => page.getByRole('menuitem', { name, exact: true }).click();
const steps: Step[] = [
  { name: 'Convert to motion tween', run: async (page, timeline, row) => {
    await cell(timeline, 0, row, 'right');
    await menu(page, 'Convert to motion tween');
  } },
  { name: 'F6 inside the tween and move the new key', run: async (page, timeline, row) => {
    await cell(timeline, 2, row);
    await timeline.press('F6');
    await page.getByLabel('Drawing stage', { exact: true }).press('Control+a');
    const x = page.getByLabel('Shape X', { exact: true });
    await x.fill('100');
    await x.press('Tab');
  } },
  { name: 'F5 inside the tween', run: async (_page, timeline, row) => {
    await cell(timeline, 1, row);
    await timeline.press('F5');
  } },
  { name: 'Shift+F5 inside the tween', run: async (_page, timeline, row) => {
    await cell(timeline, 1, row);
    await timeline.press('Shift+F5');
  } },
  { name: 'Shift+F6 on the inner key', run: async (_page, timeline, row) => {
    await cell(timeline, 2, row);
    await timeline.press('Shift+F6');
  } },
  { name: 'F7 inside the tween', run: async (_page, timeline, row) => {
    await cell(timeline, 3, row);
    await timeline.press('F7');
  } },
  { name: 'Remove motion tween', run: async (page, timeline, row) => {
    await cell(timeline, 0, row, 'right');
    await menu(page, 'Remove motion tween');
  } },
];

/** Columns of red paint on one stage row, relative to `left`. */
async function redColumns(page: Page, frame: number, y: number, left: number) {
  const stage = page.getByLabel('Drawing stage', { exact: true });
  return stage.evaluate((c: HTMLCanvasElement, { y, left }) => {
    const b = c.getBoundingClientRect(), scale = c.width / b.width;
    const row = c.getContext('2d')!.getImageData(0, Math.round(c.height / 2 + (y - 150) * scale), c.width, 1).data;
    const columns: number[] = [];
    for (let x = 0; x < 200; x++) {
      const i = Math.round(c.width / 2 + (left + x - 250) * scale) * 4;
      if (row[i] > 200 && row[i + 1] < 60 && row[i + 2] < 60) columns.push(x);
    }
    return columns.length ? [columns[0], columns.at(-1)] : [];
  }, { y, left });
}

async function sweep(page: Page, steps: Step[]) {
  const f = await setup(page);
  await page.getByRole('combobox', { name: 'Zoom', exact: true }).selectOption('1');
  const save = () => page.getByRole('button', { name: 'Save and return to scene', exact: true }).click();
  for (const step of steps) {
    await step.run(page, f.timeline, 1);
    await expect(page.getByText(/^Error:/).first(), step.name).not.toBeVisible();
    await f.openSymbol();
    await step.run(page, f.timeline, 0);
    await expect(page.getByText(/^Error:/).first(), step.name).not.toBeVisible();
    await save();
    await expect(page.getByRole('main', { name: 'Symbol editing workspace', exact: true })).toHaveCount(0);
    // The scene artwork and the placed symbol (300, 150 to the right and below) must match on every frame.
    // The placed symbol loops, so compare only the frames its timeline still has.
    const length = Math.min(8, (await f.read()).symbols![0].timeline?.duration ?? 1);
    for (let at = 0; at < length; at++) {
      await cell(f.timeline, at, 0);
      await expect.poll(async () => [await redColumns(page, at, 20, 0), await redColumns(page, at, 170, 300)],
        `${step.name}: frame ${at + 1}`).toEqual([await redColumns(page, at, 20, 0), await redColumns(page, at, 20, 0)]);
    }
  }
  expect(f.issues).toEqual([]);
  return f.read();
}

test('timeline commands animate the same on the scene timeline and inside a symbol', async ({ page }) => {
  test.setTimeout(240_000);
  await sweep(page, steps);
});

test('moving a tween key animates the same on the scene timeline and inside a symbol', async ({ page }) => {
  test.setTimeout(240_000);
  const drag: Step = { name: 'Drag the end key two frames later', run: async (page, timeline, row) => {
    await cell(timeline, 4, row);
    const box = (await timeline.boundingBox())!;
    const y = box.y + 39 + row * 28;
    await page.mouse.move(box.x + 4 * 18 + 9, y);
    await page.mouse.down();
    await page.mouse.move(box.x + 6 * 18 + 9, y, { steps: 6 });
    await page.mouse.up();
  } };
  const moved = await sweep(page, [steps[0], drag]);
  // Both timelines now tween from frame 1 to the key at frame 7.
  expect(moved.layers[0].keys.filter(key => key.shapes.length).map(key => key.frame)).toEqual([0, 6]);
  expect(moved.symbols![0].timeline!.keys.at(-1)!.frame).toBe(6);
});

const deleteFrames = (first: number, last: number): Step => ({
  name: `Delete frames ${first + 1}-${last + 1} across a tween end`,
  run: async (page, timeline, row) => {
    const box = (await timeline.boundingBox())!;
    const y = box.y + 39 + row * 28;
    await page.mouse.move(box.x + first * 18 + 9, y);
    await page.mouse.down();
    await page.mouse.move(box.x + last * 18 + 9, y, { steps: 5 });
    await page.mouse.up();
    await timeline.press('Shift+F5');
  },
});
for (const [first, last] of [[3, 5], [0, 1]])
  test(`deleting frames ${first + 1}-${last + 1} across a tween end animates the same on the scene and inside a symbol`, async ({ page }) => {
    test.setTimeout(240_000);
    const result = await sweep(page, [steps[0], deleteFrames(first, last)]);
    expect(result.layers[0].liveMotionSpans?.map(span => [span.start, span.end])).toEqual([[0, 2]]);
    expect(result.symbols![0].timeline!.liveMotionSpans?.map(span => [span.start, span.end])).toEqual([[0, 2]]);
  });

test('Create live tween works inside a symbol as on the scene and saves its frames', async ({ page }) => {
  const f = await setup(page);
  const create = async (row: number) => {
    await cell(f.timeline, 0, row);
    await page.getByRole('button', { name: 'Control', exact: true }).click();
    await page.getByRole('button', { name: 'Create live tween…', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Create live tween', exact: true });
    await dialog.getByLabel('Live tween start frame', { exact: true }).fill('1');
    await dialog.getByLabel('Live tween end frame', { exact: true }).fill('5');
    await dialog.getByRole('button', { name: 'Create live tween', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText(/^Error:/).first()).not.toBeVisible();
  };
  await create(1);
  await expect.poll(async () => (await f.read()).layers[0].liveMotionSpans?.map(span => [span.start, span.end])).toEqual([[0, 4]]);
  await f.openSymbol();
  await create(0);
  await page.getByRole('button', { name: 'Save and return to scene', exact: true }).click();
  await expect.poll(async () => (await f.read()).symbols![0].timeline?.liveMotionSpans?.map(span => [span.start, span.end])).toEqual([[0, 4]]);
  const clip = (await f.read()).symbols![0];
  expect(clip.timeline!.keys.map(key => [key.frame, key.shapes[0].x])).toEqual([[1, 10], [2, 20], [3, 30], [4, 40]]);
  // Reopening shows the live tween again, without the saved in-between frames as keys.
  await f.openSymbol();
  await cell(f.timeline, 2, 0);
  await page.getByRole('button', { name: 'Control', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Edit live tween…', exact: true })).toBeEnabled();
  expect(f.issues).toEqual([]);
});

test('layer folders and guide layers work inside a symbol as on the scene', async ({ page }) => {
  const f = await setup(page);
  await f.openSymbol();
  // Folders.
  await page.getByRole('button', { name: 'Add new folder', exact: true }).click();
  await page.getByLabel('Folder name', { exact: true }).fill('Parts');
  await page.getByRole('button', { name: 'Create folder', exact: true }).click();
  await expect(page.getByRole('group', { name: 'Folder row Parts', exact: true })).toBeVisible();
  // A second layer that becomes a guide layer; the base layer cannot.
  await page.getByRole('button', { name: 'Add layer', exact: true }).first().click();
  const added = page.getByRole('group', { name: /^Layer row Layer/ }).first().locator('button.layer-name');
  await added.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Convert to guide layer', exact: true }).click();
  await expect(page.getByText(/^Error:/).first()).not.toBeVisible();
  await page.getByRole('group', { name: 'Layer row Artwork', exact: true }).locator('button.layer-name').click({ button: 'right' });
  await expect(page.getByRole('menuitem', { name: 'Convert to guide layer', exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Save and return to scene', exact: true }).click();
  await expect.poll(async () => (await f.read()).symbols![0].timeline?.folders?.map(folder => folder.name)).toEqual(['Parts']);
  const saved = await f.read();
  expect(saved.symbols![0].timeline!.layers!.filter(layer => layer.guideLayer)).toHaveLength(1);
  // Reopening keeps both.
  await f.openSymbol();
  await expect(page.getByRole('group', { name: 'Folder row Parts', exact: true })).toBeVisible();
  expect(f.issues).toEqual([]);
});

test('Trace bitmap, Embed project font and PNG copy are available inside a symbol', async ({ page }) => {
  const dataUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAECAYAAACzzX7wAAAAFklEQVR4nGP4z8DwHxmjcf9jiFBfAQBRFD/BaDC6RQAAAABJRU5ErkJggg==';
  const issues: string[] = [];
  page.on('pageerror', error => issues.push(String(error)));
  const p = newProject();
  p.width = 500;
  p.height = 300;
  p.assets.push({ id: 'tiles', path: 'assets/bitmaps/tiles.png', bitmap: { width: 8, height: 4, dataUrl, name: 'tiles.png' } });
  const picture: Vector = { ...art, id: 'picture', width: 80, height: 40, bitmap: { assetId: 'tiles', x: 0, y: 0, width: 80, height: 40 } };
  const definition: SymbolDefinition = { id: 'clip', name: 'Parity clip', width: 100, height: 80, shapes: [picture] };
  p.symbols = [definition];
  p.layers[0].drawingMode = 'object';
  p.layers[0].keys = [{ frame: 0, shapes: [symbolInstance(definition, 200, 100)] }];
  await page.addInitScript(project => {
    if (sessionStorage.getItem('parity-seeded')) return;
    sessionStorage.setItem('parity-seeded', '1');
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
  }, p);
  await page.goto('/');
  const splash = page.getByRole('button', { name: 'Open editor', exact: true });
  const recover = page.getByRole('button', { name: 'Recover changes', exact: true });
  await expect(splash.or(recover)).toBeVisible({ timeout: 30_000 });
  if (await splash.isVisible()) await splash.click();
  await recover.click();
  await expect(page.locator('[data-project-recovery]')).toHaveCount(0);
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  const stage = page.getByLabel('Drawing stage', { exact: true });
  const commands = async () => {
    const enabled = async (menu: string, names: string[]) => {
      await page.getByRole('button', { name: menu, exact: true }).click();
      const states = [];
      for (const name of names) states.push(await page.getByRole('button', { name, exact: true }).isEnabled());
      await page.keyboard.press('Escape');
      return states;
    };
    return [
      ...await enabled('Edit', ['Copy selection as PNG (stage size)', 'Paste PNG from system clipboard']),
      ...await enabled('File', ['Embed project font…', 'Export current frame PNG…']),
    ];
  };
  // The same commands are available on the scene and inside the symbol.
  await stage.press('Control+a');
  const scene = await commands();
  const row = page.getByRole('option', { name: 'Library item Parity clip', exact: true });
  await row.scrollIntoViewIfNeeded();
  await row.dblclick();
  await expect(page.getByRole('main', { name: 'Symbol editing workspace', exact: true })).toBeVisible();
  await stage.press('Control+a');
  const inside = await commands();
  // Without a license, PNG export opens the project export window, which stays on the scene.
  const licensed = scene[0];
  expect(licensed ? inside : inside.slice(0, 3)).toEqual(licensed ? scene : scene.slice(0, 3));
  expect(scene[1]).toBe(true);
  expect(scene[2]).toBe(true);
  // Trace bitmap replaces the bitmap with vector paint inside the symbol.
  await page.getByRole('button', { name: 'Trace bitmap…', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Trace bitmap', exact: true });
  const apply = dialog.getByRole('button', { name: 'Apply', exact: true });
  await expect(apply).toBeEnabled();
  await apply.click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole('button', { name: 'Save and return to scene', exact: true }).click();
  await expect.poll(async () => (await read()).symbols![0].shapes.some(shape => shape.bitmap)).toBe(false);
  expect((await read()).symbols![0].shapes.every(shape => shape.kind === 'polygon')).toBe(true);
  expect(issues).toEqual([]);
});

test('Library management works inside a symbol and is saved to the project, as in Flash', async ({ page }) => {
  const issues: string[] = [];
  page.on('pageerror', error => issues.push(String(error)));
  const p = newProject();
  p.width = 500;
  p.height = 300;
  const clip: SymbolDefinition = { id: 'clip', name: 'Parity clip', width: 100, height: 80, shapes: [structuredClone(art)] };
  const other: SymbolDefinition = { id: 'other', name: 'Other', width: 60, height: 40, shapes: [{ ...structuredClone(art), id: 'o', fill: '#0000ff' }] };
  p.symbols = [clip, other];
  p.layers[0].drawingMode = 'object';
  p.layers[0].keys = [{ frame: 0, shapes: [symbolInstance(clip, 100, 100), { ...symbolInstance(other, 300, 100), id: 'other-scene' }] }];
  await page.addInitScript(project => {
    if (sessionStorage.getItem('parity-seeded')) return;
    sessionStorage.setItem('parity-seeded', '1');
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
  }, p);
  await page.goto('/');
  const splash = page.getByRole('button', { name: 'Open editor', exact: true });
  const recover = page.getByRole('button', { name: 'Recover changes', exact: true });
  await expect(splash.or(recover)).toBeVisible({ timeout: 30_000 });
  if (await splash.isVisible()) await splash.click();
  await recover.click();
  await expect(page.locator('[data-project-recovery]')).toHaveCount(0);
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  const library = page.locator('#dock-body-library');
  const workspace = page.getByRole('main', { name: 'Symbol editing workspace', exact: true });
  const open = async () => {
    if (await library.getByLabel('Library folder', { exact: true }).inputValue()) await library.getByLabel('Library folder', { exact: true }).selectOption('');
    await library.getByRole('option', { name: 'Library item Parity clip', exact: true }).dblclick();
    await expect(workspace).toBeVisible();
  };
  const save = async () => {
    await page.getByRole('button', { name: 'Save and return to scene', exact: true }).click();
    await expect(workspace).toHaveCount(0);
  };
  const context = async (name: string, action: string) => {
    await library.getByRole('option', { name: 'Library item ' + name, exact: true }).click({ button: 'right' });
    await page.getByRole('menuitem', { name: action, exact: true }).click();
  };
  await open();
  // Folders, properties and duplication, all from inside the symbol.
  await library.getByLabel('New folder', { exact: true }).click();
  await library.getByLabel('New library folder name', { exact: true }).fill('Characters');
  await library.getByRole('button', { name: 'New library folder', exact: true }).click();
  await library.getByLabel('Library folder', { exact: true }).selectOption('');
  await context('Other', 'Properties…');
  const name = library.getByLabel('Symbol name', { exact: true });
  await name.fill('Hero');
  await name.press('Tab');
  await library.getByLabel('Symbol type', { exact: true }).selectOption('movie');
  await library.getByLabel('Symbol library folder', { exact: true }).selectOption({ label: 'Characters' });
  await expect(page.getByText(/^Error:/).first()).not.toBeVisible();
  const close = page.getByRole('button', { name: 'Close library properties', exact: true });
  if (await close.isVisible()) await close.click();
  await library.getByLabel('Library folder', { exact: true }).selectOption({ label: 'Characters' });
  await context('Hero', 'Duplicate');
  await expect(page.getByText(/^Error:/).first()).not.toBeVisible();
  await save();
  const saved = await read();
  const folder = saved.libraryFolders!.find(item => item.name === 'Characters')!;
  const hero = saved.symbols!.find(symbol => symbol.id === 'other')!;
  expect(hero).toMatchObject({ name: 'Hero', defaultPlayback: 'movie' });
  expect(saved.libraryItems).toContainEqual(expect.objectContaining({ kind: 'symbol', id: 'other', folderId: folder.id }));
  expect(saved.symbols).toHaveLength(3);
  const copy = saved.symbols![2];
  expect(copy.shapes).toEqual(hero.shapes);
  // Deleting a symbol from inside another removes it from the whole project on Save.
  await open();
  await library.getByLabel('Library folder', { exact: true }).selectOption({ label: 'Characters' });
  await context('Hero', 'Delete');
  const confirm = page.getByRole('dialog', { name: 'Delete Library items?', exact: true });
  await confirm.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(confirm).toHaveCount(0);
  await save();
  const deleted = await read();
  expect(deleted.symbols!.map(symbol => symbol.id)).toEqual(['clip', copy.id]);
  expect(deleted.layers[0].keys[0].shapes.map(shape => shape.kind === 'symbol' && shape.symbolId)).toEqual(['clip']);
  expect(issues).toEqual([]);
});

test('Export and Visible layers selection work inside a symbol, as on the scene', async ({ page }) => {
  const issues: string[] = [];
  page.on('pageerror', error => issues.push(String(error)));
  const p = newProject();
  p.width = 500;
  p.height = 300;
  p.duration = 12;
  const clip: SymbolDefinition = { id: 'clip', name: 'Parity clip', width: 100, height: 80, shapes: [structuredClone(art)],
    timeline: { duration: 4, keys: [], layers: [{ id: 'top', name: 'Top', visible: true, locked: false,
      keys: [{ frame: 0, shapes: [{ ...structuredClone(art), id: 'top-art', x: 50 }] }] }] } };
  p.symbols = [clip];
  p.layers[0].drawingMode = 'object';
  p.layers[0].keys = [{ frame: 0, shapes: [symbolInstance(clip, 100, 100)] }];
  await page.addInitScript(project => {
    if (sessionStorage.getItem('parity-seeded')) return;
    sessionStorage.setItem('parity-seeded', '1');
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
  }, p);
  await page.goto('/');
  const recover = page.getByRole('button', { name: 'Recover changes', exact: true });
  await expect(recover).toBeVisible({ timeout: 30_000 });
  await recover.click();
  await expect(page.locator('[data-project-recovery]')).toHaveCount(0);
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  const workspace = page.getByRole('main', { name: 'Symbol editing workspace', exact: true });
  await page.locator('#dock-body-library').getByRole('option', { name: 'Library item Parity clip', exact: true }).dblclick();
  await expect(workspace).toBeVisible();
  // Visible unlocked layers selects across the symbol's layers straight away.
  await page.getByLabel('Layers to select from', { exact: true }).selectOption('visible');
  await expect(page.getByText('0 cross-layer members selected', { exact: true })).toBeVisible();
  await page.getByLabel('Drawing stage', { exact: true }).focus();
  await page.keyboard.press('Control+a');
  await expect(page.getByText('2 cross-layer members selected', { exact: true })).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByText(/^Error:/).first()).not.toBeVisible();
  // Export publishes the whole movie, then the symbol comes back with its unsaved edit.
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('button', { name: 'Export…', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Export', exact: true });
  await expect(dialog).toBeVisible();
  await expect(workspace).toHaveCount(0);
  await expect(dialog.getByLabel('Export end frame', { exact: true })).toHaveValue('12');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(workspace).toBeVisible();
  expect((await read()).symbols![0]).toEqual(clip);
  await page.getByRole('button', { name: 'Save and return to scene', exact: true }).click();
  await expect(workspace).toHaveCount(0);
  const saved = (await read()).symbols![0];
  expect(saved.shapes[0].x).toBe(art.x + 1);
  expect(saved.timeline!.layers![0].keys[0].shapes[0].x).toBe(51);
  expect(issues).toEqual([]);
});
