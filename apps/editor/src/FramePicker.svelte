<script lang="ts">
  import { framePickerRenderSize, type FramePickerCell } from './frame-picker-cache';
  import { FRAME_PICKER_MAX_SIZE, FRAME_PICKER_MIN_SIZE, saveFramePickerSettings, visibleCells, type FramePickerSettings } from './frame-picker-settings';

  let {
    title,
    message,
    cells,
    settings = $bindable(),
    pinned,
    canPin,
    canPick,
    current,
    thumbnail,
    tick,
    visible,
    pick,
    pin,
    refresh,
    extraActions,
  }: {
    title: string | undefined;
    /** Shown when there is no symbol to pick from. */
    message: string;
    cells: FramePickerCell[];
    settings: FramePickerSettings;
    pinned: boolean;
    canPin: boolean;
    canPick: boolean;
    /** The instance's first frame, highlighted. */
    current: number | undefined;
    thumbnail: (frame: number, size: number) => string | undefined;
    /** Changes when a new screenshot is ready. */
    tick: number;
    visible: (frames: number[], size: number) => void;
    pick: (frame: number) => void;
    pin: () => void;
    refresh: () => void;
    extraActions?: import('svelte').Snippet;
  } = $props();

  const shown = $derived(visibleCells(cells, settings.filter));
  const renderSize = $derived(framePickerRenderSize(settings.size, globalThis.devicePixelRatio ?? 1));
  let scroller = $state<HTMLElement>();
  // Frames in view, read when reporting; not state.
  // eslint-disable-next-line svelte/prefer-svelte-reactivity
  const seen = new Set<number>();
  let frameRequest = 0;

  $effect(() => saveFramePickerSettings($state.snapshot(settings)));

  function report() {
    cancelAnimationFrame(frameRequest);
    frameRequest = requestAnimationFrame(() => visible([...seen].sort((a, b) => a - b), renderSize));
  }

  // The frames in view (and a screen's worth around them) are drawn first.
  function observe(node: HTMLElement, frame: number) {
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) seen.add(frame);
        else seen.delete(frame);
      }
      report();
    }, { root: scroller, rootMargin: '200px' });
    observer.observe(node);
    return { destroy() { observer.disconnect(); seen.delete(frame); report(); } };
  }

  $effect(() => {
    // Ask again when the symbol, its version (tick reset) or the drawing size changes.
    void renderSize;
    void cells;
    report();
  });

  function caption(cell: FramePickerCell) {
    return cell.label ?? String(cell.frame + 1);
  }
  function keydown(event: KeyboardEvent, frame: number) {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (canPick) pick(frame);
    }
  }
</script>

<div class="frame-picker">
  <div class="top" role="toolbar" aria-label="Frame Picker options">
    <label title="What clicking a frame does to the selected graphic instance">On click
      <select aria-label="Frame click action" bind:value={settings.action}>
        <option value="single">Single frame</option>
        <option value="once">Play once</option>
        <option value="loop">Loop</option>
      </select>
    </label>
    <label class="check" title="Add a keyframe at the playhead before changing the instance, as in Animate"><input type="checkbox" aria-label="Create keyframe" bind:checked={settings.createKeyframe} />Create keyframe</label>
    <span class="grow"></span>
    {@render extraActions?.()}
    <button type="button" class="icon" class:active={pinned} aria-pressed={pinned} aria-label={pinned ? 'Unpin symbol' : 'Pin symbol'}
      title={pinned ? 'Unpin: follow the selection again' : 'Pin: keep showing this symbol when the selection changes'} disabled={!canPin && !pinned} onclick={pin}>
      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill={pinned ? 'currentColor' : 'none'} stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M9 3h6l-1 6 4 4H6l4-4z"/><path d="M12 13v8"/></svg>
    </button>
    <button type="button" class="icon" aria-label="Refresh frames" title="Draw this symbol's frames again" disabled={!title} onclick={refresh}>
      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/></svg>
    </button>
  </div>
  {#if title}
    <div class="symbol-name" title={title}>{title}{#if pinned}<span class="pinned"> · pinned</span>{/if}</div>
    <div class="grid" bind:this={scroller} role="listbox" aria-label={'Frames of ' + title} style:--cell={settings.size + 'px'}>
      {#key cells}
        {#each shown as cell (cell.frame)}
          {@const url = tick >= 0 ? thumbnail(cell.frame, renderSize) : undefined}
          <div class="cell" class:current={current === cell.frame} role="option" aria-selected={current === cell.frame} aria-disabled={!canPick}
            tabindex="0" title={(cell.label ? cell.label + ' · ' : '') + 'Frame ' + (cell.frame + 1)}
            use:observe={cell.frame} onclick={() => canPick && pick(cell.frame)} onkeydown={(event) => keydown(event, cell.frame)}>
            <div class="shot">{#if url}<img src={url} alt="" draggable="false" />{/if}</div>
            <div class="caption" class:label={cell.label !== undefined}>{caption(cell)}</div>
          </div>
        {:else}
          <p class="empty">{settings.filter === 'labels' ? 'No labeled frames.' : 'No keyframes.'}</p>
        {/each}
      {/key}
    </div>
  {:else}
    <p class="empty message">{message}</p>
  {/if}
  <div class="bottom" role="toolbar" aria-label="Frame display options">
    <select aria-label="Frames shown" bind:value={settings.filter}>
      <option value="all">All frames</option>
      <option value="keyframes">Keyframes</option>
      <option value="labels">Labeled frames</option>
    </select>
    <label class="size" title="Screenshot size">Size
      <input type="range" aria-label="Screenshot size" min={FRAME_PICKER_MIN_SIZE} max={FRAME_PICKER_MAX_SIZE} step="4" bind:value={settings.size} />
    </label>
    <span class="count">{title ? shown.length + ' of ' + cells.length : ''}</span>
  </div>
</div>

<style>
  .frame-picker {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    color: var(--script-panel-text, #e3e8ef);
    background: var(--script-panel-background, #252830);
    font-size: 12px;
  }
  .top, .bottom {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 4px 8px;
    flex-wrap: wrap;
    background: var(--script-tabs-background, #343944);
  }
  .grow { flex: 1; }
  label { display: inline-flex; align-items: center; gap: 4px; }
  .icon { min-width: 28px; min-height: 24px; padding: 2px; display: inline-grid; place-items: center; }
  .icon.active { color: var(--accent, #6ab0ff); }
  .symbol-name { padding: 3px 8px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; opacity: .85; }
  .pinned { opacity: .7; }
  .grid {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(var(--cell), 1fr));
    align-content: start;
    gap: 6px;
    padding: 6px 8px;
  }
  .cell {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2px;
    padding: 3px;
    border: 1px solid transparent;
    border-radius: 4px;
    cursor: pointer;
    outline: none;
  }
  .cell[aria-disabled='true'] { cursor: default; }
  .cell:hover, .cell:focus-visible { border-color: var(--script-panel-border, #626979); }
  .cell.current { border-color: var(--accent, #6ab0ff); background: #6ab0ff22; }
  .shot {
    width: var(--cell);
    height: var(--cell);
    max-width: 100%;
    background: repeating-conic-gradient(#303440 0% 25%, #393e49 0% 50%) 0 0/12px 12px;
  }
  .shot img { display: block; width: 100%; height: 100%; object-fit: contain; }
  .caption { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-variant-numeric: tabular-nums; }
  .caption.label { font-weight: 600; }
  .empty { grid-column: 1 / -1; padding: 12px; opacity: .75; }
  .message { flex: 1; margin: 0; }
  .size input { width: 110px; }
  .count { margin-left: auto; opacity: .7; }
</style>
