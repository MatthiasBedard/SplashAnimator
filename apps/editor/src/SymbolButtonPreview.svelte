<script lang="ts">
  import PopupWindow from './PopupWindow.svelte';
  import { createButtonStateClock } from '../../../packages/animation/src/button-state-clock';
  import { onMount, untrack } from 'svelte';
  import { wrapDialogTab } from './dialog-focus';
  import type { ButtonSoundState, Project, SymbolDefinition } from '../../../packages/document/src';
  import { prepareButtonSoundPreview } from './button-sound-preview';
  import { expandSymbols, symbolInstance } from '../../../packages/geometry/src/symbols';
  import { hit } from '../../../packages/geometry/src';
  import { drawShape } from '../../../packages/stage/src';

  let {definition,assets,symbols,fps,close,loadButtonSound,validateSource=()=>{}}:{
    definition:SymbolDefinition;assets:Project['assets'];symbols:SymbolDefinition[];fps:number;close:()=>void;validateSource?:()=>void;
    loadButtonSound?: (path: string, signal: AbortSignal) => Promise<Uint8Array>;
  }=$props();
  let dialog = $state<HTMLDialogElement>(null!),canvas:HTMLCanvasElement;
  let inside=$state(false),pointer=$state<number|null>(null),keyboard=$state<string|null>(null),activations=$state(0);
  const pose=$derived(keyboard||(pointer!==null&&inside)?'Down':inside?'Over':'Up');
  const scale=$derived(Math.min(500/Math.max(1,definition.width),290/Math.max(1,definition.height)));
  const project=$derived({symbols:[...symbols.filter(s=>s.id!==definition.id),definition]});
  const frames=$derived(definition.buttonStates??{up:0,over:1,down:2,hit:3});
  let movieClock:ReturnType<typeof createButtonStateClock>|undefined;
  let failure=$state('');
  let alive=false,signature='';
  let audioJob: AbortController | undefined, audioContext: AudioContext | undefined;
  let audioPlayer: Awaited<ReturnType<typeof prepareButtonSoundPreview>> | undefined;
  let audioStatus = $state<'off' | 'loading' | 'ready'>('off'), audioError = $state('');
  let previousSoundState: ButtonSoundState = 'up';

  function releaseAudio() {
    audioJob?.abort(); audioJob = undefined;
    audioPlayer?.dispose(); audioPlayer = undefined;
    const context = audioContext;
    audioContext = undefined;
    if (context && context.state !== 'closed') void context.close().catch(() => {});
    audioStatus = 'off';
  }

  async function toggleAudio() {
    if (audioStatus !== 'off') { releaseAudio(); return; }
    const load = loadButtonSound, sounds = definition.buttonSounds;
    if (!load || !sounds) return;
    const current = new AbortController();
    audioJob = current;
    audioStatus = 'loading'; audioError = '';
    try {
      validateSource();
      const context = new AudioContext();
      audioContext = context;
      await context.resume();
      current.signal.throwIfAborted();
      if (context.state !== 'running') throw Error('Button sound playback could not start.');
      const prepared = await prepareButtonSoundPreview(context, Object.values(sounds), assets, load, current.signal);
      try { current.signal.throwIfAborted(); validateSource(); } catch (error) { prepared.dispose(); throw error; }
      audioPlayer = prepared;
      audioStatus = 'ready';
    } catch (error) {
      if (audioJob !== current) return;
      releaseAudio(); audioError = String(error);
    }
  }

  $effect(() => {
    const state = pose.toLowerCase() as ButtonSoundState;
    if (state === previousSoundState) return;
    previousSoundState = state;
    untrack(() => {
      const assetId = definition.buttonSounds?.[state];
      if (!assetId || !audioPlayer || !usable()) return;
      try { validateSource(); audioPlayer.play(assetId); }
      catch (error) { releaseAudio(); audioError = String(error); }
    });
  });
  function clearCanvas(){
    if(!canvas)return;
    const c=canvas.getContext('2d')!;c.setTransform(1,0,0,1,0,0);c.fillStyle='#fff';c.fillRect(0,0,540,330);
  }
  function reset(){
    previousSoundState = 'up';
    const captured=pointer;pointer=null;keyboard=null;inside=false;
    if(captured!==null&&canvas?.hasPointerCapture(captured))canvas.releasePointerCapture(captured);
  }
  function release(){
    reset();signature='';
  }
  function fail(cause:unknown){release();failure=String(cause);clearCanvas();}
  function dismiss(){releaseAudio();release();dialog.close();close();}
  function usable(){
    return alive;
  }
  function artwork(frame:number,movies?:Record<string,number>){
    return expandSymbols(project,[{...symbolInstance(definition,0,0),id:'preview',symbolPlayback:{mode:'single',firstFrame:frame}}],0,
      shape=>movies?.['root/'+shape.id+'/'+shape.symbolId]??0);
  }
  function paint(force=true){
    if(!canvas)return;
    try{
      const display=pose==='Down'?frames.down:pose==='Over'?frames.over:frames.up;
      const movies=movieClock?.sample(display,performance.now()/1000);
      const next=JSON.stringify([display,movies]);
      if(!force&&next===signature)return;
      signature=next;clearCanvas();const c=canvas.getContext('2d')!;c.translate(20,20);c.scale(scale,scale);
      for(const shape of artwork(display,movies))drawShape(c,shape,assets,paint);
    }catch(cause){fail(cause);}
  }
  function contains(e:PointerEvent){
    if(!usable())return false;
    const rect=canvas.getBoundingClientRect();if(!(rect.width>0&&rect.height>0))return false;
    const point={x:((e.clientX-rect.left)*540/rect.width-20)/scale,y:((e.clientY-rect.top)*330/rect.height-20)/scale};
    if(!Number.isFinite(point.x)||!Number.isFinite(point.y))return false;
    try{return artwork(frames.hit).some(shape=>hit(shape,point,0));}
    catch(cause){fail(cause);return false;}
  }
  function down(e:PointerEvent){
    if(!usable()||e.button!==0||pointer!==null||keyboard)return;
    inside=contains(e);if(!inside)return;
    e.preventDefault();canvas.focus();pointer=e.pointerId;canvas.setPointerCapture(e.pointerId);
  }
  function move(e:PointerEvent){if(!usable())return;if(pointer===null||pointer===e.pointerId)inside=contains(e);}
  function up(e:PointerEvent){
    if(pointer!==e.pointerId||!usable())return;
    inside=contains(e);if(!usable())return;
    if(inside)activations++;pointer=null;
    if(canvas.hasPointerCapture(e.pointerId))canvas.releasePointerCapture(e.pointerId);
  }
  function lost(e:PointerEvent){if(pointer===e.pointerId&&!canvas.hasPointerCapture(e.pointerId))reset();}
  function keydown(e:KeyboardEvent){
    if(!usable()||![' ','Enter'].includes(e.key))return;
    e.preventDefault();if(!e.repeat&&pointer===null&&!keyboard)keyboard=e.key;
  }
  function keyup(e:KeyboardEvent){
    if(keyboard!==e.key||!usable())return;
    e.preventDefault();keyboard=null;activations++;
  }
  $effect(()=>{paint();});
  onMount(()=>{
    alive=true;movieClock=createButtonStateClock(definition,project.symbols,fps);dialog.showModal();canvas.focus();
    let raf=0;
    const tick=()=>{paint(false);raf=requestAnimationFrame(tick);};tick();
    window.addEventListener('blur',reset);
    return()=>{alive=false;releaseAudio();release();window.removeEventListener('blur',reset);cancelAnimationFrame(raf);};
  });
