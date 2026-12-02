<script lang="ts">
  import type { Gradient } from '../../../packages/document/src';
  import { addGradientStopAt, gradientCss, stopCss } from './gradient-style';

  /** Flash's gradient definition bar: click under the bar to add a pointer,
   * drag a pointer to move it, drag it off the bar to remove it. */
  let { gradient, selected = $bindable(0), disabled = false, onchange }: {
    gradient: Gradient;
    selected?: number;
    disabled?: boolean;
    onchange: (gradient: Gradient) => void;
  } = $props();
  let track = $state<HTMLDivElement>();
  let drag = $state<{ pointer: number; index: number; offset: number; away: boolean } | null>(null);
  const REMOVE_DISTANCE = 28;

  // While dragging, the bar previews the pointer's position; the edit commits on release.
  const shown = $derived.by(() => {
    if (!drag) return gradient;
    const stops = gradient.stops.map((stop, index) => index === drag!.index ? { ...stop, offset: drag!.offset } : stop);
    return { ...gradient, stops: drag.away && stops.length > 2 ? stops.filter((_, index) => index !== drag!.index) : stops };
  });
  const offsetAt = (clientX: number) => {
    const box = track!.getBoundingClientRect();
    return Math.max(0, Math.min(1, (clientX - box.left) / Math.max(1, box.width)));
  };
  function commit(stops: Gradient['stops'], index: number) {
    const order = stops.map((stop, i) => ({ stop, i })).sort((a, b) => a.stop.offset - b.stop.offset);
    selected = Math.max(0, order.findIndex(item => item.i === index));
    onchange({ ...gradient, stops: order.map(item => item.stop) });
  }
  function add(event: PointerEvent) {
    if (disabled || event.button !== 0 || gradient.stops.length >= 32) return;
    const next = addGradientStopAt(gradient, offsetAt(event.clientX));
    selected = next.index;
    onchange(next.gradient);
  }
  function press(event: PointerEvent, index: number) {
    if (disabled || event.button !== 0) return;
    event.stopPropagation();
    selected = index;
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    drag = { pointer: event.pointerId, index, offset: gradient.stops[index].offset, away: false };
  }
  function move(event: PointerEvent) {
    if (!drag || event.pointerId !== drag.pointer) return;
    const box = track!.getBoundingClientRect();
    const away = event.clientY < box.top - REMOVE_DISTANCE || event.clientY > box.bottom + REMOVE_DISTANCE + 14;
    drag = { ...drag, offset: offsetAt(event.clientX), away };
  }
  function release(event: PointerEvent) {
    if (!drag || event.pointerId !== drag.pointer) return;
    const { index, offset, away } = drag;
    drag = null;
    if (away && gradient.stops.length > 2) {
      selected = Math.max(0, Math.min(index, gradient.stops.length - 2));
      onchange({ ...gradient, stops: gradient.stops.filter((_, i) => i !== index) });
    } else if (offset !== gradient.stops[index].offset)
      commit(gradient.stops.map((stop, i) => i === index ? { ...stop, offset } : stop), index);
  }
  function key(event: KeyboardEvent, index: number) {
    if (disabled) return;
    const step = event.shiftKey ? 0.1 : 0.01;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      const offset = Math.max(0, Math.min(1, gradient.stops[index].offset + (event.key === 'ArrowLeft' ? -step : step)));
      commit(gradient.stops.map((stop, i) => i === index ? { ...stop, offset: Math.round(offset * 1000) / 1000 } : stop), index);
    } else if ((event.key === 'Delete' || event.key === 'Backspace') && gradient.stops.length > 2) {
      event.preventDefault();
      selected = Math.max(0, Math.min(index, gradient.stops.length - 2));
      onchange({ ...gradient, stops: gradient.stops.filter((_, i) => i !== index) });
    }
  }
</script>

<div class="gradient-bar" class:disabled>
  <div class="ramp" style:--ramp={gradientCss({ ...shown, kind: 'linear' })} aria-hidden="true"></div>
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="track" bind:this={track} title="Click to add a color pointer" onpointerdown={add}>
    {#each shown.stops as stop, index (index)}
      <button type="button" class="pointer" class:selected={selected === index} class:away={drag?.index === index && drag.away}
        style:left={`${stop.offset * 100}%`} style:--stop={stopCss(stop)}
        aria-label={`Gradient pointer ${index + 1}`} aria-pressed={selected === index}
        title={`${stop.color.toUpperCase()} · ${Math.round(stop.offset * 100)}% · drag off the bar to remove`}
        {disabled} onpointerdown={event => press(event, index)} onpointermove={move} onpointerup={release}
        onpointercancel={() => drag = null} onkeydown={event => key(event, index)}
        onclick={() => selected = index}></button>
    {/each}
  </div>
</div>

<style>
  .gradient-bar { display: grid; gap: 0; padding: 0 7px; user-select: none; touch-action: none; }
  .gradient-bar.disabled { opacity: .55; }
  .ramp { height: 18px; border: 1px solid #8888; border-radius: 2px;
    background: var(--ramp), repeating-conic-gradient(#bbb 0 25%, #fff 0 50%) 0 0 / 8px 8px; }
  .track { position: relative; height: 16px; cursor: copy; }
  .pointer { position: absolute; top: 1px; width: 12px; height: 14px; margin-left: -6px; padding: 0;
    border: 1px solid #555; border-radius: 1px 1px 2px 2px; cursor: ew-resize;
    background: linear-gradient(var(--stop), var(--stop)), repeating-conic-gradient(#bbb 0 25%, #fff 0 50%) 0 0 / 6px 6px; }
  .pointer::before { content: ''; position: absolute; left: 50%; top: -5px; margin-left: -4px;
    border: 4px solid transparent; border-top: 0; border-bottom: 4px solid #555; }
  .pointer.selected { border: 2px solid #1f8fff; }
  .pointer.selected::before { border-bottom-color: #1f8fff; }
  .pointer.away { opacity: .35; }
  .pointer:focus-visible { outline: 2px solid currentColor; }
</style>
