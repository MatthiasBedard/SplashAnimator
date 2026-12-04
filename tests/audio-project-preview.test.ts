import {expect,it,vi} from 'vitest';
import {newProject,clone,setAudioClips,type Keyframe,type Vector} from '../packages/document/src';
import {MAX_AUDIO_FILE_BYTES,MAX_AUDIO_PCM_BYTES} from '../packages/document/src/audio-limits';
import {symbolInstance} from '../packages/geometry/src/symbols';
import {pcm16WavFixture} from './wav-fixture';
vi.mock('../packages/audio/src/wav-async',async()=>{const {decodePcm16Wav}=await import('../packages/audio/src/wav');return {decodePcm16WavAsync:vi.fn(async(bytes,options)=>decodePcm16Wav(bytes,options))};});
vi.mock('../packages/audio/src/pcm-async',async()=>{const {mixTimelinePcm}=await import('../packages/audio/src/pcm');return {mixTimelinePcmAsync:vi.fn(async(clips,options)=>mixTimelinePcm(clips,options))};});
vi.mock('../packages/audio/src/resample',()=>({resamplePcm:vi.fn(async(channels:Float32Array[],sourceRate:number,targetRate:number)=>({channels:channels.map(c=>Float32Array.from({length:Math.round(c.length*targetRate/sourceRate)},(_,i)=>c[Math.min(c.length-1,Math.floor(i*sourceRate/targetRate))])),sampleRate:targetRate,frames:Math.round(channels[0].length*targetRate/sourceRate),peak:0.5,clippedSamples:0}))}));
import {resamplePcm} from '../packages/audio/src/resample';
import {hasSceneGraphicAudio,sceneSoundtrackClips} from '../packages/audio/src/graphic-symbol-audio';
import {hasPlacedMovieAudio,offlineSceneSoundtrack,planMovieSoundtrack} from '../packages/audio/src/movie-soundtrack';
import {authoredProjectAudioChannels,prepareProjectAudio} from '../packages/audio/src/project-preview';
const fixture=()=>{const p=newProject();p.fps=100;p.duration=2;p.assets=[{id:'a',path:'assets/audio/a.wav',audio:{name:'A',format:'pcm16-wav',sampleRate:8000,channels:1,frames:160}}];p.audioClips=[{id:'c',assetId:'a',startFrame:0,offsetSamples:0,gain:1}];return p;};
const blob=()=>new Blob([pcm16WavFixture([Array(160).fill(16384)])]);
it('plays a silent scene without reading audio when every sound layer is hidden', async () => {
 const p=fixture();
 p.layers[0].visible=false;
 setAudioClips(p,[{...p.audioClips![0],layerId:p.layers[0].id,startMode:'event'}]);
 const load=vi.fn(async()=>blob());
 const mix=await prepareProjectAudio(p,load,{sceneAudioBaseRate:8000,visibleLayersOnly:true,separateEvents:true});
 expect(load).not.toHaveBeenCalled();
 expect(mix.eventSounds).toEqual([]);
 expect(mix.channels[0]).toEqual(new Float32Array(160));
});

it.each(['loop', 'movie'] as const)('uses local layer visibility for %s symbol audio during editor playback', async mode => {
 const p=fixture(), clip=p.audioClips![0];
 const hidden={...p.layers[0], id:'shared', name:'Hidden scene sound', visible:false};
 p.layers.push(hidden);
 p.schemaVersion=77;
 const art:Vector={id:'art',kind:'rectangle',x:0,y:0,width:16,height:16,
   rotation:0,fill:'#22cc22',stroke:'#000000',strokeWidth:0,points:[]};
 const symbol={id:'sound',name:'Sound',width:16,height:16,shapes:[art],
   baseLayer:{name:'Artwork',visible:false,locked:false},
   timeline:{duration:2,keys:[],layers:[{...hidden,visible:true,locked:true}],audioClips:[
     {...clip,id:'base',layerId:'@base',gain:.5}, {...clip,id:'inner',layerId:'shared',gain:.25},
   ]}};
 const placed=symbolInstance(symbol,0,0);
 placed.symbolPlayback={mode,firstFrame:0};
 p.symbols=[symbol];
 p.layers[0].keys=[{frame:0,shapes:[placed]}];
 setAudioClips(p,[{...clip,gain:.125},{...clip,id:'solo',layerId:hidden.id,solo:true}]);
 const job={sceneAudioBaseRate:8000,includeMovieAudio:true};
 const authored=clone(p);
 const preview=await prepareProjectAudio(p,async()=>blob(),{...job,visibleLayersOnly:true});
 expect(preview.channels[0][0]).toBe(.1875);
 expect((await prepareProjectAudio(p,async()=>blob(),job)).channels[0][0]).toBe(.5);
 expect(p).toEqual(authored);
});

it('applies independent channel curves after pan and before mono folding across repeated trims', async () => {
 const project = fixture();
 const clip = project.audioClips![0];
 setAudioClips(project, [{
  ...clip, offsetSamples: 20, endSamples: 100, repeatCount: 2, gain: .5, balance: .5,
  fadeInSamples: 4, fadeOutSamples: 5, volumeEnvelope: [{ sample: 0, gain: .5 }],
  leftVolumeEnvelope: [{ sample: 0, gain: 1 }, { sample: 79, gain: 0 }],
  rightVolumeEnvelope: [{ sample: 0, gain: .25 }, { sample: 79, gain: .75 }],
 }]);
 expect(project.schemaVersion).toBe(80);
 expect(authoredProjectAudioChannels(project)).toBe(2);
 const stereo = await prepareProjectAudio(project, async () => blob());
 const selected = await prepareProjectAudio(project, async () => blob(), { startFrame: 1, endFrame: 2, channelCount: 1 });
 for (let index = 0; index < 80; index++) {
  const fraction = index / 79;
  const level = .5 * .5 * .5 * Math.min(1, index / 3) * Math.min(1, (79 - index) / 4);
  const left = level * (1 - fraction) * .5, right = level * (.25 + fraction * .5);
  expect(stereo.channels[0][index]).toBeCloseTo(left, 7);
  expect(stereo.channels[1][index]).toBeCloseTo(right, 7);
  expect(stereo.channels[0][index + 80]).toBe(stereo.channels[0][index]);
  expect(stereo.channels[1][index + 80]).toBe(stereo.channels[1][index]);
  expect(selected.channels[0][index]).toBeCloseTo((left + right) / 2, 7);
 }
});
it('limits a Stream to changing authored layer boundaries without extending or suppressing a later Start', async () => {
 const p=fixture(), layer=p.layers[0], sound=p.audioClips![0];
 p.duration=5;
 layer.keys.push({frame:2,shapes:[]});
 setAudioClips(p,[
  {...sound,layerId:layer.id,startMode:'stream',loopToEnd:true},
  {...sound,id:'start',startFrame:2,startMode:'if-idle',gain:.5},
 ]);
 expect(p.schemaVersion).toBe(79);
 const mixed=await prepareProjectAudio(p,async()=>blob());
 expect(Array.from(mixed.channels[0])).toEqual([...Array(160).fill(.5),...Array(160).fill(.25),...Array(80).fill(0)]);
 layer.keys[1].frame=4;
 const longer=await prepareProjectAudio(p,async()=>blob());
 expect(Array.from(longer.channels[0])).toEqual([...Array(320).fill(.5),...Array(80).fill(0)]);
 expect(p.audioClips![0].playbackFrames).toBeUndefined();
});

