import { MAX_AUDIO_FILE_BYTES, MAX_AUDIO_PCM_BYTES } from '../../document/src/audio-limits';
import {id,setAudioClips,validateProject,type Project,type AudioAsset,type Asset} from '../../document/src';
import type {AudioAssetStore} from '../../document/src/storage';
import {projectSceneData} from '../../document/src/scenes';
import {decodePcm16WavAsync,decodePcmWavImportAsync,decodePcmAiffAsync,decodePcmAuAsync,decodeSoundDesignerIIAsync} from './wav-async';
import {resamplePcm} from './resample';
import {averageStereoChannels} from './pcm';
import {encodePcm16WavAsync} from './wav-encode-async';
import {audioImportFormat} from './import-formats';
export interface PreparedAudioImport {
 baseSignature:string;nextProject:Project;assetId:string;path:string;payload:Blob;
}
const admittedImports=new WeakMap<PreparedAudioImport,{signature:string;candidate:string;assetId:string;path:string;payload:Blob}>();
/** Once storage has been invoked, an error cannot promise that no asset was created. */
export class AudioImportPersistenceError extends Error {
 readonly assetMayExist=true;
 constructor(readonly path:string,cause:unknown){super(`Audio import was not published; an unreferenced asset may exist at ${path}.`,{cause});this.name='AudioImportPersistenceError';}
}
/** Persists only a genuine, unmodified preparation, once. Returns a detached candidate;
 * the caller must check baseSignature again when synchronously publishing through history.
 * Store errors/cancellation after write invocation are uncertain outcomes, never rollback.
 */
export async function persistAudioImport(prepared:PreparedAudioImport,store:Pick<AudioAssetStore,'writeNewAudio'>,current:()=>Project,signal?:AbortSignal){
 signal?.throwIfAborted();
 const admitted=admittedImports.get(prepared);
 if(!admitted)throw new Error('Audio import preparation is unknown or already consumed.');
 const check=()=>{
  signal?.throwIfAborted();
  if(prepared.baseSignature!==admitted.signature||prepared.assetId!==admitted.assetId||prepared.path!==admitted.path||prepared.payload!==admitted.payload||JSON.stringify(validateProject(prepared.nextProject))!==admitted.candidate)throw new Error('Audio import preparation changed.');
  if(JSON.stringify(validateProject(current()))!==admitted.signature)throw new Error('Audio import project changed.');
 };
 check();
 const bytes=new Uint8Array(await admitted.payload.arrayBuffer());
 check();
 // Another invocation may have consumed this preparation while bytes were loading.
 if(!admittedImports.delete(prepared))throw new Error('Audio import preparation is already consumed.');
 try{
  await store.writeNewAudio(admitted.path,bytes,signal);
  check();
  return {baseSignature:admitted.signature,path:admitted.path,nextProject:validateProject(JSON.parse(admitted.candidate))};
 }catch(cause){throw new AudioImportPersistenceError(admitted.path,cause);}
}
export interface AudioImportOptions {
 signal?:AbortSignal;timeoutMs?:number;
 /** Omit to import only the asset. No implicit clip or playback is created. */
 clip?:{startFrame:number;offsetSamples:number;gain:number;layerId?:string};
 /** Keep the Library identity and every existing sample-relative edit. */
 replaceAssetId?:string;
}
/** Prepares an immutable WAV payload and detached candidate document. No writes or live
 * mutations. Caller must verify baseSignature and persist the payload before publishing.
 */
