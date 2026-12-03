import {decodeALaw,decodeMuLaw} from './g711';

export interface WavDecodeOptions {maxInputBytes?:number;maxPcmBytes?:number;maxChunks?:number}
/** Strict little-endian RIFF/WAVE PCM16 admission. No platform decoder, resampling or playback.
 * Unsupported encodings reject; unknown RIFF chunks are skipped with validated sizes/padding.
 * Signed samples use a uniform 32768 divisor (positive full scale is 32767/32768).
 * Source buffers must remain stable during this synchronous call. Output owns planar PCM.
 */
export function decodePcm16Wav(bytes:Uint8Array,options:WavDecodeOptions={}){
  const {channels,sampleRate,frames}=decodePcmWav(bytes,options,true);
  return {channels,sampleRate,frames};
}
type WavBitDepth = 8|16|24|32|64;
type WaveSpeakerLayout = { channels: number; centers: readonly number[]; surroundPairs: number; firstSurround?: number; lfe?: number };
// Channel indices follow WAVEFORMATEXTENSIBLE mask order. Wide and height
// pairs feed the corresponding stereo sides along with the surrounds.
// LFE never feeds stereo.
const waveSpeakerLayouts: ReadonlyMap<number, WaveSpeakerLayout> = new Map([
  [0x00b, { channels: 3, centers: [], surroundPairs: 0, lfe: 2 }], // 2.1
  [0x007, { channels: 3, centers: [2], surroundPairs: 0 }], // Front center
  [0x103, { channels: 3, centers: [2], surroundPairs: 0 }], // Back center
  [0x00f, { channels: 4, centers: [2], surroundPairs: 0, lfe: 3 }], // 3.1
  [0x107, { channels: 4, centers: [2, 3], surroundPairs: 0 }], // Front and back centers
  [0x10f, { channels: 5, centers: [2, 4], surroundPairs: 0, lfe: 3 }], // 4.1
  [0x033, { channels: 4, centers: [], surroundPairs: 1, firstSurround: 2 }], // Quadraphonic
  [0x603, { channels: 4, centers: [], surroundPairs: 1, firstSurround: 2 }], // Quadraphonic (side)
  [0x037, { channels: 5, centers: [2], surroundPairs: 1, firstSurround: 3 }],
  [0x607, { channels: 5, centers: [2], surroundPairs: 1, firstSurround: 3 }],
  [0x03f, { channels: 6, centers: [2], surroundPairs: 1, firstSurround: 4, lfe: 3 }],
  [0x60f, { channels: 6, centers: [2], surroundPairs: 1, firstSurround: 4, lfe: 3 }],
  [0x13f, { channels: 7, centers: [2, 6], surroundPairs: 1, firstSurround: 4, lfe: 3 }], // 6.1(back)
  [0x70f, { channels: 7, centers: [2, 4], surroundPairs: 1, firstSurround: 5, lfe: 3 }], // 6.1
  [0x637, { channels: 7, centers: [2], surroundPairs: 2, firstSurround: 3 }], // 7.0
  [0x6c7, { channels: 7, centers: [2], surroundPairs: 2, firstSurround: 3 }], // 7.0(front)
  [0x63f, { channels: 8, centers: [2], surroundPairs: 2, firstSurround: 4, lfe: 3 }],
  [0x0ff, { channels: 8, centers: [2], surroundPairs: 2, firstSurround: 4, lfe: 3 }], // 7.1 wide with back surrounds
  [0x6cf, { channels: 8, centers: [2], surroundPairs: 2, firstSurround: 4, lfe: 3 }], // 7.1 wide with side surrounds
  [0x503f, { channels: 8, centers: [2], surroundPairs: 2, firstSurround: 4, lfe: 3 }], // 5.1.2 with back surrounds
  [0x560f, { channels: 8, centers: [2], surroundPairs: 2, firstSurround: 4, lfe: 3 }], // 5.1.2 with side surrounds
  [0x2d03f, { channels: 10, centers: [2], surroundPairs: 3, firstSurround: 4, lfe: 3 }], // 5.1.4 with back surrounds
  [0x2d60f, { channels: 10, centers: [2], surroundPairs: 3, firstSurround: 4, lfe: 3 }], // 5.1.4 with side surrounds
  [0x563f, { channels: 10, centers: [2], surroundPairs: 3, firstSurround: 4, lfe: 3 }], // 7.1.2
  [0x2d63f, { channels: 12, centers: [2], surroundPairs: 4, firstSurround: 4, lfe: 3 }], // 7.1.4
]);
const extendedSize = 0xffffffff;
function readPcm24(view: DataView, at: number, littleEndian: boolean) {
  return view.getInt8(littleEndian ? at + 2 : at) * 65536 + view.getUint16(littleEndian ? at : at + 1, littleEndian);
}

