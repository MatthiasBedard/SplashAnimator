import {visibleLayerAudio} from './visible-layer-audio';
import {validateProject,type AudioClip,type AudioGainPoint,type Project} from '../../document/src';
import {audioSampleRange,MAX_TIMELINE_MIX_SAMPLES,type TimelinePcmClip} from './pcm';
import { MAX_AUDIO_FILE_BYTES, MAX_AUDIO_PCM_BYTES } from '../../document/src/audio-limits';
import {decodePcm16WavAsync} from './wav-async';
import {mixTimelinePcmAsync} from './pcm-async';
import {audioClipStopFrame,boundStreamAudioClip,hasIndependentSceneAudio,needsStereoClipMix,skippedTimelineAudioStarts,timelineClipSamples,timelinePlaybackSampleRate} from './clip-timing';
import {graphicClipSamples,isFiniteEvent,planSceneGraphicAudio} from './graphic-symbol-audio';
import {findLoopingMovieSoundtrack,movieLoopSampleRate,movieSoundtrackCuesInRange,planLoopingMovieSoundtrack,planMovieSoundtrack,planMovieSoundtrackWithEvents} from './movie-soundtrack';

/** Select the authored mix layout without changing the strict preparation defaults. */
export function authoredProjectAudioChannels(project: Pick<Project, 'audioClips' | 'assets'>): 1 | 2 {
  const clips = project.audioClips ?? [];
  if (clips.some(needsStereoClipMix)) return 2;
  const referenced = new Set(clips.map(clip => clip.assetId));
  return project.assets.some(asset => referenced.has(asset.id) && asset.audio?.channels === 2) ? 2 : 1;
}

type DecodedProjectWav = Awaited<ReturnType<typeof decodePcm16WavAsync>>;

/** Reuse validated source PCM when one waveform preparation has retained a shared WAV. */
export class ProjectAudioDecodeCache {
  #sources = new WeakMap<Blob, DecodedProjectWav | null>();
  #retainedBytes = 0;