it('keeps a Stream silent at and beyond its layer end without suppressing a Start of the same sound', async () => {
 const project=fixture(), layer=project.layers[0], sound=project.audioClips![0];
 project.duration=5;
 project.schemaVersion=79;
 layer.keys.push({frame:2,shapes:[],endOfLayer:true});
 const start={...sound,id:'start',startFrame:3,startMode:'if-idle' as const,gain:.5};
 for(const frame of [2,3]){
  const stream={...sound,layerId:layer.id,startFrame:frame,startMode:'stream' as const,loopToEnd:true};
  setAudioClips(project,[stream,start]);
  const mixed=await prepareProjectAudio(project,async()=>blob());
  expect(mixed.channels[0]).toEqual(new Float32Array(400).fill(.25,240));
  const live=await prepareProjectAudio(project,async()=>blob(),{sceneAudioBaseRate:8000,separateEvents:true,dynamicStarts:true});
  expect(live.channels[0]).toEqual(new Float32Array(400));
  expect(live.eventSounds).toMatchObject([{startSample:240,ifIdle:true}]);
  expect(project.audioClips).toEqual([stream,start]);
 }
});

it.each(['once','movie'] as const)('uses the same Stream cutoff in a placed %s symbol', async mode => {
 const p=fixture(), clip=p.audioClips![0];
 p.schemaVersion=79;
 p.duration=6;
 delete p.audioClips;
 const art:Vector={id:'art',kind:'rectangle',x:0,y:0,width:16,height:16,
   rotation:0,fill:'#22cc22',stroke:'#000000',strokeWidth:0,points:[]};
 const keys:Keyframe[]=[{frame:2,shapes:[]}];
 const definition={id:'current',name:'Current',width:16,height:16,shapes:[art],
   timeline:{duration:4,keys,audioClips:[{...clip,layerId:'@base',startMode:'stream' as const,loopToEnd:true}]}};
 p.symbols=[definition];
 const instance=symbolInstance(definition,0,0);
 instance.symbolPlayback={mode,firstFrame:0};
 p.layers[0].keys=[{frame:0,shapes:[instance]}];
 const mixed=await prepareProjectAudio(p,async()=>blob(),{sceneAudioBaseRate:8000,includeMovieAudio:true});
 expect(Array.from(mixed.channels[0])).toEqual([
  ...Array(160).fill(.5),...Array(160).fill(0),...Array(160).fill(mode==='movie'?.5:0),
 ]);
 definition.timeline.keys[0] = {frame:2,shapes:[],endOfLayer:true};
 definition.timeline.audioClips[0].startFrame=2;
 const silent=await prepareProjectAudio(p,async()=>{throw Error('Inactive Stream source was loaded.');},
  {sceneAudioBaseRate:8000,includeMovieAudio:true});
 expect(silent.channels[0]).toEqual(new Float32Array(480));
});

it('loads only the sources that overlap a selected range and retains the mix clock', async () => {
 const p = fixture();
 p.duration = 4;
 p.assets.push({ ...p.assets[0], id: 'missing', path: 'assets/audio/missing.wav' });
 const clip = p.audioClips![0];
 clip.endSamples = 80;
 p.schemaVersion = 62;
 p.audioClips!.push({ ...clip, id: 'outside', assetId: 'missing', startFrame: 2 });
 const load = vi.fn(async (path: string) => {
  if (path.endsWith('missing.wav')) throw Error('Missing audio source');
  return blob();
 });
 const before = await prepareProjectAudio(p, load, { startFrame: 0, endFrame: 2 });
 expect(Array.from(before.channels[0])).toEqual([...Array(80).fill(.5), ...Array(80).fill(0)]);
 expect(load).toHaveBeenCalledExactlyOnceWith('assets/audio/a.wav', expect.any(AbortSignal));
 load.mockClear();
 const gap = await prepareProjectAudio(p, load, { startFrame: 3, endFrame: 4 });
 expect(Array.from(gap.channels[0])).toEqual(Array(80).fill(0));
 expect(load).not.toHaveBeenCalled();
 await expect(prepareProjectAudio(p, load, { startFrame: 0, endFrame: 3 })).rejects.toThrow('Missing audio source');
 await expect(prepareProjectAudio(p, load)).rejects.toThrow('Missing audio source');
});

it('prepares a waveform without loading silent sources and keeps the usual export validation', async () => {
 const p = fixture();
 p.schemaVersion = 71;
 p.assets.push({ ...p.assets[0], id: 'missing', path: 'assets/audio/missing.wav' });
 p.audioClips!.push({ ...p.audioClips![0], id: 'silent', assetId: 'missing', gain: 0 });
 const load = vi.fn(async (path: string) => {
  if (path.endsWith('missing.wav')) throw Error('Missing audio source');
  return blob();
 });
 const wave = await prepareProjectAudio(p, load, { skipSilentSources: true });
 expect(load).toHaveBeenCalledExactlyOnceWith('assets/audio/a.wav', expect.any(AbortSignal));
 expect(Array.from(wave.channels[0])).toEqual(Array(160).fill(.5));
 await expect(prepareProjectAudio(p, load)).rejects.toThrow('Missing audio source');

 p.audioClips![1].solo = true;
 load.mockClear();
 const silent = await prepareProjectAudio(p, load, { skipSilentSources: true });
 expect(load).not.toHaveBeenCalled();
 expect(Array.from(silent.channels[0])).toEqual(Array(160).fill(0));
});

