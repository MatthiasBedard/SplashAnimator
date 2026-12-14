import { test, expect, type Page } from '@playwright/test';
import { newProject, validateProject, type Project } from '../../packages/document/src';

const read = (page: Page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
/** The fill colors on the first layer, each once, sorted. */
const fills = async (page: Page) =>
  [...new Set((await read(page)).layers[0].keys[0].shapes.map(shape => shape.fill))].sort();
const count = async (page: Page) => (await read(page)).layers[0].keys[0].shapes.length;

async function open(page: Page, merge: boolean) {
  const project = newProject();
  project.width = 400;
  project.height = 300;
  if (merge) project.layers[0].drawingMode = 'merge';
  await page.addInitScript(source => {
    if (!localStorage.getItem('splash-recovery-v1'))
      localStorage.setItem('splash-recovery-v1', JSON.stringify({ project: source, folder: null, manifest: null }));
  }, project);
  await page.goto('/');
  const launch = page.getByRole('button', { name: 'Open editor', exact: true });
  const recover = page.getByRole('button', { name: 'Recover changes', exact: true });
  await expect(launch.or(recover).first()).toBeVisible({ timeout: 30_000 });
  if (await launch.isVisible()) await launch.click();
  await recover.click();
  await page.getByRole('combobox', { name: 'Zoom', exact: true }).selectOption('1');
  const canvas = page.getByLabel('Drawing stage', { exact: true });
  const box = (await canvas.boundingBox())!;
  const origin = { x: box.x + box.width / 2 - 200, y: box.y + box.height / 2 - 150 };
  const drag = async (fromX: number, toX: number, y: number, modifier?: 'Alt') => {
    await page.mouse.move(origin.x + fromX, origin.y + y);
    if (modifier) await page.keyboard.down(modifier);
    await page.mouse.down();
    if (toX !== fromX) await page.mouse.move(origin.x + toX, origin.y + y, { steps: 6 });
    await page.mouse.up();
    if (modifier) await page.keyboard.up(modifier);
    await page.mouse.move(origin.x + 390, origin.y + 290);
  };
  return drag;
}

/** An orange band over x 60..160 and a blue band over x 220..320, both 40 high around y 100. */
async function paintBands(page: Page, drag: Awaited<ReturnType<typeof open>>, objects: boolean) {
  await page.getByRole('button', { name: 'Brush', exact: true }).click();
  await page.getByLabel('Brush size', { exact: true }).fill('40');
  const separate = page.getByLabel('Separate brush objects', { exact: true });
  if (objects) await separate.check(); else await separate.uncheck();
  const fill = page.getByLabel('Drawing fill', { exact: true });
  await fill.fill('#ff8000');
  await drag(80, 140, 100);
  await expect.poll(() => fills(page)).toEqual(['#ff8000']);
  await fill.fill('#0000ff');
  await drag(240, 300, 100);
  await expect.poll(() => fills(page)).toEqual(['#0000ff', '#ff8000']);
}

test('the Replace and shade brush replaces one color and shades in Merge Drawing', async ({ page }) => {
  const drag = await open(page, true);
  await paintBands(page, drag, false);
  await page.getByRole('button', { name: 'Replace and shade brush', exact: true }).click();
  // It draws with the Brush's own settings.
  await expect(page.getByLabel('Brush size', { exact: true })).toHaveValue('40');
  await page.getByLabel('Brush size', { exact: true }).fill('10');
  const scope = page.getByRole('combobox', { name: 'Colors to paint over', exact: true });
  await expect(scope).toHaveValue('all');
  await expect(page.getByLabel('Selected color tolerance', { exact: true })).toHaveCount(0);

  // Alt-click chooses the color to paint over.
  await drag(100, 100, 100, 'Alt');
  await expect(scope).toHaveValue('color');
  await expect(page.getByLabel('Selected color', { exact: true })).toHaveValue('#ff8000');
  await expect(page.getByLabel('Selected color tolerance', { exact: true })).toHaveValue('0');
  expect(await fills(page)).toEqual(['#0000ff', '#ff8000']);

  await page.getByLabel('Drawing fill', { exact: true }).fill('#00aa00');
  // Along the top edge of the bands.
  await drag(20, 380, 83);
  await expect.poll(() => fills(page)).toEqual(['#0000ff', '#00aa00', '#ff8000']);
  // The new paint is cut along the band's own outline: one green piece, and no slivers of orange.
  expect(await count(page)).toBe(3);
  let project = await read(page);
  expect(() => validateProject(project)).not.toThrow();
  // The stroke crossed empty stage and the blue band without painting them.
  expect(project.layers[0].keys[0].shapes.filter(shape => shape.fill === '#00aa00')).toHaveLength(1);
  const green = project.layers[0].keys[0].shapes.find(shape => shape.fill === '#00aa00')!;
  const across = green.contours!.flat().map(node => green.x + node.x);
  expect(Math.min(...across)).toBeGreaterThan(55);
  expect(Math.max(...across)).toBeLessThan(165);
  expect(Math.max(...across) - Math.min(...across)).toBeGreaterThan(50);

  // A stroke that meets no orange changes nothing.
  await drag(220, 320, 110);
  await expect(page.getByText('No fill of the selected color under this brush stroke.')).toBeVisible();
  expect(await fills(page)).toEqual(['#0000ff', '#00aa00', '#ff8000']);
  expect(await count(page)).toBe(3);

  // Shade: three darker and three lighter shades by default.
  await page.getByRole('combobox', { name: 'Replace and shade mode', exact: true }).selectOption('shade');
  await expect(page.getByLabel('Shade range', { exact: true })).toHaveValue('3');
  const strip = page.getByRole('radiogroup', { name: 'Shade', exact: true });
  await expect(strip.getByRole('radio')).toHaveCount(7);
  await expect(strip.getByRole('radio', { name: '1 shade darker', exact: true })).toBeChecked();
  await page.getByLabel('Shade range', { exact: true }).fill('2');
  await expect(strip.getByRole('radio')).toHaveCount(5);
  await strip.getByRole('radio', { name: '2 shades lighter', exact: true }).click();
  // On the selected color, a shade is that one color: orange 20% of the way to white.
  // Along the bottom edge.
  await drag(20, 380, 117);
  await expect.poll(() => fills(page)).toEqual(['#0000ff', '#00aa00', '#ff8000', '#ff9933']);
  expect(await count(page)).toBe(4);

  // Over all colors, every fill under the stroke gets its own shade.
  await scope.selectOption('all');
  await strip.getByRole('radio', { name: '1 shade darker', exact: true }).click();
  // Through the middle: each band is now two parts with its darker shade between them.
  await drag(20, 380, 100);
  await expect.poll(() => fills(page)).toEqual(['#0000e6', '#0000ff', '#00aa00', '#e67300', '#ff8000', '#ff9933']);
  expect(await count(page)).toBe(8);
  project = await read(page);
  expect(() => validateProject(project)).not.toThrow();
  expect(project.layers).toHaveLength(1);

  await page.keyboard.press('Control+z');
  await expect.poll(() => fills(page)).toEqual(['#0000ff', '#00aa00', '#ff8000', '#ff9933']);
  expect(await count(page)).toBe(4);
});

test('the Replace and shade brush paints over separate objects on their own layer', async ({ page }) => {
  const drag = await open(page, false);
  await paintBands(page, drag, true);
  await page.getByRole('button', { name: 'Replace and shade brush', exact: true }).click();
  await page.getByLabel('Brush size', { exact: true }).fill('10');
  await page.getByRole('combobox', { name: 'Replace and shade mode', exact: true }).selectOption('shade');
  await drag(20, 380, 100);
  await expect.poll(() => fills(page)).toEqual(['#0000e6', '#0000ff', '#e67300', '#ff8000']);
  // Each shade sits right above the object it shades.
  expect((await read(page)).layers[0].keys[0].shapes.map(shape => shape.fill)).toEqual(['#ff8000', '#e67300', '#0000ff', '#0000e6']);
  const project = await read(page);
  expect(() => validateProject(project)).not.toThrow();
  expect(project.layers).toHaveLength(1);
  expect(project.layers[0].drawingMode).not.toBe('merge');
});

test('Sample all layers paints on the active layer over the fills of the layers under it', async ({ page }, testInfo) => {
  const drag = await open(page, true);
  await paintBands(page, drag, false);
  const below = (await read(page)).layers[0].keys[0].shapes;
  await page.getByRole('button', { name: 'Add layer', exact: true }).click();
  await expect.poll(async () => (await read(page)).layers.length).toBe(2);
  // The new layer is the active one, above the bands.
  const layers = async () => (await read(page)).layers;
  const top = async () => (await layers()).find(layer => layer.keys[0].shapes.every(shape => !below.some(old => old.id === shape.id)))!;
  await page.getByRole('button', { name: 'Replace and shade brush', exact: true }).click();
  await page.getByLabel('Brush size', { exact: true }).fill('10');
  await page.getByRole('combobox', { name: 'Replace and shade mode', exact: true }).selectOption('shade');

  // Without the option, a stroke on the empty layer finds nothing to paint over.
  await expect(page.getByLabel('Sample all layers', { exact: true })).not.toBeChecked();
  await drag(20, 380, 100);
  await page.waitForTimeout(400);
  expect((await top()).keys[0].shapes).toEqual([]);

  // With it, each band is shaded in its own color, on the new layer, only where the band is.
  await page.getByLabel('Sample all layers', { exact: true }).check();
  await drag(20, 380, 100);
  await expect.poll(async () => (await top()).keys[0].shapes.map(shape => shape.fill).sort()).toEqual(['#0000e6', '#e67300']);
  let project = await read(page);
  expect(() => validateProject(project)).not.toThrow();
  expect(project.layers).toHaveLength(2);
  // The bands themselves are untouched.
  expect(project.layers.find(layer => layer.keys[0].shapes.some(shape => shape.id === below[0].id))!.keys[0].shapes).toEqual(below);
  const orange = (await top()).keys[0].shapes.find(shape => shape.fill === '#e67300')!;
  const across = orange.contours!.flat().map(node => orange.x + node.x);
  expect(Math.min(...across)).toBeGreaterThan(55);
  expect(Math.max(...across)).toBeLessThan(165);
  await page.screenshot({ path: testInfo.outputPath('sample-all-layers.png') });

  // Alt-click reads the color shown there, and Replace then paints only over that color.
  await page.getByRole('combobox', { name: 'Replace and shade mode', exact: true }).selectOption('replace');
  await drag(270, 270, 112, 'Alt');
  await expect(page.getByLabel('Selected color', { exact: true })).toHaveValue('#0000ff');
  await page.getByLabel('Drawing fill', { exact: true }).fill('#00aa00');
  await drag(20, 380, 112);
  await expect.poll(async () => (await top()).keys[0].shapes.map(shape => shape.fill).sort()).toEqual(['#0000e6', '#00aa00', '#e67300']);
  project = await read(page);
  expect(() => validateProject(project)).not.toThrow();
  const green = (await top()).keys[0].shapes.find(shape => shape.fill === '#00aa00')!;
  expect(Math.min(...green.contours!.flat().map(node => green.x + node.x))).toBeGreaterThan(215);
  // One undo takes the stroke back.
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await top()).keys[0].shapes.map(shape => shape.fill).sort()).toEqual(['#0000e6', '#e67300']);
});
