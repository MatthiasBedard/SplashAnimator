export function pcm32AiffFixture(channels:readonly number[][],offset=0){return pcmAiffFixture(channels,offset,32);}
export function pcm8AiffFixture(channels:readonly number[][],offset=0){return pcmAiffFixture(channels,offset,8);}
/** Independent PCM16 fixture with the standard 44100 Hz extended-rate bytes. */
export function pcm16AiffFixture(channels:readonly number[][],offset=0){
 return pcmAiffFixture(channels,offset,16);
}
export function pcm24AiffFixture(channels:readonly number[][],offset=0){
 return pcmAiffFixture(channels,offset,24);
}
export function pcmAifcFixture(channels:readonly number[][],bits:8|16|24|32=16,offset=0,little=false){
 const bytes=aifcFixture(channels,bits,offset);
 if(little){bytes.set(new TextEncoder().encode('sowt'),38);for(let at=74+offset;at<74+offset+channels.length*channels[0].length*bits/8;at+=bits/8)bytes.subarray(at,at+bits/8).reverse();}
 return bytes;
}
export function blockAlignedAiffFixture(source: Uint8Array, blockSize: number, padTail = true) {
  const input = new DataView(source.buffer, source.byteOffset, source.byteLength);
  let chunk = 12;
  while (input.getUint32(chunk) !== 0x53534e44) {
    const length = input.getUint32(chunk + 4);
    chunk += 8 + length + length % 2;
  }
  const audioStart = chunk + 16;
  const audioSize = input.getUint32(chunk + 4) - 8;
  const offset = (blockSize - audioStart % blockSize) % blockSize;
  const tail = padTail ? (blockSize - audioSize % blockSize) % blockSize : 0;
  const end = audioStart + audioSize + audioSize % 2;
  const alignedSize = offset + audioSize + tail;
  const nextChunk = audioStart + alignedSize + alignedSize % 2;
  const bytes = new Uint8Array(nextChunk + source.length - end);
  bytes.set(source.subarray(0, audioStart));
  bytes.fill(0x57, audioStart, audioStart + offset);
  bytes.set(source.subarray(audioStart, audioStart + audioSize), audioStart + offset);
  bytes.fill(0x57, audioStart + offset + audioSize, audioStart + alignedSize);
  bytes.set(source.subarray(end), nextChunk);
  const view = new DataView(bytes.buffer);
  view.setUint32(4, bytes.length - 8);
  view.setUint32(chunk + 4, 8 + alignedSize);
  view.setUint32(chunk + 8, offset);
  view.setUint32(chunk + 12, blockSize);
  return bytes;
}

// Expected stereo PCM16 for a full-scale impulse on each speaker in file order.
export const appleSurroundLayouts = [
  { name: 'pentagonal', tag: (109 << 16) | 5,
    stereo: [[13573, 0, 9597, 0, 9597], [0, 13573, 0, 9597, 9597]] },
  { name: 'hexagonal', tag: (110 << 16) | 6,
    stereo: [[10498, 0, 7423, 0, 7423, 7423], [0, 10498, 0, 7423, 7423, 7423]] },
  { name: 'octagonal', tag: (111 << 16) | 8,
    stereo: [[9597, 0, 4799, 0, 6786, 6786, 4799, 0], [0, 9597, 0, 4799, 6786, 6786, 0, 4799]] },
  { name: 'cube', tag: (112 << 16) | 8,
    stereo: [[13107, 0, 6553, 0, 6553, 0, 6553, 0], [0, 13107, 0, 6553, 0, 6553, 0, 6553]] },
] as const;

export function withAiffChannelTag(source: Uint8Array, tag: number, bitmap = 0, labels: readonly number[] = []) {
  const common = source[12] === 70 ? 24 : 12; // FVER can precede COMM or follow SSND.
  const sound = common + 8 + new DataView(source.buffer, source.byteOffset).getUint32(common + 4);
  const chunkSize = 12 + labels.length * 20;
  const bytes = new Uint8Array(source.length + 8 + chunkSize);
  bytes.set(source.subarray(0, sound));
  bytes.set(new TextEncoder().encode('CHAN'), sound);
  const view = new DataView(bytes.buffer);
  view.setUint32(4, bytes.length - 8);
  view.setUint32(sound + 4, chunkSize);
  view.setUint32(sound + 8, tag);
  view.setUint32(sound + 12, bitmap);
  view.setUint32(sound + 16, labels.length);
  labels.forEach((label, index) => view.setUint32(sound + 20 + index * 20, label));
  bytes.set(source.subarray(sound), sound + 8 + chunkSize);
  return bytes;
}

export function taggedPcmAifcFixture(channels: readonly number[][], bits: 24 | 32, offset = 0, little = false) {
  const bytes = pcmAifcFixture(channels, bits, offset, little);
  const encoding = bits === 24 ? (little ? '42n1' : 'in24') : (little ? '23ni' : 'in32');
  bytes.set(new TextEncoder().encode(encoding), 38);
  return moveAifcVersionBeforeCommonChunk(bytes);
}

export function twosPcmAifcFixture(channels: readonly number[][], bits: 8 | 16 | 24 | 32 = 16, offset = 0) {
  const bytes = pcmAifcFixture(channels, bits, offset);
  bytes.set(new TextEncoder().encode('twos'), 38);
  return moveAifcVersionBeforeCommonChunk(bytes);
}

export function unsignedPcmAifcFixture(channels: readonly number[][], offset = 0) {
  const bytes = pcmAifcFixture(channels, 8, offset);
  bytes.set(new TextEncoder().encode('raw '), 38);
  bytes.set(new TextEncoder().encode('unsigned 8-bit'), 43);
  return moveAifcVersionBeforeCommonChunk(bytes);
}