it('prepares only visible placed graphic sources and preserves late repeat phase at fractional fps', async () => {
 const p=fixture(), clip=p.audioClips![0];
 p.schemaVersion=77;p.fps=29.97;p.duration=120;
 delete p.audioClips;
 p.assets.push({...p.assets[0],id:'offscreen',path:'assets/audio/offscreen.wav'});
 const art:Vector={id:'art',kind:'rectangle',x:0,y:0,width:16,height:16,
   rotation:0,fill:'#22cc22',stroke:'#000000',strokeWidth:0,points:[]};
 const current={id:'current',name:'Current',width:16,height:16,shapes:[art],
   timeline:{duration:2,keys:[],audioClips:[{...clip,layerId:'@base',loopToEnd:true}]}};
 const offscreen={...current,id:'offscreen-symbol',name:'Offscreen',shapes:[{...art,id:'offscreen-art'}],
   timeline:{...current.timeline,audioClips:[{...current.timeline.audioClips[0],assetId:'offscreen'}]}};
 p.symbols=[current,offscreen];
 p.layers[0].keys=[{frame:0,shapes:[symbolInstance(offscreen,0,0)]},{frame:3,shapes:[symbolInstance(current,0,0)]}];
 const raw=new Blob([pcm16WavFixture([Array.from({length:160},(_,i)=>i%2===0?4096:-8192)])]);
 const load=vi.fn(async()=>raw);
 const range={startFrame:118,endFrame:120,sampleRate:8000,sceneAudioBaseRate:8000};
 const full=await prepareProjectAudio(p,load,range);
 expect(load).toHaveBeenCalledExactlyOnceWith('assets/audio/a.wav', expect.any(AbortSignal));
 load.mockClear();
 const viewport=await prepareProjectAudio(p,load,{...range,graphicViewport:{}});
 expect(load).toHaveBeenCalledExactlyOnceWith('assets/audio/a.wav',expect.any(AbortSignal));
 expect(viewport.channels).toEqual(full.channels);
 expect(viewport.channels[0].some(sample=>sample<0)).toBe(true);
});
it('projects nested graphic windows and loads only sources exposed by advancing instances', async () => {
 const p=fixture(), clip=p.audioClips![0];
 p.schemaVersion=77;p.duration=28;
 delete p.audioClips;
 p.assets.push({...p.assets[0],id:'hidden',path:'assets/audio/hidden.wav'});
 const art:Vector={id:'art',kind:'rectangle',x:0,y:0,width:16,height:16,
   rotation:0,fill:'#22cc22',stroke:'#000000',strokeWidth:0,points:[]};
 const sound={id:'sound',name:'Sound',width:16,height:16,shapes:[art],
   timeline:{duration:2,keys:[],audioClips:[{...clip,layerId:'@base'}]}};
 const hidden={...sound,id:'hidden',name:'Hidden',shapes:[{...art,id:'hidden-art'}],
   timeline:{...sound.timeline,audioClips:[{...sound.timeline.audioClips[0],assetId:'hidden'}]}};
 const once=symbolInstance(sound,0,0);
 once.symbolPlayback={mode:'once',firstFrame:0};
 const silent=symbolInstance(hidden,0,0);
 silent.symbolPlayback={mode:'single',firstFrame:0};
 const middle={id:'middle',name:'Middle',width:16,height:16,shapes:[once,silent],timeline:{duration:5,keys:[]}};
 const outer={id:'outer',name:'Outer',width:16,height:16,shapes:[symbolInstance(middle,0,0)],timeline:{duration:7,keys:[]}};
 const instance=symbolInstance(outer,0,0);
 instance.symbolPlayback={mode:'loop',firstFrame:1};
 p.symbols=[sound,hidden,middle,outer];
 p.layers[0].keys=[{frame:0,shapes:[instance]}];
 expect(hasSceneGraphicAudio(p)).toBe(true);
 expect(sceneSoundtrackClips(p).map(value=>value.assetId)).toEqual(['a']);
 const levels=[-.25,.5];
 const wav=new Blob([pcm16WavFixture([levels.flatMap(level=>Array<number>(80).fill(level*32768))])]);
 const load=vi.fn(async()=>wav);
 const full=await prepareProjectAudio(p,load,{sceneAudioBaseRate:8000});
 const frames=[.5,0,0,0,-.25,.5, -.25,.5,0,0,0,-.25,.5, -.25,.5,0,0,0,-.25,.5,
   -.25,.5,0,0,0,-.25,.5, -.25];
 expect(full.channels[0]).toEqual(Float32Array.from(frames.flatMap(level=>Array<number>(80).fill(level))));
 load.mockClear();
 const selection=await prepareProjectAudio(p,load,{sceneAudioBaseRate:8000,sampleRate:8000,graphicViewport:{},startFrame:20,endFrame:24});
 expect(selection.channels[0]).toEqual(full.channels[0].slice(1600,1920));
 expect(load).toHaveBeenCalledExactlyOnceWith('assets/audio/a.wav',expect.any(AbortSignal));
});
it('uses an independent nested Movie Clip clock across parent wraps in an exported soundtrack', async () => {
 const p=fixture(), clip=p.audioClips![0];
 p.schemaVersion=77;p.duration=8;
 delete p.audioClips;
 const art:Vector={id:'art',kind:'rectangle',x:0,y:0,width:16,height:16,
   rotation:0,fill:'#22cc22',stroke:'#000000',strokeWidth:0,points:[]};
 const sound={id:'sound',name:'Sound',width:16,height:16,shapes:[art],
   timeline:{duration:2,keys:[],audioClips:[{...clip,layerId:'@base'}]}};
 const child=symbolInstance(sound,0,0);
 child.symbolPlayback={mode:'movie',firstFrame:1};
 const wrapper={id:'wrapper',name:'Wrapper',width:16,height:16,shapes:[child],timeline:{duration:3,keys:[]}};
 const placed=symbolInstance(wrapper,0,0);
 placed.symbolPlayback={mode:'movie',firstFrame:0};
 p.symbols=[sound,wrapper];
 p.layers[0].keys=[{frame:0,shapes:[placed]},{frame:6,shapes:[]}];
 const levels=[-.25,.5], source=new Blob([pcm16WavFixture([levels.flatMap(level=>Array<number>(80).fill(level*32768))])]);
 const load=vi.fn(async()=>source);
 const expected=Float32Array.from([.5,-.25,.5,-.25,.5,-.25,0,0].flatMap(level=>Array<number>(80).fill(level)));
 expect((await prepareProjectAudio(p,load,{sceneAudioBaseRate:8000,includeMovieAudio:true})).channels[0]).toEqual(expected);
 expect(load).toHaveBeenCalledExactlyOnceWith('assets/audio/a.wav',expect.any(AbortSignal));
 load.mockClear();
 const selection=await prepareProjectAudio(p,load,{sceneAudioBaseRate:8000,includeMovieAudio:true,startFrame:4,endFrame:8});
 expect(selection.channels[0]).toEqual(expected.slice(320));
 const ordinary=await prepareProjectAudio(p,load,{sceneAudioBaseRate:8000});
 expect(ordinary.channels[0]).toEqual(new Float32Array(640));

 const distant={...sound,id:'distant',name:'Distant',shapes:[{...art,id:'distant-art'}],
   timeline:{...sound.timeline,audioClips:[{...sound.timeline.audioClips[0],assetId:'distant'}]}};
 p.symbols.push(distant);
 p.assets.push({...p.assets[0],id:'distant',path:'assets/audio/distant.wav'});
 p.layers.push({id:'distant-row',name:'Distant',visible:true,locked:false,keys:[{frame:0,shapes:[]},
   {frame:7,shapes:[{...symbolInstance(distant,0,0),symbolPlayback:{mode:'movie',firstFrame:0}}]}]});
 load.mockClear();
 const viewport=await prepareProjectAudio(p,load,{sceneAudioBaseRate:8000,includeMovieAudio:true,
   movieViewport:{},sampleRate:8000,startFrame:3,endFrame:6});
 expect(viewport.channels[0]).toEqual(expected.slice(240,480));
 expect(load).toHaveBeenCalledExactlyOnceWith('assets/audio/a.wav',expect.any(AbortSignal));
 const layerId=p.layers[0].id;
 expect(new Set(planMovieSoundtrack(p).filter(cue=>cue.clip.assetId==='a').map(cue=>cue.layerId))).toEqual(new Set([layerId]));
 load.mockClear();
 const row=await prepareProjectAudio(p,load,{sceneAudioBaseRate:8000,includeMovieAudio:true,movieViewport:{layerId},sampleRate:8000});
 expect(row.channels[0]).toEqual(expected);
 expect(load).toHaveBeenCalledExactlyOnceWith('assets/audio/a.wav',expect.any(AbortSignal));
 p.audioClips=[{...clip,solo:true}];
 expect(planMovieSoundtrack(p)).toEqual([]);
 const stop=new AbortController();
 stop.abort(Error('Cancelled'));
 expect(()=>planMovieSoundtrack(p,stop.signal)).toThrow('Cancelled');
});
it.each(['loop', 'movie', 'graphic inside movie'] as const)('lets a %s symbol Event finish after its placement disappears', async mode => {
 const p=fixture(), clip=p.audioClips![0];
 p.schemaVersion=79; p.duration=6; p.assets[0].audio!.frames=320;
 delete p.audioClips;
 const art:Vector={id:'art',kind:'rectangle',x:0,y:0,width:16,height:16,rotation:0,fill:'#ffffff',stroke:'#000000',strokeWidth:0,points:[]};
 const sound={id:'sound',name:'Sound',width:16,height:16,shapes:[art],
   timeline:{duration:2,keys:[],audioClips:[{...clip,layerId:'@base',startMode:'event' as const}]}};
 let placed=symbolInstance(sound,0,0);
 placed.symbolPlayback={mode:mode==='movie'?'movie':'loop',firstFrame:0};
 p.symbols=[sound];
 if (mode==='graphic inside movie') {
   const parent={id:'parent',name:'Parent',width:16,height:16,shapes:[placed],timeline:{duration:3,keys:[]}};
   p.symbols.push(parent);
   placed=symbolInstance(parent,0,0);
   placed.symbolPlayback={mode:'movie',firstFrame:0};
 }
 p.layers[0].keys=[{frame:0,shapes:[placed]},{frame:1,shapes:[]},{frame:2,shapes:[placed]},{frame:3,shapes:[]}];
 const load=async()=>new Blob([pcm16WavFixture([Array<number>(320).fill(8192)])]);
 const job={sceneAudioBaseRate:8000,includeMovieAudio:true};
 const full=await prepareProjectAudio(p,load,{...job,separateEvents:true});
 expect(full.eventSounds.map(e=>[e.startSample,e.channels[0].length])).toEqual([[0,320],[160,320]]);
 expect(full.channels[0]).toEqual(new Float32Array(480));
 const expected=new Float32Array(480).fill(.25).fill(.5,160,320);
 expect((await prepareProjectAudio(p,load,job)).channels[0]).toEqual(expected);
 expect((await prepareProjectAudio(p,load,{...job,startFrame:3,endFrame:4,sampleRate:8000,graphicViewport:{},movieViewport:{}})).channels[0]).toEqual(expected.slice(240,320));
 p.symbols[0].timeline!.audioClips![0].startMode='stream';
 expect((await prepareProjectAudio(p,load,job)).channels[0]).toEqual(new Float32Array(480).fill(.25,0,80).fill(.25,160,240));
});

