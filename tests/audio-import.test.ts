import {expect,it,vi} from 'vitest';
import {newProject,clone,setAudioClips,type Asset,type Project} from '../packages/document/src';
import {changeProjectScenes} from '../packages/document/src/scenes';
import {pcm16WavFixture} from './wav-fixture';
import {decodePcm16Wav} from '../packages/audio/src/wav';
import {resamplePcm} from '../packages/audio/src/resample';
import {MAX_AUDIO_FILE_BYTES,MAX_AUDIO_PCM_BYTES} from '../packages/document/src/audio-limits';
vi.mock('../packages/audio/src/wav-async',async()=>{
 const {decodePcmWav,decodePcm16Wav}=await import('../packages/audio/src/wav');
 return {
  decodePcmWavImportAsync:vi.fn(async(bytes,options)=>decodePcmWav(bytes,options)),
  decodePcm16WavAsync:vi.fn(async(bytes,options)=>decodePcm16Wav(bytes,options)),
 };
});
vi.mock('../packages/audio/src/wav-encode-async',async()=>{
 const {encodePcm16Wav}=await import('../packages/audio/src/wav-encode');
 return {encodePcm16WavAsync:vi.fn(async(channels,rate)=>encodePcm16Wav(channels,rate))};
});
vi.mock('../packages/audio/src/resample',()=>({resamplePcm:vi.fn()}));
import {prepareAudioImport,persistAudioImport,AudioImportPersistenceError,importAudioLibraryBatch,AudioImportBatchPersistenceError} from '../packages/audio/src/import';
const bytes=()=>pcm16WavFixture([[0,16384,-32768]]);
const file=()=>new Blob([bytes()]);

it('validates every Library batch source before writing and reports incomplete persistence', async () => {
 const project=newProject(),before=clone(project);
 const first=new File([bytes()],'first.wav'),second=new File([bytes()],'second.wav');
 const invalid=new File([new Uint8Array(44)],'invalid.wav');
 const writeNewAudio=vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(Error('disk error'));
 const importBatch=(files:File[],signal=new AbortController().signal)=>
  importAudioLibraryBatch(project,files,{writeNewAudio},()=>project,()=>{},signal);
 await expect(importBatch([first,invalid])).rejects.toThrow(/invalid\.wav/);
 expect(writeNewAudio).not.toHaveBeenCalled();
 const partial=await importBatch([first,second]).catch(error=>error);
 expect(partial).toBeInstanceOf(AudioImportBatchPersistenceError);
 expect(partial.paths).toEqual(writeNewAudio.mock.calls.map(([path])=>path));
 expect(project).toEqual(before);
 const controller=new AbortController();
 writeNewAudio.mockReset().mockImplementationOnce(async()=>controller.abort(Error('cancelled')));
 const cancelled=await importBatch([first,second],controller.signal).catch(error=>error);
 expect(cancelled).toBeInstanceOf(AudioImportBatchPersistenceError);
 expect(cancelled.paths).toHaveLength(1);
 expect(writeNewAudio).toHaveBeenCalledTimes(1);
 expect(project).toEqual(before);
 writeNewAudio.mockReset();
 const result=await importBatch([first,second]);
 expect(result.nextProject.assets.map(item=>item.audio?.name)).toEqual(['first.wav','second.wav']);
 expect(result.nextProject.audioClips).toBeUndefined();
 expect(project).toEqual(before);
});
it('admits the complete batch placement before persisting any WAV', async () => {
 const project=newProject(),before=clone(project);
 const files=['tone.wav','harmony.wav'].map(name=>new File([bytes()],name));
 const writeNewAudio=vi.fn();
 const place=vi.fn((candidate:Project,assets:Asset[])=>{
  expect(assets.map(asset=>asset.audio?.name)).toEqual(files.map(file=>file.name));
  expect(candidate.assets).toEqual(assets);
  throw Error('Destination rejects the new clips');
 });
 await expect(importAudioLibraryBatch(project,files,{writeNewAudio},()=>project,place,new AbortController().signal))
  .rejects.toThrow('Destination rejects the new clips');
 expect(place).toHaveBeenCalledTimes(1);
 expect(writeNewAudio).not.toHaveBeenCalled();
 expect(project).toEqual(before);
});
it('captures an unlocked layer before reading and persists versioned ownership atomically',async()=>{
 const project=newProject(),before=clone(project),clip={startFrame:2,offsetSamples:0,gain:1,layerId:project.layers[0].id};
 const pending=prepareAudioImport(project,file(),'Sound',{clip});clip.layerId='changed';
 const prepared=await pending;expect(prepared.nextProject.schemaVersion).toBe(63);
 expect(prepared.nextProject.audioClips![0].layerId).toBe(project.layers[0].id);expect(project).toEqual(before);
 const writeNewAudio=vi.fn(async()=>{});project.layers[0].locked=true;
 await expect(persistAudioImport(prepared,{writeNewAudio},()=>project)).rejects.toThrow(/changed/);expect(writeNewAudio).not.toHaveBeenCalled();
 const arrayBuffer=vi.fn();
 for(const layerId of [project.layers[0].id,'missing',''])
  await expect(prepareAudioImport(project,{size:50,arrayBuffer} as unknown as Blob,'Sound',{clip:{...clip,layerId}})).rejects.toThrow(/unlocked/);
 expect(arrayBuffer).not.toHaveBeenCalled();
});
it('replaces audio by writing a fresh path and preserves identity and sample-based edits', async () => {
 const imported = await prepareAudioImport(newProject(), file(), 'Original.wav', {
  clip: { startFrame: 1, offsetSamples: 1, gain: 0.5 },
 });
 const project = imported.nextProject;
 const before = clone(project);
 const newBytes = pcm16WavFixture([[2048, -12000, 1024]]);
 const prepared = await prepareAudioImport(project, new Blob([newBytes]), 'Edited.wav', {
  replaceAssetId: imported.assetId,
 });
 expect(prepared.assetId).toBe(imported.assetId);
 expect(prepared.path).not.toBe(imported.path);
 const writeNewAudio = vi.fn(async () => {});
 const saved = await persistAudioImport(prepared, { writeNewAudio }, () => project);
 expect(writeNewAudio).toHaveBeenCalledExactlyOnceWith(prepared.path, newBytes, undefined);
 expect(saved.nextProject).toEqual({ ...before, assets: [{ ...before.assets[0], path: prepared.path }] });
 expect(project).toEqual(before);
});

