import {expect,it} from 'vitest';
import {newProject,validateProject,migrateProject,setAudioClips,setAudioMix,clone,History,type AudioClip} from '../packages/document/src';
import {MAX_AUDIO_FILE_BYTES,MAX_AUDIO_PCM_BYTES} from '../packages/document/src/audio-limits';
const project=()=>{const p=newProject();p.assets=[{id:'sound',path:'assets/audio/sound.wav',audio:{name:'Sound',format:'pcm16-wav' as const,sampleRate:8000,channels:1 as const,frames:8000}}];return p;};
const clip=():AudioClip=>({id:'clip',assetId:'sound',startFrame:4,offsetSamples:12,gain:0.5});
it('versions idle-only Start and rejects unknown modes atomically', () => {
 const p = project();
 setAudioClips(p, [{ ...clip(), startMode: 'if-idle' }]);
 const before = clone(p);
 expect(p.schemaVersion).toBe(74);
 expect(() => validateProject({ ...p, schemaVersion: 73 })).toThrow(/schema 74/);
 expect(() => setAudioClips(p, [{ ...clip(), startMode: 'later' as AudioClip['startMode'] }])).toThrow(/start mode/);
 expect(p).toEqual(before);
});
it('versions split playback windows and rejects invalid timing or sync atomically', () => {
 const p = project();
 const fragment = { ...clip(), playbackOffsetFrames: 3, playbackWindowFrames: 6 };
 setAudioClips(p, [fragment]);
 expect(p.schemaVersion).toBe(78);
 expect(p.audioClips).toEqual([fragment]);
 expect(() => validateProject({ ...p, schemaVersion: 77 })).toThrow(/schema 78/);
 const before = clone(p);
 for (const edits of [{ playbackOffsetFrames: 0 }, { playbackWindowFrames: 100001 }, { startMode: 'event' as const }]) {
  expect(() => setAudioClips(p, [{ ...fragment, ...edits }])).toThrow(/playback window/);
  expect(p).toEqual(before);
 }
});
it('versions clip playback limits and rejects invalid frame counts atomically', () => {
 const p = project();
 setAudioClips(p, [{ ...clip(), playbackFrames: 6 }]);
 expect(p.schemaVersion).toBe(73);
 expect(() => validateProject({ ...p, schemaVersion: 72 })).toThrow(/schema 73/);
 const before = clone(p);
 for (const playbackFrames of [0, -1, 1.5, 100001]) {
  expect(() => setAudioClips(p, [{ ...clip(), playbackFrames }])).toThrow(/playback length/);
  expect(p).toEqual(before);
 }
 setAudioClips(p, [clip()]);
 expect(p.schemaVersion).toBe(73);
});
it('validates, owns and versions balance envelope edits atomically',()=>{
 const p=project(),balanceEnvelope=[{sample:0,balance:-1},{sample:40,balance:1}];setAudioClips(p,[{...clip(),balanceEnvelope}]);
 expect(p.schemaVersion).toBe(71);expect(()=>validateProject({...p,schemaVersion:70})).toThrow(/schema 71/);
 balanceEnvelope[0].balance=0;expect(p.audioClips![0].balanceEnvelope![0].balance).toBe(-1);const before=clone(p);
 for(const points of [[],null,[null],Array(9).fill({sample:0,balance:0}),[{sample:0,balance:NaN}],[{sample:0,balance:-1.01}],[{sample:8000,balance:0}],[{sample:1,balance:0},{sample:1,balance:1}]]){
  expect(()=>setAudioClips(p,[{...clip(),balanceEnvelope:points as AudioClip['balanceEnvelope']}])).toThrow(/balance envelope/);expect(p).toEqual(before);
 }
 setAudioMix(p,[clip()],.5);expect(p.schemaVersion).toBe(71);expect(p.audioClips![0].balanceEnvelope).toBeUndefined();
});
it('versions looping, rejects invalid and empty loops atomically and preserves master edits',()=>{
 const p=project();setAudioClips(p,[{...clip(),loopToEnd:true,repeatCount:3}]);expect(p.schemaVersion).toBe(70);
 expect(()=>validateProject({...p,schemaVersion:69})).toThrow(/schema 70/);const before=clone(p);
 for(const loopToEnd of [null,1,'true']){expect(()=>setAudioClips(p,[{...clip(),loopToEnd:loopToEnd as unknown as boolean}])).toThrow(/loop/);expect(p).toEqual(before);}
 expect(()=>setAudioClips(p,[{...clip(),loopToEnd:true,endSamples:12}])).toThrow(/nonempty/);expect(p).toEqual(before);
 setAudioMix(p,p.audioClips!,.5);expect(p.schemaVersion).toBe(70);expect(p.audioMasterGain).toBe(.5);
 setAudioClips(p,[{...clip(),repeatCount:3}]);expect(p.schemaVersion).toBe(70);expect(p.audioClips![0].loopToEnd).toBeUndefined();
});
it('commits master volume and clip edits atomically and retains schema after reset',()=>{
 const p=project();setAudioMix(p,[clip()],.25);expect(p.schemaVersion).toBe(69);expect(p.audioMasterGain).toBe(.25);
 expect(()=>validateProject({...p,schemaVersion:68})).toThrow(/schema 69/);const before=clone(p);
 for(const master of [NaN,Infinity,-.01,1.01,null,'0']){expect(()=>setAudioMix(p,[],master as number)).toThrow(/master volume/);expect(p).toEqual(before);}
 expect(()=>setAudioMix(p,[{...clip(),gain:NaN}],.5)).toThrow(/gain/);expect(p).toEqual(before);
 setAudioMix(p,p.audioClips!,1);expect(p.audioMasterGain).toBeUndefined();expect(p.schemaVersion).toBe(69);expect(p.audioClips).toEqual(before.audioClips);
 p.audioMasterGain=NaN;expect(()=>setAudioMix(p,[],1)).toThrow(/master volume/);
});
it('versions saved solo and preserves original state on invalid flags',()=>{
 const p=project();setAudioClips(p,[{...clip(),solo:true,muted:true}]);expect(p.schemaVersion).toBe(68);
 expect(()=>validateProject({...p,schemaVersion:67})).toThrow(/schema 68/);const before=clone(p);
 for(const solo of [null,0,1,'true']){expect(()=>setAudioClips(p,[{...clip(),solo:solo as unknown as boolean}])).toThrow(/solo/);expect(p).toEqual(before);}
 setAudioClips(p,[clip()]);expect(p.schemaVersion).toBe(68);expect(p.audioClips![0].solo).toBeUndefined();
});
it('versions balance and rejects invalid settings before mutation',()=>{
 const p=project();setAudioClips(p,[{...clip(),balance:-1}]);expect(p.schemaVersion).toBe(66);
 expect(()=>validateProject({...p,schemaVersion:65})).toThrow(/schema 66/);const before=clone(p);
 for(const balance of [null,NaN,Infinity,-1.01,1.01,'0']){
  expect(()=>setAudioClips(p,[{...clip(),balance:balance as number}])).toThrow(/balance/);expect(p).toEqual(before);
 }
 setAudioClips(p,[{...clip(),repeatCount:3,muted:true}]);expect(p.schemaVersion).toBe(66);
});
it('versions finite repeat counts and rejects invalid counts atomically',()=>{
 const p=project();setAudioClips(p,[{...clip(),repeatCount:3}]);expect(p.schemaVersion).toBe(65);
 expect(()=>validateProject({...p,schemaVersion:64})).toThrow(/schema 65/);
 const before=clone(p);
 for(const repeatCount of [null,0,-1,1.5,10001,NaN,Infinity,'2']){
  expect(()=>setAudioClips(p,[{...clip(),repeatCount:repeatCount as number}])).toThrow(/repeat count/);expect(p).toEqual(before);
 }
 setAudioClips(p,[{...clip(),muted:true,layerId:p.layers[0].id}]);expect(p.schemaVersion).toBe(65);
});
it('versions mute without losing signed gain and never downgrades a muted document',()=>{
 const p=project();setAudioClips(p,[{...clip(),gain:-.5,muted:true}]);
 expect(p.schemaVersion).toBe(64);expect(p.audioClips![0].gain).toBe(-.5);
 expect(()=>validateProject({...p,schemaVersion:63})).toThrow(/schema 64/);
 const before=clone(p);
 for(const muted of [null,0,1,'true']){expect(()=>setAudioClips(p,[{...clip(),muted:muted as unknown as boolean}])).toThrow(/mute/);expect(p).toEqual(before);}
 setAudioClips(p,[{...clip(),layerId:p.layers[0].id}]);expect(p.schemaVersion).toBe(64);
 expect(p.audioClips![0].muted).toBeUndefined();
});
it('owns detached root audio references with independent history and no artwork changes',()=>{
 const p=project(),before=clone(p),history=new History(),clips=[clip()];setAudioClips(p,clips);history.record(before,'Edit audio clips');clips[0].gain=9;
 expect(p.audioClips![0].gain).toBe(0.5);expect(p.layers).toEqual(before.layers);expect(p.duration).toBe(before.duration);
 const undone=history.undo(p)!;expect(undone.audioClips).toBeUndefined();expect(history.redo(undone)).toEqual(p);
 setAudioClips(p,[]);expect(p.audioClips).toBeUndefined();
});
it('rejects invalid original metadata and clip values before any mutation',()=>{
 const p=project();setAudioClips(p,[clip()]);const before=clone(p);
 for(const bad of [{...clip(),startFrame:48},{...clip(),offsetSamples:8001},{...clip(),gain:NaN},{...clip(),gain:Infinity},{...clip(),assetId:'missing'},{...clip(),id:''}]){
  expect(()=>setAudioClips(p,[bad])).toThrow();expect(p).toEqual(before);
 }
 expect(()=>setAudioClips(p,[clip(),clip()])).toThrow();expect(p).toEqual(before);
 for(const patch of [{frames:NaN},{frames:Infinity},{frames:0},{channels:3},{sampleRate:7999},{format:'mp3'},{frames:(MAX_AUDIO_FILE_BYTES-44)/2+1}])expect(()=>validateProject({...p,assets:[{...p.assets[0],audio:{...p.assets[0].audio,...patch}}]})).toThrow();
 p.assets[0].audio!.frames=NaN;expect(()=>setAudioClips(p,[])).toThrow();expect(Number.isNaN(p.assets[0].audio!.frames)).toBe(true);
});
it('enforces audio paths and aggregate PCM budgets without accepting bitmap aliases',()=>{
 const p=project();for(const path of ['assets/images/sound.wav','assets/audio/../sound.wav','assets/audio/sound.mp3'])expect(()=>validateProject({...p,assets:[{...p.assets[0],path}]})).toThrow();
 expect(()=>validateProject({...p,assets:[{...p.assets[0],audio:Object.assign([],p.assets[0].audio)}]})).toThrow();
 const a=p.assets[0];a.audio!.frames=MAX_AUDIO_PCM_BYTES/8;expect(validateProject(p).assets).toEqual(p.assets);
 p.assets.push({...clone(a),id:'second',path:'assets/audio/second.wav'});expect(validateProject(p).assets.length).toBe(2);
 p.assets[1].audio!.frames++;expect(()=>validateProject(p)).toThrow(/PCM budget/);
 expect(()=>validateProject({...project(),assets:[{...a,bitmap:{name:'bad',width:1,height:1}}]})).toThrow(/ambiguous/);
});
it('migrates schema 41 without inventing audio and rejects unversioned references before cloning',()=>{
 const p=newProject(),legacy={...p,schemaVersion:41};expect(migrateProject(legacy)).toEqual(p);expect(legacy.schemaVersion).toBe(41);
 for(const schemaVersion of [0,40,41]){
  expect(()=>migrateProject({...legacy,schemaVersion,audioClips:[]})).toThrow(/schema 42/);
  expect(()=>migrateProject({...project(),schemaVersion})).toThrow(/schema 42/);
 }
 const invalid={...legacy,fps:NaN};expect(()=>migrateProject(invalid)).toThrow();expect(Number.isNaN(invalid.fps)).toBe(true);
});
it('keeps root audio timing independent of short symbol timelines',()=>{
 const p=project();setAudioClips(p,[{...clip(),startFrame:40}]);
 p.symbols=[{id:'symbol',name:'Short',width:10,height:10,shapes:[{id:'shape',kind:'rectangle',x:0,y:0,width:10,height:10,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]}],timeline:{duration:2,keys:[]}}];
 expect(validateProject(p).audioClips).toEqual(p.audioClips);
});