it('plays the scene when a placed Movie Clip never reaches its Event key', async () => {
 const p=fixture(), clip=p.audioClips![0];
 p.schemaVersion=77;
 const art:Vector={id:'art',kind:'rectangle',x:0,y:0,width:16,height:16,rotation:0,fill:'#ffffff',stroke:'#000000',strokeWidth:0,points:[]};
 const symbol={id:'late',name:'Late',width:16,height:16,shapes:[art],timeline:{duration:4,keys:[],
   audioClips:[{...clip,layerId:'@base',startFrame:3,startMode:'event' as const}]}};
 const placed=symbolInstance(symbol,0,0); placed.symbolPlayback={mode:'movie',firstFrame:0};
 p.symbols=[symbol]; p.layers[0].keys=[{frame:0,shapes:[placed]},{frame:1,shapes:[]}];
 const result=await prepareProjectAudio(p,async()=>blob(),{sceneAudioBaseRate:8000,includeMovieAudio:true,
   loopMovieAudio:'if-available',loopMovieEvents:true,separateEvents:true});
 expect(result.eventSounds).toEqual([]);
 expect(result.channels[0]).toEqual(new Float32Array(160).fill(.5));
});

it('schedules Movie Clip Events on reentry and applies only Stops reached by that instance', async () => {
 const p=fixture(), clip=p.audioClips![0];
 p.schemaVersion=77;p.duration=8;p.assets[0].audio!.frames=320;
 delete p.audioClips;
 const art:Vector={id:'art',kind:'rectangle',x:0,y:0,width:16,height:16,
   rotation:0,fill:'#22cc22',stroke:'#000000',strokeWidth:0,points:[]};
 const sound={id:'sound',name:'Sound',width:16,height:16,shapes:[art],
   timeline:{duration:4,keys:[],audioClips:[{...clip,layerId:'@base',startMode:'event' as const,playbackFrames:2}]}};
 const movie=symbolInstance(sound,0,0);
 movie.symbolPlayback={mode:'movie',firstFrame:0};
 p.symbols=[sound];
 p.layers[0].keys=[{frame:0,shapes:[movie]},{frame:1,shapes:[]},
   {frame:3,shapes:[movie]},{frame:6,shapes:[]}];
 const wav=new Blob([pcm16WavFixture([Array<number>(320).fill(16384)])]);
 const load=vi.fn(async()=>wav);
 const result=await prepareProjectAudio(p,load,{sceneAudioBaseRate:8000,includeMovieAudio:true,separateEvents:true,dynamicStarts:true});
 expect(result.channels[0]).toEqual(new Float32Array(640));
 expect(result.eventSounds.map(cue=>[cue.startSample,cue.stopSample,cue.channels[0].length]))
   .toEqual([[0,undefined,320],[240,400,320]]);
 expect(result.eventSounds[0].channels[0]).toEqual(new Float32Array(320).fill(.25));
 expect(result.playbackGain).toBe(2);
 expect(load).toHaveBeenCalledOnce();
});
it('retains Movie Clip Start for live Event arbitration and blocks it during synchronized sound', async () => {
 const p=fixture(), clip=p.audioClips![0];
 p.schemaVersion=77;p.duration=4;p.assets[0].audio!.frames=320;
 delete p.audioClips;
 const art:Vector={id:'art',kind:'rectangle',x:0,y:0,width:16,height:16,
   rotation:0,fill:'#22cc22',stroke:'#000000',strokeWidth:0,points:[]};
 const event={...clip,layerId:'@base',startMode:'event' as const,playbackFrames:2};
 const start={...event,id:'start',startFrame:1,startMode:'if-idle' as const,playbackFrames:1};
 const sound={id:'sound',name:'Sound',width:16,height:16,shapes:[art],timeline:{
   duration:4,keys:[],audioClips:[event,start],
 }};
 const movie=symbolInstance(sound,0,0);
 movie.symbolPlayback={mode:'movie',firstFrame:0};
 p.symbols=[sound];p.layers[0].keys=[{frame:0,shapes:[movie]}];
 const wav=new Blob([pcm16WavFixture([Array<number>(320).fill(16384)])]);
 const job={sceneAudioBaseRate:8000,includeMovieAudio:true,separateEvents:true,dynamicStarts:true};
 const live=await prepareProjectAudio(p,async()=>wav,job);
 expect(live.eventSounds.map(cue=>[cue.startSample,cue.stopSample,cue.assetId,cue.ifIdle]))
   .toEqual([[0,160,'a',undefined],[80,160,'a',true]]);
 p.symbols[0].timeline!.audioClips!.push({...event,id:'stream',startMode:undefined});
 const blocked=await prepareProjectAudio(p,async()=>wav,job);
 expect(blocked.eventSounds).toHaveLength(1);
 expect(blocked.eventSounds[0].ifIdle).toBeUndefined();
 expect(blocked.channels[0].slice(0,160).map(sample=>sample*blocked.playbackGain))
   .toEqual(new Float32Array(160).fill(.5));
});
it('mixes a Graphic with its containing Movie Clip clock through wraps and reentry', async () => {
 const p=fixture(), clip=p.audioClips![0];
 p.schemaVersion=77;p.duration=9;
 delete p.audioClips;
 const art:Vector={id:'art',kind:'rectangle',x:0,y:0,width:16,height:16,
   rotation:0,fill:'#22cc22',stroke:'#000000',strokeWidth:0,points:[]};
 const sound={id:'sound',name:'Sound',width:16,height:16,shapes:[art],
   timeline:{duration:2,keys:[],audioClips:[{...clip,layerId:'@base'}]}};
 const graphic=symbolInstance(sound,0,0);
 graphic.symbolPlayback={mode:'loop',firstFrame:1};
 const wrapper={id:'wrapper',name:'Wrapper',width:16,height:16,shapes:[art],
   timeline:{duration:3,keys:[{frame:1,shapes:[graphic]}]}};
 const movie=symbolInstance(wrapper,0,0);
 movie.symbolPlayback={mode:'movie',firstFrame:2};
 p.symbols=[sound,wrapper];
 p.layers[0].keys=[{frame:0,shapes:[movie]},{frame:2,shapes:[{...movie,x:20}]},
   {frame:5,shapes:[]},{frame:7,shapes:[movie]}];
 const raw=new Blob([pcm16WavFixture([[-8192,16384].flatMap(sample=>Array<number>(80).fill(sample))])]);
 const load=vi.fn(async()=>raw);
 const expected=Float32Array.from([-.25,0,.5,-.25,0,0,0,-.25,0].flatMap(level=>Array<number>(80).fill(level)));
 expect(hasSceneGraphicAudio(p)).toBe(false);
 expect(hasPlacedMovieAudio(p)).toBe(true);
 expect(offlineSceneSoundtrack(p).audioClips).toEqual([sound.timeline.audioClips[0]]);
 expect(planMovieSoundtrack(p).every(cue=>cue.layerId===p.layers[0].id&&cue.symbolName==='Sound')).toBe(true);
 expect((await prepareProjectAudio(p,load,{sceneAudioBaseRate:8000,includeMovieAudio:true})).channels[0]).toEqual(expected);
 expect(load).toHaveBeenCalledExactlyOnceWith('assets/audio/a.wav',expect.any(AbortSignal));
 const row=await prepareProjectAudio(p,load,{sceneAudioBaseRate:8000,includeMovieAudio:true,
   movieViewport:{layerId:p.layers[0].id},sampleRate:8000,startFrame:2,endFrame:8});
 expect(row.channels[0]).toEqual(expected.slice(160,640));
 graphic.symbolPlayback={mode:'single',firstFrame:1};
 expect(hasPlacedMovieAudio(p)).toBe(false);
 expect(planMovieSoundtrack(p)).toEqual([]);
});

