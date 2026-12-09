<script lang="ts">
  import type { Snippet } from 'svelte';
  // An ⓘ marker that shows longer help on hover or keyboard focus, so
  // explanations stay available without filling the panel.
  let { children }: { children: Snippet } = $props();
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex (focus shows the help to keyboard users) -->
<span class="prop-help" tabindex="0" role="note"
  ><span class="prop-help-icon" aria-hidden="true">i</span><span class="prop-help-text">{@render children()}</span></span
>
