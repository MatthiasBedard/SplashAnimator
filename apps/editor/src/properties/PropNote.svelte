<script lang="ts">
  import type { Snippet } from 'svelte';
  // Short status or help text inside a panel. Keep long explanations in
  // tooltips; a note is for what the user needs to see without hovering.
  let { tone = 'hint', children }: { tone?: 'hint' | 'status' | 'warning'; children: Snippet } = $props();
</script>

<p class={['prop-note', tone]}>{@render children()}</p>
