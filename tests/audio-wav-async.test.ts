import {afterEach,expect,it,vi} from 'vitest';
import {decodePcm16Wav} from '../packages/audio/src/wav';
import {decodePcm16WavAsync,decodePcmAiffAsync,decodePcmAuAsync,decodePcmWavImportAsync} from '../packages/audio/src/wav-async';
import {pcm16AiffFixture,pcm24AiffFixture} from './aiff-fixture';
import {auFixture} from './au-fixture';
import {pcm16WavFixture,pcm24WavFixture} from './wav-fixture';
class FakeWorker{
 static instances:FakeWorker[]=[];
 onmessage:((event:{data:unknown})=>void)|null=null;onerror:((event:{preventDefault:()=>void})=>void)|null=null;onmessageerror:(()=>void)|null=null;
 terminate=vi.fn();postMessage=vi.fn();constructor(){FakeWorker.instances.push(this);}
}
afterEach(()=>{vi.unstubAllGlobals();vi.useRealTimers();FakeWorker.instances=[];});
it('requires an explicit extensible format marker from import workers',async()=>{
 vi.stubGlobal('Worker',FakeWorker);
 for(const extensible of [undefined,1,true,false]){
  const pending=decodePcmWavImportAsync(pcm16WavFixture([[0]])),valid=typeof extensible==='boolean';
  const assertion=valid?expect(pending).resolves.toMatchObject({extensible}):expect(pending).rejects.toThrow(/format/);
  FakeWorker.instances.at(-1)!.onmessage!({data:{ok:true,result:{bitsPerSample:16,extensible,sampleRate:8000,frames:1,channels:[new Float32Array([0])]}}});
  await assertion;expect(FakeWorker.instances.at(-1)!.terminate).toHaveBeenCalledOnce();
 }
});
it('validates imported WAV bit depth and PCM24 bounds and cancels without detaching input',async()=>{
 vi.stubGlobal('Worker',FakeWorker);const bytes=pcm24WavFixture([[8388607]]),before=bytes.slice();
 for(const [bits,sample,valid] of [[8,127/128,true],[8,32767/32768,false],[24,8388607/8388608,true],[16,8388607/8388608,false],[24,1,false],[32,1,true],[32,NaN,false],[32,1.01,false],[48,0,false],[64,32767/32768,true],[64,1,false],[undefined,0,false]] as const){
  const pending=decodePcmWavImportAsync(bytes),worker=FakeWorker.instances.at(-1)!;
  expect(worker.postMessage.mock.calls[0][0].format).toBe('wav-import');
  const assertion=valid?expect(pending).resolves.toMatchObject({bitsPerSample:bits}):expect(pending).rejects.toThrow();
  worker.onmessage!({data:{ok:true,result:{bitsPerSample:bits,extensible:false,sampleRate:8000,frames:1,channels:[new Float32Array([sample])]}}});
  await assertion;expect(worker.terminate).toHaveBeenCalledOnce();
 }
 const controller=new AbortController(),pending=decodePcmWavImportAsync(bytes,{signal:controller.signal});
 const assertion=expect(pending).rejects.toThrow('cancel import');controller.abort(new Error('cancel import'));await assertion;
 expect(FakeWorker.instances.at(-1)!.terminate).toHaveBeenCalledOnce();expect(bytes).toEqual(before);
});
it('admits the AIFF PCM24 positive endpoint without weakening WAV sample bounds',async()=>{
 vi.stubGlobal('Worker',FakeWorker);
 for(const [format,sample,valid] of [['aiff',8388607/8388608,true],['aiff',1,false],['wav',8388607/8388608,false]] as const){
  const pending=format==='aiff'?decodePcmAiffAsync(pcm24AiffFixture([[8388607]])):decodePcm16WavAsync(pcm16WavFixture([[32767]]));
  const assertion=valid?expect(pending).resolves.toMatchObject({frames:1}):expect(pending).rejects.toThrow(/samples/);
  FakeWorker.instances.at(-1)!.onmessage!({data:{ok:true,result:{sampleRate:44100,frames:1,channels:[new Float32Array([sample])]}}});
  await assertion;expect(FakeWorker.instances.at(-1)!.terminate).toHaveBeenCalledOnce();
 }
});
it('routes AIFF through the bounded worker and terminates it on cancellation',async()=>{
 vi.stubGlobal('Worker',FakeWorker);const source=pcm16AiffFixture([[0,-32768,32767]]),controller=new AbortController();
 const pending=decodePcmAiffAsync(source,{signal:controller.signal,maxPcmBytes:12}),worker=FakeWorker.instances[0];
 const [message]=worker.postMessage.mock.calls[0];expect(message.format).toBe('aiff');expect(message.options.maxPcmBytes).toBe(12);expect(message.bytes).toEqual(source);expect(message.bytes.buffer).not.toBe(source.buffer);
 const assertion=expect(pending).rejects.toThrow('cancel AIFF');controller.abort(new Error('cancel AIFF'));await assertion;
 expect(worker.terminate).toHaveBeenCalledOnce();expect(worker.onmessage).toBeNull();expect(source.byteLength).toBe(60);
});
it('routes AU through the bounded worker and enforces normalized PCM16 output', async () => {
 vi.stubGlobal('Worker', FakeWorker);
 const bytes = auFixture([[32767]], 3), original = bytes.slice();
 for (const sample of [32767 / 32768, 1]) {
  const pending = decodePcmAuAsync(bytes, { maxPcmBytes: 4 }), worker = FakeWorker.instances.at(-1)!;
  const [message] = worker.postMessage.mock.calls[0];
  expect(message).toMatchObject({ format: 'au', options: { maxPcmBytes: 4 }, bytes });
  expect(message.bytes.buffer).not.toBe(bytes.buffer);
  const assertion = sample === 1 ? expect(pending).rejects.toThrow(/samples/) : expect(pending).resolves.toMatchObject({ frames: 1 });
  worker.onmessage!({ data: { ok: true, result: { sampleRate: 44100, frames: 1, channels: [new Float32Array([sample])] } } });
  await assertion;
  expect(worker.terminate).toHaveBeenCalledOnce();
 }
 expect(bytes).toEqual(original);
});
it('snapshots only admitted bytes and transfers owned copies without detaching caller buffers',async()=>{
 vi.stubGlobal('Worker',FakeWorker);const wav=pcm16WavFixture([[-32768,32767]]),backing=new Uint8Array(1024);backing.set(wav,10);
 const input=backing.subarray(10,10+wav.length),pending=decodePcm16WavAsync(input,{maxInputBytes:wav.length}),worker=FakeWorker.instances[0];
 const [{bytes},transfers]=worker.postMessage.mock.calls[0];expect(bytes).toEqual(wav);expect(bytes.buffer.byteLength).toBe(wav.length);expect(transfers).toEqual([bytes.buffer]);expect(bytes.buffer).not.toBe(input.buffer);
 input.fill(0);worker.onmessage!({data:{ok:true,result:decodePcm16Wav(wav)}});expect((await pending).channels[0][0]).toBe(-1);expect(backing.length).toBe(1024);
});
it('rejects malformed output and cleans failure, abort and late responses',async()=>{
 vi.stubGlobal('Worker',FakeWorker);const wav=pcm16WavFixture([[0]]);
 for(const mode of ['nan','rate','size','failure','cancel','error','messageerror']){
  const controller=new AbortController(),pending=decodePcm16WavAsync(wav,{signal:controller.signal}),worker=FakeWorker.instances.at(-1)!,late=worker.onmessage!;
  const assertion=expect(pending).rejects.toThrow(),result=decodePcm16Wav(wav);
  if(mode==='nan')result.channels[0][0]=NaN;if(mode==='rate')result.sampleRate=0;if(mode==='size')result.frames=100000000;
  if(['nan','rate','size'].includes(mode))worker.onmessage!({data:{ok:true,result}});
  if(mode==='failure')worker.onmessage!({data:{ok:false,error:'decode failed'}});if(mode==='cancel')controller.abort(new Error('cancel WAV'));
  if(mode==='error')worker.onerror!({preventDefault:()=>{}});if(mode==='messageerror')worker.onmessageerror!();
  await assertion;late({data:{ok:true,result:decodePcm16Wav(wav)}});expect(worker.terminate).toHaveBeenCalledOnce();expect(worker.onmessage).toBeNull();
 }
});
it('rejects budgets and preabort before workers and terminates expired decoding',async()=>{
 vi.stubGlobal('Worker',FakeWorker);vi.useFakeTimers();const wav=pcm16WavFixture([[0]]);
 await expect(decodePcm16WavAsync(wav,{timeoutMs:0})).rejects.toThrow(/deadline/);await expect(decodePcm16WavAsync(wav,{maxInputBytes:1})).rejects.toThrow(/oversized/);
 await expect(decodePcm16WavAsync(wav,{signal:AbortSignal.abort()})).rejects.toThrow();expect(FakeWorker.instances).toHaveLength(0);
 const pending=decodePcm16WavAsync(wav,{timeoutMs:10}),assertion=expect(pending).rejects.toThrow(/timed out/);await vi.advanceTimersByTimeAsync(10);await assertion;expect(FakeWorker.instances[0].terminate).toHaveBeenCalledOnce();
});
