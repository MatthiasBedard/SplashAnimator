import { decodeALaw, decodeMuLaw } from './g711';
import type { WavDecodeOptions } from './wav';

const sampleWidths: Readonly<Record<number, number>> = { 1: 1, 2: 1, 3: 2, 4: 3, 5: 4, 6: 4, 7: 8, 27: 1 };
const pcm16 = (value: number) => Math.min(32767, Math.max(-32768, Math.round(value))) || 0;

function readSample(view: DataView, at: number, encoding: number) {
  switch (encoding) {
    case 1: return decodeMuLaw(view.getUint8(at));
    case 27: return decodeALaw(view.getUint8(at));
    case 2: return view.getInt8(at) * 256;
    case 3: return view.getInt16(at);
    case 4: return pcm16((view.getInt8(at) * 65536 + view.getUint16(at + 1)) / 256);
    case 5: return pcm16(view.getInt32(at) / 65536);
    default: {
      const value = encoding === 6 ? view.getFloat32(at) : view.getFloat64(at);
      if (!Number.isFinite(value) || Math.abs(value) > 1)
        throw new Error('Float AU samples must be finite and within -1 to 1.');
      return pcm16(value * 32768);
    }
  }
}

/** Decode big-endian Sun AU samples for project PCM16 import. */
export function decodePcmAu(bytes: Uint8Array, options: WavDecodeOptions = {}) {
  const { maxInputBytes = 64 * 1024 * 1024, maxPcmBytes = 128 * 1024 * 1024 } = options;
  for (const [value, limit] of [[maxInputBytes, 64 * 1024 * 1024], [maxPcmBytes, 128 * 1024 * 1024]])
    if (!Number.isSafeInteger(value) || value < 1 || value > limit) throw new Error('Invalid AU decode budget.');
  if (!(bytes instanceof Uint8Array) || bytes.length < 24 || bytes.length > maxInputBytes)
    throw new Error('Invalid or oversized AU input.');
  try { Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, 'byteLength')!.get!.call(bytes.buffer); }
  catch { throw new Error('AU input must use a nonshared buffer.'); }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0) !== 0x2e736e64) throw new Error('Expected a Sun AU .snd header.');
  const offset = view.getUint32(4), declaredSize = view.getUint32(8), encoding = view.getUint32(12);
  const sampleRate = view.getUint32(16), count = view.getUint32(20), width = sampleWidths[encoding];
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
      channel[frame] = readSample(view, at, encoding) / 32768;
      at += width;
    }
  }
  return { frames, sampleRate, channels };
}
