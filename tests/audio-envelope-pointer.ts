import { expect, type Locator, type Page } from '@playwright/test';

export async function dragCurveWithAnotherContact(page: Page, graph: Locator, gain: number) {
  const plot = graph.locator('.plot');
  await plot.scrollIntoViewIfNeeded();
  const first = graph.getByRole('button', { name: /point 2 graph handle/ });
  const second = graph.getByRole('button', { name: /point 3 graph handle/ });
  const bounds = (await plot.boundingBox())!;
  const firstBox = (await first.boundingBox())!, secondBox = (await second.boundingBox())!;
  const secondaryLabel = (await second.getAttribute('aria-label'))!;
  const center = (box: typeof bounds) => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
  const primary = center(firstBox), secondary = center(secondBox);
  const session = await page.context().newCDPSession(page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel', ...points: { x: number; y: number }[]) =>
    session.send('Input.dispatchTouchEvent', { type, touchPoints: points.map((point, id) => ({ ...point, id })) });
  let active = false;
  try {
    await session.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 2 });
    await touch('touchStart', primary);
    active = true;
    await expect(first).toBeFocused();
    await touch('touchStart', primary, secondary);
    await touch('touchMove',
      { ...primary, y: bounds.y + bounds.height * (1 - gain / 100) },
      { ...secondary, y: bounds.y + bounds.height * .8 });
    await touch('touchEnd');
    active = false;
    await expect(first).toHaveAttribute('aria-label', new RegExp(`volume ${gain} percent$`));
    await expect(second).toHaveAttribute('aria-label', secondaryLabel);
  } finally {
    if (active) await touch('touchCancel');
    await session.send('Emulation.setTouchEmulationEnabled', { enabled: false });
    await session.detach();
  }
}

export async function dragCurveWithPen(page: Page, graph: Locator, gain: number) {
  const plot = graph.locator('.plot');
  await plot.scrollIntoViewIfNeeded();
  const handle = graph.getByRole('button', { name: /point 2 graph handle/ });
  const bounds = (await plot.boundingBox())!;
  const box = (await handle.boundingBox())!;
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  const target = bounds.y + bounds.height * (1 - gain / 100);
  const session = await page.context().newCDPSession(page);
  const release = () => session.send('Input.dispatchMouseEvent', {
    type: 'mouseReleased', x, y: target, button: 'left', buttons: 0, clickCount: 1, pointerType: 'pen',
  });
  let active = false;
  try {
    await session.send('Input.dispatchMouseEvent', {
      type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1, pointerType: 'pen', force: .4,
    });
    active = true;
    await expect(handle).toBeFocused();
    await session.send('Input.dispatchMouseEvent', {
      type: 'mouseMoved', x, y: (y + target) / 2, buttons: 1, pointerType: 'pen', force: .4,
    });
    await release();
    active = false;
    await expect(handle).toHaveAttribute('aria-label', new RegExp(`volume ${gain} percent$`));
  } finally {
    if (active) await release();
    await session.detach();
  }
}