function moveAifcVersionBeforeCommonChunk(bytes: Uint8Array) {
  // Place the format version before COMM for external decoders.
  const version = bytes.slice(-12);
  bytes.copyWithin(24, 12, bytes.length - 12);
  bytes.set(version, 12);
  return bytes;
}

export function leftAlignedAiffFixture(channels: readonly number[][], sampleBits: number, aifc = false, offset = 0, little = false) {
  const storageBits = (Math.ceil(sampleBits / 8) * 8) as 8 | 16 | 24 | 32;
  const padded = channels.map(channel => channel.map(sample => sample * 2 ** (storageBits - sampleBits)));
  const bytes = aifc ? pcmAifcFixture(padded, storageBits, offset, little) : pcmAiffFixture(padded, offset, storageBits);
  new DataView(bytes.buffer).setUint16(26, sampleBits);
  return aifc ? moveAifcVersionBeforeCommonChunk(bytes) : bytes;
}

export function dpcmAifcFixture(encoding: 'SDX2' | 'CBD2', channels: readonly number[][], offset = 0) {
  const bytes = pcmAifcFixture(channels, 8, offset);
  new DataView(bytes.buffer).setUint16(26, 16);
  bytes.set(new TextEncoder().encode(encoding), 38);
  bytes.set(new TextEncoder().encode((encoding === 'SDX2' ? 'Square delta' : 'Cube delta').padEnd(14)), 43);
  return moveAifcVersionBeforeCommonChunk(bytes);
}

export function adp4AifcFixture(channels: readonly number[][], offset = 0, bits: 4 | 16 = 16) {
  const bytes = pcmAifcFixture(channels, 8, offset);
  new DataView(bytes.buffer).setUint16(26, bits);
  const text = new TextEncoder();
  bytes.set(text.encode('ADP4'), 38);
  bytes.set(text.encode('IMA ADPCM     '), 43);
  return moveAifcVersionBeforeCommonChunk(bytes);
}

function aifcFixture(channels:readonly number[][],bits:8|16|24|32|64,offset:number){
 const original=pcmAiffFixture(channels,offset,bits),bytes=new Uint8Array(original.length+32),view=new DataView(bytes.buffer);
 bytes.set(original.subarray(0,38));bytes.set(new TextEncoder().encode('AIFC'),8);view.setUint32(16,38);
 bytes.set(new TextEncoder().encode('NONE'),38);bytes[42]=14;bytes.set(new TextEncoder().encode('not compressed'),43);
 bytes.set(original.subarray(38),58);const end=original.length+20;
 bytes.set(new TextEncoder().encode('FVER'),end);view.setUint32(end+4,4);view.setUint32(end+8,0xa2805140);view.setUint32(4,bytes.length-8);
 return bytes;
}
function pcmAiffFixture(channels:readonly number[][],offset:number,bits:8|16|24|32|64){
 const frames=channels[0].length,width=bits/8,size=offset+frames*channels.length*width,bytes=new Uint8Array(54+size+size%2),view=new DataView(bytes.buffer);
 const text=(at:number,value:string)=>bytes.set(new TextEncoder().encode(value),at);
 text(0,'FORM');view.setUint32(4,bytes.length-8);text(8,'AIFF');text(12,'COMM');view.setUint32(16,18);
 view.setUint16(20,channels.length);view.setUint32(22,frames);view.setUint16(26,bits);
 bytes.set([0x40,0x0e,0xac,0x44,0,0,0,0,0,0],28);
 text(38,'SSND');view.setUint32(42,8+size);view.setUint32(46,offset);
 for(let i=0;i<frames;i++)for(let c=0;c<channels.length;c++){
  const at=54+offset+(i*channels.length+c)*width,value=channels[c][i];
  if(bits===8)view.setInt8(at,value);else if(bits===16)view.setInt16(at,value);else if(bits===32)view.setInt32(at,value);else if(bits===64)view.setFloat64(at,value);else{bytes[at]=(value>>>16)&255;bytes[at+1]=(value>>>8)&255;bytes[at+2]=value&255;}
 }
 return bytes;
}

export function float32AifcFixture(channels: readonly number[][], offset = 0) {
  const bytes = pcmAifcFixture(channels, 32, offset);
  bytes.set(new TextEncoder().encode('fl32'), 38);
  bytes.set(new TextEncoder().encode('32-bit float  '), 43);
  const view = new DataView(bytes.buffer);
  for (let frame = 0; frame < channels[0].length; frame++)
    for (let channel = 0; channel < channels.length; channel++)
      view.setFloat32(74 + offset + (frame * channels.length + channel) * 4, channels[channel][frame]);
  return bytes;
}

export function float64AifcFixture(channels: readonly number[][], offset = 0) {
  const bytes = aifcFixture(channels, 64, offset);
  bytes.set(new TextEncoder().encode('fl64'), 38);
  bytes.set(new TextEncoder().encode('64-bit float  '), 43);
  return bytes;
}

export function g711AifcFixture(channels: readonly number[][], offset = 0, encoding: 'ulaw' | 'alaw' = 'ulaw') {
  const bytes = pcmAifcFixture(channels, 8, offset);
  bytes.set(new TextEncoder().encode(encoding), 38);
  bytes.set(new TextEncoder().encode(encoding === 'alaw' ? 'G.711 A-law   ' : 'G.711 mu-law  '), 43);
  return bytes;
}
