import type {WavDecodeOptions} from './wav';
/** Strict uncompressed, big-endian PCM8/16/24 AIFF. Admit all chunks and budgets before allocating PCM. */
export function decodePcmAiff(bytes:Uint8Array,options:WavDecodeOptions={}){
 const {maxInputBytes=64*1024*1024,maxPcmBytes=128*1024*1024,maxChunks=10000}=options;
 for(const [value,limit] of [[maxInputBytes,64*1024*1024],[maxPcmBytes,128*1024*1024],[maxChunks,10000]])
  if(!Number.isSafeInteger(value)||value<1||value>limit)throw new Error('Invalid AIFF decode budget.');
 if(!(bytes instanceof Uint8Array)||bytes.length<12||bytes.length>maxInputBytes)throw new Error('Invalid or oversized AIFF input.');
 try{Object.getOwnPropertyDescriptor(ArrayBuffer.prototype,'byteLength')!.get!.call(bytes.buffer);}catch{throw new Error('AIFF input must use a nonshared buffer.');}
 const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 const text=(at:number)=>String.fromCharCode(...bytes.subarray(at,at+4));
 if(text(0)!=='FORM'||text(8)!=='AIFF'||view.getUint32(4)!==bytes.length-8)throw new Error('Expected uncompressed AIFF; AIFF-C is not supported.');
 let format:{count:number;frames:number;sampleRate:number;width:number}|undefined,data:{at:number;size:number}|undefined,chunks=0;
 for(let at=12;at<bytes.length;){
  if(++chunks>maxChunks)throw new Error('AIFF exceeds the chunk budget.');
  if(bytes.length-at<8)throw new Error('Truncated AIFF chunk header.');
  const kind=text(at),size=view.getUint32(at+4),start=at+8,end=start+size,next=end+size%2;
  if(next>bytes.length)throw new Error('Truncated AIFF chunk or padding.');
  if(kind==='COMM'){
   if(format||size!==18)throw new Error('Invalid or duplicate AIFF common chunk.');
   const count=view.getUint16(start),frames=view.getUint32(start+2),bits=view.getUint16(start+6);
   const exponent=view.getUint16(start+8),high=view.getUint32(start+10),low=view.getUint32(start+14);
   // Accepted integer rates 8000..192000 have exponents 12..17. Check every
   // mantissa bit rather than rounding an extended-precision fractional rate.
   const shift=63-(exponent-16383),mantissa=(BigInt(high)<<32n)|BigInt(low);
   if(exponent<16395||exponent>16400||(high&0x80000000)===0||mantissa%(1n<<BigInt(shift))!==0n)throw new Error('Unsupported AIFF sample rate.');
   const sampleRate=Number(mantissa>>BigInt(shift));
   if((bits!==8&&bits!==16&&bits!==24)||(count!==1&&count!==2)||!frames||sampleRate<8000||sampleRate>192000)throw new Error('AIFF requires mono or stereo 8-bit, 16-bit or 24-bit PCM at 8000–192000 Hz.');
   if(frames*count*4>maxPcmBytes)throw new Error('AIFF decoded PCM exceeds the byte budget.');
   format={count,frames,sampleRate,width:bits/8};
  }else if(kind==='SSND'){
   if(data||size<8)throw new Error('Invalid or duplicate AIFF sound chunk.');
   const offset=view.getUint32(start),blockSize=view.getUint32(start+4);
   if(offset>size-8||blockSize!==0)throw new Error('Unsupported AIFF sound offset or block alignment.');
   data={at:start+8+offset,size:size-8-offset};
  }
  at=next;
 }
 if(!format||!data||data.size!==format.frames*format.count*format.width)throw new Error('Missing or inconsistent AIFF audio data.');
 const {frames,sampleRate,count,width}=format,channels=Array.from({length:count},()=>new Float32Array(frames));
 for(let frame=0;frame<frames;frame++)for(let channel=0;channel<count;channel++){
  const at=data.at+(frame*count+channel)*width;
  channels[channel][frame]=width===1?view.getInt8(at)/128:width===2?view.getInt16(at)/32768:(view.getInt8(at)*65536+view.getUint16(at+1))/8388608;
 }
 return {frames,sampleRate,channels};
}
