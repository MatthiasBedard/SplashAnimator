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
 expect(()=>encodePcmWav([new Float32Array([0])],8000,{bitDepth:32 as 24})).toThrow(/bit depth/);
});
it('validates real PCM24 worker protocol including odd data padding and receipts',async()=>{
 class Worker {
  onmessage:((event:{data:unknown})=>void)|null=null;onerror=null;onmessageerror=null;terminate=vi.fn();processor=createWavChunkProcessor();
  postMessage(message:Record<string,unknown>){queueMicrotask(()=>{const data=message.type?this.processor.process(message):{ok:true,bytes:encodePcmWav(message.channels as Float32Array[],message.sampleRate as number,message.options as {bitDepth:24})};this.onmessage?.({data});});}
 }
 vi.stubGlobal('Worker',Worker);const input=[new Float32Array([-.123456,0,.123456])],parts:number[]=[];
 const full=await encodePcmWavAsync(input,8000,{bitDepth:24}),receipt=await streamPcmWav(input,8000,b=>{parts.push(...b);},{bitDepth:24,chunkFrames:2});
 expect(Uint8Array.from(parts)).toEqual(full);expect(receipt.bytesWritten).toBe(54);expect(full[53]).toBe(0);
 await expect(encodePcmWavAsync(input,8000,{bitDepth:24,maxBytes:53})).rejects.toThrow(/budget/);
 await expect(streamPcmWav(input,8000,()=>{},{bitDepth:24,signal:AbortSignal.abort()})).rejects.toThrow();
});
