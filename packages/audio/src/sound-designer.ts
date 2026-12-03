import { MAX_AUDIO_FILE_BYTES, MAX_AUDIO_PCM_BYTES } from '../../document/src/audio-limits';
import type { WavDecodeOptions } from './wav';
import { isSoundDesignerSidecar } from './import-formats';

type Fork = { offset: number; end: number };
const macBinarySignature = 0x6d42494e; // 'mBIN'
const soundDesignerType = 0x53643266; // 'Sd2f'
const appleSingleMagic = 0x00051600;
const appleDoubleMagic = 0x00051607;
const paddedBlock = (length: number) => Math.ceil(length / 128) * 128;

function appleForkEntries(view: DataView, maxEntries: number, magic: number, fileSize = view.byteLength) {
  const kind = magic === appleDoubleMagic ? 'AppleDouble' : 'AppleSingle';
  const version = view.byteLength >= 26 ? view.getUint32(4) : 0;
  if ((version !== 0x00010000 && version !== 0x00020000) || view.getUint32(0) !== magic)
    throw Error(magic === appleDoubleMagic ? 'Choose a valid AppleDouble v1/v2 resource fork companion.' :
      'Sound Designer II requires an AppleSingle v1/v2 or MacBinary I/II/III file containing both Macintosh forks, or a separate resource fork companion.');
  // The v1 home file system field and v2 filler have the same width.
  const count = view.getUint16(24);
  const headerEnd = 26 + count * 12;
  if (count > maxEntries || headerEnd > view.byteLength) throw Error(`Invalid Sound Designer II ${kind} directory.`);
  const entries = new Map<number, Fork>();
  for (let at = 26; at < headerEnd; at += 12) {
    const id = view.getUint32(at), offset = view.getUint32(at + 4), size = view.getUint32(at + 8);
    const end = offset + size;
    if (!id || entries.has(id) || (size > 0 && offset < headerEnd) || end > fileSize)
      throw Error(`Invalid Sound Designer II ${kind} entry bounds.`);
    entries.set(id, { offset, end });
  }
  const occupied = [...entries.values()].filter(fork => fork.end > fork.offset).sort((a, b) => a.offset - b.offset);
  if (occupied.some((fork, index) => index > 0 && fork.offset < occupied[index - 1].end))
    throw Error(`Overlapping Sound Designer II ${kind} entries.`);
  return entries;
}

function appleSingleForks(view: DataView, maxEntries: number) {
  const entries = appleForkEntries(view, maxEntries, appleSingleMagic);
  const pcm = entries.get(1), resource = entries.get(2);
  if (!pcm || pcm.end === pcm.offset || !resource || resource.end === resource.offset)
    throw Error('Sound Designer II requires both the audio data fork and the resource fork.');
  return { pcm, resource };
}

/** Pair raw SD2 audio with a selected resource fork for the existing worker importer. */
export async function pairSoundDesignerForks(data: File, companion: File, signal?: AbortSignal, requireAppleDouble = false): Promise<File> {
  signal?.throwIfAborted();
  const header = new DataView(new ArrayBuffer(50));
  const maxEntries = 10000;
  if (!data.size || data.size + companion.size + header.byteLength > MAX_AUDIO_FILE_BYTES)
    throw Error(`Sound Designer II forks must fit within the ${MAX_AUDIO_FILE_BYTES / (1024 * 1024)} MiB import limit.`);
  const directory = new DataView(await companion.slice(0, 26 + maxEntries * 12).arrayBuffer());
  signal?.throwIfAborted();
  if (directory.byteLength < 16) throw Error('Invalid Sound Designer II resource fork companion.');
  const magic = directory.getUint32(0);
  let resource: Blob = companion;
  if (magic === appleDoubleMagic) {
    const entries = appleForkEntries(directory, maxEntries, appleDoubleMagic, companion.size);
    const entry = entries.get(2);
    if (entries.has(1) || !entry || entry.offset === entry.end)
      throw Error('The AppleDouble companion must contain a resource fork with the audio data in a separate file.');
    resource = companion.slice(entry.offset, entry.end);
  } else if (requireAppleDouble) {
    throw Error('The Sound Designer II sidecar is not a valid AppleDouble companion.');
  } else if (magic === appleSingleMagic) {
    throw Error('Select the AppleSingle recording as the audio file, or choose an AppleDouble or raw resource fork companion.');
  }
  header.setUint32(0, appleSingleMagic);
  header.setUint32(4, 0x00020000);
  header.setUint16(24, 2);
  header.setUint32(26, 1);
  header.setUint32(30, header.byteLength);
  header.setUint32(34, data.size);
  header.setUint32(38, 2);
  header.setUint32(42, header.byteLength + data.size);
  header.setUint32(46, resource.size);
  return new File([header.buffer, data, resource], data.name, { type: data.type });
}

