import {runInNewContext} from 'node:vm';
import {afterEach,expect,it,vi} from 'vitest';
import {newProject,type Vector} from '../packages/document/src';
import {createBasicMotionSpan} from '../packages/animation/src/motion-spans';
import {pcm16WavFixture} from './wav-fixture';
const mock=vi.hoisted(()=>({frames:[] as number[],snapshots:[] as unknown[],signals:[] as AbortSignal[],disposed:0,stall:false,realmData:undefined as Uint8ClampedArray|undefined}));
vi.mock('../packages/audio/src/wav-async',async()=>{const {decodePcm16Wav}=await import('../packages/audio/src/wav');return {decodePcm16WavAsync:vi.fn(async(bytes,options)=>decodePcm16Wav(bytes,options))};});
vi.mock('../packages/audio/src/pcm-async',async()=>{const {mixTimelinePcm}=await import('../packages/audio/src/pcm');return {mixTimelinePcmAsync:vi.fn(async(clips,options)=>mixTimelinePcm(clips,options))};});
vi.mock('../apps/editor/src/frame-replay',()=>({createFrameReplay:vi.fn((p,options)=>{mock.snapshots.push(structuredClone(p));mock.signals.push(options.signal);return {dispose:()=>{mock.disposed++;},seek:vi.fn(async(frame)=>{mock.frames.push(frame);return {data:mock.realmData??new Uint8ClampedArray(16).fill(255)} as ImageData;})};})}));
vi.mock('../packages/export-video/src/av-webm',()=>({encodeAvWebm:vi.fn(),encodeAvWebmToSink:vi.fn(async(settings,channels,_bitrate,source,sink,options,native)=>{
 try{if(mock.stall)await new Promise<void>((_resolve,reject)=>{const abort=()=>reject(options.signal.reason);options.signal.addEventListener('abort',abort,{once:true});if(options.signal.aborted)abort();});for(let i=0;i<settings.frameCount;i++){options.validate?.();options.signal.throwIfAborted();const rgba=await source(i,options.signal);expect(rgba.buffer).toBeInstanceOf(ArrayBuffer);}options.validate?.();await sink.write(new Uint8Array([26,69,223,163]),options.signal);options.validate?.();options.signal.throwIfAborted();return {bytesWritten:4,byteLength:4,chunkCount:1,frameCount:settings.frameCount,rate:settings.rate,scale:settings.scale,audioInputSampleCount:channels[0].length,nativeVideo:native.video.Encoder};}
 catch(e){try{await sink.abort(e);}catch(cleanup){throw new AggregateError([e,cleanup],'mock codec cleanup');}throw e;}
})}));
import {encodeAvWebmToSink} from '../packages/export-video/src/av-webm';
import {exportProjectAvWebmToSink,type AvCaptureOptions} from '../apps/editor/src/export-av';
function fixture(){const p=newProject();p.width=p.height=2;p.fps=100;p.duration=3;p.assets=[{id:'wav',path:'assets/audio/a.wav',audio:{name:'A',format:'pcm16-wav',sampleRate:48000,channels:1,frames:1440}}];p.audioClips=[{id:'clip',assetId:'wav',startFrame:0,offsetSamples:0,gain:1,fadeInSamples:1440}];return p;}
const blob=()=>new Blob([pcm16WavFixture([Array(1440).fill(16384)],48000)]);
function setup(){mock.frames=[];mock.snapshots=[];mock.signals=[];mock.disposed=0;mock.stall=false;mock.realmData=undefined;vi.mocked(encodeAvWebmToSink).mockClear();vi.stubGlobal('AudioEncoder',class {});vi.stubGlobal('AudioData',class {});vi.stubGlobal('VideoEncoder',class {});vi.stubGlobal('VideoFrame',class {});}
afterEach(()=>{vi.unstubAllGlobals();vi.useRealTimers();});
import type {AvWebmSink} from '../packages/export-video/src/webm-av-sink';
const deferred=()=>{let resolve:()=>void=()=>{};const promise=new Promise<void>(r=>{resolve=r;});return {promise,resolve};};
it('rejects a clipping selection before encoding or writing and allows a clean selection', async () => {
 setup();
 const p = fixture(), clip = p.audioClips![0];
 p.schemaVersion = 71;
 delete clip.fadeInSamples;
 p.audioClips!.push({ ...clip, id: 'overlap', startFrame: 1, endSamples: 480, gain: 2 });
 const write = vi.fn(), abort = vi.fn(), load = async () => blob();
 await expect(exportProjectAvWebmToSink(p, load, new AbortController().signal, { write, abort },
  { rejectClipping: true, range: { start: 1, end: 1 } })).rejects.toThrow('480 channel samples would clip (peak 1.500)');
 expect(encodeAvWebmToSink).not.toHaveBeenCalled();
 expect(write).not.toHaveBeenCalled();
 expect(abort).toHaveBeenCalledOnce();
 expect(mock.snapshots).toHaveLength(0);
 const clean = await exportProjectAvWebmToSink(p, load, new AbortController().signal, { write, abort },
  { rejectClipping: true, range: { start: 2, end: 2 } });
 expect(clean.audioClippedSamples).toBe(0);
 expect(write).toHaveBeenCalledOnce();
});
for(const selected of [false,true])it('detaches project/range/WAV/mix/native/sink/options before async load '+selected,async()=>{setup();const p=fixture(),Native=VideoEncoder,range=selected?{start:1,end:1}:undefined;let release:(b:Blob)=>void=()=>{};const load=vi.fn(()=>new Promise<Blob>(r=>{release=r;})),options:AvCaptureOptions={range,audioChannels:selected?2 as const:undefined,progress:vi.fn()},chunks:Uint8Array[]=[],abort=vi.fn(),sink:AvWebmSink={write(b){expect(this).toBe(sink);chunks.push(b.slice());},abort};const job=exportProjectAvWebmToSink(p,load,new AbortController().signal,sink,options);p.duration=1;p.fps=1;p.audioClips![0].gain=0;if(range){range.start=0;range.end=0;}options.progress=()=>{throw Error('replacement progress');};sink.write=()=>{throw Error('replacement write');};sink.abort=()=>{throw Error('replacement abort');};vi.stubGlobal('VideoEncoder',undefined);release(blob());const r=await job;expect([r.start,r.end,r.audioStartSample,r.audioEndSample,r.audioInputSampleCount]).toEqual(selected?[1,1,480,960,480]:[0,2,0,1440,1440]);const args=vi.mocked(encodeAvWebmToSink).mock.calls[0];expect(args[1]).toHaveLength(selected?2:1);expect(args[1][0][0]).toBeCloseTo(.5*(selected?480:0)/1439);expect(args[6]!.video.Encoder).toBe(Native);expect(mock.frames).toEqual(selected?[1]:[0,1,2]);expect(chunks).toEqual([new Uint8Array([26,69,223,163])]);expect(r.bytesWritten).toBe(4);expect('bytes'in r).toBe(false);expect(mock.disposed).toBe(1);expect(abort).not.toHaveBeenCalled();});
for(const remembered of [false,true])it('preserves explicit remembered capture '+remembered,async()=>{setup();const p=fixture(),art:Vector={id:'ink',kind:'rectangle',x:0,y:0,width:1,height:1,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};p.layers[0].keys=[{frame:0,shapes:[art]},{frame:2,shapes:[{...art,x:20}]}];createBasicMotionSpan(p,[p.layers[0].id],0,2,'linear');p.layers[0].keys[2].shapes[0].x=40;const before=structuredClone(p),abort=vi.fn();await exportProjectAvWebmToSink(p,async()=>blob(),new AbortController().signal,{write:()=>{},abort},{remembered});const captured=mock.snapshots[0]as typeof p;expect(captured.layers[0].keys[1].shapes[0].x).toBe(remembered?20:10);expect(p).toEqual(before);expect(abort).not.toHaveBeenCalled();});
for(const phase of ['loader','metadata','no audio','range','numeric','preabort','native','async validation']as const)it('aborts before writes for '+phase,async()=>{setup();const p=fixture(),write=vi.fn(),abort=vi.fn(),c=new AbortController();if(phase==='no audio')delete p.audioClips;if(phase==='numeric')p.audioClips![0].gain=NaN;if(phase==='preabort')c.abort(Error('before load'));if(phase==='native')vi.stubGlobal('AudioEncoder',undefined);await expect(exportProjectAvWebmToSink(p,async()=>{if(phase==='loader')throw Error('asset missing');return phase==='metadata'?new Blob([pcm16WavFixture([[1]],48000)]):blob();},c.signal,{write,abort},{range:phase==='range'?{start:2,end:0}:undefined,validate:phase==='async validation'?async()=>{}:undefined})).rejects.toThrow();expect(write).not.toHaveBeenCalled();expect(abort).toHaveBeenCalledOnce();if(mock.signals.length)expect(mock.signals[0].aborted).toBe(true);});
for(const phase of ['load cancel','load timeout','codec cancel','codec timeout']as const)it('cleans pending '+phase+' and ignores late assets',async()=>{
 setup();vi.useFakeTimers();const c=new AbortController(),abort=vi.fn(),write=vi.fn();
 let late:(b:Blob)=>void=()=>{};
 const duringCodec=phase.startsWith('codec');
 mock.stall=duringCodec;
 const load=duringCodec?async()=>blob():()=>new Promise<Blob>(resolve=>{late=resolve;});
 const job=exportProjectAvWebmToSink(fixture(),load,c.signal,{write,abort},{timeoutMs:10}),
  assertion=expect(job).rejects.toThrow(phase.endsWith('cancel')?/cancel/:/timed out/);
 await vi.advanceTimersByTimeAsync(0);
 if(phase.endsWith('cancel'))c.abort(Error('cancel'));else await vi.advanceTimersByTimeAsync(10);
 await assertion;late(blob());await Promise.resolve();
 expect(abort).toHaveBeenCalledOnce();expect(write).not.toHaveBeenCalled();
 expect(mock.snapshots).toHaveLength(duringCodec?1:0);expect(mock.disposed).toBe(duringCodec?1:0);
 expect(vi.getTimerCount()).toBe(0);
});
it('disposes replay before awaiting failed write abort and preserves error past deadline',async()=>{setup();vi.useFakeTimers();const cleanup=deferred(),original=Error('write failed'),write=vi.fn(()=>{throw original;}),abort=vi.fn(()=>cleanup.promise);let done=false;const job=exportProjectAvWebmToSink(fixture(),async()=>blob(),new AbortController().signal,{write,abort},{timeoutMs:10}),outcome=job.catch(e=>{done=true;return e;});await vi.advanceTimersByTimeAsync(0);expect(abort).toHaveBeenCalledOnce();expect(mock.disposed).toBe(1);expect(mock.signals[0].aborted).toBe(true);expect(done).toBe(false);await vi.advanceTimersByTimeAsync(20);expect(done).toBe(false);cleanup.resolve();expect(await outcome).toBe(original);expect(vi.getTimerCount()).toBe(0);});
for(const phase of ['load','write']as const)it('includes original and cleanup failures at '+phase,async()=>{setup();const original=Error('original'),cleanup=Error('cleanup'),abort=vi.fn(()=>{throw cleanup;});const error=await exportProjectAvWebmToSink(fixture(),async()=>{if(phase==='load')throw original;return blob();},new AbortController().signal,{write:()=>{throw original;},abort}).catch(e=>e);expect(error).toBeInstanceOf(AggregateError);expect(error.errors).toEqual([original,cleanup]);expect(abort).toHaveBeenCalledOnce();expect(mock.snapshots).toHaveLength(phase==='write'?1:0);expect(mock.disposed).toBe(phase==='write'?1:0);});
it('keeps original source admission after progress and final writes',async()=>{for(const final of [false,true]){setup();let valid=true;const write=vi.fn(()=>{if(final)valid=false;}),abort=vi.fn(),options={validate:()=>{if(!valid)throw Error('source changed');},progress:()=>{if(!final){valid=false;options.validate=()=>{};}}};await expect(exportProjectAvWebmToSink(fixture(),async()=>blob(),new AbortController().signal,{write,abort},options)).rejects.toThrow(/source changed/);expect(write).toHaveBeenCalledTimes(final?1:0);expect(abort).toHaveBeenCalledOnce();expect(mock.disposed).toBe(1);}});
it('copies cross-realm pixels and loads duplicate assets once without implicit commit',async()=>{setup();mock.realmData=runInNewContext('new Uint8ClampedArray(16).fill(255)')as Uint8ClampedArray;const p=fixture();p.audioClips!.push({...p.audioClips![0],id:'second',gain:.5});const load=vi.fn(async()=>blob()),commit=vi.fn(),sink={write:vi.fn(),abort:vi.fn(),commit};const r=await exportProjectAvWebmToSink(p,load,new AbortController().signal,sink);expect(r.frameCount).toBe(3);expect(load).toHaveBeenCalledOnce();expect(commit).not.toHaveBeenCalled();expect(mock.disposed).toBe(1);});
it('cleans original sink after invalid signal or throwing options',async()=>{setup();for(const badSignal of [false,true]){const options={};if(!badSignal)Object.defineProperty(options,'audioBitrate',{get(){throw Error('option getter');}});const abort=vi.fn(),write=vi.fn();await expect(exportProjectAvWebmToSink(fixture(),async()=>blob(),badSignal?{} as AbortSignal:new AbortController().signal,{write,abort},options)).rejects.toThrow();expect(abort).toHaveBeenCalledOnce();expect(write).not.toHaveBeenCalled();}});

it('rechecks the absolute deadline after synchronous source validation work',async()=>{setup();vi.useFakeTimers();let now=0,written=false;vi.spyOn(performance,'now').mockImplementation(()=>now);const abort=vi.fn();await expect(exportProjectAvWebmToSink(fixture(),async()=>blob(),new AbortController().signal,{write:()=>{written=true;},abort},{timeoutMs:10,validate:()=>{if(written)now=20;}})).rejects.toThrow(/timed out/);expect(abort).toHaveBeenCalledOnce();expect(mock.disposed).toBe(1);vi.restoreAllMocks();});
