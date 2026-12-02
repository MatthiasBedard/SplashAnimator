import {afterEach,expect,it,vi} from 'vitest';
import {resamplePcm} from '../packages/audio/src/resample';
import {audioSampleRange} from '../packages/audio/src/pcm';
class Context {
 static instances:Context[]=[];copies:Float32Array[]=[];source={buffer:null as unknown,connect:vi.fn(),disconnect:vi.fn(),start:vi.fn(),stop:vi.fn()};destination={};
 resolve!:(value:unknown)=>void;reject!:(error:unknown)=>void;
 constructor(public numberOfChannels:number,public length:number,public sampleRate:number){Context.instances.push(this);}
 createBuffer(){return {copyToChannel:(data:Float32Array,i:number)=>{this.copies[i]=data.slice();}};}
 createBufferSource(){return this.source;}
 startRendering(){return new Promise((resolve,reject)=>{this.resolve=resolve;this.reject=reject;});}
 complete(samples:number[]){this.resolve({numberOfChannels:this.numberOfChannels,length:this.length,sampleRate:this.sampleRate,getChannelData:()=>new Float32Array(samples)});}
}
afterEach(()=>{vi.unstubAllGlobals();vi.useRealTimers();Context.instances=[];});
it('accepts a video-aligned endpoint within one sample of the ordinary conversion length', async () => {
 vi.stubGlobal('OfflineAudioContext', Context);
 const input = [new Float32Array(5)];
 await expect(resamplePcm(input,96000,48000,{outputFrames:1})).rejects.toThrow(/duration/);
 expect(Context.instances).toHaveLength(0);
 const pending = resamplePcm(input,96000,48000,{outputFrames:2});
 expect(Context.instances[0].length).toBe(2);
 Context.instances[0].complete([0,.25]);
 expect((await pending).channels[0]).toEqual(new Float32Array([0,.25]));
});
it('preserves independently rounded boundaries of a selected range with a two-sample adjustment', async () => {
 vi.stubGlobal('OfflineAudioContext', Context);
 const input = audioSampleRange(49, 86, 119.88, 64000);
 const output = audioSampleRange(49, 86, 119.88, 48000);
 const samples = [new Float32Array(input.end - input.start)];
 const outputFrames = output.end - output.start;
 expect(Math.round(samples[0].length * 48000 / 64000) - outputFrames).toBe(2);
 await expect(resamplePcm(samples, 64000, 48000, {outputFrames:outputFrames - 1})).rejects.toThrow(/duration/);
 expect(Context.instances).toHaveLength(0);
 const pending = resamplePcm(samples, 64000, 48000, {outputFrames});
 expect(Context.instances[0].length).toBe(outputFrames);
 Context.instances[0].complete(Array<number>(outputFrames).fill(0));
 expect((await pending).frames).toBe(outputFrames);
});
it('bounds the rounding adjustment when upsampling an exact timeline selection', async () => {
 vi.stubGlobal('OfflineAudioContext', Context);
 const input = audioSampleRange(2, 8, 29.97, 8000);
 const output = audioSampleRange(2, 8, 29.97, 48000);
 const samples = [new Float32Array(input.end - input.start)];
 const outputFrames = output.end - output.start;
 expect(outputFrames - samples[0].length * 6).toBe(4);
 await expect(resamplePcm(samples, 8000, 48000, {outputFrames: samples[0].length * 6 + 8})).rejects.toThrow(/duration/);
 expect(Context.instances).toHaveLength(0);
 const pending = resamplePcm(samples, 8000, 48000, {outputFrames});
 expect(Context.instances[0].length).toBe(9610);
 Context.instances[0].complete(Array<number>(outputFrames).fill(0));
 expect((await pending).frames).toBe(outputFrames);
});
it('waits without allocating a second renderer and respects waiting cancellation and deadlines',async()=>{
 vi.stubGlobal('OfflineAudioContext',Context);vi.useFakeTimers();
 const first=resamplePcm([new Float32Array(2)],8000,8000);
 const controller=new AbortController(),cancelled=resamplePcm([new Float32Array(2)],8000,16000,{waitForRenderer:true,signal:controller.signal});
 const cancelledCheck=expect(cancelled).rejects.toThrow();controller.abort();
 const timed=resamplePcm([new Float32Array(2)],8000,16000,{waitForRenderer:true,timeoutMs:10}),timedCheck=expect(timed).rejects.toThrow(/timed out/);
 const next=resamplePcm([new Float32Array([.5,-.5])],8000,16000,{waitForRenderer:true});
 await vi.advanceTimersByTimeAsync(25);await cancelledCheck;await timedCheck;expect(Context.instances).toHaveLength(1);
 Context.instances[0].complete([0,0]);await first;await vi.advanceTimersByTimeAsync(25);expect(Context.instances).toHaveLength(2);
 expect(Context.instances[1].copies[0]).toEqual(new Float32Array([.5,-.5]));Context.instances[1].complete([.5,0,-.5,0]);expect((await next).frames).toBe(4);
});
it('snapshots sources and reports normalized output without publishing native storage',async()=>{
 vi.stubGlobal('OfflineAudioContext',Context);const data=new Float32Array([0.5,-0.5]),pending=resamplePcm([data],8000,16000),context=Context.instances[0];data.fill(0);expect(context.copies[0]).toEqual(new Float32Array([0.5,-0.5]));context.complete([0,1.25,-1.5,0.25]);const result=await pending;expect(Array.from(result.channels[0])).toEqual([0,1,-1,0.25]);expect(result.peak).toBe(1.5);expect(result.clippedSamples).toBe(2);expect(context.source.disconnect).toHaveBeenCalledOnce();
});
it('cancels publication while holding admission until native rendering settles',async()=>{
 vi.stubGlobal('OfflineAudioContext',Context);const controller=new AbortController(),pending=resamplePcm([new Float32Array(2)],8000,8000,{signal:controller.signal}),context=Context.instances[0];controller.abort();await expect(pending).rejects.toThrow();await expect(resamplePcm([new Float32Array(2)],8000,8000)).rejects.toThrow(/still rendering/);context.complete([1,1]);await Promise.resolve();const retry=resamplePcm([new Float32Array(2)],8000,8000);Context.instances[1].complete([0,0]);expect((await retry).frames).toBe(2);
});
it('rejects invalid original input before allocation and discards deadline output',async()=>{
 vi.stubGlobal('OfflineAudioContext',Context);for(const data of [new Float32Array([NaN]),new Float32Array([2]),new Float32Array(new SharedArrayBuffer(4))])await expect(resamplePcm([data],8000,8000)).rejects.toThrow();await expect(resamplePcm([new Float32Array(2)],8000,16000,{maxBytes:8})).rejects.toThrow(/budgets/);expect(Context.instances).toHaveLength(0);
 vi.useFakeTimers();const pending=resamplePcm([new Float32Array(2)],8000,8000,{timeoutMs:10}),assertion=expect(pending).rejects.toThrow(/timed out/);await vi.advanceTimersByTimeAsync(10);await assertion;Context.instances[0].complete([0,0]);await Promise.resolve();
});
