<script lang="ts">
 import {untrack} from 'svelte';
 import {clone,type Project} from '../../../packages/document/src';
 import {audioDirectory} from './storage';
 import {audioWaveformPath,waveformProjectRange} from './audio-waveform';
 let {project,folder,width,height,frame,frameStart,cellWidth,layerIds,refresh=0}:{project:Project;folder:string|null;width:number;height:number;frame:number;frameStart:number;cellWidth:number;layerIds:(string|null)[];refresh?:number}=$props();
 let paths=$state<Record<string,string>>({}),waveState=$state('loading'),message=$state('Preparing layer audio');
 const pixels=$derived(Math.max(1,Math.min(8192,Math.ceil(width))));
 const last=$derived(Math.min(project.duration,frameStart+Math.ceil(pixels/cellWidth)));
 const source=$derived(JSON.stringify({id:project.id,folder,fps:project.fps,duration:project.duration,clips:project.audioClips,
   masterGain:project.audioMasterGain,assets:project.assets.filter(asset=>asset.audio),layerIds,frameStart,last,pixels,cellWidth}));
 const rows=$derived.by(()=>{
   const assets=new Map(project.assets.map(asset=>[asset.id,asset.audio]));
   const soloing=project.audioClips?.some(clip=>clip.solo===true);
   return layerIds.flatMap((id,index)=>{
     if(!id)return [];
     const clips=(project.audioClips??[]).filter(clip=>clip.layerId===id).flatMap(clip=>{
       const audio=assets.get(clip.assetId);if(!audio)return [];
       const start=Math.round(clip.startFrame*48000/project.fps),end=clip.loopToEnd?Math.round(project.duration*48000/project.fps):start+(Math.round((clip.endSamples??audio.frames)*48000/audio.sampleRate)-Math.round(clip.offsetSamples*48000/audio.sampleRate))*(clip.repeatCount??1);
       const left=Math.max(0,(clip.startFrame-frameStart)*cellWidth),right=Math.min(width,(Math.min(project.duration,end/48000*project.fps)-frameStart)*cellWidth);
       if(end<=start||right<=left)return [];
       return [{id:clip.id,name:audio.name,path:`M${left},2H${right}V26H${left}Z`,active:project.audioMasterGain!==0&&clip.gain!==0&&!clip.muted&&(!soloing||clip.solo===true)&&start<Math.round((frame+1)*48000/project.fps)&&end>Math.round(frame*48000/project.fps)}];
     });
     return clips.length?[{id,index,name:project.layers.find(layer=>layer.id===id)?.name??id,clips}]:[];
   });
 });
 $effect(()=>{
   void source;void refresh;
   const snapshot=untrack(()=>clone(project)),owner=folder,ids=[...layerIds],first=frameStart,end=last,count=pixels,cell=cellWidth;
   const controller=new AbortController(),signal=controller.signal;
   paths={};waveState='loading';message='Preparing layer audio';
   const timeout=setTimeout(()=>{paths={};waveState='error';message='Layer audio timed out. Change the timeline view to retry.';controller.abort();},15000);
   const timer=setTimeout(()=>void(async()=>{
     try{
       if(end<=first){waveState='ready';message='No layer audio in this range.';return;}
       const visible=waveformProjectRange(snapshot,first,end,48000);
       const selected=new Set(ids.filter(id=>id!==null));
       const clips=(visible.audioClips??[]).filter(clip=>clip.layerId!==undefined&&selected.has(clip.layerId));
       if(clips.length&&!owner)throw Error('Save the project to load layer audio.');
       const {prepareProjectAudio}=await import('../../../packages/audio/src/project-preview');
       const store=owner?audioDirectory(owner):undefined;
       // Process one visible layer at a time to bound simultaneous PCM buffers.
       for(const id of new Set(clips.map(clip=>clip.layerId!))){
         signal.throwIfAborted();
         const mixed=await prepareProjectAudio({...visible,audioClips:clips.filter(clip=>clip.layerId===id)},async(path,signal)=>new Blob([new Uint8Array(await store!.readAudio(path,signal))],{type:'audio/wav'}),
           {signal,startFrame:first,endFrame:end,sampleRate:48000,channelCount:2});
         const path=await audioWaveformPath(mixed.channels,mixed.sampleRate,snapshot.fps,first,cell,count,signal);
         signal.throwIfAborted();paths={...paths,[id]:path};
       }
       signal.throwIfAborted();waveState='ready';message='Layer audio waveforms. Outlines show clip spans; bright outlines overlap the current frame and are enabled by volume, mute and Solo controls. Source silence and effects may still be silent.';
     }catch(cause){if(!signal.aborted){paths={};waveState='error';message=String(cause);}}
     finally{clearTimeout(timeout);}
   })(),60);
   return()=>{clearTimeout(timer);clearTimeout(timeout);controller.abort();};
 });
</script>
<svg class="layer-audio" {width} {height} viewBox={`0 0 ${Math.max(1,width)} ${height}`} role="img" aria-label="Timeline layer audio waveforms" data-layer-audio-state={waveState}>
 <title>{message}</title>
 {#each rows as row (row.id)}
 <g transform={`translate(0,${25+row.index*28})`} data-layer-audio={row.id} aria-label={`${row.name}: ${row.clips.map(clip=>clip.name).join(', ')}`}>
  <path d={row.clips.map(clip=>clip.path).join('')} class="bounds"/>
  <path d={row.clips.filter(clip=>clip.active).map(clip=>clip.path).join('')} class="active" data-layer-audio-active/>
  <path d={paths[row.id]??''} transform="translate(0,10) scale(1,.35)" class="samples" data-layer-audio-samples/>
  {#if waveState==='error'}<text x="4" y="23">Audio unavailable</text>{/if}
 </g>
 {/each}
</svg>
<style>
 .layer-audio{position:absolute;left:0;top:0;pointer-events:none;overflow:hidden;color:var(--accent-text,#8ac7ff)}
 path{fill:none;stroke:currentColor;stroke-width:1}.bounds{opacity:.45}.active{stroke-width:2}.samples{vector-effect:non-scaling-stroke}text{fill:currentColor;font-size:10px}
</style>
