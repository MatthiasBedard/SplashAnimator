import { expect, test, type Page } from '@playwright/test';
import { newProject, type Project, type SymbolDefinition, type Vector } from '../../packages/document/src';
import { FILTER_DEFAULTS } from '../../packages/document/src/filters';
import { symbolInstance } from '../../packages/geometry/src/symbols';
import { exportHTML } from '../../packages/export-web/src';

// A red 40 px square symbol in the middle of a white 360 x 240 stage: it covers 160-200 by 100-140.
async function setup(page: Page, effects: Partial<Vector> = {}) {
  const p = newProject();
  p.width = 360;
  p.height = 240;
  p.duration = 4;
  p.background = '#ffffff';
  const art: Vector = { id: 'art', kind: 'rectangle', x: 0, y: 0, width: 40, height: 40, rotation: 0, fill: '#ff0000', stroke: '#000000', strokeWidth: 0, points: [] };
  const symbol: SymbolDefinition = { id: 'box', name: 'Box', width: 40, height: 40, shapes: [art] };
  p.symbols = [symbol];
  p.layers[0].keys[0].shapes = [{ ...symbolInstance(symbol, 160, 100), ...effects }];
  await page.addInitScript((p) => localStorage.setItem('splash-recovery-v1', JSON.stringify({ project: p, folder: null, manifest: null })), p);
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await page.getByRole('combobox', { name: 'Zoom', exact: true }).selectOption('1');
  const canvas = page.getByLabel('Drawing stage', { exact: true });
  const read = async () => {
    await expect(page.locator('button.publish')).toBeEnabled();
    return page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  };
  const instance = async () => (await read()).layers[0].keys[0].shapes[0];
  const pixel = (x: number, y: number) =>
    canvas.evaluate((node: HTMLCanvasElement, { x, y }) => Array.from(node.getContext('2d')!.getImageData(
      Math.round(node.width / 2 + (x - 180) * devicePixelRatio), Math.round(node.height / 2 + (y - 120) * devicePixelRatio), 1, 1).data), { x, y });
  const box = (await canvas.boundingBox())!;
  const select = () => page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await select();
  const set = async (name: string, value: string) => {
    const field = page.getByRole('spinbutton', { name, exact: true });
    await field.fill(value);
    await field.press('Tab');
  };
  return { canvas, read, instance, pixel, select, set };
}

test('a drop shadow is added from Effects, edited, drawn on the stage and in the exported page, and undone', async ({ page }) => {
  const f = await setup(page);
  await page.getByLabel('Add effect', { exact: true }).selectOption('shadow');
  await expect.poll(async () => (await f.instance()).instanceShadow).toEqual(FILTER_DEFAULTS.instanceShadow);
  const card = page.getByRole('region', { name: 'Drop shadow effect', exact: true });
  await expect(card.getByRole('spinbutton', { name: 'Drop shadow blur X', exact: true })).toHaveValue('5');
  await expect(card.getByRole('spinbutton', { name: 'Drop shadow strength', exact: true })).toHaveValue('100');
  await f.set('Drop shadow distance', '30');
  await f.set('Drop shadow angle', '0');
  await card.getByLabel('Drop shadow color', { exact: true }).fill('#0000ff');
  await card.getByLabel('Drop shadow quality', { exact: true }).selectOption('3');
  await expect.poll(async () => (await f.instance()).instanceShadow).toEqual(
    { ...FILTER_DEFAULTS.instanceShadow, distance: 30, angle: 0, color: '#0000ff', quality: 3 });
  await f.canvas.press('Escape');
  // The shadow is the square moved 30 px right: blue where it shows, red where the square covers it.
  await expect.poll(() => f.pixel(215, 120)).toEqual([0, 0, 255, 255]);
  await expect.poll(() => f.pixel(180, 120)).toEqual([255, 0, 0, 255]);
  await expect.poll(() => f.pixel(150, 120)).toEqual([255, 255, 255, 255]);

  await f.select();
  await card.getByLabel('Drop shadow hide object', { exact: true }).check();
  await expect.poll(async () => (await f.instance()).instanceShadow).toMatchObject({ hideObject: true });
  await f.canvas.press('Escape');
  await expect.poll(() => f.pixel(170, 120)).toEqual([255, 255, 255, 255]);
  await expect.poll(() => f.pixel(215, 120)).toEqual([0, 0, 255, 255]);

  const output = await page.context().newPage();
  try {
    await output.setContent(exportHTML(await f.read(), 0, true));
    await expect.poll(() => output.locator('canvas').first().evaluate((canvas: HTMLCanvasElement) =>
      [[215, 120], [170, 120]].map(([x, y]) => [...canvas.getContext('2d')!.getImageData(x, y, 1, 1).data]))).toEqual([[0, 0, 255, 255], [0, 0, 0, 0]]);
  } finally {
    await output.close();
  }

  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await f.instance()).instanceShadow).not.toHaveProperty('hideObject');
  await f.select();
  await page.getByRole('button', { name: 'Remove drop shadow effect', exact: true }).click();
  await expect.poll(async () => (await f.instance()).instanceShadow).toBeUndefined();
  await f.canvas.press('Escape');
  await expect.poll(() => f.pixel(215, 120)).toEqual([255, 255, 255, 255]);
});