/** Preserve source order and attach each selected AppleDouble file to its named recording. */
export async function pairSelectedSoundDesignerForks(files: readonly File[], signal?: AbortSignal) {
  signal?.throwIfAborted();
  const sources = files.filter(file => !isSoundDesignerSidecar(file.name));
  const transferName = (name: string) => name.normalize('NFC').toLowerCase();
  function indexNames(key: (name: string) => string) {
    const index = new Map<string, File | undefined>();
    for (const source of sources) {
      const name = key(source.name);
      index.set(name, index.has(name) ? undefined : source);
    }
    return index;
  }
  const byName = indexNames(name => name);
  const byTransferName = indexNames(transferName);
  const companions = new Map<File, File>();
  for (const companion of files) {
    if (!isSoundDesignerSidecar(companion.name)) continue;
    const name = companion.name.slice(2);
    const source = byName.has(name) ? byName.get(name) : byTransferName.get(transferName(name));
    if (!source || companions.has(source))
      throw Error(`Select one ${name} recording with one ${companion.name} resource fork.`);
    companions.set(source, companion);
  }
  const paired: File[] = [];
  for (const source of sources) {
    const companion = companions.get(source);
    paired.push(companion ? await pairSoundDesignerForks(source, companion, signal, true) : source);
  }
  return paired;
}

function macBinaryForks(view: DataView) {
  const version = view.getUint8(122), minimum = view.getUint8(123), nameLength = view.getUint8(1);
  if (view.getUint8(0) || view.getUint8(74) || view.getUint8(82) || nameLength < 1 || nameLength > 63)
    throw Error('Invalid Sound Designer II MacBinary header.');
  if (version === 0) {
    // MacBinary I reserves this range. A later header with a cleared version
    // must still be rejected if any of its extension fields remain present.
    for (let at = 101; at < 126; at++) {
      if (view.getUint8(at)) throw Error('Invalid Sound Designer II MacBinary header.');
    }
  } else {
    if ((version !== 129 && version !== 130) || minimum < 129 || minimum > version ||
        (version === 130) !== (view.getUint32(102) === macBinarySignature))
      throw Error('Invalid Sound Designer II MacBinary header.');
    // MacBinary II/III use CRC-16/XMODEM over the bytes before the checksum.
    let crc = 0;
    for (let at = 0; at < 124; at++) {
      crc ^= view.getUint8(at) << 8;
      for (let bit = 0; bit < 8; bit++) crc = ((crc << 1) ^ (crc & 0x8000 ? 0x1021 : 0)) & 0xffff;
    }
    if (view.getUint16(124) !== crc) throw Error('Sound Designer II MacBinary header checksum does not match.');
  }
  if (view.getUint32(65) !== soundDesignerType) throw Error('MacBinary file does not contain a Sound Designer II recording.');

  const dataSize = view.getUint32(83), resourceSize = view.getUint32(87);
  if (!dataSize || !resourceSize) throw Error('Sound Designer II requires both the audio data fork and the resource fork.');
  const dataOffset = 128 + paddedBlock(view.getUint16(120));
  const resourceOffset = dataOffset + paddedBlock(dataSize);
  const resourceEnd = resourceOffset + resourceSize;
  const commentSize = view.getUint16(99);
  const end = commentSize ? paddedBlock(resourceEnd) + commentSize : resourceEnd;
  if (end > view.byteLength || view.byteLength > paddedBlock(end))
    throw Error('Invalid Sound Designer II MacBinary fork or comment bounds.');
  return { pcm: { offset: dataOffset, end: dataOffset + dataSize }, resource: { offset: resourceOffset, end: resourceEnd } };
}

