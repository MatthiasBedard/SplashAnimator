// Bitmap assets keep the image file the user imported, as PNG, JPEG or WebP. Code that needs
// a particular format converts the image when it needs it.
export const BITMAP_FORMATS = ['png', 'jpeg', 'webp'] as const;
export type BitmapFormat = (typeof BITMAP_FORMATS)[number];

const extensions: Record<BitmapFormat, string> = { png: 'png', jpeg: 'jpg', webp: 'webp' };
const payload = /^data:image\/(png|jpeg|webp);base64,/;

/** The image format of a bitmap data URL, or undefined when it is not one. */
export function bitmapDataUrlFormat(dataUrl: string): BitmapFormat | undefined {
  return payload.exec(dataUrl)?.[1] as BitmapFormat | undefined;
}

export function bitmapMimeType(format: BitmapFormat) {
  return `image/${format}`;
}

export function bitmapFileExtension(format: BitmapFormat) {
  return extensions[format];
}

/** The bytes of a bitmap data URL, and its format. */
export function bitmapDataUrlBytes(dataUrl: string): { format: BitmapFormat; bytes: Uint8Array<ArrayBuffer> } {
  const format = bitmapDataUrlFormat(dataUrl);
  if (!format) throw Error('The bitmap is not a PNG, JPEG or WebP image.');
  const text = atob(dataUrl.slice(dataUrl.indexOf(',') + 1));
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  return { format, bytes };
}

/** Which format the file's leading bytes identify. */
export function sniffBitmapFormat(bytes: Uint8Array): BitmapFormat | undefined {
  if (bytes.length >= 8 && [137, 80, 78, 71, 13, 10, 26, 10].every((n, i) => bytes[i] === n)) return 'png';
  if (bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'jpeg';
  if (bytes.length >= 12 && String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF' &&
      String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP') return 'webp';
}

/**
 * Width and height declared in a PNG, JPEG or WebP header, read before a browser decoder sees
 * the file. A JPEG needs its bytes up to the frame header; PNG and WebP need their first 30.
 */
export function bitmapHeaderSize(bytes: Uint8Array): { format: BitmapFormat; width: number; height: number } | undefined {
  const format = sniffBitmapFormat(bytes);
  if (!format) return;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const text = (start: number, end: number) => String.fromCharCode(...bytes.subarray(start, end));
  let width = 0, height = 0;
  if (format === 'png') {
    if (bytes.length < 24 || text(12, 16) !== 'IHDR') return;
    width = view.getUint32(16);
    height = view.getUint32(20);
  } else if (format === 'jpeg') {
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
      if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker) && length >= 7) {
        height = view.getUint16(offset + 3);
        width = view.getUint16(offset + 5);
        break;
      }
      offset += length;
    }
  } else if (bytes.length >= 30) {
    const chunk = text(12, 16);
    if (chunk === 'VP8X') {
      width = 1 + bytes[24] + bytes[25] * 256 + bytes[26] * 65536;
      height = 1 + bytes[27] + bytes[28] * 256 + bytes[29] * 65536;
    } else if (chunk === 'VP8 ' && bytes[23] === 0x9d && bytes[24] === 1 && bytes[25] === 0x2a) {
      width = view.getUint16(26, true) & 0x3fff;
      height = view.getUint16(28, true) & 0x3fff;
    } else if (chunk === 'VP8L' && bytes[20] === 0x2f) {
      const bits = view.getUint32(21, true);
      width = (bits & 0x3fff) + 1;
      height = ((bits >>> 14) & 0x3fff) + 1;
    }
  }
  if (!width || !height) return;
  return { format, width, height };
}
