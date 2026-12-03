<script lang="ts">
  import type {ShortcutAction} from './editor-shortcuts';
  import {untrack} from 'svelte';
  import {clone,type Project} from '../../../packages/document/src';
  import {audioDirectory} from './storage';
  import {preferWaveformRange,waveformRenderStart} from './waveform-render-start.svelte';
  import {audioWaveformPaths,boundStreamAudioClip,graphicWaveformSpan,skippedTimelineAudioStarts,timelineWaveformSampleRate,waveformClipSamples,waveformGraphicCues,waveformProjectRange,waveformRepeatMarks,waveformSilenceReason,waveformStopMarkers,type MovieWaveformPlan} from './audio-waveform';
  import {DEFAULT_FRAME_WIDTH} from './timeline-zoom';
  import {movieSoundtrackCuesInRange} from '../../../packages/audio/src/movie-soundtrack';
  import {audioSampleRange} from '../../../packages/audio/src/pcm';
  let {shortcutTitle,project,documentOwner,folder,width,frame,frameStart,cellWidth,edit,seek,refresh,openMenu,auditionAllowed=true,includeGraphicAudio=false,includeMovieAudio=false,showStereo=$bindable(false),moviePlan,symbolTimeline=false}:{shortcutTitle:(label:string,action:ShortcutAction)=>string;project:Project;documentOwner:object;folder:string|null; width:number;frame:number;frameStart:number;cellWidth:number;edit:()=>void;seek:(frame:number)=>boolean;refresh?:()=>void;openMenu:(event:MouseEvent)=>void;auditionAllowed?:boolean;includeGraphicAudio?:boolean;includeMovieAudio?:boolean;showStereo?:boolean;moviePlan:MovieWaveformPlan;symbolTimeline?:boolean}=$props();
  const mixName=$derived(symbolTimeline ? 'Symbol audio' : 'Scene audio');
  let audibleSeek=$state(false);
  let auditionCache=$state.raw<{channels:Float32Array[];sampleRate:number;first:number;end:number;fps:number}|undefined>();
  let auditionContext:AudioContext|undefined,auditionSource:AudioBufferSourceNode|undefined,auditionFrame=-1;
  export function toggleAudition(){stopAudition();audibleSeek=!audibleSeek;}
  export function refreshWaveform(){retry++;refresh?.();}
  export function stopAudition(){
    const context=auditionContext,node=auditionSource;auditionContext=undefined;auditionSource=undefined;auditionFrame=-1;
    if(node){node.onended=null;try{node.stop();}catch{/* Already ended. */}node.disconnect();}
    if(context)void context.close().catch(()=>{});
  }
  export async function auditionFrameAt(at:number){
    stopAudition();const cache=auditionCache;
    if(!audibleSeek||!auditionAllowed||!cache||at<cache.first||at>=cache.end)return;
    let context:AudioContext|undefined;
    try{
      const whole=audioSampleRange(cache.first,cache.end,cache.fps,cache.sampleRate),part=audioSampleRange(at,at+1,cache.fps,cache.sampleRate);
      context=new AudioContext({sampleRate:cache.sampleRate});auditionContext=context;auditionFrame=at;
      const buffer=context.createBuffer(cache.channels.length,part.end-part.start,cache.sampleRate);
      cache.channels.forEach((channel,index)=>buffer.getChannelData(index).set(channel.subarray(part.start-whole.start,part.end-whole.start)));
      const node=context.createBufferSource();node.buffer=buffer;node.connect(context.destination);auditionSource=node;
      node.onended=()=>{if(auditionContext===context)stopAudition();};
      await context.resume();
      if(auditionContext!==context||auditionCache!==cache||!audibleSeek||!auditionAllowed)return;
      node.start();
    }catch(cause){if(auditionContext===context){stopAudition();message=`Frame audition failed: ${String(cause)}`;}}
  }
  const timelineFrame = (value: number) => Math.max(0, Math.min(project.duration - 1, value));
  function moveTo(next: number) {
    if (!seek(next)) return false;
    void auditionFrameAt(next);
    return true;
  }
  $effect(()=>{if(!auditionAllowed||frame!==auditionFrame)stopAudition();});
  let seekPointer:number|undefined;
  let seekTarget:HTMLElement|undefined;
  let lastPointerFrame: number | undefined;
  function seekAtPointer(event:PointerEvent){
    const box=(event.currentTarget as HTMLElement).getBoundingClientRect();
    const next = timelineFrame(frameStart + Math.floor((event.clientX - box.left) / cellWidth));
    if (next !== lastPointerFrame && moveTo(next)) lastPointerFrame = next;
  }
  function beginSeek(event:PointerEvent){
    if(event.button!==0||!event.isPrimary||seekPointer!==undefined)return;
    event.preventDefault();const target=event.currentTarget as HTMLElement;
    target.focus();target.setPointerCapture(event.pointerId);seekPointer=event.pointerId;seekTarget=target;seekAtPointer(event);
  }
  function endSeek(event:PointerEvent){
    if(seekPointer!==event.pointerId)return;
    seekPointer=undefined;seekTarget=undefined;lastPointerFrame=undefined;const target=event.currentTarget as HTMLElement;
    if(target.hasPointerCapture(event.pointerId))target.releasePointerCapture(event.pointerId);
  }
  function cancelSeek(event:PointerEvent){
    if(seekPointer!==event.pointerId)return;
    endSeek(event);stopAudition();
  }
  function interruptSeek(){
    const pointer=seekPointer,target=seekTarget;seekPointer=undefined;seekTarget=undefined;lastPointerFrame=undefined;
    if(pointer!==undefined&&target?.hasPointerCapture(pointer))target.releasePointerCapture(pointer);
    stopAudition();
  }
  function seekKey(event:KeyboardEvent){
    const next=event.key==='Home'?0:event.key==='End'?project.duration-1:
      event.key==='ArrowLeft'?frame-1:event.key==='ArrowRight'?frame+1:undefined;
    if(next===undefined)return;
    event.preventDefault();event.stopPropagation();moveTo(timelineFrame(next));
  }
  let waveState=$state('loading'),message=$state('Preparing waveform…'),retry=$state(0);
  let paintedStart=$state(0);
  const offset=$derived((paintedStart-frameStart)*cellWidth);
  const emptyWaveform = {combined:'',left:'',right:''};
  let waveformPaths=$state.raw(emptyWaveform);
  let clippingWarning=$state('');
  const descriptionId=`audio-clips-${crypto.randomUUID()}`;
  const pixels=$derived(Math.max(1,Math.min(8192,Math.ceil(width))));
  const columns=$derived(Math.ceil(pixels/cellWidth));
  const renderStart=waveformRenderStart(()=>frameStart,()=>columns,()=>waveState==='loading');
  const firstToDraw=$derived(renderStart());
  const last=$derived(Math.min(project.duration,frameStart+columns));
  const drawEnd=$derived(Math.min(project.duration,firstToDraw+columns));
  const sampleRate=$derived(timelineWaveformSampleRate(project,includeGraphicAudio,moviePlan.cues));
  const viewport=$derived({frameStart,width,cellWidth,fps:project.fps,duration:project.duration,sampleRate});
  const drawGraphic=$derived(waveformGraphicCues(project,includeGraphicAudio,firstToDraw,drawEnd,sampleRate));
  const drawMovie=$derived(movieSoundtrackCuesInRange(project,moviePlan.cues,firstToDraw,drawEnd,sampleRate));
  const graphicAudio=$derived(frameStart===firstToDraw ? drawGraphic : waveformGraphicCues(project,includeGraphicAudio,frameStart,last,sampleRate));
  const movieAudio=$derived(frameStart===firstToDraw ? drawMovie : movieSoundtrackCuesInRange(project,moviePlan.cues,frameStart,last,sampleRate));
  // Seeking within a prepared view leaves the source reads alone.
  const audioSource=$derived(JSON.stringify({id:project.id,folder,fps:project.fps,duration:project.duration,cellWidth,
    clips:project.audioClips?.map(clip=>boundStreamAudioClip(clip,project)),masterGain:project.audioMasterGain,
    assets:project.assets.filter(asset=>asset.audio)}));
  const paintOwner=$derived({audioSource,documentOwner,retry});
  let previousOwner:typeof paintOwner;
  const source=$derived(JSON.stringify({drawGraphic,drawMovie,movieError:moviePlan.error,firstToDraw,drawEnd,pixels}));
  const spans=$derived.by(()=>{
    const assets=new Map(project.assets.map(a=>[a.id,a.audio]));
    const soloing=project.audioClips?.some(clip=>clip.solo===true)??false;
    const skipped = skippedTimelineAudioStarts(project);
    const root = (project.audioClips??[]).flatMap(clip=>{
      const audio=assets.get(clip.assetId);
      if(!audio)return [];
      const left=(clip.startFrame-frameStart)*cellWidth;
      const timing=waveformClipSamples(clip,audio,project,sampleRate);
      const right=Math.min(project.duration,timing.end/sampleRate*project.fps)-frameStart;
      const end=right*cellWidth;
      if(end<=0||left>=width||end<=left)return [];
      const owner=clip.layerId===undefined?'Scene audio':project.layers.find(layer=>layer.id===clip.layerId)?.name??'Missing layer';
      const silence=waveformSilenceReason(clip,project.audioMasterGain,soloing,skipped.has(clip.id));
      return [{name:`${audio.name} (${owner})${silence?` [${silence}]`:''}`,silence,path:`M${Math.max(0,left)},2H${Math.min(width,end)}V44H${Math.max(0,left)}Z`,timing}];
    });
    const placed=[...graphicAudio.cues,...movieAudio.map(cue=>({...cue,symbolName:`${cue.symbolName} · Movie Clip`}))];
    return [...root,...placed.flatMap(cue=>{
      const audio=assets.get(cue.clip.assetId);
      return audio?graphicWaveformSpan(cue,audio,viewport,44,project.audioMasterGain):[];
    })];
  });
  const enabledBoundaries=$derived(spans.filter(span=>!span.silence).map(span=>span.path).join(''));
  const silentBoundaries=$derived(spans.filter(span=>!!span.silence).map(span=>span.path).join(''));
  const repeatMarks=$derived(waveformRepeatMarks(spans.map(span=>span.timing),viewport));
  const stopMarkers = $derived(waveformStopMarkers(project.audioClips ?? [], frameStart, cellWidth, width, project.duration));
  const currentSpans=$derived(spans.filter(({timing})=>timing.end>timing.start&&timing.start<Math.round((frame+1)*sampleRate/project.fps)&&timing.end>Math.round(frame*sampleRate/project.fps)));
  const currentDescription=$derived((currentSpans.length
    ?`At this frame: ${currentSpans.slice(0,8).map(span=>span.name).join(', ')}${currentSpans.length>8?` and ${currentSpans.length-8} more clips`:''}. Silent clips are included.`
    :'No visible audio clips overlap this frame.') + (includeMovieAudio ? ' Movie Clip audio follows the first scene pass.' : '') + (stopMarkers.some(marker => marker.frame === frame + 1) ? ' This frame has an audio stop.' : ''));
  $effect(()=>{
    void source;void retry;const retain=audibleSeek;
    const snapshot=untrack(()=>clone(project)),owner=folder,first=firstToDraw,end=drawEnd,count=pixels,cell=cellWidth,rate=sampleRate;
    const graphic=untrack(()=>drawGraphic),movie=untrack(()=>drawMovie),movieError=untrack(()=>moviePlan.error);
    const controller=new AbortController(),signal=controller.signal;
    const ownerKey=paintOwner;
    if(previousOwner!==ownerKey)waveformPaths=emptyWaveform;
    previousOwner=ownerKey;
    stopAudition();auditionCache=undefined;clippingWarning='';waveState='loading';message='Preparing waveform…';
    const timeout=setTimeout(()=>{waveformPaths=emptyWaveform;waveState='error';message='Waveform preparation timed out. Refresh to retry.';controller.abort();},15000);
    const timer=setTimeout(()=>{void (async()=>{
      try{
        if(graphic.error||movieError)throw Error(graphic.error||movieError);
        if(!owner)throw Error('Save the project to load its audio waveform.');
        const clearSilentRange=()=>{
          if(preferWaveformRange(frameStart,first,paintedStart))waveformPaths=emptyWaveform;
          waveState='ready';message='No audio in this range.';
        };
        if(end<=first){clearSilentRange();return;}
        const visible=waveformProjectRange(snapshot,first,end,rate);
        if(!visible.audioClips?.length&&!graphic.cues.length&&!movie.length){clearSilentRange();return;}
        const {prepareProjectAudio}=await import('../../../packages/audio/src/project-preview');
        signal.throwIfAborted();
        const store=audioDirectory(owner);
        const mixed=await prepareProjectAudio(visible,async(path,signal)=>new Blob([new Uint8Array(await store.readAudio(path,signal))],{type:'audio/wav'}),
          {signal,startFrame:first,endFrame:end,sampleRate:rate,channelCount:2,skipSilentSources:true,
            ...(graphic.cues.length||movie.length?{sceneAudioBaseRate:rate,graphicViewport:{},
              includeMovieAudio:movie.length>0,movieViewport:{}}:{})});
        const next=await audioWaveformPaths(mixed.channels,mixed.sampleRate,snapshot.fps,first,cell,count,signal,true);
        signal.throwIfAborted();
        if(preferWaveformRange(frameStart,first,waveformPaths.combined ? paintedStart : undefined)){
          paintedStart=first;waveformPaths=next;
        }
        waveState='ready';message=`Combined ${mixName.toLowerCase()}. Solid outlines show enabled clips. Dashed outlines show clips silenced by mix controls or skipped starts. Brighter outlines mark clips at the playhead. Bottom ticks mark repeats when zoom allows.`;
        if(includeMovieAudio)message+=` Movie Clip audio follows the first ${symbolTimeline ? 'symbol' : 'scene'} pass.`;
        if(mixed.clippedSamples){
          clippingWarning=`Visible frames ${first+1}–${end}: ${mixed.clippedSamples} clipped channel samples at ${mixed.sampleRate} Hz (peak ${mixed.peak.toFixed(3)}). Lower ${symbolTimeline ? 'clip volume' : 'clip or scene master volume'}. Other ranges and output rates may differ.`;
          message+=' '+clippingWarning;
        }
        if(retain)auditionCache={channels:mixed.channels,sampleRate:mixed.sampleRate,first,end,fps:snapshot.fps};
      }catch(cause){
        if(signal.aborted)return;
        waveformPaths=emptyWaveform;waveState='error';message=String(cause);
      }finally{clearTimeout(timeout);}
    })();},120);
    return ()=>{clearTimeout(timer);clearTimeout(timeout);controller.abort();stopAudition();auditionCache=undefined;};
  });
