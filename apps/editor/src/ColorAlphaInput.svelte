<script lang="ts">
  import { isPaintColor, paintAlpha, paintRgb, withPaintAlpha } from '../../../packages/document/src/paint-color';
  import { pickedPaint } from './color-picker';

  /** A color well with an Alpha % field, for artwork paint (#RRGGBB or #RRGGBBAA).
   * The color input keeps the given aria-label; the alpha field adds " alpha". */
  let { value, label, disabled = false, title, onchange }: {
    value: string;
    label: string;
    disabled?: boolean;
    title?: string;
    onchange: (color: string) => void;
  } = $props();
  const valid = $derived(isPaintColor(value));
  const rgb = $derived(valid ? paintRgb(value).toLowerCase() : '#000000');
  const alpha = $derived(valid ? Math.round(paintAlpha(value) * 100) : 100);

  function setAlpha(input: HTMLInputElement) {
    const percent = input.valueAsNumber;
    if (!Number.isFinite(percent)) { input.value = String(alpha); return; }
    const next = withPaintAlpha(rgb, Math.max(0, Math.min(100, percent)) / 100);
    input.value = String(Math.round(paintAlpha(next) * 100));
    if (next !== value) onchange(next);
  }
</script>

<span class="color-alpha" {title}>
  <input type="color" aria-label={label} value={rgb} {disabled} data-paint={valid ? value : rgb}
    onchange={(event) => { const next = pickedPaint(event.currentTarget, valid ? paintAlpha(value) : 1); if (next !== value) onchange(next); }} />
  <input type="number" class="alpha" aria-label={`${label} alpha`} title="Alpha %" min="0" max="100" step="1"
    value={alpha} {disabled} onchange={(event) => setAlpha(event.currentTarget)} /><span class="unit">%</span>
</span>

<style>
  .color-alpha { display: inline-flex; align-items: center; gap: .25rem; min-width: 0; }
  .alpha { width: 4.6em; min-width: 0; }
  .unit { opacity: .75; }
</style>
