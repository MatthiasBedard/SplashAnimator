import { MAX_AUDIO_FILE_BYTES, MAX_AUDIO_PCM_BYTES } from '../../document/src/audio-limits';
import type {WavDecodeOptions} from './wav';
import {decodeALaw,decodeMuLaw} from './g711';
import {decodeAdp4,decodeIma4Packets,ima4BytesPerPacket,ima4FramesPerPacket} from './ima4';
import {downmixSpeakerBitmap,speakerBitmapLayout} from './speaker-bitmap';

type AiffDpcm = 'SDX2' | 'CBD2';

function decodeAiffDpcm(view: DataView, start: number, channels: Float32Array[], encoding: AiffDpcm) {
  const expand = encoding === 'CBD2' ? (code: number) => Math.trunc(code ** 3 / 64)
    : (code: number) => 2 * code * Math.abs(code);
  for (const [index, channel] of channels.entries()) {
    let previous = 0;
    for (let frame = 0, at = start + index; frame < channel.length; frame++, at += channels.length) {
      const code = view.getInt8(at);
      // Odd codes carry a delta. Even codes are absolute and reset the predictor.
      const sample = expand(code) + (code & 1 ? previous : 0);
      previous = Math.max(-32768, Math.min(32767, sample));
      channel[frame] = previous / 32768;
    }
  }
}

type SpeakerPair = readonly [left: number, right: number];
type SurroundOrder = readonly [left: number, right: number, surrounds?: SpeakerPair,
  center?: number, lfe?: number, extra?: { backCenter?: number; pair?: SpeakerPair }];
const surroundOrders = new Map<number, SurroundOrder>([
  [(108 << 16) | 4, [0, 1, [2, 3]]], // Apple quadraphonic
  [(109 << 16) | 5, [0, 1, [2, 3], 4]], // Pentagonal
  [(110 << 16) | 6, [0, 1, [2, 3], 4, undefined, { backCenter: 5 }]], // Hexagonal
  [(111 << 16) | 8, [0, 1, [2, 3], 4, undefined, { backCenter: 5, pair: [6, 7] }]], // Octagonal
  [(113 << 16) | 3, [0, 1, undefined, 2]], // MPEG 3.0 A/B
  [(114 << 16) | 3, [1, 2, undefined, 0]],
  [(115 << 16) | 4, [0, 1, undefined, 2, undefined, { backCenter: 3 }]], // MPEG 4.0 A/B
  [(116 << 16) | 4, [1, 2, undefined, 0, undefined, { backCenter: 3 }]],
  [(117 << 16) | 5, [0, 1, [3, 4], 2]], // MPEG 5.0 A–D
  [(118 << 16) | 5, [0, 1, [2, 3], 4]],
  [(119 << 16) | 5, [0, 2, [3, 4], 1]],
  [(120 << 16) | 5, [1, 2, [3, 4], 0]],
  [(121 << 16) | 6, [0, 1, [4, 5], 2, 3]], // MPEG 5.1 A–D
  [(122 << 16) | 6, [0, 1, [2, 3], 4, 5]],
  [(123 << 16) | 6, [0, 2, [3, 4], 1, 5]],
  [(124 << 16) | 6, [1, 2, [3, 4], 0, 5]],
  [(125 << 16) | 7, [0, 1, [4, 5], 2, 3, { backCenter: 6 }]], // MPEG 6.1 A
  [(126 << 16) | 8, [0, 1, [4, 5], 2, 3, { pair: [6, 7] }]], // MPEG 7.1 A–C
  [(127 << 16) | 8, [3, 4, [5, 6], 0, 7, { pair: [1, 2] }]],
  [(128 << 16) | 8, [0, 1, [4, 5], 2, 3, { pair: [6, 7] }]],
  [(131 << 16) | 3, [0, 1, undefined, 2]], // ITU left, right, rear center
  [(133 << 16) | 3, [0, 1, undefined, undefined, 2]], // DVD 2.1
  [(136 << 16) | 4, [0, 1, undefined, 2, 3]], // DVD 3.1
  [(137 << 16) | 5, [0, 1, undefined, 2, 3, { backCenter: 4 }]], // DVD 4.1
  [(141 << 16) | 6, [1, 2, [3, 4], 0, undefined, { backCenter: 5 }]], // AAC 6.0/6.1 speaker order
  [(142 << 16) | 7, [1, 2, [3, 4], 0, 6, { backCenter: 5 }]],
  [(143 << 16) | 7, [1, 2, [3, 4], 0, undefined, { pair: [5, 6] }]], // AAC 7.0
  [(144 << 16) | 8, [1, 2, [3, 4], 0, undefined, { backCenter: 7, pair: [5, 6] }]], // AAC octagonal
  [(183 << 16) | 8, [1, 2, [3, 4], 0, 7, { pair: [5, 6] }]], // AAC 7.1 B
  [(184 << 16) | 8, [1, 2, [3, 4], 0, 5, { pair: [6, 7] }]], // AAC 7.1 C, height pair
]);