it('prepares a Movie Clip Stop beyond the repeat seam while the same instance visits it', async () => {
 const p=fixture(), clip=p.audioClips![0];
 p.schemaVersion=77;p.duration=3;p.assets[0].audio!.frames=320;
 delete p.audioClips;
 const art:Vector={id:'art',kind:'rectangle',x:0,y:0,width:16,height:16,
   rotation:0,fill:'#22cc22',stroke:'#000000',strokeWidth:0,points:[]};
 const sound={id:'sound',name:'Sound',width:16,height:16,shapes:[art],
   timeline:{duration:4,keys:[],audioClips:[{...clip,layerId:'@base',startMode:'event' as const,playbackFrames:2}]}};
 const movie=symbolInstance(sound,0,0);
 movie.symbolPlayback={mode:'movie',firstFrame:1};
 p.symbols=[sound];p.layers[0].keys=[{frame:0,shapes:[movie]}];
 const wav=new Blob([pcm16WavFixture([Array<number>(320).fill(16384)])]);
 const result=await prepareProjectAudio(p,async()=>wav,{sceneAudioBaseRate:8000,includeMovieAudio:true,
   separateEvents:true,dynamicStarts:true,loopMovieAudio:true,loopMovieEvents:true});
 expect(result.movieLoop).toEqual({startFrame:0,endFrame:12});
 expect(result.channels[0]).toEqual(new Float32Array(960));
 expect(result.eventSounds.map(cue=>[cue.startFrame,cue.startSample,cue.stopFrame,cue.stopSample,cue.movieCue]))
   .toEqual([[3,240,5,400,true],[7,560,9,720,true],[11,880,13,1040,true]]);
});
it('prepares a looping Movie Clip mix through scene wraps and keeps synchronized scene clips in phase', async () => {
 const p=fixture(), clip=p.audioClips![0];
 p.schemaVersion=77;p.duration=3;
 p.audioClips=[{...clip,id:'scene',startFrame:2,gain:.25,playbackFrames:1}];
 const art:Vector={id:'art',kind:'rectangle',x:0,y:0,width:16,height:16,
   rotation:0,fill:'#22cc22',stroke:'#000000',strokeWidth:0,points:[]};
 const sound={id:'sound',name:'Sound',width:16,height:16,shapes:[art],
   timeline:{duration:2,keys:[],audioClips:[{...clip,layerId:'@base'}]}};
 const survivor=symbolInstance(sound,0,0);
 survivor.symbolPlayback={mode:'movie',firstFrame:0};
 const returning={...symbolInstance(sound,25,0),symbolPlayback:{mode:'movie' as const,firstFrame:1}};
 p.symbols=[sound];
 p.layers[0].keys=[{frame:0,shapes:[survivor,returning]},{frame:1,shapes:[survivor]},
   {frame:2,shapes:[survivor,returning]}];
 const raw=new Blob([pcm16WavFixture([[-8192,16384].flatMap(sample=>Array<number>(80).fill(sample))])]);
 const load=vi.fn(async()=>raw);
 const result=await prepareProjectAudio(p,load,{sceneAudioBaseRate:8000,includeMovieAudio:true,loopMovieAudio:true});
 // The returning instance at frame 0 initially starts at local 1. After each wrap
 // it continues its prior exposure from frame 2 at local 0, so the first scene is an intro.
 expect(result.movieLoop).toEqual({startFrame:3, endFrame:9});
 expect(result.channels[0]).toEqual(Float32Array.from([.25,.5,.1875,.25,-.25,.9375,-.5,.5,.1875]
   .flatMap(level=>Array<number>(80).fill(level))));
 expect(load).toHaveBeenCalledExactlyOnceWith('assets/audio/a.wav',expect.any(AbortSignal));
 load.mockClear();
 p.audioClips![0].startMode='event';
 p.audioClips.push({...clip,id:'start',startMode:'if-idle',startFrame:0,gain:.25});
 const separate=await prepareProjectAudio(p,load,{sceneAudioBaseRate:8000,includeMovieAudio:true,loopMovieAudio:true,
   separateEvents:true,dynamicStarts:true});
 expect(separate.movieLoop).toEqual(result.movieLoop);
 expect(separate.eventSounds.map(({channels,...metadata})=>({...metadata,length:channels[0].length}))).toEqual([
   {startSample:160,stopSample:240,startFrame:2,stopFrame:3,assetId:'a',length:160},
   {startSample:0,startFrame:0,assetId:'a',ifIdle:true,length:160},
 ]);
 expect(separate.channels[0][160]*separate.playbackGain).toBe(.25);
 expect(separate.channels[0][400]*separate.playbackGain).toBe(1);
 expect(load).toHaveBeenCalledExactlyOnceWith('assets/audio/a.wav',expect.any(AbortSignal));
});

