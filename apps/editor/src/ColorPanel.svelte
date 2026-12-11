<script lang="ts">
  import { tick } from 'svelte';
  import { normalizeSwatch, STARTER_SWATCHES, type ColorTarget } from './color-swatches';
  import { palette as store, savePalette, swapSwatches } from './palette-store.svelte';
  import SwatchGrid from './SwatchGrid.svelte';
  import { accessibility } from './accessibility.svelte';
  import { swatchLabel } from './color-names';
  const nameId = $props.id();
  import { paintAlpha, paintRgb, withPaintAlpha } from '../../../packages/document/src/paint-color';
  import type { Gradient } from '../../../packages/document/src';
  import GradientBar from './GradientBar.svelte';
  import { PropNumber } from './properties';
  import { pickedPaint } from './color-picker';
  import { gradientCss } from './gradient-style';

  let { targets, scope, projectColors }: {
    targets: ColorTarget[];
    scope: string;
    projectColors: () => string[];
  } = $props();
  const palette = $derived(store.colors);
  let choice = $state('');
  let editing = $state(false);
  let slot = $state(0);
  let projectOpen = $state(false);
  let search = $state('');
  let visibleCount = $state(64);
  const target = $derived(targets.find(item => item.id === choice) ?? targets[0]);
  // Gradient fills and strokes edit the selected pointer's color, as in Flash.
  const paint = $derived(target.paint);
  const gradient = $derived(paint && (paint.type === 'linear' || paint.type === 'radial') ? paint.gradient : undefined);
  let pointer = $state(0);
  const stopIndex = $derived(gradient ? Math.max(0, Math.min(pointer, gradient.stops.length - 1)) : 0);
  const stop = $derived(!editing ? gradient?.stops[stopIndex] : undefined);
  const targetColor = $derived(stop ? withPaintAlpha(stop.color, stop.opacity ?? 1)
    : normalizeSwatch(target.color) ?? '#000000');
  const current = $derived(editing ? palette[slot] ?? targetColor : targetColor);
  const canApply = $derived(stop ? !!paint?.setGradient : !!target.apply);
  // Swatches and the hex field carry alpha only for artwork targets.
  const alphaAllowed = $derived(editing || !!stop || !!target.alpha);
  const currentAlpha = $derived(Math.round(paintAlpha(current) * 100));
  const projectPalette = $derived(projectOpen ? projectColors() : []);
  const hits = $derived(projectPalette.filter(color => color.includes(search.trim().toLowerCase())));
  let invalid = $state(false);

  const save = savePalette;
  let panel = $state<HTMLDivElement>();
  /** Right-click Edit: select the swatch in edit mode and open the picker on it. */
  async function editSwatch(index: number) {
    editing = true;
    slot = index;
    invalid = false;
    await tick();
    panel?.querySelector<HTMLInputElement>('input[aria-label="Palette swatch color"]')?.click();
  }
  function removeSwatch(index: number) {
    save(palette.filter((_, i) => i !== index));
    if (slot > index || slot >= palette.length) slot = Math.max(0, slot - 1);
  }
  function swap(from: number, to: number) {
    save(swapSwatches(palette, from, to));
    if (slot === from) slot = to;
    else if (slot === to) slot = from;
  }
  function apply(raw: string) {
    let color = normalizeSwatch(raw);
    // RGB-only targets take the swatch's color without its alpha.
    if (color && !alphaAllowed) color = paintRgb(color);
    invalid = !color;
    if (!color || color === current) return;
    if (!editing && stop && gradient) {
      const opacity = paintAlpha(color);
      paint?.setGradient?.({ ...gradient, stops: gradient.stops.map((item, index) => index !== stopIndex ? item : {
        offset: item.offset, color: paintRgb(color), ...(opacity === 1 ? {} : { opacity }) }) });
      return;
    }
    if (!editing) { target.apply?.(color); return; }
    const replaced = palette.length ? palette.map((item, index) => index === slot ? color : item) : [color];
    const next = [...new Set(replaced)];
    save(next);
    slot = next.indexOf(color);
  }
</script>

