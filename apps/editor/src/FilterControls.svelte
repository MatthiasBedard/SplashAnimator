<script lang="ts">
  import { MAX_FILTER_BLUR, MAX_FILTER_DISTANCE, MAX_FILTER_STOPS, validInstanceFilter,
    type FilterField, type FilterStop, type InstanceFilters } from '../../../packages/document/src/filters';
  import NumberSlider from './NumberSlider.svelte';

  // One editor for every filter: it shows the settings the filter's value carries.
  let { field, label, value, disabled, scope, onchange }: {
    field: FilterField; label: string; value: NonNullable<InstanceFilters[FilterField]>;
    disabled: boolean; scope: unknown;
    onchange: (value: NonNullable<InstanceFilters[FilterField]>) => void;
  } = $props();

  type Settings = {
    blurX?: number; blurY?: number; strength?: number; quality?: 1 | 2 | 3; angle?: number; distance?: number;
    color?: string; opacity?: number; inner?: true; knockout?: true; hideObject?: true;
    highlight?: string; highlightOpacity?: number; shadow?: string; shadowOpacity?: number;
    type?: 'inner' | 'outer' | 'full'; stops?: FilterStop[];
    brightness?: number; contrast?: number; saturation?: number; hue?: number;
  };
  const settings = $derived(value as Settings);
  const has = (name: keyof Settings) => name in settings;
  const strengthMax = $derived((settings.strength ?? 0) > 10 ? 25500 : 1000);

  function set(patch: Settings) {
    if (disabled) return;
    const next: Record<string, unknown> = { ...settings, ...patch };
    // Switches and full opacity are saved only when they differ from the default.
    for (const [name, entry] of Object.entries(next))
      if (entry === undefined || entry === false || (/opacity$/i.test(name) && entry === 1)) delete next[name];
    if (validInstanceFilter(field, next)) onchange(next as NonNullable<InstanceFilters[FilterField]>);
  }
  const number = (name: keyof Settings, min: number, max: number, scale = 1) => (next: number) => {
    if (Number.isFinite(next) && next >= min && next <= max) set({ [name]: next / scale });
  };
  const color = (name: 'color' | 'highlight' | 'shadow') => (event: Event) => {
    const next = (event.currentTarget as HTMLInputElement).value;
    if (/^#[0-9a-f]{6}$/i.test(next)) set({ [name]: next });
  };
  const flag = (name: 'inner' | 'knockout' | 'hideObject') => (event: Event) =>
    set({ [name]: (event.currentTarget as HTMLInputElement).checked || undefined });

  function setStop(index: number, patch: Partial<FilterStop>) {
    const stops = (settings.stops ?? []).map((stop, at) => {
      const next = at === index ? { ...stop, ...patch } : { ...stop };
      if (next.opacity === 1) delete next.opacity;
      return next;
    });
    set({ stops: stops.sort((a, b) => a.offset - b.offset) });
  }
  function addStop() {
    const stops = settings.stops ?? [];
    // The new color goes in the widest gap between two colors.
    let at = 1;
    for (let i = 2; i < stops.length; i++)
      if (stops[i].offset - stops[i - 1].offset > stops[at].offset - stops[at - 1].offset) at = i;
    const stop = { offset: (stops[at - 1].offset + stops[at].offset) / 2, color: stops[at].color };
    set({ stops: [...stops.slice(0, at), stop, ...stops.slice(at)] });
  }
</script>

{#if has('brightness')}
  <NumberSlider label={label + ' brightness'} caption="Brightness" value={settings.brightness ?? 0} min={-100} max={100}
    {disabled} {scope} onchange={number('brightness', -100, 100)} />
  <NumberSlider label={label + ' contrast'} caption="Contrast" value={settings.contrast ?? 0} min={-100} max={100}
    {disabled} {scope} onchange={number('contrast', -100, 100)} />
  <NumberSlider label={label + ' saturation'} caption="Saturation" value={settings.saturation ?? 0} min={-100} max={100}
    {disabled} {scope} onchange={number('saturation', -100, 100)} />
  <NumberSlider label={label + ' hue'} caption="Hue °" value={settings.hue ?? 0} min={-180} max={180}
    {disabled} {scope} onchange={number('hue', -180, 180)} />
{:else}
  <NumberSlider label={label + ' blur X'} caption="Blur X px" value={settings.blurX ?? 0} min={0} max={MAX_FILTER_BLUR}
    {disabled} {scope} onchange={number('blurX', 0, MAX_FILTER_BLUR)} />
  <NumberSlider label={label + ' blur Y'} caption="Blur Y px" value={settings.blurY ?? 0} min={0} max={MAX_FILTER_BLUR}
    {disabled} {scope} onchange={number('blurY', 0, MAX_FILTER_BLUR)} />
  <NumberSlider label={label + ' strength'} caption="Strength %" value={Math.round((settings.strength ?? 0) * 100)} min={0} max={strengthMax}
    {disabled} {scope} onchange={number('strength', 0, strengthMax, 100)} />
  <label class="property-line">Quality
    <select aria-label={label + ' quality'} value={String(settings.quality ?? 1)} {disabled}
      onchange={event => {
        const next = Number(event.currentTarget.value);
        if (next === 1 || next === 2 || next === 3) set({ quality: next });
      }}>
      <option value="1">Low</option>
      <option value="2">Medium</option>
      <option value="3">High</option>
    </select>
  </label>
  {#if has('angle')}
    <NumberSlider label={label + ' angle'} caption="Angle °" value={settings.angle ?? 0} min={0} max={360}
      {disabled} {scope} onchange={number('angle', 0, 360)} />
    <NumberSlider label={label + ' distance'} caption="Distance px" value={settings.distance ?? 0} min={-MAX_FILTER_DISTANCE} max={MAX_FILTER_DISTANCE}
      {disabled} {scope} onchange={number('distance', -MAX_FILTER_DISTANCE, MAX_FILTER_DISTANCE)} />
  {/if}
  {#if has('color')}
    <label class="property-line">Color<input type="color" aria-label={label + ' color'} value={settings.color} {disabled} onchange={color('color')} /></label>
    <NumberSlider label={label + ' color opacity'} caption="Color opacity %" value={Math.round((settings.opacity ?? 1) * 100)} min={0} max={100}
      {disabled} {scope} onchange={number('opacity', 0, 100, 100)} />
  {/if}
  {#if has('highlight')}
    <label class="property-line">Highlight<input type="color" aria-label={label + ' highlight color'} value={settings.highlight} {disabled} onchange={color('highlight')} /></label>
    <NumberSlider label={label + ' highlight opacity'} caption="Highlight opacity %" value={Math.round((settings.highlightOpacity ?? 1) * 100)} min={0} max={100}
      {disabled} {scope} onchange={number('highlightOpacity', 0, 100, 100)} />
    <label class="property-line">Shadow<input type="color" aria-label={label + ' shadow color'} value={settings.shadow} {disabled} onchange={color('shadow')} /></label>
    <NumberSlider label={label + ' shadow opacity'} caption="Shadow opacity %" value={Math.round((settings.shadowOpacity ?? 1) * 100)} min={0} max={100}
      {disabled} {scope} onchange={number('shadowOpacity', 0, 100, 100)} />
  {/if}
  {#if settings.stops}
    <div class="stops" role="group" aria-label={label + ' gradient'}>
      {#each settings.stops as stop, index (index)}
        <div class="stop">
          <input type="color" aria-label={`${label} gradient color ${index + 1}`} value={stop.color} {disabled}
            onchange={event => { const next = event.currentTarget.value; if (/^#[0-9a-f]{6}$/i.test(next)) setStop(index, { color: next }); }} />
          <label>At<input type="number" aria-label={`${label} gradient color ${index + 1} position`} min="0" max="100" step="1"
            value={Math.round(stop.offset * 100)} {disabled}
            onchange={event => { const next = Number(event.currentTarget.value); if (event.currentTarget.value !== '' && next >= 0 && next <= 100) setStop(index, { offset: next / 100 }); }} />%</label>
          <label>Opacity<input type="number" aria-label={`${label} gradient color ${index + 1} opacity`} min="0" max="100" step="1"
            value={Math.round((stop.opacity ?? 1) * 100)} {disabled}
            onchange={event => { const next = Number(event.currentTarget.value); if (event.currentTarget.value !== '' && next >= 0 && next <= 100) setStop(index, { opacity: next / 100 }); }} />%</label>
          <button type="button" aria-label={`Remove ${label.toLowerCase()} gradient color ${index + 1}`} title="Remove color"
            disabled={disabled || settings.stops.length <= 2}
            onclick={() => set({ stops: settings.stops!.filter((_, at) => at !== index) })}>×</button>
        </div>
      {/each}
      <button type="button" disabled={disabled || settings.stops.length >= MAX_FILTER_STOPS} onclick={addStop}>Add gradient color</button>
    </div>
  {/if}
  {#if has('type')}
    <label class="property-line">Type
      <select aria-label={label + ' type'} value={settings.type} {disabled}
        onchange={event => {
          const next = event.currentTarget.value;
          if (next === 'inner' || next === 'outer' || next === 'full') set({ type: next });
        }}>
        <option value="inner">Inner</option>
        <option value="outer">Outer</option>
        <option value="full">Full</option>
      </select>
    </label>
  {/if}
  {#if field === 'instanceShadow' || field === 'instanceGlow'}
    <label class="property-line">{field === 'instanceShadow' ? 'Inner shadow' : 'Inner glow'}
      <input type="checkbox" aria-label={label + ' inner'} checked={!!settings.inner} {disabled} onchange={flag('inner')} /></label>
  {/if}
  <label class="property-line">Knockout
    <input type="checkbox" aria-label={label + ' knockout'} checked={!!settings.knockout} {disabled} onchange={flag('knockout')} /></label>
  {#if field === 'instanceShadow'}
    <label class="property-line">Hide object
      <input type="checkbox" aria-label={label + ' hide object'} checked={!!settings.hideObject} {disabled} onchange={flag('hideObject')} /></label>
  {/if}
{/if}

<style>
  select { max-width: 100%; min-width: 0; }
  .stops { display: flex; flex-direction: column; gap: 4px; margin: 6px 0; }
  .stop { display: flex; align-items: center; gap: 6px; }
  .stop label { display: flex; align-items: center; gap: 3px; }
  .stop input[type='number'] { width: 4.2em; }
  .stop button { min-width: 24px; padding: 0 4px; }
</style>