test('each filter shows its own settings', async ({ page }) => {
  const f = await setup(page);
  const add = page.getByLabel('Add effect', { exact: true });
  await expect(add.locator('option')).toHaveText(['Choose an effect', 'Opacity', 'Tint', 'Blur', 'Blend mode',
    'Drop shadow', 'Glow', 'Bevel', 'Gradient glow', 'Gradient bevel', 'Adjust color']);

  await add.selectOption('adjust-color');
  await f.set('Adjust color hue', '120');
  await f.set('Adjust color saturation', '-100');
  await expect.poll(async () => (await f.instance()).instanceAdjustColor).toEqual({ brightness: 0, contrast: 0, saturation: -100, hue: 120 });
  await expect(page.getByRole('spinbutton', { name: 'Adjust color blur X', exact: true })).toHaveCount(0);
  await f.canvas.press('Escape');
  // Red with its hue turned and no saturation left is a plain gray.
  await expect.poll(async () => { const [r, g, b, a] = await f.pixel(180, 120); return a === 255 && r === g && g === b && r > 0 && r < 255; }).toBe(true);
  await f.select();

  await add.selectOption('glow');
  const glow = page.getByRole('region', { name: 'Glow effect', exact: true });
  await expect(glow.getByRole('spinbutton', { name: 'Glow angle', exact: true })).toHaveCount(0);
  await glow.getByLabel('Glow inner', { exact: true }).check();
  await glow.getByLabel('Glow knockout', { exact: true }).check();
  await f.set('Glow color opacity', '50');
  await expect.poll(async () => (await f.instance()).instanceGlow).toEqual({ ...FILTER_DEFAULTS.instanceGlow, inner: true, knockout: true, opacity: 0.5 });
  await f.set('Glow color opacity', '100');
  await expect.poll(async () => (await f.instance()).instanceGlow).toEqual({ ...FILTER_DEFAULTS.instanceGlow, inner: true, knockout: true });

  await add.selectOption('bevel');
  const bevel = page.getByRole('region', { name: 'Bevel effect', exact: true });
  await bevel.getByLabel('Bevel type', { exact: true }).selectOption('full');
  await bevel.getByLabel('Bevel highlight color', { exact: true }).fill('#00ff00');
  await expect.poll(async () => (await f.instance()).instanceBevel).toEqual({ ...FILTER_DEFAULTS.instanceBevel, type: 'full', highlight: '#00ff00' });

  await add.selectOption('gradient-glow');
  const gradient = page.getByRole('region', { name: 'Gradient glow effect', exact: true });
  await expect(gradient.getByRole('button', { name: 'Remove gradient glow gradient color 1', exact: true })).toBeDisabled();
  await gradient.getByRole('button', { name: 'Add gradient color', exact: true }).click();
  await expect.poll(async () => (await f.instance()).instanceGradientGlow?.stops).toEqual([
    { offset: 0, color: '#ffffff', opacity: 0 }, { offset: 0.5, color: '#000000' }, { offset: 1, color: '#000000' }]);
  await gradient.getByLabel('Gradient glow gradient color 2', { exact: true }).fill('#ff8800');
  const position = gradient.getByRole('spinbutton', { name: 'Gradient glow gradient color 2 position', exact: true });
  await position.fill('25');
  await position.press('Tab');
  await expect.poll(async () => (await f.instance()).instanceGradientGlow?.stops[1]).toEqual({ offset: 0.25, color: '#ff8800' });
  await gradient.getByRole('button', { name: 'Remove gradient glow gradient color 2', exact: true }).click();
  await expect.poll(async () => (await f.instance()).instanceGradientGlow).toEqual(FILTER_DEFAULTS.instanceGradientGlow);

  await add.selectOption('gradient-bevel');
  await expect.poll(async () => (await f.instance()).instanceGradientBevel).toEqual(FILTER_DEFAULTS.instanceGradientBevel);
  await expect(add.locator('option')).toHaveText(['Choose an effect', 'Opacity', 'Tint', 'Blur', 'Blend mode', 'Drop shadow']);
});