it('uses the Library sample clock for replacement and rejects clipped conversion', async () => {
 const previous = await prepareAudioImport(newProject(), file(), 'Original.wav');
 const project = previous.nextProject;
 setAudioClips(project, [{ id: 'trim', assetId: previous.assetId, startFrame: 0,
  offsetSamples: 1, endSamples: 3, fadeOutSamples: 1, gain: 1 }]);
 const source = new Blob([pcm16WavFixture([[4096, 4096, -8192, -8192, 2048, 2048]], 16000)]);
 const channels = [Float32Array.from([4096, -8192, 2048], sample => sample / 32768)];
 const mock = vi.mocked(resamplePcm);
 mock.mockResolvedValueOnce({ channels, sampleRate: 8000, frames: 3, peak: 0.25, clippedSamples: 0 });
 const replace = () => prepareAudioImport(project, source, 'Edited.wav', { replaceAssetId: previous.assetId });
 const prepared = await replace();
 expect(mock).toHaveBeenCalledWith(expect.any(Array), 16000, 8000,
  expect.objectContaining({ waitForRenderer: true, maxBytes: MAX_AUDIO_PCM_BYTES, signal: expect.any(AbortSignal) }));
 expect(prepared.nextProject.assets[0].audio).toEqual(project.assets[0].audio);
 expect(prepared.nextProject.audioClips).toEqual(project.audioClips);
 expect(decodePcm16Wav(new Uint8Array(await prepared.payload.arrayBuffer()))).toMatchObject({ channels, sampleRate: 8000, frames: 3 });
 mock.mockResolvedValueOnce({ channels, sampleRate: 8000, frames: 3, peak: 1.02, clippedSamples: 1 });
 await expect(replace()).rejects.toThrow(/would clip the replacement/);
});

