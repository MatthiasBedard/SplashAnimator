import { test, expect, type Locator, type Page } from '@playwright/test';

// Dragging colors and opening right-click menus with a finger or a pen instead of a mouse.
test.use({ hasTouch: true });

const centre = async (locator: Locator) => {
  const box = (await locator.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};
type At = { x: number; y: number };
/** A real finger as the browser sees it: it may turn the drag into a scroll, which a made-up pointer event never does. */
async function finger(page: Page) {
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

test('a finger drags a palette color onto a color well, also along the way the panel scrolls', async ({ page }) => {
  await page.goto('/');
  const fill = page.getByLabel('Drawing fill', { exact: true });
  const swatch = page.locator('#dock-body-color').getByRole('button', { name: 'Palette #FFFFFF', exact: true });
  await swatch.scrollIntoViewIfNeeded();
  await expect(fill).not.toHaveValue('#ffffff');
  const from = await centre(swatch), to = await centre(fill), touch = await finger(page);
  await touch.down(from);
  // Straight up first: the direction the Properties panel scrolls in.
  const above = { x: from.x, y: from.y - 150 };
  await touch.move(from, above);
  await expect(page.getByTestId('carried-color')).toBeVisible();
  await touch.move(above, to);
  await touch.up();
  await expect(page.getByTestId('carried-color')).toHaveCount(0);
  await expect(fill).toHaveValue('#ffffff');
});

/** A pen as the browser reports one: pointer events of type pen, and no touch events. */
async function pen(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type: 'mousePressed' | 'mouseMoved' | 'mouseReleased', at: At, down: boolean) => cdp.send('Input.dispatchMouseEvent', {
    type, x: at.x, y: at.y, pointerType: 'pen', force: down ? 0.6 : 0, buttons: down ? 1 : 0,
    button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
  let last: At = { x: 0, y: 0 };
  return {
    async down(at: At) { await send('mouseMoved', at, false); await send('mousePressed', last = at, true); },
    async move(to: At, steps = 6) {
      const from = last;
      for (let i = 1; i <= steps; i++) await send('mouseMoved', { x: from.x + (to.x - from.x) * i / steps, y: from.y + (to.y - from.y) * i / steps }, true);
      last = to;
    },
    up: () => send('mouseReleased', last, false),
  };
}

test('a pen drags a color from one well to another', async ({ page }) => {
  await page.goto('/');
  const fill = page.getByLabel('Drawing fill', { exact: true }), stroke = page.getByLabel('Drawing stroke', { exact: true });
  const color = await fill.inputValue();
  await expect(stroke).not.toHaveValue(color);
  // The wells and swatches keep the drag for themselves instead of scrolling the page with it.
  expect(await fill.evaluate(well => getComputedStyle(well).touchAction)).toBe('none');
  const stylus = await pen(page);
  await stylus.down(await centre(fill));
  await stylus.move(await centre(stroke));
  await expect(page.getByTestId('carried-color')).toBeVisible();
  await stylus.up();
  await expect(stroke).toHaveValue(color);
  await expect(page.getByRole('dialog', { name: 'Color picker', exact: true })).toBeHidden();
});

test('press and hold opens the right-click menu of a swatch, and the menu outlives the release', async ({ page }) => {
  await page.goto('/');
  const fill = page.getByLabel('Drawing fill', { exact: true }), color = await fill.inputValue();
  const panel = page.locator('#dock-body-color');
  const swatch = panel.getByRole('button', { name: 'Palette #FFFFFF', exact: true });
  await swatch.scrollIntoViewIfNeeded();
  const menu = page.getByRole('menu', { name: 'Palette swatch actions', exact: true });
  const touch = await finger(page);
  await touch.down(await centre(swatch));
  await expect(menu).toBeVisible();
  await touch.up();
  await page.waitForTimeout(150);
  await expect(menu).toBeVisible();
  // The held press was not a tap on the swatch.
  await expect(fill).toHaveValue(color);
  // A quick tap on the menu right away counts.
  await menu.getByRole('menuitem', { name: 'Remove color', exact: true }).tap();
  await expect(swatch).toHaveCount(0);
  await expect(menu).toBeHidden();

  // The same with a pen, and a press outside the menu closes it.
  const black = panel.getByRole('button', { name: 'Palette #000000', exact: true }), stylus = await pen(page);
  await stylus.down(await centre(black));
  await expect(menu).toBeVisible();
  await stylus.up();
  await page.waitForTimeout(150);
  await expect(menu).toBeVisible();
  await expect(fill).toHaveValue(color);
  await page.mouse.click(5, 400);
  await expect(menu).toBeHidden();

  // A slow tap where nothing has a menu is still a tap.
  const edit = panel.getByRole('button', { name: 'Edit swatches', exact: true });
  await touch.down(await centre(edit));
  await page.waitForTimeout(800);
  await touch.up();
  await expect(panel.getByRole('button', { name: 'Done editing', exact: true })).toBeVisible();
});

test('press and hold opens the menus of the canvas with the Selection tool and of the timeline, with a pen too', async ({ page }) => {
  await page.goto('/');
  const stage = page.getByLabel('Drawing stage'), b = (await stage.boundingBox())!;
  await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
  await page.mouse.move(b.x + 300, b.y + 140);
  await page.mouse.down();
  await page.mouse.move(b.x + 560, b.y + 360, { steps: 8 });
  await page.mouse.up();
  const menu = page.getByRole('menu', { name: 'Editing actions', exact: true }), stylus = await pen(page), touch = await finger(page);
  const inside = { x: b.x + 430, y: b.y + 250 };

  // With a drawing tool, holding still is drawing.
  await stylus.down(inside);
  await page.waitForTimeout(800);
  await stylus.up();
  await expect(menu).toHaveCount(0);

  await page.getByRole('button', { name: 'Selection', exact: true }).click();
  await stylus.down(inside);
  await expect(menu).toBeVisible();
  await stylus.up();
  await page.waitForTimeout(150);
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  // A pen that moves is a drag, however long it takes.
  await stylus.down(inside);
  await stylus.move({ x: inside.x + 40, y: inside.y });
  await page.waitForTimeout(700);
  await stylus.up();
  await expect(menu).toHaveCount(0);

  await touch.down(inside);
  await expect(menu).toBeVisible();
  await touch.up();
  await page.keyboard.press('Escape');

  // The timeline, where a finger already did this.
  const frames = page.locator('section.timeline canvas').first(), f = (await frames.boundingBox())!;
  await stylus.down({ x: f.x + 200, y: f.y + 40 });
  await expect(menu).toBeVisible();
  await stylus.up();
  await page.waitForTimeout(150);
  await expect(menu).toBeVisible();
});
