<script lang="ts">
  import { onMount } from 'svelte';
  import { loadSwatches } from './color-swatches';
  import { hsvToRgb, paintAlpha, paintRgb, rgbToHsv, setPickedPaint, withPaintAlpha, type Hsv } from './color-picker';
  import { isPaintColor } from '../../../packages/document/src/paint-color';

  /**
   * One picker for every color well. A click (or Enter/Space) on a native
   * color input opens this popup instead of the system dialog. Wells marked
   * `data-paint` take alpha: the popup shows an alpha slider and commits
   * #RRGGBBAA through `pickedPaint`. Each released drag or edited field is one
   * change, like closing the system picker.
   */
  let popup = $state<HTMLDivElement>();
  let target = $state<HTMLInputElement | null>(null);
  let label: string | null = null;
  let hsv = $state<Hsv>({ h: 0, s: 0, v: 0 });
  let alpha = $state(1);
  let withAlpha = $state(false);
  let swatches = $state<string[]>([]);
  let place = $state({ left: 0, top: 0 });
  let dragging = $state(false);
  const rgb = $derived(hsvToRgb(hsv));
  const paint = $derived(withAlpha ? withPaintAlpha(rgb, alpha) : rgb);
  // The hex field follows the color until it is edited.
  let hexDraft = $derived(paint.toUpperCase());

  function open(input: HTMLInputElement) {
    const full = input.dataset.paint && isPaintColor(input.dataset.paint) ? input.dataset.paint : input.value;
    target = input;
    label = input.getAttribute('aria-label');
    withAlpha = input.dataset.paint !== undefined;
    hsv = rgbToHsv(paintRgb(full));
    alpha = withAlpha ? paintAlpha(full) : 1;
    swatches = loadSwatches(localStorage).filter(color => withAlpha || color.length === 7).slice(0, 40);
    const box = input.getBoundingClientRect();
    const width = 236, height = withAlpha ? 330 : 300;
    // Beside the well, kept inside the window.
    let left = box.right + 8, top = box.top;
    if (left + width > innerWidth - 4) left = Math.max(4, box.left - width - 8);
    if (top + height > innerHeight - 4) top = Math.max(4, innerHeight - height - 4);
    place = { left, top };
    popup?.showPopover();
    queueMicrotask(() => popup?.querySelector<HTMLElement>('.field')?.focus({ preventScroll: true }));
  }
  /** Send the color to the well: `input` while dragging, `change` when a choice is made. */
  function send(kind: 'input' | 'change') {
    // A well can be re-rendered while the picker is open; follow it by its label.
    if (target && !target.isConnected && label)
      target = [...document.querySelectorAll<HTMLInputElement>('input[type="color"]')]
        .find(input => input.getAttribute('aria-label') === label) ?? target;
    const input = target;
    if (!input || !input.isConnected || input.disabled) return;
    input.value = rgb;
    if (withAlpha) setPickedPaint(input, paint);
    input.dispatchEvent(new Event(kind, { bubbles: true }));
    if (withAlpha) input.dataset.paint = paint;
  }
  const commit = () => send('change');

  function area(event: PointerEvent) {
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    hsv = { h: hsv.h,
      s: Math.max(0, Math.min(1, (event.clientX - box.left) / box.width)),
      v: Math.max(0, Math.min(1, 1 - (event.clientY - box.top) / box.height)) };
    send('input');
  }
  function areaKey(event: KeyboardEvent) {
    const step = event.shiftKey ? 0.1 : 0.01;
    const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    hsv = { h: hsv.h, s: Math.max(0, Math.min(1, hsv.s + move[0])), v: Math.max(0, Math.min(1, hsv.v + move[1])) };
    commit();
  }
  function setHex(raw: string) {
    const text = raw.trim().replace(/^#?/, '#').toLowerCase();
    const full = /^#[\da-f]{3}$/.test(text) ? '#' + [...text.slice(1)].map(c => c + c).join('') : text;
    if (!isPaintColor(full) || (!withAlpha && full.length === 9)) { hexDraft = paint.toUpperCase(); return; }
    hsv = rgbToHsv(paintRgb(full));
    if (withAlpha) alpha = paintAlpha(full);
    commit();
  }
  function choose(color: string) {
    hsv = rgbToHsv(paintRgb(color));
    if (withAlpha) alpha = paintAlpha(color);
    commit();
  }
  async function sample() {
    const Dropper = (window as unknown as { EyeDropper?: new () => { open(): Promise<{ sRGBHex: string }> } }).EyeDropper;
    if (!Dropper) return;
    try {
      const { sRGBHex } = await new Dropper().open();
      hsv = rgbToHsv(sRGBHex.slice(0, 7));
      commit();
    } catch { /* Sampling was cancelled. */ }
  }

  onMount(() => {
    const well = (event: Event) => {
      const input = event.target;
      return input instanceof HTMLInputElement && input.type === 'color' && !input.disabled && !input.closest('[data-native-color]')
        ? input : null;
    };
    const click = (event: MouseEvent) => {
      const input = well(event);
      if (!input) return;
      event.preventDefault();
      if (target === input && popup?.matches(':popover-open')) popup.hidePopover();
      else open(input);
    };
    const key = (event: KeyboardEvent) => {
      const input = well(event);
      if (!input || (event.key !== 'Enter' && event.key !== ' ')) return;
      event.preventDefault();
      open(input);
    };
    document.addEventListener('click', click, true);
    document.addEventListener('keydown', key, true);
    return () => {
      document.removeEventListener('click', click, true);
      document.removeEventListener('keydown', key, true);
    };
  });
</script>

<div class="color-picker" popover="auto" bind:this={popup} role="dialog" tabindex="-1" aria-label="Color picker"
  style:left={`${place.left}px`} style:top={`${place.top}px`} style:--hue={`hsl(${hsv.h} 100% 50%)`} style:--rgb={rgb}
  onkeydown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); popup?.hidePopover(); } }}
  ontoggle={event => { if (event.newState === 'closed') { if (dragging) commit(); dragging = false; target?.focus({ preventScroll: true }); target = null; } }}>
  <div class="field" role="slider" tabindex="0" aria-label="Saturation and brightness"
    aria-valuetext={`Saturation ${Math.round(hsv.s * 100)}%, brightness ${Math.round(hsv.v * 100)}%`}
    aria-valuenow={Math.round(hsv.s * 100)} aria-valuemin={0} aria-valuemax={100}
    onpointerdown={event => { (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId); dragging = true; area(event); }}
    onpointermove={event => { if (dragging) area(event); }}
    onpointerup={() => { if (dragging) { dragging = false; commit(); } }}
    onpointercancel={() => { dragging = false; }}
    onkeydown={areaKey}>
    <span class="thumb" style:left={`${hsv.s * 100}%`} style:top={`${(1 - hsv.v) * 100}%`}></span>
  </div>
  <label class="slider hue">Hue
    <input type="range" min="0" max="360" step="1" aria-label="Hue" value={Math.round(hsv.h)}
      oninput={event => { hsv = { ...hsv, h: event.currentTarget.valueAsNumber % 360 }; send('input'); }}
      onchange={commit} />
  </label>
  {#if withAlpha}
    <label class="slider alpha">Alpha
      <input type="range" min="0" max="100" step="1" aria-label="Alpha" value={Math.round(alpha * 100)}
        oninput={event => { alpha = event.currentTarget.valueAsNumber / 100; send('input'); }}
        onchange={commit} />
    </label>
  {/if}
  <div class="entry">
    <span class="preview" aria-hidden="true"><span style:background={paint}></span></span>
    <label>Hex<input type="text" aria-label="Hex color" spellcheck="false" maxlength={withAlpha ? 9 : 7} bind:value={hexDraft}
      onkeydown={event => { if (event.key === 'Enter') setHex(event.currentTarget.value); }}
      onchange={event => setHex(event.currentTarget.value)} /></label>
    {#if withAlpha}
      <label>Alpha %<input type="number" aria-label="Alpha percent" min="0" max="100" step="1" value={Math.round(alpha * 100)}
        onchange={event => {
          const value = event.currentTarget.valueAsNumber;
          if (Number.isFinite(value)) { alpha = Math.max(0, Math.min(100, value)) / 100; commit(); }
        }} /></label>
    {/if}
    {#if typeof window !== 'undefined' && 'EyeDropper' in window}
      <button type="button" class="dropper" aria-label="Sample a color from the screen" title="Sample a color from the screen" onclick={sample}>
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M14 4l6 6-2 2-1-1-8 8H5v-4l8-8-1-1z" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>
      </button>
    {/if}
  </div>
  {#if swatches.length}
    <div class="swatches" role="group" aria-label="Picker swatches">
      {#each swatches as color (color)}
        <button type="button" style:--swatch={color} title={color.toUpperCase()} aria-label={`Swatch ${color.toUpperCase()}`}
          onclick={() => choose(color)}></button>
      {/each}
    </div>
  {/if}
</div>

<style>
  .color-picker { position: fixed; inset: auto; margin: 0; width: 236px; box-sizing: border-box; padding: 10px;
    display: none; gap: 8px; border: 1px solid #555a6b; border-radius: 6px; background: #22252f; color: #dfe2ea;
    box-shadow: 0 10px 28px #0008; font-size: 12px; }
  .color-picker:popover-open { display: grid; }
  .field { position: relative; height: 140px; border-radius: 3px; cursor: crosshair; touch-action: none;
    background: linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, var(--hue)); }
  .field:focus-visible { outline: 2px solid #1f8fff; outline-offset: 2px; }
  .thumb { position: absolute; width: 12px; height: 12px; margin: -6px 0 0 -6px; border: 2px solid #fff;
    border-radius: 50%; box-shadow: 0 0 0 1px #0009; background: var(--rgb); pointer-events: none; }
  .slider { display: grid; gap: 3px; }
  .slider input { width: 100%; margin: 0; height: 14px; border-radius: 7px; appearance: none; -webkit-appearance: none; }
  .hue input { background: linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00); }
  .alpha input { background: linear-gradient(to right, transparent, var(--rgb)),
    repeating-conic-gradient(#bbb 0 25%, #fff 0 50%) 0 0 / 8px 8px; }
  .slider input::-webkit-slider-thumb { -webkit-appearance: none; width: 10px; height: 16px; border-radius: 3px;
    background: #fff; border: 1px solid #333; box-shadow: 0 0 2px #000a; }
  .entry { display: flex; align-items: end; gap: 6px; }
  .entry label { display: grid; gap: 2px; min-width: 0; }
  .entry input[type='text'] { width: 84px; font-family: ui-monospace, monospace; }
  .entry input[type='number'] { width: 48px; }
  .preview { width: 30px; height: 26px; flex: none; border: 1px solid #8888; border-radius: 3px; overflow: hidden;
    background: repeating-conic-gradient(#bbb 0 25%, #fff 0 50%) 0 0 / 8px 8px; }
  .preview span { display: block; width: 100%; height: 100%; }
  .dropper { padding: 4px; line-height: 0; }
  .swatches { display: grid; grid-template-columns: repeat(10, 1fr); gap: 3px; }
  .swatches button { aspect-ratio: 1; padding: 0; min-width: 0; border: 1px solid #8888; border-radius: 2px;
    background: linear-gradient(var(--swatch), var(--swatch)), repeating-conic-gradient(#bbb 0 25%, #fff 0 50%) 0 0 / 6px 6px; }
</style>
