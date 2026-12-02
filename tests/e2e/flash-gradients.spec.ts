import { test, expect, type Page } from '@playwright/test';
import type { Project, Vector } from '../../packages/document/src';

async function start(page: Page) {
  await page.goto('/');
  await page.getByLabel('Drawing mode', { exact: true }).selectOption('object');
  const canvas = page.getByLabel('Drawing stage', { exact: true });
  const box = (await canvas.boundingBox())!;
  const read = () => page.evaluate(() =>
    (JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project).layers[0].keys[0].shapes);
  const draw = async (x0: number, y0: number, x1: number, y1: number) => {
    await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
    await page.mouse.move(box.x + x0, box.y + y0);
    await page.mouse.down();
    await page.mouse.move(box.x + x1, box.y + y1, { steps: 4 });
    await page.mouse.up();
  };
  // The Color panel lives in the dock; scope queries to it.
  const panel = page.locator('#dock-body-color');
  return { canvas, box, read, draw, panel };
}
/** Stage pixel (CSS coordinates relative to the stage element) as [r, g, b, a]. */
async function pixel(page: Page, x: number, y: number) {
  return page.evaluate(([x, y]) => {
    const canvas = document.querySelector('canvas[aria-label="Drawing stage"]') as HTMLCanvasElement;
    const rect = canvas.getBoundingClientRect();
    const ctx = canvas.getContext('2d')!;
    const data = ctx.getImageData(Math.round(x * canvas.width / rect.width), Math.round(y * canvas.height / rect.height), 1, 1).data;
    return [...data];
  }, [x, y]);
}

