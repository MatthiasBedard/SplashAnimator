<script lang="ts">
  import { drawWindowPatch, windowColorAt } from './window-color';

  /**
   * What a color sampler shows at the pointer: the color under it with its code and, above
   * that, an enlarged view of the pixels around it. The Eyedropper tool and the color picker's
   * sampler both show this one.
   */
  let { at, zoom = true, hint, color = $bindable() }: {
    /** The pointer in the viewport; `null` hides the lens. */
    at: { x: number; y: number } | null;
    /** Show the enlarged view. */
    zoom?: boolean;
    /** A line under the color, such as what a click does. */
    hint?: string;
    /** The color under the pointer, for the owner to use. */
    color?: string;
  } = $props();
  /** Window pixels across the enlarged view, and its size on screen. */
  const SPAN = 11, SIZE = 99;
  let lens = $state<HTMLDivElement>();
  let view = $state<HTMLCanvasElement>();
  /** Bumped to read the window again when it changed under a still pointer. */
  let stamp = $state(0);
  export function refresh() { stamp++; }

  $effect(() => {
    const root = lens;
    if (!root) return;
    if (!root.matches(':popover-open')) root.showPopover();
  });
  $effect(() => {
    void stamp;
    if (!at) { color = undefined; return; }
    color = windowColorAt(at.x, at.y, lens);
    const ctx = zoom ? view?.getContext('2d') : null;
    if (ctx) drawWindowPatch(ctx, at.x, at.y, SPAN, lens);
  });
  const height = $derived((zoom ? SIZE + 8 : 0) + (hint ? 46 : 30));
  const left = $derived(at ? (at.x + 18 + 128 > innerWidth ? at.x - 18 - 128 : at.x + 18) : 0);
  const top = $derived(at ? (at.y + 18 + height > innerHeight ? at.y - 18 - height : at.y + 18) : 0);
</script>

{#if at}<div class="sampler-lens" popover="manual" bind:this={lens} aria-hidden="true" data-testid="sampler-lens"
  style:left={`${Math.max(4, left)}px`} style:top={`${Math.max(4, top)}px`}>
  {#if zoom}
    <span class="zoom" data-testid="sampler-zoom"><canvas bind:this={view} width={SIZE} height={SIZE}></canvas><i></i></span>
  {/if}
  <span class="chip"><span class="swatch" style:background={color}></span><span data-testid="sampler-color">{(color ?? '').toUpperCase()}</span></span>
  {#if hint}<span class="hint">{hint}</span>{/if}
</div>{/if}

<style>
  .sampler-lens { position: fixed; inset: auto; margin: 0; padding: 4px; width: 128px; box-sizing: border-box; overflow: hidden;
    border: 1px solid #555a6b; border-radius: 5px; background: #22252f; color: #dfe2ea; font-size: 12px;
    pointer-events: none; box-shadow: 0 4px 12px #0008; }
  .sampler-lens:popover-open { display: grid; gap: 4px; justify-items: center; }
  .zoom { position: relative; display: block; width: 99px; height: 99px; border: 1px solid #0009; border-radius: 3px; overflow: hidden; }
  .zoom canvas { display: block; width: 99px; height: 99px; image-rendering: pixelated; }
  /* The pixel a click takes. */
  .zoom i { position: absolute; left: 44px; top: 44px; width: 9px; height: 9px; border: 1px solid #fff; outline: 1px solid #000; }
  .chip { display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; font-family: ui-monospace, monospace; }
  .swatch { width: 18px; height: 18px; border: 1px solid #fff8; border-radius: 3px; }
  .hint { max-width: 112px; font-size: 10px; opacity: .75; text-align: center; white-space: normal; line-height: 1.2; overflow-wrap: anywhere; }
</style>
