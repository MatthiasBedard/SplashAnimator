<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import {
    BITMAP_TRACE_DETAILS, MAX_TRACE_COLORS, TRACE_CORNERS, TRACE_CURVE_FITS, TRACE_METHODS, type BitmapTraceOptions,
  } from '../../../packages/geometry/src/bitmap-trace';
  import type { BitmapTrace, BitmapTraceSettings } from './bitmap-trace';
  import { presetFor, sameSettings, TRACE_PRESETS } from './trace-presets';

  let { source, prepare, apply, cancel }: {
    source: { dataUrl: string; width: number; height: number };
    prepare: (settings: BitmapTraceSettings, signal: AbortSignal) => Promise<BitmapTrace>;
    apply: (trace: BitmapTrace) => void;
    cancel: () => void;
  } = $props();

  const SETTINGS_KEY = 'splash-trace-settings-v1';
  const VIEW_KEY = 'splash-trace-view-v1';
  function restore(): BitmapTraceSettings {
    try {
      const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? 'null');
      const fallback = TRACE_PRESETS[0].settings;
      if (saved && typeof saved === 'object') {
        const merged = { ...fallback, ...saved } as BitmapTraceSettings;
        if (BITMAP_TRACE_DETAILS.includes(merged.detail) && TRACE_CURVE_FITS.includes(merged.curveFit) &&
            TRACE_METHODS.includes(merged.method)) return merged;
      }
    } catch { /* Use the default preset. */ }
    return { ...TRACE_PRESETS[0].settings };
  }
  let settings = $state<BitmapTraceSettings>(restore());
  let live = $state(true);
  let view = $state<'side' | 'compare' | 'outline'>(
    (() => { try { const v = localStorage.getItem(VIEW_KEY); return v === 'compare' || v === 'outline' ? v : 'side'; } catch { return 'side'; } })());
  let zoom = $state(1);
  let split = $state(50);
  let result = $state.raw<BitmapTrace | null>(null);
  let job = $state.raw<AbortController | null>(null);
  let failure = $state('');
  let original = $state.raw<HTMLImageElement | null>(null);
  const preset = $derived(presetFor(settings));
  const current = $derived(!!result && sameSettings(result.settings, settings));
  const stats = $derived(result ? {
    colors: result.paint.length,
    paths: result.paint.reduce((n, paint) => n + paint.contours.length, 0),
    anchors: result.paint.reduce((n, paint) => n + paint.contours.reduce((m, ring) => m + ring.length, 0), 0),
  } : null);
  const hint = $derived(preset?.hint ?? 'Your own settings. Choose a preset to start over.');

  // The original, decoded once for drawing at any zoom.
  $effect(() => {
    const image = new Image();
    image.onload = () => { original = image; };
    image.src = source.dataUrl;
  });

  function choosePreset(id: string) {
    const picked = TRACE_PRESETS.find(item => item.id === id);
    if (picked) settings = { ...picked.settings };
  }
  function set<K extends keyof BitmapTraceSettings>(key: K, value: BitmapTraceSettings[K]) {
    settings = { ...settings, [key]: value };
  }
  function integer(event: Event & { currentTarget: HTMLInputElement }, key: 'colors' | 'threshold' | 'noise', min: number, max: number) {
    const value = event.currentTarget.valueAsNumber;
    if (Number.isFinite(value)) set(key, Math.round(Math.max(min, Math.min(max, value))));
    else event.currentTarget.value = String(settings[key]);
  }

  async function run() {
    job?.abort();
    const active = new AbortController(), requested = { ...settings };
    job = active;
    failure = '';
    try {
      const prepared = await prepare(requested, active.signal);
      if (job === active) result = prepared;
    } catch (error) {
      if (job === active && !active.signal.aborted) failure = String(error).replace(/^Error: /, '');
    } finally {
      if (job === active) job = null;
    }
  }
  // Live preview: retrace shortly after the settings settle.
  let timer: ReturnType<typeof setTimeout> | undefined;
  $effect(() => {
    const snapshot = JSON.stringify(settings);
    try { localStorage.setItem(SETTINGS_KEY, snapshot); } catch { /* Not remembered. */ }
    if (!live) return;
    clearTimeout(timer);
    timer = setTimeout(() => untrack(() => { if (!current) void run(); }), result ? 280 : 0);
  });
  $effect(() => { try { localStorage.setItem(VIEW_KEY, view); } catch { /* Not remembered. */ } });

  function publish() {
    if (!result || !current || job) return;
    try { apply(result); }
    catch (error) { failure = String(error).replace(/^Error: /, ''); }
  }

  // Preview sizing: fit the frame, then zoom in by whole steps.
  const frame = $derived(view === 'side' ? { width: 330, height: 330 } : { width: 680, height: 420 });
  const fit = $derived(Math.min(frame.width / source.width, frame.height / source.height));
  const display = $derived({ width: Math.max(1, Math.round(source.width * fit * zoom)), height: Math.max(1, Math.round(source.height * fit * zoom)) });

  function tracedPath(trace: BitmapTrace, k: number) {
    const paths = trace.paint.map(paint => {
      const path = new Path2D();
      for (const ring of paint.contours) {
        path.moveTo(ring[0].x * k, ring[0].y * k);
        for (let i = 0; i < ring.length; i++) {
          const a = ring[i], d = ring[(i + 1) % ring.length];
          if (a.out || d.in) {
            const b = a.out ?? a, c = d.in ?? d;
            path.bezierCurveTo(b.x * k, b.y * k, c.x * k, c.y * k, d.x * k, d.y * k);
          } else path.lineTo(d.x * k, d.y * k);
        }
        path.closePath();
      }
      return { paint, path };
    });
    return paths;
  }
  /** Draw into a canvas sized for the display and device pixel ratio. */
  function paint(canvas: HTMLCanvasElement, kind: 'original' | 'traced' | 'outline') {
    const ratio = devicePixelRatio || 1;
    canvas.width = Math.round(display.width * ratio);
    canvas.height = Math.round(display.height * ratio);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const pixelArt = settings.curveFit === 'pixels';
    if (kind !== 'traced' && original) {
      ctx.imageSmoothingEnabled = !pixelArt;
      if (kind === 'outline') ctx.globalAlpha = 0.35;
      ctx.drawImage(original, 0, 0, canvas.width, canvas.height);
      ctx.globalAlpha = 1;
    }
    if (kind === 'original' || !result) return;
    const k = canvas.width / result.width;
    for (const { paint, path } of tracedPath(result, k)) {
      if (kind === 'traced') {
        ctx.globalAlpha = paint.opacity;
        ctx.fillStyle = paint.fill;
        ctx.fill(path, 'evenodd');
      } else {
        ctx.lineWidth = ratio;
        ctx.strokeStyle = '#1f6fe5';
        ctx.stroke(path);
      }
    }
    ctx.globalAlpha = 1;
    if (kind === 'outline') {
      // Anchor points, when they are far enough apart to read.
      const anchors = stats?.anchors ?? 0;
      if (anchors && anchors < 4000) {
        ctx.fillStyle = '#ffffff';
        ctx.strokeStyle = '#1f6fe5';
        for (const p of result.paint) for (const ring of p.contours) for (const node of ring) {
          ctx.beginPath();
          ctx.rect(node.x * k - 1.5 * ratio, node.y * k - 1.5 * ratio, 3 * ratio, 3 * ratio);
          ctx.fill();
          ctx.stroke();
        }
      }
    }
  }
  /** Repaint a preview canvas whenever its size, the trace or the original changes. */
  const draw = (kind: 'original' | 'traced' | 'outline') => (canvas: HTMLCanvasElement) => { paint(canvas, kind); };
  // Side-by-side frames scroll together.
  let syncing = false;
  function linked(event: Event) {
    if (syncing || view !== 'side') return;
    const from = event.currentTarget as HTMLElement;
    syncing = true;
    for (const other of from.closest('.frames')!.querySelectorAll<HTMLElement>('.frame'))
      if (other !== from) { other.scrollLeft = from.scrollLeft; other.scrollTop = from.scrollTop; }
    requestAnimationFrame(() => { syncing = false; });
  }
  function slide(event: PointerEvent) {
    const box = (event.currentTarget as HTMLElement).querySelector('.stack')!.getBoundingClientRect();
    split = Math.round(Math.max(0, Math.min(100, (event.clientX - box.left) / box.width * 100)));
  }
  onDestroy(() => { job?.abort(); clearTimeout(timer); });

  const fitNames: Record<BitmapTraceOptions['curveFit'], string> = {
    'pixels': 'Pixels', 'very-tight': 'Very tight', 'tight': 'Tight', 'normal': 'Normal', 'smooth': 'Smooth', 'very-smooth': 'Very smooth',
  };
  const cornerNames: Record<BitmapTraceOptions['corners'], string> = { many: 'Many corners', normal: 'Normal', few: 'Few corners' };
