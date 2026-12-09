<script lang="ts">
  import type { Snippet } from 'svelte';
  // An ⓘ marker that shows longer help on hover or keyboard focus, so
  // explanations stay available without filling the panel. The text is placed
  // with fixed coordinates so scrolling panels and the stage never clip it.
  let { children }: { children: Snippet } = $props();
  let marker: HTMLSpanElement;
  let text: HTMLSpanElement;
  let place = $state('');

  function show() {
    const icon = marker.getBoundingClientRect();
    const width = Math.min(240, window.innerWidth - 16);
    const height = text.offsetHeight || 80;
    // Prefer below the icon, aligned to its right edge; stay inside the window.
    const left = Math.max(8, Math.min(icon.right + 6 - width, window.innerWidth - width - 8));
    const below = icon.bottom + 6;
    const top = below + height > window.innerHeight - 8 ? Math.max(8, icon.top - 6 - height) : below;
    place = `left:${left}px;top:${top}px;width:${width}px`;
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex (focus shows the help to keyboard users) -->
<span class="prop-help" tabindex="0" role="note" bind:this={marker} onmouseenter={show} onfocus={show}
  ><span class="prop-help-icon" aria-hidden="true">i</span><span class="prop-help-text" bind:this={text} style={place}
    >{@render children()}</span
  ></span
>