it('persists detached fade references through history and migrates only versioned envelopes',()=>{
 const p=project(),before=clone(p),history=new History(),draft={...clip(),fadeInSamples:400,fadeOutSamples:800};setAudioClips(p,[draft]);history.record(before,'Fade audio');draft.fadeInSamples=1;
 expect(p.audioClips![0].fadeInSamples).toBe(400);const undone=history.undo(p)!;expect(undone.audioClips).toBeUndefined();expect(history.redo(undone)).toEqual(p);
 const legacy={...before,schemaVersion:42};expect(migrateProject(legacy)).toEqual(before);expect(legacy.schemaVersion).toBe(42);
 expect(()=>migrateProject({...p,schemaVersion:42})).toThrow(/schema 43/);
 for(const fade of [NaN,Infinity,-1,0.5,null,7989]){const snapshot=clone(p);expect(()=>setAudioClips(p,[{...clip(),fadeInSamples:fade as number}])).toThrow(/fade/);expect(p).toEqual(snapshot);}
 const invalid={...p,audioClips:[{...clip(),fadeOutSamples:NaN}]};expect(()=>validateProject(invalid)).toThrow(/fade/);expect(Number.isNaN(invalid.audioClips[0].fadeOutSamples)).toBe(true);
});

it('owns versioned envelope points and rejects invalid edits atomically',()=>{
 const p=project(),draft={...clip(),volumeEnvelope:[{sample:0,gain:.5},{sample:20,gain:0}]};
 setAudioClips(p,[draft]);expect(p.schemaVersion).toBe(67);draft.volumeEnvelope[0].gain=1;
 expect(p.audioClips![0].volumeEnvelope![0].gain).toBe(.5);
 expect(()=>validateProject({...p,schemaVersion:66})).toThrow(/schema 67/);
 const before=clone(p);
 for(const volumeEnvelope of [null,[],Array(9).fill({sample:0,gain:1}),[null],[{sample:0,gain:NaN}],[{sample:0,gain:1.01}],[{sample:7988,gain:1}],[{sample:0,gain:1},{sample:0,gain:0}],[{sample:.5,gain:1}]]){
  expect(()=>setAudioClips(p,[{...clip(),volumeEnvelope:volumeEnvelope as AudioClip['volumeEnvelope']}])).toThrow(/envelope/);expect(p).toEqual(before);
 }
 setAudioClips(p,[clip()]);expect(p.schemaVersion).toBe(67);
});

it('allows one sound per layer keyframe and rejects conflicting placements atomically', () => {
  const p = project();
  const first = { ...clip(), layerId: p.layers[0].id };
  const next = { ...first, id: 'next', startFrame: first.startFrame + 1 };
  const other = { ...first, id: 'other', layerId: 'other-layer' };
  p.layers.push({ ...clone(p.layers[0]), id: other.layerId });
  setAudioClips(p, [first, next, other, { ...clip(), id: 'scene' }]);
  const before = clone(p);
  expect(() => setAudioClips(p, [...p.audioClips!, { ...first, id: 'copy' }])).toThrow(/only one sound/);
  expect(() => setAudioMix(p, [first, { ...next, startFrame: first.startFrame }], .5)).toThrow(/only one sound/);
  expect(p).toEqual(before);
  p.audioClips!.push({ ...first, id: 'old-overlap' });
  expect(validateProject(p)).toEqual(p);
  setAudioClips(p, p.audioClips!.map(clip => ({ ...clip, gain: .25 })));
  expect(() => setAudioClips(p, [...p.audioClips!, { ...first, id: 'third' }])).toThrow(/only one sound/);
});
