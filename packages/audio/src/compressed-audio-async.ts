import { compressedImportSampleRate, maxOpusLinks, type CompressedAudioAdmission } from './compressed-audio-admission';
import type { CompressedAudioFormat } from './import-formats';
import { encodePcm16WavAsync } from './wav-encode-async';

function validOpusLinks(admission: CompressedAudioAdmission, size: number, format: CompressedAudioFormat) {
  const links = admission.opusLinks;
  if (links === undefined) return true;
  if ((format !== 'opus' && format !== 'ogg') || !Array.isArray(links) || links.length < 2 ||
      links.length > maxOpusLinks || admission.exactFrames !== admission.maxFrames) return false;
  let end = 0, frames = 0;
  for (const link of links) {
    if (!link || !Number.isSafeInteger(link.end) || link.end < end + 27 || link.end > size ||
        !Number.isSafeInteger(link.frames) || link.frames < 1 || link.frames > admission.maxFrames - frames) return false;
    end = link.end;
    frames += link.frames;
  }
  return end === size && frames === admission.exactFrames;
}

function preflight(buffer: ArrayBuffer, format: CompressedAudioFormat, maxPcmBytes: number, signal: AbortSignal) {
  signal.throwIfAborted();
  const size = buffer.byteLength;
  return new Promise<{ buffer: ArrayBuffer; admission: CompressedAudioAdmission }>((resolve, reject) => {
    let worker: Worker | undefined;
    const cleanup = () => {
      signal.removeEventListener('abort', abort);
      worker?.terminate();
    };
    const fail = (error: unknown) => { cleanup(); reject(error); };
    const abort = () => fail(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    try {
      worker = new Worker(new URL('./compressed-audio-worker.ts', import.meta.url), {
        type: 'module', name: 'Splash compressed audio preflight',
      });
      worker.onerror = event => { event.preventDefault(); fail(Error('Audio import preflight failed.')); };
      worker.onmessageerror = () => fail(Error('Unreadable audio import preflight response.'));
      worker.onmessage = event => {
        try {
          signal.throwIfAborted();
          const response = event.data, result = response?.admission as CompressedAudioAdmission | undefined;
          if (typeof response?.error === 'string') throw Error(response.error);
          if (!(response?.buffer instanceof ArrayBuffer)) throw Error('Invalid audio import preflight response.');
          const validSize = response.unwrappedFlac === true
            ? (format === 'flac' || format === 'ogg') && response.buffer.byteLength >= 42 && response.buffer.byteLength < size &&
              new DataView(response.buffer).getUint32(0) === 0x664c6143
            : response.buffer.byteLength === size;
          if (!validSize || !result || (result.channels !== 1 && result.channels !== 2) ||
              !Number.isSafeInteger(result.maxFrames) || result.maxFrames < 1 ||
              result.maxFrames * result.channels * 4 > maxPcmBytes ||
              result.maxFrames * result.channels * 2 + 44 > 64 * 1024 * 1024 ||
              (result.minFrames!==undefined&&(!Number.isSafeInteger(result.minFrames)||result.minFrames<1||result.minFrames>result.maxFrames))||
              (result.exactFrames!==undefined&&result.exactFrames!==result.maxFrames)||
              (format==='opus'&&result.exactFrames!==result.maxFrames)||
              ((format==='ogg'||format==='flac')&&result.exactFrames===undefined&&result.minFrames===undefined) ||
              (response.unwrappedFlac && result.opusLinks !== undefined) || !validOpusLinks(result, size, format))
            throw Error('Invalid audio import preflight response.');
          cleanup();
          resolve({ buffer: response.buffer, admission: result });
        } catch (error) { fail(error); }
      };
      signal.throwIfAborted();
      worker.postMessage({ buffer, format, maxPcmBytes }, [buffer]);
    } catch (error) { fail(error); }
  });
}

// Web Audio owns an asynchronous native decode. It has no cancellation API.
// Retain a single slot until it settles even if the import is already cancelled.
let nativeDecodePending = false;
async function decodeAudio(buffer: ArrayBuffer, format: CompressedAudioFormat) {
  if (nativeDecodePending) throw Error('An audio decode is still finishing. Try again shortly.');
  if (typeof OfflineAudioContext !== 'function') throw Error('This editor does not provide a compressed audio decoder.');
  nativeDecodePending = true;
  try {
    return await new OfflineAudioContext(1, 1, compressedImportSampleRate).decodeAudioData(buffer);
  } catch (cause) {
    throw Error(`The editor could not decode this ${format==='flac'?'FLAC':format === 'mp3' ? 'MP3' : format==='opus'?'Ogg Opus':'Ogg audio'} file.`, { cause });
  } finally { nativeDecodePending = false; }
}

/** A worker admits the encoded envelope before the native decoder can allocate PCM. */
export async function transcodeCompressedAudio(
  input: ArrayBuffer,
  format: CompressedAudioFormat,
  maxPcmBytes: number,
  deadline: number,
  signal: AbortSignal,
) {
  const { buffer, admission } = await preflight(input, format, maxPcmBytes, signal);
  signal.throwIfAborted();
  const checkedDecode = async (source: ArrayBuffer, min: number, max: number) => {
    signal.throwIfAborted();
    if (deadline <= Date.now()) throw Error('Audio import timed out.');
    const audio = await decodeAudio(source, format);
    signal.throwIfAborted();
    if (audio.numberOfChannels !== admission.channels || audio.sampleRate !== compressedImportSampleRate ||
        !Number.isSafeInteger(audio.length) || audio.length < min || audio.length > max)
      throw Error('Decoded audio does not match the admitted channel count or sample range.');
    return audio;
  };
  const sampleRate = compressedImportSampleRate;
  let channels: Float32Array[];
  if (admission.opusLinks) {
    channels = Array.from({ length: admission.channels }, () => new Float32Array(admission.maxFrames));
    let start = 0, offset = 0;
    for (const link of admission.opusLinks) {
      const audio = await checkedDecode(buffer.slice(start, link.end), link.frames, link.frames);
      for (const [channel, output] of channels.entries()) output.set(audio.getChannelData(channel), offset);
      start = link.end;
      offset += link.frames;
    }
  } else {
    const audio = await checkedDecode(buffer, admission.exactFrames ?? admission.minFrames ?? 1, admission.maxFrames);
    channels = Array.from({ length: admission.channels }, (_, index) => audio.getChannelData(index));
  }
  const timeoutMs = deadline - Date.now();
  if (timeoutMs < 1) throw Error('Audio import timed out.');
  const wav = await encodePcm16WavAsync(channels, sampleRate, { signal, timeoutMs, clampDecoded: true });
  return { payload: new Blob([new Uint8Array(wav)], { type: 'audio/wav' }), sampleRate, channels: admission.channels, frames: channels[0].length };
}
