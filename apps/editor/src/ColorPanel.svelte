<script lang="ts">
  import { loadSwatches, normalizeSwatch, STARTER_SWATCHES, SWATCH_KEY, type ColorTarget } from './color-swatches';
  import { paintAlpha, paintRgb, withPaintAlpha } from '../../../packages/document/src/paint-color';
  import type { Gradient } from '../../../packages/document/src';
  import GradientBar from './GradientBar.svelte';
  import { gradientCss } from './gradient-style';

  let { targets, scope, projectColors }: {
    targets: ColorTarget[];
    scope: string;
    projectColors: () => string[];
  } = $props();
  let palette = $state(loadSwatches(localStorage));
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

  function save(next: string[]) {
    palette = next;
    try { localStorage.setItem(SWATCH_KEY, JSON.stringify(next)); }
    catch { /* Keep session swatches available when storage is unavailable. */ }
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

<div class="color-panel" role="group" aria-label="Color controls">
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
    <div class="color-entry">
      <input type="color" aria-label={editing ? 'Palette swatch color' : 'Paint color'} value={paintRgb(current)}
        disabled={!editing && !canApply} onchange={event => apply(withPaintAlpha(event.currentTarget.value, paintAlpha(current)))} />
      <label>Hex
        <input type="text" aria-label={editing ? 'Palette swatch hex' : 'Paint hex'} value={current.toUpperCase()}
          disabled={!editing && !canApply} spellcheck="false" maxlength={alphaAllowed ? 9 : 7}
          oninput={() => invalid = false} onkeydown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }}
          onchange={event => { apply(event.currentTarget.value); }} />
      </label>
      {#if alphaAllowed}
        <label class="alpha">Alpha %
          <input type="number" aria-label={editing ? 'Palette swatch alpha' : 'Paint alpha'} min="0" max="100" step="1"
            value={currentAlpha} disabled={!editing && !canApply}
            onchange={event => {
              const percent = event.currentTarget.valueAsNumber;
              if (!Number.isFinite(percent)) { event.currentTarget.value = String(currentAlpha); return; }
              apply(withPaintAlpha(current, Math.max(0, Math.min(100, percent)) / 100));
            }} />
        </label>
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
  <div class="swatches" role="group" aria-label="Palette swatches">
    {#each palette as color, index (color)}
      <button type="button" class="swatch" style:--swatch={color} title={color.toUpperCase()}
        aria-label={`Palette ${color.toUpperCase()}`} aria-pressed={editing ? slot === index : current === color}
        disabled={!editing && !canApply} onclick={() => { if (editing) { slot = index; invalid = false; } else apply(color); }}></button>
    {/each}
  </div>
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
      <div class="swatches" role="group" aria-label="Project swatches">
        {#each hits.slice(0, visibleCount) as color (color)}
          <button type="button" class="swatch" style:--swatch={color} title={color.toUpperCase()}
            aria-label={`Project ${color.toUpperCase()}`} aria-pressed={current === color}
            disabled={!editing && !canApply} onclick={() => apply(color)}></button>
        {:else}<p class="color-error">{search ? 'No matching colors.' : 'No project colors yet.'}</p>{/each}
      </div>
      {#if hits.length > visibleCount}<button type="button" onclick={() => visibleCount += 64}>Show more colors</button>{/if}
    {/if}
  </details>
</div>

<style>
  .color-panel, .target { display: grid; gap: .4rem; min-width: 0; }
  .color-panel label { min-width: 0; }
  .target select, input[type='search'] { width: 100%; min-width: 0; }
  .color-entry { display: grid; grid-template-columns: 2.6rem minmax(0, 1fr) auto; gap: .55rem; align-items: end; }
  .color-entry .alpha input { width: 4.2em; }
  .color-entry label { display: grid; gap: .2rem; }
  .color-entry input { min-width: 0; width: 100%; height: 1.8rem; }
  .color-entry input[type='text'] { font-family: ui-monospace, monospace; }
  .swatch-header, .palette-actions { display: flex; flex-wrap: wrap; align-items: center; gap: .4rem; }
  .swatch-header { justify-content: space-between; }
  .swatches { display: grid; grid-template-columns: repeat(auto-fill, minmax(19px, 1fr)); gap: 4px; }
  /* Transparent swatches show a checkerboard behind their color. */
  button.swatch { min-width: 0; aspect-ratio: 1.16; padding: 0; border: 1px solid #8888; border-radius: 2px;
    background: linear-gradient(var(--swatch), var(--swatch)), repeating-conic-gradient(#bbb 0 25%, #fff 0 50%) 0 0 / 8px 8px; }
  button.swatch:hover:not(:disabled) { background: linear-gradient(var(--swatch), var(--swatch)), repeating-conic-gradient(#bbb 0 25%, #fff 0 50%) 0 0 / 8px 8px; border-color: #fff; }
  button.swatch[aria-pressed='true'] { outline: 1px solid currentColor; outline-offset: 1px; }
  button.swatch:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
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
