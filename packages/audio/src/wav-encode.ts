import { MAX_AUDIO_FILE_BYTES, MAX_AUDIO_PCM_BYTES } from '../../document/src/audio-limits';
export type WavPcmBits = 8 | 16 | 24 | 32;

export interface WavEncodeOptions {
 /** Complete output including RIFF headers and padding. Defaults to 64 MiB. */
 maxBytes?:number;
 bitDepth?:WavPcmBits;
 floating?:boolean;
}

export function wavEncodingLayout(frames:number,count:number,bitDepth:WavPcmBits,floating:boolean){
 if(bitDepth!==8&&bitDepth!==16&&bitDepth!==24&&bitDepth!==32)throw Error('Invalid WAV bit depth.');
 if(typeof floating!=='boolean'||floating&&bitDepth!==32)throw Error('Floating-point WAV requires 32 bits per sample.');
 const headerBytes=floating?58:44,dataBytes=frames*count*(bitDepth/8);
 return {headerBytes,dataBytes,total:headerBytes+dataBytes+dataBytes%2};
}
function prepare(channels:readonly Float32Array[],sampleRate:number,options:WavEncodeOptions,signal?:AbortSignal){
 signal?.throwIfAborted();
 const {maxBytes=64*1024*1024,bitDepth=16,floating=false}=options;
 if(!Number.isInteger(sampleRate)||sampleRate<8000||sampleRate>192000)throw new Error('Invalid WAV sample rate.');
 if(!Array.isArray(channels)||channels.length<1||channels.length>2)throw new Error('WAV requires mono or stereo channels.');
 if(!Number.isSafeInteger(maxBytes)||maxBytes<44||maxBytes>MAX_AUDIO_FILE_BYTES)throw new Error('Invalid WAV output budget.');
 const sources=[...channels],tag=Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Float32Array.prototype),Symbol.toStringTag)!.get!;
 const bufferLength=Object.getOwnPropertyDescriptor(ArrayBuffer.prototype,'byteLength')!.get!;
 let frames=0;
 for(const source of sources){
  if(tag.call(source)!=='Float32Array'||!source.length)throw new Error('WAV channels must be nonempty Float32 PCM.');
  try{bufferLength.call(source.buffer);}catch{throw new Error('WAV channels require nonshared buffers.');}
  if(frames&&source.length!==frames)throw new Error('WAV channels must have equal lengths.');frames=source.length;
 }
 const count=sources.length,layout=wavEncodingLayout(frames,count,bitDepth,floating);
 if(frames*count*4>MAX_AUDIO_PCM_BYTES)throw new Error('WAV source PCM exceeds byte budget.');
 if(!Number.isSafeInteger(layout.total)||layout.total>maxBytes)throw new Error('WAV output exceeds byte budget.');
 for(const source of sources)for(let i=0;i<frames;i++){
  if(i%16384===0)signal?.throwIfAborted();
  const sample=source[i];if(!Number.isFinite(sample)||sample<-1||sample>1)throw new Error('WAV samples must be finite and normalized.');
 }
 return {sources,frames,count,bitDepth,floating,...layout};
}
export function wavEncodingHeader(count:number,sampleRate:number,frames:number,bitDepth:WavPcmBits,floating:boolean){
 const {headerBytes,dataBytes,total}=wavEncodingLayout(frames,count,bitDepth,floating);
 const bytes=new Uint8Array(headerBytes),view=new DataView(bytes.buffer);
 const ascii=(at:number,text:string)=>{for(let i=0;i<text.length;i++)bytes[at+i]=text.charCodeAt(i);};
 ascii(0,'RIFF');view.setUint32(4,total-8,true);ascii(8,'WAVE');ascii(12,'fmt ');view.setUint32(16,floating?18:16,true);
 view.setUint16(20,floating?3:1,true);view.setUint16(22,count,true);view.setUint32(24,sampleRate,true);view.setUint32(28,sampleRate*count*(bitDepth/8),true);
 view.setUint16(32,count*(bitDepth/8),true);view.setUint16(34,bitDepth,true);
 if(floating){
  // WAVEFORMATEX has a zero cbSize, followed by the fact chunk's frame count.
  ascii(38,'fact');view.setUint32(42,4,true);view.setUint32(46,frames,true);
 }
 ascii(headerBytes-8,'data');view.setUint32(headerBytes-4,dataBytes,true);
 return bytes;
}
function samples(sources:readonly Float32Array[],first:number,last:number,bytes:Uint8Array,offset:number,bitDepth:WavPcmBits,floating:boolean){
 const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 const scale=2**(bitDepth-1);
 for(let frame=first;frame<last;frame++)for(const source of sources){
  if(floating){view.setFloat32(offset,source[frame],true);offset+=4;continue;}
  const value=Math.min(scale-1,Math.max(-scale,Math.round(source[frame]*scale)));
  if(bitDepth===8)bytes[offset]=value+128;
  else if(bitDepth===16)view.setInt16(offset,value,true);
  else if(bitDepth===32)view.setInt32(offset,value,true);
  else {bytes[offset]=value&255;bytes[offset+1]=(value>>8)&255;bytes[offset+2]=(value>>16)&255;}
  offset+=bitDepth/8;
 }
}
/** Encode normalized mono/stereo planar audio as integer PCM or IEEE Float32 RIFF/WAVE.
 * Quantization rounds at the selected signed bit depth, saturating positive full scale. No dither,
 * resampling, gain, hidden normalization or source mutation. Source buffers must
 * stay stable for this synchronous call. Validate all samples before allocation.
 */