</script>
<svelte:window onblur={interruptSeek}/>
<svelte:document onvisibilitychange={()=>{if(document.hidden)interruptSeek();}}/>
<div class="audio-lane" data-waveform-state={waveState} data-start-frame={frameStart} title={message}>
  <div class="audio-label">
    <div class="audio-edit">
      <button aria-label="Edit timeline audio clips" title={shortcutTitle('Edit audio placement, volume, source in points and fades','editAudio')} onclick={edit}>{mixName}{includeMovieAudio?' · first pass':''}</button>
      {#if waveState==='ready'&&clippingWarning}<button class="clipping-warning" aria-label="Edit clipped timeline audio" title={clippingWarning} onclick={edit}>Clipping</button>{/if}
    </div>
    <div class="waveform-tools">
      <span aria-label="Visible audio clips at current frame" aria-describedby={descriptionId} title={currentDescription}>{currentSpans.length} clips</span>
      <button aria-label="Separate left and right waveforms" aria-pressed={showStereo} title={shortcutTitle('Show the left channel above the right channel in timeline waveforms','stereoWaveforms')} onclick={()=>showStereo=!showStereo}>L/R</button>
      <button aria-label="Audition timeline seeking" aria-pressed={audibleSeek} data-audition-ready={!!auditionCache} title={shortcutTitle('Audition each frame when dragging the ruler or seeking this waveform. Uses the prepared mix; moving again replaces the sound. Does not change exports.','auditionSeeking')} onclick={toggleAudition}>♪</button>
      <button aria-label="Refresh audio waveform" title={shortcutTitle('Refresh audio waveform','refreshWaveform')} onclick={refreshWaveform}>↻</button>
    </div>
  </div>
  <span id={descriptionId} class="audio-description">{currentDescription}</span>
  <div class="waveform" role="slider" tabindex="0" aria-label="Audio waveform timeline position" aria-valuemin="1" aria-valuemax={project.duration} aria-valuenow={frame+1} aria-valuetext={`Frame ${frame+1} of ${project.duration}`} title={audibleSeek?'Click or drag to seek, pause and audition one prepared frame. Frames outside the prepared view stay silent.':'Click or drag to seek and pause the timeline. Enable the musical-note button for audible seeking.'} onkeydown={seekKey} data-context="timelineAudio" oncontextmenu={openMenu}
    onpointerdown={beginSeek} onpointermove={event=>{if(seekPointer===event.pointerId)seekAtPointer(event);}}
    onpointerup={endSeek} onpointercancel={cancelSeek} onlostpointercapture={cancelSeek}>
    <svg aria-label={`${mixName} waveform`} role="img" {width} height="46" viewBox={`0 0 ${Math.max(1,width)} 46`}>
      <title>{message}{showStereo ? ' Left channel above right channel.' : ''}{stopMarkers.length ? ' Square markers show where clips stop.' : ''}</title>
      <g>
        <title>Solid outlines: clips enabled by mix controls. Dashed outlines: muted, excluded by Solo, skipped starts or zero volume. Source silence, fades and envelopes may also produce silence.</title>
        <path d={enabledBoundaries} class="bounds" data-enabled-audio-spans/>
        <path d={silentBoundaries} class="bounds silent-bounds" data-silent-audio-spans/>
        <path d={currentSpans.filter(span=>!span.silence).map(span=>span.path).join('')} class="current-bounds" data-current-enabled-audio-spans/>
        <path d={currentSpans.filter(span=>!!span.silence).map(span=>span.path).join('')} class="current-bounds silent-bounds" data-current-silent-audio-spans/>
      </g>
      {#if showStereo}
        <path d={`M0,11.5H${width}M0,34.5H${width}`} class="baseline"/>
        <path d={waveformPaths.left} class="channel-samples" transform={`translate(${offset},0) scale(1,.5)`} data-waveform-channel="left"/>
        <path d={waveformPaths.right} class="channel-samples" transform={`translate(${offset},23) scale(1,.5)`} data-waveform-channel="right"/>
        <text x={width-4} y="9" text-anchor="end">L</text>
        <text x={width-4} y="32" text-anchor="end">R</text>
      {:else}
        <path d={`M0,23H${width}`} class="baseline"/>
        <path d={waveformPaths.combined} transform={`translate(${offset},0)`} class="samples" data-waveform-samples/>
      {/if}
      <path d={repeatMarks} transform="translate(0,38) scale(1,6)" class="repeat-marks" data-waveform-repeat-marks/>
      {#each stopMarkers as marker (marker.frame)}
        <rect x={marker.x} y="3" width="6" height="6" class="stop-marker" data-waveform-stop-frame={marker.frame}>
          <title>Audio stop at frame {marker.frame}</title>
        </rect>
      {/each}
      {#if frame>=frameStart&&(frame-frameStart)*cellWidth<width}<path d={`M${(frame-frameStart)*cellWidth+8*cellWidth/DEFAULT_FRAME_WIDTH+.5},0V46`} class="playhead" data-waveform-playhead/>{/if}
      {#if waveState==='error'||(waveState==='loading'&&!waveformPaths.combined)}<text x="5" y="16">{message}</text>{/if}
    </svg>
  </div>
  <span class="corner"></span>
</div>
<style>
  .audio-description{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
  .audio-lane{height:48px;box-sizing:border-box;display:flex;border-top:1px solid var(--border,#494c56);border-bottom:1px solid var(--border,#494c56);color:var(--accent-text,#8ac7ff)}
  .audio-label{width:var(--timeline-layer-width,210px);box-sizing:border-box;flex-shrink:0;display:grid;grid-template-rows:1fr 1fr;align-items:center;padding:0 4px;border-right:1px solid var(--border,#494c56);font-size:11px}
  .audio-edit,.waveform-tools{display:flex;align-items:center;gap:3px;min-width:0}
  .audio-label button{min-height:20px;padding:0 4px;font-size:11px}
  .audio-edit button:first-child,.waveform-tools span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .waveform-tools span{margin-right:auto}
  .clipping-warning{flex-shrink:0;color:var(--accent-text,#8ac7ff);font-weight:bold;text-decoration:underline}
  .channel-samples{vector-effect:non-scaling-stroke}
  .waveform{flex:1;min-width:0;overflow:hidden;cursor:crosshair}.waveform:focus-visible{outline:2px solid currentColor;outline-offset:-2px}svg{display:block;max-width:100%;overflow:hidden}path{fill:none;stroke:currentColor;stroke-width:1}.bounds{opacity:.35}.baseline{opacity:.2}.playhead{stroke:#ff7d87}.corner{flex:0 0 17px}text{fill:currentColor;font-size:11px}
  @media(forced-colors:active){.playhead{stroke:Highlight}.bounds{opacity:1}}
  .current-bounds{stroke-width:2}
  .repeat-marks{vector-effect:non-scaling-stroke;stroke-width:1.5;stroke-linecap:round}
  .stop-marker{fill:currentColor}
  .silent-bounds{stroke-dasharray:4 3}
  .current-bounds.silent-bounds{stroke-width:1.5}
  .waveform{touch-action:none}
  button[aria-pressed='true']{outline:2px solid currentColor;outline-offset:-2px}
</style>
