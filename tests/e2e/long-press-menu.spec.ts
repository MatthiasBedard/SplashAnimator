import { test, expect, type Page } from '@playwright/test';

/** Holds one finger still at (x, y) for `ms`, with real touch input. */
async function hold(page: Page, x: number, y: number, ms = 700) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  await page.waitForTimeout(ms);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false });
  await cdp.detach();
}

test('press and hold opens the context menu in the timeline, and on the canvas with Selection or once turned on', async ({ page }) => {
  await page.goto('/');
  const launch = page.getByRole('button', { name: 'Open editor', exact: true });
  const select = page.getByRole('button', { name: 'Selection', exact: true });
  await expect(launch.or(select).first()).toBeVisible({ timeout: 30_000 });
  if (await launch.isVisible()) await launch.click();
  const menu = page.getByRole('menu', { name: 'Editing actions', exact: true });

  const frames = (await page.getByLabel('Timeline frames', { exact: true }).boundingBox())!;
  await hold(page, frames.x + 60, frames.y + 40);
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);

  // With the Selection tool, holding still on the canvas always opens it.
  const stage = (await page.getByLabel('Drawing stage').boundingBox())!;
  await hold(page, stage.x + 300, stage.y + 250);
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);

  // With a drawing tool it is off by default, since holding still can be part of drawing.
  await page.getByRole('button', { name: 'Brush', exact: true }).click();
  await hold(page, stage.x + 300, stage.y + 250);
  await page.waitForTimeout(200);
  await expect(menu).toHaveCount(0);

  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('button', { name: 'Preferences…', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Preferences', exact: true });
  await dialog.getByRole('tab', { name: 'Touch' }).click();
  await dialog.getByRole('checkbox', { name: /Press and hold on the canvas/ }).check();
  await dialog.getByRole('checkbox', { name: /Press and hold in the timeline/ }).uncheck();
  await dialog.getByRole('button', { name: 'Close Preferences' }).click();
  await hold(page, stage.x + 300, stage.y + 250);
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);

  // Turned off in the timeline, holding there opens nothing.
  await hold(page, frames.x + 60, frames.y + 40);
  await page.waitForTimeout(200);
  await expect(menu).toHaveCount(0);
});
