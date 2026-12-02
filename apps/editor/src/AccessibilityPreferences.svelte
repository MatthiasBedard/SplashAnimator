<script lang="ts">
  import { accessibility, setColorBlindSwatches } from './accessibility.svelte';
</script>

<div class="preference-fields">
  <label>Color-blind color palette
    <input type="checkbox" aria-label="Color-blind color palette" checked={accessibility.colorBlindSwatches}
      onchange={event => setColorBlindSwatches(event.currentTarget.checked)} /></label>
  <p class="hint">Shows wider swatches in the color picker and the Color panel, labeled with each color's name, or
    with its basic color (such as Blue or Brown) and hex code.</p>
</div>
