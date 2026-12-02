export function pcm32WavFixture(samples:number[][],rate=8000,oddChunk=false,dataFirst=false){return pcmWavFixture(samples,rate,oddChunk,dataFirst,32,false);}
export function float32WavFixture(samples:number[][],rate=8000,oddChunk=false,dataFirst=false){return pcmWavFixture(samples,rate,oddChunk,dataFirst,32);}
export function float64WavFixture(samples:number[][],rate=8000,oddChunk=false,dataFirst=false){return pcmWavFixture(samples,rate,oddChunk,dataFirst,64);}
export function pcm8WavFixture(samples:number[][],rate=8000,oddChunk=false,dataFirst=false){
  return pcmWavFixture(samples,rate,oddChunk,dataFirst,8);
}
/** Author-owned PCM16 RIFF fixture; supports unknown odd chunks and data-first ordering. */
export function pcm16WavFixture(samples:number[][],rate=8000,oddChunk=false,dataFirst=false){
  return pcmWavFixture(samples,rate,oddChunk,dataFirst,16);
}
export function pcm24WavFixture(samples:number[][],rate=8000,oddChunk=false,dataFirst=false){
  return pcmWavFixture(samples,rate,oddChunk,dataFirst,24);
}
export function g711WavFixture(codes: number[][], encoding: 'alaw' | 'ulaw', rate = 8000) {
  const packed = pcm8WavFixture(codes, rate);
  const bytes = new Uint8Array(packed.length + 14);
  const view = new DataView(bytes.buffer);
  bytes.set(packed.subarray(0, 36));
  bytes.set(packed.subarray(36), 50);
  view.setUint32(4, bytes.length - 8, true);
  view.setUint32(16, 18, true);
  view.setUint16(20, encoding === 'alaw' ? 6 : 7, true);
  bytes.set(new TextEncoder().encode('fact'), 38);
  view.setUint32(42, 4, true);
  view.setUint32(46, codes[0].length, true);
  return bytes;
}
export function extensibleWavFixture(samples:number[][],rate=8000,bits:16|24|32|64=24,floating=bits===32||bits===64,validBits:number=bits){
  const packed=pcmWavFixture(samples,rate,false,false,bits,floating),bytes=new Uint8Array(packed.length+24),view=new DataView(bytes.buffer);
  bytes.set(packed.subarray(0,36));bytes.set(packed.subarray(36),60);
  view.setUint32(4,bytes.length-8,true);view.setUint32(16,40,true);view.setUint16(20,0xfffe,true);
  view.setUint16(36,22,true);view.setUint16(38,validBits,true);view.setUint32(40,samples.length===1?4:3,true);
  bytes.set([floating?3:1,0,0,0,0,0,16,0,128,0,0,170,0,56,155,113],44);
  return bytes;
}
export function surroundPcm16WavFixture(samples: number[][], sampleRate = 48000, mask = samples.length === 8 ? 0x63f : 0x60f) {
  const bytes = extensibleWavFixture(samples, sampleRate, 16);
  new DataView(bytes.buffer).setUint32(40, mask, true);
  return bytes;
}

