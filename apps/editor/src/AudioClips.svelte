<script lang="ts">
 import {tick,untrack} from 'svelte';
 import {SvelteSet} from 'svelte/reactivity';
 import {audioChannelEnvelopeFields,clone,hasAudioPlaybackWindow,setAudioMix,type Project,type AudioClip} from '../../../packages/document/src';
 import {audioClipCutRates,splitAudioClip} from '../../../packages/audio/src/split-clip';
 import {isAudioKeyframe} from '../../../packages/animation/src/audio-frame-anchors';
 import {prepareAudioCutKeys,type AudioCutAnchor} from './timeline-keyframe';
 import {sceneSoundtrackClips} from '../../../packages/audio/src/graphic-symbol-audio';
 import AudioPreview from './AudioPreview.svelte';
 import AudioEnvelope from './AudioEnvelope.svelte';
 import {MAX_AUDIO_ENVELOPE_POINTS} from '../../../packages/document/src/audio-limits';
 import AudioSourceTrim from './AudioSourceTrim.svelte';
 type GainField = 'volumeEnvelope' | typeof audioChannelEnvelopeFields[number];
 const channelEnvelopes = [
   { field: 'leftVolumeEnvelope', name: 'Left', mode: 'left volume' },
   { field: 'rightVolumeEnvelope', name: 'Right', mode: 'right volume' },
 ] as const;
 let {snapshot,currentFrame,activeLayerId,initialClipId,symbolId,apply,loadSaved}:{snapshot:Project;currentFrame?:number;activeLayerId?:string;initialClipId?:string;symbolId?:string;apply:(clips:AudioClip[],masterGain:number,cuts:AudioCutAnchor[])=>void;loadSaved?:(path:string,signal:AbortSignal)=>Promise<Blob>}=$props();
 const editorId = $props.id();
 const sections = [
   { id: 'clip', name: 'Clip settings' },
   { id: 'trim', name: 'Trim & fades' },
   { id: 'curves', name: 'Mix & curves' },
 ] as const;
 type Section = typeof sections[number]['id'];
 const syncHelp = {
   timeline: 'Plays from the start frame with the timeline.',
   event: 'Starts when playback reaches this frame and plays to the end of the sound, even after the symbol changes frames or disappears.',
   'if-idle': 'Starts only when this sound is not already playing.',
   stream: 'Follows the playhead and stops at the next keyframe.',
 } as const;
 const inSymbol=$derived(symbolId!==undefined);
 const timelineKind=$derived(inSymbol ? 'symbol' : 'scene');
 const placementFrame=$derived(typeof currentFrame==='number'&&Number.isSafeInteger(currentFrame)&&currentFrame>=0&&currentFrame<snapshot.duration?currentFrame:undefined);
 function canPlaceAt(layerId:string|undefined,at:number|undefined){
   const layer=snapshot.layers.find(layer=>layer.id===layerId);
   return at!==undefined&&!!layer&&!layer.locked&&(!inSymbol||layer.visible)&&isAudioKeyframe(layer,at);
 }
 let cutAnchors:AudioCutAnchor[]=[];
 let preview=$state.raw<Project|undefined>();
 let soloId=$state<string|undefined>(),soloNumber=$state(0);
 const soloSelection=new SvelteSet<string>();
 let groupPreview=$state(false),groupNumbers=$state('');
 let groupButton=$state<HTMLButtonElement>();
 function selectForPreview(id:string,selected:boolean){if(selected)soloSelection.add(id);else soloSelection.delete(id);}
 let previewButton=$state<HTMLButtonElement>(),previewPanel=$state<HTMLDivElement>();
 async function previewDraft(clipId?:string,group=false){try{
   if(clips.some(clip=>invalidVolumes[clip.id]))throw Error('Choose a finite volume from 0% to 1600% before previewing audio clips.');
   const draft=$state.snapshot(clips);
   const candidate=prepareAudioCutKeys(clone(snapshot),draft,cutAnchors,symbolId);
   setAudioMix(candidate,draft,masterVolume/100);
   if(clipId){
     const index=candidate.audioClips!.findIndex(clip=>clip.id===clipId);
     if(index<0)throw Error('The selected audio clip is unavailable.');
     soloNumber=index+1;candidate.audioClips=[candidate.audioClips![index]];
   }
   if(group){
     const selected=candidate.audioClips!.filter(clip=>soloSelection.has(clip.id));
     if(!selected.length)throw Error('Select at least one clip for the group preview.');
     groupNumbers=candidate.audioClips!.flatMap((clip,index)=>soloSelection.has(clip.id)?[index+1]:[]).join(', ');
     candidate.audioClips=selected;
   }
   // Explicit auditions play the selected set, independent of saved Solo choices.
   if(clipId||group)for(const clip of candidate.audioClips??[])delete clip.solo;
   groupPreview=group;
   soloId=clipId;
   preview=candidate;error='';
   await tick();previewPanel?.querySelector<HTMLButtonElement>('button')?.focus();
 }catch(cause){error=String(cause);}}
 async function returnToDraft(){const selected=soloId,group=groupPreview;preview=undefined;soloId=undefined;groupPreview=false;await tick();
   const button=group?groupButton:selected?workspace?.querySelector<HTMLButtonElement>(`[data-audio-solo="${CSS.escape(selected)}"]`):previewButton;
   (button??previewButton)?.focus();}
 let clips=$state<AudioClip[]>(untrack(()=>clone(snapshot.audioClips??[]))),error=$state(''),status=$state('Changes stay in this draft until Apply.');
 const canAddAtPlayhead=$derived(canPlaceAt(activeLayerId,placementFrame) &&
   !clips.some(clip => clip.layerId === activeLayerId && clip.startFrame === placementFrame));
 const draftCanPreview=$derived(clips.length>0||sceneSoundtrackClips({...snapshot,audioClips:undefined}).length>0);
 let masterVolume=$state(untrack(()=>(snapshot.audioMasterGain??1)*100));
 function reduceClipping(peak:number){
   if(!preview||soloId||groupPreview||!Number.isFinite(peak)||peak<=1)return;
   masterVolume=(preview.audioMasterGain??1)*100*.99/peak;
   error='';status='Scene master lowered to target a 99% peak in the prepared full-scene mix. Preview again to review; Apply saves this draft. Other output rates may have different peaks.';
   void returnToDraft();
 }
 let invalidVolumes=$state<Record<string,boolean>>({});
 let volumeDrafts=$state<Record<string,number>>({});
 const assets=$derived(snapshot.assets.filter(a=>a.audio));
 const assetsById=$derived(new Map(assets.map(asset=>[asset.id,asset])));
 const layersById=$derived(new Map(snapshot.layers.map(layer=>[layer.id,layer])));
 let activeClipId=$state(untrack(()=>initialClipId));
 const selectedIndex=$derived(Math.max(0,clips.findIndex(clip=>clip.id===activeClipId)));
 const selected=$derived(clips[selectedIndex]);
 let section=$state<Section>('clip');
 let workspace=$state<HTMLDivElement>(),addButton=$state<HTMLButtonElement>(),inspectorBody=$state<HTMLDivElement>();
 let waveformClip=$state<string>();
 let waveformTimeUnit=$state<'seconds'|'frames'>('seconds');
 function selectClip(id:string){
   activeClipId=id;
   inspectorBody?.scrollTo(0,0);
 }
 function showSection(value:Section){
   section=value;
   inspectorBody?.scrollTo(0,0);
 }
 function sectionKeys(event:KeyboardEvent){
   const current=sections.findIndex(item=>item.id===section);
   let next:number;
   if(event.key==='ArrowLeft')next=(current+sections.length-1)%sections.length;
   else if(event.key==='ArrowRight')next=(current+1)%sections.length;
   else if(event.key==='Home')next=0;
   else if(event.key==='End')next=sections.length-1;
   else return;
   event.preventDefault();
   showSection(sections[next].id);
   (event.currentTarget as HTMLElement).querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
 }
 async function focusClip(id:string,tab:Section='clip'){
   selectClip(id);
   showSection(tab);
   await tick();
   const field=workspace?.querySelector<HTMLElement>(`[data-audio-clip="${CSS.escape(id)}"] input:not(:disabled), [data-audio-clip="${CSS.escape(id)}"] select:not(:disabled)`);
   (field??workspace?.querySelector<HTMLElement>(`[data-audio-clip-select="${CSS.escape(id)}"]`))?.focus();
 }
 function setSync(clip:AudioClip,mode:AudioClip['startMode']|'timeline'){
   if(mode==='timeline'||mode===undefined)delete clip.startMode;
   else clip.startMode=mode;
   status='Unapplied changes.';
 }
 async function add(){
   if(!assets.length||clips.length>=10000||!canAddAtPlayhead||placementFrame===undefined)return;
   const id=crypto.randomUUID();
   clips.push({id,assetId:assets[0].id,startFrame:placementFrame,offsetSamples:0,gain:1,layerId:activeLayerId});
   status='Unapplied changes.';
   await focusClip(id);
 }
 async function remove(id:string){
   const index=clips.findIndex(clip=>clip.id===id);
   if(index<0)return;
   clips.splice(index,1);
   selectForPreview(id,false);
   delete invalidVolumes[id];delete volumeDrafts[id];
   const next=clips[index]??clips[index-1];
   status='Unapplied changes.';
   if(next)selectClip(next.id);
   await tick();
   const nextButton=next&&workspace?.querySelector<HTMLButtonElement>(`[data-audio-clip-select="${CSS.escape(next.id)}"]`);
   (nextButton??addButton)?.focus();
 }
 async function duplicate(clip:AudioClip){
   if(clips.length>=10000||!canPlaceAt(clip.layerId,clip.startFrame))return;
   const copy={...$state.snapshot(clip),id:crypto.randomUUID()};
   clips.splice(clips.indexOf(clip)+1,0,copy);
   if(invalidVolumes[clip.id]){invalidVolumes[copy.id]=true;volumeDrafts[copy.id]=volumeDrafts[clip.id];}
   status='Choose a free keyframe or layer for the duplicate before applying.';
   await focusClip(copy.id);
 }
 async function editAtPlayhead(clip: AudioClip, action: 'split' | 'start' | 'end') {
   try {
     const at = placementFrame;
     if (at === undefined || (action === 'split' && clips.length >= 10000)) return;
     if (invalidVolumes[clip.id]) throw Error('Enter a valid clip volume before editing at the playhead.');
     const index = clips.indexOf(clip);
     const draft = $state.snapshot(clips);
     const candidate = prepareAudioCutKeys(clone(snapshot),draft,cutAnchors,symbolId);
     setAudioMix(candidate, draft, masterVolume / 100);
     const audio = assets.find(asset => asset.id === clip.assetId)?.audio;
     if (!audio) throw Error('The clip source is unavailable.');
     const rightId = action === 'split' ? crypto.randomUUID() : clip.id;
     const [before, after] = splitAudioClip(draft[index], audio, snapshot.fps, at, rightId, audioClipCutRates(snapshot.assets), candidate);
     const replacement = action === 'split' ? [before, after] : [action === 'start' ? after : before];
     const next = [...draft.slice(0, index), ...replacement, ...draft.slice(index + 1)];
     const cuts = action === 'end' ? cutAnchors : [...cutAnchors.filter(cut=>cut.id!==rightId),
       { id: rightId, layerId: after.layerId, startFrame: after.startFrame }];
     setAudioMix(prepareAudioCutKeys(clone(snapshot),next,cuts,symbolId),next,masterVolume / 100);
     clips.splice(index, 1, ...replacement);
     cutAnchors=cuts;
     if (action === 'split' && soloSelection.has(clip.id)) soloSelection.add(rightId);
     error = '';
     status = action === 'split' ? `Clip split at frame ${at + 1}. Apply to save the two clips.`
       : `Clip ${action} trimmed to frame ${at + 1}. Apply to save the trim.`;
     await focusClip(rightId,'trim');
   } catch (cause) { error = String(cause); }
 }
 function commit(){try{
   if(clips.some(clip=>invalidVolumes[clip.id]))throw Error('Choose a finite volume from 0% to 1600% before applying audio clips.');
   apply($state.snapshot(clips),masterVolume/100,cutAnchors);
   cutAnchors=[];error='';status='Audio clips applied.';
 }catch(e){error=String(e);}}
 function volume(clip:AudioClip,value:number){
   volumeDrafts[clip.id]=value;
   invalidVolumes[clip.id]=!Number.isFinite(value)||value<0||value>1600;
   if(!invalidVolumes[clip.id])clip.gain=value/100*(clip.gain<0?-1:1);
   status='Unapplied changes.';
 }
 function owner(clip:AudioClip,layerId:string){
   if(layerId)clip.layerId=layerId;else delete clip.layerId;
   status='Unapplied changes.';
 }
 function clearEffects(clip:AudioClip){
   delete clip.fadeInSamples;delete clip.fadeOutSamples;delete clip.volumeEnvelope;
   for(const field of audioChannelEnvelopeFields)delete clip[field];
   delete clip.balance;delete clip.balanceEnvelope;
   status='Clip effects cleared in this draft. Placement, trim, volume, mute, Solo and loops are retained.';
 }
 function addEnvelopePoint(clip:AudioClip,field:GainField='volumeEnvelope',at?:number){
   const audio=assets.find(asset=>asset.id===clip.assetId)?.audio;
   const span=(clip.endSamples??audio?.frames??0)-clip.offsetSamples,points=clip[field]??[];
   if(!Number.isSafeInteger(span)||span<1||points.length>=MAX_AUDIO_ENVELOPE_POINTS)return;
   if (points.some(({ sample, gain }, index) => !Number.isSafeInteger(sample) ||
       sample <= (points[index - 1]?.sample ?? -1) || sample >= span ||
       !Number.isFinite(gain) || gain < 0 || gain > 1)) {
     error = 'Enter ordered envelope points within the trim with volume from 0% to 100%.';
     return;
   }
   let index = points.length, sample = at ?? ((points.at(-1)?.sample ?? -1) + 1);
   if (at !== undefined) {
     if (!Number.isSafeInteger(at) || at < 0 || at >= span) return;
     const next = points.findIndex(point => point.sample >= at);
     if (next >= 0) {
       if (points[next].sample === at) return;
       index = next;
     }
   } else if (sample >= span) {
     let largestGap = 0;
     for (const [nextIndex, next] of points.entries()) {
       const previous = points[nextIndex - 1], before = previous?.sample ?? -1;
       const freeSamples = next.sample - before - 1;
       if (freeSamples <= largestGap) continue;
       largestGap = freeSamples;
       index = nextIndex;
       sample = before + Math.ceil(freeSamples / 2);
     }
     if (!largestGap) {
       error = 'Every sample in the trimmed source already has an envelope point.';
       return;
     }
   }
   const previous = points[index - 1], next = points[index];
   const gain = previous && next
     ? previous.gain + (next.gain - previous.gain) * (sample - previous.sample) / (next.sample - previous.sample)
     : next?.gain ?? (at === undefined ? 1 : previous?.gain ?? 1);
   clip[field] = [...points.slice(0, index), { sample, gain }, ...points.slice(index)];
   error = '';
   status = 'Unapplied changes.';
   return index;
 }
 function removeEnvelopePoint(clip:AudioClip,index:number,field:GainField='volumeEnvelope'){
   clip[field]?.splice(index,1);if(!clip[field]?.length)delete clip[field];
   status='Unapplied changes.';
 }
 function addBalancePoint(clip:AudioClip){
   const audio=assets.find(asset=>asset.id===clip.assetId)?.audio;
   const span=(clip.endSamples??audio?.frames??0)-clip.offsetSamples,points=clip.balanceEnvelope??[];
   if(!Number.isSafeInteger(span)||span<1||points.length>=8)return;
   const sample=points.length?points[points.length-1].sample+1:0;
   if(!Number.isSafeInteger(sample)||sample<0||sample>=span){error='Make room after the last balance point within the trimmed source before adding a point.';return;}
   clip.balanceEnvelope=[...points,{sample,balance:clip.balance??0}];error='';status='Unapplied changes.';
 }
 function removeBalancePoint(clip:AudioClip,index:number){
   clip.balanceEnvelope?.splice(index,1);if(!clip.balanceEnvelope?.length)delete clip.balanceEnvelope;
   status='Unapplied changes.';
 }
 function setClipBalance(clip: AudioClip, balance: number) {
   if (balance === 0) delete clip.balance;
   else clip.balance = balance;
   status = 'Unapplied changes.';
 }
 function applyChannelPreset(clip: AudioClip, balance: number) {
   delete clip.balanceEnvelope;
   setClipBalance(clip, balance);
   error = '';
 }
 function balanceSweep(clip:AudioClip,from:-1|1){
   const audio=assets.find(asset=>asset.id===clip.assetId)?.audio;
   const end=clip.endSamples??audio?.frames,span=(end??0)-clip.offsetSamples;
   if(!audio||!Number.isSafeInteger(clip.offsetSamples)||clip.offsetSamples<0||typeof end!=='number'||!Number.isSafeInteger(end)||end>audio.frames||!Number.isSafeInteger(span)||span<2){error='Choose a valid source trim with at least two samples before adding a channel fade.';return;}
   clip.balanceEnvelope=[{sample:0,balance:from},{sample:span-1,balance:-from}];error='';status='Unapplied changes.';
 }
 function sourceInPoint(clip:AudioClip,seconds:number){
   const audio=assets.find(asset=>asset.id===clip.assetId)?.audio;
   if(!audio)return;
   clip.offsetSamples=Number.isFinite(seconds)&&seconds>=0&&seconds<=audio.frames/audio.sampleRate?Math.round(seconds*audio.sampleRate):NaN;
   status='Unapplied changes.';
 }
 function fadeSeconds(clip:AudioClip,key:'fadeInSamples'|'fadeOutSamples',seconds:number){
   const audio=assets.find(asset=>asset.id===clip.assetId)?.audio;
   if(!audio)return;
   const remaining=((clip.endSamples??audio.frames)-clip.offsetSamples)/audio.sampleRate;
   clip[key]=Number.isFinite(seconds)&&seconds>=0&&seconds<=remaining?Math.round(seconds*audio.sampleRate):NaN;
   status='Unapplied changes.';
 }
 function fadeAcross(clip:AudioClip,key:'fadeInSamples'|'fadeOutSamples'){
   const audio=assets.find(asset=>asset.id===clip.assetId)?.audio;
   const end=clip.endSamples??audio?.frames,span=(end??0)-clip.offsetSamples;
   if(!audio||!Number.isSafeInteger(clip.offsetSamples)||clip.offsetSamples<0||typeof end!=='number'||!Number.isSafeInteger(end)||end>audio.frames||!Number.isSafeInteger(span)||span<2){error='Choose a valid source trim with at least two samples before applying a full-clip fade.';return;}
   clip[key]=span;error='';status='Full-clip fade set in this draft. Other effects are retained.';
 }
 function sourceOutPoint(clip:AudioClip,seconds:number){
   const audio=assets.find(asset=>asset.id===clip.assetId)?.audio;
   if(!audio)return;
   clip.endSamples=Number.isFinite(seconds)&&seconds>=clip.offsetSamples/audio.sampleRate&&seconds<=audio.frames/audio.sampleRate?Math.round(seconds*audio.sampleRate):NaN;
   status='Unapplied changes.';
 }
