<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  // The one button style for property panels. `primary` is for the main
  // action of a section, `danger` for destructive ones, `quiet` for small
  // secondary actions that sit beside a field. `wide` fills the row.
  let {
    variant = 'default',
    wide = false,
    tooltip,
    type = 'button',
    children,
    class: extra = '',
    ...rest
  }: HTMLButtonAttributes & {
    variant?: 'default' | 'primary' | 'danger' | 'quiet';
    wide?: boolean;
    tooltip?: string;
    children: Snippet;
  } = $props();
</script>

<button {...rest} {type} title={tooltip ?? rest.title} class={['prop-button', variant !== 'default' && variant, wide && 'wide', extra]}
  >{@render children()}</button
>