test('Color panel gradient editor sets type, pointers, flow and linear RGB like Flash', async ({ page }) => {
  const { read, draw, panel, canvas } = await start(page);
  await draw(300, 200, 500, 320);
  await panel.getByLabel('Color target').selectOption('selection-fill');
  await panel.getByLabel('Color type').selectOption('linear');
  let shape = (await read())[0];
  expect(shape.gradient).toMatchObject({ kind: 'linear', stops: [{ offset: 0 }, { offset: 1 }] });
  // Linear gradients run left to right across the new paint box.
  expect(shape.gradient!.from.y).toBeCloseTo(shape.gradient!.to.y);
  expect(shape.gradient!.to.x - shape.gradient!.from.x).toBeCloseTo(shape.width);
  // Clicking under the bar adds a pointer that takes the color shown there.
  const track = panel.locator('.gradient-bar .track');
  await track.scrollIntoViewIfNeeded();
  const trackBox = (await track.boundingBox())!;
  await track.click({ position: { x: trackBox.width / 2, y: trackBox.height - 2 } });
  await expect(panel.getByRole('button', { name: /^Gradient pointer \d+$/ })).toHaveCount(3);
  await expect(panel.getByRole('button', { name: 'Gradient pointer 2', exact: true })).toHaveAttribute('aria-pressed', 'true');
  // The color fields edit the selected pointer, including its alpha.
  const hex = panel.getByLabel('Paint hex');
  await hex.fill('#00ff0080');
  await hex.press('Enter');
  await expect.poll(async () => (await read())[0].gradient!.stops[1]).toMatchObject({ color: '#00ff00', opacity: 128 / 255 });
  expect((await read())[0].gradient!.stops[1].offset).toBeCloseTo(0.5, 1);
  // Dragging a pointer moves it; dragging it off the bar removes it.
  const pointer = panel.getByRole('button', { name: 'Gradient pointer 2', exact: true });
  await pointer.scrollIntoViewIfNeeded();
  const p = (await pointer.boundingBox())!;
  await page.mouse.move(p.x + p.width / 2, p.y + p.height / 2);
  await page.mouse.down();
  await page.mouse.move(trackBox.x + trackBox.width * 0.25, p.y + p.height / 2, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => (await read())[0].gradient!.stops[1].offset).toBeCloseTo(0.25, 1);
  const moved = (await panel.getByRole('button', { name: 'Gradient pointer 2', exact: true }).boundingBox())!;
  await page.mouse.move(moved.x + moved.width / 2, moved.y + moved.height / 2);
  await page.mouse.down();
  await page.mouse.move(moved.x + moved.width / 2, moved.y + 120, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => (await read())[0].gradient!.stops).toHaveLength(2);
  // Flow and Linear RGB.
  await panel.getByRole('button', { name: 'Flow Reflect', exact: true }).click();
  await expect.poll(async () => (await read())[0].gradient!.spread).toBe('reflect');
  await panel.getByLabel('Linear RGB').check();
  await expect.poll(async () => (await read())[0].gradient!.linearRGB).toBe(true);
  await panel.getByRole('button', { name: 'Flow Extend', exact: true }).click();
  await expect.poll(async () => (await read())[0].gradient!.spread).toBeUndefined();
  // Radial keeps the stops; None and Solid switch fill paint off and back.
  await panel.getByLabel('Color type').selectOption('radial');
  shape = (await read())[0];
  expect(shape.gradient).toMatchObject({ kind: 'radial', linearRGB: true });
  await panel.getByLabel('Color type').selectOption('none');
  await expect.poll(async () => (await read())[0].fillEnabled).toBe(false);
  await panel.getByLabel('Color type').selectOption('solid');
  await expect.poll(async () => (await read())[0]).toMatchObject({ fillEnabled: true });
  expect((await read())[0].gradient).toBeUndefined();
  // Every edit is one undo step.
  for (let i = 0; i < 11; i++) await canvas.press('Control+z');
  await expect.poll(async () => (await read())[0].gradient).toBeUndefined();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('gradient strokes and new-shape gradients render and use the current style', async ({ page }, testInfo) => {
  const { read, draw, panel, box } = await start(page);
  // Choose a red-to-blue linear fill and a radial stroke before drawing, as in Flash.
  await panel.getByLabel('Color target').selectOption('drawing-fill');
  await panel.getByLabel('Color type').selectOption('linear');
  await panel.getByRole('button', { name: 'Gradient pointer 1', exact: true }).click();
  await panel.getByLabel('Paint hex').fill('#ff0000');
  await panel.getByLabel('Paint hex').press('Enter');
  await panel.getByRole('button', { name: 'Gradient pointer 2', exact: true }).click();
  await panel.getByLabel('Paint hex').fill('#0000ff');
  await panel.getByLabel('Paint hex').press('Enter');
  await panel.getByLabel('Color target').selectOption('drawing-stroke');
  await panel.getByLabel('Color type').selectOption('radial');
  await page.getByLabel('Drawing stroke width', { exact: true }).fill('12');
  await draw(300, 200, 500, 320);
  await expect.poll(async () => (await read()).length).toBe(1);
  const shape: Vector = (await read())[0];
  expect(shape.gradient).toMatchObject({ kind: 'linear', stops: [{ color: '#ff0000' }, { color: '#0000ff' }] });
  expect(shape.strokeGradient).toMatchObject({ kind: 'radial' });
  expect(shape.strokeWidth).toBe(12);
  await page.screenshot({ path: testInfo.outputPath('gradient-shape.png') });
  // The fill is red at the left and blue at the right.
  const rect = (await page.getByLabel('Drawing stage', { exact: true }).boundingBox())!;
  const left = await pixel(page, box.x - rect.x + 320, box.y - rect.y + 260);
  const right = await pixel(page, box.x - rect.x + 480, box.y - rect.y + 260);
  expect(left[0]).toBeGreaterThan(left[2]);
  expect(right[2]).toBeGreaterThan(right[0]);
  // Selection stroke can be switched to a linear gradient and back to solid.
  await panel.getByLabel('Color target').selectOption('selection-stroke');
  await expect(panel.getByLabel('Color type')).toHaveValue('radial');
  await panel.getByLabel('Color type').selectOption('linear');
  await expect.poll(async () => (await read())[0].strokeGradient?.kind).toBe('linear');
  await panel.getByLabel('Color type').selectOption('solid');
  await expect.poll(async () => (await read())[0].strokeGradient).toBeUndefined();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('Gradient Transform handles move, size, rotate and set the radial focal point', async ({ page }, testInfo) => {
  const { read, draw, panel, canvas, box } = await start(page);
  await draw(300, 200, 500, 400);
  await panel.getByLabel('Color target').selectOption('selection-fill');
  await panel.getByLabel('Color type').selectOption('radial');
  const before = (await read())[0];
  await page.getByRole('button', { name: 'Gradient transform', exact: true }).click();
  const z = Number(await page.getByRole('combobox', { name: 'Zoom', exact: true }).inputValue());
  const o = { x: box.x + (box.width - 960 * z) / 2, y: box.y + (box.height - 540 * z) / 2 };
  const screen = (p: { x: number; y: number }) => ({ x: o.x + (before.x + p.x) * z, y: o.y + (before.y + p.y) * z });
  const g = before.gradient!, radius = g.to.x - g.from.x;
  const center = screen(g.from);
  const drag = async (from: { x: number; y: number }, to: { x: number; y: number }) => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 6 });
    await page.mouse.up();
  };
  // The focal triangle starts on the center dot; grab its edge and drag it 40% towards the width handle.
  await drag({ x: center.x + 6, y: center.y }, { x: center.x + 6 + radius * z * 0.4, y: center.y });
  await expect.poll(async () => (await read())[0].gradient!.focal).toBeCloseTo(0.4, 1);
  // The width square stretches the gradient axis only.
  await drag(screen(g.to), { x: center.x + radius * z * 1.5, y: center.y });
  await expect.poll(async () => (await read())[0].gradient!.to.x - (await read())[0].gradient!.from.x)
    .toBeCloseTo(radius * 1.5, 0);
  // The rotate circle sits below the center; turn it a quarter turn.
  await drag(screen({ x: g.from.x, y: g.from.y + radius }), { x: center.x - radius * z, y: center.y });
  await expect.poll(async () => {
    const r = (await read())[0].gradient!;
    const [a, b, c, d] = r.transform ?? [1, 0, 0, 1];
    const dx = r.to.x - r.from.x, dy = r.to.y - r.from.y;
    return Math.round(Math.atan2(b * dx + d * dy, a * dx + c * dy) * 180 / Math.PI);
  }).toBe(90);
  // The center circle moves the whole gradient.
  await drag(center, { x: center.x - 30, y: center.y - 20 });
  await expect.poll(async () => (await read())[0].gradient!.from.x).toBeCloseTo(g.from.x - 30 / z, 0);
  await page.screenshot({ path: testInfo.outputPath('gradient-transform.png') });
  // Geometry is untouched, and each handle drag is one undo step.
  expect({ ...(await read())[0], gradient: before.gradient }).toEqual(before);
  for (let i = 0; i < 4; i++) await canvas.press('Control+z');
  await expect.poll(async () => (await read())[0]).toEqual(before);
});

test('Paint Bucket fits the gradient to each fill, Lock Fill spans the stage, Ink Bottle paints gradient lines', async ({ page }) => {
  const { read, draw, panel, box } = await start(page);
  await draw(250, 200, 350, 300);
  await draw(500, 220, 600, 320);
  await expect.poll(async () => (await read()).length).toBe(2);
  await panel.getByLabel('Color target').selectOption('drawing-fill');
  await panel.getByLabel('Color type').selectOption('linear');
  await page.getByRole('button', { name: 'Paint bucket', exact: true }).click();
  await page.mouse.click(box.x + 300, box.y + 250);
  await expect.poll(async () => !!(await read())[0].gradient).toBe(true);
  let [first] = await read();
  // Unlocked: the ramp spans this fill only.
  expect(first.gradient!.from.x).toBeCloseTo(0);
  expect(first.gradient!.to.x).toBeCloseTo(first.width);
  await page.getByLabel('Lock fill', { exact: true }).check();
  await page.mouse.click(box.x + 300, box.y + 250);
  await page.mouse.click(box.x + 550, box.y + 270);
  await expect.poll(async () => !!(await read())[1].gradient).toBe(true);
  await expect.poll(async () => (await read())[0].gradient!.from.x).toBeCloseTo(-(await read())[0].x);
  const shapes = await read();
  // Locked: both fills show parts of one gradient that runs across the 960-wide stage.
  for (const shape of shapes) {
    expect(shape.x + shape.gradient!.from.x).toBeCloseTo(0);
    expect(shape.x + shape.gradient!.to.x).toBeCloseTo(960);
  }
  [first] = shapes;
  await panel.getByLabel('Color target').selectOption('drawing-stroke');
  await panel.getByLabel('Color type').selectOption('radial');
  await page.getByRole('button', { name: 'Ink bottle', exact: true }).click();
  await page.mouse.click(box.x + 250, box.y + 250);
  await expect.poll(async () => (await read())[0].strokeGradient?.kind).toBe('radial');
  await expect(page.getByRole('alert')).toHaveCount(0);
});
