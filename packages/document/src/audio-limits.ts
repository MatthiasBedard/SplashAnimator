/** Maximum source file and stored WAV size, including headers. */
export const MAX_AUDIO_FILE_BYTES = 256 * 1024 * 1024;

/** In-memory Float32 PCM always uses twice the bytes of the stored PCM16 samples. */
export const MAX_AUDIO_PCM_BYTES = 2 * MAX_AUDIO_FILE_BYTES;

/** Volume envelope points per clip and channel; the timeline lanes draw these. */
export const MAX_AUDIO_ENVELOPE_POINTS = 32;
