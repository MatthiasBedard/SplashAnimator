<script lang="ts">
  import type { Snippet } from 'svelte';
  // One property line: label on the left, control on the right. The tooltip
  // shows on hover anywhere over the row. `stacked` puts the control under the
  // label for wide controls such as long text.
  let {
    label,
    tooltip,
    forId,
    stacked = false,
    disabled = false,
    children,
  }: {
    label: string;
    tooltip?: string;
    forId?: string;
    stacked?: boolean;
    disabled?: boolean;
    children: Snippet;
  } = $props();
</script>

<div class="prop-row" class:stacked class:disabled title={tooltip}>
  <label class="prop-label" class:has-tip={!!tooltip} for={forId}>{label}</label>
  <div class="prop-control">{@render children()}</div>
</div>
