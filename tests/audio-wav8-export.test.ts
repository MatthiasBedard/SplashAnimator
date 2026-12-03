import {expect,it,vi,afterEach} from 'vitest';
import {encodePcmWav,encodePcm16Wav,createPcmWavChunks} from '../packages/audio/src/wav-encode';
import {streamPcmWav} from '../packages/audio/src/wav-chunk-async';
import {encodePcmWavAsync} from '../packages/audio/src/wav-encode-async';
import {createWavChunkProcessor} from '../packages/audio/src/wav-chunk-processor';
import {MAX_AUDIO_PCM_BYTES} from '../packages/document/src/audio-limits';
afterEach(()=>vi.unstubAllGlobals());
it('enforces the source PCM cap before copying or starting a worker',async()=>{
 const source=new Float32Array(MAX_AUDIO_PCM_BYTES/8+1),channels=[source,source];
 const worker=vi.fn();vi.stubGlobal('Worker',worker);
 expect(()=>encodePcmWav(channels,8000,{bitDepth:8})).toThrow(/source PCM.*budget/);
 expect(()=>createPcmWavChunks(channels,8000,{bitDepth:8})).toThrow(/source PCM.*budget/);
 await expect(encodePcmWavAsync(channels,8000,{bitDepth:8})).rejects.toThrow(/source PCM.*budget/);
 await expect(streamPcmWav(channels,8000,()=>{},{bitDepth:8})).rejects.toThrow(/source PCM.*budget/);
 expect(worker).not.toHaveBeenCalled();
});
it('exports unsigned PCM8 with silence at 128, saturation, stereo interleaving and odd padding',()=>{
 for(const count of [1,2]){
  const input=[new Float32Array([-1,-.5,-1/256,0,1/256,.99,1]),new Float32Array([1,.5,0,-1,0,-.5,1])].slice(0,count),before=input.map(c=>c.slice());
  const encoded=encodePcmWav(input,8000,{bitDepth:8}),view=new DataView(encoded.buffer),data=7*count;
  const left=[0,64,128,128,129,255,255],right=[255,192,128,0,128,64,255];
  expect([...encoded.slice(44,44+data)]).toEqual(left.flatMap((n,i)=>count===1?[n]:[n,right[i]]));
  expect(encoded.length).toBe(44+data+data%2);expect(view.getUint32(4,true)).toBe(encoded.length-8);expect(view.getUint32(40,true)).toBe(data);
  expect(view.getUint16(34,true)).toBe(8);expect(view.getUint16(32,true)).toBe(count);expect(view.getUint32(28,true)).toBe(8000*count);
  if(data%2)expect(encoded.at(-1)).toBe(0);
  const iterator=createPcmWavChunks(input,8000,{bitDepth:8,chunkFrames:2}),parts:number[]=[];let next;
  while(!(next=iterator.next()).done)parts.push(...next.value);expect(Uint8Array.from(parts)).toEqual(encoded);expect(next.value.bytesWritten).toBe(encoded.length);
  expect(input).toEqual(before);expect(()=>encodePcmWav(input,8000,{bitDepth:8,maxBytes:encoded.length-1})).toThrow(/budget/);
  expect(new DataView(encodePcm16Wav(input,8000,{bitDepth:8}).buffer).getUint16(34,true)).toBe(16);
 }
 expect(()=>encodePcmWav([new Float32Array([NaN])],8000,{bitDepth:8})).toThrow(/finite/);
});
it('preserves PCM8 worker header, chunk padding and transaction receipts',async()=>{
 class Worker {
  onmessage:((event:{data:unknown})=>void)|null=null;onerror=null;onmessageerror=null;terminate=vi.fn();processor=createWavChunkProcessor();
  postMessage(message:Record<string,unknown>){queueMicrotask(()=>{const data=message.type?this.processor.process(message):{ok:true,bytes:encodePcmWav(message.channels as Float32Array[],message.sampleRate as number,message.options as {bitDepth:8})};this.onmessage?.({data});});}
 }
 vi.stubGlobal('Worker',Worker);const input=[new Float32Array([-1,0,1])],parts:number[]=[];
 const full=await encodePcmWavAsync(input,8000,{bitDepth:8}),receipt=await streamPcmWav(input,8000,b=>{parts.push(...b);},{bitDepth:8,chunkFrames:2});
 expect(Uint8Array.from(parts)).toEqual(full);expect(receipt.bytesWritten).toBe(48);expect([...full.slice(44)]).toEqual([0,128,255,0]);
 await expect(encodePcmWavAsync(input,8000,{bitDepth:8,maxBytes:47})).rejects.toThrow(/budget/);
 await expect(streamPcmWav(input,8000,()=>{},{bitDepth:8,signal:AbortSignal.abort()})).rejects.toThrow();
});
