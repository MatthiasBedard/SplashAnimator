<script lang="ts">
  import { tick } from 'svelte';
  import { accessibility } from './accessibility.svelte';
  import { swatchLabel } from './color-names';

  /** Dark or light text, whichever reads better on the swatch (translucent swatches sit on a light checkerboard). */
  function ink(color: string) {
    const alpha = color.length === 9 ? parseInt(color.slice(7), 16) / 255 : 1;
    const [r, g, b] = [1, 3, 5].map(i => {
      const value = (parseInt(color.slice(i, i + 2), 16) * alpha + 225 * (1 - alpha)) / 255;
      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.22 ? '#111' : '#fff';
  }

  /**
   * A grid of color swatches, shared by the Color panel and the color picker.
   * With `menu`, right-click (or the context-menu key) offers Edit and Remove.
   * With `reorder`, dragging a swatch onto another swaps them; Alt+arrow keys
   * swap with the neighbor. Without it, a swatch can be dragged onto any color well to give it
   * the color (the color picker host carries that drag, by `data-color`).
   */
  let { colors, label, prefix, pressed, disabled = false, compact = false, onpick, menu, reorder }: {
    colors: readonly string[];
    label: string;
    prefix: string;
    pressed?: (color: string, index: number) => boolean;
    disabled?: boolean;
    compact?: boolean;
    onpick: (color: string, index: number) => void;
    menu?: { edit: (index: number) => void; remove: (index: number) => void };
    reorder?: (from: number, to: number) => void;
  } = $props();

  let grid = $state<HTMLDivElement>();
  let popup = $state<HTMLDivElement>();
  let opened = $state<{ index: number; x: number; y: number } | null>(null);
  let drag = $state<{ index: number; pointer: number; x: number; y: number; moved: boolean; over: number | null } | null>(null);
  let suppressClick = false;

  async function openMenu(index: number, x: number, y: number) {
    if (!menu) return;
    opened = { index, x, y };
    await tick();
    if (!popup) return;
    popup.showPopover();
    // Keep the menu on screen.
    const box = popup.getBoundingClientRect();
    popup.style.left = `${Math.max(4, Math.min(x, innerWidth - box.width - 4))}px`;
    popup.style.top = `${Math.max(4, Math.min(y, innerHeight - box.height - 4))}px`;
    popup.querySelector<HTMLElement>('[role="menuitem"]')?.focus({ preventScroll: true });
  }
  function choose(action: 'edit' | 'remove') {
    const index = opened?.index;
    popup?.hidePopover();
    if (index !== undefined) menu?.[action](index);
  }
  const indexAt = (x: number, y: number) => {
    const hit = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-swatch-index]');
    return hit && grid?.contains(hit) ? Number(hit.dataset.swatchIndex) : null;
  };
  function press(event: PointerEvent, index: number) {
    if (!reorder || disabled || event.button !== 0) return;
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    drag = { index, pointer: event.pointerId, x: event.clientX, y: event.clientY, moved: false, over: null };
  }
  function move(event: PointerEvent) {
    if (!drag || event.pointerId !== drag.pointer) return;
    const moved = drag.moved || Math.hypot(event.clientX - drag.x, event.clientY - drag.y) > 4;
    drag = { ...drag, moved, over: moved ? indexAt(event.clientX, event.clientY) : null };
  }
  function release(event: PointerEvent) {
    if (!drag || event.pointerId !== drag.pointer) return;
    const { index, moved, over } = drag;
    drag = null;
    if (!moved) return;
    suppressClick = true;
    if (over !== null && over !== index) reorder?.(index, over);
  }
  async function key(event: KeyboardEvent, index: number) {
    if (menu && (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))) {
      event.preventDefault();
      const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
      await openMenu(index, box.left, box.bottom + 2);
      return;
    }
    if (!reorder || !event.altKey || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return;
    event.preventDefault();
    const to = index + (event.key === 'ArrowLeft' ? -1 : 1);
    if (to < 0 || to >= colors.length) return;
    reorder(index, to);
    await tick();
    grid?.querySelector<HTMLElement>(`[data-swatch-index="${to}"]`)?.focus();
  }
</script>

<!-- The menu closes on a press outside it, not on a release: the finger or pen whose hold opened it is still down. -->
<svelte:window
  onpointerdowncapture={event => { if (opened && popup && !event.composedPath().includes(popup)) popup.hidePopover(); }}
  onblur={() => { if (opened) popup?.hidePopover(); }} />
<div class="swatches" class:compact class:reordering={!!reorder} class:labelled={accessibility.colorBlindSwatches}
  role="group" aria-label={label} bind:this={grid}>
  {#each colors as color, index (color)}
    {@const text = swatchLabel(color)}
    <button type="button" class="swatch" class:drop-target={drag?.moved && drag.over === index && drag.index !== index}
      class:dragging={drag?.moved && drag.index === index}
      style:--swatch={color} style:--ink={ink(color)} data-swatch-index={index} data-color={reorder ? undefined : color}
      title={text.hex ? `${text.name} · ${text.hex}` : `${text.name} · ${color.toUpperCase()}`}
      aria-label={`${prefix} ${color.toUpperCase()}`} aria-pressed={pressed?.(color, index) ?? false} {disabled}
      onclick={() => { if (suppressClick) { suppressClick = false; return; } onpick(color, index); }}
      oncontextmenu={event => { if (!menu) return; event.preventDefault(); openMenu(index, event.clientX, event.clientY); }}
      onpointerdown={event => press(event, index)} onpointermove={move} onpointerup={release}
      onpointercancel={() => drag = null} onkeydown={event => key(event, index)}>
      {#if accessibility.colorBlindSwatches}
        <span class="swatch-name">{text.name}</span>{#if text.hex}<span class="swatch-hex">{text.hex}</span>{/if}
      {/if}
    </button>
  {/each}
</div>
{#if menu && opened}
  <div class="swatch-menu" popover="manual" role="menu" tabindex="-1" aria-label={`${prefix} swatch actions`} bind:this={popup}
    ontoggle={event => { if (event.newState === 'closed') opened = null; }}
    onkeydown={event => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); popup?.hidePopover(); }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const items = [...popup!.querySelectorAll<HTMLElement>('[role="menuitem"]')];
        const at = items.indexOf(document.activeElement as HTMLElement);
        items[(at + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
      }
    }}>
    <span class="menu-swatch" style:--swatch={colors[opened.index]}>{colors[opened.index]?.toUpperCase()}</span>
    <button type="button" role="menuitem" onclick={() => choose('edit')}>Edit color…</button>
    <button type="button" role="menuitem" onclick={() => choose('remove')}>Remove color</button>
  </div>
{/if}

<style>
  .swatches { display: grid; grid-template-columns: repeat(auto-fill, minmax(19px, 1fr)); gap: 4px; }
  .swatches.compact { grid-template-columns: repeat(auto-fill, minmax(17px, 1fr)); gap: 3px; }
  .reordering .swatch { cursor: grab; touch-action: none; }
  /* Transparent swatches show a checkerboard behind their color. */
  button.swatch { min-width: 0; aspect-ratio: 1.16; padding: 0; border: 1px solid #8888; border-radius: 2px;
    background: linear-gradient(var(--swatch), var(--swatch)), repeating-conic-gradient(#bbb 0 25%, #fff 0 50%) 0 0 / 8px 8px; }
  .compact button.swatch { aspect-ratio: 1; }
  /* Color-blind palette: wide swatches labeled with the color's name, or basic color and hex. */
  .swatches.labelled, .swatches.labelled.compact { grid-template-columns: repeat(auto-fill, minmax(78px, 1fr)); gap: 4px; }
  .labelled button.swatch { aspect-ratio: auto; min-height: 36px; padding: 3px 4px; display: grid; align-content: center;
    justify-items: center; gap: 1px; color: var(--ink); line-height: 1.15; overflow: hidden; }
  .swatch-name { font-size: 11px; font-weight: 600; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .swatch-hex { font: 10px ui-monospace, monospace; opacity: .9; }
  button.swatch:hover:not(:disabled) { border-color: #fff; }
  button.swatch[aria-pressed='true'] { outline: 1px solid currentColor; outline-offset: 1px; }
  button.swatch:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
  button.swatch.dragging { opacity: .45; cursor: grabbing; }
  button.swatch.drop-target { outline: 2px dashed #1f8fff; outline-offset: 1px; }
  .swatch-menu { position: fixed; inset: auto; margin: 0; padding: 4px; min-width: 9rem; display: none;
    border: 1px solid #555a6b; border-radius: 5px; background: #22252f; color: #dfe2ea; box-shadow: 0 8px 20px #0008; }
  .swatch-menu:popover-open { display: grid; gap: 2px; }
  .swatch-menu button { text-align: left; padding: .3rem .5rem; border: 0; background: none; color: inherit; border-radius: 3px; }
  .swatch-menu button:hover, .swatch-menu button:focus-visible { background: #1f8fff33; outline: none; }
  .menu-swatch { display: flex; align-items: center; gap: .4rem; padding: .2rem .5rem .35rem; font: 11px ui-monospace, monospace;
    opacity: .8; border-bottom: 1px solid #555a6b; margin-bottom: 2px; }
  .menu-swatch::before { content: ''; width: 12px; height: 12px; border: 1px solid #8888;
    background: linear-gradient(var(--swatch), var(--swatch)), repeating-conic-gradient(#bbb 0 25%, #fff 0 50%) 0 0 / 6px 6px; }
</style>
