<script lang="ts">
  import { describeFontStack } from './font-catalog';
  import { fontCatalog } from './font-catalog.svelte';
  import { PropNote } from './properties';

  // What font discovery found, and whether the chosen family stack is installed.
  let { font, embedded = [] }: { font?: string; embedded?: readonly string[] } = $props();
  const resolution = $derived(fontCatalog.state === 'ready' ? describeFontStack(font, [...embedded, ...fontCatalog.families]) : undefined);
</script>

{#if fontCatalog.state !== 'idle'}
  <PropNote tone="status"><span role="status" aria-label="Font availability">
    {#if fontCatalog.state === 'loading'}Checking installed fonts…
    {:else if fontCatalog.state === 'denied'}Font access was denied. Use a typed family list or a generic family.
    {:else if fontCatalog.state === 'unavailable'}Font discovery is unavailable on this host. Use a typed family list or a generic family.
    {:else if resolution?.missing.length}
      Unlisted fonts: {resolution.missing.join(', ')}.
      {#if resolution.matched}First matching family: {resolution.matched}.
      {:else}Rendering falls back to sans-serif.{/if}
    {:else}Discovered {fontCatalog.families.length} usable font families.
    {/if}
  </span></PropNote>
{/if}
