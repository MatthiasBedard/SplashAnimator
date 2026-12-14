/** The longest side of a stored image: room for a wide panning background. */
export const MAX_BITMAP_SIDE = 8192;
/** The most pixels one stored image may have: 16 megapixels, a 4096 × 4096 image. */
export const MAX_BITMAP_PIXELS = 16000000;
// Images are saved as their own files and held once per session, outside Undo history, so
// one image may be as large as a 4096 × 4096 PNG can be.
export const MAX_BITMAP_FILE_MIB = 64;
export const MAX_BITMAP_FILE_BYTES = MAX_BITMAP_FILE_MIB * 1024 * 1024;
// A source file larger than the stored limits is scaled down to fit them.
export const MAX_BITMAP_IMPORT_MIB = 256;
export const MAX_BITMAP_IMPORT_BYTES = MAX_BITMAP_IMPORT_MIB * 1024 * 1024;
/** Declared size of a source image the decoder may open before it is scaled to fit. */
export const MAX_BITMAP_IMPORT_SIDE = 16384;
export const MAX_BITMAP_IMPORT_PIXELS = 268_435_456;

// The same limits for an image carried inline as a data: URL (exports, recovery).
export const MAX_BITMAP_DATA_URL_LENGTH = 'data:image/jpeg;base64,'.length +
  Math.ceil(MAX_BITMAP_FILE_BYTES / 3) * 4;
/** All of a project's images together, counted as data: URL text. */
export const MAX_PROJECT_BITMAP_DATA_URL_LENGTH = 512 * 1024 * 1024;
