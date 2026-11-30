export function decodeALaw(byte: number) {
  const code = byte ^ 0x55;
  const segment = (code >> 4) & 7;
  const mantissa = (code & 15) * 16;
  const magnitude = segment === 0 ? mantissa + 8 : (mantissa + 264) << (segment - 1);
  return code & 128 ? magnitude : -magnitude;
}

export function decodeMuLaw(byte: number) {
  const code = byte ^ 0xff;
  const magnitude = (((code & 15) * 8 + 132) << ((code >> 4) & 7)) - 132;
  return magnitude === 0 ? 0 : code & 128 ? -magnitude : magnitude;
}
