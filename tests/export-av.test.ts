import {runInNewContext} from 'node:vm';
import {afterEach,expect,it,vi} from 'vitest';
import {newProject,type Vector} from '../packages/document/src';
import {createBasicMotionSpan} from '../packages/animation/src/motion-spans';
import {pcm16WavFixture} from './wav-fixture';
const mock=vi.hoisted(()=>({frames:[] as number[],snapshots:[] as unknown[],signals:[] as AbortSignal[],disposed:0,stall:false,realmData:undefined as Uint8ClampedArray|undefined}));
vi.mock('../packages/audio/src/wav-async',async()=>{const {decodePcm16Wav}=await import('../packages/audio/src/wav');return {decodePcm16WavAsync:vi.fn(async(bytes,options)=>decodePcm16Wav(bytes,options))};});
vi.mock('../packages/audio/src/pcm-async',async()=>{const {mixTimelinePcm}=await import('../packages/audio/src/pcm');return {mixTimelinePcmAsync:vi.fn(async(clips,options)=>mixTimelinePcm(clips,options))};});
vi.mock('../apps/editor/src/frame-replay',()=>({createFrameReplay:vi.fn((p,options)=>{mock.snapshots.push(structuredClone(p));mock.signals.push(options.signal);return {dispose:()=>{mock.disposed++;},seek:vi.fn(async(frame)=>{mock.frames.push(frame);return {data:mock.realmData??new Uint8ClampedArray(16).fill(255)} as ImageData;})};})}));
vi.mock('../packages/export-video/src/av-webm',()=>({encodeAvWebm:vi.fn(async(settings,channels,_bitrate,source,options,native)=>{if(mock.stall)return new Promise(()=>{});for(let i=0;i<settings.frameCount;i++){options.signal.throwIfAborted();const rgba=await source(i,options.signal);expect(rgba.buffer).toBeInstanceOf(ArrayBuffer);}options.signal.throwIfAborted();return {bytes:new Uint8Array([26,69,223,163]),frameCount:settings.frameCount,rate:settings.rate,scale:settings.scale,audioInputSampleCount:channels[0].length,nativeVideo:native.video.Encoder};})}));
import {encodeAvWebm} from '../packages/export-video/src/av-webm';
import {exportProjectAvWebm} from '../apps/editor/src/export-av';
function fixture(){const p=newProject();p.width=p.height=2;p.fps=100;p.duration=3;p.assets=[{id:'wav',path:'assets/audio/a.wav',audio:{name:'A',format:'pcm16-wav',sampleRate:48000,channels:1,frames:1440}}];p.audioClips=[{id:'clip',assetId:'wav',startFrame:0,offsetSamples:0,gain:1,fadeInSamples:1440}];return p;}
const blob=()=>new Blob([pcm16WavFixture([Array(1440).fill(16384)],48000)]);
function setup(){mock.frames=[];mock.snapshots=[];mock.signals=[];mock.disposed=0;mock.stall=false;mock.realmData=undefined;vi.mocked(encodeAvWebm).mockClear();vi.stubGlobal('AudioEncoder',class {});vi.stubGlobal('AudioData',class {});vi.stubGlobal('VideoEncoder',class {});vi.stubGlobal('VideoFrame',class {});}
afterEach(()=>{vi.unstubAllGlobals();vi.useRealTimers();});
it('detaches original project/options/native dependencies and preserves absolute selected samples',async()=>{setup();const p=fixture(),Native=VideoEncoder,range={start:1,end:1};let release:(b:Blob)=>void=()=>{};const load=vi.fn(()=>new Promise<Blob>(r=>{release=r;})),options={range,progress:vi.fn()};const job=exportProjectAvWebm(p,load,new AbortController().signal,options);p.duration=1;p.fps=1;p.audioClips![0].gain=0;range.start=0;range.end=0;vi.stubGlobal('VideoEncoder',undefined);release(blob());const r=await job;expect([r.start,r.end,r.audioStartSample,r.audioEndSample,r.audioInputSampleCount]).toEqual([1,1,480,960,480]);expect(mock.frames).toEqual([1]);expect(load).toHaveBeenCalledTimes(1);expect(options.progress).toHaveBeenCalledWith(1,1);const pcm=vi.mocked(encodeAvWebm).mock.calls[0][1];expect(pcm[0][0]).toBeCloseTo(.5*480/1439);expect(pcm[0][479]).toBeCloseTo(.5*959/1439);expect(vi.mocked(encodeAvWebm).mock.calls[0][5]!.video.Encoder).toBe(Native);expect(mock.disposed).toBe(1);expect(mock.signals[0].aborted).toBe(true);});
it('loads duplicate asset references once and honors explicit mono/stereo conversion',async()=>{setup();const p=fixture();delete p.audioClips![0].fadeInSamples;p.audioClips!.push({...p.audioClips![0],id:'second',gain:.5});const load=vi.fn(async()=>blob()),before=structuredClone(p);await exportProjectAvWebm(p,load,new AbortController().signal,{audioChannels:2});expect(load).toHaveBeenCalledTimes(1);const channels=vi.mocked(encodeAvWebm).mock.calls[0][1];expect(channels).toHaveLength(2);expect(channels[0][0]).toBe(.75);expect(channels[1][0]).toBe(.75);expect(p).toEqual(before);expect(mock.frames).toEqual([0,1,2]);});
it('keeps the explicit mono override for a selected range with mixed source channels', async () => {
 setup();
 const p = fixture(), clip = p.audioClips![0];
 delete clip.fadeInSamples;
 const stereoPath = 'assets/audio/stereo.wav';
 p.assets.push({ id: 'stereo', path: stereoPath, audio: { ...p.assets[0].audio!, channels: 2 } });
 p.audioClips!.push({ ...clip, id: 'stereo-clip', assetId: 'stereo' });
 const stereo = new Blob([pcm16WavFixture([Array(1440).fill(8192), Array(1440).fill(-16384)], 48000)]);
 const load = async (path: string) => path === stereoPath ? stereo : blob();
 const range = { start: 1, end: 1 };
 await exportProjectAvWebm(p, load, new AbortController().signal, { range });
 await exportProjectAvWebm(p, load, new AbortController().signal, { range, audioChannels: 1 });
 const [authored, downmixed] = vi.mocked(encodeAvWebm).mock.calls.map(call => call[1]);
 expect(authored).toEqual([new Float32Array(480).fill(.75), new Float32Array(480)]);
 expect(downmixed).toEqual([new Float32Array(480).fill(.375)]);
});
for(const remembered of [false,true])it('keeps remembered evaluation explicit '+remembered,async()=>{setup();const p=fixture(),art:Vector={id:'ink',kind:'rectangle',x:0,y:0,width:1,height:1,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};p.layers[0].keys=[{frame:0,shapes:[art]},{frame:2,shapes:[{...art,x:20}]}];createBasicMotionSpan(p,[p.layers[0].id],0,2,'linear');p.layers[0].keys[2].shapes[0].x=40;const before=structuredClone(p);await exportProjectAvWebm(p,async()=>blob(),new AbortController().signal,{remembered});const captured=mock.snapshots[0]as typeof p;expect(captured.layers[0].keys[1].shapes[0].x).toBe(remembered?20:10);expect(p).toEqual(before);});
it('rejects actual WAV metadata mismatch and missing files before encoding',async()=>{setup();await expect(exportProjectAvWebm(fixture(),async()=>new Blob([pcm16WavFixture([[1,2,3]],48000)]),new AbortController().signal)).rejects.toThrow(/metadata mismatch/);await expect(exportProjectAvWebm(fixture(),async()=>{throw Error('asset missing');},new AbortController().signal)).rejects.toThrow('asset missing');expect(encodeAvWebm).not.toHaveBeenCalled();expect(mock.snapshots).toHaveLength(0);});
it('uses the captured source validator and rejects source changes after progress',async()=>{setup();let valid=true;const options={validate:()=>{if(!valid)throw Error('source changed');},progress:()=>{valid=false;options.validate=()=>{};}};await expect(exportProjectAvWebm(fixture(),async()=>blob(),new AbortController().signal,options)).rejects.toThrow('source changed');expect(mock.disposed).toBe(1);expect(mock.signals[0].aborted).toBe(true);});
it('rejects cancellation during asset load and ignores its late settlement',async()=>{setup();const c=new AbortController();let release:(b:Blob)=>void=()=>{};const job=exportProjectAvWebm(fixture(),()=>new Promise(r=>{release=r;}),c.signal);c.abort(Error('AV asset cancelled'));await expect(job).rejects.toThrow('AV asset cancelled');release(blob());await Promise.resolve();expect(encodeAvWebm).not.toHaveBeenCalled();expect(mock.snapshots).toHaveLength(0);});
it('bounds pending assets and codec work by the same capture lifetime',async()=>{
 setup();vi.useFakeTimers();
 let loadSignal:AbortSignal|undefined;
 const pending=exportProjectAvWebm(fixture(),(_path,signal)=>{loadSignal=signal;return new Promise(()=>{});},
  new AbortController().signal,{timeoutMs:5}),rejected=expect(pending).rejects.toThrow(/timed out/);
 await vi.advanceTimersByTimeAsync(5);await rejected;
 expect(loadSignal?.aborted).toBe(true);expect(mock.snapshots).toHaveLength(0);expect(vi.getTimerCount()).toBe(0);
 mock.stall=true;
 const encoded=exportProjectAvWebm(fixture(),async()=>blob(),new AbortController().signal,{timeoutMs:5}),
  rejectEncoded=expect(encoded).rejects.toThrow(/timed out/);
 await vi.advanceTimersByTimeAsync(5);await rejectEncoded;
 expect(mock.signals[0].aborted).toBe(true);expect(vi.getTimerCount()).toBe(0);
});
for(const options of [{audioChannels:0},{audioBitrate:NaN},{remembered:null},{range:null},{range:{start:2,end:1}},{timeoutMs:0},{progress:1},{validate:1}])it('rejects original AV options '+JSON.stringify(options),async()=>{setup();const load=vi.fn(async()=>blob());await expect(exportProjectAvWebm(fixture(),load,new AbortController().signal,options as Parameters<typeof exportProjectAvWebm>[3])).rejects.toThrow();expect(load).not.toHaveBeenCalled();expect(encodeAvWebm).not.toHaveBeenCalled();});
it('rejects no audio, invalid original data and asynchronous validation without silent fallback',async()=>{setup();const p=fixture();delete p.audioClips;await expect(exportProjectAvWebm(p,async()=>blob(),new AbortController().signal)).rejects.toThrow(/no audio/);const invalid=fixture();invalid.audioClips![0].gain=NaN;await expect(exportProjectAvWebm(invalid,async()=>blob(),new AbortController().signal)).rejects.toThrow();await expect(exportProjectAvWebm(fixture(),async()=>blob(),new AbortController().signal,{validate:async()=>{}})).rejects.toThrow(/synchronous/);expect(encodeAvWebm).not.toHaveBeenCalled();});

it('copies cross-realm iframe pixels into a parent-owned RGBA buffer',async()=>{setup();mock.realmData=runInNewContext('new Uint8ClampedArray(16).fill(255)') as Uint8ClampedArray;expect(mock.realmData.buffer instanceof ArrayBuffer).toBe(false);expect((await exportProjectAvWebm(fixture(),async()=>blob(),new AbortController().signal)).frameCount).toBe(3);});
