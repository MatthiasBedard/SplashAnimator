/** Leave the audio frames intact and omit the total and MD5 from STREAMINFO,
 * as a non-seekable FLAC encoder does. */
export function flacWithoutSampleTotal(bytes: Uint8Array) {
  const fixture = Uint8Array.from(bytes);
  const streamInfo = new DataView(fixture.buffer);
  streamInfo.setBigUint64(18, streamInfo.getBigUint64(18) & ~0xfffffffffn);
  fixture.fill(0, 26, 42);
  return fixture;
}
