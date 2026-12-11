import { test, expect, type Page } from '@playwright/test';

type Shape = { kind: string; text?: { size: number; bold: boolean; dynamicBinding?: string; input?: true } };
const texts = (page: Page) => page.evaluate(() => {
  const project = JSON.parse(localStorage.getItem('splash-recovery-v1') ?? 'null')?.project;
  return (project?.layers ?? []).flatMap((layer: { keys: { shapes: Shape[] }[] }) =>
    layer.keys.flatMap(key => key.shapes.filter(shape => shape.kind === 'text'))) as Shape[];
});

test('one Text panel sets up new text with the Text tool and edits selected text, with its type first', async ({ page }) => {
  await page.goto('/');
  const launch = page.getByRole('button', { name: 'Open editor', exact: true });
  const select = page.getByRole('button', { name: 'Selection', exact: true });
  await expect(launch.or(select).first()).toBeVisible({ timeout: 30_000 });
  if (await launch.isVisible()) await launch.click();
  await page.getByRole('button', { name: 'Text', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'TEXT', exact: true })).toBeVisible();

  // Type comes first, then the character settings.
  const type = page.getByLabel('Text type', { exact: true });
  const size = page.getByLabel('Text size', { exact: true });
  expect((await type.boundingBox())!.y).toBeLessThan((await size.boundingBox())!.y);
  await type.selectOption('input');
  await size.fill('50');
  await size.press('Enter');
  await page.getByLabel('Text bold', { exact: true }).check();

  const stage = page.getByLabel('Drawing stage');
  const b = (await stage.boundingBox())!;
  await page.mouse.click(b.x + 300, b.y + 250);
  await page.keyboard.type('Hello');
  await select.click();
  await expect.poll(async () => (await texts(page)).map(s => s.text)).toEqual([
    expect.objectContaining({ size: 50, bold: true, dynamicBinding: 'text1', input: true }),
  ]);

  // Selected, the same panel edits that text.
  await page.mouse.click(b.x + 312, b.y + 268);

  await expect(type).toHaveValue('input');
  await expect(page.getByLabel('Instance name', { exact: true })).toHaveValue('text1');
  await size.fill('64');
  await size.press('Enter');
  await type.selectOption('static');
  await expect.poll(async () => (await texts(page)).map(s => s.text)).toEqual([
    expect.not.objectContaining({ dynamicBinding: expect.anything() }),
  ]);
  expect((await texts(page))[0].text!.size).toBe(64);
});

test('the middle button pans and the wheel zooms while text is edited on the canvas', async ({ page }) => {
  await page.goto('/');
  const launch = page.getByRole('button', { name: 'Open editor', exact: true });
  const select = page.getByRole('button', { name: 'Selection', exact: true });
  await expect(launch.or(select).first()).toBeVisible({ timeout: 30_000 });
  if (await launch.isVisible()) await launch.click();
  await page.getByRole('button', { name: 'Text', exact: true }).click();
  const b = (await page.getByLabel('Drawing stage').boundingBox())!;
  await page.mouse.click(b.x + 300, b.y + 250);
  await page.keyboard.type('Hello');
  const editor = page.getByLabel('Edit text on canvas', { exact: true });
  // Left edge of the text the editor draws, in its own canvas's pixels.
  const where = () => page.locator('.text-editing canvas').evaluate((node: HTMLCanvasElement) => {
    const { width, height } = node, data = node.getContext('2d')!.getImageData(0, 0, width, height).data;
    let left = width;
    for (let y = 0; y < height; y++) for (let x = 0; x < left; x++) if (data[(y * width + x) * 4 + 3] > 200) { left = x; break; }
    return { x: left / (width / node.clientWidth) };
  });
  const before = await where();
  await page.mouse.move(b.x + 500, b.y + 300);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(b.x + 560, b.y + 340, { steps: 5 });
  await page.mouse.up({ button: 'middle' });
  await expect.poll(async () => Math.round((await where()).x - before.x)).toBe(60);
  await expect(editor).toBeVisible();
  const zoom = page.getByRole('combobox', { name: 'Zoom', exact: true });
  const zoomBefore = await zoom.inputValue();
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -200);
  await page.keyboard.up('Control');
  await expect.poll(() => zoom.inputValue()).not.toBe(zoomBefore);
  await expect(editor).toBeVisible();
  await page.keyboard.type(' world');
  await expect(editor).toHaveValue('Hello world');
});
