<script lang="ts">
  /** Left-column header of one expanded lane: its name, a template or channel
   * dropdown in the top-left corner, and a draggable bottom border. */
  type Option = { value: string; label: string; disabled?: boolean };
  let { label, height, depth = 0, choice, options = [], choiceLabel = 'Template', choose, resize, disabled = false }: {
    label: string;
    height: number;
    depth?: number;
    choice?: string;
    options?: Option[];
    choiceLabel?: string;
    choose?: (value: string) => void;
    resize: (height: number, final: boolean) => void;
    disabled?: boolean;
  } = $props();
  let sizing: { pointer: number; y: number; height: number } | null = null;
  function down(event: PointerEvent) {
    if (event.button !== 0 || disabled) return;
    event.preventDefault();
    (event.currentTarget as Element).setPointerCapture(event.pointerId);
    sizing = { pointer: event.pointerId, y: event.clientY, height };
  }
  function move(event: PointerEvent, final = false) {
    if (!sizing || event.pointerId !== sizing.pointer) return;
    resize(sizing.height + event.clientY - sizing.y, final);
    if (final) sizing = null;
  }
  function key(event: KeyboardEvent) {
    const step = event.shiftKey ? 40 : 8;
    if (event.key === 'ArrowUp') resize(height - step, true);
    else if (event.key === 'ArrowDown') resize(height + step, true);
    else return;
    event.preventDefault();
    event.stopPropagation();
  }
</script>

<div class="lane-header" style:height={`${height}px`} style:padding-left={`${12 + depth * 10}px`} role="group" aria-label={label}>
  <div class="top">
    {#if options.length && choose}
      <select aria-label={`${label} ${choiceLabel.toLowerCase()}`} title={choiceLabel} value={choice} {disabled}
        onchange={event => choose(event.currentTarget.value)}>
        {#each options as option}<option value={option.value} disabled={option.disabled}>{option.label}</option>{/each}
      </select>
    {/if}
    <span class="name" title={label}>{label}</span>
  </div>
  <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
  <div class="lane-resize" role="separator" tabindex="0" aria-orientation="horizontal" aria-valuenow={height}
    aria-label={`Resize ${label}`} title="Drag to resize" onpointerdown={down} onpointermove={event => move(event)}
    onpointerup={event => move(event, true)} onpointercancel={event => move(event, true)} onkeydown={key}></div>
</div>

<style>
  .lane-header { position: relative; box-sizing: border-box; border-bottom: 1px solid #242730; padding: 3px 4px 0 12px;
    background: var(--panel-bg, #1b1e24); font-size: 10px; color: var(--text-muted, #9aa3b2); overflow: hidden; }
  .top { display: flex; gap: 4px; align-items: center; min-width: 0; }
  select { font-size: 10px; max-width: 9.5rem; padding: 1px 2px; }
  .name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .lane-resize { position: absolute; left: 0; right: 0; bottom: -2px; height: 6px; cursor: ns-resize; }
  .lane-resize:hover, .lane-resize:focus-visible { outline: none; background: color-mix(in srgb, var(--accent, #60a5fa) 40%, transparent); }
</style>