export async function prepareAudioImport(project:Project,file:Blob,name:string,options:AudioImportOptions={}){
 const {signal,timeoutMs=30000,replaceAssetId}=options;signal?.throwIfAborted();
 if(!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>60000)throw new Error('Invalid audio import deadline.');
 const candidate=validateProject(project),baseSignature=JSON.stringify(candidate);
 if(typeof name!=='string'||!name.length||name.length>200)throw new Error('Invalid audio asset name.');
 const replacement=replaceAssetId===undefined?undefined:candidate.assets.find(asset=>asset.id===replaceAssetId);
 if(replaceAssetId!==undefined&&(!replacement?.audio||options.clip))
  throw Error('Choose an existing Library sound to replace.');
 if(!replacement&&candidate.assets.length>=10000)throw new Error('Audio import exceeds asset count.');
 const clip=options.clip===undefined?undefined:{...options.clip};
 if(clip&&(!Number.isSafeInteger(clip.startFrame)||clip.startFrame<0||clip.startFrame>=candidate.duration||!Number.isSafeInteger(clip.offsetSamples)||clip.offsetSamples<0||!Number.isFinite(clip.gain)||Math.abs(clip.gain)>16))throw new Error('Invalid imported audio clip.');
 if(clip?.layerId!==undefined&&!candidate.layers.some(layer=>layer.id===clip.layerId&&!layer.locked))throw new Error('Choose an existing unlocked timeline layer for imported audio.');
 if(clip&&(candidate.audioClips?.length??0)>=10000)throw new Error('Audio import exceeds clip count.');
 const previous=replacement?.audio;
 const remainingPcm=remainingAudioPcm(candidate)+(previous?previous.frames*previous.channels*4:0);
 const deadline=Date.now()+timeoutMs;
 const {payload,sampleRate,channels,frames}=await prepareAudioPayload(file,name,remainingPcm,signal,timeoutMs,previous);
 const version=id(),assetId=replacement?.id??version,path=`assets/audio/${version}.wav`;
 if(replacement&&previous){
  if(frames!==previous.frames){
   // The document validator permits zero-length clips. A replacement must not accidentally
   // silence an open-ended clip or activate one that was previously empty.
   const changesEmptyClip=(clip:{assetId:string;offsetSamples:number;endSamples?:number})=>
    clip.assetId===assetId&&clip.endSamples===undefined&&
    (clip.offsetSamples<previous.frames)!==(clip.offsetSamples<frames);
   if(Array.from(projectSceneData(candidate)).some(scene=>scene.audioClips?.some(changesEmptyClip))||
      candidate.symbols?.some(symbol=>symbol.timeline?.audioClips?.some(changesEmptyClip)))
    throw Error('The replacement would change whether an untrimmed clip plays. Adjust that clip or choose another file.');
  }
  replacement.path=path;
  replacement.audio={...previous,frames};
 }else{
  const audio:AudioAsset={name,format:'pcm16-wav',sampleRate,channels,frames};
  candidate.assets.push({id:assetId,path,audio});
 }
 if(clip)setAudioClips(candidate,[...(candidate.audioClips??[]),{id:id(),assetId,...clip}]);
 let nextProject:Project;
 try{nextProject=validateProject(candidate);}
 catch(cause){
  if(previous&&frames<previous.frames)
   throw Error('The replacement is too short for an existing timeline trim or effect. Choose a longer file or adjust the affected clips.',{cause});
  throw cause;
 }
 signal?.throwIfAborted();
 if(Date.now()>=deadline)throw new Error('Audio import timed out.');
 const prepared={baseSignature,nextProject,assetId,path,payload};
 admittedImports.set(prepared,{signature:baseSignature,candidate:JSON.stringify(nextProject),assetId,path,payload});
 return prepared;
}

function remainingAudioPcm(project:Project) {
 return MAX_AUDIO_PCM_BYTES-project.assets.reduce((sum,a)=>sum+(a.audio?a.audio.frames*a.audio.channels*4:0),0);
}

