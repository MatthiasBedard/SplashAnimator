import { expect, test, type Page } from '@playwright/test';
import { newProject, type Project, type Vector } from '../../packages/document/src';
import { exportHTML } from '../../packages/export-web/src';

// Black text wrapped to 240 px in a box that covers 60-300 across a white 360 x 240 stage.
const copy: Vector = {
  id: 'copy', kind: 'text', x: 60, y: 30, width: 240, height: 150, rotation: 0, fill: '#000000', stroke: '#000000', strokeWidth: 0, points: [],
  text: { content: 'One two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty',
    font: 'Arial, sans-serif', size: 16, bold: false, italic: false, align: 'left', wrapWidth: 240 },
};

async function setup(page: Page) {
  const p = newProject();
  p.width = 360;
  p.height = 240;
  p.duration = 4;
  p.background = '#ffffff';
  p.layers[0].keys[0].shapes = [copy];
  await page.addInitScript((p) => localStorage.setItem('splash-recovery-v1', JSON.stringify({ project: p, folder: null, manifest: null })), p);
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await page.getByRole('combobox', { name: 'Zoom', exact: true }).selectOption('1');
  const canvas = page.getByLabel('Drawing stage', { exact: true });
  const read = async () => {
    await expect(page.locator('button.publish')).toBeEnabled();
    return page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  };
  const text = async () => (await read()).layers[0].keys[0].shapes[0].text!;
  const box = (await canvas.boundingBox())!;
  await page.mouse.click(box.x + box.width / 2 - 60, box.y + box.height / 2 - 60);
  const set = async (name: string, value: string) => {
    const field = page.getByLabel(name, { exact: true });
    await field.fill(value);
    await field.press('Tab');
  };
  return { canvas, read, text, set };
}

/** Where the dark ink of each text row starts and ends across the picture, in stage pixels. */
const inkRows = (canvas: HTMLCanvasElement, scale: { stage: boolean }) => {
  const ratio = scale.stage ? devicePixelRatio : canvas.width / 360;
  const left = scale.stage ? canvas.width / 2 - 180 * ratio : 0, top = scale.stage ? canvas.height / 2 - 120 * ratio : 0;
  const data = canvas.getContext('2d')!.getImageData(Math.round(left), Math.round(top), Math.round(360 * ratio), Math.round(240 * ratio));
  const rows: { top: number; left: number; right: number }[] = [];
  let open: { top: number; left: number; right: number } | undefined;
  for (let y = 0; y < data.height; y++) {
    let first = -1, last = -1;
    for (let x = 0; x < data.width; x++) {
      const i = (y * data.width + x) * 4;
      if (data.data[i + 3] > 128 && data.data[i] < 110 && data.data[i + 1] < 110 && data.data[i + 2] < 110) {
        if (first < 0) first = x;
        last = x;
      }
    }
    if (first < 0) { open = undefined; continue; }
    if (!open) rows.push(open = { top: y / ratio, left: first / ratio, right: last / ratio });
    open.left = Math.min(open.left, first / ratio);
    open.right = Math.max(open.right, last / ratio);
  }
  return rows;
};

test('Justify, indent, margins and leading set from Properties reshape the paragraph on stage and in the exported page', async ({ page }) => {
  const f = await setup(page);
  const stageRows = async () => {
    await f.canvas.press('Escape');
    const rows = await f.canvas.evaluate(inkRows, { stage: true });
    const box = (await f.canvas.boundingBox())!;
    await page.mouse.click(box.x + box.width / 2 - 60, box.y + box.height / 2 - 60);
    return rows;
  };
  const before = await stageRows();
  expect(before.length).toBeGreaterThan(3);
  // Ragged right: wrapped lines stop short of the box's right edge at 300.
  expect(before.slice(0, -1).some(row => row.right < 290)).toBe(true);

  await page.getByLabel('Text alignment', { exact: true }).selectOption('justify');
  await expect.poll(async () => (await f.text()).align).toBe('justify');
  const justified = await stageRows();
  for (const row of justified.slice(0, -1)) {
    expect(row.left).toBeLessThan(63);
    expect(row.right).toBeGreaterThan(296);
    expect(row.right).toBeLessThan(301);
  }
  expect(justified.at(-1)!.right).toBeLessThan(296);

  await f.set('Text left margin', '40');
  await f.set('Text right margin', '30');
  await f.set('Text indent', '25');
  await f.set('Text leading', '12');
  await expect.poll(f.text).toMatchObject({ align: 'justify', marginLeft: 40, marginRight: 30, indent: 25, leading: 12 });
  const formatted = await stageRows();
  // The first line starts at margin plus indent, the rest at the margin, and all stop at the right margin.
  expect(formatted[0].left).toBeGreaterThan(124);
  expect(formatted[0].left).toBeLessThan(129);
  for (const row of formatted.slice(1)) {
    expect(row.left).toBeGreaterThan(99);
    expect(row.left).toBeLessThan(104);
  }
  for (const row of formatted.slice(0, -1)) {
    expect(row.right).toBeGreaterThan(266);
    expect(row.right).toBeLessThan(271);
  }
  expect(formatted.length).toBeGreaterThan(justified.length);
  expect(formatted[1].top - formatted[0].top).toBeCloseTo(justified[1].top - justified[0].top + 12, 0);

  const output = await page.context().newPage();
  try {
    await output.setContent(exportHTML(await f.read(), 0, true));
    await expect.poll(async () => (await output.locator('canvas').first().evaluate(inkRows, { stage: false })).length).toBe(formatted.length);
    const exported = await output.locator('canvas').first().evaluate(inkRows, { stage: false });
    for (const [index, row] of exported.entries()) {
      expect(Math.abs(row.left - formatted[index].left)).toBeLessThan(2);
      expect(Math.abs(row.right - formatted[index].right)).toBeLessThan(2);
      expect(Math.abs(row.top - formatted[index].top)).toBeLessThan(2);
    }
  } finally {
    await output.close();
  }

  // Clearing a setting removes it from the saved text; undo brings it back.
  await f.set('Text leading', '0');
  await expect.poll(async () => 'leading' in (await f.text())).toBe(false);
  await f.canvas.focus();
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await f.text()).leading).toBe(12);
});