<div class="color-panel" role="group" aria-label="Color controls" bind:this={panel}>
  <label class="target">Edit color for
    <select aria-label="Color target" value={target.id} disabled={editing} onchange={event => {
      choice = event.currentTarget.value;
      invalid = false;
    }}>
      {#each targets as item (item.id)}<option value={item.id}>{item.label}</option>{/each}
    </select>
  </label>
  {#if paint && !editing}
    <label class="target">Color type
      <select aria-label="Color type" value={paint.type} disabled={!paint.setType}
        onchange={event => paint.setType?.(event.currentTarget.value as typeof paint.type)}>
        {#each paint.types as type (type)}
          <option value={type} disabled={type === 'bitmap'}>{({ none: 'None', solid: 'Solid color', linear: 'Linear gradient',
            radial: 'Radial gradient', bitmap: 'Bitmap fill' })[type]}</option>
        {/each}
      </select>
    </label>
  {/if}
  {#if gradient && !editing}
    {@const setGradient = (next: Gradient) => paint?.setGradient?.(next)}
    <div class="gradient-options">
      <div class="flow" role="group" aria-label="Flow">
        <span>Flow</span>
        {#each [['pad', 'Extend'], ['reflect', 'Reflect'], ['repeat', 'Repeat']] as [mode, name] (mode)}
          <button type="button" aria-label={`Flow ${name}`} title={`${name} color past the gradient ends`}
            aria-pressed={(gradient.spread ?? 'pad') === mode} disabled={!paint?.setGradient}
            onclick={() => {
              const { spread: _spread, ...rest } = gradient;
              void _spread;
              setGradient(mode === 'pad' ? rest : { ...rest, spread: mode as 'reflect' | 'repeat' });
            }}>{name}</button>
        {/each}
      </div>
      <label class="linear-rgb"><input type="checkbox" aria-label="Linear RGB" checked={!!gradient.linearRGB}
        disabled={!paint?.setGradient} onchange={event => {
          const { linearRGB: _linear, ...rest } = gradient;
          void _linear;
          setGradient(event.currentTarget.checked ? { ...rest, linearRGB: true } : rest);
        }} />Linear RGB</label>
    </div>
    <div class="gradient-preview" style:--preview={gradientCss(gradient)} aria-hidden="true"></div>
    <GradientBar {gradient} bind:selected={pointer} disabled={!paint?.setGradient} onchange={setGradient} />
  {/if}
  {#key `${scope}/${target.id}/${editing}/${slot}/${current}`}
    <div class="color-entry" class:named={accessibility.colorBlindSwatches}>
      <input type="color" aria-label={editing ? 'Palette swatch color' : 'Paint color'} value={paintRgb(current)}
        disabled={!editing && !canApply} data-paint={alphaAllowed ? current : undefined}
        onchange={event => apply(pickedPaint(event.currentTarget, paintAlpha(current)))} />
      <label><span class="prop-label">Hex</span>
        <span class="hex-field">
          <input type="text" aria-label={editing ? 'Palette swatch hex' : 'Paint hex'} value={current.toUpperCase()}
            disabled={!editing && !canApply} spellcheck="false" maxlength={alphaAllowed ? 9 : 7}
            aria-describedby={accessibility.colorBlindSwatches ? nameId : undefined}
            title={accessibility.colorBlindSwatches ? swatchLabel(current).name : undefined}
            oninput={() => invalid = false} onkeydown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }}
            onchange={event => { apply(event.currentTarget.value); }} />
          {#if accessibility.colorBlindSwatches}<span class="color-name" id={nameId}>{swatchLabel(current).name}</span>{/if}
        </span>
      </label>
      {#if alphaAllowed}
        <div class="alpha">
          <PropNumber tooltip="Opacity of the color, from 0 (clear) to 100 (solid)." label="Alpha %" ariaLabel={editing ? 'Palette swatch alpha' : 'Paint alpha'} int min={0} max={100} default={100}
            stacked={!accessibility.colorBlindSwatches} value={currentAlpha} disabled={!editing && !canApply}
            onchange={percent => apply(withPaintAlpha(current, percent / 100))} />
        </div>
      {/if}
    </div>
  {/key}
  {#if invalid}<p class="color-error" role="status">{alphaAllowed ? 'Enter a hex color such as #2389ED, or #2389ED80 with alpha.' : 'Enter a hex color such as #2389ED.'}</p>{/if}

  <div class="swatch-header">
    <span>Palette</span>
    <button type="button" aria-pressed={editing} onclick={() => { editing = !editing; invalid = false; }}>
      {editing ? 'Done editing' : 'Edit swatches'}
    </button>
  </div>
  <SwatchGrid colors={palette} label="Palette swatches" prefix="Palette"
    pressed={(color, index) => editing ? slot === index : current === color} disabled={!editing && !canApply}
    onpick={(color, index) => { if (editing) { slot = index; invalid = false; } else apply(color); }}
    menu={{ edit: editSwatch, remove: removeSwatch }} reorder={editing ? swap : undefined} />
  <div class="palette-actions">
    {#if editing}
      <button type="button" disabled={!palette.length} onclick={() => {
        save(palette.filter((_, index) => index !== slot));
        slot = Math.max(0, Math.min(slot, palette.length - 1));
      }}>Remove swatch</button>
      <button type="button" onclick={() => { save([...STARTER_SWATCHES]); slot = 0; }}>Reset palette</button>
    {:else}
      <button type="button" disabled={palette.includes(current)} onclick={() => save([...palette, current])}>Add current color</button>
    {/if}
  </div>

  <details ontoggle={event => projectOpen = event.currentTarget.open}>
    <summary>Project colors</summary>
    {#if projectOpen}
      <input type="search" aria-label="Search project colors" placeholder="Search hex colors" bind:value={search}
        oninput={() => visibleCount = 64} />
      {#if hits.length}
        <SwatchGrid colors={hits.slice(0, visibleCount)} label="Project swatches" prefix="Project"
          pressed={color => current === color} disabled={!editing && !canApply} onpick={color => apply(color)} />
      {:else}<p class="color-error">{search ? 'No matching colors.' : 'No project colors yet.'}</p>{/if}
      {#if hits.length > visibleCount}<button type="button" onclick={() => visibleCount += 64}>Show more colors</button>{/if}
    {/if}
  </details>
</div>

<style>
  .color-panel, .target { display: grid; gap: .4rem; min-width: 0; }
  .color-panel label { min-width: 0; }
  .target select, input[type='search'] { width: 100%; min-width: 0; }
  .color-entry { display: grid; grid-template-columns: 2.6rem minmax(0, 1fr) auto; gap: .55rem; align-items: end; }
  .color-entry .alpha :global(input) { width: 4.2em; height: 1.8rem; }
  .color-entry .alpha :global(.prop-scrub) { height: 1.8rem; box-sizing: border-box; }
  /* Alpha's row drops the usual row margin and gap so its label and field line up with Hex beside it. */
  .color-entry .alpha :global(.prop-row) { padding: 0; margin: 0; min-height: 0; gap: .2rem; }
  /* With color names on, the hex field takes the full row and Alpha % moves below it. */
  .color-entry.named { grid-template-columns: 2.6rem minmax(0, 1fr); }
  .color-entry.named .alpha { grid-column: 2; }
  .color-entry.named .alpha :global(.prop-row) { justify-content: start; gap: .5rem; }
  .color-entry label { display: grid; gap: .2rem; }
  .color-entry input { min-width: 0; width: 100%; height: 1.8rem; }
  .color-entry input[type='text'] { font-family: ui-monospace, monospace; box-sizing: border-box; }
  /* Color-blind mode names the color inside the hex field, after the code. */
  .hex-field { position: relative; display: block; min-width: 0; }
  .hex-field input { display: block; }
  .color-name { position: absolute; right: 7px; top: 50%; transform: translateY(-50%); max-width: calc(100% - 11ch - 10px);
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap; pointer-events: none; font-size: 11px; font-weight: 600; opacity: .8; }

  .swatch-header, .palette-actions { display: flex; flex-wrap: wrap; align-items: center; gap: .4rem; }
  .swatch-header { justify-content: space-between; }
  details > :not(summary) { margin-top: .4rem; }
  .gradient-options { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: .4rem; }
  .flow { display: flex; align-items: center; gap: .2rem; }
  .flow span { margin-right: .2rem; }
  .flow button { padding: .1rem .35rem; }
  .flow button[aria-pressed='true'] { outline: 1px solid currentColor; }
  .linear-rgb { display: flex; align-items: center; gap: .25rem; }
  .gradient-preview { height: 42px; border: 1px solid #8888; border-radius: 2px;
    background: var(--preview), repeating-conic-gradient(#bbb 0 25%, #fff 0 50%) 0 0 / 8px 8px; }
  .color-error { margin: 0; grid-column: 1 / -1; }
</style>
