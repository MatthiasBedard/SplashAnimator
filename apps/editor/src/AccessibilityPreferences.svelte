<script lang="ts">
  import { accessibility, setColorBlindSwatches } from './accessibility.svelte';
  import { knownColorsFile, loadKnownColors } from './known-colors.svelte';
  import { desktop } from './storage';
</script>

<div class="preference-fields">
  <label>Color-blind color palette
    <input type="checkbox" aria-label="Color-blind color palette" checked={accessibility.colorBlindSwatches}
      onchange={event => setColorBlindSwatches(event.currentTarget.checked)} /></label>
  <p class="hint">Shows wider swatches in the color picker and the Color panel, labeled with each color's name, or
    with its basic color (such as Blue or Brown) and hex code.</p>
  {#if desktop}
    <div class="names-file" role="group" aria-label="Color names file">
      <span>Color names file</span>
      <button type="button" disabled={knownColorsFile.busy} onclick={loadKnownColors}>Reload</button>
    </div>
    {#if knownColorsFile.path}<code class="path">{knownColorsFile.path}</code>{/if}
    <p class="hint" role="status">
      {#if knownColorsFile.error}Could not read the file: {knownColorsFile.error}
      {:else if knownColorsFile.path}{knownColorsFile.loaded} names loaded{knownColorsFile.skipped
        ? `, ${knownColorsFile.skipped} entries skipped (use "#rrggbb": "Name")` : ''}.
      {/if}
      Add your own colors to this JSON file as <code>"#rrggbb": "Name"</code> pairs, then choose Reload.
    </p>
  {/if}
</div>

<style>
  .names-file { display: flex; justify-content: space-between; align-items: center; gap: 12px; min-height: 36px; }
  .path { display: block; overflow-wrap: anywhere; font-size: .85em; opacity: .85; }
</style>
