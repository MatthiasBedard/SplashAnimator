import { inspectCompressedAudio } from './compressed-audio-admission';
import { isOggFlac, prepareOggFlac } from './ogg-flac';
import type { CompressedAudioFormat } from './import-formats';

self.onmessage = event => {
  self.onmessage = null;
  try {
    const { buffer, format, maxPcmBytes } = event.data as {
      buffer: ArrayBuffer; format: CompressedAudioFormat; maxPcmBytes: number;
    };
    const bytes = new Uint8Array(buffer);
    const unwrappedFlac = (format === 'ogg' || format === 'flac') && isOggFlac(bytes);
    const prepared = unwrappedFlac ? prepareOggFlac(bytes, maxPcmBytes) : {
      admission: inspectCompressedAudio(bytes, format, maxPcmBytes), buffer,
    };
    self.postMessage({ ...prepared, unwrappedFlac }, { transfer: [prepared.buffer] });
  } catch (error) { self.postMessage({ error: String(error).slice(0, 2000) }); }
};
