import { MAX_AUDIO_FILE_BYTES } from '../../document/src/audio-limits';
import { inspectFlac } from './flac-admission';
import { maxOggLinks, type CompressedAudioAdmission } from './compressed-audio-admission';

const crcTable = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index << 24;
  for (let bit = 0; bit < 8; bit++)
    value = (value << 1) ^ (value < 0 ? 0x04c11db7 : 0);
  return value;
});

export function isOggFlac(bytes: Uint8Array) {
  if (bytes.length < 34) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const body = 27 + bytes[26];
  return view.getUint32(0) === 0x4f676753 && body + 5 <= bytes.length &&
    bytes[body] === 0x7f && view.getUint32(body + 1) === 0x464c4143;
}

function extractFlacLink(bytes: Uint8Array, output: Uint8Array, maxPcmBytes: number) {
  const fail = (): never => { throw Error('Invalid or unsupported Ogg FLAC stream.'); };
  if (bytes.length < 79 || !isOggFlac(bytes)) fail();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const serial = view.getUint32(14, true);
  if (bytes[26] !== 1 || bytes[27] !== 51) fail();
  const firstPacket = 28;
  const headerPackets = view.getUint16(firstPacket + 7);
  if (bytes[firstPacket + 5] !== 1 || bytes[firstPacket + 6] !== 0 ||
      view.getUint32(firstPacket + 9) !== 0x664c6143 ||
      view.getUint32(firstPacket + 13) !== 34 || headerPackets > 9999) fail();
  let at = 0, page = 0, written = 0, packetStart = 0, metadataCount = 0;
  let metadataComplete = false, ended = false, completedAudio = false, finalGranule = 0n;
  while (at < bytes.length && !ended) {
    if (at + 27 > bytes.length || view.getUint32(at) !== 0x4f676753 || bytes[at + 4] !== 0) fail();
    const flags = bytes[at + 5], segments = bytes[at + 26], start = at + 27;
    const granule = view.getBigInt64(at + 6, true), body = start + segments;
    if (flags > 7 || body > bytes.length || !segments || view.getUint32(at + 14, true) !== serial ||
        view.getUint32(at + 18, true) !== page || !!(flags & 2) !== (page === 0) ||
        !!(flags & 1) !== (packetStart < written)) fail();
    let end = body;
    for (let i = start; i < body; i++) end += bytes[i];
    if (end > bytes.length) fail();
    let crc = 0;
    for (let i = at; i < end; i++) {
      const byte = i >= at + 22 && i < at + 26 ? 0 : bytes[i];
      crc = ((crc << 8) ^ crcTable[(crc >>> 24) ^ byte]) >>> 0;
    }
    if (crc !== view.getUint32(at + 22, true)) fail();
    ended = !!(flags & 4);

    if (page === 0) {
      if (segments !== 1 || bytes[start] !== 51 || granule !== 0n || ended) fail();
      output.set(bytes.subarray(body + 9, end));
      written = packetStart = 42;
    } else {
      const headerPage = !metadataComplete;
      completedAudio = false;
      let cursor = body;
      for (let i = start; i < body; i++) {
        const length = bytes[i];
        output.set(bytes.subarray(cursor, cursor + length), written);
        written += length;
        cursor += length;
        if (length === 255) continue;
        const packetBytes = written - packetStart;
        if (!metadataComplete) {
          const type = output[packetStart] & 127;
          const length = output[packetStart + 1] * 65536 + output[packetStart + 2] * 256 + output[packetStart + 3];
          if (packetBytes < 4 || length !== packetBytes - 4 || type === 0 || type === 127 ||
              (++metadataCount === 1 && type !== 4) || metadataCount > 9999) fail();
          metadataComplete = (output[packetStart] & 128) !== 0;
          if (metadataComplete && (i !== body - 1 || (headerPackets !== 0 && headerPackets !== metadataCount))) fail();
        } else {
          if (packetBytes < 2 || output[packetStart] !== 255) fail();
          completedAudio = true;
        }
        packetStart = written;
      }
      if (headerPage) {
        if (granule !== 0n || ended) fail();
      } else if (completedAudio) {
        if (granule <= finalGranule || granule > 0xfffffffffn) fail();
        finalGranule = granule;
      } else if (granule !== -1n || ended) fail();
    }
    at = end;
    page++;
  }
  if (!ended || !metadataComplete || !completedAudio || packetStart !== written) fail();
  const admission = inspectFlac(output.subarray(0, written), maxPcmBytes);
  if (BigInt(admission.sourceFrames) !== finalGranule) fail();
  return { admission, serial, consumed: at, written };
}

/** Extract version 1.0 links into one bounded native FLAC buffer with link boundaries. */
export function prepareOggFlac(bytes: Uint8Array, maxPcmBytes: number) {
  if (bytes.length < 79 || bytes.length > MAX_AUDIO_FILE_BYTES || !isOggFlac(bytes))
    throw Error('Invalid or unsupported Ogg FLAC stream.');
  const output = new Uint8Array(bytes.length);
  const links: NonNullable<CompressedAudioAdmission['oggLinks']> = [];
  const serials = new Set<number>();
  let first: ReturnType<typeof inspectFlac> | undefined;
  let channels: 1 | 2 = 1;
  let at = 0, written = 0, minFrames = 0, maxFrames = 0;
  while (at < bytes.length) {
    if (links.length === maxOggLinks) throw Error('Ogg FLAC link count exceeds the import budget.');
    const link = extractFlacLink(bytes.subarray(at), output.subarray(written), maxPcmBytes - maxFrames * channels * 4);
    if (serials.has(link.serial)) throw Error('Repeated Ogg FLAC stream serial.');
    serials.add(link.serial);
    first ??= link.admission;
    if (link.admission.channels === 2) channels = 2;
    at += link.consumed;
    written += link.written;
    minFrames += link.admission.minFrames;
    maxFrames += link.admission.maxFrames;
    links.push({ end: written, channels: link.admission.channels, minFrames: link.admission.minFrames, maxFrames: link.admission.maxFrames });
  }
  if (!first) throw Error('Incomplete Ogg FLAC stream.');
  if (maxFrames * channels * 4 > maxPcmBytes || maxFrames * channels * 2 + 44 > MAX_AUDIO_FILE_BYTES)
    throw Error('Decoded Ogg FLAC exceeds the project PCM or WAV byte budget.');
  const admission = links.length === 1 ? first : { channels, minFrames, maxFrames, oggLinks: links };
  return { admission, buffer: output.buffer.slice(0, written) };
}
