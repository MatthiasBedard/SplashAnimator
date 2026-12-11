import { expect, test, type Page } from '@playwright/test';
import { newProject, type Project, type Vector } from '../../packages/document/src';

const words = (id: string, x: number, y: number): Vector => ({
  id, kind: 'text', x, y, width: 120, height: 30, rotation: 0, fill: '#000000', stroke: '#000000',
  strokeWidth: 0, points: [],
  text: { content: 'Hello', font: 'sans-serif', size: 24, bold: false, italic: false, align: 'left' },
});

async function open(page: Page, mode: 'merge' | 'object', layers: 'active' | 'visible', customize?: (p: Project) => void) {
  const project = newProject();
  project.width = 400;
  project.height = 300;
  project.layers[0].drawingMode = mode;
  project.layers[0].keys[0].shapes = [words('words', 100, 100)];
  customize?.(project);
  await page.addInitScript(p => localStorage.setItem('splash-recovery-v1',
    JSON.stringify({ project: p, folder: null, manifest: null })), project);
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await page.getByRole('combobox', { name: 'Zoom', exact: true }).selectOption('1');
  await page.getByRole('button', { name: 'Selection', exact: true }).click();
  await page.getByLabel('Layers to select from', { exact: true }).selectOption(layers);
  const stage = page.getByLabel('Drawing stage', { exact: true });
  const box = (await stage.boundingBox())!;
  const at = (x: number, y: number) => ({ x: box.x + box.width / 2 - 200 + x, y: box.y + box.height / 2 - 150 + y });
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  const text = async () => (await read()).layers[0].keys[0].shapes.find(s => s.id === 'words')!;
  const drag = async (from: [number, number], to: [number, number]) => {
    const a = at(...from), b = at(...to);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps: 8 });
    await page.mouse.up();
  };
  const pixel = (x: number, y: number) => stage.evaluate((canvas: HTMLCanvasElement, p) => {
    const scale = devicePixelRatio;
    return Array.from(canvas.getContext('2d')!.getImageData(
      Math.round(canvas.width / 2 + (p.x - 200) * scale), Math.round(canvas.height / 2 + (p.y - 150) * scale), 1, 1).data);
  }, { x, y });
  return { stage, at, read, text, drag, pixel };
}

const textPanel = (page: Page) => page.getByLabel('Text wrap width', { exact: true });

for (const mode of ['object', 'merge'] as const)
  for (const layers of ['active', 'visible'] as const)
    test(`a marquee touching text selects it and shows its properties (${mode}, ${layers} layers)`, async ({ page }) => {
      const f = await open(page, mode, layers);
      await expect(textPanel(page)).toHaveCount(0);
      // The marquee covers only the top-left corner of the text box.
      await f.drag([50, 50], [150, 115]);
      await expect(textPanel(page)).toBeVisible();
      await expect(page.getByRole('heading', { name: 'TEXT', exact: true })).toBeVisible();
      // A marquee that misses it clears the selection.
      await f.drag([300, 250], [350, 280]);
      await expect(textPanel(page)).toHaveCount(0);
    });

for (const layers of ['active', 'visible'] as const)
  test(`double-clicking selected text with Selection edits it at the pointer (${layers} layers)`, async ({ page }) => {
    const f = await open(page, 'object', layers);
    const editor = page.getByLabel('Edit text on canvas', { exact: true });
    const inside = f.at(160, 112);
    await page.mouse.click(inside.x, inside.y);
    await expect(textPanel(page)).toBeVisible();
    // Double-click just inside the left edge: the caret starts before the first letter.
    const start = f.at(101, 112);
    await page.mouse.dblclick(start.x, start.y);
    await expect(editor).toBeFocused();
    await page.keyboard.type('>');
    await page.keyboard.press('End');
    await page.keyboard.type(' there');
    const outside = f.at(350, 280);
    await page.mouse.click(outside.x, outside.y);
    await expect.poll(async () => (await f.text()).text!.content).toBe('>Hello there');
    await expect(editor).toHaveCount(0);
    if (layers === 'visible')
      await expect(page.getByLabel('Layers to select from', { exact: true })).toHaveValue('visible');
    await expect(page.getByRole('alert')).toHaveCount(0);
  });

