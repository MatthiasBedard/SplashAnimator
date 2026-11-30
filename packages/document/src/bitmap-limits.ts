export const MAX_BITMAP_FILE_MIB = 10;
export const MAX_BITMAP_FILE_BYTES = MAX_BITMAP_FILE_MIB * 1024 * 1024;

// Keep the encoded assets within the project history snapshot budget.
export const MAX_BITMAP_DATA_URL_LENGTH = 'data:image/png;base64,'.length +
  Math.ceil(MAX_BITMAP_FILE_BYTES / 3) * 4;
export const MAX_PROJECT_BITMAP_DATA_URL_LENGTH = 15 * 1024 * 1024;