it('converts either channel layout at the original rate and budgets the expanded PCM', async () => {
 const create = (channels:number[][]) => prepareAudioImport(newProject(), new Blob([pcm16WavFixture(channels)]), 'Original.wav');
 const mono = await create([[1, 2, 3]]);
 const stereo = await create([[1, 2, 3], [4, 5, 6]]);
 const replace = async (original:typeof mono, samples:number[][]) => {
  const result = await prepareAudioImport(original.nextProject, new Blob([pcm16WavFixture(samples)]), 'Edited.wav',
   { replaceAssetId: original.assetId });
  return decodePcm16Wav(new Uint8Array(await result.payload.arrayBuffer()));
 };
 const mixed = await replace(mono, [[32767, -32768, 8192], [-32767, -32768, 4096]]);
 expect(mixed.channels).toEqual([Float32Array.from([0, -1, 6144/32768])]);
 const duplicated = await replace(stereo, [[32767, -32768, 4096]]);
 const expected = Float32Array.from([32767/32768, -1, 4096/32768]);
 expect(duplicated.channels).toEqual([expected, expected]);
 const large = {name:'Large',format:'pcm16-wav' as const,sampleRate:8000,channels:1 as const,frames:(MAX_AUDIO_FILE_BYTES-44)/2};
 stereo.nextProject.assets.push({id:'large',path:'assets/audio/large.wav',audio:large},
  {id:'pad',path:'assets/audio/pad.wav',audio:{...large,name:'Pad',frames:14}});
 await expect(replace(stereo, [[1, 2, 3, 4, 5]])).rejects.toThrow(/PCM budget after conversion/);
});

it('checks shortened replacements against inactive scene effects and prevents accidental empty clips', async () => {
 const project = newProject();
 project.assets = [{ id: 'cue', path: 'assets/audio/cue.wav', audio: { name: 'Cue', format: 'pcm16-wav', sampleRate: 8000, channels: 1, frames: 6 } }];
 setAudioClips(project, [{ id: 'faded', assetId: 'cue', startFrame: 0, offsetSamples: 1, gain: 1, fadeOutSamples: 3 }]);
 const inactive = changeProjectScenes(project, { kind: 'add', id: 'other', data: { duration: 24, layers: newProject().layers } });
 const prepare = (frames: number) => prepareAudioImport(inactive, new Blob([pcm16WavFixture([Array(frames).fill(1)])]),
  'Edited.wav', { replaceAssetId: 'cue' });
 await expect(prepare(1)).rejects.toThrow(/change whether an untrimmed clip plays/);
 await expect(prepare(3)).rejects.toThrow(/too short for an existing timeline trim or effect/);
 const result = await prepare(4);
 expect(result.nextProject.assets[0].audio?.frames).toBe(4);
 expect(result.nextProject.scenes).toEqual(inactive.scenes);
 expect(inactive.assets[0].audio?.frames).toBe(6);
});

it('prepares admitted metadata and immutable bytes without implicit clips or source mutation',async()=>{
 const project=newProject(),before=clone(project),result=await prepareAudioImport(project,file(),'Sound');
 expect(project).toEqual(before);expect(result.baseSignature).toBe(JSON.stringify(before));expect(result.nextProject.audioClips).toBeUndefined();
 expect(result.nextProject.assets[0]).toEqual({id:result.assetId,path:result.path,audio:{name:'Sound',format:'pcm16-wav',sampleRate:8000,channels:1,frames:3}});
 expect(new Uint8Array(await result.payload.arrayBuffer())).toEqual(bytes());result.nextProject.name='changed';expect(project).toEqual(before);
});

it.each([false, true])('repairs a file-inclusive RIFF size on import with an odd metadata chunk %s', async oddChunk => {
 const correct = pcm16WavFixture([[0, 16384, -32768], [15, -7, 32767]], 22050, oddChunk);
 const source = correct.slice();
 const header = new DataView(source.buffer);
 header.setUint32(4, source.length, true);
 const original = source.slice();
 const file = { size: source.length, arrayBuffer: async () => source.buffer } as Blob;
 expect(() => decodePcm16Wav(source)).toThrow(/file length/);

 const prepared = await prepareAudioImport(newProject(), file, 'Stereo.wav');
 expect(prepared.nextProject.assets[0].audio).toMatchObject({ sampleRate: 22050, channels: 2, frames: 3 });
 expect(new Uint8Array(await prepared.payload.arrayBuffer())).toEqual(correct);
 expect(source).toEqual(original);
});