// WAVE tags follow bitmap order. In these Atmos layouts the side pair may
// precede the rear pair, which has the same weight in the stereo mix.
const namedDownmixMasks = new Map([
  [(112 << 16) | 8, 0x2d033], // Apple cube, floor and ceiling quads
  [(132 << 16) | 4, 0x603],    // WAVE 4.0 A / ITU 2.2
  [(185 << 16) | 4, 0x033],    // WAVE 4.0 B
  [(186 << 16) | 5, 0x037],    // WAVE 5.0 B
  [(187 << 16) | 6, 0x03f],    // WAVE 5.1 B
  [(188 << 16) | 7, 0x70f],    // WAVE 6.1
  [(189 << 16) | 8, 0x63f],    // WAVE 7.1
  [(194 << 16) | 8, 0x560f],  // 5.1.2
  [(195 << 16) | 10, 0x2d60f], // 5.1.4
  [(196 << 16) | 10, 0x563f],  // 7.1.2
  [(192 << 16) | 12, 0x2d63f], // 7.1.4
]);

function describedSpeakers(view: DataView, start: number, size: number) {
  const count = view.getUint32(start + 8);
  if (count < 3 || count > 12 || size !== 12 + count * 20 || view.getUint32(start + 4) !== 0) return;
  // Core Audio speaker labels 1–18 correspond to the first 18 WAVE bitmap bits.
  // Their description order is the sample order in SSND.
  const labels: number[] = [];
  let bitmap = 0;
  for (let i = 0; i < count; i++) {
    const label = view.getUint32(start + 12 + i * 20);
    if (label < 1 || label > 18) return;
    const bit = 1 << (label - 1);
    if (bitmap & bit) return;
    bitmap |= bit;
    labels.push(label);
  }
  const order = labels.map((_, i) => i).sort((a, b) => labels[a] - labels[b]);
  return { bitmap, order };
}

function readAiffInteger(view: DataView, at: number, width: number, little: boolean, paddingMask: number, unsigned: boolean) {
  if (view.getUint8(little ? at : at + width - 1) & paddingMask)
    throw new Error('AIFF PCM samples must have zero padding bits.');
  if (width === 4) return view.getInt32(at, little) / 2147483648;
  if (width === 2) return view.getInt16(at, little) / 32768;
  if (width === 1) return (unsigned ? view.getUint8(at) - 128 : view.getInt8(at)) / 128;
  const high = view.getInt8(little ? at + 2 : at);
  const low = view.getUint16(little ? at : at + 1, little);
  return (high * 65536 + low) / 8388608;
}

const quantizePcm16 = (value: number) => Math.min(32767, Math.max(-32768, Math.round(value * 32768))) / 32768 || 0;

function readAiffFloat(view: DataView, at: number, width: number) {
  const value = width === 8 ? view.getFloat64(at) : view.getFloat32(at);
  if (!Number.isFinite(value)) throw new Error('Float AIFF-C samples must be finite.');
  if (value < -1 || value > 1) throw new Error('Float AIFF-C sample is outside the -1 to 1 range. Lower the source level before importing.');
  return value;
}

