import type { BitmapFormat } from '../../../packages/document/src/bitmap-format';

// Imported images are kept as the user's own file, without the metadata a camera or editor
// adds: location, camera details, comments and edit history. Color profiles stay, so the
// image looks the same. When the metadata cannot be removed safely, the caller re-encodes.

const droppedPngChunks = new Set(['eXIf', 'tEXt', 'zTXt', 'iTXt', 'tIME']);

function pngWithoutMetadata(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const kept: Uint8Array[] = [bytes.subarray(0, 8)];
  let offset = 8;
  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset);
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    const end = offset + 12 + length;
    if (end > bytes.length) return;
    // An animated PNG would lose its animation as a still bitmap, so it is re-encoded.
    if (type === 'acTL') return;
    if (!droppedPngChunks.has(type)) kept.push(bytes.subarray(offset, end));
    offset = end;
    if (type === 'IEND') return join(kept);
  }
}

/** The EXIF orientation in an APP1 segment, or undefined when it has none. */
function exifOrientation(segment: Uint8Array) {
  if (segment.length < 14 || String.fromCharCode(...segment.subarray(0, 6)) !== 'Exif\0\0') return;
  const tiff = segment.subarray(6);
  const view = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength);
  const little = tiff[0] === 0x49 && tiff[1] === 0x49;
  if (!little && !(tiff[0] === 0x4d && tiff[1] === 0x4d)) return;
  const ifd = view.getUint32(4, little);
  if (ifd + 2 > tiff.length) return;
  const count = view.getUint16(ifd, little);
  for (let i = 0; i < count; i++) {
    const entry = ifd + 2 + i * 12;
    if (entry + 12 > tiff.length) return;
    if (view.getUint16(entry, little) === 0x0112) return view.getUint16(entry + 8, little);
  }
}

function jpegWithoutMetadata(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const kept: Uint8Array[] = [bytes.subarray(0, 2)];
  let offset = 2;
  while (offset + 2 <= bytes.length) {
    if (bytes[offset] !== 0xff) return;
    const marker = bytes[offset + 1];
    if (marker === 0xff) { offset++; continue; }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      kept.push(bytes.subarray(offset, offset + 2));
      offset += 2;
      continue;
    }
    if (offset + 4 > bytes.length) return;
    const length = view.getUint16(offset + 2);
    const end = offset + 2 + length;
    if (length < 2 || end > bytes.length) return;
    if (marker === 0xda) {
      // The scan and everything after it is image data.
      kept.push(bytes.subarray(offset));
      return join(kept);
    }
    const data = bytes.subarray(offset + 4, end);
    // A rotated photo displays by its EXIF orientation, which goes with the metadata.
    if (marker === 0xe1) {
      const orientation = exifOrientation(data);
      if (orientation !== undefined && orientation !== 1) return;
    }
    if (marker !== 0xe1 && marker !== 0xed && marker !== 0xfe) kept.push(bytes.subarray(offset, end));
    offset = end;
  }
}

function webpWithoutMetadata(bytes: Uint8Array) {
  if (String.fromCharCode(...bytes.subarray(12, 16)) !== 'VP8X') return bytes;
  // EXIF or XMP chunks: the RIFF container would need rebuilding, so re-encode instead.
  return bytes[20] & 0x0c ? undefined : bytes;
}

function join(parts: Uint8Array[]) {
  const out = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

/** The imported file without its metadata, or undefined when it has to be re-encoded. */
export function bitmapWithoutMetadata(format: BitmapFormat, bytes: Uint8Array): Uint8Array | undefined {
  return format === 'png' ? pngWithoutMetadata(bytes)
    : format === 'jpeg' ? jpegWithoutMetadata(bytes)
      : webpWithoutMetadata(bytes);
}