function readFloatWavSample(view: DataView, at: number, bits: WavBitDepth) {
  const value = bits === 64 ? view.getFloat64(at, true) : view.getFloat32(at, true);
  if (!Number.isFinite(value)) throw new Error('Float WAV samples must be finite.');
  if (value < -1 || value > 1)
    throw new Error('Float WAV sample is outside the -1 to 1 range. Lower the source level before importing; samples are not clipped automatically.');
  return value;
}

function requireZeroWavPadding(sample: number, mask: number) {
  if ((sample & mask) !== 0) throw new Error('Extensible WAV PCM samples must have zero padding bits.');
  return sample;
}

/** Mix in the source precision, then round once to the project's PCM16 precision. */
function downmixPcmToStereo(view: DataView, start: number, frames: number, layout: WaveSpeakerLayout, bits: WavBitDepth, floating: boolean, paddingBits: number) {
  const left = new Float32Array(frames), right = new Float32Array(frames);
  const width = bits / 8;
  const readContainer = floating ? (at: number) => readFloatWavSample(view, at, bits) : bits === 16 ? (at: number) => view.getInt16(at, true)
    : bits === 24 ? (at: number) => readPcm24(view, at, true)
    : (at: number) => view.getInt32(at, true);
  const paddingMask = 2 ** paddingBits - 1;
  const read = paddingMask ? (at: number) => requireZeroWavPadding(readContainer(at), paddingMask) : readContainer;
  const { channels, centers, surroundPairs, firstSurround = 0, lfe } = layout;
  const centerGain = Math.SQRT1_2;
  const surroundGain = surroundPairs >= 2 ? 0.5 : Math.SQRT1_2;
  const headroom = (1 + centers.length * centerGain + surroundPairs * surroundGain) * 2 ** (floating ? -15 : bits - 16);
  const quantize = (sample: number) => Math.min(32767, Math.max(-32768, Math.round(sample / headroom))) / 32768 || 0;
  for (let frame = 0, at = start; frame < frames; frame++, at += channels * width) {
    // Validate the omitted LFE as well as the channels used in the mix.
    if ((floating || paddingMask) && lfe !== undefined) read(at + lfe * width);
    let center = 0;
    for (const channel of centers) center += centerGain * read(at + channel * width);
    let leftSurround = 0, rightSurround = 0;
    for (let pair = 0; pair < surroundPairs; pair++) {
      const offset = at + (firstSurround + pair * 2) * width;
      leftSurround += read(offset);
      rightSurround += read(offset + width);
    }
    left[frame] = quantize(read(at) + center + surroundGain * leftSurround);
    right[frame] = quantize(read(at + width) + center + surroundGain * rightSurround);
  }
  return [left, right];
}

