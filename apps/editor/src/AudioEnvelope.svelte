<script lang="ts">
 import { tick } from 'svelte';
 import { MAX_AUDIO_ENVELOPE_POINTS } from '../../../packages/document/src/audio-limits';
 type Point={sample:number;gain:number};
 let {points,span,clipNumber,disabled=false,mode='volume',add,change}:{points:Point[];span:number;clipNumber:number;disabled?:boolean;mode?:'volume'|'balance'|'left volume'|'right volume';add?:(sample:number)=>number|undefined;change:(index:number,sample:number,gain:number)=>void}=$props();
 const balanced=$derived(mode==='balance');
 const maxPoints=$derived(balanced?8:MAX_AUDIO_ENVELOPE_POINTS);
 const percent=(gain:number)=>Math.round((balanced?gain*2-1:gain)*100);
 let plot=$state<HTMLDivElement>();
 let drag:{pointer:number;index:number;x:number;y:number;sample:number;gain:number}|undefined;
 const valid=$derived(Number.isSafeInteger(span)&&span>0&&points.length<=maxPoints&&points.every((p,i)=>Number.isSafeInteger(p.sample)&&p.sample>=0&&p.sample<span&&(!i||p.sample>points[i-1].sample)&&Number.isFinite(p.gain)&&p.gain>=0&&p.gain<=1));
 const extent=$derived(Math.max(1,span-1));
 const line=$derived(valid?(points.length?`M0,${100-points[0].gain*100} `+points.map(p=>`L${p.sample/extent*1000},${100-p.gain*100}`).join(' ')+` L1000,${100-points[points.length-1].gain*100}`:'M0,0 L1000,0'):'');
 const canAdd = $derived(!!add && !disabled && valid && points.length < Math.min(maxPoints, span));
 async function addOnCurve(event: MouseEvent) {
  if (!canAdd || !plot || drag) return;
  const bounds = plot.getBoundingClientRect();
  if (!bounds.width) return;
  const sample = Math.max(0, Math.min(span - 1, Math.round((event.clientX - bounds.left) / bounds.width * (span - 1))));
  const index = add?.(sample);
  if (index === undefined) return;
  await tick();
  plot?.querySelectorAll<HTMLButtonElement>('.handle')[index]?.focus();
 }
 function update(index:number,sample:number,gain:number){
  if(disabled||!valid||!points[index]||!Number.isFinite(sample)||!Number.isFinite(gain))return;
  const min=index?points[index-1].sample+1:0,max=index+1<points.length?points[index+1].sample-1:span-1;
  const nextSample=Math.max(min,Math.min(max,Math.round(sample))),nextGain=Math.max(0,Math.min(1,gain));
  if(nextSample!==points[index].sample||nextGain!==points[index].gain)change(index,nextSample,nextGain);
 }
 function move(event:PointerEvent){
  if(!drag||event.pointerId!==drag.pointer||disabled||!plot)return;
  const bounds=plot.getBoundingClientRect();if(!bounds.width||!bounds.height)return;
  const scale=balanced?200:100;
  const dx=event.clientX-bounds.left-drag.x,dy=event.clientY-bounds.top-drag.y;
  const sample=drag.sample+dx/bounds.width*extent;
  const gain=dy===0?drag.gain:Math.round((drag.gain-dy/bounds.height)*scale)/scale;
  update(drag.index,sample,gain);
 }
 function start(event:PointerEvent,index:number){
  if(disabled||!valid||!plot||event.button!==0||!event.isPrimary||drag)return;
  const target=event.currentTarget as HTMLButtonElement;
  const bounds=plot.getBoundingClientRect(),point=points[index];
  target.focus({preventScroll:true});target.setPointerCapture(event.pointerId);
  drag={pointer:event.pointerId,index,x:event.clientX-bounds.left,y:event.clientY-bounds.top,sample:point.sample,gain:point.gain};
  event.preventDefault();
 }
 function end(event:PointerEvent){
  if(drag?.pointer!==event.pointerId)return;
  if(event.type==='pointerup')move(event);
  drag=undefined;
 }
 function key(event:KeyboardEvent,index:number){
  const point=points[index];if(!point||disabled||!valid)return;
  const step=event.shiftKey?10:1;
  const scale=balanced?200:100;
  if(event.key==='ArrowLeft')update(index,point.sample-step,point.gain);
  else if(event.key==='ArrowRight')update(index,point.sample+step,point.gain);
  else if(event.key==='ArrowUp')update(index,point.sample,Math.round((point.gain+step/scale)*1000000)/1000000);
  else if(event.key==='ArrowDown')update(index,point.sample,Math.round((point.gain-step/scale)*1000000)/1000000);
  else return;
  event.preventDefault();event.stopPropagation();
 }
