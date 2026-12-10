import { id, type Asset } from '../../../packages/document/src';
import {
  MAX_BITMAP_FILE_BYTES, MAX_BITMAP_FILE_MIB, MAX_BITMAP_IMPORT_BYTES, MAX_BITMAP_IMPORT_MIB,
  MAX_BITMAP_IMPORT_PIXELS, MAX_BITMAP_IMPORT_SIDE,
} from '../../../packages/document/src/bitmap-limits';

/** The largest size within 4096 pixels per side and 16 megapixels, keeping the aspect ratio. */
export function fittedBitmapSize(width: number, height: number) {
  const scale = Math.min(1, 4096 / width, 4096 / height, Math.sqrt(16000000 / (width * height)));
  if (scale === 1) return { width, height };
  const fitted = { width: Math.max(1, Math.floor(width * scale)), height: Math.max(1, Math.floor(height * scale)) };
  while (fitted.width * fitted.height > 16000000) { fitted.width--; fitted.height = Math.max(1, Math.floor(fitted.width * height / width)); }
  return fitted;
}

/**
 * Browser codecs decode raster formats; re-encode to a bounded, script-free PNG. Images larger
 * than the stored limits are scaled down to fit them.
 */
export async function decodeBitmap(file: File, format?: 'png'): Promise<Asset> {
  if (!file.size) throw new Error('The image file is empty.');
  if (file.size > MAX_BITMAP_IMPORT_BYTES)
    throw new Error(`Image file exceeds ${MAX_BITMAP_IMPORT_MIB} MiB.`);
  bitmapDimensions(new Uint8Array(await file.arrayBuffer()), format, { side: MAX_BITMAP_IMPORT_SIDE, pixels: MAX_BITMAP_IMPORT_PIXELS });
  const image = await createImageBitmap(file);
  try {
    let { width, height } = fittedBitmapSize(image.width, image.height);
    let png: Blob | undefined;
    for (let attempt = 0; ; attempt++) {
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext('2d')!;
      context.imageSmoothingQuality = 'high';
      context.drawImage(image, 0, 0, width, height);
      png = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(result => result ? resolve(result) : reject(Error('The image could not be encoded as PNG.')), 'image/png');
      });
      canvas.width = canvas.height = 0;
      if (png.size <= MAX_BITMAP_FILE_BYTES) break;
      // A detailed photo can need more than the stored size as a PNG: shrink it until it fits.
      if (attempt === 5 || width < 64 || height < 64)
        throw new Error(`The re-encoded PNG exceeds ${MAX_BITMAP_FILE_MIB} MiB. Reduce the image dimensions and try again.`);
      const scale = Math.sqrt(MAX_BITMAP_FILE_BYTES / png.size) * 0.95;
      width = Math.max(1, Math.floor(width * scale));
      height = Math.max(1, Math.floor(height * scale));
    }
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(png);
    });
    const assetId = id();
    return {
      id: assetId,
      path: `assets/bitmaps/${assetId}.json`,
      bitmap: {
        name: file.name.slice(0, 200) || 'Bitmap',
        width,
        height,
        dataUrl,
      },
    };
  } finally {
    image.close();
  }
}

/** Check declared dimensions before invoking a browser decoder. */
export function bitmapDimensions(
  bytes: Uint8Array, format?: 'png', limit = { side: 4096, pixels: 16000000 },
): { width: number; height: number } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const text = (start: number, end: number) => String.fromCharCode(...bytes.slice(start, end));
  let width = 0,
    height = 0;
  const png = bytes.length >= 24 && [137, 80, 78, 71, 13, 10, 26, 10].every((n, i) => bytes[i] === n);
  if (format === 'png' && !png) throw new Error('The clipboard image is not a PNG.');
  if (png) {
    if (text(12, 16) !== 'IHDR') throw new Error('Invalid PNG header.');
    width = view.getUint32(16);
    height = view.getUint32(20);
  } else if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) {
    let offset = 2;
    while (offset + 4 <= bytes.length) {
      if (bytes[offset++] !== 255) break;
      while (bytes[offset] === 255) offset++;
      const marker = bytes[offset++];
      if (marker === 0xd9 || marker === 0xda) break;
      if (marker === 1 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (offset + 2 > bytes.length) break;
      const length = view.getUint16(offset);
      if (length < 2 || offset + length > bytes.length) break;
      if (
        [0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(
          marker,
        ) &&
        length >= 7
      ) {
        height = view.getUint16(offset + 3);
        width = view.getUint16(offset + 5);
        break;
      }
      offset += length;
    }
  } else if (bytes.length >= 25 && text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP') {
    const chunk = text(12, 16);
    if (chunk === 'VP8X' && bytes.length >= 30) {
      if (bytes[20] & 2) throw new Error('Animated WebP is not supported.');
      width = 1 + bytes[24] + bytes[25] * 256 + bytes[26] * 65536;
      height = 1 + bytes[27] + bytes[28] * 256 + bytes[29] * 65536;
    } else if (
      chunk === 'VP8 ' &&
      bytes.length >= 30 &&
      bytes[23] === 0x9d &&
      bytes[24] === 1 &&
      bytes[25] === 0x2a
    ) {
      width = view.getUint16(26, true) & 0x3fff;
      height = view.getUint16(28, true) & 0x3fff;
    } else if (chunk === 'VP8L' && bytes[20] === 0x2f) {
      const bits = view.getUint32(21, true);
      width = (bits & 0x3fff) + 1;
      height = ((bits >>> 14) & 0x3fff) + 1;
    }
  } else throw new Error('Only PNG, JPEG and WebP bitmap files are supported.');
  if (!width || !height) throw new Error('Invalid bitmap dimensions/header.');
  if (width > limit.side || height > limit.side || width * height > limit.pixels)
    throw new Error(limit.side === 4096
      ? 'Bitmap exceeds 4096 pixels per side or 16 megapixels.'
      : `Image exceeds ${limit.side} pixels per side or ${Math.round(limit.pixels / 1e6)} megapixels.`);
  return { width, height };
}