function downmixAiffSurround(start: number, frames: number, count: number, width: number,
  readSample: (at: number) => number, validateLfe: boolean, order: SurroundOrder) {
  const [left, right, surrounds, center, lfe, extra] = order;
  const { pair, backCenter } = extra ?? {};
  const output = [new Float32Array(frames), new Float32Array(frames)];
  const centerGain = Math.SQRT1_2;
  const surroundGain = pair ? 0.5 : surrounds ? Math.SQRT1_2 : 0;
  const centerCount = Number(center !== undefined) + Number(backCenter !== undefined);
  const headroom = 1 + centerCount * centerGain + (pair ? 2 : 1) * surroundGain;
  const read = (at: number, channel: number) => readSample(at + channel * width);
  for (let frame = 0, at = start; frame < frames; frame++, at += count * width) {
    if (validateLfe && lfe !== undefined) read(at, lfe);
    let shared = center === undefined ? 0 : read(at, center) * centerGain;
    if (backCenter !== undefined) shared += read(at, backCenter) * centerGain;
    let leftPair = surrounds ? read(at, surrounds[0]) : 0;
    let rightPair = surrounds ? read(at, surrounds[1]) : 0;
    if (pair) {
      leftPair += read(at, pair[0]);
      rightPair += read(at, pair[1]);
    }
    output[0][frame] = quantizePcm16((read(at, left) + shared + leftPair * surroundGain) / headroom);
    output[1][frame] = quantizePcm16((read(at, right) + shared + rightPair * surroundGain) / headroom);
  }
  return output;
}

/** Left-aligned signed PCM in AIFF/AIFF-C NONE or sowt, PCM8/16/24/32 twos, unsigned PCM8 raw, fl32/fl64, G.711, Apple IMA4, ADP4, SDX2 or CBD2.
 * AIFF-C in24/in32 and 42n1/23ni carry big- and little-endian PCM, respectively.
 * PCM32 and fl64 are rounded to project PCM16 before Float32 storage to avoid double rounding. */
