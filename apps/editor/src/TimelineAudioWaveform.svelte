<script lang="ts">
  import {untrack} from 'svelte';
  import {clone,type Project} from '../../../packages/document/src';
  import {audioDirectory} from './storage';
  import {audioWaveformPath,waveformProjectRange} from './audio-waveform';
  import {DEFAULT_FRAME_WIDTH} from './timeline-zoom';
  let {project,folder,width,frame,frameStart,cellWidth,edit,seek,refresh}:{project:Project;folder:string|null; width:number;frame:number;frameStart:number;cellWidth:number;edit:()=>void;seek:(frame:number)=>void;refresh?:()=>void}=$props();
  const moveTo=(value:number)=>seek(Math.max(0,Math.min(project.duration-1,value)));
  let seekPointer:number|undefined;
  function seekAtPointer(event:PointerEvent){
    const box=(event.currentTarget as HTMLElement).getBoundingClientRect();
    moveTo(frameStart+Math.floor((event.clientX-box.left)/cellWidth));
  }
  function beginSeek(event:PointerEvent){
    if(event.button!==0||!event.isPrimary||seekPointer!==undefined)return;
    event.preventDefault();const target=event.currentTarget as HTMLElement;
    target.focus();target.setPointerCapture(event.pointerId);seekPointer=event.pointerId;seekAtPointer(event);
  }
  function endSeek(event:PointerEvent){
    if(seekPointer!==event.pointerId)return;
    seekPointer=undefined;const target=event.currentTarget as HTMLElement;
    if(target.hasPointerCapture(event.pointerId))target.releasePointerCapture(event.pointerId);
  }
  function seekKey(event:KeyboardEvent){
    const next=event.key==='Home'?0:event.key==='End'?project.duration-1:
      event.key==='ArrowLeft'?frame-1:event.key==='ArrowRight'?frame+1:undefined;
    if(next===undefined)return;
    event.preventDefault();event.stopPropagation();moveTo(next);
  }
  let path=$state(''),waveState=$state('loading'),message=$state('Preparing waveform…'),retry=$state(0);
  const descriptionId=`audio-clips-${crypto.randomUUID()}`;
  const pixels=$derived(Math.max(1,Math.min(8192,Math.ceil(width))));
  const last=$derived(Math.min(project.duration,frameStart+Math.ceil(pixels/cellWidth)));
  // Playhead movement and artwork edits must not restart audio reads.
  const source=$derived(JSON.stringify({id:project.id,folder,fps:project.fps,duration:project.duration,
    clips:project.audioClips,masterGain:project.audioMasterGain,assets:project.assets.filter(a=>a.audio),frameStart,last,pixels,cellWidth}));
  const spans=$derived.by(()=>{
    const assets=new Map(project.assets.map(a=>[a.id,a.audio]));
    const soloing=project.audioClips?.some(clip=>clip.solo===true);
    return (project.audioClips??[]).flatMap(clip=>{
      const audio=assets.get(clip.assetId);
      if(!audio)return [];
      const left=(clip.startFrame-frameStart)*cellWidth;
      const startSample=Math.round(clip.startFrame*48000/project.fps);
      const endSample=clip.loopToEnd?Math.round(project.duration*48000/project.fps):startSample+(Math.round((clip.endSamples??audio.frames)*48000/audio.sampleRate)-Math.round(clip.offsetSamples*48000/audio.sampleRate))*(clip.repeatCount??1);
      const right=Math.min(project.duration,endSample/48000*project.fps)-frameStart;
      const end=right*cellWidth;
      if(end<=0||left>=width||end<=left)return [];
      const owner=clip.layerId===undefined?'Scene audio':project.layers.find(layer=>layer.id===clip.layerId)?.name??'Missing layer';
      const silence=clip.muted?'muted':soloing&&!clip.solo?'excluded by Solo':project.audioMasterGain===0?'scene volume 0':clip.gain===0?'clip volume 0':'';
      return [{name:`${audio.name} (${owner})${silence?` [${silence}]`:''}`,silence,path:`M${Math.max(0,left)},2H${Math.min(width,end)}V44H${Math.max(0,left)}Z`,startSample,endSample}];
    });
  });
  const boundaries=$derived(spans.map(span=>span.path).join(''));
  const currentSpans=$derived(spans.filter(span=>span.endSample>span.startSample&&span.startSample<Math.round((frame+1)*48000/project.fps)&&span.endSample>Math.round(frame*48000/project.fps)));
  const currentDescription=$derived(currentSpans.length
    ?`At this frame: ${currentSpans.slice(0,8).map(span=>span.name).join(', ')}${currentSpans.length>8?` and ${currentSpans.length-8} more clips`:''}. Silent clips are included.`
    :'No visible audio clips overlap this frame.');
  $effect(()=>{
    void source;void retry;
    const snapshot=untrack(()=>clone(project)),owner=folder,first=frameStart,end=last,count=pixels,cell=cellWidth;
    const controller=new AbortController(),signal=controller.signal;
    path='';waveState='loading';message='Preparing waveform…';
    const timeout=setTimeout(()=>{path='';waveState='error';message='Waveform preparation timed out. Refresh to retry.';controller.abort();},15000);
    const timer=setTimeout(()=>{void (async()=>{
      try{
        if(!owner)throw Error('Save the project to load its audio waveform.');
        if(end<=first){waveState='ready';message='No audio in this range.';return;}
        const visible=waveformProjectRange(snapshot,first,end,48000);
        if(!visible.audioClips?.length){waveState='ready';message='No audio in this range.';return;}
        const {prepareProjectAudio}=await import('../../../packages/audio/src/project-preview');
        signal.throwIfAborted();
        const store=audioDirectory(owner);
        const mixed=await prepareProjectAudio(visible,async(path,signal)=>new Blob([new Uint8Array(await store.readAudio(path,signal))],{type:'audio/wav'}),
          {signal,startFrame:first,endFrame:end,sampleRate:48000,channelCount:2});
        const next=await audioWaveformPath(mixed.channels,mixed.sampleRate,snapshot.fps,first,cell,count,signal);
        signal.throwIfAborted();path=next;waveState='ready';message='Combined scene audio. Clip outlines show source spans.';
      }catch(cause){
        if(signal.aborted)return;
        path='';waveState='error';message=String(cause);
      }finally{clearTimeout(timeout);}
    })();},120);
    return ()=>{clearTimeout(timer);clearTimeout(timeout);controller.abort();};
  });
