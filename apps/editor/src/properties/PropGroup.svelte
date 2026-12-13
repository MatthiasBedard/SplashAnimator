<script lang="ts">
  import type { Snippet } from 'svelte';
  // A section belongs to the inspector, independently of the selected object.
  function storedOpen(title: string, fallback: boolean) {
    try {
      const saved = localStorage.getItem('splash.properties.open.' + title);
      return saved === null ? fallback : saved === 'true';
    } catch {
      return fallback;
    }
  }
  let {
    title,
    tooltip,
    collapsible = false,
    open = $bindable(),
    defaultOpen = false,
    disabled = false,
    children,
  }: {
    title: string;
    tooltip?: string;
    collapsible?: boolean;
    open?: boolean;
    defaultOpen?: boolean;
    disabled?: boolean;
    children: Snippet;
  } = $props();
  function toggle(event: Event & { currentTarget: HTMLDetailsElement }) {
    open = event.currentTarget.open;
    try {
      localStorage.setItem('splash.properties.open.' + title, String(open));
    } catch {
      // The current panel still works when storage is unavailable.
    }
  }
</script>

{#if collapsible}
  <details class="prop-group collapsible" open={open ?? storedOpen(title, defaultOpen)} ontoggle={toggle}>
    <summary title={tooltip}>{title}</summary>
    <fieldset class="prop-group-body" {disabled}>{@render children()}</fieldset>
  </details>
{:else}
  <fieldset class="prop-group" {disabled}>
    <legend title={tooltip}>{title}</legend>
    {@render children()}
  </fieldset>
{/if}