</script>
{#if preview}
 <div class="clip-preview">
   <div class="preview-title" bind:this={previewPanel}>
     <button onclick={returnToDraft}>Return to audio edits</button>
     {#if soloId}<p role="status">Solo preview of clip {soloNumber}. Other clips are excluded.</p>{/if}
     {#if groupPreview}<p role="status">Group preview of clips {groupNumbers}. Other clips are excluded.</p>{/if}
   </div>
   <div class="preview-content">
     <AudioPreview fps={preview.fps} duration={preview.duration} savedProject={preview} {loadSaved} draft={true}
       sceneSoundtrack={!soloId&&!groupPreview} reduceClipping={!inSymbol&&!soloId&&!groupPreview?reduceClipping:undefined}/>
   </div>
 </div>
{:else}
 <div class="clip-workspace" bind:this={workspace}>
   <div class="clip-editor">
     <aside class="clip-sidebar" aria-label="Timeline audio clips">
       <div class="sidebar-header">
         <div class="toolbar">
           <h3>{inSymbol?'Symbol clips':'Scene clips'}</h3>
           <button class="add-clip" data-audio-clip-add bind:this={addButton}
             disabled={!assets.length||clips.length>=10000||!canAddAtPlayhead} onclick={add}>Add audio clip</button>
         </div>
         {#if !assets.length}<p>Import a Library sound first.</p>
         {:else if canAddAtPlayhead}<p>Adds at frame {placementFrame!+1}.</p>
         {:else}<p>Select an unlocked keyframe without a sound to add a clip.</p>{/if}
       </div>
       {#if clips.length}
         <div class="list-heading" aria-hidden="true"><span>Sound</span><span>Preview</span></div>
         <ul class="clip-list">
           {#each clips as clip,i (clip.id)}
             {@const layer=clip.layerId ? layersById.get(clip.layerId) : undefined}
             {@const name=assetsById.get(clip.assetId)?.audio?.name??'Missing sound'}
             {@const nameId=editorId+'-clip-'+i}
             <li class:active={selected?.id===clip.id}>
               <button class="clip-select" type="button" data-audio-clip-select={clip.id}
                 aria-label={'Select clip '+(i+1)} aria-current={selected?.id===clip.id?'true':undefined}
                 aria-describedby={nameId+' '+nameId+'-location'}
                 onclick={()=>selectClip(clip.id)}>
                 <span class="clip-name" id={nameId} title={name}>{name}</span>
                 <span class="clip-location" id={nameId+'-location'}>Frame {Number.isFinite(clip.startFrame)?clip.startFrame+1:'—'} · {layer?.name??'Scene audio'}
                   {#if layer?.locked} · Locked{/if}{#if clip.muted} · Muted{:else if clip.solo} · Solo{/if}
                 </span>
               </button>
               <input type="checkbox" class="group-checkbox" aria-label={'Select clip '+(i+1)+' for group preview'}
                 aria-describedby={nameId} title="Include in group preview" checked={soloSelection.has(clip.id)}
                 onchange={event=>selectForPreview(clip.id,event.currentTarget.checked)} />
             </li>
           {/each}
         </ul>
       {/if}
     </aside>

     {#if selected}
       {@const clip=selected}
       {@const i=selectedIndex}
       {@const asset=assetsById.get(clip.assetId)}
       {@const audio=asset?.audio}
       {@const layer=clip.layerId ? layersById.get(clip.layerId) : undefined}
       {@const locked=!!layer?.locked}
       {@const balance=clip.balance??0}
       {@const playbackWindow=hasAudioPlaybackWindow(clip)}
       {@const sourceSpan=(clip.endSamples??audio?.frames??0)-clip.offsetSamples}
       {@const available=(snapshot.duration-clip.startFrame)/snapshot.fps}
       {@const remaining=audio ? sourceSpan/audio.sampleRate : 0}
       {@const total=remaining*(clip.repeatCount??1)}
       <div class="clip-inspector">
         <div class="inspector-header">
           <div class="selected-title">
             <h3 title={audio?.name}>{audio?.name??'Missing sound'}</h3>
             <p>Clip {i+1}{#if audio} · {audio.channels===1?'Mono':'Stereo'} · {(audio.frames/audio.sampleRate).toFixed(2)} s source{/if}{#if locked} · Locked layer{/if}</p>
           </div>
           <button data-audio-solo={clip.id} aria-label={'Preview clip '+(i+1)+' solo'} onclick={()=>previewDraft(clip.id)}>Preview clip</button>
         </div>
         <div class="section-tabs" role="tablist" aria-label="Audio clip sections" tabindex="-1" onkeydown={sectionKeys}>
           {#each sections as tab (tab.id)}
             <button role="tab" type="button" id={editorId+'-'+tab.id} aria-selected={section===tab.id}
               aria-controls={editorId+'-settings'} tabindex={section===tab.id?0:-1} onclick={()=>showSection(tab.id)}>{tab.name}</button>
           {/each}
         </div>
         <div class="section-scroll" role="tabpanel" id={editorId+'-settings'} aria-labelledby={editorId+'-'+section}
           tabindex="0" bind:this={inspectorBody}>
           {#key clip.id}
           <fieldset class="clip-fields" data-audio-clip={clip.id} disabled={locked}>
             {#if !clip.loopToEnd&&Number.isInteger(clip.startFrame)&&clip.startFrame>=0&&available>0&&Number.isInteger(clip.offsetSamples)&&clip.offsetSamples>=0&&total>available}
               <p class="clip-warning" data-audio-end-warning={clip.id}>Only {available.toFixed(3)} of its {total.toFixed(3)} seconds fits before the document ends. To hear the full clip, move it earlier or add frames.</p>
             {/if}
             <legend class="visually-hidden">Clip {i+1}{locked?' — locked layer':''}</legend>
             {#if section==='clip'}
               <section class="settings-card">
                 <h4>Sound and placement</h4>
                 <div class="field-grid">
                   <label>Library sound <select aria-label={'Clip '+(i+1)+' asset'} bind:value={clip.assetId}
                       onchange={()=>status='Unapplied changes.'}>
                     {#each assets as option (option.id)}<option value={option.id} title={option.path}>{option.audio!.name}</option>{/each}
                   </select></label>
                   <label>Layer <select aria-label={'Clip '+(i+1)+' timeline layer'} value={clip.layerId??''}
                       onchange={event=>owner(clip,event.currentTarget.value)}>
                     {#if clip.layerId===undefined}<option value="" disabled>Scene audio (fixed frame)</option>{/if}
                     {#each snapshot.layers as target (target.id)}
                       <option value={target.id} disabled={target.locked||(inSymbol&&!target.visible)}>{target.name}{target.locked?' (locked)':''}</option>
                     {/each}
                   </select></label>
                   <label>Start frame <input aria-label={'Clip '+(i+1)+' start frame'} type="number" min="1" max={snapshot.duration}
                       value={clip.startFrame+1} oninput={event=>{clip.startFrame=event.currentTarget.valueAsNumber-1;status='Unapplied changes.';}}/></label>
                 </div>
                 <div class="toolbar">
                   {#if placementFrame!==undefined}
                     <button aria-label={'Move clip '+(i+1)+' to frame '+(placementFrame+1)} disabled={!canPlaceAt(clip.layerId,placementFrame)}
                       onclick={()=>{clip.startFrame=placementFrame;status='Clip moved to the captured playhead frame in this draft.';}}>Move to frame {placementFrame+1}</button>
                   {/if}
                   <button aria-label={'Duplicate clip '+(i+1)} disabled={clips.length>=10000||!canPlaceAt(clip.layerId,clip.startFrame)}
                     onclick={()=>duplicate(clip)}>Duplicate</button>
                   <button data-remove-audio-clip aria-label={'Remove clip '+(i+1)} onclick={()=>remove(clip.id)}>Remove clip</button>
                 </div>
                 <p>New placements and moves need an unlocked keyframe.</p>
               </section>

               <section class="settings-card">
                 <h4>Volume</h4>
                 <div class="field-grid volume-fields">
                   <label>Level
                     <input aria-label={'Clip '+(i+1)+' volume slider'} type="range" min="0" max="1600" step="1"
                       value={Math.abs(clip.gain)*100} aria-valuetext={Math.round(Math.abs(clip.gain)*100)+' percent'}
                       oninput={event=>volume(clip,event.currentTarget.valueAsNumber)}/>
                   </label>
                   <label>Volume (%) <input aria-label={'Clip '+(i+1)+' volume (%)'} type="number" min="0" max="1600" step="1"
                       aria-invalid={invalidVolumes[clip.id]||undefined}
                       value={invalidVolumes[clip.id]?volumeDrafts[clip.id]:Math.abs(clip.gain)*100}
                       oninput={event=>volume(clip,event.currentTarget.valueAsNumber)}/></label>
                 </div>
                 <div class="toolbar">
                   <label class="toggle"><input aria-label={'Mute clip '+(i+1)} type="checkbox" checked={clip.muted??false}
                       onchange={event=>{if(event.currentTarget.checked)clip.muted=true;else delete clip.muted;status='Unapplied changes.';}}/> Mute</label>
                   <label class="toggle"><input aria-label={'Solo clip '+(i+1)+' in project mix'} type="checkbox" checked={clip.solo??false}
                       onchange={event=>{if(event.currentTarget.checked)clip.solo=true;else delete clip.solo;status='Unapplied changes.';}}/> Solo in mix</label>
                 </div>
                 <details class="precision-gain"><summary>Gain multiplier</summary>
                   <label>Gain <input aria-label={'Clip '+(i+1)+' gain'} type="number" min="-16" max="16" step="0.1"
                       bind:value={clip.gain} oninput={()=>{delete invalidVolumes[clip.id];status='Unapplied changes.';}}/></label>
                   <p>1 keeps the original level. Negative gain inverts polarity.</p>
                 </details>
               </section>

               <section class="settings-card">
                 <h4>Playback</h4>
                 <div class="field-grid">
                   <label>Sync mode
                     <select aria-label={'Clip '+(i+1)+' sync mode'} value={clip.startMode??'timeline'} disabled={playbackWindow}
                       onchange={event=>setSync(clip,event.currentTarget.value as keyof typeof syncHelp)}>
                       <option value="timeline">Timeline</option>
                       <option value="event">Event</option>
                       <option value="if-idle">Start if idle</option>
                       <option value="stream">Stream</option>
                     </select>
                   </label>
                   <label>Total plays <input aria-label={'Clip '+(i+1)+' total plays'} disabled={clip.loopToEnd===true}
                       type="number" min="1" max="10000" step="1" value={clip.repeatCount??1}
                       oninput={event=>{const value=event.currentTarget.valueAsNumber;if(value===1)delete clip.repeatCount;else clip.repeatCount=value;status='Unapplied changes.';}}/></label>
                 </div>
                 <p>{syncHelp[clip.startMode??'timeline']}</p>
                 <label class="toggle"><input aria-label={'Loop clip '+(i+1)+' to '+timelineKind+' end'} type="checkbox"
                     checked={clip.loopToEnd??false} onchange={event=>{if(event.currentTarget.checked)clip.loopToEnd=true;else delete clip.loopToEnd;status='Unapplied changes.';}}/> Loop to {timelineKind} end</label>
                 {#if playbackWindow}
                   <p>This cut preserves the original playback phase. Restore full playback to change its sync mode.</p>
                   <button onclick={()=>{delete clip.playbackOffsetFrames;delete clip.playbackWindowFrames;status='Full source playback restored in this draft.';}}>Restore full playback for clip {i+1}</button>
                 {/if}
                 {#if clip.playbackFrames!==undefined}
                   <p>Playback stops before frame {clip.startFrame+clip.playbackFrames+1}.</p>
                   <button onclick={()=>{delete clip.playbackFrames;status='Playback limit cleared in this draft.';}}>Clear clip {i+1} playback limit</button>
                 {/if}
               </section>
             {:else if section==='trim'}
               <section class="settings-card">
                 <h4>Source trim</h4>
                 {#if loadSaved && asset && audio && !locked}
                    <div class="toolbar">
                      <button aria-expanded={waveformClip === clip.id} aria-label={(waveformClip === clip.id ? 'Hide' : 'Show')+' source waveform for clip '+(i+1)}
                        onclick={()=>waveformClip = waveformClip === clip.id ? undefined : clip.id}>{waveformClip === clip.id ? 'Hide waveform' : 'Show waveform'}</button>
                    </div>
                    {#if waveformClip === clip.id}
                      {#key asset.id}
                        <AudioSourceTrim path={asset.path} {audio} fps={snapshot.fps} bind:timeUnit={waveformTimeUnit}
                          {clip} {masterVolume} invalidGain={!!invalidVolumes[clip.id]} clipNumber={i+1}
                          first={clip.offsetSamples} end={clip.endSamples??audio.frames}
                          minimum={Math.max(1,clip.fadeInSamples??0,clip.fadeOutSamples??0,
                            (clip.volumeEnvelope?.at(-1)?.sample??-1)+1,(clip.balanceEnvelope?.at(-1)?.sample??-1)+1,
                            ...audioChannelEnvelopeFields.map(field=>(clip[field]?.at(-1)?.sample??-1)+1))}
                          load={loadSaved} change={(edge,sample)=>{
                            if(edge==='in') {
                              if(clip.offsetSamples===sample)return;
                              clip.offsetSamples=sample;
                            } else {
                              if((clip.endSamples??audio.frames)===sample)return;
                              clip.endSamples=sample;
                            }
                            status='Unapplied changes.';
                          }} />
                      {/key}
                    {/if}
                  {/if}
                 <div class="field-grid">
                   {#if audio}
                     <label>In (seconds) <input aria-label={'Clip '+(i+1)+' source in point (seconds)'} type="number" min="0" max={audio.frames/audio.sampleRate}
                         step="any" value={clip.offsetSamples/audio.sampleRate} oninput={event=>sourceInPoint(clip,event.currentTarget.valueAsNumber)}/></label>
                     <label>Out (seconds) <input aria-label={'Clip '+(i+1)+' source out point (seconds)'} type="number" min={clip.offsetSamples/audio.sampleRate}
                         max={audio.frames/audio.sampleRate} step="any" value={(clip.endSamples??audio.frames)/audio.sampleRate}
                         oninput={event=>sourceOutPoint(clip,event.currentTarget.valueAsNumber)}/></label>
                   {/if}
                   <label>In (samples) <input aria-label={'Clip '+(i+1)+' offset samples'} type="number" min="0" step="1"
                       bind:value={clip.offsetSamples} oninput={()=>status='Unapplied changes.'}/></label>
                   {#if audio}
                     <label>Out (samples) <input aria-label={'Clip '+(i+1)+' out point samples'} type="number" min={clip.offsetSamples}
                         max={audio.frames} step="1" value={clip.endSamples??audio.frames}
                         oninput={event=>{clip.endSamples=event.currentTarget.valueAsNumber;status='Unapplied changes.';}}/></label>
                   {/if}
                 </div>
                 <div class="toolbar">
                   {#if audio}
                     <button aria-label={'Reset clip '+(i+1)+' out point'} onclick={()=>{delete clip.endSamples;status='Unapplied changes.';}}>Reset out point</button>
                     <span class="muted">Trimmed duration · {Math.max(0,remaining).toFixed(3)} s</span>
                   {/if}
                 </div>
                 {#if placementFrame!==undefined&&placementFrame>clip.startFrame}
                   <h5>At playhead · Frame {placementFrame+1}</h5>
                   <div class="toolbar">
                     <button aria-label={'Trim start of clip '+(i+1)+' to frame '+(placementFrame+1)} onclick={()=>editAtPlayhead(clip,'start')}>Trim start</button>
                     <button aria-label={'Trim end of clip '+(i+1)+' to frame '+(placementFrame+1)} onclick={()=>editAtPlayhead(clip,'end')}>Trim end</button>
                     <button aria-label={'Split clip '+(i+1)+' at frame '+(placementFrame+1)} disabled={clips.length>=10000}
                       onclick={()=>editAtPlayhead(clip,'split')}>Split</button>
                   </div>
                 {/if}
               </section>
               <section class="settings-card">
                 <h4>Fades</h4>
                 <div class="field-grid">
                   {#if audio}
                     <label>Fade in (seconds) <input aria-label={'Clip '+(i+1)+' fade in (seconds)'} type="number" min="0" max={Math.max(0,remaining)}
                         step="any" value={(clip.fadeInSamples??0)/audio.sampleRate}
                         oninput={event=>fadeSeconds(clip,'fadeInSamples',event.currentTarget.valueAsNumber)}/></label>
                     <label>Fade out (seconds) <input aria-label={'Clip '+(i+1)+' fade out (seconds)'} type="number" min="0" max={Math.max(0,remaining)}
                         step="any" value={(clip.fadeOutSamples??0)/audio.sampleRate}
                         oninput={event=>fadeSeconds(clip,'fadeOutSamples',event.currentTarget.valueAsNumber)}/></label>
                   {/if}
                   <label>Fade in (samples) <input aria-label={'Clip '+(i+1)+' fade in samples'} type="number" min="0" step="1"
                       value={clip.fadeInSamples??0} oninput={event=>{clip.fadeInSamples=event.currentTarget.valueAsNumber;status='Unapplied changes.';}}/></label>
                   <label>Fade out (samples) <input aria-label={'Clip '+(i+1)+' fade out samples'} type="number" min="0" step="1"
                       value={clip.fadeOutSamples??0} oninput={event=>{clip.fadeOutSamples=event.currentTarget.valueAsNumber;status='Unapplied changes.';}}/></label>
                 </div>
                 <div class="toolbar">
                   <button aria-label={'Fade in across clip '+(i+1)} onclick={()=>fadeAcross(clip,'fadeInSamples')}>Fade in across clip</button>
                   <button aria-label={'Fade out across clip '+(i+1)} onclick={()=>fadeAcross(clip,'fadeOutSamples')}>Fade out across clip</button>
                 </div>
                 <p>Fades use the trimmed source and restart on each repeat.</p>
               </section>
             {:else}
               <section class="settings-card">
                 <div class="toolbar">
                   <h4>Stereo balance</h4>
                   <button aria-label={'Clear clip '+(i+1)+' effects'} onclick={()=>clearEffects(clip)}>Clear clip effects</button>
                 </div>
                 <div class="field-grid">
                   <label>Channel preset <select aria-label={'Clip '+(i+1)+' channel preset'}
                       value={clip.balanceEnvelope?.length||![-1,0,1].includes(balance)?'':String(balance)}
                       onchange={event=>applyChannelPreset(clip,Number(event.currentTarget.value))}>
                     <option value="" disabled>Custom balance</option>
                     <option value="-1">Left only</option>
                     <option value="0">Centered</option>
                     <option value="1">Right only</option>
                   </select></label>
                   <label>Balance <input aria-label={'Clip '+(i+1)+' balance slider'} type="range" min="-100" max="100" step="1" value={balance*100}
                       disabled={!!clip.balanceEnvelope?.length} aria-valuetext={Math.abs(balance*100)+' percent '+(balance<0?'left':balance>0?'right':'center')}
                       oninput={event=>setClipBalance(clip,event.currentTarget.valueAsNumber/100)}/></label>
                   <label>Balance (%) <input aria-label={'Clip '+(i+1)+' stereo balance'} type="number" min="-100" max="100" step="1"
                       value={balance*100} disabled={!!clip.balanceEnvelope?.length}
                       oninput={event=>setClipBalance(clip,event.currentTarget.valueAsNumber/100)}/></label>
                 </div>
                 <p>−100 is left, 0 is centered, and 100 is right. A balance curve takes over from the slider.</p>
                 <div class="toolbar">
                   <button aria-label={'Add clip '+(i+1)+' balance point'} disabled={(clip.balanceEnvelope?.length??0)>=8||!audio||(clip.endSamples??audio.frames)<=clip.offsetSamples}
                     onclick={()=>addBalancePoint(clip)}>Add balance point</button>
                   <button aria-label={'Fade clip '+(i+1)+' left to right'} onclick={()=>balanceSweep(clip,-1)}>Fade left to right</button>
                   <button aria-label={'Fade clip '+(i+1)+' right to left'} onclick={()=>balanceSweep(clip,1)}>Fade right to left</button>
                 </div>
                 {#if audio&&clip.balanceEnvelope?.length}
                 <AudioEnvelope mode="balance" points={clip.balanceEnvelope.map(point=>({sample:point.sample,gain:(point.balance+1)/2}))} span={(clip.endSamples??audio.frames)-clip.offsetSamples} clipNumber={i+1} disabled={locked}
                   change={(index,sample,gain)=>{const point=clip.balanceEnvelope?.[index];if(point){point.sample=sample;if(gain!==(point.balance+1)/2)point.balance=Math.round((gain*2-1)*1000000)/1000000;status='Unapplied changes.';}}}/>
                 {/if}
                 {#each clip.balanceEnvelope??[] as point,j}
                 <div class="curve-point"><label>Clip {i+1} balance point {j+1} sample <input type="number" min="0" step="1" value={point.sample} oninput={event=>{point.sample=event.currentTarget.valueAsNumber;status='Unapplied changes.';}}/></label>
                 <label>Clip {i+1} balance point {j+1} balance (%) <input type="number" min="-100" max="100" step="any" value={point.balance*100} oninput={event=>{point.balance=event.currentTarget.valueAsNumber/100;status='Unapplied changes.';}}/></label>
                 <button onclick={()=>removeBalancePoint(clip,j)}>Remove clip {i+1} balance point {j+1}</button></div>
                 {/each}
               </section>
               <section class="settings-card">
                 <h4>Volume curve</h4>
                 <div class="toolbar">
                   <button aria-label={'Add clip '+(i+1)+' envelope point'} disabled={(clip.volumeEnvelope?.length??0)>=MAX_AUDIO_ENVELOPE_POINTS||!audio||(clip.endSamples??audio.frames)<=clip.offsetSamples}
                     onclick={()=>addEnvelopePoint(clip)}>Add volume point</button>
                 </div>
                 {#if audio}
                 <AudioEnvelope points={clip.volumeEnvelope??[]} span={(clip.endSamples??audio.frames)-clip.offsetSamples} clipNumber={i+1} disabled={locked}
                  add={sample=>addEnvelopePoint(clip,'volumeEnvelope',sample)}
                  change={(index,sample,gain)=>{const point=clip.volumeEnvelope?.[index];if(point){point.sample=sample;point.gain=gain;status='Unapplied changes.';}}}/>
                 {/if}
                 {#each clip.volumeEnvelope??[] as point,j}
                 <div class="curve-point"><label>Clip {i+1} envelope point {j+1} sample <input type="number" min="0" step="1" value={point.sample} oninput={event=>{point.sample=event.currentTarget.valueAsNumber;status='Unapplied changes.';}}/></label>
                 <label>Clip {i+1} envelope point {j+1} volume (%) <input type="number" min="0" max="100" step="any" value={point.gain*100} oninput={event=>{point.gain=event.currentTarget.valueAsNumber/100;status='Unapplied changes.';}}/></label>
                 <button onclick={()=>removeEnvelopePoint(clip,j)}>Remove clip {i+1} envelope point {j+1}</button></div>
                 {/each}
               </section>
               {#if audio}
               <details class="settings-card">
                 <summary>Left and right volume curves</summary>
                 <p>Each curve multiplies its channel’s volume together with the clip’s volume, fades and balance.</p>
                 {#each channelEnvelopes as { field, name, mode } (field)}
                   {@const span = (clip.endSamples ?? audio.frames) - clip.offsetSamples}
                   <fieldset>
                     <legend>{name} channel</legend>
                     <button disabled={(clip[field]?.length ?? 0) >= MAX_AUDIO_ENVELOPE_POINTS || span <= 0} onclick={() => addEnvelopePoint(clip, field)}>
                       Add clip {i + 1} {mode} point
                     </button>
                     <AudioEnvelope {mode} points={clip[field] ?? []} {span} clipNumber={i + 1} disabled={locked}
                       add={sample => addEnvelopePoint(clip, field, sample)}
                       change={(index, sample, gain) => {
                         const point = clip[field]?.[index];
                         if (point) { point.sample = sample; point.gain = gain; status = 'Unapplied changes.'; }
                       }} />
                     {#each clip[field] ?? [] as point, j}
                       <div class="curve-point"><label>Clip {i + 1} {mode} point {j + 1} sample
                         <input type="number" min="0" step="1" value={point.sample}
                           oninput={event => { point.sample = event.currentTarget.valueAsNumber; status = 'Unapplied changes.'; }} />
                       </label>
                       <label>Clip {i + 1} {mode} point {j + 1} (%)
                         <input type="number" min="0" max="100" step="any" value={point.gain * 100}
                           oninput={event => { point.gain = event.currentTarget.valueAsNumber / 100; status = 'Unapplied changes.'; }} />
                       </label>
                       <button onclick={() => removeEnvelopePoint(clip, j, field)}>Remove clip {i + 1} {mode} point {j + 1}</button></div>
                     {/each}
                   </fieldset>
                 {/each}
               </details>
               {/if}
             {/if}
           </fieldset>
           {/key}
         </div>
       </div>
     {:else}
       <div class="empty-clips">
         <h3>No audio clips</h3>
         <p>{!assets.length?'Import a sound into the Library, then add it at a keyframe.':canAddAtPlayhead?'Add a sound from the Library at the playhead.':'Select an unlocked keyframe on the timeline, then reopen this window to add a clip.'}</p>
       </div>
     {/if}
   </div>

   <footer class="clip-footer">
     {#if error}<p role="alert">{error}</p>{/if}
     <div class="footer-controls">
       {#if !inSymbol}
         <div class="scene-level">
           <label>Scene master volume (%) <input type="number" min="0" max="100" step="any" bind:value={masterVolume}
               oninput={()=>status='Unapplied changes.'}/></label>
           <input aria-label="Scene master volume slider" type="range" min="0" max="100" step="1" bind:value={masterVolume}
             aria-valuetext={masterVolume+'%'} oninput={()=>status='Unapplied changes.'}/>
         </div>
       {/if}
       <div class="footer-actions">
         <button bind:this={previewButton} aria-label="Preview draft audio" disabled={!draftCanPreview} onclick={()=>previewDraft()}>Preview mix</button>
         <button bind:this={groupButton} aria-label="Preview selected clips" disabled={!soloSelection.size} onclick={()=>previewDraft(undefined,true)}>Preview selection</button>
         {#if soloSelection.size}<button aria-label="Clear group selection" onclick={()=>soloSelection.clear()}>Clear selection</button>{/if}
         <button class="primary-button" aria-label="Apply audio clips" onclick={commit}>Apply</button>
       </div>
     </div>
     <p class="draft-status" role="status">{status}</p>
   </footer>
 </div>
{/if}

<style>
 .clip-workspace{height:100%;display:grid;grid-template-rows:minmax(0,1fr) auto;font-size:13px}
 .clip-editor{min-height:0;display:grid;grid-template-columns:minmax(0,230px) minmax(0,1fr)}
 .clip-sidebar{display:flex;min-height:0;min-width:0;flex-direction:column;background:var(--surface-dark);border-inline-end:1px solid var(--accent-divider)}
 .sidebar-header,.list-heading{padding:12px 14px}
 .sidebar-header p,.selected-title p,.settings-card p,.draft-status,.muted{color:var(--accent-muted);font-size:.92em;line-height:1.4}
 .clip-workspace p,.clip-preview .preview-title p{margin:0;max-width:none;overflow-wrap:anywhere}
 .sidebar-header p{margin-top:7px}
 .clip-workspace h3,.clip-workspace h4,.clip-workspace h5{margin:0;line-height:1.3}
 .selected-title{flex:1;min-width:0}
 .selected-title h3{font-size:18px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
 .sidebar-header h3{font-size:14px}
 .list-heading{display:flex;justify-content:space-between;gap:6px;padding-top:0;padding-bottom:5px;color:var(--accent-muted);font-size:11px}
 .clip-list{display:grid;align-content:start;gap:4px;margin:0;padding:4px 10px 12px;list-style:none;overflow-y:auto;overflow-x:hidden}
 .clip-list li{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;border:1px solid transparent;border-radius:6px;padding-inline-end:6px}
 .clip-list li.active{background:var(--accent-surface);border-color:var(--accent-border)}
 .clip-select{display:grid;gap:3px;min-width:0;text-align:start;background:transparent;border-color:transparent;padding:7px}
 .clip-name,.clip-location{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
 .clip-name{font-weight:600}
 .clip-location{color:var(--accent-muted);font-size:11px}
 .group-checkbox,.toggle input{margin:0;inline-size:14px;block-size:14px}
 .clip-inspector{display:flex;min-height:0;min-width:0;flex-direction:column}
 .inspector-header{display:flex;align-items:center;justify-content:space-between;gap:8px 14px;padding:12px 16px 8px}
 .inspector-header button{flex-shrink:0}
 .section-tabs{display:flex;flex-wrap:wrap;gap:4px 8px;padding:0 16px 7px;border-bottom:1px solid var(--accent-divider)}
 .section-tabs button[aria-selected='true']{background:var(--accent-surface);border-color:var(--accent-border);color:var(--accent-text)}
 .section-scroll,.preview-content{min-width:0;min-height:0;overflow-y:auto;overflow-x:hidden;padding:12px 16px;flex:1}
 .clip-preview{height:100%;display:grid;grid-template-rows:auto minmax(0,1fr)}
 .preview-title{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;padding:8px 16px;border-bottom:1px solid var(--accent-divider)}
 .clip-fields{border:0;padding:0;margin:0;min-width:0;display:grid;gap:12px}
 .settings-card{display:grid;gap:8px;min-width:0;border:1px solid var(--accent-divider);border-radius:7px;padding:10px 12px}
 details.settings-card:not([open]){display:block}
 .settings-card fieldset,.precision-gain{min-width:0;margin:0}
 .settings-card summary{cursor:pointer}
 .settings-card details label{margin-top:6px}
 .toolbar,.footer-actions,.footer-controls,.scene-level{display:flex;align-items:center;flex-wrap:wrap;gap:6px 10px;min-width:0}
 .toolbar h4{margin-inline-end:auto}
 .field-grid,.curve-point{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(140px,100%),1fr));align-items:end;gap:6px 10px}
 .curve-point{padding:6px 0;border-bottom:1px solid var(--accent-divider)}
 .clip-fields label,.scene-level label{display:grid;gap:3px;min-width:0}
 .clip-fields label.toggle{display:flex;align-items:center;gap:6px}
 .clip-fields input:not([type='checkbox']),.clip-fields select{width:100%;min-width:0}
 .clip-fields select{text-overflow:ellipsis}
 .volume-fields{grid-template-columns:minmax(0,1fr) minmax(0,110px)}
 .clip-workspace button{max-width:100%;white-space:normal;overflow-wrap:anywhere}
 .clip-workspace .clip-warning,.clip-footer p[role='alert']{color:inherit;border-inline-start:3px solid var(--accent);padding-inline-start:8px}
 .empty-clips{align-self:center;justify-self:center;min-width:0;padding:16px;text-align:center}
 .empty-clips p{margin-top:6px;color:var(--accent-muted)}
 .clip-footer{display:grid;gap:6px;padding:8px 14px;border-top:1px solid var(--accent-divider);background:var(--surface-dark)}
 .footer-controls{justify-content:space-between}
 .footer-actions{margin-inline-start:auto}
 .footer-actions .primary-button{width:auto;margin:0;padding:5px 18px}
 .scene-level label{display:flex;align-items:center;flex-wrap:wrap;gap:6px}
 .scene-level input[type='number']{width:64px}
 .scene-level input[type='range']{width:92px;max-width:100%}
 .visually-hidden{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden;white-space:nowrap}
 @container audio-clip-workspace (max-width:700px){
   .clip-editor{grid-template-columns:minmax(0,1fr);grid-template-rows:auto minmax(0,1fr)}
   .clip-sidebar{max-height:min(138px,24dvh);border-inline-end:0;border-bottom:1px solid var(--accent-divider)}
   .sidebar-header,.list-heading{padding-inline:10px}
   .sidebar-header{padding-block:6px}
   .sidebar-header p{margin-top:3px}
   .list-heading{display:none}
   .clip-select{padding:5px 7px}
   .clip-list{padding-bottom:6px}
   .section-scroll,.inspector-header,.section-tabs{padding-inline:10px}
   .clip-footer{padding-inline:10px}
   .footer-actions{margin-inline-start:0}
 }
 @container audio-clip-workspace (max-width:400px){
   .settings-card{padding:8px}
   .section-tabs{gap:3px}
   .section-tabs button,.footer-actions button{padding:5px 6px}
 }
</style>