function readExtendedWavSizes(view: DataView, text: (at: number) => string, maxChunks: number, container: 'RF64' | 'BW64') {
  if (view.byteLength < 48 || text(12) !== 'ds64') throw Error(`${container} WAV requires its ds64 chunk first.`);
  const size = view.getUint32(16, true);
  const end = 20 + size + (size % 2);
  if (size < 28 || end > view.byteLength) throw Error(`Invalid ${container} ds64 size or padding.`);
  const entries = view.getUint32(44, true);
  if (entries >= maxChunks) throw Error(`${container} WAV exceeds the chunk budget.`);
  if (28 + entries * 12 > size) throw Error(`Truncated ${container} ds64 chunk table.`);

  const length = (at: number) => {
    const value = view.getBigUint64(at, true);
    if (value > BigInt(view.byteLength)) throw Error(`${container} ${container === 'RF64' ? 'size or sample count' : 'size'} exceeds the file length.`);
    return Number(value);
  };
  const chunks = new Map<string, number[]>();
  // Keep repeated IDs in file order when read with pop().
  for (let i = entries - 1; i >= 0; i--) {
    const at = 48 + i * 12;
    const kind = text(at);
    if (kind === 'data' || kind === 'ds64') throw Error(`Invalid ${container} ds64 table entry.`);
    const sizes = chunks.get(kind) ?? [];
    sizes.push(length(at + 4));
    chunks.set(kind, sizes);
  }
  // BW64 reserves the word RF64 uses for the sample count.
  const frames = container === 'RF64' ? length(36) : undefined;
  return { end, riffSize: length(20), dataSize: length(28), frames, chunks };
}

