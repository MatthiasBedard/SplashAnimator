export function auFixture(channels: number[][], encoding = 4, rate = 44100, unknownSize = false, little = false, dec = false) {
  const width = [0, 1, 1, 2, 3, 4, 4, 8][encoding] ?? 1;
  const offset = 32, size = channels[0].length * channels.length * width;
  const bytes = new Uint8Array(offset + size), view = new DataView(bytes.buffer);
  bytes.set(new TextEncoder().encode(dec ? (little ? '\0ds.' : '.sd\0') : (little ? 'dns.' : '.snd')));
  view.setUint32(4, offset, little);
  view.setUint32(8, unknownSize ? 0xffffffff : size, little);
  view.setUint32(12, encoding, little);
  view.setUint32(16, rate, little);
  view.setUint32(20, channels.length, little);
  bytes.set(new TextEncoder().encode('fixture'), 24);
  let at = offset;
  for (let i = 0; i < channels[0].length; i++) {
    for (const channel of channels) {
      const sample = channel[i];
      if (encoding === 7) view.setFloat64(at, sample, little);
      else if (encoding === 6) view.setFloat32(at, sample, little);
      else if (width === 4) view.setInt32(at, sample, little);
      else if (width === 3) {
        bytes[at + (little ? 2 : 0)] = sample >> 16;
        view.setUint16(at + (little ? 0 : 1), sample & 65535, little);
      }
      else if (width === 2) view.setInt16(at, sample, little);
      else bytes[at] = sample;
      at += width;
    }
  }
  return bytes;
}