it('rejects other RIFF size mismatches and truncated chunks after the supported size repair', async () => {
 const source = bytes();
 const header = new DataView(source.buffer);
 header.setUint32(4, source.length + 1, true);
 await expect(prepareAudioImport(newProject(), new Blob([source]), 'Incorrect.wav')).rejects.toThrow(/file length/);

 header.setUint32(4, source.length, true);
 header.setUint32(40, header.getUint32(40, true) + 2, true);
 await expect(prepareAudioImport(newProject(), new Blob([source]), 'Truncated.wav')).rejects.toThrow(/Truncated WAV chunk/);
});

it('detaches clip options and rejects invalid offsets before returning any candidate',async()=>{
 const project=newProject(),clip={startFrame:2,offsetSamples:1,gain:-0.5};const pending=prepareAudioImport(project,file(),'Sound',{clip});clip.gain=9;
 const result=await pending;expect(result.nextProject.audioClips![0].gain).toBe(-0.5);expect(result.nextProject.audioClips![0].assetId).toBe(result.assetId);
 await expect(prepareAudioImport(project,file(),'Sound',{clip:{...clip,offsetSamples:4}})).rejects.toThrow(/timing/);expect(project.assets).toEqual([]);
});
it('rejects original values, format and admission budgets without changing the project',async()=>{
 const project=newProject(),arrayBuffer=vi.fn();
 await expect(prepareAudioImport(project,{size:MAX_AUDIO_FILE_BYTES+1,arrayBuffer} as unknown as Blob,'Sound')).rejects.toThrow(/256 MiB/);expect(arrayBuffer).not.toHaveBeenCalled();
 project.fps=NaN;await expect(prepareAudioImport(project,file(),'Sound')).rejects.toThrow();expect(Number.isNaN(project.fps)).toBe(true);
 await expect(prepareAudioImport(newProject(),new Blob([new Uint8Array(44)]),'Sound')).rejects.toThrow(/RIFF/);
 const full=newProject();
 const audio={name:'full',format:'pcm16-wav' as const,sampleRate:8000,channels:1 as const,frames:(MAX_AUDIO_FILE_BYTES-44)/2};
 full.assets=[{id:'full',path:'assets/audio/full.wav',audio},
  {id:'tail',path:'assets/audio/tail.wav',audio:{...audio,name:'tail',frames:21}}];
 await expect(prepareAudioImport(full,file(),'Sound')).rejects.toThrow(/PCM.*budget/);expect(full.assets.length).toBe(2);
});
it('cancels or times out pending reads and allows a clean retry',async()=>{
 const controller=new AbortController();let release!:(b:ArrayBuffer)=>void;
 const delayed={size:50,arrayBuffer:()=>new Promise<ArrayBuffer>(resolve=>{release=resolve;})} as Blob;
 const run=prepareAudioImport(newProject(),delayed,'Sound',{signal:controller.signal});controller.abort();await expect(run).rejects.toThrow();release(bytes().buffer);await Promise.resolve();
 await expect(prepareAudioImport(newProject(),{size:50,arrayBuffer:()=>new Promise(()=>{})} as Blob,'Sound',{timeoutMs:5})).rejects.toThrow(/timed out/);
 expect((await prepareAudioImport(newProject(),file(),'Sound')).nextProject.assets.length).toBe(1);
});