</script>
<div class="envelope" role="group" aria-label={`Clip ${clipNumber} ${mode} envelope graph`}>
 <p>{balanced?'Drag points to change timing and stereo balance.':'Drag points to change timing and volume.'} {#if canAdd}Click the curve to add a point.{/if} Use the arrow keys for fine adjustments.</p>
 {#if !valid}<p role="status">Correct the envelope points or source trim in the numeric controls to edit the graph.</p>{:else}
 <div class="labels"><span>{balanced?'Right · 100%':'100%'}</span><span>Trimmed source · samples 0–{span-1}</span></div>
 <div class="frame">
  <div class="plot" bind:this={plot}>
   <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
    <path class="grid" d="M0,0 H1000 M0,50 H1000 M0,100 H1000"/>
    <path class="curve" d={line}/>
    {#if canAdd}<path class="curve-target" d={line} role="presentation" onclick={addOnCurve}/>{/if}
   </svg>
   {#each points as point,index}
    <button type="button" {disabled} class="handle" style:left={`${point.sample/extent*100}%`} style:top={`${100-point.gain*100}%`}
     aria-label={`Clip ${clipNumber} ${mode==='volume'?'':mode+' '}envelope point ${index+1} graph handle, sample ${point.sample}, ${mode} ${percent(point.gain)} percent`}
     title={`Point ${index+1}: sample ${point.sample}, ${percent(point.gain)}%`}
     onpointerdown={event=>start(event,index)} onpointermove={move} onpointerup={end} onpointercancel={end} onlostpointercapture={end} onkeydown={event=>key(event,index)}>{index+1}</button>
   {/each}
  </div>
 </div>
 <div class="labels"><span>{balanced?'Left · -100%':'0%'}</span><span>{points.length?'Levels hold before the first and after the last point.':balanced?'Add a balance point to move sound between channels.':'Add an envelope point to shape the volume.'}</span></div>
 {/if}
</div>
<style>
 .envelope{margin:8px 0;min-width:0}
 p{font-size:.85rem}
 .frame{padding:16px;border:1px solid var(--border,#888);border-radius:4px;background:var(--panel-bg,#20242b)}
 .plot{position:relative;height:128px}
 svg{display:block;width:100%;height:100%;overflow:visible}
 path{fill:none;vector-effect:non-scaling-stroke}
 .grid{stroke:#888;stroke-width:1;stroke-dasharray:3 3}
 .curve{stroke:#70c8ff;stroke-width:2}
 .curve-target{stroke:transparent;stroke-width:12;pointer-events:stroke;cursor:crosshair}
 .handle{position:absolute;transform:translate(-50%,-50%);width:24px;height:24px;min-width:24px;padding:0;margin:0;border:2px solid #163e62;border-radius:50%;color:#102030;background:#a4ddff;font-size:12px;cursor:move;touch-action:none;user-select:none}
 .handle:focus-visible{outline:3px solid #ffd45b;outline-offset:2px}
 .handle:disabled{cursor:default;opacity:.6}
 .labels{display:flex;justify-content:space-between;gap:12px;font-size:.8rem;margin:4px 0}
</style>