  share(blob: Blob) {
    if (!this.#sources.has(blob)) this.#sources.set(blob, null);
  }

  get(blob: Blob) {
    return this.#sources.get(blob);
  }

  remember(blob: Blob, pcm: DecodedProjectWav) {
    const bytes = pcm.frames * pcm.channels.length * Float32Array.BYTES_PER_ELEMENT;
    if (this.#sources.get(blob) !== null || this.#retainedBytes + bytes > 32 * 1024 * 1024) return;
    this.#sources.set(blob, pcm);
    this.#retainedBytes += bytes;
  }
}

export interface ProjectAudioJob {
  signal?:AbortSignal; timeoutMs?:number; startFrame?:number; endFrame?:number; channelCount?:1|2; sampleRate?:number;
  visibleLayersOnly?:boolean; skipSilentSources?:boolean; separateEvents?:boolean; dynamicStarts?:boolean; sceneAudioBaseRate?:number;
  includeMovieAudio?:boolean; loopMovieAudio?:boolean|'if-available'; loopMovieEvents?:boolean;
  movieViewport?:{layerId?:string}; graphicViewport?:{layerId?:string}; decodeCache?:ProjectAudioDecodeCache;
}
export type PreparedMovieEvent = {startSample:number;channels:Float32Array[];assetId?:string;ifIdle?:boolean;stopSample?:number;startFrame?:number;stopFrame?:number;movieCue?:true};
/** Loader must honor the signal where possible. Late results are ignored; no playback or writes.
 * Only referenced assets load, once each, serially. Blob admission precedes byte allocation.
 * The mix covers the half-open frame range [startFrame, endFrame).
 */
export async function prepareProjectAudio(project:Project,load:(path:string,signal:AbortSignal)=>Promise<Blob>,job:ProjectAudioJob={}){
  const {signal,timeoutMs=10000}=job;
  signal?.throwIfAborted();
  if(!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>60000)throw new Error('Invalid project audio deadline.');
  const validated=validateProject(project);
  const snapshot=job.visibleLayersOnly ? visibleLayerAudio(validated) : validated;
  const authoredRoot=(snapshot.audioClips??[]).map(clip=>boundStreamAudioClip(clip,snapshot));
  const scenePlayback=job.sceneAudioBaseRate!==undefined;
  const soloing=authoredRoot.some(clip=>clip.solo===true);
  if(job.loopMovieAudio&&(!scenePlayback||!job.includeMovieAudio||job.startFrame!==undefined||
    job.endFrame!==undefined||job.graphicViewport||job.movieViewport||(!job.separateEvents&&hasIndependentSceneAudio(snapshot))))
    throw Error('Looping Movie Clip audio requires a full scene and independent scheduling for Event or Start sounds.');
  const loopRate=job.loopMovieAudio?(job.sampleRate!==undefined?job.sampleRate:
    movieLoopSampleRate(snapshot,job.sceneAudioBaseRate!)):undefined;
  if(loopRate!==undefined)audioSampleRange(0,snapshot.duration,snapshot.fps,loopRate);
  if(job.loopMovieEvents&&(!job.loopMovieAudio||!job.separateEvents))
    throw Error('Movie Clip cues require independent loop playback.');
  const planLoop=job.loopMovieAudio==='if-available'?findLoopingMovieSoundtrack:planLoopingMovieSoundtrack;
  const looping=loopRate===undefined?undefined:planLoop(snapshot,loopRate,signal,
    job.loopMovieEvents?{dynamicStarts:!!job.dynamicStarts}:undefined);
  const liveStart=(clip:AudioClip)=>job.dynamicStarts&&clip.startMode==='if-idle'&&!clip.loopToEnd;
  const independent=(clip:AudioClip)=>!clip.loopToEnd&&(clip.startMode==='event'||liveStart(clip));
  const startFrame=job.startFrame??0,endFrame=looping?.endFrame??job.endFrame??snapshot.duration;
  const graphicLayer=job.graphicViewport?.layerId;
  const viewport=job.graphicViewport&&job.sampleRate!==undefined?{
    first:startFrame,end:endFrame,sampleRate:job.sampleRate,layerIds:graphicLayer===undefined?undefined:new Set([graphicLayer]),
  }:undefined;
  const includeMovie = scenePlayback && !soloing && job.includeMovieAudio;
  const movieEvents = includeMovie && job.separateEvents && !looping && !job.movieViewport
    ? planMovieSoundtrackWithEvents(snapshot, signal, job.dynamicStarts) : undefined;
  const movieAudio=looping?.cues??movieEvents?.cues??(includeMovie?
    planMovieSoundtrack(snapshot,signal,job.movieViewport?.layerId):[]);
  const graphicCues=scenePlayback&&!soloing?planSceneGraphicAudio(snapshot,signal,viewport):[];
  const graphics=job.separateEvents?graphicCues.filter(cue=>!isFiniteEvent(cue.clip)):graphicCues;
  const rootClips=looping?authoredRoot.filter(clip=>clip.gain&&!clip.muted&&clip.playbackFrames!==0):[...authoredRoot];
  if(job.separateEvents) for(const cue of graphicCues) if(isFiniteEvent(cue.clip)) rootClips.push(cue.clip);
  const exposed=looping?[]:[...graphics,
    ...(job.movieViewport&&job.sampleRate!==undefined?
      movieSoundtrackCuesInRange(snapshot,movieAudio,startFrame,endFrame,job.sampleRate):movieAudio)];
  const skipped = skippedTimelineAudioStarts(snapshot);
  if(looping){
    const scene=[...rootClips.filter(clip=>!independent(clip)&&!skipped.has(clip.id)).map(clip=>({
      clip,exposure:{startFrame:0,endFrame:snapshot.duration,localFrame:0},symbolName:'',layerId:clip.layerId??'',
    })),...graphics];
    if(scene.length*(endFrame/snapshot.duration)+movieAudio.length>10000)
      throw Error('Looping Movie Clip audio exceeds the scene mix budget. Use Play once with Movie Clip audio.');
    for(let shift=0;shift<endFrame;shift+=snapshot.duration){
      signal?.throwIfAborted();
      for(const cue of scene) exposed.push({...cue,exposure:{...cue.exposure,
        startFrame:cue.exposure.startFrame+shift,endFrame:cue.exposure.endFrame+shift}});
    }
    exposed.push(...movieAudio);
  }
  const movieEventClips=looping?.events??movieEvents?.events??[];
  const timelineClips=[...rootClips,...movieEventClips];
  const clips=[...timelineClips,...exposed.map(entry=>entry.clip)];
  if (clips.length>10000) throw Error('Symbol audio exceeds the scene mix budget.');
  if(!clips.length&&!scenePlayback)throw new Error('Project has no audio clips.');
  const assets=new Map(snapshot.assets.map(a=>[a.id,a]));
  const first=clips.length?assets.get(clips[0].assetId)!.audio!:undefined;
  const balanced=clips.some(needsStereoClipMix);
  const audio = { assets: snapshot.assets, audioClips: clips };
  const channelCount=job.channelCount!==undefined?job.channelCount:
    scenePlayback?authoredProjectAudioChannels(audio):balanced?2:first!.channels;
  const convertChannels=job.channelCount!==undefined||balanced||scenePlayback;
  if(channelCount!==1&&channelCount!==2)throw new Error('Invalid project audio output channels.');
  const sampleRate=loopRate??(job.sampleRate!==undefined?job.sampleRate:
    scenePlayback?timelinePlaybackSampleRate(audio,job.sceneAudioBaseRate!):first!.sampleRate);
  const range=audioSampleRange(startFrame,endFrame,snapshot.fps,sampleRate);
  if(!looping&&endFrame>snapshot.duration)throw new Error('Project audio range exceeds limits.');
  if(job.dynamicStarts&&!job.separateEvents)throw Error('Live Start cues require independent playback.');
  const gainFor=(clip:AudioClip,index:number)=>clip.playbackFrames===0||clip.muted||(soloing&&!clip.solo)||
    (index<rootClips.length&&!isFiniteEvent(clip)&&!liveStart(clip)&&skipped.has(clip.id))?0:clip.gain*(snapshot.audioMasterGain??1);
  const timelineBlocked=new Set<number>();
  if(timelineClips.some(liveStart)){
    const occupiedUntil=new Map<string,number>();
    // A synchronized voice follows the picture through Pause. Independent
    // voices arbitrate in Web Audio, where they can finish during Pause.
    const timings=timelineClips.flatMap((clip,index)=>gainFor(clip,index)===0?[]:[{
      clip,index,synchronized:!independent(clip),
      ...timelineClipSamples(clip,assets.get(clip.assetId)!.audio!,snapshot,sampleRate),
    }]);
    const blockStarts = (candidates:typeof timings,first:number) => {
      occupiedUntil.clear();
      for(const {clip,index,synchronized,start,end} of candidates.sort((a,b)=>a.start-b.start ||
        Number(b.clip.playbackOffsetFrames!==undefined)-Number(a.clip.playbackOffsetFrames!==undefined))){
        const occupied=occupiedUntil.get(clip.assetId)??0;
        if(index>=first&&!synchronized&&liveStart(clip)&&occupied>start)timelineBlocked.add(index);
        if(synchronized&&end>start)occupiedUntil.set(clip.assetId,Math.max(occupied,end));
      }
    };
    const timedMovieStarts=movieEventClips.some(liveStart);
    if(looping&&timedMovieStarts)blockStarts(timings.filter(({index})=>index<rootClips.length),0);
    if(timedMovieStarts&&(snapshot.audioMasterGain??1)>0){
      exposed.forEach((cue,index)=>timings.push({
        clip:cue.clip,index:timelineClips.length+index,synchronized:true,
        ...graphicClipSamples(cue,assets.get(cue.clip.assetId)!.audio!,snapshot.fps,sampleRate),
      }));
    }
    if(looping&&timedMovieStarts)
      blockStarts(timings.filter(({index})=>index>=rootClips.length),rootClips.length);
    else blockStarts(timings,0);
  }
  const events=new Map<number,{start:number;length:number;stopSample?:number;stopFrame?:number;movieCue?:true}>();
  let outputSamples=range.end-range.start;
  if(job.separateEvents){
    for(const [index,clip] of timelineClips.entries())if(independent(clip)&&!timelineBlocked.has(index)&&gainFor(clip,index)!==0){
      const audio=assets.get(clip.assetId)!.audio!,stopFrame=audioClipStopFrame(clip);
      const movieCue=!!looping&&index>=rootClips.length;
      if(clip.startFrame<startFrame||clip.startFrame>=endFrame)continue;
      const timedStop=stopFrame!==undefined&&(movieCue||stopFrame<=endFrame);
      const {start,end}=timelineClipSamples({...clip,playbackFrames:undefined},audio,snapshot,sampleRate);
      const stopSample=timedStop?Math.round(stopFrame*sampleRate/snapshot.fps):undefined;
      if(end>start){
        events.set(index,{start,length:end-start,...(movieCue?{movieCue:true}:{}),
          ...(stopSample!==undefined&&(stopSample<end||looping)?{stopSample,stopFrame}:{})});
        outputSamples+=end-start;
      }
    }
  }
  if(outputSamples*channelCount*4>MAX_AUDIO_PCM_BYTES)throw new Error('Project audio range exceeds limits.');
  // Keep headroom in the separate buffers and restore it after Web Audio sums the sources.
  const sum=events.size?timelineClips.reduce((total,clip,index)=>total+Math.abs(gainFor(clip,index)),0)+
    exposed.reduce((total,{clip})=>total+Math.abs(clip.gain)*(snapshot.audioMasterGain??1),0):1;
  const playbackGain=2**Math.ceil(Math.log2(Math.max(1,sum)));
  const gains = clips.map((clip, index) => index < timelineClips.length ? gainFor(clip, index) :
    clip.gain * (snapshot.audioMasterGain ?? 1));
  const selectedRange = !looping && (startFrame !== 0 || endFrame < snapshot.duration);
  // Keep the full clip list for mix decisions and the output clock. Only read sources
  // needed by the requested range, and skip zero-gain sources in waveform jobs.
  const rendered = clips.map((clip, index) => {
    if (clip.playbackFrames === 0 || (job.separateEvents && index < timelineClips.length && independent(clip) && !events.has(index))) return false;
    if (job.skipSilentSources && gains[index] === 0) return false;
    if (!selectedRange) return true;
    const metadata = assets.get(clip.assetId)!.audio!;
    const cue = exposed[index - timelineClips.length];
    const timing = cue ? graphicClipSamples(cue, metadata, snapshot.fps, sampleRate) :
      timelineClipSamples(clip, metadata, snapshot, sampleRate);
    return timing.end > timing.start && timing.start < range.end && timing.end > range.start;
  });
  const requiredSources = clips.filter((_, index) => rendered[index]);
  const admitted=new Set<string>();let convertedBytes=0;
  for(const clip of requiredSources){const a=assets.get(clip.assetId)!.audio!;
    if((job.sampleRate===undefined&&!scenePlayback&&a.sampleRate!==first!.sampleRate)||(!convertChannels&&a.channels!==first!.channels))throw new Error('Project audio requires matching sample rates and channels.');
    if(!admitted.has(clip.assetId)){admitted.add(clip.assetId);const frames=Math.round(a.frames*sampleRate/a.sampleRate);convertedBytes+=frames*a.channels*4;if(!Number.isSafeInteger(frames)||frames<1||convertedBytes>MAX_AUDIO_PCM_BYTES)throw new Error('Project converted PCM budget exceeded.');}
  }
  const controller=new AbortController(),deadline=Date.now()+timeoutMs;
  const abort=()=>controller.abort(signal?.reason??new DOMException('Audio preparation cancelled.','AbortError'));
  signal?.addEventListener('abort',abort,{once:true});
  const timer=setTimeout(()=>controller.abort(new Error('Project audio preparation timed out.')),timeoutMs);
  const wait=<T>(promise:Promise<T>)=>new Promise<T>((resolve,reject)=>{
    const stop=()=>reject(controller.signal.reason);
    controller.signal.addEventListener('abort',stop,{once:true});
    promise.then(value=>{controller.signal.removeEventListener('abort',stop);if(controller.signal.aborted)reject(controller.signal.reason);else resolve(value);},error=>{controller.signal.removeEventListener('abort',stop);reject(error);});
    if(controller.signal.aborted)stop();
  });
  const remaining=()=>{controller.signal.throwIfAborted();const n=deadline-Date.now();if(n<1)throw new Error('Project audio preparation timed out.');return n;};
  try{
    if(signal?.aborted)abort();
    const resampling={assets:0,peak:0,clippedSamples:0};
    const decoded=new Map<string,DecodedProjectWav>();let encodedBytes=0;
    for(const clip of requiredSources){
      if(decoded.has(clip.assetId))continue;
      remaining();const asset=assets.get(clip.assetId)!,metadata=asset.audio!;
      const blob=await wait(load(asset.path,controller.signal));
      if(!Number.isSafeInteger(blob.size)||blob.size<12||blob.size>MAX_AUDIO_FILE_BYTES||encodedBytes+blob.size>MAX_AUDIO_PCM_BYTES)throw new Error('Project audio encoded byte budget exceeded.');
      encodedBytes+=blob.size;
      let result = job.decodeCache?.get(blob);
      if (!result) {
        const bytes=new Uint8Array(await wait(blob.arrayBuffer()));
        if(bytes.length!==blob.size)throw new Error('Project audio file size changed.');
        result=await wait(decodePcm16WavAsync(bytes,{signal:controller.signal,timeoutMs:remaining(),maxPcmBytes:metadata.frames*metadata.channels*4}));
      }
      if(result.sampleRate!==metadata.sampleRate||result.frames!==metadata.frames||result.channels.length!==metadata.channels)throw new Error(`Audio metadata mismatch: ${asset.path}`);
      job.decodeCache?.remember(blob, result);
      if(result.sampleRate!==sampleRate){
        const {resamplePcm}=await import('./resample');remaining();
        const converted=await wait(resamplePcm(result.channels,result.sampleRate,sampleRate,{signal:controller.signal,timeoutMs:remaining(),waitForRenderer:true,maxBytes:MAX_AUDIO_PCM_BYTES}));
        resampling.assets++;resampling.peak=Math.max(resampling.peak,converted.peak);resampling.clippedSamples+=converted.clippedSamples;decoded.set(asset.id,converted);
      }else decoded.set(asset.id,result);
    }
    const sources = clips.map((clip, index): TimelinePcmClip | undefined => {
      if (!rendered[index]) return;
      const metadata=assets.get(clip.assetId)!.audio!,map=(sample:number)=>Math.round(sample*sampleRate/metadata.sampleRate),offsetSamples=map(clip.offsetSamples),end=clip.endSamples??metadata.frames;
      const exposure=exposed[index-timelineClips.length]?.exposure;
      const gain=gains[index];
      const mapGainPoints = (points: AudioGainPoint[] | undefined) => {
        const mapped = points?.map(point => ({ sample: map(clip.offsetSamples + point.sample) - offsetSamples, gain: point.gain }));
        if (mapped?.some((point, i) => point.sample >= map(end) - offsetSamples || (i > 0 && point.sample <= mapped[i - 1].sample)))
          throw Error('Volume envelope points are too close for the output sample rate. Space them farther apart or choose a higher sample rate.');
        return mapped;
      };
      const balanceEnvelope=clip.balanceEnvelope?.map(point=>({sample:map(clip.offsetSamples+point.sample)-offsetSamples,balance:point.balance}));
      if(balanceEnvelope?.some((point,i)=>point.sample>=map(end)-offsetSamples||(i>0&&point.sample<=balanceEnvelope[i-1].sample)))throw Error('Balance envelope points are too close for the output sample rate. Space them farther apart or choose a higher sample rate.');
      // Map only versioned document fields; extra metadata must not enable PCM-only features.
      return {startFrame:clip.startFrame,exposure,gain:gain/playbackGain,offsetSamples,endSamples:map(end),repeatCount:clip.repeatCount,loopToEnd:clip.loopToEnd,playbackFrames:clip.playbackFrames,playbackOffsetFrames:clip.playbackOffsetFrames,playbackWindowFrames:clip.playbackWindowFrames,balance:clip.balance,balanceEnvelope,
        volumeEnvelope:mapGainPoints(clip.volumeEnvelope),leftVolumeEnvelope:mapGainPoints(clip.leftVolumeEnvelope),rightVolumeEnvelope:mapGainPoints(clip.rightVolumeEnvelope),
        fadeInSamples:clip.fadeInSamples===undefined?undefined:map(clip.offsetSamples+clip.fadeInSamples)-offsetSamples,
        fadeOutSamples:clip.fadeOutSamples===undefined?undefined:map(end)-map(end-clip.fadeOutSamples),
        channels:decoded.get(clip.assetId)!.channels,sampleRate};
    });
    const mix=(input:TimelinePcmClip[],first:number,last:number)=>wait(mixTimelinePcmAsync(input,
      {startFrame:first,endFrame:last,fps:snapshot.fps,sampleRate,channelCount,convertChannels,
        maxBytes:MAX_AUDIO_PCM_BYTES,maxWorkSamples:MAX_TIMELINE_MIX_SAMPLES},
      {signal:controller.signal,timeoutMs:remaining(),maxInputBytes:MAX_AUDIO_PCM_BYTES}));
    const mixed=await mix(sources.filter((source, index): source is TimelinePcmClip => source !== undefined &&
      (looping ? index >= timelineClips.length : !events.has(index) && !timelineBlocked.has(index))),startFrame,endFrame);
    const eventSounds:PreparedMovieEvent[]=[];
    for(const [index,{start,length,stopSample,stopFrame,movieCue}] of events){
      const event=await mix([{...sources[index]!,startFrame:0,playbackFrames:undefined}],0,Math.ceil(length*snapshot.fps/sampleRate));
      const clip=clips[index];
      eventSounds.push({startSample:start-range.start,channels:event.channels.map(channel=>channel.slice(0,length)),
        ...(stopSample===undefined?{}:{stopSample:stopSample-range.start}),
        ...(looping?{startFrame:clip.startFrame,...(stopFrame===undefined?{}:{stopFrame}),...(movieCue?{movieCue}: {})}:{}),
        ...(job.dynamicStarts?{assetId:clip.assetId,...(liveStart(clip)?{ifIdle:true}:{})}:{})});
    }
    return {...mixed,resampling,eventSounds,playbackGain,
      ...(looping?{movieLoop:{startFrame:looping.startFrame,endFrame:looping.endFrame}}:{})};
  }finally{clearTimeout(timer);signal?.removeEventListener('abort',abort);controller.abort();}
}
