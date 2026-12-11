<script lang="ts">
  import PropBool from './PropBool.svelte';
  import PropChoice from './PropChoice.svelte';
  import PropNumber from './PropNumber.svelte';
  import PropText from './PropText.svelte';
  import type { PropertyDef } from './property-types';
  // Renders any property from its description, so a panel can be a list of
  // definitions: <Property def={{ type: 'int', label: 'Sides', min: 3, max: 32 }} bind:value={sides} />
  let {
    def,
    value = $bindable(),
    onchange,
  }: { def: PropertyDef; value?: unknown; onchange?: (value: never) => void } = $props();
  const changed = (next: unknown) => {
    value = next;
    (onchange as ((value: unknown) => void) | undefined)?.(next);
  };
</script>

{#if def.type === 'number' || def.type === 'int'}
  <PropNumber
    label={def.label}
    tooltip={def.tooltip}
    ariaLabel={def.ariaLabel}
    disabled={def.disabled}
    int={def.type === 'int'}
    min={def.min}
    max={def.max}
    step={def.step}
    default={def.default}
    unit={def.unit}
    live={def.live}
    value={value as number}
    onchange={changed}
  />
{:else if def.type === 'text' || def.type === 'longText'}
  <PropText
    label={def.label}
    tooltip={def.tooltip}
    ariaLabel={def.ariaLabel}
    disabled={def.disabled}
    long={def.type === 'longText'}
    placeholder={def.placeholder}
    maxLength={def.maxLength}
    value={value as string}
    onchange={changed}
  />
{:else if def.type === 'bool'}
  <PropBool
    label={def.label}
    tooltip={def.tooltip}
    ariaLabel={def.ariaLabel}
    disabled={def.disabled}
    checked={value as boolean}
    onchange={changed}
  />
{:else if def.type === 'choice'}
  <PropChoice
    label={def.label}
    tooltip={def.tooltip}
    ariaLabel={def.ariaLabel}
    disabled={def.disabled}
    options={def.options}
    {value}
    onchange={changed}
  />
{/if}
