/** Build a Sound Designer II recording with both Macintosh forks in AppleSingle. */
export function soundDesignerFixture(
  channels: number[][], bits: 8 | 16 | 24 | 32, rate = 44100, version: 1 | 2 = 2,
  order: 'standard' | 'swapped' = 'standard',
) {
  const width = bits / 8;
  const sampleFields = [String(width), rate.toFixed(6)];
  if (order === 'swapped') sampleFields.reverse();
  const strings = [...sampleFields, String(channels.length)];
  const dataLength = strings.reduce((total, field) => total + 5 + field.length, 0);
  const resourceData = 256, resourceMap = resourceData + dataLength, mapLength = 74;
  const resource = new Uint8Array(resourceMap + mapLength), header = new DataView(resource.buffer);
  for (const [index, value] of [resourceData, resourceMap, dataLength, mapLength].entries())
    header.setUint32(index * 4, value);
  resource.set(resource.subarray(0, 16), resourceMap);
  header.setUint16(resourceMap + 24, 28);
  header.setUint16(resourceMap + 26, mapLength);
  const types = resourceMap + 28;
  resource.set(new TextEncoder().encode('STR '), types + 2);
  header.setUint16(types + 6, 2);
  header.setUint16(types + 8, 10);
  let fieldAt = resourceData;
  for (const [index, value] of strings.entries()) {
    const ref = types + 10 + index * 12;
    header.setUint16(ref, 1000 + index);
    header.setUint16(ref + 2, 0xffff);
    header.setUint32(ref + 4, fieldAt - resourceData);
    header.setUint32(fieldAt, value.length + 1);
    resource[fieldAt + 4] = value.length;
    resource.set(new TextEncoder().encode(value), fieldAt + 5);
    fieldAt += 5 + value.length;
  }
  const start = 50 + resource.length, dataSize = channels[0].length * channels.length * width;
  const bytes = new Uint8Array(start + dataSize), view = new DataView(bytes.buffer);
  view.setUint32(0, 0x00051600);
  view.setUint32(4, version * 65536);
  if (version === 1) bytes.set(new TextEncoder().encode('Macintosh'.padEnd(16)), 8);
  view.setUint16(24, 2);
  view.setUint32(26, 2);
  view.setUint32(30, 50);
  view.setUint32(34, resource.length);
  view.setUint32(38, 1);
  view.setUint32(42, start);
  view.setUint32(46, dataSize);
  bytes.set(resource, 50);
  let at = start;
  for (let frame = 0; frame < channels[0].length; frame++) {
    for (const channel of channels) {
      for (let position = width - 1; position >= 0; position--)
        bytes[at++] = channel[frame] >>> (position * 8);
    }
  }
  return bytes;
}

export function refreshMacBinaryFixtureChecksum(bytes: Uint8Array) {
  let crc = 0;
  for (const byte of bytes.subarray(0, 124)) {
    let x = (crc >>> 8) ^ byte;
    x ^= x >>> 4;
    crc = ((crc << 8) ^ (x << 12) ^ (x << 5) ^ x) & 0xffff;
  }
  new DataView(bytes.buffer, bytes.byteOffset).setUint16(124, crc);
}

export function splitSoundDesignerFixture(source: Uint8Array) {
  const original = new DataView(source.buffer, source.byteOffset);
  const resourceLength = original.getUint32(34), resourceOffset = original.getUint32(30);
  const dataOffset = original.getUint32(42), dataLength = original.getUint32(46);
  return { data: source.slice(dataOffset, dataOffset + dataLength), resource: source.slice(resourceOffset, resourceOffset + resourceLength) };
}

export function appleDoubleSoundDesignerFixture(source: Uint8Array) {
  const { data, resource } = splitSoundDesignerFixture(source);
  const companion = new Uint8Array(82 + resource.length), header = new DataView(companion.buffer);
  companion.set(source.subarray(0, 26));
  header.setUint32(0, 0x00051607);
  header.setUint32(26, 9);
  header.setUint32(30, 50);
  header.setUint32(34, 32);
  header.setUint32(38, 2);
  header.setUint32(42, 82);
  header.setUint32(46, resource.length);
  companion.set(new TextEncoder().encode('Sd2fSd2a'), 50);
  companion.set(resource, 82);
  return { data, companion };
}

/** Repackage the two fixture forks with independent MacBinary header fields and padding. */
export function macBinarySoundDesignerFixture(source: Uint8Array, version: 0 | 129 | 130, secondary = false) {
  const header = new DataView(source.buffer, source.byteOffset);
  const resource = source.subarray(header.getUint32(30), header.getUint32(30) + header.getUint32(34));
  const pcm = source.subarray(header.getUint32(42), header.getUint32(42) + header.getUint32(46));
  const start = secondary ? 256 : 128, resourceAt = start + Math.ceil(pcm.length / 128) * 128;
  const commentAt = resourceAt + Math.ceil(resource.length / 128) * 128;
  const bytes = new Uint8Array(commentAt + (secondary ? 128 : 0)), view = new DataView(bytes.buffer);
  const ascii = (at: number, value: string) => bytes.set(new TextEncoder().encode(value), at);
  view.setUint8(1, 'Legacy.sd2'.length);
  ascii(2, 'Legacy.sd2');
  ascii(65, 'Sd2fSd2a');
  view.setUint32(83, pcm.length);
  view.setUint32(87, resource.length);
  if (version === 130) ascii(102, 'mBIN');
  view.setUint8(122, version);
  if (version) view.setUint8(123, 129);
  if (secondary) {
    view.setUint16(120, 13);
    ascii(128, 'Extra header!');
    view.setUint16(99, 4);
    ascii(commentAt, 'Note');
  }
  if (version) refreshMacBinaryFixtureChecksum(bytes);
  bytes.set(pcm, start);
  bytes.set(resource, resourceAt);
  return bytes;
}
