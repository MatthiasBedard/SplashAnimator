import { it, expect } from 'vitest';
import { newProject, validateProject } from '../packages/document/src';
import {
  inlineBitmapUrl, inlineBitmapUrls, inlineProjectBitmaps, internBitmapDataUrl, internBitmapReviver,
  internProjectBitmaps, storeBitmap,
} from '../packages/document/src/bitmap-format';

// The editor holds each image once per session and names it with a short blob: URL, so Undo
// and change checks copy a name instead of the image. Anything leaving the editor inlines it.
const dataUrl =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX9sAAAAASUVORK5CYII=';

it('names an image with a short URL and inlines the same bytes again', () => {
  const url = internBitmapDataUrl(dataUrl);
  expect(url.startsWith('blob:')).toBe(true);
  expect(url.length).toBeLessThan(100);
  expect(inlineBitmapUrl(url)).toBe(dataUrl);
  // The same image arriving again (recovery, another window) finds the same URL.
  expect(internBitmapDataUrl(dataUrl)).toBe(url);
  const bytes = Uint8Array.from(Buffer.from(dataUrl.split(',')[1], 'base64'));
  const stored = storeBitmap('png', bytes);
  expect(internBitmapDataUrl(inlineBitmapUrl(stored))).toBe(stored);
});

it('keeps session images out of project JSON and puts them back for output', () => {
  const p = newProject();
  p.assets = [{ id: 'a', path: 'assets/bitmaps/a.png', bitmap: { name: 'Pixel', width: 1, height: 1, dataUrl } }];
  const held = internProjectBitmaps(p);
  expect(validateProject(held)).toEqual(held);
  const json = JSON.stringify(held);
  expect(json).not.toContain('base64');
  expect(inlineBitmapUrls(json)).toBe(JSON.stringify(p));
  expect(inlineProjectBitmaps(held)).toEqual(p);
  expect(JSON.parse(JSON.stringify(p), internBitmapReviver)).toEqual(held);
  // An unknown session URL (another session's) is left alone.
  expect(inlineBitmapUrls('"blob:nodedata:unknown"')).toBe('"blob:nodedata:unknown"');
});

it('checks stored images against the bitmap size', () => {
  const p = internProjectBitmaps(newProject());
  p.assets = [{ id: 'a', path: 'assets/bitmaps/a.png', bitmap: { name: 'Pixel', width: 2, height: 1, dataUrl: internBitmapDataUrl(dataUrl) } }];
  expect(() => validateProject(p)).toThrow('bitmap image dimensions');
});

it('accepts images far larger than the old 10 MiB limit, up to 64 MiB each', () => {
  const header = Buffer.from(dataUrl.split(',')[1], 'base64');
  const image = (size: number) => {
    const bytes = new Uint8Array(size);
    bytes.set(header);
    return storeBitmap('png', bytes);
  };
  const p = newProject();
  p.assets = [{ id: 'a', path: 'assets/bitmaps/a.png', bitmap: { name: 'Large', width: 1, height: 1, dataUrl: image(40 * 1024 * 1024) } }];
  expect(() => validateProject(p)).not.toThrow();
  p.assets[0].bitmap!.dataUrl = image(65 * 1024 * 1024);
  expect(() => validateProject(p)).toThrow('bitmap image dimensions');
});
