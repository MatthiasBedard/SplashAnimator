<script lang="ts">
 import {untrack} from 'svelte';
 import {SvelteMap,SvelteSet} from 'svelte/reactivity';
 import {clone,type AudioClip,type Project} from '../../../packages/document/src';
 import type {LayerSymbolAudioCue} from '../../../packages/audio/src/graphic-symbol-audio';
 import {audioDirectory} from './storage';
 import {movieSoundtrackCuesInRange} from '../../../packages/audio/src/movie-soundtrack';
 import {preferWaveformRange,waveformRenderStart} from './waveform-render-start.svelte';
 import {audioWaveformPaths,boundLayerWaveformClip,graphicWaveformSpan,skippedTimelineAudioStarts,timelineWaveformSampleRate,waveformClipSamples,waveformGraphicCues,waveformProjectRange,waveformRepeatMarks,waveformSilenceReason,waveformStopMarkers,type MovieWaveformPlan} from './audio-waveform';
 let {project,documentOwner,folder=null,loadAudio,width,height,frame,frameStart,cellWidth,layerIds,refresh=0,rowOrigin=25,rowStep=28,label='Timeline layer audio waveforms',includeGraphicAudio=false,showStereo=false,moviePlan={cues:[],error:''}}:{
   project:Project;documentOwner:object;folder?:string|null;loadAudio?:(path:string,signal:AbortSignal)=>Promise<Uint8Array>;width:number;height:number;frame:number;frameStart:number;cellWidth:number;layerIds:(string|null)[];refresh?:number;rowOrigin?:number;rowStep?:number;label?:string;includeGraphicAudio?:boolean;showStereo?:boolean;moviePlan?:MovieWaveformPlan;
 }=$props();
 type PaintedRow = Awaited<ReturnType<typeof audioWaveformPaths>> & {first:number};
 const paths = new SvelteMap<string,PaintedRow>();
 let failures=$state.raw(new SvelteMap<string,string>());
 let waveState=$state('loading'),message=$state('Preparing layer audio'),globalFailure=$state('');
 const pixels=$derived(Math.max(1,Math.min(8192,Math.ceil(width))));
 const columns=$derived(Math.ceil(pixels/cellWidth));
 const renderStart=waveformRenderStart(()=>frameStart,()=>columns,()=>waveState==='loading');
 const firstToDraw=$derived(renderStart());
 const last=$derived(Math.min(project.duration,frameStart+columns));
 const drawEnd=$derived(Math.min(project.duration,firstToDraw+columns));
 const sampleRate=$derived(timelineWaveformSampleRate(project,includeGraphicAudio,moviePlan.cues));
 const viewport=$derived({frameStart,width,cellWidth,fps:project.fps,duration:project.duration,sampleRate});
 const selectedLayers=$derived(new SvelteSet(layerIds.filter(id=>id!==null)));
 function layerCues(first:number,end:number){
   const graphic=waveformGraphicCues(project,includeGraphicAudio,first,end,sampleRate,selectedLayers);
   const layers=new SvelteMap<string,{cues:LayerSymbolAudioCue[];movie:boolean}>();
   function add(cue:LayerSymbolAudioCue,movie:boolean){
     const owned=layers.get(cue.layerId);
     if(owned){owned.cues.push(cue);owned.movie||=movie;}
     else layers.set(cue.layerId,{cues:[cue],movie});
   }
   for(const cue of graphic.cues)add(cue,false);
   const movies=movieSoundtrackCuesInRange(project,moviePlan.cues,first,end,sampleRate);
   for(const cue of movies)
     if(selectedLayers.has(cue.layerId))add({...cue,symbolName:`${cue.symbolName} · Movie Clip`},true);
   return {layers,error:graphic.error};
 }
 const drawCues=$derived(layerCues(firstToDraw,drawEnd));
 const symbolByLayer=$derived((frameStart===firstToDraw ? drawCues : layerCues(frameStart,last)).layers);
 // A Stop beyond the drawn exposure can still release a later Start on another row.
 const skippedStarts=$derived(skippedTimelineAudioStarts(project));
 const audioSource=$derived(JSON.stringify({id:project.id,folder,fps:project.fps,duration:project.duration,cellWidth,
   clips:project.audioClips?.map(clip=>boundLayerWaveformClip(clip,project)),masterGain:project.audioMasterGain,
   assets:project.assets.filter(asset=>asset.audio),skippedStarts:[...skippedStarts]}));
 const paintOwner=$derived({audioSource,documentOwner,refresh,loadAudio});
 let previousOwner:typeof paintOwner;
 const source=$derived(JSON.stringify({symbols:[...drawCues.layers],graphicError:drawCues.error,layerIds,movieError:moviePlan.error,firstToDraw,drawEnd,pixels}));
 const rows=$derived.by(()=>{
   const assets=new Map(project.assets.map(asset=>[asset.id,asset.audio]));
   const soloing=project.audioClips?.some(clip=>clip.solo===true)??false;
   return layerIds.flatMap((id,index)=>{
     if(!id)return [];
     const owned = (project.audioClips ?? []).filter(clip => clip.layerId === id);
     const stopMarkers = waveformStopMarkers(owned, frameStart, cellWidth, width, project.duration);
     const clips=owned.flatMap(clip=>{
       const audio=assets.get(clip.assetId);if(!audio)return [];
       const timing=waveformClipSamples(boundLayerWaveformClip(clip,project),audio,project,sampleRate);
       const left=Math.max(0,(clip.startFrame-frameStart)*cellWidth),right=Math.min(width,(Math.min(project.duration,timing.end/sampleRate*project.fps)-frameStart)*cellWidth);
       if(timing.end<=timing.start||right<=left)return [];
       const silence=waveformSilenceReason(clip,project.audioMasterGain,soloing,skippedStarts.has(clip.id));
       return [{name:silence?`${audio.name} [${silence}]`:audio.name,path:`M${left},2H${right}V26H${left}Z`,timing,silence}];
     });
     for(const cue of symbolByLayer.get(id)?.cues??[]){
       const audio=assets.get(cue.clip.assetId);
       if(audio)clips.push(...graphicWaveformSpan(cue,audio,viewport,26,project.audioMasterGain));
     }
     if (!clips.length && !stopMarkers.length) return [];
     const repeatMarks=waveformRepeatMarks(clips.map(clip=>clip.timing),viewport);
     return [{id,index,name:project.layers.find(layer=>layer.id===id)?.name??id,clips,repeatMarks,stopMarkers}];
   });
 });
 const currentStart=$derived(Math.round(frame*sampleRate/project.fps));
 const currentEnd=$derived(Math.round((frame+1)*sampleRate/project.fps));
 $effect(()=>{
   void source;void refresh;
   const snapshot=untrack(()=>clone(project)),owner=folder,loader=loadAudio,selected=selectedLayers,first=firstToDraw,end=drawEnd,count=pixels,cell=cellWidth,rate=sampleRate;
   const [graphicError,movieError,symbolCues]=untrack(()=>[drawCues.error,moviePlan.error,drawCues.layers] as const);
   const controller=new AbortController(),signal=controller.signal;
   const pending = new SvelteSet<string>();
   const retainedSources = new SvelteMap<string, Blob>();
   const ownerKey=paintOwner;
   untrack(()=>{
     if(previousOwner!==ownerKey)paths.clear();
     else for(const id of paths.keys())if(!selected.has(id))paths.delete(id);
   });
   previousOwner=ownerKey;
   failures = new SvelteMap(); globalFailure = '';
   waveState='loading';message='Preparing layer audio';
   function finish() {
     if (failures.size || movieError) {
       waveState = paths.size ? 'partial' : 'error';
       message = movieError || 'Some layer audio is unavailable. Refresh audio waveform to retry.';
     } else {
       waveState = 'ready';
       message = 'Layer audio waveforms. Solid outlines show enabled clips. Dashed outlines show muted, Solo-excluded, skipped or zero-volume clips. Bright outlines show enabled clips at the current frame. Bottom ticks show clip repeats when zoom allows.';
       if(moviePlan.cues.length)message+=' Movie Clip audio follows the first scene pass.';
     }
   }
   const timeout=setTimeout(()=>{
     const reason = 'Layer audio timed out. Refresh audio waveform to retry.';
     if (pending.size) {
       for (const id of pending) { paths.delete(id); failures.set(id, reason); }
       finish();
     } else {
       waveState = 'error';
       paths.clear();message = globalFailure = reason;
     }
     controller.abort();
   },15000);
   const timer=setTimeout(()=>void(async()=>{
     try{
       if(graphicError)throw Error(graphicError);
       if(end<=first){if(first===frameStart)paths.clear();waveState='ready';message='No layer audio in this range.';return;}
       const visible=waveformProjectRange(snapshot,first,end,rate,boundLayerWaveformClip);
       const clipsByLayer = new SvelteMap<string, AudioClip[]>();
       for (const clip of visible.audioClips ?? []) {
         const id = clip.layerId;
         if (id === undefined || !selected.has(id)) continue;
         const clips = clipsByLayer.get(id);
         if (clips) clips.push(clip);
         else clipsByLayer.set(id, [clip]);
       }
       for(const id of symbolCues.keys())if(!clipsByLayer.has(id))clipsByLayer.set(id,[]);
       for(const [id,paint] of paths){
         if(!clipsByLayer.has(id)&&preferWaveformRange(frameStart,first,paint.first))paths.delete(id);
       }
       if(clipsByLayer.size&&!owner&&!loader)throw Error('Save the project to load layer audio.');
       const pathsByAsset = new Map(visible.assets.map(asset => [asset.id, asset.path]));
       const seen = new SvelteSet<string>(), shared = new SvelteSet<string>();
       for (const [id, clips] of clipsByLayer) {
         pending.add(id);
         const references=[...clips,...(symbolCues.get(id)?.cues??[]).map(cue=>cue.clip)];
         for (const path of new Set(references.map(clip => pathsByAsset.get(clip.assetId)!))) {
           if (seen.has(path)) shared.add(path);
           else seen.add(path);
         }
       }
       const {prepareProjectAudio,ProjectAudioDecodeCache}=await import('../../../packages/audio/src/project-preview');
       const decodeCache = new ProjectAudioDecodeCache();
       const read=loader??(owner?audioDirectory(owner).readAudio:undefined);
       let retainedBytes = 0;
       const load = async (path: string, readSignal: AbortSignal) => {
         readSignal.throwIfAborted();
         const retained = retainedSources.get(path);
         if (retained) return retained;
         const bytes = await read!(path, readSignal);
         readSignal.throwIfAborted();
         const blob = new Blob([new Uint8Array(bytes)], { type: 'audio/wav' });
         // Bound extra storage even when many layers reuse large sounds.
         if (shared.has(path) && retainedBytes + blob.size <= 32 * 1024 * 1024) {
           retainedSources.set(path, blob);
           decodeCache.share(blob);
           retainedBytes += blob.size;
         }
         return blob;
       };
       // Process one visible layer at a time to bound simultaneous PCM buffers.
       for(const [id, clips] of clipsByLayer){
         signal.throwIfAborted();
         try {
           const mixed=await prepareProjectAudio({...visible,audioClips:clips},load,
             {signal,startFrame:first,endFrame:end,sampleRate:rate,channelCount:2,skipSilentSources:true,decodeCache,
              ...(symbolCues.has(id)?{sceneAudioBaseRate:rate,graphicViewport:{layerId:id},
                includeMovieAudio:!!symbolCues.get(id)?.movie,movieViewport:{layerId:id}}:{})});
           const path=await audioWaveformPaths(mixed.channels,mixed.sampleRate,snapshot.fps,first,cell,count,signal,true);
           signal.throwIfAborted();
           if(preferWaveformRange(frameStart,first,paths.get(id)?.first))paths.set(id, {...path,first});
         } catch (cause) {
           signal.throwIfAborted();
           paths.delete(id);failures.set(id, String(cause));
         }
         pending.delete(id);
       }
       signal.throwIfAborted();finish();
     }catch(cause){if(!signal.aborted){paths.clear();waveState='error';message=globalFailure=String(cause);}}
     finally{clearTimeout(timeout);retainedSources.clear();}
   })(),60);
   return()=>{clearTimeout(timer);clearTimeout(timeout);controller.abort();retainedSources.clear();};
 });