/** Import RIFF or RF64 PCM, float and G.711, and RIFX or BW64 integer PCM. Stored assets remain RIFF PCM16. */
export function decodePcmWav(bytes:Uint8Array,options:WavDecodeOptions={},pcm16Only=false){
  const {maxInputBytes=64*1024*1024,maxPcmBytes=128*1024*1024,maxChunks=10000}=options;
  for(const [value,limit] of [[maxInputBytes,64*1024*1024],[maxPcmBytes,128*1024*1024],[maxChunks,10000]])
    if(!Number.isSafeInteger(value)||value<1||value>limit)throw new Error('Invalid WAV decode budget.');
  if(!(bytes instanceof Uint8Array)||bytes.length<12||bytes.length>maxInputBytes)throw new Error('Invalid or oversized WAV input.');
  try{Object.getOwnPropertyDescriptor(ArrayBuffer.prototype,'byteLength')!.get!.call(bytes.buffer);}catch{throw new Error('WAV input must use a nonshared buffer.');}
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const text=(at:number)=>String.fromCharCode(bytes[at],bytes[at+1],bytes[at+2],bytes[at+3]);
  const container = text(0), littleEndian = container !== 'RIFX';
  const rifx = !pcm16Only && container === 'RIFX';
  const rf64 = !pcm16Only && container === 'RF64';
  const bw64 = !pcm16Only && container === 'BW64';
  const extendedContainer = rf64 || bw64 ? container : undefined;
  if ((container !== 'RIFF' && !rifx && !extendedContainer) || text(8) !== 'WAVE')
    throw Error(pcm16Only ? 'Invalid WAV RIFF header or file length.' : 'Invalid WAV RIFF, RIFX, RF64 or BW64 header.');
  const ds64 = extendedContainer ? readExtendedWavSizes(view, text, maxChunks, extendedContainer) : undefined;
  const size32 = view.getUint32(4, littleEndian);
  if (bw64 && size32 !== extendedSize) throw Error('BW64 requires the extended file size.');
  const riffSize = ds64 && size32 === extendedSize ? ds64.riffSize : size32;
  if (riffSize !== bytes.length - 8)
    throw Error(extendedContainer ? `${extendedContainer} declared size does not match the file length.` :
      pcm16Only ? 'Invalid WAV RIFF header or file length.' : 'Invalid WAV RIFF or RIFX header or file length.');
  let format:{channels:number;sampleRate:number;blockAlign:number;bits:WavBitDepth;paddingBits:number;floating:boolean;extensible:boolean;downmix?:WaveSpeakerLayout;expandG711?:typeof decodeALaw}|undefined,data:{at:number;size:number}|undefined,chunks=ds64?1:0;
  let factFrames:number|undefined,invalidFact=false;
  for(let at=ds64?.end??12;at<bytes.length;){
    if(++chunks>maxChunks)throw new Error('WAV exceeds the chunk budget.');
    if(bytes.length-at<8)throw new Error('Truncated WAV chunk header.');
    const kind = text(at);
    const size32 = view.getUint32(at + 4, littleEndian);
    const size = ds64 && size32 === extendedSize
      ? kind === 'data' ? ds64.dataSize : ds64.chunks.get(kind)?.pop()
      : size32;
    if (size === undefined) throw Error(`${extendedContainer} chunk is missing its extended size.`);
    if (ds64 && kind === 'ds64') throw Error(`Duplicate ${extendedContainer} ds64 chunk.`);
    const start=at+8,end=start+size,next=end+(size%2);
    if(end>bytes.length||next>bytes.length)throw new Error('Truncated WAV chunk or padding.');
    if(kind==='fmt '){
      if(format)throw new Error('Duplicate WAV format chunk.');
      if(size!==16&&size!==18&&(pcm16Only||size!==40))throw new Error('Unsupported WAV format extension.');
      const tag=view.getUint16(start,littleEndian),channels=view.getUint16(start+2,littleEndian),sampleRate=view.getUint32(start+4,littleEndian),rate=view.getUint32(start+8,littleEndian),blockAlign=view.getUint16(start+12,littleEndian),bits=view.getUint16(start+14,littleEndian);
      if(rifx&&tag!==1)throw Error('Big-endian RIFX WAV supports integer PCM only.');
      const extensible=tag===0xfffe&&!pcm16Only;let encoding=tag,validBits=bits,downmix:WaveSpeakerLayout|undefined;
      if(extensible){
        if(size!==40||view.getUint16(start+16,true)!==22)throw new Error('Invalid extensible WAV format size.');
        validBits=view.getUint16(start+18,true);
        encoding=view.getUint32(start+24,true);
        if(encoding!==1&&encoding!==3)throw new Error('Only PCM or IEEE float extensible WAV subformats are supported.');
        if(encoding===3&&validBits!==bits)throw new Error('Extensible float WAV valid bits must fill the sample container.');
        if(validBits<1||validBits>bits)throw new Error('Extensible WAV valid bits must be within the sample container width.');
        const pcmGuid=[encoding,0,0,0,0,0,16,0,128,0,0,170,0,56,155,113];
        if(pcmGuid.some((value,index)=>bytes[start+24+index]!==value))throw new Error('Invalid extensible WAV subformat GUID.');
        const mask=view.getUint32(start+20,true);
        const signedPcm = encoding === 1 && (bits === 16 || bits === 24 || bits === 32);
        const normalizedFloat = encoding === 3 && (bits === 32 || bits === 64);
        if (signedPcm || normalizedFloat) {
          const layout = waveSpeakerLayouts.get(mask);
          if (layout?.channels === channels) downmix = layout;
        }
        const monoOrStereo=channels===1?(mask===0||mask===4):channels===2&&(mask===0||mask===3);
        if(!monoOrStereo&&!downmix)
          throw new Error('Extensible WAV requires mono center or stereo left/right channels, or a supported 2.1, 3.0, 3.1, 4.0, 4.1, quadraphonic, 5.0, 5.1, 5.1.2, 5.1.4, 6.1, 7.0, 7.1, 7.1.2, or 7.1.4 speaker mask with signed 16-, 24-, or 32-bit PCM containers or normalized float32/64.');
      }
      if (bw64 && encoding !== 1) throw Error('BW64 WAV supports integer PCM only.');
      const validPcm=encoding===1&&(bits===16||(!pcm16Only&&(bits===24||bits===32||(bits===8&&!extensible))));
      const validFloat=!pcm16Only&&encoding===3&&(bits===32||bits===64);
      const expandG711=pcm16Only?undefined:encoding===6?decodeALaw:encoding===7?decodeMuLaw:undefined;
      if(expandG711&&(size!==18||bits!==8))throw new Error('G.711 WAV requires an 8-bit WAVEFORMATEX header.');
      if((!validPcm&&!validFloat&&!expandG711)||(size===40&&!extensible)||(size===18&&view.getUint16(start+16,littleEndian)!==0))throw new Error(pcm16Only?'Only PCM16 WAV encoding is supported.':'WAV encoding must be integer PCM (8-, 16-, 24- or 32-bit containers), IEEE float (32 or 64 bits), or G.711 A-law/μ-law.');
      if((channels!==1&&channels!==2&&!downmix)||sampleRate<8000||sampleRate>192000||blockAlign!==channels*(bits/8)||rate!==sampleRate*blockAlign)throw new Error('Invalid WAV channels, sample rate or alignment.');
      format={channels,sampleRate,blockAlign,bits:bits as WavBitDepth,paddingBits:bits-validBits,floating:encoding===3,extensible,downmix,expandG711};
    }else if(kind==='data'){
      if(data)throw new Error('Duplicate WAV data chunk.');
      data={at:start,size};
    }else if(kind==='fact'){
      if(size<4||factFrames!==undefined)invalidFact=true;
      else {
        const declared = view.getUint32(start, littleEndian);
        factFrames = ds64 && declared === extendedSize ? ds64.frames : declared;
      }
    }
    at=next;
  }
  if(!format||!data||!data.size||data.size%format.blockAlign)throw new Error('Missing, empty or unaligned WAV audio data.');
  const frames=data.size/format.blockAlign;
  const declaredFrames = factFrames ?? ds64?.frames;
  if (rf64 && (invalidFact || (declaredFrames && declaredFrames !== frames)))
    throw Error('RF64 sample count does not match the audio data.');
  if(format.expandG711&&(invalidFact||declaredFrames!==frames))throw new Error('G.711 WAV fact chunk must declare the matching per-channel sample count.');
  if(frames*format.channels*4>maxPcmBytes)throw new Error('WAV decoded PCM exceeds the byte budget.');
  const metadata = { sampleRate: format.sampleRate, frames, bitsPerSample: format.bits, extensible: format.extensible,
    ...(rifx || rf64 || bw64 ? { container } : {}) };
  if (format.downmix) return { channels: downmixPcmToStereo(view, data.at, frames, format.downmix, format.bits, format.floating, format.paddingBits), ...metadata };
  const channels=Array.from({length:format.channels},()=>new Float32Array(frames));
  const paddingMask=2**format.paddingBits-1;
  for(let i=0;i<frames;i++)for(let c=0;c<format.channels;c++){
    const at=data.at+i*format.blockAlign+c*(format.bits/8);
    if(format.floating){
      const value=readFloatWavSample(view,at,format.bits);
      // Quantize doubles at source precision before assigning to the Float32 buffer.
      channels[c][i]=format.bits===64?Math.min(32767,Math.max(-32768,Math.round(value*32768)))/32768:value;
      continue;
    }
    if(format.bits===8){
      const code=view.getUint8(at);
      channels[c][i]=format.expandG711?format.expandG711(code)/32768:(code-128)/128;
      continue;
    }
    const sample=format.bits===16?view.getInt16(at,littleEndian):format.bits===32?view.getInt32(at,littleEndian):
      readPcm24(view, at, littleEndian);
    requireZeroWavPadding(sample,paddingMask);
    // Left-aligned samples use the container's scale. Round integer32 before Float32 storage.
    channels[c][i]=format.bits===32?Math.min(32767,Math.max(-32768,Math.floor(sample/65536+.5)))/32768:
      sample/(format.bits===16?32768:8388608);
  }
  return {channels,...metadata};
}
