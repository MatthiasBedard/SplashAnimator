<script lang="ts">
  import { onMount, tick } from 'svelte';
  import SwatchGrid from './SwatchGrid.svelte';
  import { palette } from './palette-store.svelte';
  import { accessibility } from './accessibility.svelte';
  import { swatchLabel } from './color-names';
  const nameId = $props.id();
  import {
    channelsToRgb, cmykToRgb, COLOR_MODES, hslToHsv, hsvFrom, hsvToHsl, hsvToRgb, paintAlpha, paintRgb, rgbChannels,
    rgbToCmyk, setPickedPaint, withPaintAlpha, type ColorMode, type Hsv,
  } from './color-picker';
  import { isPaintColor } from '../../../packages/document/src/paint-color';
  import { windowColorAt } from './window-color';
  import SamplerLens from './SamplerLens.svelte';

  /**
   * One picker for every color well. A click (or Enter/Space) on a native
   * color input opens this popup instead of the system dialog. Wells marked
   * `data-paint` take alpha: the popup shows an alpha slider and commits
   * #RRGGBBAA through `pickedPaint`. Each released drag or edited field is one
   * change, like closing the system picker.
   */
  let { projectColors = () => [], sampleZoom = true, closeOnPick = false }: {
    projectColors?: () => string[];
    sampleZoom?: boolean;
    closeOnPick?: boolean;
  } = $props();
  const MODE_KEY = 'splash-color-picker-mode';
  let popup = $state<HTMLDivElement>();
  let pickerHome: HTMLElement | null = null;
  let target = $state<HTMLInputElement | null>(null);
  let label: string | null = null;
  let anchor: DOMRect | null = null;
  let hsv = $state<Hsv>({ h: 0, s: 0, v: 0 });
  let alpha = $state(1);
  let withAlpha = $state(false);
  let project = $state<string[]>([]);
  let dragging = $state(false);
  let mode = $state<ColorMode>(readMode());
  const rgb = $derived(hsvToRgb(hsv));
  const paint = $derived(withAlpha ? withPaintAlpha(rgb, alpha) : rgb);
  // The hex field follows the color until it is edited.
  let hexDraft = $derived(paint.toUpperCase());

  function readMode(): ColorMode {
    try {
      const saved = localStorage.getItem(MODE_KEY);
      if (COLOR_MODES.some(item => item.id === saved)) return saved as ColorMode;
    } catch { /* Default mode. */ }
    return 'hsb';
  }

  type Channel = { name: string; max: number; unit: string; value: number; track: string; set: (value: number) => void };
  /** The sliders for the current mode; each track previews the color across that channel. */
  const channels = $derived.by((): Channel[] => {
    const ramp = (at: (t: number) => string, steps = 2) =>
      `linear-gradient(to right, ${Array.from({ length: steps }, (_, i) => at(i / (steps - 1))).join(', ')})`;
    if (mode === 'rgb') {
      const values = rgbChannels(rgb);
      return ['Red', 'Green', 'Blue'].map((name, i) => ({
        name, max: 255, unit: '', value: values[i],
        track: ramp(t => channelsToRgb(values.map((v, j) => j === i ? 255 * t : v))),
        set: value => { hsv = hsvFrom(channelsToRgb(values.map((v, j) => j === i ? value : v)), hsv); },
      }));
    }
    if (mode === 'hsl') {
      const hsl = hsvToHsl(hsv);
      const at = (next: Partial<typeof hsl>) => hsvToRgb(hslToHsv({ ...hsl, ...next }));
      return [
        { name: 'Hue', max: 360, unit: '°', value: Math.round(hsl.h), track: ramp(t => at({ h: 360 * t }), 7),
          set: value => { hsv = hslToHsv({ ...hsl, h: value % 360 }); } },
        { name: 'Saturation', max: 100, unit: '%', value: Math.round(hsl.s * 100), track: ramp(t => at({ s: t })),
          set: value => { hsv = { ...hslToHsv({ ...hsl, s: value / 100 }), h: hsl.h }; } },
        { name: 'Lightness', max: 100, unit: '%', value: Math.round(hsl.l * 100), track: ramp(t => at({ l: t }), 3),
          set: value => { const next = hslToHsv({ ...hsl, l: value / 100 }); hsv = { h: hsl.h, s: next.v ? next.s : hsv.s, v: next.v }; } },
      ];
    }
    if (mode === 'cmyk') {
      const cmyk = rgbToCmyk(rgb);
      return (['c', 'm', 'y', 'k'] as const).map((key, i) => ({
        name: ['Cyan', 'Magenta', 'Yellow', 'Black'][i], max: 100, unit: '%', value: Math.round(cmyk[key] * 100),
        track: ramp(t => cmykToRgb({ ...cmyk, [key]: t })),
        set: value => { hsv = hsvFrom(cmykToRgb({ ...cmyk, [key]: value / 100 }), hsv); },
      }));
    }
    return [
      { name: 'Hue', max: 360, unit: '°', value: Math.round(hsv.h), track: ramp(t => hsvToRgb({ h: 360 * t, s: 1, v: 1 }), 7),
        set: value => { hsv = { ...hsv, h: value % 360 }; } },
      { name: 'Saturation', max: 100, unit: '%', value: Math.round(hsv.s * 100), track: ramp(t => hsvToRgb({ ...hsv, s: t })),
        set: value => { hsv = { ...hsv, s: value / 100 }; } },
      { name: 'Brightness', max: 100, unit: '%', value: Math.round(hsv.v * 100), track: ramp(t => hsvToRgb({ ...hsv, v: t })),
        set: value => { hsv = { ...hsv, v: value / 100 }; } },
    ];
  });

  /** Beside the well when there is room, and always fully on screen. */
  async function place() {
    await tick();
    if (!popup || !anchor || !popup.matches(':popover-open')) return;
    popup.style.maxHeight = `${innerHeight - 8}px`;
    const { width, height } = popup.getBoundingClientRect();
    let left = anchor.right + 8;
    if (left + width > innerWidth - 4) left = anchor.left - width - 8;
    let top = anchor.top;
    if (top + height > innerHeight - 4) top = innerHeight - height - 4;
    popup.style.left = `${Math.max(4, Math.min(left, innerWidth - width - 4))}px`;
    popup.style.top = `${Math.max(4, top)}px`;
  }
  function open(input: HTMLInputElement) {
    const full = input.dataset.paint && isPaintColor(input.dataset.paint) ? input.dataset.paint : input.value;
    target = input;
    label = input.getAttribute('aria-label');
    anchor = input.getBoundingClientRect();
    withAlpha = input.dataset.paint !== undefined;
    hsv = hsvFrom(paintRgb(full), hsv);
    alpha = withAlpha ? paintAlpha(full) : 1;
    try { project = projectColors(); } catch { project = []; }
    // A modal makes controls outside its DOM subtree inert, even in the top layer.
    const parent = input.closest('dialog[open]') ?? pickerHome;
    if (popup && parent && popup.parentElement !== parent) parent.appendChild(popup);
    popup?.showPopover();
    void place().then(() => popup?.querySelector<HTMLElement>('[aria-current="true"]')?.focus({ preventScroll: true }));
  }
  function setMode(next: ColorMode) {
    mode = next;
    try { localStorage.setItem(MODE_KEY, next); } catch { /* Not remembered. */ }
    void place();
  }
  /** Send the color to the well: `input` while dragging, `change` when a choice is made. */
  function send(kind: 'input' | 'change') {
    // A well can be re-rendered while the picker is open; follow it by its label.
    if (target && !target.isConnected && label)
      target = [...document.querySelectorAll<HTMLInputElement>('input[type="color"]')]
        .find(input => input.getAttribute('aria-label') === label) ?? target;
    const input = target;
    if (!input || !input.isConnected || input.disabled) return;
    input.value = rgb;
    if (withAlpha) setPickedPaint(input, paint);
    input.dispatchEvent(new Event(kind, { bubbles: true }));
    if (withAlpha) input.dataset.paint = paint;
  }
  const commit = () => send('change');

  function area(event: PointerEvent) {
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    hsv = { h: hsv.h,
      s: Math.max(0, Math.min(1, (event.clientX - box.left) / box.width)),
      v: Math.max(0, Math.min(1, 1 - (event.clientY - box.top) / box.height)) };
    send('input');
  }
  function areaKey(event: KeyboardEvent) {
    const step = event.shiftKey ? 0.1 : 0.01;
    const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    hsv = { h: hsv.h, s: Math.max(0, Math.min(1, hsv.s + move[0])), v: Math.max(0, Math.min(1, hsv.v + move[1])) };
    commit();
  }
  function setHex(raw: string) {
    const text = raw.trim().replace(/^#?/, '#').toLowerCase();
    const full = /^#[\da-f]{3}$/.test(text) ? '#' + [...text.slice(1)].map(c => c + c).join('') : text;
    if (!isPaintColor(full) || (!withAlpha && full.length === 9)) { hexDraft = paint.toUpperCase(); return; }
    hsv = hsvFrom(paintRgb(full), hsv);
    if (withAlpha) alpha = paintAlpha(full);
    commit();
  }
  /** Swatches set the color; RGB-only wells take a translucent swatch's color without its alpha. */
  function choose(color: string) {
    hsv = hsvFrom(paintRgb(color), hsv);
    if (withAlpha) alpha = paintAlpha(color);
    commit();
    if (closeOnPick) popup?.hidePopover();
  }
  /** The well a sample goes to, kept while the picker is closed. */
  let sampling = $state<{ well: HTMLInputElement | null; name: string | null } | null>(null);
  let sampleAt = $state<{ x: number; y: number } | null>(null);
  let lens = $state<ReturnType<typeof SamplerLens>>();
  /** Come back to the well the sample was for, and give it the color when there is one. */
  function finishSample(from: { well: HTMLInputElement | null; name: string | null }, sampled?: string) {
    if (!popup?.matches(':popover-open')) {
      const input = from.well?.isConnected ? from.well : from.name === null ? null
        : [...document.querySelectorAll<HTMLInputElement>('input[type="color"]')]
          .find(candidate => candidate.getAttribute('aria-label') === from.name) ?? null;
      if (!input || input.disabled) return;
      open(input);
    }
    if (!sampled) return;
    hsv = hsvFrom(sampled, hsv);
    commit();
  }
  /**
   * The sampler: the next click anywhere in this window gives its color to the well. It reads
   * the window as the Eyedropper tool does and shows the same lens. Only that click is taken
   * from the page, so the wheel and the middle mouse button still move the view meanwhile.
   * Escape or a right-click cancels.
   */
  function sample(event: MouseEvent) {
    if (!popup || sampling) return;
    // A closed popup has forgotten its well. Remember it here, and come back to it.
    sampling = { well: target, name: label };
    // A click made with the keyboard has no place of its own.
    sampleAt = event.detail ? { x: event.clientX, y: event.clientY } : null;
    popup.hidePopover();
    document.documentElement.classList.add('sampling-color');
    for (const [type, handler] of samplerEvents) document.addEventListener(type, handler, true);
  }
  function endSample(sampled?: string) {
    const from = sampling;
    if (!from) return;
    sampling = null;
    sampleAt = null;
    document.documentElement.classList.remove('sampling-color');
    for (const [type, handler] of samplerEvents) document.removeEventListener(type, handler, true);
    finishSample(from, sampled);
  }
  const swallow = (event: Event) => { event.preventDefault(); event.stopImmediatePropagation(); };
  /** The left and right buttons belong to the sampler; every other button reaches the page. */
  const samplerPress = (event: Event) => { if ((event as MouseEvent).button !== 1) swallow(event); };
  const samplerEvents: [string, (event: Event) => void][] = [
    ['pointermove', event => { const { clientX: x, clientY: y } = event as PointerEvent; sampleAt = { x, y }; }],
    ['pointerdown', samplerPress], ['pointerup', samplerPress], ['mousedown', samplerPress], ['mouseup', samplerPress],
    // On the finished click, so that nothing of the press reaches the picker or the page under it.
    ['click', event => { swallow(event); const { clientX: x, clientY: y } = event as MouseEvent; endSample(windowColorAt(x, y)); }],
    ['contextmenu', event => { swallow(event); endSample(); }],
    ['keydown', event => { if ((event as KeyboardEvent).key === 'Escape') { swallow(event); endSample(); } }],
    // The view moved under a still pointer: read it again once it is drawn.
    ['wheel', () => { requestAnimationFrame(() => requestAnimationFrame(() => lens?.refresh())); }],
  ];
  /**
   * Colors drag between wells: press a color well or a swatch, drag, and release over another
   * well to give it that color (with its alpha, where the well takes one). A press that does not
   * move is still the click it always was.
   */
  let carried = $state<{ paint: string; x: number; y: number } | null>(null);
  let chip = $state<HTMLDivElement>();
  $effect(() => { if (carried && chip && !chip.matches(':popover-open')) chip.showPopover(); });
  const wellAt = (x: number, y: number) => {
    const hit = document.elementFromPoint(x, y);
    const input = hit instanceof HTMLInputElement ? hit : hit?.closest('label')?.querySelector('input[type="color"]');
    return input instanceof HTMLInputElement && input.type === 'color' && !input.disabled ? input : null;
  };
  function colorDrags() {
    let press: { source: Element; paint: string; pointer: number; x: number; y: number } | null = null;
    let over: HTMLInputElement | null = null;
    const mark = (next: HTMLInputElement | null) => {
      if (over === next) return;
      over?.classList.remove('color-drop-target');
      over = next;
      over?.classList.add('color-drop-target');
    };
    const end = () => {
      press = null;
      // Nothing was carried: leave the page alone (even an unchanged class list is a change to it).
      if (!carried) return;
      carried = null;
      mark(null);
      document.documentElement.classList.remove('carrying-color');
      document.removeEventListener('keydown', key, true);
    };
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); end(); } };
    const down = (event: PointerEvent) => {
      end();
      if (event.button !== 0 || sampling || !(event.target instanceof Element)) return;
      const input = event.target instanceof HTMLInputElement && event.target.type === 'color' ? event.target : null;
      const swatch = input ? null : event.target.closest<HTMLElement>('[data-color]');
      const paint = input ? (input.dataset.paint && isPaintColor(input.dataset.paint) ? input.dataset.paint : input.value)
        : swatch?.dataset.color;
      if (!paint || !isPaintColor(paint) || (input ?? swatch as HTMLButtonElement).disabled) return;
      press = { source: input ?? swatch!, paint, pointer: event.pointerId, x: event.clientX, y: event.clientY };
    };
    const move = (event: PointerEvent) => {
      if (!press || event.pointerId !== press.pointer) return;
      if (!carried && Math.hypot(event.clientX - press.x, event.clientY - press.y) <= 5) return;
      if (!carried) {
        document.documentElement.classList.add('carrying-color');
        document.addEventListener('keydown', key, true);
      }
      carried = { paint: press.paint, x: event.clientX, y: event.clientY };
      const well = wellAt(event.clientX, event.clientY);
      mark(well === press.source ? null : well);
    };
    const up = (event: PointerEvent) => {
      if (!press || event.pointerId !== press.pointer) return;
      const { paint } = press, well = carried ? over : null, dragged = !!carried;
      end();
      if (!dragged) return;
      // The release ends a drag, not a click on whatever lies under it.
      const swallow = (click: Event) => { click.preventDefault(); click.stopImmediatePropagation(); };
      document.addEventListener('click', swallow, { capture: true, once: true });
      setTimeout(() => document.removeEventListener('click', swallow, true));
      if (!well || !well.isConnected || well.disabled) return;
      const alphaWell = well.dataset.paint !== undefined;
      well.value = paintRgb(paint);
      if (alphaWell) setPickedPaint(well, paint);
      well.dispatchEvent(new Event('change', { bubbles: true }));
      if (alphaWell) well.dataset.paint = paint;
    };
    document.addEventListener('pointerdown', down, true);
    document.addEventListener('pointermove', move, true);
    document.addEventListener('pointerup', up, true);
    document.addEventListener('pointercancel', end, true);
    return () => {
      end();
      document.removeEventListener('pointerdown', down, true);
      document.removeEventListener('pointermove', move, true);
      document.removeEventListener('pointerup', up, true);
      document.removeEventListener('pointercancel', end, true);
    };
  }
  function numberField(event: Event & { currentTarget: HTMLInputElement }, channel: Channel) {
    const value = event.currentTarget.valueAsNumber;
    if (!Number.isFinite(value)) { event.currentTarget.value = String(channel.value); return; }
    channel.set(Math.max(0, Math.min(channel.max, value)));
    commit();
  }

  onMount(() => {
    pickerHome = popup?.parentElement ?? null;
    const well = (event: Event) => {
      const input = event.target;
      return input instanceof HTMLInputElement && input.type === 'color' && !input.disabled && !input.closest('[data-native-color]')
        ? input : null;
    };
    const click = (event: MouseEvent) => {
      const input = well(event);
      if (!input) return;
      event.preventDefault();
      if (target === input && popup?.matches(':popover-open')) popup.hidePopover();
      else open(input);
    };
    const key = (event: KeyboardEvent) => {
      const input = well(event);
      if (!input || (event.key !== 'Enter' && event.key !== ' ')) return;
      event.preventDefault();
      open(input);
    };
    const resize = () => void place();
    document.addEventListener('click', click, true);
    document.addEventListener('keydown', key, true);
    addEventListener('resize', resize);
    const endColorDrags = colorDrags();
    return () => {
      endColorDrags();
      document.removeEventListener('click', click, true);
      document.removeEventListener('keydown', key, true);
      removeEventListener('resize', resize);
    };
  });