</script>

<div class="trace-window">
  <form class="settings" aria-label="Trace settings" onsubmit={event => { event.preventDefault(); void run(); }}>
    <label class="field">Preset
      <select aria-label="Trace preset" value={preset?.id ?? 'custom'} onchange={event => choosePreset(event.currentTarget.value)}>
        {#if !preset}<option value="custom">Custom</option>{/if}
        {#each TRACE_PRESETS as item (item.id)}<option value={item.id}>{item.name}</option>{/each}
      </select>
    </label>
    <p class="hint">{hint}</p>

    <fieldset class="modes">
      <legend>Mode</legend>
      {#each [['color', 'Color'], ['grayscale', 'Grayscale'], ['blackwhite', 'Black and white']] as [mode, name] (mode)}
        <label class:on={settings.mode === mode}><input type="radio" name="trace-mode" value={mode}
          checked={settings.mode === mode} onchange={() => set('mode', mode as BitmapTraceOptions['mode'])} />{name}</label>
      {/each}
    </fieldset>

    {#if settings.mode === 'blackwhite'}
      <label class="field">Threshold
        <span class="slider"><input type="range" min="1" max="254" aria-label="Threshold" value={settings.threshold}
          oninput={event => set('threshold', event.currentTarget.valueAsNumber)} />
          <input type="number" min="1" max="254" aria-label="Threshold value" value={settings.threshold}
            onchange={event => integer(event, 'threshold', 1, 254)} /></span>
      </label>
      <p class="hint">Pixels darker than this become black.</p>
    {:else}
      <label class="field">{settings.mode === 'grayscale' ? 'Grays' : 'Colors'}
        <span class="slider"><input type="range" min="2" max={MAX_TRACE_COLORS} aria-label="Colors" value={settings.colors}
          oninput={event => set('colors', event.currentTarget.valueAsNumber)} />
          <input type="number" min="2" max={MAX_TRACE_COLORS} aria-label="Colors value" value={settings.colors}
            onchange={event => integer(event, 'colors', 2, MAX_TRACE_COLORS)} /></span>
      </label>
    {/if}

    <label class="field">Detail
      <select aria-label="Trace detail" value={settings.detail} onchange={event => set('detail', Number(event.currentTarget.value) as BitmapTraceSettings['detail'])}>
        {#each BITMAP_TRACE_DETAILS as size (size)}<option value={size}>{size} pixels{size >= Math.max(source.width, source.height) ? ' (full size)' : ''}</option>{/each}
      </select>
    </label>
    <label class="field">Curve fit
      <select aria-label="Curve fit" value={settings.curveFit} onchange={event => set('curveFit', event.currentTarget.value as BitmapTraceOptions['curveFit'])}>
        {#each TRACE_CURVE_FITS as fitName (fitName)}<option value={fitName}>{fitNames[fitName]}</option>{/each}
      </select>
    </label>
    <label class="field">Corner threshold
      <select aria-label="Corner threshold" value={settings.corners} disabled={settings.curveFit === 'pixels'}
        onchange={event => set('corners', event.currentTarget.value as BitmapTraceOptions['corners'])}>
        {#each TRACE_CORNERS as corner (corner)}<option value={corner}>{cornerNames[corner]}</option>{/each}
      </select>
    </label>
    <label class="field">Noise reduction
      <span class="slider"><input type="range" min="0" max="100" aria-label="Noise reduction" value={Math.min(100, settings.noise)}
        oninput={event => set('noise', event.currentTarget.valueAsNumber)} />
        <input type="number" min="0" max="500" aria-label="Noise reduction value" value={settings.noise}
          onchange={event => integer(event, 'noise', 0, 500)} /></span>
    </label>
    <p class="hint">Areas smaller than this many pixels merge into their neighbors.</p>
    <label class="field">Method
      <select aria-label="Method" value={settings.method} onchange={event => set('method', event.currentTarget.value as BitmapTraceOptions['method'])}>
        <option value="stacked">Stacked (no gaps)</option>
        <option value="abutting">Abutting (cut-out)</option>
      </select>
    </label>
    <p class="hint">{settings.method === 'stacked'
      ? 'Each color also fills the area under the colors above it, so no background shows where colors meet.'
      : 'Each color is only its own area, cut out of its neighbors; thin seams can show where colors meet.'}</p>
    <label class="check"><input type="checkbox" aria-label="Ignore white" checked={settings.ignoreWhite}
      onchange={event => set('ignoreWhite', event.currentTarget.checked)} />Ignore white</label>
    <label class="check"><input type="checkbox" aria-label="Live preview" bind:checked={live} />Live preview</label>
    {#if !live}<button type="submit" class="update" disabled={!!job}>{job ? 'Tracing…' : 'Preview'}</button>{/if}
  </form>

  <section class="preview" aria-label="Trace preview">
    <div class="toolbar">
      <div class="views" role="radiogroup" aria-label="Preview view">
        {#each [['side', 'Side by side'], ['compare', 'Compare'], ['outline', 'Outlines']] as [id, name] (id)}
          <button type="button" role="radio" aria-checked={view === id} onclick={() => view = id as typeof view}>{name}</button>
        {/each}
      </div>
      <label class="zoom">Zoom
        <select aria-label="Preview zoom" bind:value={zoom}>
          {#each [1, 2, 4, 8] as level (level)}<option value={level}>{level === 1 ? 'Fit' : `${level * 100}%`}</option>{/each}
        </select>
      </label>
    </div>
    <div class="frames" class:busy={!!job}>
      {#if view === 'side'}
        <figure>
          <figcaption>Original</figcaption>
          <div class="frame" style:width={`${frame.width}px`} style:height={`${frame.height}px`} onscroll={linked}>
            <canvas class="checker" {@attach draw('original')} aria-label="Original bitmap" style:width={`${display.width}px`} style:height={`${display.height}px`}></canvas>
          </div>
        </figure>
        <figure>
          <figcaption>Traced</figcaption>
          <div class="frame" style:width={`${frame.width}px`} style:height={`${frame.height}px`} onscroll={linked}>
            <canvas class="checker" {@attach draw('traced')} aria-label="Bitmap trace preview" style:width={`${display.width}px`} style:height={`${display.height}px`}></canvas>
          </div>
        </figure>
      {:else if view === 'compare'}
        <figure>
          <figcaption>Original <span aria-hidden="true">|</span> Traced — drag to compare</figcaption>
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <div class="frame" style:width={`${frame.width}px`} style:height={`${frame.height}px`}
            onpointerdown={event => { (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId); slide(event); }}
            onpointermove={event => { if ((event.currentTarget as HTMLElement).hasPointerCapture(event.pointerId)) slide(event); }}>
            <div class="stack" style:width={`${display.width}px`} style:height={`${display.height}px`}>
              <canvas class="checker" {@attach draw('original')} aria-label="Original bitmap"></canvas>
              <canvas {@attach draw('traced')} aria-label="Bitmap trace preview" style:clip-path={`inset(0 0 0 ${split}%)`}></canvas>
              <span class="divider" style:left={`${split}%`} aria-hidden="true"></span>
            </div>
          </div>
        </figure>
        <label class="compare">Compare position
          <input type="range" min="0" max="100" aria-label="Compare position" bind:value={split} /></label>
      {:else}
        <figure>
          <figcaption>Paths and anchor points</figcaption>
          <div class="frame" style:width={`${frame.width}px`} style:height={`${frame.height}px`}>
            <canvas class="checker" {@attach draw('outline')} aria-label="Bitmap trace outlines" style:width={`${display.width}px`} style:height={`${display.height}px`}></canvas>
          </div>
        </figure>
      {/if}
      {#if job}<div class="working" role="status">Tracing…</div>{/if}
    </div>
    <div class="summary" role="status" aria-live="polite">
      {#if stats && result}
        <span>{stats.colors} {stats.colors === 1 ? 'color' : 'colors'} · {stats.paths} {stats.paths === 1 ? 'path' : 'paths'} ·
          {stats.anchors.toLocaleString()} anchor points{current ? '' : ' (previous settings)'}</span>
        <span class="palette" aria-label="Traced colors">
          {#each result.paint.slice(0, 64) as color, index (index)}<span style:background={color.fill} title={color.fill.toUpperCase()}></span>{/each}
        </span>
      {:else if !job && !failure}<span>{live ? 'Preparing preview…' : 'Choose Preview to trace with these settings.'}</span>{/if}
    </div>
    {#if failure}<p class="failure" role="alert">{failure}</p>{/if}
  </section>
</div>
<p class="note">Apply replaces the placed bitmap with editable shapes. The original image stays in the Library.</p>
<div class="trace-actions">
  <button type="button" class="primary" disabled={!result || !current || !!job} onclick={publish}>Apply</button>
  <button type="button" onclick={cancel}>Cancel</button>
</div>

<style>
  .trace-window { display: grid; grid-template-columns: 250px minmax(0, 1fr); gap: 18px; align-items: start; }
  .settings { display: grid; gap: 8px; align-content: start; }
  .field { display: grid; gap: 3px; font-size: 12px; }
  .field select { width: 100%; }
  .hint { margin: -2px 0 2px; font-size: 11px; opacity: .72; line-height: 1.35; }
  .modes { display: grid; grid-template-columns: repeat(3, 1fr); gap: 2px; margin: 0; padding: 2px; border: 1px solid #8884; border-radius: 5px; }
  .modes legend { font-size: 12px; padding: 0 2px; }
  .modes label { display: grid; place-items: center; padding: 4px 2px; border-radius: 4px; font-size: 11px; text-align: center; cursor: pointer; }
  .modes label.on { background: #1f6fe5; color: #fff; }
  .modes input { position: absolute; opacity: 0; pointer-events: none; }
  .modes label:has(input:focus-visible) { outline: 2px solid #1f8fff; outline-offset: 1px; }
  .slider { display: grid; grid-template-columns: minmax(0, 1fr) 4.2em; gap: 6px; align-items: center; }
  .slider input[type='number'] { width: 100%; box-sizing: border-box; }
  .check { display: flex; align-items: center; gap: 6px; font-size: 12px; }
  .update { justify-self: start; }
  .preview { display: grid; gap: 8px; min-width: 0; }
  .toolbar { display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; }
  .views { display: inline-flex; gap: 2px; padding: 2px; border-radius: 5px; background: #8882; }
  .views button { padding: 3px 10px; border: 0; border-radius: 4px; background: none; color: inherit; }
  .views button[aria-checked='true'] { background: #1f6fe5; color: #fff; }
  .zoom { display: flex; align-items: center; gap: 6px; font-size: 12px; }
  .frames { position: relative; display: flex; gap: 12px; flex-wrap: wrap; }
  .frames.busy canvas { opacity: .55; transition: opacity .2s; }
  figure { margin: 0; display: grid; gap: 4px; }
  figcaption { font-size: 11px; opacity: .75; }
  .frame { max-width: 100%; overflow: auto; display: grid; place-items: center; border: 1px solid #8885; border-radius: 4px;
    background: #8881; touch-action: none; }
  .frame > *, .stack { margin: auto; }
  .checker { background: repeating-conic-gradient(#d7dae0 0 25%, #f6f7f9 0 50%) 0 0 / 16px 16px; }
  .stack { position: relative; cursor: ew-resize; }
  .stack canvas { position: absolute; inset: 0; width: 100%; height: 100%; }
  .divider { position: absolute; top: 0; bottom: 0; width: 2px; margin-left: -1px; background: #1f6fe5; box-shadow: 0 0 0 1px #fff8; pointer-events: none; }
  .compare { display: flex; align-items: center; gap: 8px; font-size: 12px; width: 100%; }
  .compare input { flex: 1; }
  .working { position: absolute; top: 28px; right: 10px; padding: 3px 10px; border-radius: 12px; background: #1f6fe5; color: #fff; font-size: 11px; }
  .summary { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; font-size: 12px; min-height: 18px; }
  .palette { display: flex; flex-wrap: wrap; gap: 2px; max-width: 55%; }
  .palette span { width: 12px; height: 12px; border: 1px solid #8886; border-radius: 2px; }
  .failure { margin: 0; color: #d4493f; font-size: 12px; }
  .note { margin: 12px 0 0; font-size: 12px; opacity: .75; }
  .trace-actions { display: flex; justify-content: flex-end; gap: .5rem; margin-top: .75rem; }
  @media (max-width: 760px) { .trace-window { grid-template-columns: 1fr; } }
</style>