function soundDesignerMetadata(view: DataView, maxEntries: number) {
  const invalid = () => Error('Invalid Sound Designer II resource map.');
  if (view.byteLength < 16) throw invalid();
  const data = view.getUint32(0), map = view.getUint32(4);
  const dataEnd = data + view.getUint32(8), mapEnd = map + view.getUint32(12);
  if (data < 16 || map < 16 || dataEnd > view.byteLength || mapEnd > view.byteLength ||
      mapEnd - map < 28 || (map < dataEnd && data < mapEnd)) throw invalid();
  const types = map + view.getUint16(map + 24);
  if (types < map + 28 || types + 2 > mapEnd) throw invalid();
  const typeCount = view.getUint16(types) + 1;
  const refsStart = types + 2 + typeCount * 8;
  if (typeCount > maxEntries || refsStart > mapEnd) throw invalid();
  const fields = new Map<number, number>();
  let foundStrings = false;
  for (let type = types + 2; type < refsStart; type += 8) {
    if (view.getUint32(type) !== 0x53545220) continue; // 'STR '
    const count = view.getUint16(type + 4) + 1;
    const first = types + view.getUint16(type + 6), last = first + count * 12;
    if (foundStrings || count > maxEntries || first < refsStart || last > mapEnd) throw invalid();
    foundStrings = true;
    for (let ref = first; ref < last; ref += 12) {
      const id = view.getUint16(ref);
      if (id < 1000 || id > 1002) continue;
      const start = data + (view.getUint32(ref + 4) & 0xffffff);
      if (fields.has(id) || start + 5 > dataEnd) throw invalid();
      const size = view.getUint32(start), length = view.getUint8(start + 4);
      if (size !== length + 1 || start + 4 + size > dataEnd) throw invalid();
      const value = String.fromCharCode(...new Uint8Array(view.buffer, view.byteOffset + start + 5, length));
      if (!/^\d{1,6}(?:\.0+)?$/.test(value)) throw Error('Invalid Sound Designer II audio metadata.');
      fields.set(id, Number(value));
    }
  }
  let width = fields.get(1000), sampleRate = fields.get(1001);
  const count = fields.get(1002);
  if (width === undefined || sampleRate === undefined || count === undefined)
    throw Error('Sound Designer II resource fork is missing audio metadata.');
  // Some legacy recordings store the width and sample rate under each other's resource IDs.
  if (width >= 8000 && width <= 192000 && sampleRate >= 1 && sampleRate <= 4)
    [width, sampleRate] = [sampleRate, width];
  if (width < 1 || width > 4 || sampleRate < 8000 || sampleRate > 192000 || (count !== 1 && count !== 2))
    throw Error('Sound Designer II requires mono or stereo PCM8/16/24/32 at 8000–192000 Hz.');
  return { width, sampleRate, count };
}

/** Read Sound Designer II PCM from a transfer wrapper carrying both original forks. */
export function decodeSoundDesignerII(bytes: Uint8Array, options: WavDecodeOptions = {}) {
  const { maxInputBytes = MAX_AUDIO_FILE_BYTES, maxPcmBytes = MAX_AUDIO_PCM_BYTES, maxChunks = 10000 } = options;
  for (const [value, limit] of [[maxInputBytes, MAX_AUDIO_FILE_BYTES], [maxPcmBytes, MAX_AUDIO_PCM_BYTES], [maxChunks, 10000]])
    if (!Number.isSafeInteger(value) || value < 1 || value > limit) throw Error('Invalid Sound Designer II decode budget.');
  if (!(bytes instanceof Uint8Array) || bytes.length > maxInputBytes) throw Error('Invalid or oversized Sound Designer II input.');
  try { Object.getOwnPropertyDescriptor(ArrayBuffer.prototype, 'byteLength')!.get!.call(bytes.buffer); }
  catch { throw Error('Sound Designer II input must use a nonshared buffer.'); }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const macBinary = view.byteLength >= 128 &&
    (view.getUint32(65) === soundDesignerType || view.getUint32(102) === macBinarySignature);
  const { pcm, resource } = macBinary && view.getUint32(0) !== appleSingleMagic
    ? macBinaryForks(view) : appleSingleForks(view, maxChunks);
  const resourceView = new DataView(view.buffer, view.byteOffset + resource.offset, resource.end - resource.offset);
  const { width, sampleRate, count } = soundDesignerMetadata(resourceView, maxChunks);
  const frames = (pcm.end - pcm.offset) / (count * width);
  if (!Number.isSafeInteger(frames) || frames < 1) throw Error('Sound Designer II audio data is not frame-aligned.');
  if (frames * count * 4 > maxPcmBytes) throw Error('Sound Designer II decoded PCM exceeds the byte budget.');
  const channels = Array.from({ length: count }, () => new Float32Array(frames));
  let at = pcm.offset;
  for (let frame = 0; frame < frames; frame++) {
    for (const channel of channels) {
      const sample = width === 1 ? view.getInt8(at) * 256 : width === 2 ? view.getInt16(at) :
        width === 3 ? (view.getInt8(at) * 65536 + view.getUint16(at + 1)) / 256 : view.getInt32(at) / 65536;
      channel[frame] = Math.min(32767, Math.round(sample)) / 32768 || 0;
      at += width;
    }
  }
  return { frames, sampleRate, channels };
}
