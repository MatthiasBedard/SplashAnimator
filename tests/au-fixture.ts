export function auFixture(channels: number[][], encoding = 4, rate = 44100, unknownSize = false) {
  const width = [0, 1, 1, 2, 3, 4, 4, 8][encoding] ?? 1;
  const offset = 32, size = channels[0].length * channels.length * width;
  const bytes = new Uint8Array(offset + size), view = new DataView(bytes.buffer);
  view.setUint32(0, 0x2e736e64);
  view.setUint32(4, offset);
  view.setUint32(8, unknownSize ? 0xffffffff : size);
  view.setUint32(12, encoding);
  view.setUint32(16, rate);
  view.setUint32(20, channels.length);
  bytes.set(new TextEncoder().encode('fixture'), 24);
  let at = offset;
  for (let i = 0; i < channels[0].length; i++) {
    for (const channel of channels) {
      const sample = channel[i];
      if (encoding === 7) view.setFloat64(at, sample);
      else if (encoding === 6) view.setFloat32(at, sample);
      else if (width === 4) view.setInt32(at, sample);
      else if (width === 3) { bytes[at] = sample >> 16; view.setUint16(at + 1, sample & 65535); }
      else if (width === 2) view.setInt16(at, sample);
      else bytes[at] = sample;
      at += width;
    }
  }
  return bytes;
}