it('persists admitted bytes before returning a detached publishable candidate',async()=>{
 const project=newProject(),prepared=await prepareAudioImport(project,file(),'Sound'),writeNewAudio=vi.fn(async()=>{});
 const result=await persistAudioImport(prepared,{writeNewAudio},()=>project);
 expect(writeNewAudio).toHaveBeenCalledWith(prepared.path,bytes(),undefined);expect(project.assets).toEqual([]);
 expect(result.nextProject).toEqual(prepared.nextProject);result.nextProject.name='other';expect(prepared.nextProject.name).not.toBe('other');
 await expect(persistAudioImport(prepared,{writeNewAudio},()=>project)).rejects.toThrow(/consumed/);expect(writeNewAudio).toHaveBeenCalledTimes(1);
});
it('rejects forged, modified and stale preparations before storage',async()=>{
 const project=newProject(),prepared=await prepareAudioImport(project,file(),'Sound'),writeNewAudio=vi.fn(async()=>{});
 await expect(persistAudioImport({...prepared},{writeNewAudio},()=>project)).rejects.toThrow(/unknown/);
 prepared.nextProject.name='modified';await expect(persistAudioImport(prepared,{writeNewAudio},()=>project)).rejects.toThrow(/changed/);
 const fresh=await prepareAudioImport(project,file(),'Sound');project.name='new state';await expect(persistAudioImport(fresh,{writeNewAudio},()=>project)).rejects.toThrow(/project changed/);expect(writeNewAudio).not.toHaveBeenCalled();
});
it('reports possible orphan assets on stale completion, cancellation and storage failures',async()=>{
 for(const mode of ['stale','cancel','failure']){
  const project=newProject(),controller=new AbortController(),prepared=await prepareAudioImport(project,file(),'Sound');
  const writeNewAudio=vi.fn(async()=>{if(mode==='stale')project.name='changed';if(mode==='cancel')controller.abort();if(mode==='failure')throw new Error('disk failure');});
  const error=await persistAudioImport(prepared,{writeNewAudio},()=>project,controller.signal).catch(e=>e);
  expect(error).toBeInstanceOf(AudioImportPersistenceError);expect(error.assetMayExist).toBe(true);expect(error.path).toBe(prepared.path);expect(error.cause).toBeDefined();expect(project.assets).toEqual([]);
  await expect(persistAudioImport(prepared,{writeNewAudio},()=>project)).rejects.toThrow(/consumed/);
 }
});
it('allows only one persistence invocation while retaining stale guards during writes',async()=>{
 const project=newProject(),prepared=await prepareAudioImport(project,file(),'Sound');let release!:()=>void;
 const writeNewAudio=vi.fn(()=>new Promise<void>(resolve=>{release=resolve;}));
 const first=persistAudioImport(prepared,{writeNewAudio},()=>project);
 await vi.waitFor(()=>expect(writeNewAudio).toHaveBeenCalledTimes(1));
 await expect(persistAudioImport(prepared,{writeNewAudio},()=>project)).rejects.toThrow(/consumed/);
 prepared.nextProject.name='changed during write';release();await expect(first).rejects.toBeInstanceOf(AudioImportPersistenceError);expect(project.assets).toEqual([]);
});
it('pre-cancellation never invokes storage or consumes admission',async()=>{
 const project=newProject(),prepared=await prepareAudioImport(project,file(),'Sound'),controller=new AbortController(),writeNewAudio=vi.fn(async()=>{});controller.abort();
 await expect(persistAudioImport(prepared,{writeNewAudio},()=>project,controller.signal)).rejects.toThrow();expect(writeNewAudio).not.toHaveBeenCalled();
 await persistAudioImport(prepared,{writeNewAudio},()=>project);expect(writeNewAudio).toHaveBeenCalledTimes(1);
});

it('persists preparation through the actual directory store before manifest save/load',async()=>{
 const {promises:fs}=await import('node:fs'),path=await import('node:path'),os=await import('node:os');
 const {NodeDirectoryStore,createDirectory}=await import('../packages/document/src/node-store');
 const {saveProject,loadProject}=await import('../packages/document/src/storage');
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'splash-admitted-import-'));
 try{
  const folder=path.join(root,'Import.spl');await createDirectory(folder);const store=new NodeDirectoryStore(folder),project=newProject();
  const prepared=await prepareAudioImport(project,file(),'Sound',{clip:{startFrame:1,offsetSamples:1,gain:0.5}});
  const persisted=await persistAudioImport(prepared,store,()=>project);
  expect(await store.readAudio(persisted.path)).toEqual(bytes());expect(project.assets).toEqual([]);
  await saveProject(store,persisted.nextProject,null);const loaded=await loadProject(store);
  expect(loaded.missingAssets).toEqual([]);expect(loaded.project).toEqual(persisted.nextProject);
 }finally{await fs.rm(root,{recursive:true,force:true});}
});
