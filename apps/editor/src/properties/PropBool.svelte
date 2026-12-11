<script lang="ts">
  // On/off property: a checkbox with its label to the right, the usual layout
  // for toggles in a narrow panel.
  let {
    label,
    tooltip,
    ariaLabel,
    checked = $bindable(false),
    disabled = false,
    indeterminate = false,
    onchange,
  }: {
    label: string;
    tooltip?: string;
    ariaLabel?: string;
    checked?: boolean;
    disabled?: boolean;
    /** Shows a mixed state, as for text whose characters differ. */
    indeterminate?: boolean;
    onchange?: (checked: boolean) => void;
  } = $props();
</script>

<label class="prop-bool" class:disabled class:has-tip={!!tooltip} title={tooltip}>
  <input
    type="checkbox"
    aria-label={ariaLabel}
    {disabled}
    {checked}
    {indeterminate}
    onchange={(e) => {
      checked = e.currentTarget.checked;
      onchange?.(checked);
    }}
  /><span>{label}</span>
</label>
