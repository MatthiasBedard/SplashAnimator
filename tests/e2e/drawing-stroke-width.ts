import { expect, type Page } from '@playwright/test';

/** Sets the stroke width new artwork is drawn with. It lives in the property panel of each tool
 * that draws lines or outlines, so from any other tool this sets it from the Line tool's panel
 * and returns to the tool that was active. */
export async function fillDrawingStrokeWidth(page: Page, value: string) {
  const field = page.getByLabel('Drawing stroke width', { exact: true });
  if (await field.count()) {
    await field.fill(value);
    return;
  }
  const tools = page.locator('#drawing-tools-panel');
  const active = await tools.locator('[aria-pressed="true"]').getAttribute('data-drawing-tool');
  await tools.locator('[data-drawing-tool="line"]').click();
  await field.fill(value);
  await field.blur();
  if (active) await tools.locator(`[data-drawing-tool="${active}"]`).click();
}

/** Checks the stroke width new artwork is drawn with, from the Line tool's panel when the active
 * tool's panel doesn't show it, and returns to the tool that was active. */
export async function expectDrawingStrokeWidth(page: Page, value: string) {
  const field = page.getByLabel('Drawing stroke width', { exact: true });
  if (await field.count()) return expect(field).toHaveValue(value);
  const tools = page.locator('#drawing-tools-panel');
  const active = await tools.locator('[aria-pressed="true"]').getAttribute('data-drawing-tool');
  await tools.locator('[data-drawing-tool="line"]').click();
  await expect(field).toHaveValue(value);
  if (active) await tools.locator(`[data-drawing-tool="${active}"]`).click();
}
