<script module lang="ts">
 export type AudioBatchPlacement = 'library' | 'layer' | 'separate-layers';
</script>

<script lang="ts">
 import {onDestroy,tick,untrack} from 'svelte';
 import {MAX_AUDIO_FILE_BYTES} from '../../../packages/document/src/audio-limits';
 import {audioImportAccept,audioImportFormat,isSoundDesignerSidecar} from '../../../packages/audio/src/import-formats';
 import type {AudioAsset} from '../../../packages/document/src';
 let {importFile,importBatch,onImported,initialFiles,timelineFrame,timelineLayerName,placementDisabled=false,initialPlaceOnTimeline=false,replacement}:{
  initialFiles?:readonly File[];timelineFrame?:number;timelineLayerName?:string;placementDisabled?:boolean;initialPlaceOnTimeline?:boolean;
  importFile:(file:File,signal:AbortSignal,placeOnTimeline:boolean)=>Promise<void>;
  importBatch?:(files:File[],signal:AbortSignal,placement:AudioBatchPlacement)=>Promise<void>;
  onImported:(message:string)=>void;
  replacement?:AudioAsset;
 }=$props();
 let placeOnTimeline=$state(untrack(()=>initialPlaceOnTimeline));
 let separateLayers=$state(false);
 let files=$state.raw<File[]>(untrack(()=>[...(initialFiles??[])])),running=$state(false),message=$state(''),error=$state('');
 let resourceFork=$state.raw<File>();
 const selectedSounds=$derived(files.filter(file=>!isSoundDesignerSidecar(file.name)));
 const limitMiB=MAX_AUDIO_FILE_BYTES/(1024*1024);
 const showResourceFork=$derived(files.length===1&&selectedSounds.length===1&&audioImportFormat(files[0].name)==='sd2');
 const showSeparateLayers=$derived(!!importBatch&&selectedSounds.length>1&&placeOnTimeline&&!placementDisabled);
 let controller:AbortController|undefined,alive=true;
 let input:HTMLInputElement,importButton:HTMLButtonElement;
 let cancelButton=$state<HTMLButtonElement>();
 onDestroy(()=>{alive=false;controller?.abort();});
 async function run(){if(!files.length||running)return;const submitted=files;const job=new AbortController();controller=job;running=true;error='';message='Preparing and saving audio…';
  const followsImport=document.activeElement===importButton;
  const dialog=importButton.closest('dialog');
  if(followsImport)void tick().then(()=>{
   const active=document.activeElement;
   if(alive&&controller===job&&(active===importButton||active===document.body||active===dialog))cancelButton?.focus();
  });
  const placed=placeOnTimeline&&timelineFrame!==undefined,at=timelineFrame;
  let imported=false;
  try{
   const selected=submitted.length!==selectedSounds.length
     ? await (await import('../../../packages/audio/src/sound-designer')).pairSelectedSoundDesignerForks(submitted,job.signal)
     : submitted;
   if(selected.length>1){
    if(!importBatch)throw Error('Choose one audio file for this import.');
    const placement:AudioBatchPlacement=placed?(showSeparateLayers&&separateLayers?'separate-layers':'layer'):'library';
    await importBatch(selected,job.signal,placement);
    const where=placement==='separate-layers'?'on separate layers':'on the timeline';
    message=`${selected.length} audio assets imported.${placed ? ` Placed ${where} at frame ${at!+1}.` : ''}`;
   }else{
    let source=selected[0];
    if(showResourceFork&&resourceFork){
      const companion=resourceFork;
      const {pairSoundDesignerForks}=await import('../../../packages/audio/src/sound-designer');
      source=await pairSoundDesignerForks(source,companion,job.signal);
    }
    await importFile(source,job.signal,placed);
    message=replacement?'Library sound replaced.':placed?`Audio asset imported. Placed on the timeline at frame ${at!+1}.`:'Audio asset imported. Use Edit audio clips to place it on the timeline.';
   }
   imported=!replacement;
   if(!imported){files=[];resourceFork=undefined;if(alive)input.value='';}
  }
  catch(e){error=String(e);message=replacement?'Replacement did not update the project.':'Import did not update the project.';}
  finally{
   const active=document.activeElement;
   const restore=followsImport&&(active===cancelButton||active===importButton||active===document.body||active===dialog);
   running=false;controller=undefined;
   if(restore&&!imported){
    await tick();
    if(alive&&(document.activeElement===active||document.activeElement===document.body||document.activeElement===dialog))
     (files.length?importButton:input).focus();
   }
  }
  if(imported&&alive&&!job.signal.aborted)onImported(message);
 }
