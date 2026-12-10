import { test, expect } from '@playwright/test';

// Web export can scale images down and compress them as WebP without changing the project.
test('web export images are scaled down and compressed, and small images are kept', async ({ page }) => {
  const { build } = await import('vite');
  const bundle = await build({
    configFile: false, logLevel: 'silent',
    build: { write: false, minify: false, lib: { entry: { 'export-images': 'apps/editor/src/export-images.ts' }, formats: ['es'], fileName: (_format, name) => name + '.js' } },
  });
  for (const result of Array.isArray(bundle) ? bundle : [bundle])
    if ('output' in result)
      for (const output of result.output)
        if (output.type === 'chunk')
          await page.route('**/' + output.fileName, route => route.fulfill({ contentType: 'text/javascript', body: output.code }));
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const path = '/export-images.js';
    const { prepareWebImages } = await import(path) as typeof import('../../apps/editor/src/export-images');
    const png = async (width: number, height: number) => {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d')!;
      const image = context.createImageData(width, height);
      for (let i = 0; i < image.data.length; i++) image.data[i] = i % 4 === 3 ? 255 : (i * 37) % 256;
      context.putImageData(image, 0, 0);
      return canvas.toDataURL('image/png');
    };
    const large = await png(3000, 2000), tiny = await png(1, 1);
    const project = { assets: [
      { id: 'large', path: 'assets/bitmaps/large.png', bitmap: { name: 'Large', width: 3000, height: 2000, dataUrl: large } },
      { id: 'tiny', path: 'assets/bitmaps/tiny.png', bitmap: { name: 'Tiny', width: 1, height: 1, dataUrl: tiny } },
    ] } as never;
    const exported = await prepareWebImages(project, { size: '1024', quality: 'medium' });
    const kept = await prepareWebImages(project, { size: 'original', quality: 'original' });
    const [scaled, small] = (exported as { assets: { path: string; bitmap: { width: number; height: number; dataUrl: string } }[] }).assets;
    const blob = await (await fetch(scaled.bitmap.dataUrl)).blob();
    const decoded = await createImageBitmap(blob);
    return {
      scaled: { path: scaled.path, width: scaled.bitmap.width, height: scaled.bitmap.height, type: blob.type,
        decoded: [decoded.width, decoded.height], smaller: blob.size < (large.length * 3) / 4 },
      small: small === (project as { assets: unknown[] }).assets[1],
      unchanged: kept === project,
    };
  });
  expect(result).toEqual({
    scaled: { path: 'assets/bitmaps/large.webp', width: 1024, height: 683, type: 'image/webp', decoded: [1024, 683], smaller: true },
    small: true,
    unchanged: true,
  });
});
