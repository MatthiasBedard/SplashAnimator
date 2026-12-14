import { id, type Asset } from '../../../packages/document/src';
import {
  MAX_BITMAP_FILE_BYTES, MAX_BITMAP_FILE_MIB, MAX_BITMAP_IMPORT_BYTES, MAX_BITMAP_IMPORT_MIB,
  MAX_BITMAP_IMPORT_PIXELS, MAX_BITMAP_IMPORT_SIDE, MAX_BITMAP_PIXELS, MAX_BITMAP_SIDE,
} from '../../../packages/document/src/bitmap-limits';
import { bitmapFileExtension, bitmapHeaderSize, bitmapMimeType, sniffBitmapFormat, storeBitmap, type BitmapFormat } from '../../../packages/document/src/bitmap-format';
import { bitmapWithoutMetadata } from './bitmap-metadata';

/** How imported images are kept, from the preferences, within the project's fixed limits. */
const importLimits = { side: 4096, bytes: MAX_BITMAP_FILE_BYTES };
export function setBitmapImportLimits(side: number, fileMiB: number) {
  importLimits.side = Math.max(256, Math.min(MAX_BITMAP_SIDE, Math.round(side)));
  importLimits.bytes = Math.max(1, Math.min(MAX_BITMAP_FILE_MIB, fileMiB)) * 1024 * 1024;
}

/** The largest size within the import side limit and 16 megapixels, keeping the aspect ratio. */
export function fittedBitmapSize(width: number, height: number, side = importLimits.side) {
  const scale = Math.min(1, side / width, side / height, Math.sqrt(MAX_BITMAP_PIXELS / (width * height)));
  if (scale === 1) return { width, height };
  const fitted = { width: Math.max(1, Math.floor(width * scale)), height: Math.max(1, Math.floor(height * scale)) };
  while (fitted.width * fitted.height > MAX_BITMAP_PIXELS) { fitted.width--; fitted.height = Math.max(1, Math.floor(fitted.width * height / width)); }
  return fitted;
}

/** Draw the image at a size that fits the stored limits, shrinking it until the file fits. */
async function reencodeBitmap(image: ImageBitmap, format: BitmapFormat) {
  // Photos stay JPEG so they keep a photo-sized file; other images may have transparency.
  const type = format === 'jpeg' ? 'image/jpeg' : 'image/png';
  let { width, height } = fittedBitmapSize(image.width, image.height);
  for (let attempt = 0; ; attempt++) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d')!;
    context.imageSmoothingQuality = 'high';
    context.drawImage(image, 0, 0, width, height);
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(result => result ? resolve(result) : reject(Error('The image could not be encoded.')), type, 0.92);
    });
    canvas.width = canvas.height = 0;
    if (blob.size <= importLimits.bytes)
      return { format: (format === 'jpeg' ? 'jpeg' : 'png') as BitmapFormat, bytes: new Uint8Array(await blob.arrayBuffer()), width, height };
    if (attempt === 5 || width < 64 || height < 64)
      throw new Error(`The image exceeds ${importLimits.bytes / 1024 / 1024} MiB even when scaled down. Reduce the image dimensions or raise the image file limit in Preferences.`);
    const scale = Math.sqrt(importLimits.bytes / blob.size) * 0.95;
    width = Math.max(1, Math.floor(width * scale));
    height = Math.max(1, Math.floor(height * scale));
  }
}

/**
 * Keep the imported PNG, JPEG or WebP file as it is, without its metadata. Images larger than
 * the stored limits, rotated photos and animated PNGs are re-encoded at a size that fits.
 */
export async function decodeBitmap(file: File, format?: 'png'): Promise<Asset> {
  if (!file.size) throw new Error('The image file is empty.');
  if (file.size > MAX_BITMAP_IMPORT_BYTES)
    throw new Error(`Image file exceeds ${MAX_BITMAP_IMPORT_MIB} MiB.`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  bitmapDimensions(bytes, format, { side: MAX_BITMAP_IMPORT_SIDE, pixels: MAX_BITMAP_IMPORT_PIXELS });
  const source = sniffBitmapFormat(bytes)!;
  // Decode the bytes as checked, not the file again: its type comes from the header.
  const image = await createImageBitmap(new Blob([bytes], { type: bitmapMimeType(source) }));
  try {
    const fitted = fittedBitmapSize(image.width, image.height);
    const original = fitted.width === image.width && fitted.height === image.height && bytes.length <= importLimits.bytes
      ? bitmapWithoutMetadata(source, bytes) : undefined;
    const header = original && bitmapHeaderSize(original);
    const kept = header && header.width === image.width && header.height === image.height
      ? { format: source, bytes: original as Uint8Array<ArrayBuffer>, width: image.width, height: image.height }
      : await reencodeBitmap(image, source);
    const assetId = id();
    return {
      id: assetId,
      path: `assets/bitmaps/${assetId}.${bitmapFileExtension(kept.format)}`,
      bitmap: {
        name: file.name.slice(0, 200) || 'Bitmap',
        width: kept.width,
        height: kept.height,
        // The bytes stay with the editor session; the project names them.
        dataUrl: storeBitmap(kept.format, kept.bytes),
      },
    };
  } finally {
    image.close();
  }
}

/** Check declared dimensions before invoking a browser decoder. */
export function bitmapDimensions(
  bytes: Uint8Array, format?: 'png', limit = { side: MAX_BITMAP_SIDE, pixels: MAX_BITMAP_PIXELS },
): { width: number; height: number } {
  const sniffed = sniffBitmapFormat(bytes);
  if (format === 'png' && sniffed !== 'png') throw new Error('The clipboard image is not a PNG.');
  if (!sniffed) throw new Error('Only PNG, JPEG and WebP bitmap files are supported.');
  if (sniffed === 'png' && (bytes.length < 24 || String.fromCharCode(...bytes.subarray(12, 16)) !== 'IHDR'))
    throw new Error('Invalid PNG header.');
  if (sniffed === 'webp' && bytes.length >= 30 && String.fromCharCode(...bytes.subarray(12, 16)) === 'VP8X' && bytes[20] & 2)
    throw new Error('Animated WebP is not supported.');
  const size = bitmapHeaderSize(bytes);
  if (!size) throw new Error('Invalid bitmap dimensions/header.');
  const { width, height } = size;
  if (width > limit.side || height > limit.side || width * height > limit.pixels)
    throw new Error(limit.side === MAX_BITMAP_SIDE
      ? `Bitmap exceeds ${MAX_BITMAP_SIDE} pixels per side or 16 megapixels.`
      : `Image exceeds ${limit.side} pixels per side or ${Math.round(limit.pixels / 1e6)} megapixels.`);
  return { width, height };
}
