import { it, expect } from 'vitest';
import { newProject, validateProject } from '../packages/document/src';
import { bitmapDataUrlBytes, bitmapHeaderSize, sniffBitmapFormat } from '../packages/document/src/bitmap-format';
import { bitmapWithoutMetadata } from '../apps/editor/src/bitmap-metadata';

// Imported images keep their own file, PNG, JPEG or WebP, without camera and location metadata.
const png = Uint8Array.from(Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX9sAAAAASUVORK5CYII=', 'base64'));

function pngChunk(type: string, data: number[]) {
  const out = new Uint8Array(12 + data.length);
  new DataView(out.buffer).setUint32(0, data.length);
  out.set([...type].map(c => c.charCodeAt(0)), 4);
  out.set(data, 8);
  return out;
}
const join = (...parts: Uint8Array[]) => Uint8Array.from(parts.flatMap(p => [...p]));
const ihdrEnd = 8 + 25;

// SOI, APP1 Exif with an orientation, APP2 ICC, frame header 3x2, SOS and data, EOI.
function jpeg(orientation?: number) {
  const tiff = [0x49, 0x49, 42, 0, 8, 0, 0, 0, 1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, orientation ?? 1, 0, 0, 0, 0, 0, 0, 0];
  const exif = [...'Exif\0\0'].map(c => c.charCodeAt(0)).concat(tiff);
  const segment = (marker: number, data: number[]) => [0xff, marker, (data.length + 2) >> 8, (data.length + 2) & 255, ...data];
  return Uint8Array.from([
    0xff, 0xd8,
    ...(orientation === undefined ? [] : segment(0xe1, exif)),
    ...segment(0xe2, [1, 2, 3]),
    ...segment(0xfe, [65, 66]),
    ...segment(0xc0, [8, 0, 2, 0, 3, 1, 1, 0x11, 0]),
    ...segment(0xda, [1, 1, 0, 0, 63, 0]), 9, 9, 9,
    0xff, 0xd9,
  ]);
}

it('removes PNG text and EXIF chunks and keeps the image', () => {
  const tagged = join(png.subarray(0, ihdrEnd), pngChunk('tEXt', [65, 0, 66]), pngChunk('eXIf', [1, 2]), png.subarray(ihdrEnd));
  const clean = bitmapWithoutMetadata('png', tagged)!;
  expect([...clean]).toEqual([...png]);
  expect(bitmapHeaderSize(clean)).toEqual({ format: 'png', width: 1, height: 1 });
  // An animated PNG is re-encoded, since a stored bitmap shows one frame.
  expect(bitmapWithoutMetadata('png', join(png.subarray(0, ihdrEnd), pngChunk('acTL', [0, 0, 0, 1, 0, 0, 0, 0]), png.subarray(ihdrEnd)))).toBeUndefined();
});

it('removes JPEG EXIF and comments, keeps the color profile, and re-encodes rotated photos', () => {
  const clean = bitmapWithoutMetadata('jpeg', jpeg(1))!;
  expect(clean.includes(0xe1)).toBe(false);
  expect(clean.includes(0xfe)).toBe(false);
  expect([...clean.subarray(2, 4)]).toEqual([0xff, 0xe2]);
  expect(bitmapHeaderSize(clean)).toEqual({ format: 'jpeg', width: 3, height: 2 });
  expect([...clean.subarray(-5)]).toEqual([9, 9, 9, 0xff, 0xd9]);
  expect(bitmapWithoutMetadata('jpeg', jpeg(6))).toBeUndefined();
  expect(bitmapWithoutMetadata('jpeg', jpeg())).toEqual(clean);
});

it('keeps plain WebP files and re-encodes ones with EXIF or XMP', () => {
  const webp = new Uint8Array(30);
  webp.set([...'RIFF'].map(c => c.charCodeAt(0)), 0);
  webp.set([...'WEBPVP8X'].map(c => c.charCodeAt(0)), 8);
  webp.set([0, 0, 0, 1, 0, 0, 1, 0, 0], 21);
  expect(sniffBitmapFormat(webp)).toBe('webp');
  expect(bitmapHeaderSize(webp)).toEqual({ format: 'webp', width: 2, height: 2 });
  expect(bitmapWithoutMetadata('webp', webp)).toBe(webp);
  webp[20] = 0x08;
  expect(bitmapWithoutMetadata('webp', webp)).toBeUndefined();
});

it('validates stored JPEG and WebP bitmaps as well as PNG', () => {
  const p = newProject();
  const jpegUrl = 'data:image/jpeg;base64,' + Buffer.from(bitmapWithoutMetadata('jpeg', jpeg(1))!).toString('base64');
  p.assets = [{ id: 'j', path: 'assets/bitmaps/j.json', bitmap: { name: 'Photo', width: 3, height: 2, dataUrl: jpegUrl } }];
  expect(validateProject(p)).toEqual(p);
  expect(bitmapDataUrlBytes(jpegUrl).format).toBe('jpeg');
  p.assets[0].bitmap!.dataUrl = 'data:image/jpeg;base64,' + Buffer.from(png).toString('base64');
  expect(() => validateProject(p)).toThrow('bitmap image dimensions');
  p.assets[0].bitmap!.dataUrl = 'data:image/gif;base64,R0lGOD';
  expect(() => validateProject(p)).toThrow('bitmap image payload');
});
