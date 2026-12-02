<script lang="ts">
  import { blurAxes, type Blur } from '../../../packages/document/src/blur';
  import NumberSlider from './NumberSlider.svelte';

  let { value = 0, label = 'Blur', caption = 'Radius (px)', max, disabled, scope, onchange }: {
    value?: Blur;
    label?: string;
    caption?: string;
    max: number;
    disabled: boolean;
    scope: unknown;
    onchange: (value: Blur) => void;
  } = $props();

  const separate = $derived(typeof value === 'object');
  const axes = $derived(blurAxes(value));

  function changeAxis(axis: 'x' | 'y', next: number) {
    if (!disabled && Number.isInteger(next) && next >= 0 && next <= max)
      onchange(separate ? { ...axes, [axis]: next } : next);
  }
</script>

<label class="property-line">Blur mode
  <select aria-label={label + ' mode'} value={separate ? 'xy' : 'radius'} {disabled}
    onchange={event => {
      if (!disabled)
        onchange(event.currentTarget.value === 'xy' ? { ...axes } : Math.max(axes.x, axes.y));
    }}>
    <option value="radius">Radius</option>
    <option value="xy">X and Y</option>
  </select>
</label>
{#if separate}
  <NumberSlider label={label + ' X'} caption="X (px)" value={axes.x} min={0} {max} {disabled} {scope}
    onchange={next => changeAxis('x', next)} />
  <NumberSlider label={label + ' Y'} caption="Y (px)" value={axes.y} min={0} {max} {disabled} {scope}
    onchange={next => changeAxis('y', next)} />
{:else}
  <NumberSlider label={label + ' radius'} {caption} value={axes.x} min={0} {max} {disabled} {scope}
    onchange={next => changeAxis('x', next)} />
{/if}
