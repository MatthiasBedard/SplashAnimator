<script lang="ts">
  import type { Snippet } from 'svelte';
  // A titled block of related properties inside a panel. Collapsible groups
  // remember nothing between sessions; pass `open` to start expanded.
  let {
    title,
    tooltip,
    collapsible = false,
    open = $bindable(false),
    disabled = false,
    children,
  }: {
    title: string;
    tooltip?: string;
    collapsible?: boolean;
    open?: boolean;
    disabled?: boolean;
    children: Snippet;
  } = $props();
</script>

{#if collapsible}
  <details class="prop-group collapsible" bind:open>
    <summary title={tooltip}>{title}</summary>
    <fieldset class="prop-group-body" {disabled}>{@render children()}</fieldset>
  </details>
{:else}
  <fieldset class="prop-group" {disabled}>
    <legend title={tooltip}>{title}</legend>
    {@render children()}
  </fieldset>
{/if}