it('retains the natural Event buffer and moves its authored Stop into live cue metadata', async () => {
 const p=fixture();
 p.schemaVersion=75;
 Object.assign(p.audioClips![0],{startMode:'event',playbackFrames:1});
 const load=async()=>blob();
 const live=await prepareProjectAudio(p,load,{separateEvents:true,dynamicStarts:true});
 expect(live.eventSounds).toEqual([{startSample:0,stopSample:80,assetId:'a',channels:[new Float32Array(160).fill(.5)]}]);
 expect(live.channels[0]).toEqual(new Float32Array(160));
 expect((await prepareProjectAudio(p,load)).channels[0]).toEqual(new Float32Array(160).fill(.5,0,80));
});
it('defers finite Start decisions for Test Movie and retains timeline and export exclusions', async () => {
 const p=fixture();
 p.schemaVersion=75;
 const base=p.audioClips![0];
 p.audioClips=[{...base,startMode:'event'},{...base,id:'start',startFrame:1,startMode:'if-idle'}];
 const load=async()=>blob();
 const live=await prepareProjectAudio(p,load,{separateEvents:true,dynamicStarts:true});
 expect(live.eventSounds).toMatchObject([{assetId:'a',startSample:0},{assetId:'a',startSample:80,ifIdle:true}]);
 expect(live.channels[0]).toEqual(new Float32Array(160));
 const exportMix=await prepareProjectAudio(p,load,{separateEvents:true});
 expect(exportMix.eventSounds).toHaveLength(1);
 expect((await prepareProjectAudio(p,load)).channels[0]).toEqual(new Float32Array(160).fill(.5));
 delete p.audioClips[0].startMode;
 const withTrack=await prepareProjectAudio(p,load,{separateEvents:true,dynamicStarts:true});
 expect(withTrack.eventSounds).toEqual([]);
 expect(withTrack.channels[0]).toEqual(new Float32Array(160).fill(.5));
});
it('keeps audible finite Events separate in a full scene preview', async () => {
 const p=fixture();
 p.schemaVersion=75;
 const clip=p.audioClips![0];
 const event={...clip,id:'event',startFrame:1,endSamples:101,startMode:'event' as const};
 p.audioClips=[{...clip,startFrame:1,gain:.5},event];
 const load=async()=>blob(),before=clone(p);
 const full=await prepareProjectAudio(p,load,{separateEvents:true});
 expect(full.playbackGain).toBe(2);
 expect(full.channels[0]).toEqual(new Float32Array(160).fill(.125,80));
 expect(full.eventSounds).toEqual([{startSample:80,channels:[new Float32Array(101).fill(.25)]}]);
 expect((await prepareProjectAudio(p,load)).channels[0]).toEqual(new Float32Array(160).fill(.75,80));
 expect(p).toEqual(before);
 const range=await prepareProjectAudio(p,load,{startFrame:1,separateEvents:true});
 expect(range.eventSounds).toEqual([{startSample:0,channels:[new Float32Array(101).fill(.25)]}]);
 expect(range.channels[0]).toEqual(full.channels[0].slice(80));
 event.muted=true;
 expect((await prepareProjectAudio(p,load,{separateEvents:true})).eventSounds).toEqual([]);
 event.muted=false;
 Object.assign(event,{loopToEnd:true});
 expect((await prepareProjectAudio(p,load,{separateEvents:true})).eventSounds).toEqual([]);
});
it('uses the authored clip layout and ignores unreferenced stereo library assets',()=>{
 const p=fixture(),mono=p.audioClips![0];
 p.assets.push({id:'stereo',path:'assets/audio/stereo.wav',audio:{...p.assets[0].audio!,channels:2}});
 expect(authoredProjectAudioChannels(p)).toBe(1);
 p.audioClips!.push({...mono,id:'stereo-clip',assetId:'stereo'});
 expect(authoredProjectAudioChannels(p)).toBe(2);
 p.audioClips!.reverse();expect(authoredProjectAudioChannels(p)).toBe(2);
 p.audioClips=[{...mono,balanceEnvelope:[{sample:0,balance:-1}]}];expect(authoredProjectAudioChannels(p)).toBe(2);
});
it('maps balance points to stereo output and rejects collapsed output-rate points',async()=>{
 const p=fixture();p.schemaVersion=71;p.audioClips![0].balanceEnvelope=[{sample:0,balance:-1},{sample:80,balance:1}];
 const before=clone(p),full=await prepareProjectAudio(p,async()=>blob());expect(full.channels).toHaveLength(2);
 for(let i=0;i<160;i++){const b=Math.min(1,-1+i/40);expect(full.channels[0][i]).toBe(Math.fround(.5*(b>0?1-b:1)));expect(full.channels[1][i]).toBe(Math.fround(.5*(b<0?1+b:1)));}
 const mono=await prepareProjectAudio(p,async()=>blob(),{channelCount:1});expect(mono.channels[0]).toEqual(Float32Array.from(full.channels[0],(v,i)=>(v+full.channels[1][i])/2));expect(p).toEqual(before);
 const converted=await prepareProjectAudio(p,async()=>blob(),{sampleRate:16000});expect(converted.channels[0][80]).toBe(.5);expect(converted.channels[1][80]).toBe(.5);expect(converted.channels[0][160]).toBe(0);
 p.assets[0].audio!.sampleRate=48000;p.audioClips![0].balanceEnvelope=[{sample:0,balance:-1},{sample:1,balance:1}];
 await expect(prepareProjectAudio(p,async()=>new Blob([pcm16WavFixture([Array(160).fill(16384)],48000)]),{sampleRate:8000})).rejects.toThrow(/Balance envelope points/);
});
it('prepares looped trimmed sources at fractional FPS without restarting selected ranges',async()=>{
 const p=fixture();p.schemaVersion=70;p.fps=29.97;p.duration=4;p.audioClips![0]={...p.audioClips![0],startFrame:1,offsetSamples:3,endSamples:10,loopToEnd:true,repeatCount:1};
 const bytes=pcm16WavFixture([Array.from({length:160},(_,i)=>i*100)]),load=async()=>new Blob([bytes]),before=clone(p);
 const full=await prepareProjectAudio(p,load),selected=await prepareProjectAudio(p,load,{startFrame:2,endFrame:4});
 const start=Math.round(8000/29.97);
 for(let i=0;i<full.channels[0].length;i++)expect(full.channels[0][i]).toBe(i<start?0:Math.fround((((i-start)%7)+3)*100/32768));
 expect(selected.channels[0]).toEqual(full.channels[0].slice(Math.round(2*8000/29.97)));expect(p).toEqual(before);
 p.schemaVersion=69;await expect(prepareProjectAudio(p,load)).rejects.toThrow(/schema 70/);
});
it('attenuates the scene mix before clipping and validates master volume before reads',async()=>{
 const p=fixture();p.schemaVersion=69;p.audioMasterGain=.25;p.audioClips![0].gain=2;p.audioClips!.push({...p.audioClips![0],id:'other'});
 const before=clone(p),load=vi.fn(async()=>blob());
 expect((await prepareProjectAudio(p,load)).channels[0]).toEqual(new Float32Array(160).fill(.5));expect(p).toEqual(before);
 p.audioMasterGain=0;expect((await prepareProjectAudio(p,load)).channels[0]).toEqual(new Float32Array(160));
 p.audioMasterGain=NaN;load.mockClear();await expect(prepareProjectAudio(p,load)).rejects.toThrow(/master volume/);expect(load).not.toHaveBeenCalled();
});
it('mixes only saved solos, lets mute win, and retains validation and source ownership',async()=>{
 const p=fixture();p.schemaVersion=68;p.audioClips![0].solo=true;
 p.audioClips!.push({...p.audioClips![0],id:'other',solo:false,gain:2});const before=clone(p),load=vi.fn(async()=>blob());
 expect((await prepareProjectAudio(p,load)).channels[0]).toEqual(new Float32Array(160).fill(.5));expect(p).toEqual(before);
 p.audioClips![1].solo=true;expect((await prepareProjectAudio(p,load)).channels[0]).toEqual(new Float32Array(160).fill(1));
 p.audioClips![0].muted=true;p.audioClips![1].solo=false;expect((await prepareProjectAudio(p,load)).channels[0]).toEqual(new Float32Array(160));
 delete p.audioClips![0].solo;p.audioClips![1].gain=.5;expect((await prepareProjectAudio(p,load)).channels[0]).toEqual(new Float32Array(160).fill(.25));
 p.audioClips![0].solo=true;p.audioClips![1].gain=NaN;load.mockClear();await expect(prepareProjectAudio(p,load)).rejects.toThrow(/gain/);expect(load).not.toHaveBeenCalled();
});
it('does not activate unversioned PCM envelope metadata in saved projects',async()=>{
 const p=fixture();Object.assign(p.audioClips![0],{volumeEnvelope:[{sample:0,gain:0}]});
 await expect(prepareProjectAudio(p,async()=>blob())).rejects.toThrow(/schema 67/);
 p.schemaVersion=67;expect((await prepareProjectAudio(p,async()=>blob())).channels[0]).toEqual(new Float32Array(160));
});
it('versions balance, selects stereo automatically and honors explicit mono fold-down',async()=>{
 const p=fixture();Object.assign(p.audioClips![0],{balance:-1});
 await expect(prepareProjectAudio(p,async()=>blob())).rejects.toThrow(/schema 66/);
 p.schemaVersion=66;
 const result=await prepareProjectAudio(p,async()=>blob());
 expect(result.channels).toEqual([new Float32Array(160).fill(.5),new Float32Array(160)]);
 const mono=await prepareProjectAudio(p,async()=>blob(),{channelCount:1});
 expect(mono.channels).toEqual([new Float32Array(160).fill(.25)]);
});
it('rejects unversioned repeats then maps versioned trimmed cycles into selected output',async()=>{
 const p=fixture();p.schemaVersion=62;p.audioClips![0].endSamples=40;
 Object.assign(p.audioClips![0],{repeatCount:4});
 await expect(prepareProjectAudio(p,async()=>blob())).rejects.toThrow(/schema 65/);
 p.schemaVersion=65;
 const result=await prepareProjectAudio(p,async()=>blob());
 expect(result.channels[0]).toEqual(new Float32Array(160).fill(.5));
 const selected=await prepareProjectAudio(p,async()=>blob(),{startFrame:1,endFrame:2,sampleRate:16000});
 expect(selected.channels[0]).toEqual(new Float32Array(160).fill(.5));
});
it('mutes only the selected clip without bypassing validation, source reads or saved gain',async()=>{
 const p=fixture();p.schemaVersion=64;p.audioClips![0].muted=true;p.audioClips![0].gain=-2;
 const before=clone(p),load=vi.fn(async()=>blob());
 expect((await prepareProjectAudio(p,load)).channels[0]).toEqual(new Float32Array(160));
 expect(load).toHaveBeenCalledTimes(1);expect(p).toEqual(before);
 p.audioClips!.push({...p.audioClips![0],id:'other',gain:.5,muted:false});
 expect((await prepareProjectAudio(p,load,{startFrame:1,endFrame:2})).channels[0]).toEqual(new Float32Array(80).fill(.25));
 await expect(prepareProjectAudio(p,async()=>{throw Error('Missing WAV');})).rejects.toThrow('Missing WAV');
 p.audioClips![0].gain=NaN;load.mockClear();await expect(prepareProjectAudio(p,load)).rejects.toThrow(/gain/);expect(load).not.toHaveBeenCalled();
});
it('rejects unversioned out points and maps versioned trims through resampling',async()=>{
 const p=fixture();Object.assign(p.audioClips![0],{endSamples:1});
 await expect(prepareProjectAudio(p,async()=>blob())).rejects.toThrow(/schema 62/);
 p.schemaVersion=62;p.audioClips![0].offsetSamples=1;p.audioClips![0].endSamples=81;p.audioClips![0].fadeOutSamples=80;
 const result=await prepareProjectAudio(p,async()=>blob(),{sampleRate:11025});
 const length=Math.round(81*11025/8000)-Math.round(11025/8000);
 expect(result.channels[0][0]).toBe(.5);
 expect(result.channels[0][length-1]).toBe(0);
 expect(result.channels[0].slice(length)).toEqual(new Float32Array(result.channels[0].length-length));
});
it('loads each reference once and mixes detached original clips in order',async()=>{
 const p=fixture();p.audioClips!.push({...p.audioClips![0],id:'d',gain:0.5});const before=clone(p);
 const load=vi.fn(async()=>{p.audioClips![0].gain=0;return blob();});
 const result=await prepareProjectAudio(p,load);expect(load).toHaveBeenCalledTimes(1);expect(result.channels[0][0]).toBe(0.75);expect(result.channels[0].length).toBe(160);expect(p.assets).toEqual(before.assets);
});
it('rejects incompatible formats and original invalid values before reading files',async()=>{
 const p=fixture(),load=vi.fn(async()=>blob());p.assets.push({...clone(p.assets[0]),id:'b',path:'assets/audio/b.wav',audio:{...p.assets[0].audio!,sampleRate:16000}});p.audioClips!.push({...p.audioClips![0],id:'d',assetId:'b'});
 await expect(prepareProjectAudio(p,load)).rejects.toThrow(/matching/);expect(load).not.toHaveBeenCalled();p.audioClips![0].gain=NaN;await expect(prepareProjectAudio(p,load)).rejects.toThrow();expect(load).not.toHaveBeenCalled();
});
it('checks decoded metadata and missing files before publishing any mix',async()=>{
 const p=fixture();p.assets[0].audio!.frames=161;
 await expect(prepareProjectAudio(p,async()=>blob())).rejects.toThrow(/metadata mismatch/);
 await expect(prepareProjectAudio(fixture(),async()=>{throw Error('Missing WAV');})).rejects.toThrow('Missing WAV');
});
it('rejects oversized encoded admission before allocating bytes',async()=>{
 const arrayBuffer=vi.fn();await expect(prepareProjectAudio(fixture(),async()=>({size:MAX_AUDIO_FILE_BYTES+1,arrayBuffer}) as unknown as Blob)).rejects.toThrow(/budget/);expect(arrayBuffer).not.toHaveBeenCalled();
});
it('cancels a pending loader, ignores its late result and permits retry',async()=>{
 const controller=new AbortController();let release!:(value:Blob)=>void;let captured!:AbortSignal;
 const run=prepareProjectAudio(fixture(),async(_path,signal)=>{captured=signal;return new Promise(resolve=>{release=resolve;});},{signal:controller.signal});
 controller.abort();await expect(run).rejects.toThrow();expect(captured.aborted).toBe(true);release(blob());await Promise.resolve();
 expect((await prepareProjectAudio(fixture(),async()=>blob())).channels[0][0]).toBe(0.5);
});
it('times out idle loading and uses absolute selected sample boundaries',async()=>{
 await expect(prepareProjectAudio(fixture(),async()=>new Promise(()=>{}),{timeoutMs:5})).rejects.toThrow(/timed out/);
 const result=await prepareProjectAudio(fixture(),async()=>blob(),{startFrame:1,endFrame:2});expect(result.startSample).toBe(80);expect(result.endSample).toBe(160);expect(result.channels[0].length).toBe(80);
});

