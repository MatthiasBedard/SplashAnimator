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
  await expect(page.getByText('Settings for the next text you create.')).toBeVisible();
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
  await expect(page.getByText('Changes apply to the selected text.')).toBeVisible();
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
