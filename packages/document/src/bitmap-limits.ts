export const MAX_BITMAP_FILE_MIB = 10;
export const MAX_BITMAP_FILE_BYTES = MAX_BITMAP_FILE_MIB * 1024 * 1024;
// Imported files are decoded and re-encoded, so a source file may be much larger than the
// stored PNG. Larger images are scaled down to fit the stored limits.
export const MAX_BITMAP_IMPORT_MIB = 100;
export const MAX_BITMAP_IMPORT_BYTES = MAX_BITMAP_IMPORT_MIB * 1024 * 1024;
/** Declared size of a source image the decoder may open before it is scaled to fit. */
export const MAX_BITMAP_IMPORT_SIDE = 16384;
export const MAX_BITMAP_IMPORT_PIXELS = 268_435_456;

// Keep the encoded assets within the project history snapshot budget.
export const MAX_BITMAP_DATA_URL_LENGTH = 'data:image/jpeg;base64,'.length +
  Math.ceil(MAX_BITMAP_FILE_BYTES / 3) * 4;
export const MAX_PROJECT_BITMAP_DATA_URL_LENGTH = 15 * 1024 * 1024;
