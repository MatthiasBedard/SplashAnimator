<script lang="ts">
  import type { Snippet } from 'svelte';

  let {
    title='Frame Picker',
    children,
    close,
    detach,
  }: {
    title?:string;
    children: Snippet;
    close: () => void;
    /** Desktop only: the title bar was dropped outside the app, at these screen coordinates. */
    detach?: (place: { x: number; y: number; width: number; height: number }) => void;
  } = $props();
  const topInset = 32;
  let surface: HTMLElement;
  let viewportWidth = $state(0), viewportHeight = $state(0);
  let position = $state<{ x: number; y: number }>();
  let outside = $state(false);
  let drag: { pointer: number; x: number; y: number } | undefined;

  function move(x: number, y: number) {
    position = {
      x: Math.max(0, Math.min(x, window.innerWidth - surface.offsetWidth)),
      y: Math.max(topInset, Math.min(y, window.innerHeight - surface.offsetHeight)),
    };
  }
  const beyond = (event: PointerEvent) =>
    event.clientX < 0 || event.clientY < 0 || event.clientX > window.innerWidth || event.clientY > window.innerHeight;

  function start(event: PointerEvent) {
    if (event.button !== 0 || drag || (event.target as HTMLElement).closest('button:not(.titlebar)')) return;
    const rect = surface.getBoundingClientRect();
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    drag = { pointer: event.pointerId, x: event.clientX - rect.left, y: event.clientY - rect.top };
  }
  function follow(event: PointerEvent) {
    if (drag?.pointer !== event.pointerId) return;
    outside = !!detach && beyond(event);
    move(event.clientX - drag.x, event.clientY - drag.y);
  }
  function finish(event: PointerEvent) {
    if (drag?.pointer !== event.pointerId) return;
    const grab = drag;
    drag = undefined;
    const leave = outside && event.type === 'pointerup';
    outside = false;
    if (leave && detach)
      detach({ x: event.screenX - grab.x, y: event.screenY - grab.y, width: surface.offsetWidth, height: surface.offsetHeight });
  }

  const offsets: Partial<Record<string, [number, number]>> = { ArrowLeft: [-16, 0], ArrowRight: [16, 0], ArrowUp: [0, -16], ArrowDown: [0, 16] };
  function nudge(event: KeyboardEvent) {
    const offset = offsets[event.key];
    if (!offset) return;
    event.preventDefault();
    const rect = surface.getBoundingClientRect();
    move(rect.left + offset[0], rect.top + offset[1]);
  }

  $effect(() => {
    if (viewportWidth && viewportHeight && position && surface) {
      const x = Math.min(position.x, Math.max(0, viewportWidth - surface.offsetWidth));
      const y = Math.min(position.y, Math.max(topInset, viewportHeight - surface.offsetHeight));
      if (x !== position.x || y !== position.y) position = { x, y };
    }
  });
</script>

<svelte:window bind:innerWidth={viewportWidth} bind:innerHeight={viewportHeight} />

<div role="dialog" aria-label={title} class="frame-picker-surface" class:preview-window={title!=='Frame Picker'} class:observer={title==='3D Preview'} class:outside data-frame-picker bind:this={surface}
  style:--top-inset={topInset + 'px'} style:left={position ? position.x + 'px' : undefined} style:top={position ? position.y + 'px' : undefined}>
  <div class="window-header">
    <button type="button" class="titlebar" aria-label={'Move '+title}
      title={detach ? 'Drag to move, or drag outside the app to open it in its own window' : 'Drag or use arrow keys to move'}
      onpointerdown={start} onpointermove={follow} onpointerup={finish} onpointercancel={finish} onlostpointercapture={finish} onkeydown={nudge}>
      {title}{#if outside}<span class="hint"> · release to open in its own window</span>{/if}
    </button>
    {#if detach}
      <button type="button" class="window-button" aria-label="Open in its own window" title="Open in its own window"
        onclick={() => { const rect = surface.getBoundingClientRect(); detach({ x: window.screenX + rect.left, y: window.screenY + rect.top, width: rect.width, height: rect.height }); }}>⧉</button>
    {/if}
    <button type="button" class="window-button" aria-label={'Close '+title} title={'Close '+title} onclick={close}>×</button>
  </div>
  <div class="content">{@render children()}</div>
</div>

<style>
  .frame-picker-surface {
    position: fixed;
    z-index: 9; /* Above stage and timeline resize handles, like the floating Script Editor. */
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    left: max(8px, calc(100dvw - 460px));
    top: max(var(--top-inset), calc((100dvh - 520px) / 2));
    width: min(420px, calc(100dvw - 16px));
    height: min(520px, calc(100dvh - 84px));
    min-width: min(240px, 100dvw);
    min-height: min(200px, calc(100dvh - var(--top-inset)));
    max-width: 100dvw;
    max-height: calc(100dvh - var(--top-inset));
    overflow: hidden;
    resize: both;
    background: var(--script-panel-background, #252830);
    border: 1px solid var(--script-panel-border, #626979);
    border-radius: 6px;
    box-shadow: 0 12px 40px #0009;
  }
  .frame-picker-surface.preview-window { width:min(500px,95vw);height:min(360px,85vh); }
  .frame-picker-surface.preview-window { left: max(8px, calc(100dvw - 512px)); }
  .frame-picker-surface.observer { left: 8px; }
  .frame-picker-surface:focus-within { z-index:10; }
  .frame-picker-surface.outside { opacity: .55; outline: 2px dashed var(--accent, #6ab0ff); }
  .window-header { display: flex; align-items: stretch; background: var(--script-tabs-background, #343944); }
  .window-button { flex: none; min-width: 32px; font-size: 16px; line-height: 1; }
  .titlebar {
    display: block;
    flex: 1;
    padding: 4px 10px;
    border: 0;
    border-radius: 0;
    color: var(--script-panel-text, #e3e8ef);
    background: var(--script-tabs-background, #343944);
    text-align: left;
    cursor: move;
    touch-action: none;
  }
  .hint { opacity: .8; }
  .content { flex: 1; min-height: 0; }
</style>
