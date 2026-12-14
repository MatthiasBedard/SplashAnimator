<script lang="ts">
  import { shadeSwatches, type RecolorSettings } from './recolor-brush';

  /** The darker and lighter shades of the Replace and shade brush, darkest first. The middle
   * swatch is the unchanged color and cannot be chosen. */
  let { settings, level, label = 'Shade', onchange }: {
    settings: Pick<RecolorSettings, 'scope' | 'target' | 'range' | 'step'>;
    level: number;
    label?: string;
    onchange: (level: number) => void;
  } = $props();
  const swatches = $derived(shadeSwatches(settings));
  const name = (value: number) => value
    ? `${Math.abs(value)} ${Math.abs(value) === 1 ? 'shade' : 'shades'} ${value < 0 ? 'darker' : 'lighter'}`
    : 'Unchanged color';
</script>

<div class="shade-strip" role="radiogroup" aria-label={label}>
  {#each swatches as swatch (swatch.level)}
    <button type="button" role="radio" class:base={!swatch.level} class:chosen={swatch.level === level}
      aria-checked={swatch.level === level} aria-label={name(swatch.level)} title={name(swatch.level)}
      disabled={!swatch.level} style:--shade={swatch.color} onclick={() => onchange(swatch.level)}></button>
  {/each}
</div>

<style>
  .shade-strip { display: flex; gap: 2px; align-items: center; min-width: 0; padding: 2px 0; }
  .shade-strip button {
    flex: 1 1 0; min-width: 12px; max-width: 30px; height: 22px; padding: 0; border-radius: 3px;
    border: 1px solid color-mix(in srgb, currentColor 35%, transparent);
    /* Checks show through a color with alpha. */
    background: linear-gradient(var(--shade), var(--shade)),
      repeating-conic-gradient(#bbb 0% 25%, #fff 0% 50%) 0 0 / 8px 8px;
    cursor: pointer;
  }
  .shade-strip button.base { height: 14px; cursor: default; opacity: 1; }
  .shade-strip button.chosen { outline: 2px solid var(--accent, #4c9aff); outline-offset: 1px; }
  .shade-strip button:focus-visible { outline: 2px solid currentColor; outline-offset: 1px; }
</style>