</script>

<div class="color-picker" class:wide={accessibility.colorBlindSwatches} popover="auto" bind:this={popup} role="dialog" tabindex="-1" aria-label="Color picker"
  style:--hue={`hsl(${hsv.h} 100% 50%)`} style:--rgb={rgb}
  onkeydown={event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); popup?.hidePopover(); } }}
  ontoggle={event => { if (event.newState === 'closed' && !popup?.matches(':popover-open')) { if (dragging) commit(); dragging = false;
    if (popup && pickerHome && popup.parentElement !== pickerHome) pickerHome.appendChild(popup);
    if (!sampling) target?.focus({ preventScroll: true }); target = null; } }}>
  <div class="picker-header">
    <div class="modes" role="tablist" aria-label="Color mode">
      {#each COLOR_MODES as item (item.id)}
        <button type="button" role="tab" aria-selected={mode === item.id} aria-current={mode === item.id}
          title={({ hsb: 'Hue, saturation, brightness', rgb: 'Red, green, blue', hsl: 'Hue, saturation, lightness',
            cmyk: 'Cyan, magenta, yellow, black (for print reference)' })[item.id]}
          onclick={() => setMode(item.id)}>{item.name}</button>
      {/each}
    </div>
    <button type="button" class="close-picker" aria-label="Close color picker" title="Close color picker (Esc)"
      onclick={() => popup?.hidePopover()}>×</button>
  </div>
  {#if mode === 'hsb'}
    <div class="field" role="slider" tabindex="0" aria-label="Saturation and brightness"
      aria-valuetext={`Saturation ${Math.round(hsv.s * 100)}%, brightness ${Math.round(hsv.v * 100)}%`}
      aria-valuenow={Math.round(hsv.s * 100)} aria-valuemin={0} aria-valuemax={100}
      onpointerdown={event => { (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId); dragging = true; area(event); }}
      onpointermove={event => { if (dragging) area(event); }}
      onpointerup={() => { if (dragging) { dragging = false; commit(); } }}
      onpointercancel={() => { dragging = false; }}
      onkeydown={areaKey}>
      <span class="thumb" style:left={`${hsv.s * 100}%`} style:top={`${(1 - hsv.v) * 100}%`}></span>
    </div>
  {/if}
  <div class="channels">
    {#each channels as channel (channel.name)}
      <label class="channel">
        <span>{channel.name}</span>
        <input type="range" min="0" max={channel.max} step="1" aria-label={channel.name} value={channel.value}
          style:--track={channel.track}
          oninput={event => { channel.set(event.currentTarget.valueAsNumber); send('input'); }} onchange={commit} />
        <input type="number" class="value" min="0" max={channel.max} step="1" aria-label={`${channel.name} value`}
          value={channel.value} onchange={event => numberField(event, channel)} />
        <span class="unit">{channel.unit}</span>
      </label>
    {/each}
    {#if withAlpha}
      <label class="channel alpha">
        <span>Alpha</span>
        <input type="range" min="0" max="100" step="1" aria-label="Alpha" value={Math.round(alpha * 100)}
          oninput={event => { alpha = event.currentTarget.valueAsNumber / 100; send('input'); }} onchange={commit} />
        <input type="number" class="value" min="0" max="100" step="1" aria-label="Alpha percent" value={Math.round(alpha * 100)}
          onchange={event => {
            const value = event.currentTarget.valueAsNumber;
            if (Number.isFinite(value)) { alpha = Math.max(0, Math.min(100, value)) / 100; commit(); }
          }} />
        <span class="unit">%</span>
      </label>
    {/if}
  </div>
  <div class="entry">
    <span class="preview" aria-hidden="true"><span style:background={paint}></span></span>
    <label>Hex<span class="hex-field"><input type="text" aria-label="Hex color" spellcheck="false" maxlength={withAlpha ? 9 : 7}
      bind:value={hexDraft} aria-describedby={accessibility.colorBlindSwatches ? nameId : undefined}
      title={accessibility.colorBlindSwatches ? swatchLabel(paint).name : undefined}
      onkeydown={event => { if (event.key === 'Enter') setHex(event.currentTarget.value); }}
      onchange={event => setHex(event.currentTarget.value)} />{#if accessibility.colorBlindSwatches}<span
        class="color-name" id={nameId}>{swatchLabel(paint).name}</span>{/if}</span></label>
    <button type="button" class="dropper" aria-label="Sample a color from the screen"
      title="Sample a color from this window: click the color to take. The wheel and the middle mouse button still move the view. Escape or a right-click cancels."
      onclick={sample}>
      <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M14 4l6 6-2 2-1-1-8 8H5v-4l8-8-1-1z" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>
    </button>
  </div>
  <div class="swatch-scroll" class:labelled={accessibility.colorBlindSwatches}>
    <span class="heading">Palette</span>
    <SwatchGrid colors={palette.colors} label="Picker palette" prefix="Picker palette" compact
      pressed={color => color === paint} onpick={choose} />
    {#if project.length}
      <span class="heading">Project colors</span>
      <SwatchGrid colors={project} label="Picker project colors" prefix="Picker project" compact
        pressed={color => color === paint} onpick={choose} />
    {/if}
  </div>
</div>

{#if carried}
  <div class="carried-color" popover="manual" bind:this={chip} aria-hidden="true" data-testid="carried-color"
    style:left={`${carried.x + 10}px`} style:top={`${carried.y + 10}px`}><span style:background={carried.paint}></span></div>
{/if}
<SamplerLens bind:this={lens} at={sampling ? sampleAt : null} zoom={sampleZoom}
  hint="Click takes this color. Escape cancels." />

<style>
  :global(html.sampling-color), :global(html.sampling-color *) { cursor: crosshair !important; }
  :global(html.carrying-color), :global(html.carrying-color *) { cursor: grabbing !important; user-select: none !important; }
  :global(input[type='color'].color-drop-target) { outline: 2px dashed #1f8fff; outline-offset: 2px; }
  /* A finger or a pen that starts on a color carries it. Without this the browser takes the drag
     as a scroll and cancels the press (the panel still scrolls from anywhere beside the colors). */
  :global(input[type='color']), :global([data-color]) { touch-action: none; }
  .carried-color { position: fixed; inset: auto; margin: 0; padding: 0; width: 22px; height: 22px; overflow: hidden;
    border: 2px solid #fff; border-radius: 4px; box-shadow: 0 2px 8px #000a; pointer-events: none;
    background: repeating-conic-gradient(#bbb 0 25%, #fff 0 50%) 0 0 / 8px 8px; }
  .carried-color span { display: block; width: 100%; height: 100%; }
  .color-picker { position: fixed; inset: auto; margin: 0; width: 256px; box-sizing: border-box; padding: 10px;
    display: none; overflow: auto; border: 1px solid #555a6b; border-radius: 6px; background: #22252f; color: #dfe2ea;
    box-shadow: 0 10px 28px #0008; font-size: 12px; }
  .color-picker:popover-open { display: grid; gap: 8px; }
  .color-picker.wide { width: 312px; }
  .picker-header { display: grid; grid-template-columns: 1fr auto; align-items: center; gap: 6px;
    position: sticky; top: -10px; z-index: 1; margin-top: -6px; padding-top: 6px; background: inherit; }
  .close-picker { display: grid; place-items: center; width: 28px; height: 28px; padding: 0; border: 0;
    border-radius: 4px; background: transparent; color: inherit; font-size: 18px; line-height: 1; }
  .close-picker:hover, .close-picker:focus-visible { background: #3a3f50; color: white; }
  @media (pointer: coarse) { .close-picker { width: 36px; height: 36px; } }
  .modes { display: grid; grid-template-columns: repeat(4, 1fr); gap: 2px; padding: 2px; border-radius: 4px; background: #181a21; }
  .modes button { padding: 3px 0; border: 0; border-radius: 3px; background: none; color: inherit; font-size: 11px; }
  .modes button[aria-selected='true'] { background: #3a3f50; color: #fff; }
  .field { position: relative; height: 132px; border-radius: 3px; cursor: crosshair; touch-action: none;
    background: linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, var(--hue)); }
  .field:focus-visible { outline: 2px solid #1f8fff; outline-offset: 2px; }
  .thumb { position: absolute; width: 12px; height: 12px; margin: -6px 0 0 -6px; border: 2px solid #fff;
    border-radius: 50%; box-shadow: 0 0 0 1px #0009; background: var(--rgb); pointer-events: none; }
  .channels { display: grid; gap: 5px; }
  .channel { display: grid; grid-template-columns: 4.8em minmax(0, 1fr) 3.3em 1em; align-items: center; gap: 5px; }
  .channel input[type='range'] { width: 100%; margin: 0; height: 12px; border-radius: 6px; appearance: none;
    -webkit-appearance: none; background: var(--track); }
  .channel.alpha input[type='range'] { background: linear-gradient(to right, transparent, var(--rgb)),
    repeating-conic-gradient(#bbb 0 25%, #fff 0 50%) 0 0 / 8px 8px; }
  .channel input[type='range']::-webkit-slider-thumb { -webkit-appearance: none; width: 10px; height: 16px; border-radius: 3px;
    background: #fff; border: 1px solid #333; box-shadow: 0 0 2px #000a; }
  .channel .value { width: 100%; min-width: 0; box-sizing: border-box; padding: 1px 4px; text-align: right;
    font-variant-numeric: tabular-nums; appearance: textfield; -moz-appearance: textfield; }
  .channel .value::-webkit-inner-spin-button, .channel .value::-webkit-outer-spin-button { -webkit-appearance: none; margin: 0; }
  .unit { opacity: .7; }
  .entry { display: flex; align-items: end; gap: 6px; }
  .entry label { display: grid; gap: 2px; min-width: 0; flex: 1; }
  .entry input[type='text'] { width: 100%; box-sizing: border-box; font-family: ui-monospace, monospace; }
  /* Color-blind mode names the color inside the hex field, after the code. */
  .hex-field { position: relative; display: block; min-width: 0; }
  .color-name { position: absolute; right: 7px; top: 50%; transform: translateY(-50%); max-width: calc(100% - 11ch - 10px);
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap; pointer-events: none; font-size: 11px; font-weight: 600; opacity: .8; }

  .preview { width: 30px; height: 26px; flex: none; border: 1px solid #8888; border-radius: 3px; overflow: hidden;
    background: repeating-conic-gradient(#bbb 0 25%, #fff 0 50%) 0 0 / 8px 8px; }
  .preview span { display: block; width: 100%; height: 100%; }
  .dropper { padding: 4px; line-height: 0; }
  /* All palette and project colors, scrolling when they do not fit. */
  .swatch-scroll { display: grid; gap: 4px; max-height: 118px; overflow-y: auto; padding-right: 2px; overscroll-behavior: contain; }
  .swatch-scroll.labelled { max-height: 190px; }
  .heading { font-size: 10px; letter-spacing: .04em; text-transform: uppercase; opacity: .7; }
</style>
