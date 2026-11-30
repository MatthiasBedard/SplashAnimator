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

/** Import admission for packed PCM8/16/24/32 and normalized IEEE float32/64. Stored project assets remain PCM16. */
export function decodePcmWav(bytes:Uint8Array,options:WavDecodeOptions={},pcm16Only=false){
  const {maxInputBytes=64*1024*1024,maxPcmBytes=128*1024*1024,maxChunks=10000}=options;
  for(const [value,limit] of [[maxInputBytes,64*1024*1024],[maxPcmBytes,128*1024*1024],[maxChunks,10000]])
    if(!Number.isSafeInteger(value)||value<1||value>limit)throw new Error('Invalid WAV decode budget.');
  if(!(bytes instanceof Uint8Array)||bytes.length<12||bytes.length>maxInputBytes)throw new Error('Invalid or oversized WAV input.');
  try{Object.getOwnPropertyDescriptor(ArrayBuffer.prototype,'byteLength')!.get!.call(bytes.buffer);}catch{throw new Error('WAV input must use a nonshared buffer.');}
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const text=(at:number)=>String.fromCharCode(bytes[at],bytes[at+1],bytes[at+2],bytes[at+3]);
  if(text(0)!=='RIFF'||text(8)!=='WAVE'||view.getUint32(4,true)!==bytes.length-8)throw new Error('Invalid WAV RIFF header or file length.');
  let format:{channels:number;sampleRate:number;blockAlign:number;bits:WavBitDepth;floating:boolean;extensible:boolean}|undefined,data:{at:number;size:number}|undefined,chunks=0;
  for(let at=12;at<bytes.length;){
    if(++chunks>maxChunks)throw new Error('WAV exceeds the chunk budget.');
    if(bytes.length-at<8)throw new Error('Truncated WAV chunk header.');
    const kind=text(at),size=view.getUint32(at+4,true),start=at+8,end=start+size,next=end+(size%2);
    if(end>bytes.length||next>bytes.length)throw new Error('Truncated WAV chunk or padding.');
    if(kind==='fmt '){
      if(format)throw new Error('Duplicate WAV format chunk.');
      if(size!==16&&size!==18&&(pcm16Only||size!==40))throw new Error('Unsupported WAV format extension.');
      const tag=view.getUint16(start,true),channels=view.getUint16(start+2,true),sampleRate=view.getUint32(start+4,true),rate=view.getUint32(start+8,true),blockAlign=view.getUint16(start+12,true),bits=view.getUint16(start+14,true);
      const extensible=tag===0xfffe&&!pcm16Only;let encoding=tag;
      if(extensible){
        if(size!==40||view.getUint16(start+16,true)!==22)throw new Error('Invalid extensible WAV format size.');
        if(view.getUint16(start+18,true)!==bits)throw new Error('Extensible WAV valid bits must fill the sample container.');
        encoding=view.getUint32(start+24,true);
        if(encoding!==1&&encoding!==3)throw new Error('Only PCM or IEEE float extensible WAV subformats are supported.');
        const pcmGuid=[encoding,0,0,0,0,0,16,0,128,0,0,170,0,56,155,113];
        if(pcmGuid.some((value,index)=>bytes[start+24+index]!==value))throw new Error('Invalid extensible WAV subformat GUID.');
        const mask=view.getUint32(start+20,true);
        if(mask!==0&&mask!==(channels===1?4:3))throw new Error('Extensible WAV requires mono center or stereo left/right channels.');
      }
      const validPcm=encoding===1&&(bits===16||(!pcm16Only&&(bits===24||bits===32||(bits===8&&!extensible))));
      const validFloat=!pcm16Only&&encoding===3&&(bits===32||bits===64);
      if((!validPcm&&!validFloat)||(size===40&&!extensible)||(size===18&&view.getUint16(start+16,true)!==0))throw new Error(pcm16Only?'Only PCM16 WAV encoding is supported.':'WAV encoding must be packed PCM (8, 16, 24 or 32 bits) or IEEE float (32 or 64 bits).');
      if((channels!==1&&channels!==2)||sampleRate<8000||sampleRate>192000||blockAlign!==channels*(bits/8)||rate!==sampleRate*blockAlign)throw new Error('Invalid WAV channels, sample rate or alignment.');
      format={channels,sampleRate,blockAlign,bits:bits as WavBitDepth,floating:encoding===3,extensible};
    }else if(kind==='data'){
      if(data)throw new Error('Duplicate WAV data chunk.');
      data={at:start,size};
    }
    at=next;
  }
  if(!format||!data||!data.size||data.size%format.blockAlign)throw new Error('Missing, empty or unaligned WAV audio data.');
  const frames=data.size/format.blockAlign;
  if(frames*format.channels*4>maxPcmBytes)throw new Error('WAV decoded PCM exceeds the byte budget.');
  const channels=Array.from({length:format.channels},()=>new Float32Array(frames));
  for(let i=0;i<frames;i++)for(let c=0;c<format.channels;c++){
    const at=data.at+i*format.blockAlign+c*(format.bits/8);
    if(format.floating){
      const value=format.bits===64?view.getFloat64(at,true):view.getFloat32(at,true);
      if(!Number.isFinite(value))throw new Error('Float WAV samples must be finite.');
      if(value< -1||value>1)throw new Error('Float WAV sample is outside the -1 to 1 range. Lower the source level before importing; samples are not clipped automatically.');
      // Quantize doubles at source precision before assigning to the Float32 buffer.
      channels[c][i]=format.bits===64?Math.min(32767,Math.max(-32768,Math.round(value*32768)))/32768:value;
      continue;
    }
    // Round integer32 before Float32 storage to avoid double rounding near PCM16 half steps.
    if(format.bits===32){channels[c][i]=Math.min(32767,Math.max(-32768,Math.floor(view.getInt32(at,true)/65536+.5)))/32768;continue;}
    channels[c][i]=format.bits===8?(view.getUint8(at)-128)/128:format.bits===16?view.getInt16(at,true)/32768:(view.getInt8(at+2)*65536+view.getUint16(at,true))/8388608;
  }
  return {channels,sampleRate:format.sampleRate,frames,bitsPerSample:format.bits,extensible:format.extensible};
}
