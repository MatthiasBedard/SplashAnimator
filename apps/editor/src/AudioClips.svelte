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
 import AudioSourceTrim from './AudioSourceTrim.svelte';
 type GainField = 'volumeEnvelope' | typeof audioChannelEnvelopeFields[number];
 const channelEnvelopes = [
   { field: 'leftVolumeEnvelope', name: 'Left', mode: 'left volume' },
   { field: 'rightVolumeEnvelope', name: 'Right', mode: 'right volume' },
 ] as const;
 let {snapshot,currentFrame,activeLayerId,symbolId,apply,loadSaved}:{snapshot:Project;currentFrame?:number;activeLayerId?:string;symbolId?:string;apply:(clips:AudioClip[],masterGain:number,cuts:AudioCutAnchor[])=>void;loadSaved?:(path:string,signal:AbortSignal)=>Promise<Blob>}=$props();
 const inSymbol=$derived(symbolId!==undefined);
 const timelineKind=$derived(inSymbol ? 'symbol' : 'scene');
 const placementFrame=$derived(typeof currentFrame==='number'&&Number.isSafeInteger(currentFrame)&&currentFrame>=0&&currentFrame<snapshot.duration?currentFrame:undefined);
 function canPlaceAt(layerId:string|undefined,at:number|undefined){
   const layer=snapshot.layers.find(layer=>layer.id===layerId);
   return at!==undefined&&!!layer&&!layer.locked&&(!inSymbol||layer.visible)&&isAudioKeyframe(layer,at);
 }
 const canAddAtPlayhead=$derived(canPlaceAt(activeLayerId,placementFrame));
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
   const button=group?groupButton:selected?clipList?.querySelector<HTMLButtonElement>(`[data-audio-solo="${CSS.escape(selected)}"]`):previewButton;
   (button??previewButton)?.focus();}
 let clips=$state<AudioClip[]>(untrack(()=>clone(snapshot.audioClips??[]))),error=$state(''),status=$state('Changes stay in this draft until Apply.');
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
 let clipList=$state<HTMLDivElement>(),addButton=$state<HTMLButtonElement>();
 let waveformClip=$state<string>();
 let waveformTimeUnit=$state<'seconds'|'frames'>('seconds');
 async function add(){
   if(!assets.length||clips.length>=10000||!canAddAtPlayhead||placementFrame===undefined)return;
   const id=crypto.randomUUID();
   clips.push({id,assetId:assets[0].id,startFrame:placementFrame,offsetSamples:0,gain:1,layerId:activeLayerId});
   status='Unapplied changes.';
   await tick();
   clipList?.querySelector<HTMLSelectElement>(`[data-audio-clip="${CSS.escape(id)}"] select`)?.focus();
 }
 async function remove(id:string){
   const index=clips.findIndex(clip=>clip.id===id);
   if(index<0)return;
   clips.splice(index,1);
   selectForPreview(id,false);
   delete invalidVolumes[id];delete volumeDrafts[id];
   const next=clips[index]??clips[index-1];
   status='Unapplied changes.';
   await tick();
   const nextButton=next&&clipList?.querySelector<HTMLButtonElement>(`[data-audio-clip="${CSS.escape(next.id)}"] [data-remove-audio-clip]:not(:disabled)`);
   (nextButton??addButton)?.focus();
 }
 async function duplicate(clip:AudioClip){
   if(clips.length>=10000||!canPlaceAt(clip.layerId,clip.startFrame))return;
   const copy={...$state.snapshot(clip),id:crypto.randomUUID()};
   clips.splice(clips.indexOf(clip)+1,0,copy);
   if(invalidVolumes[clip.id]){invalidVolumes[copy.id]=true;volumeDrafts[copy.id]=volumeDrafts[clip.id];}
   status='Clip duplicated at the same start frame. Adjust its placement before Apply if needed.';
   await tick();
   clipList?.querySelector<HTMLSelectElement>(`[data-audio-clip="${CSS.escape(copy.id)}"] select`)?.focus();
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
     await tick();
     clipList?.querySelector<HTMLSelectElement>(`[data-audio-clip="${CSS.escape(rightId)}"] select`)?.focus();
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
   if(!Number.isSafeInteger(span)||span<1||points.length>=8)return;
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
<div bind:this={previewPanel}>
 <button onclick={returnToDraft}>Return to audio edits</button>
 {#if soloId}<p role="status">Solo preview of clip {soloNumber}. Other clips are excluded. Timing, volume, mute, trims, fades and repeats stay as drafted. Any prepared WAV contains only this clip; your document is unchanged.</p>{/if}
 {#if groupPreview}<p role="status">Group preview of clips {groupNumbers}. Other clips are excluded. Draft timing, volume, mute, trims, fades and repeats are preserved. Any prepared WAV contains only the selected clips; your document is unchanged.</p>{/if}
 <AudioPreview fps={preview.fps} duration={preview.duration} savedProject={preview} {loadSaved} draft={true}
   sceneSoundtrack={!soloId&&!groupPreview} reduceClipping={!inSymbol&&!soloId&&!groupPreview?reduceClipping:undefined}/>
</div>
{:else}
<p>{inSymbol ? 'Symbol' : 'Scene'} timeline clips use existing Library sounds. Start frames are one-based and offsets use source samples. Closing discards unapplied changes.</p>
{#if placementFrame!==undefined}<p>New clips start at frame {placementFrame+1}. Move to frame {placementFrame+1} uses the playhead position when this dialog opened.</p>{/if}
<p>Volume is linear: 100% is the original level and 0% is silent. Boosting above 100% may clip. Volume changes preserve the polarity of a negative gain.</p>
{#if !inSymbol}
<label>Scene master volume (%) <input type="number" min="0" max="100" step="any" bind:value={masterVolume} oninput={()=>status='Unapplied changes.'}/></label>
<label>Scene master volume slider <input type="range" min="0" max="100" step="1" bind:value={masterVolume} aria-valuetext={`${masterVolume}%`} oninput={()=>status='Unapplied changes.'}/></label>
<p>The scene master scales the timeline mix before clipping: 100% keeps its level and 0% silences it. It affects draft auditions, timeline waveforms and project-audio exports without changing clip volumes. Library audition and scripted sound controls have their own levels.</p>
{/if}
<p>Mute silences a clip in timeline previews, waveforms and project-audio exports while keeping its volume, timing and original file. Uncheck Mute to restore its sound. Library audition still plays the original asset.</p>
<p>Saved Solo plays only soloed clips in this {timelineKind}'s timeline mix and project-audio exports. Multiple solos play together; Mute still wins. Clear every Solo to restore the full mix. Individual and selected-group auditions ignore Solo; library audition plays the original file.</p>
<p>Total plays repeats the trimmed source from 1 to 10000 times; 1 plays it once. Fades restart on each play. Repeats join at sample boundaries and stop at the document end. Loop to {timelineKind} end overrides Total plays while keeping its value for when looping is cleared. It repeats the trimmed source until the {timelineKind} ends, including a partial final play; fades and envelopes restart each cycle. Selected exports retain the original loop phase. These saved settings affect previews and project-audio exports; they are separate from looping a preview range or event sounds that continue after the timeline stops.</p>
<p>Stereo balance: -100 keeps the left channel, 0 keeps both unchanged, and 100 keeps the right. Intermediate values lower the opposite channel linearly. Mono sources are duplicated first. Automatic output uses stereo for nonzero balance; choosing mono averages the balanced channels and may lower the level.</p>
<p>Animated balance uses up to eight trim-relative sample points with values from -100% (left) to 100% (right). It replaces static balance, moves linearly between points and holds the outer values. Loops restart the movement; selected exports keep its phase. Remove every balance point to restore static balance. Automatic output uses stereo; a mono export folds the channels down.</p>
<p>Volume envelopes use up to eight points, measured in source samples after the in point. Volume moves linearly between points and holds the first/last level outside them. Points must be in increasing order inside the trimmed source. Their 0–100% levels multiply clip volume and fades and restart each repeat. Remove all points to restore a constant level. Trimming keeps your points and may require adjusting them before Apply.</p>
<p>Choose a keyframe on an unlocked layer for each new clip or changed start frame.</p>
<p>Set linear fades in seconds or source samples after the in point. Seconds round to the nearest source sample. Zero disables a fade; one sample silences the endpoint. Overlapping fades multiply. Each fade must fit the remaining source. Changing assets or offsets keeps your draft fade values and may require adjusting them before Apply.</p>
<p>Clear effects removes fades, volume envelope, stereo balance and balance envelope from that clip. Placement, trim, volume, mute, Solo and loops stay unchanged. Apply saves the change; closing discards it.</p>
{#if !assets.length}<p>No audio assets are available. Import a WAV asset in a supported local project first.</p>{/if}
<div bind:this={clipList}>
{#each clips as clip,i (clip.id)}
 {@const asset=assets.find(asset=>asset.id===clip.assetId)}
 {@const audio=asset?.audio}
 {@const locked=snapshot.layers.some(layer=>layer.id===clip.layerId&&layer.locked)}
 {@const balance=clip.balance??0}
 {@const playbackWindow=hasAudioPlaybackWindow(clip)}
 <fieldset data-audio-clip={clip.id} disabled={locked}><legend>Clip {i+1}{locked?' — locked layer':''}</legend>
 <label>Clip {i+1} asset <select bind:value={clip.assetId}>{#each assets as asset}<option value={asset.id}>{asset.audio!.name} — {asset.path}</option>{/each}</select></label>
 <label>Clip {i+1} timeline layer <select value={clip.layerId??''} onchange={event=>owner(clip,event.currentTarget.value)}>{#if clip.layerId===undefined}<option value="" disabled>Scene audio (fixed frame)</option>{/if}{#each snapshot.layers as layer}<option value={layer.id} disabled={layer.locked || (inSymbol && !layer.visible)}>{layer.name}{layer.locked?' (locked)':''}</option>{/each}</select></label>
 <label>Clip {i+1} start frame <input type="number" min="1" max={snapshot.duration} value={clip.startFrame+1} oninput={e=>clip.startFrame=e.currentTarget.valueAsNumber-1}/></label>
 <label><input type="checkbox" disabled={playbackWindow} checked={clip.startMode === 'if-idle'} onchange={event=>{
   if (event.currentTarget.checked) clip.startMode = 'if-idle';
   else if (clip.startMode === 'if-idle') delete clip.startMode;
   status = 'Unapplied changes.';
 }} /> Start clip {i+1} only if this sound is idle</label>
 <label><input type="checkbox" disabled={playbackWindow} checked={clip.startMode === 'event'} onchange={event=>{
   if (event.currentTarget.checked) clip.startMode = 'event';
   else if (clip.startMode === 'event') delete clip.startMode;
   status = 'Unapplied changes.';
 }} /> Play clip {i+1} as an Event in Test Movie</label>
 <label><input type="checkbox" disabled={playbackWindow} checked={clip.startMode === 'stream'} onchange={event=>{
   if (event.currentTarget.checked) clip.startMode = 'stream';
   else if (clip.startMode === 'stream') delete clip.startMode;
   status = 'Unapplied changes.';
 }} /> Stream clip {i+1} to the next keyframe</label>
 {#if playbackWindow}
   <p>This split clip keeps its source trim, effects and repeat positions.
     {#if clip.playbackOffsetFrames}Playback skips the first {clip.playbackOffsetFrames} frames.{/if}
     {#if clip.playbackWindowFrames}Playback is limited to {clip.playbackWindowFrames} frames.{/if}
   </p>
   <button onclick={()=>{
     delete clip.playbackOffsetFrames;
     delete clip.playbackWindowFrames;
     status='Full source playback restored in this draft.';
   }}>Restore full playback for clip {i+1}</button>
 {/if}
 {#if clip.playbackFrames !== undefined}
   <p>Playback stops before frame {clip.startFrame + clip.playbackFrames + 1}.</p>
   <button onclick={()=>{delete clip.playbackFrames;status='Playback limit cleared in this draft.';}}>Clear clip {i+1} playback limit</button>
 {/if}
 {#if placementFrame!==undefined}<button disabled={!canPlaceAt(clip.layerId,placementFrame)} onclick={()=>{clip.startFrame=placementFrame!;status='Clip moved to the captured playhead frame in this draft.';}}>Move clip {i+1} to frame {placementFrame+1}</button>{/if}
 {#if placementFrame!==undefined && placementFrame>clip.startFrame}
   <button title="Start at the playhead and keep the remaining sound in place" onclick={()=>editAtPlayhead(clip,'start')}>Trim start of clip {i+1} to frame {placementFrame+1}</button>
   <button title="End just before the playhead" onclick={()=>editAtPlayhead(clip,'end')}>Trim end of clip {i+1} to frame {placementFrame+1}</button>
   <button disabled={clips.length>=10000} onclick={()=>editAtPlayhead(clip,'split')}>Split clip {i+1} at frame {placementFrame+1}</button>
 {/if}
 <label>Clip {i+1} offset samples <input type="number" min="0" step="1" bind:value={clip.offsetSamples}/></label>
 {#if audio}
 {#if loadSaved && asset && !locked}
   <button aria-expanded={waveformClip === clip.id} onclick={()=>waveformClip = waveformClip === clip.id ? undefined : clip.id}>
     {waveformClip === clip.id ? 'Hide' : 'Show'} source waveform for clip {i+1}
   </button>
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
 {@const remaining=((clip.endSamples??audio.frames)-clip.offsetSamples)/audio.sampleRate}
 {@const total=remaining*(clip.repeatCount??1)}
 {@const available=(snapshot.duration-clip.startFrame)/snapshot.fps}
 <label>Clip {i+1} source in point (seconds) <input type="number" min="0" max={audio.frames/audio.sampleRate} step="any" value={clip.offsetSamples/audio.sampleRate} oninput={e=>sourceInPoint(clip,e.currentTarget.valueAsNumber)}/></label>
 <label>Clip {i+1} source out point (seconds) <input type="number" min={clip.offsetSamples/audio.sampleRate} max={audio.frames/audio.sampleRate} step="any" value={(clip.endSamples??audio.frames)/audio.sampleRate} oninput={e=>sourceOutPoint(clip,e.currentTarget.valueAsNumber)}/></label>
 <label>Clip {i+1} out point samples <input type="number" min={clip.offsetSamples} max={audio.frames} step="1" value={clip.endSamples??audio.frames} oninput={e=>{clip.endSamples=e.currentTarget.valueAsNumber;status='Unapplied changes.';}}/></label>
 <button onclick={()=>{delete clip.endSamples;status='Unapplied changes.';}}>Reset clip {i+1} out point</button>
 <p>Source: {(audio.frames/audio.sampleRate).toFixed(3)} seconds · {audio.sampleRate} Hz · {audio.channels===1?'Mono':'Stereo'}. Remaining after in point: {Math.max(0,remaining).toFixed(3)} seconds. In/out points round to the nearest source sample and leave the original file unchanged. The out point is exclusive; fades must fit between the in and out points.</p>
 {#if !clip.loopToEnd&&Number.isInteger(clip.startFrame)&&clip.startFrame>=0&&available>0&&Number.isInteger(clip.offsetSamples)&&clip.offsetSamples>=0&&total>available}
 <p data-audio-end-warning={clip.id}>Clip {i+1} extends beyond the document. Only {available.toFixed(3)} of its {total.toFixed(3)} seconds fits before the end. Timeline playback and full-document exports stop there. Move the clip earlier or increase Frames in Document Settings to include the rest. The original audio file is unchanged.</p>
 {/if}
 {/if}
 <label>Clip {i+1} gain <input type="number" min="-16" max="16" step="0.1" bind:value={clip.gain} oninput={()=>delete invalidVolumes[clip.id]}/></label>
 <label><input type="checkbox" checked={clip.muted??false} onchange={event=>{if(event.currentTarget.checked)clip.muted=true;else delete clip.muted;status='Unapplied changes.';}}/>Mute clip {i+1}</label>
 <label><input type="checkbox" checked={clip.solo??false} onchange={event=>{if(event.currentTarget.checked)clip.solo=true;else delete clip.solo;status='Unapplied changes.';}}/>Solo clip {i+1} in project mix</label>
 <label><input type="checkbox" checked={clip.loopToEnd??false} onchange={event=>{if(event.currentTarget.checked)clip.loopToEnd=true;else delete clip.loopToEnd;status='Unapplied changes.';}}/>Loop clip {i+1} to {timelineKind} end</label>
 <label>Clip {i+1} total plays <input disabled={clip.loopToEnd===true} type="number" min="1" max="10000" step="1" value={clip.repeatCount??1} oninput={event=>{const value=event.currentTarget.valueAsNumber;if(value===1)delete clip.repeatCount;else clip.repeatCount=value;status='Unapplied changes.';}}/></label>
 <label>Clip {i+1} channel preset
   <select value={clip.balanceEnvelope?.length || ![-1, 0, 1].includes(balance) ? '' : String(balance)}
     onchange={event=>applyChannelPreset(clip, Number(event.currentTarget.value))}>
     <option value="" disabled>Custom balance</option>
     <option value="-1">Left only</option>
     <option value="0">Centered</option>
     <option value="1">Right only</option>
   </select>
 </label>
 <label>Clip {i+1} stereo balance <input disabled={!!clip.balanceEnvelope?.length} type="number" min="-100" max="100" step="1" value={balance*100} oninput={event=>setClipBalance(clip,event.currentTarget.valueAsNumber/100)}/></label>
 <label>Clip {i+1} balance slider <input disabled={!!clip.balanceEnvelope?.length} type="range" min="-100" max="100" step="1" value={balance*100} aria-valuetext={`${Math.abs(balance*100)} percent ${balance<0?'left':balance>0?'right':'center'}`} oninput={event=>setClipBalance(clip,event.currentTarget.valueAsNumber/100)}/></label>
 <label>Clip {i+1} volume (%) <input type="number" min="0" max="1600" step="1" aria-invalid={invalidVolumes[clip.id]||undefined} value={invalidVolumes[clip.id]?volumeDrafts[clip.id]:Math.abs(clip.gain)*100} oninput={e=>volume(clip,e.currentTarget.valueAsNumber)}/></label>
 <label>Clip {i+1} volume slider <input type="range" min="0" max="1600" step="1" value={Math.abs(clip.gain)*100} aria-valuetext={`${Math.round(Math.abs(clip.gain)*100)} percent`} oninput={e=>volume(clip,e.currentTarget.valueAsNumber)}/></label>
 <button disabled={(clip.balanceEnvelope?.length??0)>=8||!audio||(clip.endSamples??audio.frames)<=clip.offsetSamples} onclick={()=>addBalancePoint(clip)}>Add clip {i+1} balance point</button>
 <button onclick={()=>balanceSweep(clip,-1)}>Fade clip {i+1} left to right</button>
 <button onclick={()=>balanceSweep(clip,1)}>Fade clip {i+1} right to left</button>
 <p>Channel presets replace animated balance in this draft. Channel fades create editable balance points across the trimmed source and restart on each repeat.</p>
 {#if audio&&clip.balanceEnvelope?.length}
 <AudioEnvelope mode="balance" points={clip.balanceEnvelope.map(point=>({sample:point.sample,gain:(point.balance+1)/2}))} span={(clip.endSamples??audio.frames)-clip.offsetSamples} clipNumber={i+1} disabled={locked}
  change={(index,sample,gain)=>{const point=clip.balanceEnvelope?.[index];if(point){point.sample=sample;if(gain!==(point.balance+1)/2)point.balance=Math.round((gain*2-1)*1000000)/1000000;status='Unapplied changes.';}}}/>
 {/if}
 {#each clip.balanceEnvelope??[] as point,j}
 <label>Clip {i+1} balance point {j+1} sample <input type="number" min="0" step="1" value={point.sample} oninput={event=>{point.sample=event.currentTarget.valueAsNumber;status='Unapplied changes.';}}/></label>
 <label>Clip {i+1} balance point {j+1} balance (%) <input type="number" min="-100" max="100" step="any" value={point.balance*100} oninput={event=>{point.balance=event.currentTarget.valueAsNumber/100;status='Unapplied changes.';}}/></label>
 <button onclick={()=>removeBalancePoint(clip,j)}>Remove clip {i+1} balance point {j+1}</button>
 {/each}
 <button disabled={(clip.volumeEnvelope?.length??0)>=8||!audio||(clip.endSamples??audio.frames)<=clip.offsetSamples} onclick={()=>addEnvelopePoint(clip)}>Add clip {i+1} envelope point</button>
 {#if audio}
 <AudioEnvelope points={clip.volumeEnvelope??[]} span={(clip.endSamples??audio.frames)-clip.offsetSamples} clipNumber={i+1} disabled={locked}
  add={sample=>addEnvelopePoint(clip,'volumeEnvelope',sample)}
  change={(index,sample,gain)=>{const point=clip.volumeEnvelope?.[index];if(point){point.sample=sample;point.gain=gain;status='Unapplied changes.';}}}/>
 {/if}
 {#each clip.volumeEnvelope??[] as point,j}
 <label>Clip {i+1} envelope point {j+1} sample <input type="number" min="0" step="1" value={point.sample} oninput={event=>{point.sample=event.currentTarget.valueAsNumber;status='Unapplied changes.';}}/></label>
 <label>Clip {i+1} envelope point {j+1} volume (%) <input type="number" min="0" max="100" step="any" value={point.gain*100} oninput={event=>{point.gain=event.currentTarget.valueAsNumber/100;status='Unapplied changes.';}}/></label>
 <button onclick={()=>removeEnvelopePoint(clip,j)}>Remove clip {i+1} envelope point {j+1}</button>
 {/each}
 {#if audio}
 <details>
   <summary>Left and right volume curves</summary>
   <p>Each curve multiplies its channel’s volume together with the clip’s volume, fades and balance.</p>
   {#each channelEnvelopes as { field, name, mode } (field)}
     {@const span = (clip.endSamples ?? audio.frames) - clip.offsetSamples}
     <fieldset>
       <legend>{name} channel</legend>
       <button disabled={(clip[field]?.length ?? 0) >= 8 || span <= 0} onclick={() => addEnvelopePoint(clip, field)}>
         Add clip {i + 1} {mode} point
       </button>
       <AudioEnvelope {mode} points={clip[field] ?? []} {span} clipNumber={i + 1} disabled={locked}
         add={sample => addEnvelopePoint(clip, field, sample)}
         change={(index, sample, gain) => {
           const point = clip[field]?.[index];
           if (point) { point.sample = sample; point.gain = gain; status = 'Unapplied changes.'; }
         }} />
       {#each clip[field] ?? [] as point, j}
         <label>Clip {i + 1} {mode} point {j + 1} sample
           <input type="number" min="0" step="1" value={point.sample}
             oninput={event => { point.sample = event.currentTarget.valueAsNumber; status = 'Unapplied changes.'; }} />
         </label>
         <label>Clip {i + 1} {mode} point {j + 1} (%)
           <input type="number" min="0" max="100" step="any" value={point.gain * 100}
             oninput={event => { point.gain = event.currentTarget.valueAsNumber / 100; status = 'Unapplied changes.'; }} />
         </label>
         <button onclick={() => removeEnvelopePoint(clip, j, field)}>Remove clip {i + 1} {mode} point {j + 1}</button>
       {/each}
     </fieldset>
   {/each}
 </details>
 {/if}
 <label>Clip {i+1} fade in samples <input type="number" min="0" step="1" value={clip.fadeInSamples??0} oninput={e=>clip.fadeInSamples=e.currentTarget.valueAsNumber}/></label>
 <label>Clip {i+1} fade out samples <input type="number" min="0" step="1" value={clip.fadeOutSamples??0} oninput={e=>clip.fadeOutSamples=e.currentTarget.valueAsNumber}/></label>
 <button onclick={()=>fadeAcross(clip,'fadeInSamples')}>Fade in across clip {i+1}</button>
 <button onclick={()=>fadeAcross(clip,'fadeOutSamples')}>Fade out across clip {i+1}</button>
 <p>Full-clip fades span the current source in/out points and restart each repeat. They set only the chosen fade; the opposite fade, envelopes and other effects remain and multiply together. Fade lengths remain editable and do not automatically follow later trim changes.</p>
 {#if audio}
 <label>Clip {i+1} fade in (seconds) <input type="number" min="0" max={Math.max(0,(clip.endSamples??audio.frames)-clip.offsetSamples)/audio.sampleRate} step="any" value={(clip.fadeInSamples??0)/audio.sampleRate} oninput={e=>fadeSeconds(clip,'fadeInSamples',e.currentTarget.valueAsNumber)}/></label>
 <label>Clip {i+1} fade out (seconds) <input type="number" min="0" max={Math.max(0,(clip.endSamples??audio.frames)-clip.offsetSamples)/audio.sampleRate} step="any" value={(clip.fadeOutSamples??0)/audio.sampleRate} oninput={e=>fadeSeconds(clip,'fadeOutSamples',e.currentTarget.valueAsNumber)}/></label>
 {/if}
 <button data-remove-audio-clip onclick={()=>remove(clip.id)}>Remove clip {i+1}</button>
 <button onclick={()=>clearEffects(clip)}>Clear clip {i+1} effects</button>
 <button disabled={clips.length>=10000||!canPlaceAt(clip.layerId,clip.startFrame)} onclick={()=>duplicate(clip)}>Duplicate clip {i+1}</button>
 </fieldset>
 <button data-audio-solo={clip.id} onclick={()=>previewDraft(clip.id)}>Preview clip {i+1} solo</button>
 <label><input type="checkbox" checked={soloSelection.has(clip.id)} onchange={event=>selectForPreview(clip.id,event.currentTarget.checked)}/>Select clip {i+1} for group preview</label>
{/each}
</div>
<div class="actions"><button data-audio-clip-add bind:this={addButton} disabled={!assets.length||clips.length>=10000||!canAddAtPlayhead} onclick={add}>Add audio clip</button><button bind:this={previewButton} disabled={!draftCanPreview} onclick={()=>previewDraft()}>Preview draft audio</button><button bind:this={groupButton} disabled={!soloSelection.size} onclick={()=>previewDraft(undefined,true)}>Preview selected clips</button><button disabled={!soloSelection.size} onclick={()=>soloSelection.clear()}>Clear group selection</button><button onclick={commit}>Apply audio clips</button></div>
<p role="status">{status}</p>{#if error}<p role="alert">{error}</p>{/if}
{/if}
<style>label{display:block;margin:8px 0}input,select{margin-left:8px}fieldset{margin:12px 0}.actions{display:flex;flex-wrap:wrap;gap:8px}p{max-width:580px}</style>
