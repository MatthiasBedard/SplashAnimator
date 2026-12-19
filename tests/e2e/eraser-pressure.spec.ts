import { test, expect, type Page } from '@playwright/test';

// The Eraser follows pen pressure with the Brush's own pressure settings.
async function penStroke(page: Page, from: { x: number; y: number }, to: { x: number; y: number }, force: number) {
  const pen = await page.context().newCDPSession(page);
  const send = (type: 'mousePressed' | 'mouseMoved' | 'mouseReleased', x: number, y: number) => pen.send('Input.dispatchMouseEvent', {
    type, x, y, pointerType: 'pen', force, buttons: type === 'mouseReleased' ? 0 : 1, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
  await send('mousePressed', from.x, from.y);
  for (let i = 1; i <= 20; i++) await send('mouseMoved', from.x + (to.x - from.x) * i / 20, from.y + (to.y - from.y) * i / 20);
  await send('mouseReleased', to.x, to.y);
  await pen.detach();
}
test('the Eraser cuts as wide as the pen presses and shares the pressure settings with the Brush', async ({ page }) => {
  await page.goto('/');
  const stage = page.getByLabel('Drawing stage'), b = (await stage.boundingBox())!;
  await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
  await page.mouse.move(b.x + 300, b.y + 140);
  await page.mouse.down();
  await page.mouse.move(b.x + 560, b.y + 360, { steps: 8 });
  await page.mouse.up();
  const pixel = (x: number, y: number) => stage.evaluate((c, at) =>
    Array.from((c as HTMLCanvasElement).getContext('2d')!.getImageData(at.x * devicePixelRatio, at.y * devicePixelRatio, 1, 1).data), { x, y });
  const paint = await pixel(430, 250), bare = [255, 255, 255, 255];
  expect(paint).not.toEqual(bare);

  await page.getByRole('button', { name: 'Eraser', exact: true }).click();
  await page.getByLabel('Eraser diameter', { exact: true }).fill('40');
  const pressure = page.getByLabel('Pressure controls size', { exact: true }), minimum = page.getByLabel('Minimum brush size', { exact: true });
  await expect(pressure).toBeChecked();
  // Any whole number from 1 to 100, not one of four choices.
  await expect(minimum).toHaveAttribute('type', 'number');
  await minimum.fill('25');
  await minimum.press('Enter');
  await minimum.fill('250');
  await minimum.press('Enter');
  await expect(minimum).toHaveValue('100');
  await minimum.fill('25');
  await minimum.press('Enter');

  // The stage is shown smaller than life, so the 40 px eraser reaches about 15 px on screen.
  // Lightly: a quarter of the size.
  await penStroke(page, { x: b.x + 330, y: b.y + 180 }, { x: b.x + 530, y: b.y + 180 }, 0.02);
  await page.mouse.move(b.x + 50, b.y + 50);
  await expect.poll(() => pixel(430, 180)).toEqual(bare);
  expect(await pixel(430, 192)).toEqual(paint);
  // Firmly: the whole size.
  await penStroke(page, { x: b.x + 330, y: b.y + 250 }, { x: b.x + 530, y: b.y + 250 }, 1);
  await page.mouse.move(b.x + 50, b.y + 50);
  await expect.poll(() => pixel(430, 261)).toEqual(bare);
  // A mouse always erases at the whole size.
  await page.mouse.move(b.x + 330, b.y + 320);
  await page.mouse.down();
  await page.mouse.move(b.x + 530, b.y + 320, { steps: 8 });
  await page.mouse.up();
  await page.mouse.move(b.x + 50, b.y + 50);
  await expect.poll(() => pixel(430, 331)).toEqual(bare);

  // The Brush shows the same settings, and what is changed there comes back to the Eraser.
  await page.getByRole('button', { name: 'Brush', exact: true }).click();
  await expect(page.getByLabel('Minimum brush size', { exact: true })).toHaveValue('25');
  await page.getByLabel('Pressure controls size', { exact: true }).uncheck();
  await page.getByRole('button', { name: 'Eraser', exact: true }).click();
  await expect(page.getByLabel('Pressure controls size', { exact: true })).not.toBeChecked();
  // Without it a light touch erases at the whole size too.
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+z');
  await expect.poll(() => pixel(430, 180)).toEqual(paint);
  await penStroke(page, { x: b.x + 330, y: b.y + 180 }, { x: b.x + 530, y: b.y + 180 }, 0.02);
  await page.mouse.move(b.x + 50, b.y + 50);
  await expect.poll(() => pixel(430, 191)).toEqual(bare);
});
