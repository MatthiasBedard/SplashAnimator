import { MAX_AUDIO_FILE_BYTES, MAX_AUDIO_PCM_BYTES } from '../../document/src/audio-limits';
import { decodeALaw, decodeMuLaw } from './g711';
import type { WavDecodeOptions } from './wav';

const sampleWidths: Readonly<Record<number, number>> = { 1: 1, 2: 1, 3: 2, 4: 3, 5: 4, 6: 4, 7: 8, 27: 1 };
const pcm16 = (value: number) => Math.min(32767, Math.max(-32768, Math.round(value))) || 0;

function readSample(view: DataView, at: number, encoding: number, little: boolean) {
  switch (encoding) {
    case 1: return decodeMuLaw(view.getUint8(at));
    case 27: return decodeALaw(view.getUint8(at));
    case 2: return view.getInt8(at) * 256;
    case 3: return view.getInt16(at, little);
    case 4: {
      const high = view.getInt8(at + (little ? 2 : 0));
      const low = view.getUint16(at + (little ? 0 : 1), little);
      return pcm16((high * 65536 + low) / 256);
    }
    case 5: return pcm16(view.getInt32(at, little) / 65536);
    default: {
      const value = encoding === 6 ? view.getFloat32(at, little) : view.getFloat64(at, little);
      if (!Number.isFinite(value) || Math.abs(value) > 1)
        throw new Error('Float AU samples must be finite and within -1 to 1.');
      return pcm16(value * 32768);
    }
  }
}

/** Decode Sun/NeXT and DEC AU samples for project PCM16 import. */
export function decodePcmAu(bytes: Uint8Array, options: WavDecodeOptions = {}) {
  const { maxInputBytes = MAX_AUDIO_FILE_BYTES, maxPcmBytes = MAX_AUDIO_PCM_BYTES } = options;
  for (const [value, limit] of [[maxInputBytes, MAX_AUDIO_FILE_BYTES], [maxPcmBytes, MAX_AUDIO_PCM_BYTES]])
    if (!Number.isSafeInteger(value) || value < 1 || value > limit) throw new Error('Invalid AU decode budget.');
  if (!(bytes instanceof Uint8Array) || bytes.length < 24 || bytes.length > maxInputBytes)
    throw new Error('Invalid or oversized AU input.');
  try { Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, 'byteLength')!.get!.call(bytes.buffer); }
  catch { throw new Error('AU input must use a nonshared buffer.'); }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = view.getUint32(0);
  // DEC uses a different signature and, like Sun/NeXT, has a byte-swapped variant.
  const little = magic === 0x646e732e || magic === 0x0064732e;
  if (!little && magic !== 0x2e736e64 && magic !== 0x2e736400)
    throw new Error('Expected a Sun/NeXT or DEC AU header.');
  const offset = view.getUint32(4, little), declaredSize = view.getUint32(8, little), encoding = view.getUint32(12, little);
  const sampleRate = view.getUint32(16, little), count = view.getUint32(20, little), width = sampleWidths[encoding];
  if (!width) throw new Error('Unsupported AU encoding. Use integer PCM, normalized float, or G.711 A-law/μ-law.');
  if ((count !== 1 && count !== 2) || sampleRate < 8000 || sampleRate > 192000)
    throw new Error('AU requires mono or stereo samples at 8000–192000 Hz.');
  const dataSize = bytes.length - offset, frameBytes = count * width;
  if (offset < 24 || dataSize <= 0 || (declaredSize !== 0xffffffff && declaredSize !== dataSize) || dataSize % frameBytes)
    throw new Error('Invalid AU audio data offset, size or sample alignment.');
  const frames = dataSize / frameBytes;
  if (frames * count * 4 > maxPcmBytes) throw new Error('AU decoded PCM exceeds the byte budget.');
  const channels = Array.from({ length: count }, () => new Float32Array(frames));
  let at = offset;
  for (let frame = 0; frame < frames; frame++) {
    for (const channel of channels) {
      channel[frame] = readSample(view, at, encoding, little) / 32768;
      at += width;
    }
  }
  return { frames, sampleRate, channels };
}
