<script lang="ts">
  import {
    captureFromDrag, captureHandles, capturePixels, minimumCaptureSize, moveCapture, resizeCapture,
    type CaptureHandle, type CaptureRect,
  } from './clipboard-capture';

  let { rect, viewWidth, viewHeight, pixelRatio, change, accept, cancel, wheel }: {
    rect: CaptureRect | undefined;
    viewWidth: number;
    viewHeight: number;
    pixelRatio: number;
    change: (rect: CaptureRect | undefined) => void;
    accept: () => void;
    cancel: () => void;
    wheel: (event: WheelEvent) => void;
  } = $props();

  type Drag = {
    pointer: number;
    target: HTMLElement;
    kind: 'draw' | 'move' | 'resize';
    handle?: CaptureHandle;
    from: { x: number; y: number };
    rect: CaptureRect | undefined;
    started: boolean;
  };
  let overlay: HTMLDivElement;
  let drag = $state.raw<Drag>();
  const view = $derived({ width: viewWidth, height: viewHeight });
  const pixels = $derived(rect && capturePixels(rect, view, pixelRatio));

  function point(event: PointerEvent) {
    const box = overlay.getBoundingClientRect();
    return {
      x: (event.clientX - box.left) * viewWidth / (box.width || 1),
      y: (event.clientY - box.top) * viewHeight / (box.height || 1),
    };
  }

  function start(event: PointerEvent & { currentTarget: HTMLElement }, kind: Drag['kind'], handle?: CaptureHandle) {
    if (drag || event.button !== 0 || !event.isPrimary) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag = { pointer: event.pointerId, target: event.currentTarget, kind, handle, from: point(event), rect, started: kind !== 'draw' };
  }

  function move(event: PointerEvent) {
    const current = drag;
    if (!current || event.pointerId !== current.pointer) return;
    const at = point(event), dx = at.x - current.from.x, dy = at.y - current.from.y;
    if (current.kind === 'draw') {
      // A click beside the area keeps it; only a real drag starts a new one.
      if (!current.started && Math.hypot(dx, dy) < 4) return;
      current.started = true;
      change(captureFromDrag(current.from, at, view));
    } else if (current.rect) {
      change(current.kind === 'move'
        ? moveCapture(current.rect, dx, dy, view)
        : resizeCapture(current.rect, current.handle!, dx, dy, view));
    }
  }

  function end(pointer: number, cancelled: boolean) {
    const current = drag;
    if (!current || pointer !== current.pointer) return;
    drag = undefined;
    if (current.target.hasPointerCapture(pointer)) current.target.releasePointerCapture(pointer);
    if (!current.started) return;
    const drawn = rect;
    // A cancelled drag, or a drawn area too small to be meant, puts the earlier area back.
    if (cancelled || current.kind === 'draw' &&
        (!drawn || drawn.width < minimumCaptureSize || drawn.height < minimumCaptureSize)) change(current.rect);
  }

  function keys(event: KeyboardEvent) {
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
    const target = event.target;
    if (target instanceof HTMLElement && (target.isContentEditable ||
        target.matches('input, textarea, select') || target.closest('dialog'))) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (drag) end(drag.pointer, true);
      else cancel();
    } else if (event.key === 'Enter' && !drag && rect && !(target instanceof HTMLButtonElement)) {
      event.preventDefault();
      event.stopPropagation();
      accept();
    }
  }

  function cursor(handle: CaptureHandle) {
    if (!handle.x) return 'ns-resize';
    if (!handle.y) return 'ew-resize';
    return handle.x === handle.y ? 'nwse-resize' : 'nesw-resize';
  }

  const handlers = {
    onpointermove: move,
    onpointerup: (event: PointerEvent) => { move(event); end(event.pointerId, false); },
    onpointercancel: (event: PointerEvent) => end(event.pointerId, true),
    onlostpointercapture: (event: PointerEvent) => end(event.pointerId, true),
  };
</script>

<svelte:window onkeydowncapture={keys} onblur={() => { if (drag) end(drag.pointer, true); }} />

<div class="capture-overlay" class:empty={!rect} bind:this={overlay} role="group"
  aria-label="Area to copy to the clipboard" data-clipboard-capture
  onpointerdown={event => start(event, 'draw')} {...handlers} onwheel={wheel}
  oncontextmenu={event => event.preventDefault()}>
  {#if rect}
    <div class="capture-area" data-capture-area
      style:left={rect.x + 'px'} style:top={rect.y + 'px'}
      style:width={rect.width + 'px'} style:height={rect.height + 'px'}
      onpointerdown={event => start(event, 'move')} {...handlers}>
      {#if pixels}<span class="capture-size" class:inside={rect.y < 22}>{pixels.width} × {pixels.height} px</span>{/if}
    </div>
    {#if drag?.kind !== 'draw'}
      {#each captureHandles as handle (handle.name)}
        <button type="button" class="capture-handle" aria-label={`Resize the area from ${handle.name}`}
          style:left={rect.x + (handle.x + 1) * rect.width / 2 + 'px'}
          style:top={rect.y + (handle.y + 1) * rect.height / 2 + 'px'}
          style:cursor={cursor(handle)}
          onpointerdown={event => start(event, 'resize', handle)} {...handlers}></button>
      {/each}
    {/if}
  {:else}
    <p class="capture-hint">Drag over the part of the drawing to copy</p>
  {/if}
</div>

<style>
  .capture-overlay {
    position: absolute;
    inset: 0;
    z-index: 3;
    overflow: hidden;
    cursor: crosshair;
    touch-action: none;
    user-select: none;
  }
  .capture-overlay.empty { background: #0005; }
  .capture-area {
    position: absolute;
    box-sizing: border-box;
    outline: 1px dashed #fff;
    border: 1px solid #007eaa;
    /* Everything outside the area is dimmed. */
    box-shadow: 0 0 0 100000px #0005;
    cursor: move;
    touch-action: none;
  }
  .capture-size {
    position: absolute;
    left: -1px;
    bottom: 100%;
    margin-bottom: 4px;
    padding: 1px 5px;
    border-radius: 2px;
    background: #007eaa;
    color: #fff;
    font-size: 10px;
    white-space: nowrap;
    pointer-events: none;
  }
  .capture-size.inside { bottom: auto; top: 4px; left: 4px; margin: 0; }
  .capture-handle {
    position: absolute;
    transform: translate(-50%, -50%);
    width: 12px;
    height: 12px;
    padding: 0;
    border: 2px solid #007eaa;
    border-radius: 2px;
    background: #fff;
    touch-action: none;
  }
  .capture-handle:hover, .capture-handle:focus-visible { background: #9ee9ff; }
  @media (pointer: coarse) {
    .capture-handle { width: 20px; height: 20px; }
  }
  .capture-hint {
    position: absolute;
    left: 50%;
    top: 18px;
    transform: translateX(-50%);
    margin: 0;
    padding: 5px 12px;
    border-radius: 4px;
    background: #1b1e25e6;
    color: #fff;
    font-size: 12px;
    white-space: nowrap;
    pointer-events: none;
  }
</style>