</script>
<div class="audio-lane" data-waveform-state={waveState} data-start-frame={frameStart} title={message}>
  <div class="audio-label"><button aria-label="Edit timeline audio clips" title="Edit audio placement, volume, source in points and fades" onclick={edit}>Scene audio</button><span aria-label="Visible audio clips at current frame" aria-describedby={descriptionId} title={currentDescription}>{currentSpans.length} clips</span><button aria-label="Refresh audio waveform" onclick={()=>{retry++;refresh?.();}}>↻</button></div>
  <span id={descriptionId} class="audio-description">{currentDescription}</span>
  <div class="waveform" role="slider" tabindex="0" aria-label="Audio waveform timeline position" aria-valuemin="1" aria-valuemax={project.duration} aria-valuenow={frame+1} aria-valuetext={`Frame ${frame+1} of ${project.duration}`} title="Click or drag to seek and pause the timeline. Seeking does not play audio." onkeydown={seekKey}
    onpointerdown={beginSeek} onpointermove={event=>{if(seekPointer===event.pointerId)seekAtPointer(event);}}
    onpointerup={endSeek} onpointercancel={endSeek} onlostpointercapture={endSeek}>
    <svg aria-label="Scene audio waveform" role="img" {width} height="46" viewBox={`0 0 ${Math.max(1,width)} 46`}>
      <title>{message}</title>
      <path d={boundaries} class="bounds"/>
      <g>
        <title>Solid outlines: clips enabled by mix controls. Dashed outlines: muted, excluded by Solo or zero volume. Source silence, fades and envelopes may also produce silence.</title>
        <path d={currentSpans.filter(span=>!span.silence).map(span=>span.path).join('')} class="current-bounds" data-current-enabled-audio-spans/>
        <path d={currentSpans.filter(span=>!!span.silence).map(span=>span.path).join('')} class="current-bounds silent-bounds" data-current-silent-audio-spans/>
      </g>
      <path d={`M0,23H${width}`} class="baseline"/>
      <path d={path} class="samples" data-waveform-samples/>
      {#if frame>=frameStart&&(frame-frameStart)*cellWidth<width}<path d={`M${(frame-frameStart)*cellWidth+8*cellWidth/DEFAULT_FRAME_WIDTH+.5},0V46`} class="playhead" data-waveform-playhead/>{/if}
      {#if waveState!=='ready'}<text x="5" y="16">{message}</text>{/if}
    </svg>
  </div>
  <span class="corner"></span>
</div>
<style>
  .audio-description{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
  .audio-lane{height:48px;box-sizing:border-box;display:flex;border-top:1px solid var(--border,#494c56);border-bottom:1px solid var(--border,#494c56);color:var(--accent-text,#8ac7ff)}
  .audio-label{width:var(--timeline-layer-width,210px);box-sizing:border-box;flex-shrink:0;display:flex;align-items:center;justify-content:space-between;padding:0 6px;border-right:1px solid var(--border,#494c56);font-size:11px}
  .waveform{flex:1;min-width:0;overflow:hidden;cursor:crosshair}.waveform:focus-visible{outline:2px solid currentColor;outline-offset:-2px}svg{display:block;max-width:100%;overflow:hidden}path{fill:none;stroke:currentColor;stroke-width:1}.bounds{opacity:.35}.baseline{opacity:.2}.playhead{stroke:#ff7d87}.corner{flex:0 0 17px}text{fill:currentColor;font-size:11px}
  @media(forced-colors:active){.playhead{stroke:Highlight}.bounds{opacity:1}}
  .current-bounds{stroke-width:2}
  .silent-bounds{stroke-dasharray:4 3;stroke-width:1.5}
  .waveform{touch-action:none}
</style>