/** Wrap standard fmt/data chunks in an RF64 container, with an optional extended JUNK size. */
export function rf64WavFixture(riff: Uint8Array, frames: number, extendedChunk = false) {
  const input = new DataView(riff.buffer, riff.byteOffset, riff.byteLength);
  const dsSize = extendedChunk ? 40 : 28;
  const begin = 20 + dsSize;
  const metadataSize = extendedChunk ? 10 : 0;
  const bytes = new Uint8Array(riff.length + begin - 12 + metadataSize);
  const view = new DataView(bytes.buffer);
  const ascii = (offset: number, name: string) => bytes.set(new TextEncoder().encode(name), offset);
  ascii(0, 'RF64');
  view.setUint32(4, 0xffffffff, true);
  ascii(8, 'WAVE');
  ascii(12, 'ds64');
  view.setUint32(16, dsSize, true);
  view.setBigUint64(20, BigInt(bytes.length - 8), true);
  view.setBigUint64(36, BigInt(frames), true);
  if (extendedChunk) {
    view.setUint32(44, 1, true);
    ascii(48, 'JUNK');
    view.setBigUint64(52, 1n, true);
    ascii(begin, 'JUNK');
    view.setUint32(begin + 4, 0xffffffff, true);
    bytes[begin + 8] = 0x42;
  }
  const out = begin + metadataSize;
  bytes.set(riff.subarray(12), out);
  for (let at = 12; at < riff.length;) {
    const size = input.getUint32(at + 4, true);
    if (String.fromCharCode(...riff.subarray(at, at + 4)) === 'data') {
      view.setBigUint64(28, BigInt(size), true);
      view.setUint32(out + at - 12 + 4, 0xffffffff, true);
      return bytes;
    }
    at += 8 + size + (size % 2);
  }
  throw Error('The WAV fixture needs a data chunk.');
}

export function bw64WavFixture(riff: Uint8Array, includeAdm = false) {
  let source = riff;
  if (includeAdm) {
    const metadata = new TextEncoder().encode('<audioFormatExtended/>');
    source = new Uint8Array(riff.length + 8 + metadata.length + (metadata.length % 2));
    source.set(riff);
    source.set([97, 120, 109, 108], riff.length); // axml
    new DataView(source.buffer).setUint32(riff.length + 4, metadata.length, true);
    source.set(metadata, riff.length + 8);
  }
  const bytes = rf64WavFixture(source, 0);
  bytes.set([66, 87, 54, 52]); // BW64
  return bytes;
}

export function rifxWavFixture(samples: number[][], rate = 8000, bits: 8 | 16 | 24 | 32 = 16, oddChunk = false, dataFirst = false) {
  return pcmWavFixture(samples, rate, oddChunk, dataFirst, bits, false, false);
}
function pcmWavFixture(samples:number[][],rate:number,oddChunk:boolean,dataFirst:boolean,bits:8|16|24|32|64,floating=bits===32||bits===64,littleEndian=true){
  const width=bits/8;
  const channelCount=samples.length,frames=samples[0].length,dataBytes=frames*channelCount*width;
  const bytes=new Uint8Array(44+dataBytes+dataBytes%2+(oddChunk?10:0)),view=new DataView(bytes.buffer);
  const text=(at:number,value:string)=>{for(let i=0;i<value.length;i++)bytes[at+i]=value.charCodeAt(i);};
  text(0,littleEndian?'RIFF':'RIFX');view.setUint32(4,bytes.length-8,littleEndian);text(8,'WAVE');let at=12;
  if(oddChunk){text(at,'JUNK');view.setUint32(at+4,1,littleEndian);bytes[at+8]=123;at+=10;}
  const fmt=()=>{text(at,'fmt ');view.setUint32(at+4,16,littleEndian);view.setUint16(at+8,floating?3:1,littleEndian);view.setUint16(at+10,channelCount,littleEndian);view.setUint32(at+12,rate,littleEndian);view.setUint32(at+16,rate*channelCount*width,littleEndian);view.setUint16(at+20,channelCount*width,littleEndian);view.setUint16(at+22,bits,littleEndian);at+=24;};
  const data=()=>{
    text(at,'data');view.setUint32(at+4,dataBytes,littleEndian);
    for(let i=0;i<frames;i++)for(let c=0;c<channelCount;c++){
      const start=at+8+(i*channelCount+c)*width,value=samples[c][i];
      if(floating&&bits===64)view.setFloat64(start,value,littleEndian);
      else if(floating)view.setFloat32(start,value,littleEndian);
      else for(let byte=0;byte<width;byte++)bytes[start+byte]=(value>>((littleEndian?byte:width-1-byte)*8))&255;
    }
    at+=8+dataBytes+dataBytes%2;
  };
  if(dataFirst){data();fmt();}else{fmt();data();}return bytes;
}