</script>
<p>{importBatch?`Choose audio files up to ${limitMiB} MiB each. A batch can store up to ${limitMiB} MiB of PCM16 WAV data.`:
  `Choose an audio file up to ${limitMiB} MiB. The project stores a PCM16 WAV copy.`}</p>
{#if replacement}
 <p>Replace <strong>{replacement.name}</strong> with mono or stereo audio. Splash keeps the sound’s {replacement.sampleRate.toLocaleString('en-US')} Hz {replacement.channels===1?'mono':'stereo'} format. {replacement.channels===1?'Stereo channels are averaged into mono.':'Mono audio is copied to both stereo channels.'} Clips without an out point follow the new end. Existing trims and effects must fit.</p>
{/if}
<label>Audio file <input bind:this={input} type="file" accept={audioImportAccept} multiple={!!importBatch} disabled={running}
 onchange={event=>{files=Array.from(event.currentTarget.files??[]);resourceFork=undefined;message='';error='';}} /></label>
{#if selectedSounds.length===1}<p>Selected: {selectedSounds[0].name}</p>
{:else if selectedSounds.length>1}<p>{selectedSounds.length} audio files selected</p>{/if}
{#if showResourceFork}
 {#key files[0]}
  <label>Resource fork companion (optional) <input type="file" disabled={running}
   onchange={event=>{resourceFork=event.currentTarget.files?.[0];message='';error='';}} /></label>
 {/key}
{/if}
{#if timelineFrame!==undefined}
 <label><input type="checkbox" bind:checked={placeOnTimeline} disabled={running||placementDisabled}/> Place on timeline at frame {timelineFrame+1}</label>
 {#if showSeparateLayers}<label><input type="checkbox" bind:checked={separateLayers} disabled={running}/> Place each sound on a separate layer</label>{/if}
 {#if placementDisabled}
  <p>Choose a keyframe on an unlocked layer to place imported audio on the timeline.</p>
 {:else if showSeparateLayers&&separateLayers}
  <p>Timeline layer: {timelineLayerName}. New sound layers will start at this frame.</p>
 {:else}
  <p>Timeline layer: {timelineLayerName}. {selectedSounds.length > 1 ? 'The first sound uses this layer. Each additional sound gets a new layer.' : 'The clip will follow this layer during frame edits.'}</p>
 {/if}
{/if}
<div class="import-actions">
 <button type="button" class="primary-button" data-import-audio bind:this={importButton} disabled={!files.length||running} onclick={run}>{replacement?'Replace sound':selectedSounds.length>1?'Import audio assets':'Import audio asset'}</button>
 {#if running}<button type="button" bind:this={cancelButton} onclick={()=>controller?.abort()}>{replacement?'Cancel replacement':'Cancel audio import'}</button>{/if}
</div>
<p role="status">{message}</p>{#if error}<p role="alert">{error}</p>{/if}
<details>
 <summary>Supported audio formats</summary>
 <ul>
  <li><strong>WAV</strong> supports unsigned 8-bit PCM, signed 16-, 24- and 32-bit PCM, normalized 32- and 64-bit float, and G.711 A-law or μ-law.</li>
  <li><strong>RF64 WAV</strong> supports the same mono and stereo encodings as standard WAV within the {limitMiB} MiB import limit.</li>
  <li><strong>BW64 WAV</strong> (.wav or .bw64) imports mono and stereo integer PCM within the same limit. Audio Definition Model metadata is skipped.</li>
  <li><strong>Big-endian WAV (RIFX)</strong> supports unsigned 8-bit PCM and signed 16-, 24- and 32-bit PCM at the source rate.</li>
  <li><strong>Extensible WAV</strong> supports 16-, 24- and 32-bit PCM and 32- and 64-bit float, with mono center, stereo left/right or unspecified layout. Integer PCM in these and the supported speaker layouts below can use fewer valid bits when samples are left-aligned with zero padding.</li>
  <li><strong>3.0 WAV</strong> with front left/right and a front or back center speaker mask and signed PCM16, PCM24, or PCM32 imports as stereo. The center feeds both channels.</li>
  <li><strong>4.0 WAV</strong> with front left/right and both front and back center speakers imports as stereo with signed PCM16, PCM24, or PCM32. The centers feed both channels.</li>
  <li><strong>3.1 and 4.1 WAV</strong> import as stereo with signed PCM16, PCM24, or PCM32. The center speakers feed both channels, and the low-frequency effects channel is omitted.</li>
  <li><strong>2.1 WAV</strong> with signed PCM16, PCM24, or PCM32 retains the front left and right channels and omits the low-frequency effects channel.</li>
  <li><strong>Quadraphonic WAV</strong> with back or side speakers and signed PCM16, PCM24, or PCM32 imports as stereo. Each surround speaker feeds its corresponding side.</li>
  <li><strong>5.0 WAV</strong> with a standard back- or side-surround mask and signed PCM16, PCM24, or PCM32 imports as stereo. The center feeds both channels and the surrounds feed their corresponding sides.</li>
  <li><strong>5.1 WAV</strong> with a standard back- or side-surround mask and signed PCM16, PCM24, or PCM32 imports as stereo. The center feeds both channels, the surrounds feed their corresponding sides, and the low-frequency effects channel is omitted.</li>
  <li><strong>5.1.2 WAV</strong> with front height speakers and back or side surrounds imports as stereo. The height and surround speakers feed their corresponding sides, and the low-frequency effects channel is omitted.</li>
  <li><strong>5.1.4 WAV</strong> with front and rear height speakers and back or side surrounds imports as stereo. The height and surround speakers feed their corresponding sides, and the low-frequency effects channel is omitted.</li>
  <li><strong>6.0 WAV</strong> imports as stereo with a 6.0, 6.0 (front), or hexagonal speaker layout. Center speakers feed both channels. Each left or right speaker feeds its own side.</li>
  <li><strong>6.1 WAV</strong> with a standard back- or side-surround mask and signed PCM16, PCM24, or PCM32 imports as stereo. The front and back centers feed both channels, and the low-frequency effects channel is omitted.</li>
  <li><strong>7.0 WAV</strong> with standard back and side surrounds or front-wide and side surrounds imports as stereo. The front center feeds both channels, and each speaker pair feeds its corresponding sides.</li>
  <li><strong>7.1 WAV</strong> with the standard back-and-side surround mask or a wide mask with back or side surrounds imports as stereo. Each speaker pair feeds its corresponding sides, and the low-frequency effects channel is omitted.</li>
  <li><strong>7.1.2 and 7.1.4 WAV</strong> files import as stereo. The front and rear height speakers and surround speakers feed their corresponding sides, and the low-frequency effects channel is omitted.</li>
  <li><strong>Multichannel float WAV</strong> with a supported speaker mask imports as stereo. Float32 and float64 samples must be finite and within −1 to 1.</li>
  <li><strong>AIFF and AIFF-C</strong> support signed 1–32-bit PCM in AIFF and AIFF-C <code>NONE</code>, including left-aligned samples, and signed PCM8/16/24/32 <code>twos</code>. AIFF-C also supports unsigned 8-bit <code>raw</code>, signed little-endian 1–32-bit PCM <code>sowt</code>, little-endian PCM24 <code>42n1</code> and PCM32 <code>23ni</code>, big-endian PCM24 <code>in24</code> and PCM32 <code>in32</code>, normalized floats <code>fl32</code>/<code>FL32</code> and <code>fl64</code>/<code>FL64</code>, Apple IMA4, <code>ADP4</code>, <code>SDX2</code>, <code>CBD2</code>, and G.711 A-law or μ-law.</li>
  <li><strong>Surround AIFF and AIFF-C</strong> accept Apple quadraphonic, pentagonal, hexagonal, octagonal and cube layouts. They also accept MPEG 3.0 and 4.0 A/B, MPEG 5.0 and 5.1 A–D, MPEG 6.1 A, and MPEG 7.1 A–C channel tags, along with ITU rear center and DVD 2.1, 3.1 and 4.1. Core Audio AAC speaker tags include 6.0, 6.1, 7.0, 7.1 B/C and octagonal. Core Audio WAVE speaker tags include 4.0, 5.0, 5.1, 6.1 and 7.1. Atmos speaker tags for PCM beds include 5.1.2, 5.1.4, 7.1.2 and 7.1.4. Supported speaker bitmaps also include 5.1.4 and 7.1.4. Individual speaker labels can specify the same bitmap layouts in any channel order. Signed PCM, unsigned 8-bit <code>raw</code>, normalized AIFF-C float32/64 and G.711 A-law/μ-law are converted to stereo at the source rate. The low-frequency effects channel is omitted.</li>
  <li><strong>Sun AU</strong> (.au or .snd), including DEC variants, supports big- and little-endian files with signed 8-, 16-, 24- and 32-bit PCM, normalized 32- and 64-bit float, or G.711 A-law or μ-law.</li>
  <li><strong>Sound Designer II</strong> (.sd2 or .sd2.bin) imports mono or stereo PCM at its original sample rate from AppleSingle v1/v2 or MacBinary I/II/III files. For a split recording, select the audio data file and its raw resource fork or AppleDouble companion. Select or drop <code>filename.sd2</code> and <code>._filename.sd2</code> together to pair them automatically.</li>
  <li><strong>MP3, Ogg Opus/Vorbis and FLAC</strong> convert to 48 kHz. Ogg Opus, Vorbis and FLAC support sequential mono and stereo links. If a link is stereo, the import copies any mono links to both channels. FLAC supports native files and Ogg FLAC (.ogg, .oga or .flac) with 8-, 16- or 24-bit samples, including recordings without a declared sample count.</li>
 </ul>
 <p>Decoded audio must also fit within the project’s audio capacity. Floating-point samples must be finite and within −1 to 1. Higher-precision PCM and floating-point samples round to PCM16 without dither. AIFF and Sun AU retain their source rates.</p>
</details>
<style>
 p { max-width: 580px; }
 label { display: block; margin: 12px 0; }
 .import-actions { display: flex; flex-wrap: wrap; gap: 8px; }
 .import-actions button { min-height: 32px; padding: 5px 12px; }
 .import-actions .primary-button { width: auto; margin: 0; }
</style>