async function prepareAudioPayload(file:Blob,name:string,remainingPcm:number,signal:AbortSignal|undefined,timeoutMs:number,
 replacement?:Pick<AudioAsset,'sampleRate'|'channels'>) {
 if(remainingPcm<4)throw new Error('Audio project PCM budget exhausted.');
 const size=file.size;
 if(!Number.isSafeInteger(size)||size<12||size>MAX_AUDIO_FILE_BYTES)throw new Error(`Audio import requires a file between 12 bytes and ${MAX_AUDIO_FILE_BYTES / (1024 * 1024)} MiB.`);
 const format=audioImportFormat(name);
 const controller=new AbortController(),deadline=Date.now()+timeoutMs;
 const abort=()=>controller.abort(signal?.reason??new DOMException('Audio import cancelled.','AbortError'));
 signal?.addEventListener('abort',abort,{once:true});
 const timer=setTimeout(()=>controller.abort(new Error('Audio import timed out.')),timeoutMs);
 const wait=<T>(work:Promise<T>)=>new Promise<T>((resolve,reject)=>{
  const stop=()=>reject(controller.signal.reason);controller.signal.addEventListener('abort',stop,{once:true});
  work.then(value=>{controller.signal.removeEventListener('abort',stop);if(controller.signal.aborted)reject(controller.signal.reason);else resolve(value);},error=>{controller.signal.removeEventListener('abort',stop);reject(error);});
  if(controller.signal.aborted)stop();
 });
 try{
  if(signal?.aborted)abort();controller.signal.throwIfAborted();
  const buffer=await wait(file.arrayBuffer());
  if(buffer.byteLength!==size)throw new Error('Audio import file size changed.');
  let preparedAudio:{payload:Blob;sampleRate:number;channels:1|2;frames:number};
  if(format==='mp3'||format==='opus'||format==='ogg'||format==='flac'){
   const {transcodeCompressedAudio}=await wait(import('./compressed-audio-async'));
   // Do not transfer a caller's retained input buffer.
   preparedAudio=await wait(transcodeCompressedAudio(buffer.slice(0),format,remainingPcm,deadline,controller.signal));
  }else if(format==='aiff'||format==='au'||format==='sd2'){
   const left=deadline-Date.now();if(left<1)throw new Error('Audio import timed out.');
   const decode=format==='au'?decodePcmAuAsync:format==='sd2'?decodeSoundDesignerIIAsync:decodePcmAiffAsync;
   const decoded=await wait(decode(new Uint8Array(buffer),{signal:controller.signal,timeoutMs:left,maxPcmBytes:remainingPcm}));
   const encodeLeft=deadline-Date.now();if(encodeLeft<1)throw new Error('Audio import timed out.');
   const wav=await wait(encodePcm16WavAsync(decoded.channels,decoded.sampleRate,{signal:controller.signal,timeoutMs:encodeLeft,maxBytes:MAX_AUDIO_FILE_BYTES}));
   preparedAudio={payload:new Blob([wav as Uint8Array<ArrayBuffer>],{type:'audio/wav'}),sampleRate:decoded.sampleRate,channels:decoded.channels.length as 1|2,frames:decoded.frames};
  }else{
   // Some WAV writers include the eight-byte RIFF header in the RIFF size.
   // Fix only that size on an owned copy. The decoder still validates all chunks.
   const bytes=new Uint8Array(buffer.slice(0));
   const header=new DataView(bytes.buffer);
   if(header.getUint32(4,true)===bytes.length&&String.fromCharCode(...bytes.subarray(0,4))==='RIFF'&&
     String.fromCharCode(...bytes.subarray(8,12))==='WAVE')
    header.setUint32(4,bytes.length-8,true);
   const left=deadline-Date.now();if(left<1)throw new Error('Audio import timed out.');
   const decoded=await wait(decodePcmWavImportAsync(bytes,{signal:controller.signal,timeoutMs:left,maxPcmBytes:remainingPcm}));
   let wav:Uint8Array=bytes;
   if(decoded.bitsPerSample!==16||decoded.extensible||decoded.container){
    const encodeLeft=deadline-Date.now();if(encodeLeft<1)throw new Error('Audio import timed out.');
    wav=await wait(encodePcm16WavAsync(decoded.channels,decoded.sampleRate,{signal:controller.signal,timeoutMs:encodeLeft,maxBytes:MAX_AUDIO_FILE_BYTES}));
   }
   preparedAudio={payload:new Blob([wav as Uint8Array<ArrayBuffer>],{type:'audio/wav'}),sampleRate:decoded.sampleRate,channels:decoded.channels.length as 1|2,frames:decoded.frames};
  }
  if(replacement&&(preparedAudio.channels!==replacement.channels||preparedAudio.sampleRate!==replacement.sampleRate)){
   const remaining=()=>{
    const left=deadline-Date.now();
    if(left<1)throw Error('Audio import timed out.');
    return left;
   };
   const frames=Math.round(preparedAudio.frames*replacement.sampleRate/preparedAudio.sampleRate);
   if(frames*replacement.channels*4>remainingPcm)
    throw Error('Replacement exceeds the project PCM budget after conversion.');
   const input=new Uint8Array(await wait(preparedAudio.payload.arrayBuffer()));
   const decoded=await wait(decodePcm16WavAsync(input,{signal:controller.signal,timeoutMs:remaining(),maxPcmBytes:remainingPcm}));
   let samples=decoded.channels;
   if(samples.length===2&&replacement.channels===1)
    samples=[averageStereoChannels(samples[0],samples[1])];
   if(decoded.sampleRate!==replacement.sampleRate){
    const converted=await wait(resamplePcm(samples,decoded.sampleRate,replacement.sampleRate,{
     signal:controller.signal,timeoutMs:remaining(),maxBytes:remainingPcm,waitForRenderer:true,
    }));
    if(converted.clippedSamples)throw Error('Sample rate conversion would clip the replacement. Lower its level or use the original sample rate.');
    samples=converted.channels;
   }
   if(samples.length===1&&replacement.channels===2)samples=[samples[0],samples[0]];
   const wav=await wait(encodePcm16WavAsync(samples,replacement.sampleRate,{signal:controller.signal,timeoutMs:remaining(),maxBytes:MAX_AUDIO_FILE_BYTES}));
   preparedAudio={payload:new Blob([wav as Uint8Array<ArrayBuffer>],{type:'audio/wav'}),
    sampleRate:replacement.sampleRate,channels:replacement.channels,frames};
  }
  controller.signal.throwIfAborted();
  if(Date.now()>=deadline)throw new Error('Audio import timed out.');
  return preparedAudio;
 }finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);controller.abort();}
}

