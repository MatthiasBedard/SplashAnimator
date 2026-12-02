export function withOggSerial(source: Uint8Array, serial: number, opusOutputGain?: number) {
  const bytes = source.slice();
  const view = new DataView(bytes.buffer);
  if (opusOutputGain !== undefined) view.setInt16(28 + 16, opusOutputGain, true);
  for (let at = 0; at < bytes.length;) {
    const body = at + 27 + bytes[at + 26];
    const end = body + bytes.subarray(at + 27, body).reduce((total, size) => total + size, 0);
    view.setUint32(at + 14, serial, true);
    view.setUint32(at + 22, 0, true);
    let crc = 0;
    for (const byte of bytes.subarray(at, end)) {
      crc ^= byte << 24;
      for (let bit = 0; bit < 8; bit++) crc = (crc << 1) ^ (crc < 0 ? 0x04c11db7 : 0);
    }
    view.setUint32(at + 22, crc, true);
    at = end;
  }
  return bytes;
}
