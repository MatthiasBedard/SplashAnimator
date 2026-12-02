/** Build a Sound Designer II recording with both Macintosh forks in AppleSingle v2. */
export function soundDesignerFixture(channels: number[][], bits: 8 | 16 | 24 | 32, rate = 44100) {
  const width = bits / 8;
  const strings = [String(width), rate.toFixed(6), String(channels.length)];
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
  view.setUint32(4, 0x00020000);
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
