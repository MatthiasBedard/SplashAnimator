<script lang="ts">
  import PopupWindow from './PopupWindow.svelte';
 import {onDestroy,untrack} from 'svelte';
 import {focusDialogFooter,wrapDialogTab} from './dialog-focus';
 let {assets,automatic=false,save=false,format='webm',summary,encoding,cancellable=true,message,failure,start,cancel,close}:{assets:{path:string;name:string}[];automatic?:boolean;save?:boolean;format?:'webm'|'mp4';summary:string;encoding:boolean;cancellable?:boolean;message:string;failure:string;start:(files:Map<string,File>,rejectClipping:boolean)=>Promise<void>;cancel:()=>void;close:()=>void}=$props();
 const action=$derived(`${save?'Save':'Export'} ${format==='mp4'?'MP4':'WebM'} with`);
 let files=$state<Record<string,File>>({});
 let rejectClipping=$state(false);
 const ready=$derived(assets.every(a=>automatic||files[a.path]));
 let dialog=$state<HTMLDialogElement>();
 const release=untrack(()=>close);onDestroy(()=>release());
 $effect(()=>{if(encoding&&!cancellable)void focusDialogFooter(dialog);});
 async function run(){
  const job=start(new Map(Object.entries(files)),rejectClipping);
  void focusDialogFooter(dialog);
  try{await job;}finally{await focusDialogFooter(dialog);}
 }
</script>
 <PopupWindow title={`${action} project audio`} close={close} class="panel popup-video-audio-export" bind:dialog focus="header button" aria-label={`${action} project audio`}
  onkeydown={wrapDialogTab} oncancel={event=>{event.preventDefault();close();}}>
  <p>{summary}</p>
  <p>{automatic?'Saved project WAVs will be loaded. Choose a file to override one for this output.':'Choose each referenced WAV for this output. Files stay separate from project artwork and are checked against saved audio metadata.'}</p>
  {#each assets as asset}<label>{asset.name}<small>{asset.path}</small><input type="file" accept=".wav,audio/wav" aria-label={`WAV for ${asset.path}`} disabled={encoding} onchange={e=>{const file=e.currentTarget.files?.[0];if(file)files[asset.path]=file;else delete files[asset.path];}} /></label>{/each}
  <label class="clipping-option"><input type="checkbox" bind:checked={rejectClipping} disabled={encoding} /> Stop export if the mix clips</label>
  {#if failure}<p role="alert">{failure}</p>{:else}<p role="status">{message}</p>{/if}
  <footer>{#if encoding}{#if cancellable}<button onclick={cancel}>{save?'Cancel audio-video save':'Cancel audio-video encoding'}</button>{:else}<span>Finishing file. Saving continues if you close this dialog.</span>{/if}{:else}<button disabled={!ready} onclick={run}>{action} audio</button>{/if}</footer>
 </PopupWindow>
<style>
 :global(.popup-video-audio-export::backdrop){background:#0009}
 .clipping-option{display:flex;align-items:center;gap:6px}
 :global(.popup-video-audio-export){position:fixed;inset:0;box-sizing:border-box;background:#25272d;color:#eee;border:1px solid #60636d;border-radius:8px;padding:20px;width:min(642px,calc(100vw - 32px));max-height:85vh;overflow:auto}p{font-size:13px;line-height:1.5}label{display:block;margin:14px 0;font-size:13px}small{display:block;color:#b9bdc8;margin:4px 0}input{display:block;max-width:100%}footer{display:flex;justify-content:flex-end;margin-top:16px}button{background:#393c46;color:#fff;border:1px solid #777c8b;border-radius:4px;padding:7px 12px;cursor:pointer}button:disabled{opacity:.5;cursor:default}[role=alert]{color:#ffb8aa}
</style>
