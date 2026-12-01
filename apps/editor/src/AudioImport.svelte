<script lang="ts">
 import {onDestroy,tick,untrack} from 'svelte';
 import {audioImportAccept} from '../../../packages/audio/src/import-formats';
 let {importFile,initialFile,timelineFrame,timelineLayerName,placementDisabled=false,initialPlaceOnTimeline=false}:{initialFile?:File;timelineFrame?:number;timelineLayerName?:string;placementDisabled?:boolean;initialPlaceOnTimeline?:boolean;importFile:(file:File,signal:AbortSignal,placeOnTimeline:boolean)=>Promise<void>}=$props();
 let placeOnTimeline=$state(untrack(()=>initialPlaceOnTimeline));
 let file=$state<File|undefined>(untrack(()=>initialFile)),running=$state(false),message=$state(''),error=$state('');
 let controller:AbortController|undefined,alive=true;
 let input:HTMLInputElement,importButton:HTMLButtonElement;
 let cancelButton=$state<HTMLButtonElement>();
 onDestroy(()=>{alive=false;controller?.abort();});
 async function run(){if(!file||running)return;const job=new AbortController();controller=job;running=true;error='';message='Preparing and saving audio…';
  const followsImport=document.activeElement===importButton;
  const dialog=importButton.closest('dialog');
  if(followsImport)void tick().then(()=>{
   const active=document.activeElement;
   if(alive&&controller===job&&(active===importButton||active===document.body||active===dialog))cancelButton?.focus();
  });
  const placed=placeOnTimeline&&timelineFrame!==undefined,at=timelineFrame;
  try{await importFile(file,job.signal,placed);message=placed?`Audio asset imported. Placed on the timeline at frame ${at!+1}.`:'Audio asset imported. Use Edit audio clips to place it on the timeline.';file=undefined;if(alive)input.value='';}
  catch(e){error=String(e);message='Import did not update the project.';}
  finally{
   const active=document.activeElement;
   const restore=followsImport&&(active===cancelButton||active===importButton||active===document.body||active===dialog);
   running=false;controller=undefined;
   if(restore){
    await tick();
    if(alive&&(document.activeElement===active||document.activeElement===document.body||document.activeElement===dialog))
     (file?importButton:input).focus();
   }
  }
 }
</script>
<p>Choose a mono or stereo WAV (unsigned 8-bit, 16-bit, packed 24-bit or 32-bit integer PCM, or normalized 32-bit or 64-bit float, or G.711 A-law/μ-law; extensible headers for 16/24/32-bit PCM and 32/64-bit float), AIFF or uncompressed AIFF-C NONE (signed 8-bit, 16-bit, 24-bit or 32-bit integer PCM), AIFF-C sowt (little-endian 16-bit PCM), fl32 and fl64 (normalized 32-bit and 64-bit float), or G.711 A-law/μ-law, MP3, FLAC, or Ogg Opus/Vorbis file, up to 64 MiB. 8-bit PCM WAV, G.711 WAV, extensible WAV, AIFF, MP3, FLAC, Opus and Vorbis are converted to 16-bit WAV in the project folder. 8-bit PCM WAV and AIFF conversion preserves the original sample values and adds no detail. 32-bit integer WAV and AIFF are rounded to PCM16 without dither. Floating-point WAV and AIFF-C imports are converted to PCM16 without dither; samples must be finite and within -1 to 1. Lower over-range source levels before import. 24-bit WAV and AIFF samples are rounded to 16-bit without dither; the original file is unchanged. Extensible WAV supports mono center, stereo left/right or unspecified channel layouts. Integer PCM may use fewer valid bits than its 16-, 24- or 32-bit container when samples are left-aligned with zero padding. FLAC supports native .flac mono/stereo 8/16/24-bit streams with a known sample count; complete frame validation precedes decode, then import converts to 48000 Hz PCM16. Ogg FLAC and changing stream properties are unsupported. Other compressed AIFF-C formats and other speaker layouts are not supported.</p>
<p>AIFF-C in24 and in32 import signed big-endian PCM at the source rate and round to 16-bit WAV without dither.</p>
<p>AIFF-C raw imports unsigned 8-bit PCM at the source rate and preserves the original sample values in 16-bit WAV.</p>
<p>Apple IMA4-compressed AIFF-C (ima4) imports mono or stereo at the source rate and decodes to PCM16 WAV.</p>
<p>Sun AU files (.au or .snd) support signed 8-, 16-, 24-, or 32-bit PCM, normalized 32- or 64-bit float, and G.711 A-law or μ-law. Import keeps the sample rate and converts to PCM16 WAV.</p>
<label>Audio file <input bind:this={input} type="file" accept={audioImportAccept} disabled={running} onchange={e=>{file=e.currentTarget.files?.[0];message='';error='';}} /></label>
{#if file}<p>Selected: {file.name}</p>{/if}
{#if timelineFrame!==undefined}<label><input type="checkbox" bind:checked={placeOnTimeline} disabled={running||placementDisabled}/> Place on timeline at frame {timelineFrame+1}</label><p>{placementDisabled?'Choose an unlocked layer to place imported audio. Library-only import is still available.':`Timeline layer: ${timelineLayerName}. The clip will follow this layer during frame edits.`}</p>{/if}
<button data-import-audio bind:this={importButton} disabled={!file||running} onclick={run}>Import audio asset</button>
{#if running}<button bind:this={cancelButton} onclick={()=>controller?.abort()}>Cancel audio import</button>{/if}
<p role="status">{message}</p>{#if error}<p role="alert">{error}</p>{/if}
<style>p{max-width:580px}label{display:block;margin:12px 0}button{margin-right:8px}</style>
