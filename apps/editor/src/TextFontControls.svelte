<script lang="ts">
  import { describeFontStack } from './font-catalog';
  import { onMount } from 'svelte';
  import { PropButton, PropNote, PropRow, PropText } from './properties';
  import { discoverLocalFonts, discoverLocalFontsOnce, fontCatalog } from './font-catalog.svelte';

  let { font, label = 'Custom font family', choiceLabel = 'Text font', disabled = false, embedded = [], discover = true, change }: {
    font?: string;
    label?: string;
    choiceLabel?: string;
    disabled?: boolean;
    embedded?: readonly string[];
    /** Show the Discover installed fonts button here; the Text panel puts it at its bottom instead. */
    discover?: boolean;
    change: (value: string) => void;
  } = $props();

  // The first time a font list opens, installed fonts are looked up in the background.
  onMount(() => { void discoverLocalFontsOnce(); });

  const presets = [
    ['sans-serif', 'Sans serif'], ['serif', 'Serif'], ['monospace', 'Monospace'],
  ] as const;
  const suggestions = $derived(fontCatalog.state === 'ready' ? fontCatalog.families : ['Arial', 'Georgia']);
  const choices = $derived([...presets.map(([name]) => name), ...embedded, ...suggestions]);
  const selected = $derived(choices.find(name => name.toLowerCase() === font?.trim().toLowerCase()) ?? '');
  const resolution = $derived(fontCatalog.state === 'ready' ? describeFontStack(font, [...embedded, ...fontCatalog.families]) : undefined);
</script>

<PropText label="Font family" ariaLabel={label} placeholder="Mixed" value={font ?? ''} {disabled}
  tooltip="A font family name, or a comma-separated fallback list." onchange={value => change(value.trim())} />
<PropRow label="Choose font" {disabled}>
  <select class="prop-select" aria-label={choiceLabel} value={selected} {disabled}
    onchange={(event) => { if (event.currentTarget.value) change(event.currentTarget.value); }}>
    <option value="">Choose a family</option>
    <optgroup label="Generic families">
      {#each presets as [value, name] (value)}<option {value}>{name}</option>{/each}
    </optgroup>
    {#if embedded.length}
      <optgroup label="Embedded project fonts">
        {#each embedded as name (name)}<option value={name}>{name}</option>{/each}
      </optgroup>
    {/if}
    {#if suggestions.length}
      <optgroup label={fontCatalog.state === 'ready' ? 'Discovered families' : 'Common families'}>
        {#each suggestions as name (name)}<option value={name}>{name}</option>{/each}
      </optgroup>
    {/if}
  </select>
</PropRow>
{#if discover}<PropButton wide onclick={discoverLocalFonts} disabled={fontCatalog.state === 'loading'}>
  Discover installed fonts
</PropButton>{/if}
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
