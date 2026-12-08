import {afterEach,expect,it,vi} from 'vitest';
import {mixTimelinePcm} from '../packages/audio/src/pcm';
import {mixTimelinePcmAsync} from '../packages/audio/src/pcm-async';
const options={startFrame:0,endFrame:4,fps:8000,sampleRate:8000,channelCount:1 as const};
const clips=()=>[{startFrame:0,sampleRate:8000,channels:[new Float32Array([0.5,-0.5])]}];
class FakeWorker{
 static instances:FakeWorker[]=[];
 onmessage:((event:{data:unknown})=>void)|null=null;onerror:((event:{preventDefault:()=>void})=>void)|null=null;onmessageerror:(()=>void)|null=null;
 terminate=vi.fn();postMessage=vi.fn();constructor(){FakeWorker.instances.push(this);}
}
afterEach(()=>{vi.unstubAllGlobals();vi.useRealTimers();FakeWorker.instances=[];});
it('owns balance points across worker handoff and bounds the point count before cloning',async()=>{
 vi.stubGlobal('Worker',FakeWorker);
 const source=[{...clips()[0],loopToEnd:true,balanceEnvelope:[{sample:0,balance:-1},{sample:1,balance:1}]}];
 const pending=mixTimelinePcmAsync(source,{...options,channelCount:2,convertChannels:true}),worker=FakeWorker.instances[0],payload=worker.postMessage.mock.calls[0][0];
 source[0].balanceEnvelope[0].balance=1;expect(payload.clips[0].balanceEnvelope[0].balance).toBe(-1);
 worker.onmessage!({data:{ok:true,result:mixTimelinePcm(payload.clips,payload.options)}});
 expect((await pending).channels).toEqual([new Float32Array([.5,0,.5,0]),new Float32Array([0,-.5,0,-.5])]);
 await expect(mixTimelinePcmAsync([{...clips()[0],balanceEnvelope:Array(9).fill({sample:0,balance:1})}],options)).rejects.toThrow(/balance envelope/);
 expect(FakeWorker.instances).toHaveLength(1);
});
it('snapshots the loop flag and preserves selected-range phase through the worker',async()=>{
 vi.stubGlobal('Worker',FakeWorker);const source=[{...clips()[0],loopToEnd:true}];
 const pending=mixTimelinePcmAsync(source,{...options,startFrame:3,endFrame:6}),worker=FakeWorker.instances[0];
 const payload=worker.postMessage.mock.calls[0][0];source[0].loopToEnd=false;expect(payload.clips[0].loopToEnd).toBe(true);
 worker.onmessage!({data:{ok:true,result:mixTimelinePcm(payload.clips,payload.options)}});
 expect((await pending).channels[0]).toEqual(new Float32Array([-.5,.5,-.5]));expect(worker.terminate).toHaveBeenCalledOnce();
});
it('detaches volume point records before the worker and bounds their clone size',async()=>{
 vi.stubGlobal('Worker',FakeWorker);
 const source=[{...clips()[0],volumeEnvelope:[{sample:0,gain:.5},{sample:1,gain:0}]}];
 const pending=mixTimelinePcmAsync(source,options),worker=FakeWorker.instances[0];
 const payload=worker.postMessage.mock.calls[0][0];source[0].volumeEnvelope[0].gain=1;
 expect(payload.clips[0].volumeEnvelope[0].gain).toBe(.5);
 worker.onmessage!({data:{ok:true,result:mixTimelinePcm(payload.clips,payload.options)}});
 expect((await pending).channels[0]).toEqual(new Float32Array([.25,0,0,0]));expect(worker.terminate).toHaveBeenCalledOnce();
 await expect(mixTimelinePcmAsync([{...clips()[0],volumeEnvelope:Array(33).fill({sample:0,gain:1})}],options)).rejects.toThrow(/envelope/);
 expect(FakeWorker.instances).toHaveLength(1);
});
it('snapshots balance without mutating or detaching source channels',async()=>{
 vi.stubGlobal('Worker',FakeWorker);
 const source=[{...clips()[0],balance:-1}],pending=mixTimelinePcmAsync(source,{...options,channelCount:2,convertChannels:true}),worker=FakeWorker.instances[0];
 const payload=worker.postMessage.mock.calls[0][0];source[0].balance=1;
 expect(payload.clips[0].balance).toBe(-1);
 worker.onmessage!({data:{ok:true,result:mixTimelinePcm(payload.clips,payload.options)}});
 expect((await pending).channels).toEqual([new Float32Array([.5,-.5,0,0]),new Float32Array(4)]);
 expect(source[0].channels[0]).toEqual(new Float32Array([.5,-.5]));expect(worker.terminate).toHaveBeenCalledOnce();
});
it('snapshots repeat counts without expanding or detaching source buffers',async()=>{
 vi.stubGlobal('Worker',FakeWorker);
 const source=[{...clips()[0],repeatCount:2}],pending=mixTimelinePcmAsync(source,options),worker=FakeWorker.instances[0];
 const payload=worker.postMessage.mock.calls[0][0];source[0].repeatCount=1;
 expect(payload.clips[0].repeatCount).toBe(2);expect(payload.clips[0].channels[0].length).toBe(2);
 worker.onmessage!({data:{ok:true,result:mixTimelinePcm(payload.clips,payload.options)}});
 expect((await pending).channels[0]).toEqual(new Float32Array([.5,-.5,.5,-.5]));
 expect(source[0].channels[0]).toEqual(new Float32Array([.5,-.5]));expect(worker.terminate).toHaveBeenCalledOnce();
});
it('carries a detached out-point snapshot into the worker without trimming caller buffers',async()=>{
 vi.stubGlobal('Worker',FakeWorker);
 const source=[{...clips()[0],endSamples:1}],pending=mixTimelinePcmAsync(source,options),worker=FakeWorker.instances[0];
 const payload=worker.postMessage.mock.calls[0][0];source[0].endSamples=2;
 expect(payload.clips[0].endSamples).toBe(1);
 const result=mixTimelinePcm(payload.clips,payload.options);
 worker.onmessage!({data:{ok:true,result}});
 expect((await pending).channels[0]).toEqual(new Float32Array([.5,0,0,0]));
 expect(source[0].channels[0]).toEqual(new Float32Array([.5,-.5]));
 expect(worker.terminate).toHaveBeenCalledOnce();
});
it('cleans up after success, malformed samples, failures, cancellation and message errors',async()=>{
 vi.stubGlobal('Worker',FakeWorker);
 for(const mode of ['success','nan','length','failure','cancel','error','messageerror']){
  const source=clips(),controller=new AbortController(),pending=mixTimelinePcmAsync(source,options,{signal:controller.signal}),worker=FakeWorker.instances.at(-1)!;
  const result=mixTimelinePcm(source,options),assertion=mode==='success'?expect(pending).resolves.toEqual(result):expect(pending).rejects.toThrow();
  if(mode==='nan')result.channels[0][0]=NaN;if(mode==='length')result.channels[0]=new Float32Array(1);
  if(['success','nan','length'].includes(mode))worker.onmessage!({data:{ok:true,result}});
  if(mode==='failure')worker.onmessage!({data:{ok:false,error:'mix failed'}});
  if(mode==='cancel')controller.abort(new Error('cancel mix'));
  if(mode==='error')worker.onerror!({preventDefault:()=>{}});if(mode==='messageerror')worker.onmessageerror!();
  await assertion;expect(worker.terminate).toHaveBeenCalledOnce();expect(worker.onmessage).toBeNull();expect(source[0].channels[0].length).toBe(2);
 }
});
it('rejects input backing-buffer budgets and preabort before worker creation',async()=>{
 vi.stubGlobal('Worker',FakeWorker);
 const source=clips();source[0].channels=[new Float32Array(new ArrayBuffer(1024),0,1)];
 await expect(mixTimelinePcmAsync(source,options,{maxInputBytes:4})).rejects.toThrow(/clone byte budget/);
 await expect(mixTimelinePcmAsync(clips(),options,{signal:AbortSignal.abort()})).rejects.toThrow();
 await expect(mixTimelinePcmAsync(clips(),options,{timeoutMs:0})).rejects.toThrow(/deadline/);
 expect(FakeWorker.instances).toHaveLength(0);
});
it('terminates expired jobs and ignores late results',async()=>{
 vi.stubGlobal('Worker',FakeWorker);vi.useFakeTimers();
 const pending=mixTimelinePcmAsync(clips(),options,{timeoutMs:10}),worker=FakeWorker.instances[0],late=worker.onmessage!;
 const assertion=expect(pending).rejects.toThrow(/timed out/);await vi.advanceTimersByTimeAsync(10);await assertion;
 late({data:{ok:true,result:mixTimelinePcm(clips(),options)}});expect(worker.terminate).toHaveBeenCalledOnce();
});