it('explicit output channels admit mixed mono/stereo while retaining actual metadata checks',async()=>{
 const p=fixture();p.assets.push({...clone(p.assets[0]),id:'b',path:'assets/audio/b.wav',audio:{...p.assets[0].audio!,channels:2}});p.audioClips!.push({...p.audioClips![0],id:'d',assetId:'b'});
 const load=vi.fn(async(path:string)=>path.endsWith('b.wav')?new Blob([pcm16WavFixture([Array(160).fill(8192),Array(160).fill(-8192)])]):blob());
 await expect(prepareProjectAudio(p,load)).rejects.toThrow(/matching/);expect(load).not.toHaveBeenCalled();
 await expect(prepareProjectAudio(p,load,{channelCount:null as unknown as 1})).rejects.toThrow(/output channels/);expect(load).not.toHaveBeenCalled();
 const stereo=await prepareProjectAudio(p,load,{channelCount:2});expect(stereo.channels.map(c=>c[0])).toEqual([0.75,0.25]);
 const mono=await prepareProjectAudio(p,load,{channelCount:1});expect(mono.channels.map(c=>c[0])).toEqual([0.5]);
 await expect(prepareProjectAudio(p,async()=>blob(),{channelCount:1})).rejects.toThrow(/metadata mismatch/);
});

