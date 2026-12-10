import { openLibraryRecord } from './library-helpers';
import { test, expect } from '@playwright/test';

// A photo larger than the stored bitmap limits imports scaled down instead of failing: the
// source file may be well over 10 MiB, and its PNG is shrunk until it fits.
test('a large detailed photo imports scaled down to fit the bitmap limits', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/');
  const bytes = await page.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = 6000;
    c.height = 4000;
    const context = c.getContext('2d')!;
    const image = context.createImageData(c.width, c.height);
    for (let i = 0; i < image.data.length; i++) image.data[i] = i % 4 === 3 ? 255 : Math.random() * 256;
    context.putImageData(image, 0, 0);
    const blob = await new Promise<Blob>(resolve => c.toBlob(b => resolve(b!), 'image/jpeg', 0.98));
    const raw = new Uint8Array(await blob.arrayBuffer());
    let text = '';
    for (let i = 0; i < raw.length; i += 0x8000) text += String.fromCharCode(...raw.subarray(i, i + 0x8000));
    return btoa(text);
  });
  const buffer = Buffer.from(bytes, 'base64');
  expect(buffer.length).toBeGreaterThan(10 * 1024 * 1024);
  await page.getByLabel('Import bitmap', { exact: true }).setInputFiles({ name: 'photo.jpg', mimeType: 'image/jpeg', buffer });
  await openLibraryRecord(page);
  const image = page.getByRole('img', { name: 'photo.jpg', exact: true });
  await expect(image).toBeVisible({ timeout: 60_000 });
  const size = await image.evaluate(async (n: HTMLImageElement) => {
    await n.decode();
    return { width: n.naturalWidth, height: n.naturalHeight, bytes: (await (await fetch(n.src)).blob()).size };
  });
  expect(size.width).toBeLessThanOrEqual(4096);
  expect(size.width * size.height).toBeLessThanOrEqual(16000000);
  expect(size.width / size.height).toBeCloseTo(1.5, 1);
  expect(size.bytes).toBeLessThanOrEqual(10 * 1024 * 1024);
});

test('a JPEG that fits the limits is stored as the original file', async ({ page }) => {
  await page.goto('/');
  const bytes = await page.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = 800;
    c.height = 600;
    const context = c.getContext('2d')!;
    context.fillStyle = '#3366cc';
    context.fillRect(0, 0, 800, 600);
    context.fillStyle = '#ffcc00';
    context.fillRect(100, 100, 300, 200);
    const blob = await new Promise<Blob>(resolve => c.toBlob(b => resolve(b!), 'image/jpeg', 0.9));
    const raw = new Uint8Array(await blob.arrayBuffer());
    let text = '';
    for (let i = 0; i < raw.length; i += 0x8000) text += String.fromCharCode(...raw.subarray(i, i + 0x8000));
    return btoa(text);
  });
  await page.getByLabel('Import bitmap', { exact: true }).setInputFiles({ name: 'photo.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(bytes, 'base64') });
  await openLibraryRecord(page);
  const image = page.getByRole('img', { name: 'photo.jpg', exact: true });
  await expect(image).toBeVisible();
  const stored = await image.evaluate(async (element: HTMLImageElement) => {
    const raw = new Uint8Array(await (await fetch(element.src)).arrayBuffer());
    let text = '';
    for (let i = 0; i < raw.length; i += 0x8000) text += String.fromCharCode(...raw.subarray(i, i + 0x8000));
    return [btoa(text), (await (await fetch(element.src)).blob()).type];
  });
  expect(stored).toEqual([bytes, 'image/jpeg']);
});
