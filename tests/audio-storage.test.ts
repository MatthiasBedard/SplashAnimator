import {afterEach,expect,it,vi} from 'vitest';
import {promises as fs} from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {NodeDirectoryStore,createDirectory} from '../packages/document/src/node-store';
import {newProject,setAudioClips,setAudioMix,validateProject,clone} from '../packages/document/src';
import {changeProjectScenes} from '../packages/document/src/scenes';
import {saveProject,loadProject} from '../packages/document/src/storage';
import {MAX_AUDIO_FILE_BYTES} from '../packages/document/src/audio-limits';
import {pcm16WavFixture} from './wav-fixture';
const roots:string[]=[];
async function fixture(){const root=await fs.mkdtemp(path.join(os.tmpdir(),'splash-audio-'));roots.push(root);const folder=path.join(root,'Audio.spl');await createDirectory(folder);return {folder,store:new NodeDirectoryStore(folder)};}
afterEach(async()=>{for(const root of roots.splice(0))await fs.rm(root,{recursive:true,force:true});});
const wav=()=>pcm16WavFixture([[0,16384,-32768]]);
it('physically preserves independent scene master levels and resets without losing clips',async()=>{
 const {store}=await fixture();await store.writeNewAudio('assets/audio/test.wav',wav());
 let p=newProject();p.assets=[{id:'a',path:'assets/audio/test.wav',audio:{name:'Test',format:'pcm16-wav',sampleRate:8000,channels:1,frames:3}}];
 setAudioMix(p,[{id:'cue',assetId:'a',startFrame:0,offsetSamples:0,gain:.5}],.25);
 p=changeProjectScenes(p,{kind:'add',id:'other',data:{duration:24,layers:newProject().layers}});expect(p.audioMasterGain).toBeUndefined();
 setAudioMix(p,[],0);p=changeProjectScenes(p,{kind:'open',id:'main'});expect(p.audioMasterGain).toBe(.25);
 const first=await saveProject(store,p,null);expect((await loadProject(store)).project).toEqual(p);
 const clips=clone(p.audioClips!);setAudioMix(p,p.audioClips!,1);expect(p.schemaVersion).toBe(69);expect(p.audioClips).toEqual(clips);
 await saveProject(store,p,first);expect((await loadProject(store)).project).toEqual(p);expect(await store.readAudio('assets/audio/test.wav')).toEqual(wav());
});
for(const settings of [{},{leftVolumeEnvelope:[{sample:0,gain:.5}],rightVolumeEnvelope:[{sample:1,gain:.25}]},{balanceEnvelope:[{sample:0,balance:-1},{sample:1,balance:1}]},{loopToEnd:true,repeatCount:3},{loopToEnd:true,playbackFrames:6},{startMode:'if-idle' as const},{startMode:'event' as const},{startMode:'stream' as const},{solo:true},{solo:true,muted:true},{muted:true},{muted:true,repeatCount:3},{balance:-.5,repeatCount:3},{volumeEnvelope:[{sample:0,gain:.5},{sample:1,gain:0}]}])it(`physically retains audio ownership and ${JSON.stringify(settings)} with and without a scene catalog`,async()=>{
 const {store}=await fixture();await store.writeNewAudio('assets/audio/test.wav',wav());
 let project=newProject();project.assets=[{id:'a',path:'assets/audio/test.wav',audio:{name:'Test',format:'pcm16-wav',sampleRate:8000,channels:1,frames:3}}];
 setAudioClips(project,[{id:'cue',assetId:'a',layerId:project.layers[0].id,startFrame:0,offsetSamples:0,endSamples:2,gain:1,...settings}]);
 const first=await saveProject(store,project,null);expect((await loadProject(store)).project).toEqual(project);
 project=changeProjectScenes(project,{kind:'add',id:'other',data:{duration:24,layers:newProject().layers}});
 await saveProject(store,project,first);expect((await loadProject(store)).project).toEqual(project);
 expect(project.schemaVersion).toBe(settings.leftVolumeEnvelope?80:settings.startMode==='stream'?79:settings.startMode==='event'?75:settings.startMode?74:settings.playbackFrames?73:settings.balanceEnvelope?71:settings.loopToEnd?70:settings.solo?68:settings.volumeEnvelope?67:settings.balance?66:settings.repeatCount?65:settings.muted?64:63);expect(await store.readAudio('assets/audio/test.wav')).toEqual(wav());
});
it('versions trimmed clips atomically and preserves active and inactive trims through physical save/reopen',async()=>{
 const {store}=await fixture();await store.writeNewAudio('assets/audio/test.wav',wav());
 let project=newProject();project.assets=[{id:'a',path:'assets/audio/test.wav',audio:{name:'Test',format:'pcm16-wav',sampleRate:8000,channels:1,frames:3}}];
 const clip={id:'clip',assetId:'a',startFrame:0,offsetSamples:1,endSamples:3,gain:1,fadeOutSamples:2};
 const before=clone(project);
 for(const endSamples of [0,4,1.5,NaN,Infinity,null]){
  expect(()=>setAudioClips(project,[{...clip,endSamples:endSamples as number}])).toThrow();expect(project).toEqual(before);
 }
 expect(()=>validateProject({...project,audioClips:[clip]})).toThrow(/schema 62/);
 setAudioClips(project,[clip]);expect(project.schemaVersion).toBe(62);
 const first=await saveProject(store,project,null);expect((await loadProject(store)).project).toEqual(project);
 project=changeProjectScenes(project,{kind:'add',id:'second',data:{layers:newProject().layers,duration:10}});
 expect(project.schemaVersion).toBe(62);setAudioClips(project,[{...clip,id:'second-clip',offsetSamples:0,endSamples:2}]);
 const invalid=clone(project);invalid.scenes!.entries[0].data!.audioClips![0].endSamples=4;
 expect(()=>validateProject(invalid)).toThrow(/out point/);
 project=validateProject(changeProjectScenes(project,{kind:'open',id:'main'}));
 expect(project.audioClips).toEqual([clip]);
 await saveProject(store,project,first);expect((await loadProject(store)).project).toEqual(project);
 expect(await store.readAudio('assets/audio/test.wav')).toEqual(wav());
});
it('persists an owned binary snapshot and loads matching project references',async()=>{
 const {store,folder}=await fixture(),bytes=wav(),before=bytes.slice();const write=store.writeNewAudio('assets/audio/test.wav',bytes);bytes.fill(0);await write;
 expect(await store.readAudio('assets/audio/test.wav')).toEqual(before);
 const project=newProject();project.assets=[{id:'a',path:'assets/audio/test.wav',audio:{name:'Test',format:'pcm16-wav',sampleRate:8000,channels:1,frames:3}}];
 project.audioClips=[{id:'clip',assetId:'a',startFrame:0,offsetSamples:0,gain:1,fadeInSamples:2,fadeOutSamples:1}];
 await saveProject(store,project,null);expect((await loadProject(store)).missingAssets).toEqual([]);expect((await loadProject(store)).project).toEqual(project);
 expect(await fs.readdir(path.join(folder,'assets/audio'))).toEqual(['test.wav']);
});
it('never replaces existing artwork and leaves no temporary files on collision',async()=>{
 const {store,folder}=await fixture();await store.writeNewAudio('assets/audio/test.wav',wav());
 await expect(store.writeNewAudio('assets/audio/test.wav',new Uint8Array(50))).rejects.toThrow();expect(await store.readAudio('assets/audio/test.wav')).toEqual(wav());expect(await fs.readdir(path.join(folder,'assets/audio'))).toEqual(['test.wav']);
});
it('allows exactly one concurrent exclusive writer',async()=>{
 const {store}=await fixture(),first=wav(),second=wav();second[44]=77;
 const results=await Promise.allSettled([store.writeNewAudio('assets/audio/test.wav',first),store.writeNewAudio('assets/audio/test.wav',second)]);
 expect(results.filter(r=>r.status==='fulfilled').length).toBe(1);const bytes=await store.readAudio('assets/audio/test.wav');expect([first[44],second[44]]).toContain(bytes[44]);
});
it('rejects unsafe paths, shared views, empty files and oversized reads',async()=>{
 const {store,folder}=await fixture();for(const name of ['project.json','assets/audio/../outside.wav','assets/images/test.wav','assets/audio/test.mp3'])await expect(store.writeNewAudio(name,wav())).rejects.toThrow();
 await expect(store.writeNewAudio('assets/audio/test.wav',new Uint8Array(new SharedArrayBuffer(50)))).rejects.toThrow(/nonshared/);
 await expect(store.writeNewAudio('assets/audio/test.wav',new Uint8Array(0))).rejects.toThrow();
 const file=path.join(folder,'assets/audio/large.wav'),handle=await fs.open(file,'wx');await handle.truncate(MAX_AUDIO_FILE_BYTES+1);await handle.close();await expect(store.readAudio('assets/audio/large.wav')).rejects.toThrow(/limits/);
});
it('honors pre-cancelled reads and writes without publishing a destination',async()=>{
 const {store,folder}=await fixture(),controller=new AbortController();controller.abort();await expect(store.writeNewAudio('assets/audio/test.wav',wav(),controller.signal)).rejects.toThrow();await expect(store.readAudio('assets/audio/test.wav',controller.signal)).rejects.toThrow();expect(await fs.readdir(path.join(folder,'assets/audio'))).toEqual([]);
});
it('preserves a completed asset when manifest publication later conflicts',async()=>{
 const {store}=await fixture(),project=newProject();await saveProject(store,project,null);await store.writeNewAudio('assets/audio/test.wav',wav());project.assets=[{id:'a',path:'assets/audio/test.wav',audio:{name:'Test',format:'pcm16-wav',sampleRate:8000,channels:1,frames:3}}];
 await expect(saveProject(store,project,null)).rejects.toThrow(/changed on disk/);expect((await loadProject(store)).project.assets).toEqual([]);expect(await store.readAudio('assets/audio/test.wav')).toEqual(wav());
});

it('aborts after staging bytes but before publication and removes only its temporary file',async()=>{
 const {store,folder}=await fixture(),controller=new AbortController(),open=fs.open.bind(fs);
 const spy=vi.spyOn(fs,'open').mockImplementation(async(...args)=>{
  const handle=await open(...args);
  if(String(args[0]).endsWith('.tmp')){const sync=handle.sync.bind(handle);handle.sync=async()=>{await sync();controller.abort();};}
  return handle;
 });
 try{await expect(store.writeNewAudio('assets/audio/test.wav',wav(),controller.signal)).rejects.toThrow();}finally{spy.mockRestore();}
 expect(await fs.readdir(path.join(folder,'assets/audio'))).toEqual([]);
});