export function decodePcmAiff(bytes:Uint8Array,options:WavDecodeOptions={}){
 const {maxInputBytes=MAX_AUDIO_FILE_BYTES,maxPcmBytes=MAX_AUDIO_PCM_BYTES,maxChunks=10000}=options;
 for(const [value,limit] of [[maxInputBytes,MAX_AUDIO_FILE_BYTES],[maxPcmBytes,MAX_AUDIO_PCM_BYTES],[maxChunks,10000]])
  if(!Number.isSafeInteger(value)||value<1||value>limit)throw new Error('Invalid AIFF decode budget.');
 if(!(bytes instanceof Uint8Array)||bytes.length<12||bytes.length>maxInputBytes)throw new Error('Invalid or oversized AIFF input.');
 try{Object.getOwnPropertyDescriptor(ArrayBuffer.prototype,'byteLength')!.get!.call(bytes.buffer);}catch{throw new Error('AIFF input must use a nonshared buffer.');}
 const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 const text=(at:number)=>String.fromCharCode(...bytes.subarray(at,at+4));
 const aifc=text(8)==='AIFC';
 if(text(0)!=='FORM'||(!aifc&&text(8)!=='AIFF')||view.getUint32(4)!==bytes.length-8)throw new Error('Expected a valid AIFF or AIFF-C FORM header.');
 let version=false,channelTag:number|undefined,channelBitmap=0;
 let speakers: ReturnType<typeof describedSpeakers>;
 let format:{count:number;frames:number;encodedFrames:number;sampleRate:number;width:number;paddingMask:number;little:boolean;unsigned:boolean;floating:boolean;ima4:boolean;adp4:boolean;dpcm?:AiffDpcm;g711?:'alaw'|'ulaw'}|undefined,data:{at:number;size:number;blockSize:number}|undefined,chunks=0;
 for(let at=12;at<bytes.length;){
  if(++chunks>maxChunks)throw new Error('AIFF exceeds the chunk budget.');
  if(bytes.length-at<8)throw new Error('Truncated AIFF chunk header.');
  const kind=text(at),size=view.getUint32(at+4),start=at+8,end=start+size,next=end+size%2;
  if(next>bytes.length)throw new Error('Truncated AIFF chunk or padding.');
  if(kind==='COMM'){
   if(format||(!aifc&&size!==18)||(aifc&&size<24))throw new Error('Invalid or duplicate AIFF/AIFF-C common chunk.');
   const encoding=aifc?text(start+18):'NONE';
   const unsigned = encoding === 'raw ';
   // Some writers, including the FLAC command-line decoder, also label little-endian PCM24/32 as sowt.
   // The declared sample width must still match the entire SSND payload.
   const little=encoding==='sowt'||encoding==='42n1'||encoding==='23ni';
   const floatBits=encoding==='fl32'||encoding==='FL32'?32:encoding==='fl64'||encoding==='FL64'?64:undefined;
   const ima4 = encoding === 'ima4';
   const adp4 = encoding === 'ADP4';
   const dpcm = encoding === 'SDX2' || encoding === 'CBD2' ? encoding : undefined;
   const taggedPcmBits = encoding === 'in24' || encoding === '42n1' ? 24 : encoding === 'in32' || encoding === '23ni' ? 32 : undefined;
   const g711=encoding==='alaw'||encoding==='ALAW'?'alaw':encoding==='ulaw'||encoding==='ULAW'?'ulaw':undefined;
   if(aifc){
    if(encoding!=='NONE'&&encoding!=='twos'&&!unsigned&&!little&&!taggedPcmBits&&!floatBits&&!g711&&!ima4&&!adp4&&!dpcm)throw new Error('Unsupported AIFF-C encoding. Use NONE, twos, raw, sowt, in24, in32, 42n1, 23ni, fl32/FL32, fl64/FL64, ima4, ADP4, SDX2, CBD2 or G.711 A-law/μ-law.');
    const nameSize=1+bytes[start+22],padded=nameSize+nameSize%2;
    if(size!==22+padded||(nameSize%2&&bytes[start+22+nameSize]!==0))throw new Error('Invalid AIFF-C compression name or padding.');
   }
   const count=view.getUint16(start),declaredFrames=view.getUint32(start+2),bits=view.getUint16(start+6);
   if (unsigned && bits !== 8) throw new Error('AIFF-C raw requires 8-bit unsigned PCM.');
   if (taggedPcmBits !== undefined && bits !== taggedPcmBits)
    throw new Error(`AIFF-C ${encoding} requires ${taggedPcmBits}-bit PCM.`);
   if(floatBits&&bits!==floatBits)throw new Error(`AIFF-C ${encoding} requires ${floatBits}-bit floating-point samples.`);
   if (ima4 && bits !== 4 && bits !== 16) throw new Error('AIFF-C ima4 requires a 4-bit or 16-bit sample size.');
   if (adp4 && bits !== 4 && bits !== 16) throw new Error('AIFF-C ADP4 requires a 4-bit or 16-bit sample size.');
   if (dpcm && bits !== 8 && bits !== 16) throw new Error(`AIFF-C ${dpcm} requires an 8-bit or 16-bit sample size.`);
   const frames = declaredFrames * (ima4 ? ima4FramesPerPacket : adp4 ? 2 : 1);
   // Some writers describe the encoded width, others the decoded PCM width.
   if(g711&&bits!==8&&bits!==16)throw new Error('AIFF-C G.711 requires an 8-bit or 16-bit sample size.');
   const exponent=view.getUint16(start+8),high=view.getUint32(start+10),low=view.getUint32(start+14);
   // Accepted integer rates 8000..192000 have exponents 12..17. Check every
   // mantissa bit rather than rounding an extended-precision fractional rate.
   const shift=63-(exponent-16383),mantissa=(BigInt(high)<<32n)|BigInt(low);
   if(exponent<16395||exponent>16400||(high&0x80000000)===0||mantissa%(1n<<BigInt(shift))!==0n)throw new Error('Unsupported AIFF sample rate.');
   const sampleRate=Number(mantissa>>BigInt(shift));
   const uncompressed = encoding === 'NONE' || encoding === 'sowt' || unsigned;
   const supportedSize = uncompressed ? bits >= 1 && bits <= 32 : ima4 || adp4 || floatBits || [8, 16, 24, 32].includes(bits);
   const surroundSupported = count >= 3 && count <= 12 &&
     (uncompressed || encoding === 'twos' || taggedPcmBits !== undefined || floatBits !== undefined || g711 !== undefined);
   if(!supportedSize||(count!==1&&count!==2&&!surroundSupported)||!frames||sampleRate<8000||sampleRate>192000)throw new Error('AIFF requires supported mono, stereo, or tagged surround samples at 8000–192000 Hz.');
   if(frames*count*4>maxPcmBytes)throw new Error('AIFF decoded PCM exceeds the byte budget.');
   const storedBytes = Math.ceil(bits / 8);
   // Padding is in the least significant byte of the stored sample.
   const paddingMask = uncompressed ? (1 << (storedBytes * 8 - bits)) - 1 : 0;
   format={count,frames,encodedFrames:declaredFrames,sampleRate,width:ima4?ima4BytesPerPacket:adp4||g711||dpcm?1:storedBytes,paddingMask,little,unsigned,floating:floatBits!==undefined,ima4,adp4,dpcm,g711};
  }else if(kind==='FVER'&&aifc){
   if(version||size!==4||view.getUint32(start)!==0xa2805140)throw new Error('Invalid or duplicate AIFF-C format version.');
   version=true;
  }else if(kind==='CHAN'){
   // A second or malformed CHAN cannot safely determine a multichannel order.
   if (channelTag !== undefined || size < 12) {
    channelTag = -1;
    speakers = undefined;
   } else if (view.getUint32(start) === 0) {
    channelTag = 0;
    speakers = describedSpeakers(view, start, size);
   } else if (size === 12 && view.getUint32(start + 8) === 0) {
    channelTag = view.getUint32(start);
    channelBitmap = view.getUint32(start + 4);
   } else channelTag = -1;
  }else if(kind==='SSND'){
   if(data||size<8)throw new Error('Invalid or duplicate AIFF sound chunk.');
   const offset=view.getUint32(start),blockSize=view.getUint32(start+4);
   const audioStart=start+8+offset;
   if(offset>size-8||(blockSize!==0&&audioStart%blockSize!==0))throw new Error('Invalid AIFF sound offset or block alignment.');
   data={at:audioStart,size:size-8-offset,blockSize};
  }
  at=next;
 }
 if(aifc&&!version)throw new Error('Missing AIFF-C format version.');
 if(!format||!data)throw new Error('Missing or inconsistent AIFF audio data.');
 const encodedSize=format.encodedFrames*format.count*format.width;
 // The last disk block can extend beyond the frame count in COMM.
 const blockEnd=data.blockSize?Math.ceil(encodedSize/data.blockSize)*data.blockSize:encodedSize;
 if(data.size!==encodedSize&&data.size!==blockEnd)throw new Error('Missing or inconsistent AIFF audio data.');
 const {frames,sampleRate,count,width,paddingMask,little,unsigned,floating,g711}=format;
 const decodeCompanded = g711 === 'alaw' ? decodeALaw : g711 === 'ulaw' ? decodeMuLaw : undefined;
 if(count>2){
  const mask = speakers?.bitmap ?? (channelTag === (1 << 16) ? channelBitmap : namedDownmixMasks.get(channelTag ?? 0));
  const bitmapLayout = mask === undefined ? undefined : speakerBitmapLayout(mask, count);
  const readSample = decodeCompanded ? (at: number) => decodeCompanded(bytes[at]) / 32768 :
    floating ? (at: number) => readAiffFloat(view, at, width) :
    (at: number) => readAiffInteger(view, at, width, little, paddingMask, unsigned);
  const validateLfe = floating || paddingMask !== 0;
  if (bitmapLayout) {
   const channels = downmixSpeakerBitmap(data.at, frames, width, bitmapLayout, readSample, 1 / 32768, validateLfe, speakers?.order);
   return {frames,sampleRate,channels};
  }
  const order=channelTag!==undefined&&(channelTag&0xffff)===count?surroundOrders.get(channelTag):undefined;
  if(!order)throw new Error(`AIFF with ${count} channels requires a supported channel layout in its CHAN chunk.`);
  const channels = downmixAiffSurround(data.at, frames, count, width, readSample, validateLfe, order);
  return {frames,sampleRate,channels};
 }
 const channels=Array.from({length:count},()=>new Float32Array(frames));
 if (format.ima4) {
  decodeIma4Packets(view, data.at, channels);
  return { frames, sampleRate, channels };
 }
 if (format.adp4) {
  decodeAdp4(view, data.at, channels);
  return { frames, sampleRate, channels };
 }
 if (format.dpcm) {
  decodeAiffDpcm(view, data.at, channels, format.dpcm);
  return { frames, sampleRate, channels };
 }
 for(let frame=0;frame<frames;frame++)for(let channel=0;channel<count;channel++){
  const at=data.at+(frame*count+channel)*width;
  if(decodeCompanded){
   channels[channel][frame]=decodeCompanded(bytes[at])/32768;
   continue;
  }
  if(floating){
   const value=readAiffFloat(view,at,width);
   channels[channel][frame]=width===8?quantizePcm16(value):value;
   continue;
  }
  const value=readAiffInteger(view, at, width, little, paddingMask, unsigned);
  channels[channel][frame]=width===4?quantizePcm16(value):value;
 }
 return {frames,sampleRate,channels,...(floating&&width===4?{aiffFloat32:true as const}:{})};
}
