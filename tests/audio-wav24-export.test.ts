import {expect,it,vi,afterEach} from 'vitest';
import {encodePcmWav,createPcmWavChunks} from '../packages/audio/src/wav-encode';
import {streamPcmWav} from '../packages/audio/src/wav-chunk-async';
import {encodePcmWavAsync} from '../packages/audio/src/wav-encode-async';
import {createWavChunkProcessor} from '../packages/audio/src/wav-chunk-processor';
afterEach(()=>vi.unstubAllGlobals());
it('encodes exact PCM24 samples and RIFF padding in complete and streamed output',()=>{
 for(const count of [1,2]){
  const input=Array.from({length:count},()=>new Float32Array([-1,-.5,-1/16777216,0,1/16777216,.123456,1])),before=input.map(c=>c.slice());
  const bytes=encodePcmWav(input,44100,{bitDepth:24}),v=new DataView(bytes.buffer),data=7*count*3;
  expect(bytes.length).toBe(44+data+data%2);expect(v.getUint32(40,true)).toBe(data);expect(v.getUint16(34,true)).toBe(24);expect(v.getUint16(32,true)).toBe(count*3);
  for(let i=0;i<7*count;i++){const at=44+i*3,n=(bytes[at]|bytes[at+1]<<8|bytes[at+2]<<16)<<8>>8;expect(n).toBe(Math.min(8388607,Math.max(-8388608,Math.round(input[i%count][Math.floor(i/count)]*8388608)))||0);}
  const iterator=createPcmWavChunks(input,44100,{bitDepth:24,chunkFrames:2}),parts:number[]=[];let next;
  while(!(next=iterator.next()).done)parts.push(...next.value);expect(Uint8Array.from(parts)).toEqual(bytes);expect(next.value.bytesWritten).toBe(bytes.length);expect(input).toEqual(before);
  expect(()=>encodePcmWav(input,44100,{bitDepth:24,maxBytes:bytes.length-1})).toThrow(/budget/);
 }
 expect(()=>encodePcmWav([new Float32Array([NaN])],8000,{bitDepth:24})).toThrow(/finite/);
 expect(()=>encodePcmWav([new Float32Array([0])],8000,{bitDepth:64 as 24})).toThrow(/bit depth/);
});
it('encodes signed PCM32 endpoints and low-level stereo samples without overflow',()=>{
 const left=Float32Array.from([-1,-.5,-1/2147483648,0,1]);
 const right=Float32Array.from([1,.5,1/2147483648,0,-1]);
 const bytes=encodePcmWav([left,right],48000,{bitDepth:32});
 const view=new DataView(bytes.buffer);
 expect([view.getUint16(20,true),view.getUint16(32,true),view.getUint16(34,true),view.getUint32(40,true),bytes.length])
  .toEqual([1,8,32,40,84]);
 expect(Array.from({length:10},(_,i)=>view.getInt32(44+i*4,true)))
  .toEqual([-2147483648,2147483647,-1073741824,1073741824,-1,1,0,0,2147483647,-2147483648]);
 expect(()=>encodePcmWav([left,right],48000,{bitDepth:32,maxBytes:83})).toThrow(/budget/);
 expect(()=>encodePcmWav([new Float32Array([1.1])],48000,{bitDepth:32})).toThrow(/normalized/);
});
it('writes a canonical Float32 WAV including its frame count and exact unquantized interleaving',()=>{
 const left=Float32Array.from([-1,-0,1e-10,1]);
 const right=Float32Array.from([1,-1e-10,.123456,0]);
 const options={bitDepth:32,floating:true} as const;
 const bytes=encodePcmWav([left,right],44100,options),view=new DataView(bytes.buffer);
 expect([view.getUint32(4,true),view.getUint32(16,true),view.getUint16(20,true),view.getUint16(36,true),view.getUint32(46,true),view.getUint32(54,true)])
  .toEqual([82,18,3,0,4,32]);
 expect(Array.from({length:8},(_,i)=>view.getFloat32(58+i*4,true))).toEqual(Array.from({length:4},(_,i)=>[left[i],right[i]]).flat());
 expect(()=>encodePcmWav([left,right],44100,{...options,maxBytes:89})).toThrow(/budget/);
 expect(()=>encodePcmWav([left,right],44100,{bitDepth:24,floating:true})).toThrow(/requires 32 bits/);
 expect(()=>encodePcmWav([Float32Array.from([NaN])],44100,options)).toThrow(/finite and normalized/);
});
for(const {bitDepth,floating,expected} of [{bitDepth:24,floating:false,expected:54},{bitDepth:32,floating:false,expected:56},{bitDepth:32,floating:true,expected:70}] as const)
it(`validates ${floating?'Float32':`PCM${bitDepth}`} worker protocol, data size and receipts`,async()=>{
 let corruptHeader=false;
 class Worker {
  onmessage:((event:{data:unknown})=>void)|null=null;onerror=null;onmessageerror=null;terminate=vi.fn();processor=createWavChunkProcessor();
  postMessage(message:Record<string,unknown>){queueMicrotask(()=>{
   const data=message.type?this.processor.process(message):{ok:true,bytes:encodePcmWav(message.channels as Float32Array[],message.sampleRate as number,message.options as {bitDepth:typeof bitDepth;floating:boolean})};
   if(corruptHeader&&data.bytes&&data.bytes.length>46)data.bytes[46]^=1;
   this.onmessage?.({data});
  });}
 }
 vi.stubGlobal('Worker',Worker);const input=[new Float32Array([-.123456,0,.123456])],parts:number[]=[];
 const full=await encodePcmWavAsync(input,8000,{bitDepth,floating}),receipt=await streamPcmWav(input,8000,b=>{parts.push(...b);},{bitDepth,floating,chunkFrames:2});
 expect(Uint8Array.from(parts)).toEqual(full);expect(receipt.bytesWritten).toBe(expected);
 if(bitDepth===24)expect(full[53]).toBe(0);
 await expect(encodePcmWavAsync(input,8000,{bitDepth,floating,maxBytes:expected-1})).rejects.toThrow(/budget/);
 await expect(streamPcmWav(input,8000,()=>{},{bitDepth,floating,signal:AbortSignal.abort()})).rejects.toThrow();
 if(floating){
  corruptHeader=true;
  const sink=vi.fn();
  await expect(encodePcmWavAsync(input,8000,{bitDepth,floating})).rejects.toThrow(/encoding header/);
  await expect(streamPcmWav(input,8000,sink,{bitDepth,floating})).rejects.toThrow(/encoding header/);
  expect(sink).not.toHaveBeenCalled();
 }
});