test('the dynamic text binding stays editable while the text is open on the canvas', async ({ page }) => {
  const f = await open(page, 'object', 'active');
  await page.getByRole('button', { name: 'Text', exact: true }).click();
  const inside = f.at(160, 112);
  await page.mouse.click(inside.x, inside.y);
  await expect(page.getByLabel('Edit text on canvas', { exact: true })).toBeVisible();
  await page.getByLabel('Text type', { exact: true }).selectOption('dynamic');
  const binding = page.getByLabel('Instance name', { exact: true });
  await expect(binding).toBeEditable();
  await binding.fill('score_label');
  await binding.press('Tab');
  await page.getByRole('button', { name: 'Selection', exact: true }).click();
  await expect.poll(async () => (await f.text()).text!.dynamicBinding).toBe('score_label');
  // Cleared again from the Selection tool, the binding is removed.
  const again = f.at(160, 112);
  await page.mouse.click(again.x, again.y);
  await binding.fill('');
  await binding.press('Tab');
  await expect.poll(async () => 'dynamicBinding' in (await f.text()).text!).toBe(false);
});

test('text has no background or border until chosen, and both render and save', async ({ page }) => {
  const f = await open(page, 'object', 'visible');
  const inside = f.at(160, 112);
  await page.mouse.click(inside.x, inside.y);
  const background = page.getByLabel('Text background', { exact: true });
  const border = page.getByLabel('Text border', { exact: true });
  await expect(background).not.toBeChecked();
  await expect(border).not.toBeChecked();
  await expect(page.getByLabel('Text background color', { exact: true })).toBeDisabled();
  // Bottom-right inside the box, clear of the glyphs.
  await expect.poll(() => f.pixel(215, 126)).toEqual([255, 255, 255, 255]);
  await background.check();
  await page.getByLabel('Text background color', { exact: true }).fill('#ffee00');
  await border.check();
  await page.getByLabel('Text border color', { exact: true }).fill('#0000ff');
  await page.getByLabel('Text border width', { exact: true }).fill('4');
  await page.getByLabel('Text border width', { exact: true }).press('Tab');
  // A wrap width keeps the text box wider than the glyphs.
  await page.getByLabel('Text wrap width', { exact: true }).fill('200');
  await page.getByLabel('Text wrap width', { exact: true }).press('Tab');
  await expect.poll(async () => (await f.text()).text).toMatchObject({
    background: '#ffee00', border: { color: '#0000ff', width: 4 }, wrapWidth: 200,
  });
  const away = f.at(380, 290);
  await page.mouse.click(away.x, away.y);
  await expect.poll(() => f.pixel(280, 115)).toEqual([255, 238, 0, 255]);
  await expect.poll(() => f.pixel(298, 115)).toEqual([0, 0, 255, 255]);
  await expect.poll(() => f.pixel(310, 115)).toEqual([255, 255, 255, 255]);
  for (let i = 0; i < 6; i++) await f.stage.press('Control+z');
  await expect.poll(async () => (await f.text()).text).toEqual(words('words', 100, 100).text);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

for (const kind of ['symbol', 'movie clip'] as const)
  test(`right-click Convert to ${kind} works in Visible unlocked layers mode`, async ({ page }) => {
    const f = await open(page, 'object', 'visible', project => {
      project.layers[0].keys[0].shapes = [{ id: 'red', kind: 'rectangle', x: 60, y: 40, width: 100, height: 80,
        rotation: 0, fill: '#ff0000', stroke: '#000000', strokeWidth: 0, points: [] }];
    });
    const q = f.at(100, 70);
    await page.mouse.click(q.x, q.y);
    await page.mouse.click(q.x, q.y, { button: 'right' });
    const item = page.getByRole('menuitem', { name: `Convert to ${kind}…`, exact: true });
    await expect(item).toBeEnabled();
    await item.click();
    const dialog = page.getByRole('dialog', { name: 'Convert selection to symbol', exact: true });
    await dialog.getByLabel('Symbol name', { exact: true }).fill('Red box');
    await dialog.getByRole('button', { name: 'Convert selection', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    const converted = await f.read();
    expect(converted.symbols?.at(-1)?.shapes).toMatchObject([{ id: 'red' }]);
    expect(converted.layers[0].keys[0].shapes).toMatchObject([{ kind: 'symbol',
      symbolPlayback: { mode: kind === 'movie clip' ? 'movie' : 'loop' } }]);
    await expect(page.getByLabel('Layers to select from', { exact: true })).toHaveValue('visible');
    // With nothing selected the commands stay unavailable.
    const empty = f.at(350, 280);
    await page.mouse.click(empty.x, empty.y);
    await page.mouse.click(empty.x, empty.y, { button: 'right' });
    await expect(page.getByRole('menuitem', { name: `Convert to ${kind}…`, exact: true })).toBeDisabled();
  });