it('uses saved fades without restarting them for selected ranges',async()=>{
 const p=fixture();p.audioClips![0].fadeInSamples=160;p.audioClips![0].fadeOutSamples=80;
 const full=await prepareProjectAudio(p,async()=>blob()),part=await prepareProjectAudio(p,async()=>blob(),{startFrame:1,endFrame:2});expect(full.channels[0][0]).toBe(0);expect(full.channels[0][159]).toBe(0);expect(full.channels[0][80]).toBeCloseTo(0.5*80/159);expect(part.channels[0]).toEqual(full.channels[0].slice(80));
});

it('explicit target rate converts each unique asset once and maps offset/fade boundaries',async()=>{
 const p=fixture();p.audioClips![0].offsetSamples=40;p.audioClips![0].fadeInSamples=80;p.audioClips![0].fadeOutSamples=40;
 p.audioClips!.push({...p.audioClips![0],id:'second',gain:0.5});vi.mocked(resamplePcm).mockClear();
 const result=await prepareProjectAudio(p,async()=>blob(),{sampleRate:16000});expect(resamplePcm).toHaveBeenCalledTimes(1);expect(result.channels[0].length).toBe(320);expect(result.channels[0][0]).toBe(0);expect(result.channels[0][159]).toBe(0.75);expect(result.channels[0][239]).toBe(0);expect(result.resampling).toEqual({assets:1,peak:0.5,clippedSamples:0});
 const selected=await prepareProjectAudio(p,async()=>blob(),{sampleRate:16000,startFrame:1,endFrame:2});expect(selected.channels[0]).toEqual(result.channels[0].slice(160));
});
it('rejects converted aggregate budgets and invalid explicit rates before loading',async()=>{
 const p=fixture(),load=vi.fn(async()=>blob());p.assets[0].audio!.frames=Math.floor(MAX_AUDIO_PCM_BYTES/4/24)+1;
 await expect(prepareProjectAudio(p,load,{sampleRate:192000})).rejects.toThrow(/converted PCM budget/);
 for(const sampleRate of [null,NaN,0,8000.5,192001])await expect(prepareProjectAudio(fixture(),load,{sampleRate:sampleRate as number})).rejects.toThrow();expect(load).not.toHaveBeenCalled();
});
it('keeps original metadata checking for explicitly resampled sources',async()=>{
 const p=fixture();p.assets[0].audio!.sampleRate=16000;await expect(prepareProjectAudio(p,async()=>blob(),{sampleRate:8000})).rejects.toThrow(/metadata mismatch/);
});

it('maps fade endpoint boundaries without a one-sample remainder overflow',async()=>{
 const p=fixture();p.audioClips![0].offsetSamples=1;p.audioClips![0].fadeInSamples=159;
 const result=await prepareProjectAudio(p,async()=>blob(),{sampleRate:11025});expect(result.channels[0].length).toBe(221);expect(result.channels[0][0]).toBe(0);expect(result.channels[0][219]).toBe(0.5);expect(result.channels[0][220]).toBe(0);
});

it('maps envelope points relative to rounded trim and rejects collapsed output times',async()=>{
 const p=fixture();p.schemaVersion=67;Object.assign(p.audioClips![0],{offsetSamples:1,endSamples:81,repeatCount:2,volumeEnvelope:[{sample:0,gain:0},{sample:40,gain:1}]});
 const result=await prepareProjectAudio(p,async()=>blob(),{sampleRate:16000});
 expect(result.channels[0][0]).toBe(0);expect(result.channels[0][40]).toBe(.25);expect(result.channels[0][80]).toBe(.5);expect(result.channels[0][160]).toBe(0);
 const selected=await prepareProjectAudio(p,async()=>blob(),{sampleRate:16000,startFrame:1,endFrame:2});
 expect(selected.channels[0]).toEqual(result.channels[0].slice(160));
 p.assets[0].audio!.sampleRate=16000;p.audioClips![0].volumeEnvelope=[{sample:0,gain:0},{sample:1,gain:1}];
 const bytes=pcm16WavFixture([Array(160).fill(16384)],16000);
 await expect(prepareProjectAudio(p,async()=>new Blob([bytes]),{sampleRate:8000})).rejects.toThrow(/too close/);
});