</script>

<PopupWindow title={`Button state test: ${definition.name}`} close={dismiss} closeLabel="Close button test" class="popup-symbol-button-preview"
  bind:dialog
  aria-label="Button state test"
  onkeydown={wrapDialogTab}
  oncancel={(e) => {
    e.preventDefault();
    dismiss();
  }}
>
  <p>
    Frames {frames.up + 1} / {frames.over + 1} / {frames.down + 1} display Up / Over / Down. Frame {frames.hit +
      1} supplies invisible vector Hit geometry. Press and release inside to activate; dragging out cancels
    activation. Space or Enter activates the focused preview. Movies play independently. Changing the
    mapped display frame restarts its movies; states sharing a frame preserve continuity. Hit artwork
    stays frozen.
  </p>
  {#if failure}<p role="alert">{failure}</p>{/if}
  {#if definition.buttonSounds}
    <button onclick={toggleAudio} disabled={!loadButtonSound}>
      {audioStatus === 'loading' ? 'Cancel loading button sounds' : audioStatus === 'ready' ? 'Mute button sounds' : 'Enable button sounds'}
    </button>
    {#if !loadButtonSound}<p>Open a saved project to preview button sounds.</p>{/if}
    {#if audioError}<p role="alert">{audioError}</p>{/if}
  {/if}
  <canvas
    bind:this={canvas}
    width="540"
    height="330"
    role="button"
    tabindex="0"
    aria-label="Test symbol button"
    aria-pressed={pose === 'Down'}
    onpointerdown={down}
    onpointermove={move}
    onpointerup={up}
    onpointerleave={() => {
      inside = false;
    }}
    onpointercancel={reset}
    onlostpointercapture={lost}
    onblur={reset}
    onkeydown={keydown}
    onkeyup={keyup}
  ></canvas>
  <p aria-live="polite">State: {pose} · Activations: {activations}</p>
</PopupWindow>

<style>
  :global(.popup-symbol-button-preview) {
    width: 600px;
    max-width: 90vw;
  }
  canvas {
    display: block;
    width: 540px;
    max-width: 100%;
    touch-action: none;
  }
  canvas:focus-visible {
    outline: 2px solid #6366f1;
  }
</style>