export function encodePcmWav(channels:readonly Float32Array[],sampleRate:number,options:WavEncodeOptions={}):Uint8Array{
 const {sources,frames,count,headerBytes,total,bitDepth,floating}=prepare(channels,sampleRate,options);
 const bytes=new Uint8Array(total);bytes.set(wavEncodingHeader(count,sampleRate,frames,bitDepth,floating));
 samples(sources,0,frames,bytes,headerBytes,bitDepth,floating);return bytes;
}
export interface WavChunkOptions extends WavEncodeOptions {signal?:AbortSignal;chunkFrames?:number}
/** Emits owned header and interleaved PCM blocks without retaining complete output.
 * All input samples validate before the first write. Input must remain stable until return;
 * sinks may retain/mutate/transfer emitted chunks, but must not mutate the source channels.
 * Sinks must be synchronous and discard all provisional bytes on any failure. Cancellation
 * is checked between validation/encoding blocks; this synchronous function does not yield.
 */
export function writePcm16Wav(channels:readonly Float32Array[],sampleRate:number,write:(chunk:Uint8Array)=>void,options:WavChunkOptions={}){
 if(typeof write!=='function')throw new Error('Invalid WAV chunk writer options.');
 const chunks=createPcm16WavChunks(channels,sampleRate,options);
 try{
  while(true){
   const next=chunks.next();if(next.done)return next.value;
   const result:unknown=write(next.value);
   if(result!==null&&(typeof result==='object'||typeof result==='function')&&typeof (result as PromiseLike<unknown>).then==='function'){
    void Promise.resolve(result).catch(()=>{});throw new Error('WAV chunk sinks must be synchronous.');
   }
   options.signal?.throwIfAborted();
  }
 }finally{chunks.return();}
}
/** Validates eagerly, then encodes only the next requested block. Call return() on failure.
 * Source views remain borrowed and must stay stable; a worker must own transferred inputs.
 * The final receipt follows the last chunk only when the caller requests the next result.
 */
export function createPcmWavChunks(channels:readonly Float32Array[],sampleRate:number,options:WavChunkOptions={}){
 const {signal,chunkFrames=16384}=options;
 if(!Number.isSafeInteger(chunkFrames)||chunkFrames<1||chunkFrames>16384)throw new Error('Invalid WAV chunk writer options.');
 const {sources,frames,count,dataBytes,total,bitDepth,floating}=prepare(channels,sampleRate,options,signal);
 function* generate(){
  try{
   signal?.throwIfAborted();yield wavEncodingHeader(count,sampleRate,frames,bitDepth,floating);
   for(let first=0;first<frames;first+=chunkFrames){
    signal?.throwIfAborted();const last=Math.min(frames,first+chunkFrames),bytes=new Uint8Array((last-first)*count*(bitDepth/8));
    samples(sources,first,last,bytes,0,bitDepth,floating);yield bytes;
   }
   if(dataBytes%2){signal?.throwIfAborted();yield new Uint8Array(1);}
   signal?.throwIfAborted();return {bytesWritten:total,frames,sampleRate,channelCount:count};
  }finally{sources.length=0;}
 }
 const iterator=generate();
 return {next:()=>iterator.next(),return:()=>{sources.length=0;return iterator.return(undefined as never);}};
}

/** Stored project audio always uses PCM16. */
export function encodePcm16Wav(channels:readonly Float32Array[],sampleRate:number,options:WavEncodeOptions={}){return encodePcmWav(channels,sampleRate,{...options,bitDepth:16,floating:false});}
export function createPcm16WavChunks(channels:readonly Float32Array[],sampleRate:number,options:WavChunkOptions={}){return createPcmWavChunks(channels,sampleRate,{...options,bitDepth:16,floating:false});}