/** A batch updates the document only after every source validates and all WAV writes complete. */
export async function importAudioLibraryBatch(
 project:Project, files:readonly File[], store:Pick<AudioAssetStore,'writeNewAudio'>,
 current:()=>Project, place:(candidate:Project, assets:Asset[])=>void, signal:AbortSignal,
) {
 signal.throwIfAborted();
 const candidate=validateProject(project),baseSignature=JSON.stringify(candidate);
 const sources=[...files];
 if(sources.length<2||candidate.assets.length+sources.length>10000)
  throw Error('Invalid audio batch or project asset count.');
 const check=()=>{
  signal.throwIfAborted();
  if(JSON.stringify(validateProject(current()))!==baseSignature)throw Error('Audio import project changed.');
 };
 check();
 const payloads:{path:string;payload:Blob}[]=[];
 const originalAssetCount=candidate.assets.length;
 let remainingPcm=remainingAudioPcm(candidate),retainedBytes=0;
 const deadline=Date.now()+60000;
 for(const file of sources){
  const remaining=deadline-Date.now();
  if(remaining<1)throw Error('Audio import batch timed out.');
  if(!file.name.length||file.name.length>200||!audioImportFormat(file.name))
   throw Error(`Unsupported audio file: ${file.name}`);
  const decoded=await prepareAudioPayload(file,file.name,remainingPcm,signal,Math.min(remaining,30000))
   .catch(cause=>{
    signal.throwIfAborted();
    throw Error(`${file.name}: ${cause instanceof Error ? cause.message : String(cause)}`,{cause});
   });
  retainedBytes+=decoded.payload.size;
  if(retainedBytes>MAX_AUDIO_FILE_BYTES)throw Error(`Prepared audio exceeds the ${MAX_AUDIO_FILE_BYTES / (1024 * 1024)} MiB batch limit. Import fewer files at once.`);
  remainingPcm-=decoded.frames*decoded.channels*4;
  const assetId=id(),path=`assets/audio/${assetId}.wav`;
  candidate.assets.push({id:assetId,path,audio:{name:file.name,format:'pcm16-wav',sampleRate:decoded.sampleRate,
   channels:decoded.channels,frames:decoded.frames}});
  payloads.push({path,payload:decoded.payload});
 }
 place(candidate,candidate.assets.slice(originalAssetCount));
 const nextProject=validateProject(candidate);
 check();
 const paths:string[]=[];
 try{
  for(const {path,payload} of payloads){
   const bytes=new Uint8Array(await payload.arrayBuffer());
   check();
   paths.push(path);
   await store.writeNewAudio(path,bytes,signal);
   check();
  }
 }catch(cause){
  if(paths.length)throw new AudioImportBatchPersistenceError(paths,cause);
  throw cause;
 }
 return {baseSignature,nextProject,paths};
}

export class AudioImportBatchPersistenceError extends Error {
 constructor(readonly paths:readonly string[],cause:unknown){
  super(`Audio import was not published. ${paths.length} unreferenced WAV file(s) may exist in assets/audio.`,{cause});
  this.name='AudioImportBatchPersistenceError';
 }
}
