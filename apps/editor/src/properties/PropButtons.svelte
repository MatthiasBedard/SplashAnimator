<script lang="ts">
  import type { Snippet } from 'svelte';
  // A wrapping row of related buttons with even spacing.
  let { children }: { children: Snippet } = $props();
</script>

<div class="prop-buttons">{@render children()}</div>
