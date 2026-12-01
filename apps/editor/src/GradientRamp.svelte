<script lang="ts">
  import { tick } from 'svelte';
  import type { Gradient } from '@splash/document';
  import { addGradientStop, editGradientStop, removeGradientStop } from '../../../packages/geometry/src/gradient';

  let { gradient, disabled = false, onchange }: {
    gradient: Gradient;
    disabled?: boolean;
    onchange: (next: Gradient) => void;
  } = $props();

  let ramp: HTMLButtonElement;
  let markers: HTMLDivElement;
  let drag = $state.raw<{
    source: Gradient;
    index: number;
    pointer: number;
    startX: number;
    offset: number;
    removing: boolean;
  } | null>(null);

  const canRemove = $derived(gradient.stops.length > 2);
  const canAdd = $derived(!disabled && gradient.stops.length < 32);
  const preview = $derived(
    drag?.source === gradient && !disabled
      ? (drag.removing
          ? removeGradientStop(gradient, drag.index)
          : editGradientStop(gradient, drag.index, { offset: drag.offset }))
      : gradient,
  );
  const paint = $derived(
    'linear-gradient(90deg in srgb, ' +
    preview.stops.map(stop => `${stopColor(stop)} ${stop.offset * 100}%`).join(', ') + ')',
  );

  function stopColor(stop: Gradient['stops'][number]) {
    return `rgb(from ${stop.color} r g b / ${stop.opacity ?? 1})`;
  }

  function clamp(offset: number) {
    return Math.max(0, Math.min(1, offset));
  }

  async function focusStop(index: number) {
    await tick();
    markers?.querySelectorAll('button')[index]?.focus({ preventScroll: true });
  }

  function insert(event: MouseEvent) {
    if (!canAdd || drag) return;
    const bounds = ramp.getBoundingClientRect();
    const offset = event.detail ? clamp((event.clientX - bounds.left) / bounds.width) : undefined;
    const next = addGradientStop(gradient, offset);
    const inserted = next.stops.findIndex((stop, index) => {
      const previous = gradient.stops[index];
      return !previous || stop.offset !== previous.offset || stop.color !== previous.color ||
        stop.opacity !== previous.opacity;
    });
    onchange(next);
    void focusStop(inserted);
  }

  function start(event: PointerEvent, index: number) {
    if (disabled || drag || event.button !== 0) return;
    (event.currentTarget as HTMLButtonElement).setPointerCapture(event.pointerId);
    drag = {
      source: gradient,
      index,
      pointer: event.pointerId,
      startX: event.clientX,
      offset: gradient.stops[index].offset,
      removing: false,
    };
  }

  function move(event: PointerEvent) {
    if (!drag || drag.pointer !== event.pointerId || drag.source !== gradient || disabled) return;
    drag = {
      ...drag,
      offset: clamp(gradient.stops[drag.index].offset +
        (event.clientX - drag.startX) / ramp.getBoundingClientRect().width),
      removing: canRemove && event.clientY > markers.getBoundingClientRect().bottom + 16,
    };
  }

  function clear(event: PointerEvent) {
    if (drag?.pointer === event.pointerId) drag = null;
  }

  function finish(event: PointerEvent) {
    move(event);
    const current = drag;
    clear(event);
    if (!current || current.pointer !== event.pointerId || current.source !== gradient || disabled) return;
    if (current.removing) remove(current.index);
    else reposition(current.index, current.offset);
  }

  function remove(index: number) {
    if (!canRemove) return;
    const next = removeGradientStop(gradient, index);
    onchange(next);
    void focusStop(Math.min(index, next.stops.length - 1));
  }

  function reposition(index: number, position: number) {
    const offset = clamp(position);
    if (offset === gradient.stops[index].offset) return;
    const nextIndex = gradient.stops.filter((stop, other) => other !== index &&
      (stop.offset < offset || (stop.offset === offset && other < index))).length;
    onchange(editGradientStop(gradient, index, { offset }));
    void focusStop(nextIndex);
  }

  function markerKey(event: KeyboardEvent, index: number) {
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    if (event.key === 'Escape' && drag) {
      drag = null;
    } else if (disabled || drag) {
      return;
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      remove(index);
    } else if (event.key === 'Home' || event.key === 'End') {
      reposition(index, event.key === 'Home' ? 0 : 1);
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      const delta = (event.key === 'ArrowLeft' ? -1 : 1) * (event.shiftKey ? 0.1 : 0.01);
      reposition(index, Math.round((gradient.stops[index].offset + delta) * 1000) / 1000);
    } else {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
  }
</script>

<div class="gradient-ramp" role="group" aria-label="Gradient ramp">
  <button type="button" class="ramp" bind:this={ramp} disabled={!canAdd}
    aria-label="Add stop on gradient ramp" title="Click to add a gradient stop"
    style:--paint={paint} onclick={insert}></button>
  <div class="markers" bind:this={markers}>
    {#each gradient.stops as stop, index}
      {@const moving = drag?.source === gradient && drag.index === index && !disabled}
      <button type="button" class="marker" class:moving class:removing={moving && drag?.removing}
        {disabled} style:left={`${(moving ? drag?.offset ?? stop.offset : stop.offset) * 100}%`}
        style:--stop={stopColor(stop)}
        aria-label={`Gradient ramp stop ${index + 1}, ${Math.round(stop.offset * 1000) / 10}%`}
        title="Drag to move. Drag down or press Delete to remove."
        onpointerdown={event => start(event, index)} onpointermove={move} onpointerup={finish}
        onpointercancel={clear} onlostpointercapture={clear} onkeydown={event => markerKey(event, index)}>
      </button>
    {/each}
  </div>
</div>

<style>
  .gradient-ramp {
    margin: 6px 12px 8px;
    min-width: 0;
  }

  .ramp, .marker {
    border: 1px solid #868686;
    background-color: #fff;
    background-size: auto, 10px 10px;
    background-image: var(--paint),
      conic-gradient(#bcbcbc 25%, #fff 0 50%, #bcbcbc 0 75%, #fff 0);
    border-radius: 3px;
  }

  .ramp {
    display: block;
    height: 24px;
    padding: 0;
    width: 100%;
    cursor: crosshair;
  }

  .markers {
    margin: 0 1px;
    position: relative;
    height: 23px;
  }

  .marker {
    --paint: linear-gradient(var(--stop), var(--stop));
    position: absolute;
    top: 5px;
    transform: translateX(-50%);
    padding: 0;
    width: 15px;
    height: 15px;
    touch-action: none;
    cursor: ew-resize;
  }

  .marker::before {
    content: '';
    position: absolute;
    border: solid transparent;
    border-width: 0 4px 4px;
    border-bottom-color: #868686;
    top: -5px;
    left: 2px;
  }

  .marker:focus, .marker.moving {
    outline: 2px solid var(--accent, #62a8ff);
    outline-offset: 1px;
    z-index: 1;
  }

  .marker.removing {
    opacity: 0.3;
  }

  .ramp:disabled, .marker:disabled {
    cursor: default;
    opacity: 1;
  }
</style>