</script>
<svg class="layer-audio" {width} {height} viewBox={`0 0 ${Math.max(1,width)} ${height}`} role="img" aria-label={label} data-layer-audio-state={waveState} data-start-frame={frameStart}>
 <title>{message}{showStereo ? ' Left channel above right channel.' : ''}</title>
 {#each rows as row (row.id)}
 {@const paint = paths.get(row.id)}
 {@const offset = paint ? (paint.first-frameStart)*cellWidth : 0}
 {@const failure = failures.get(row.id) ?? globalFailure}
 <g transform={`translate(0,${rowOrigin+row.index*rowStep})`} data-layer-audio={row.id} aria-label={`${row.name}${row.clips.length ? ': ' + row.clips.map(clip=>clip.name).join(', ') : ''}${failure ? '. Audio unavailable. ' + failure : ''}`}>
  {#if failure}<title>{failure}</title>{/if}
  <path d={row.clips.filter(clip=>!clip.silence).map(clip=>clip.path).join('')} class="bounds"/>
  <path d={row.clips.filter(clip=>clip.silence).map(clip=>clip.path).join('')} class="silent-bounds" data-layer-audio-silent/>
  <path d={row.clips.filter(({silence,timing})=>!silence&&timing.start<currentEnd&&timing.end>currentStart).map(clip=>clip.path).join('')} class="active" data-layer-audio-active/>
  {#if showStereo}
    <path d={`M0,8.75H${width}M0,19.75H${width}`} class="channel-baseline"/>
    <path d={paint?.left??''} transform={`translate(${offset},3) scale(1,.25)`} class="samples" data-layer-audio-channel="left"/>
    <path d={paint?.right??''} transform={`translate(${offset},14) scale(1,.25)`} class="samples" data-layer-audio-channel="right"/>
  {:else}
    <path d={paint?.combined??''} transform={`translate(${offset},10) scale(1,.35)`} class="samples" data-layer-audio-samples/>
  {/if}
  <path d={row.repeatMarks} transform="translate(0,21) scale(1,5)" class="repeat-marks" data-layer-audio-repeat-marks/>
  {#each row.stopMarkers as marker (marker.frame)}
    <rect x={marker.x} y="3" width="6" height="6" class="stop-marker" data-layer-audio-stop-frame={marker.frame}>
      <title>Audio stop at frame {marker.frame}</title>
    </rect>
  {/each}
  {#if failure}<text x="4" y="23">Audio unavailable</text>{/if}
 </g>
 {/each}
</svg>
<style>
 .layer-audio{position:absolute;left:0;top:0;pointer-events:none;overflow:hidden;color:var(--accent-text,#8ac7ff)}
 path{fill:none;stroke:currentColor;stroke-width:1}.bounds,.silent-bounds{opacity:.45}.active{stroke-width:2}.samples{vector-effect:non-scaling-stroke}text{fill:currentColor;font-size:10px}
 .channel-baseline{opacity:.2}
 .silent-bounds{stroke-dasharray:4 3}
 .repeat-marks{vector-effect:non-scaling-stroke;stroke-width:1.5;stroke-linecap:round}
 .stop-marker{fill:currentColor}
</style>
