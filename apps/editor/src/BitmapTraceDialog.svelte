<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import {
    BITMAP_TRACE_DETAILS, MAX_TRACE_COLOR_MERGE, MAX_TRACE_COLORS, MAX_TRACE_FIXED_COLORS, TRACE_CORNERS, TRACE_CURVE_FITS,
    validateTraceOptions, type BitmapTraceOptions,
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
      if (saved && typeof saved === 'object') {
        // Settings saved before an option existed take that option's default.
        const { detail, ...options } = { ...TRACE_PRESETS[0].settings, ...saved } as BitmapTraceSettings;
        if (BITMAP_TRACE_DETAILS.includes(detail)) return { ...validateTraceOptions(options), detail };
      }
    } catch { /* Use the default preset. */ }
    return { ...TRACE_PRESETS[0].settings };
  }
  let settings = $state.raw<BitmapTraceSettings>(restore());
  let live = $state(true);
  let view = $state<'side' | 'compare' | 'outline'>(
    (() => { try { const v = localStorage.getItem(VIEW_KEY); return v === 'compare' || v === 'outline' ? v : 'side'; } catch { return 'side'; } })());
  // The preview shows the whole image at zoom 1; `center` is the image point in the middle of every pane.
  const MAX_ZOOM = 64;
  let zoom = $state(1);
  let center = $state.raw(untrack(() => ({ x: source.width / 2, y: source.height / 2 })));
  let pane = $state.raw({ width: 330, height: 330 });
  let split = $state(50);
  let picking = $state(false);
  let dragging = $state<'pan' | 'split' | null>(null);
  let result = $state.raw<BitmapTrace | null>(null);
  let job = $state.raw<AbortController | null>(null);
  let failure = $state('');
  let original = $state.raw<HTMLImageElement | null>(null);
  // Colors picked from the image belong to the image, not the preset: a preset stays named with them.
  const preset = $derived(presetFor({ ...settings, fixedColors: [] }));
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
    // Colors picked from this image stay when the preset traces in color.
    if (picked) settings = { ...picked.settings, fixedColors: picked.settings.mode === 'color' && picked.settings.curveFit !== 'pixels' ? settings.fixedColors : [] };
  }
  function set<K extends keyof BitmapTraceSettings>(key: K, value: BitmapTraceSettings[K]) {
    settings = { ...settings, [key]: value };
  }
  function integer(event: Event & { currentTarget: HTMLInputElement }, key: 'colors' | 'threshold' | 'noise' | 'colorMerge', min: number, max: number) {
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

  // Preview geometry. Every pane has the same size and shows the same part of the image.
  /** Screen pixels per image pixel. */
  const scale = $derived(Math.min(pane.width / source.width, pane.height / source.height) * zoom);
  /** Keep some of the image in view. */
  const clampCenter = (x: number, y: number) => ({ x: Math.max(0, Math.min(source.width, x)), y: Math.max(0, Math.min(source.height, y)) });
  function resetView() {
    zoom = 1;
    center = { x: source.width / 2, y: source.height / 2 };
  }
  /** Zoom to `next`, keeping the image point under (px, py) (pane coordinates) where it is. */
  function zoomAt(next: number, px = pane.width / 2, py = pane.height / 2) {
    next = Math.max(1, Math.min(MAX_ZOOM, next));
    if (next === 1) { resetView(); return; }
    const before = scale, after = scale / zoom * next;
    const x = center.x + (px - pane.width / 2) / before, y = center.y + (py - pane.height / 2) / before;
    zoom = next;
    center = clampCenter(x - (px - pane.width / 2) / after, y - (py - pane.height / 2) / after);
  }
  /** The image point under a pointer event. */
  function imagePoint(event: MouseEvent, frame: HTMLElement) {
    // Pane coordinates start inside the frame's border.
    const box = frame.getBoundingClientRect(), px = event.clientX - box.left - frame.clientLeft, py = event.clientY - box.top - frame.clientTop;
    return { px, py, x: center.x + (px - pane.width / 2) / scale, y: center.y + (py - pane.height / 2) / scale };
  }
  /** Panes report their size; the canvases inside are redrawn to match. */
  function measure(node: HTMLElement) {
    const observer = new ResizeObserver(() => {
      const width = Math.max(1, Math.round(node.clientWidth)), height = Math.max(1, Math.round(node.clientHeight));
      if (width !== pane.width || height !== pane.height) pane = { width, height };
    });
    observer.observe(node);
    // The browser must not scroll the window or zoom the page while the pointer is over a preview.
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const at = imagePoint(event, node);
      const step = event.deltaMode === 1 ? event.deltaY * 33 : event.deltaY;
      zoomAt(zoom * Math.exp(-step * (event.ctrlKey ? 0.01 : 0.0018)), at.px, at.py);
    };
    node.addEventListener('wheel', wheel, { passive: false });
    return () => { observer.disconnect(); node.removeEventListener('wheel', wheel); };
  }
  let grab: { id: number; x: number; y: number; center: { x: number; y: number } } | null = null;
  function press(event: PointerEvent) {
    if (event.button !== 0 && event.button !== 1) return;
    const frame = event.currentTarget as HTMLElement, at = imagePoint(event, frame);
    if (picking && event.button === 0) { pick(at.x, at.y); return; }
    event.preventDefault();
    frame.setPointerCapture(event.pointerId);
    // In Compare, the divider is dragged; anywhere else moves the image.
    if (view === 'compare' && event.button === 0 && Math.abs(at.px - split / 100 * pane.width) <= 10) dragging = 'split';
    else {
      dragging = 'pan';
      grab = { id: event.pointerId, x: event.clientX, y: event.clientY, center };
    }
  }
  function drag(event: PointerEvent) {
    const frame = event.currentTarget as HTMLElement;
    if (!dragging || !frame.hasPointerCapture(event.pointerId)) return;
    if (dragging === 'split') split = Math.round(Math.max(0, Math.min(100, imagePoint(event, frame).px / pane.width * 100)));
    else if (grab?.id === event.pointerId)
      center = clampCenter(grab.center.x - (event.clientX - grab.x) / scale, grab.center.y - (event.clientY - grab.y) / scale);
  }
  function release(event: PointerEvent) {
    const frame = event.currentTarget as HTMLElement;
    if (frame.hasPointerCapture(event.pointerId)) frame.releasePointerCapture(event.pointerId);
    dragging = null;
    grab = null;
  }
  function keys(event: KeyboardEvent) {
    const step = 40 / scale;
    const move: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (event.key === '+' || event.key === '=') zoomAt(zoom * 1.5);
    else if (event.key === '-') zoomAt(zoom / 1.5);
    else if (event.key === '0') resetView();
    else if (move[event.key]) center = clampCenter(center.x + move[event.key][0], center.y + move[event.key][1]);
    else return;
    event.preventDefault();
  }

  // Picking colors from the original: each one becomes a palette color the trace must use.
  let sampler: CanvasRenderingContext2D | null = null;
  function pick(x: number, y: number) {
    if (!original || x < 0 || y < 0 || x >= source.width || y >= source.height) return;
    if (!sampler) {
      const canvas = document.createElement('canvas');
      canvas.width = source.width;
      canvas.height = source.height;
      sampler = canvas.getContext('2d', { willReadFrequently: true });
      sampler?.drawImage(original, 0, 0, source.width, source.height);
    }
    if (!sampler) return;
    const [r, g, b, a] = sampler.getImageData(Math.floor(x), Math.floor(y), 1, 1).data;
    if (a < 128) { failure = 'That part of the image is transparent.'; return; }
    const color = '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('');
    if (settings.fixedColors.includes(color)) return;
    if (settings.fixedColors.length >= MAX_TRACE_FIXED_COLORS) { failure = `No more than ${MAX_TRACE_FIXED_COLORS} colors can be picked.`; return; }
    failure = '';
    set('fixedColors', [...settings.fixedColors, color]);
  }
  const canPick = $derived(settings.mode === 'color' && settings.curveFit !== 'pixels');
  $effect(() => { if (!canPick) picking = false; });

  /** The traced shapes as canvas paths, in trace pixels. */
  const traced = $derived(result ? result.paint.map(paint => {
    const path = new Path2D();
    for (const ring of paint.contours) {
      path.moveTo(ring[0].x, ring[0].y);
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i], d = ring[(i + 1) % ring.length];
        if (a.out || d.in) {
          const b = a.out ?? a, c = d.in ?? d;
          path.bezierCurveTo(b.x, b.y, c.x, c.y, d.x, d.y);
        } else path.lineTo(d.x, d.y);
      }
      path.closePath();
    }
    return { paint, path };
  }) : []);
  /** Draw one pane: the canvas covers the pane and shows the image through the shared zoom and position. */
  function paint(canvas: HTMLCanvasElement, kind: 'original' | 'traced' | 'outline') {
    const ratio = devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.round(pane.width * ratio));
    canvas.height = Math.max(1, Math.round(pane.height * ratio));
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    // Device pixels per image pixel, and where the image's top left corner lands.
    const k = scale * ratio, left = canvas.width / 2 - center.x * k, top = canvas.height / 2 - center.y * k;
    canvas.dataset.scale = String(k);
    canvas.dataset.left = String(left);
    canvas.dataset.top = String(top);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const sharp = settings.curveFit === 'pixels' || k >= 4;
    if (kind !== 'traced' && original) {
      ctx.imageSmoothingEnabled = !sharp;
      if (kind === 'outline') ctx.globalAlpha = 0.35;
      ctx.drawImage(original, left, top, source.width * k, source.height * k);
      ctx.globalAlpha = 1;
    }
    if (kind === 'original' || !result) return;
    const unit = k * source.width / result.width;
    ctx.setTransform(unit, 0, 0, k * source.height / result.height, left, top);
    for (const { paint, path } of traced) {
      if (kind === 'traced') {
        ctx.globalAlpha = paint.opacity;
        ctx.fillStyle = paint.fill;
        ctx.fill(path, 'evenodd');
      } else {
        ctx.lineWidth = ratio / unit;
        ctx.strokeStyle = '#1f6fe5';
        ctx.stroke(path);
      }
    }
    ctx.globalAlpha = 1;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (kind === 'outline') {
      // Anchor points in view, when they are far enough apart to read.
      const shown: [number, number][] = [];
      const vertical = k * source.height / result.height;
      count: for (const p of result.paint) for (const ring of p.contours) for (const node of ring) {
        const x = left + node.x * unit, y = top + node.y * vertical;
        if (x < 0 || y < 0 || x > canvas.width || y > canvas.height) continue;
        shown.push([x, y]);
        if (shown.length > 4000) break count;
      }
      if (shown.length <= 4000) {
        ctx.lineWidth = ratio;
        ctx.fillStyle = '#ffffff';
        ctx.strokeStyle = '#1f6fe5';
        for (const [x, y] of shown) {
          ctx.beginPath();
          ctx.rect(x - 1.5 * ratio, y - 1.5 * ratio, 3 * ratio, 3 * ratio);
          ctx.fill();
          ctx.stroke();
        }
      }
    }
  }
  /** Repaint a preview canvas whenever the pane, the zoom, the trace or the original changes. */
  const draw = (kind: 'original' | 'traced' | 'outline') => (canvas: HTMLCanvasElement) => { paint(canvas, kind); };
  onDestroy(() => { job?.abort(); clearTimeout(timer); });

  const fitNames: Record<BitmapTraceOptions['curveFit'], string> = {
    'pixels': 'Pixels', 'very-tight': 'Very tight', 'tight': 'Tight', 'normal': 'Normal', 'smooth': 'Smooth', 'very-smooth': 'Very smooth',
  };
  const cornerNames: Record<BitmapTraceOptions['corners'], string> = { many: 'Many corners', normal: 'Normal', few: 'Few corners' };
  const zoomLevels = [1, 2, 4, 8, 16, 32];
  /** Where the image lies in a pane, for the checkered sheet that shows through its transparent parts. */
  const sheet = $derived(`left:${pane.width / 2 - center.x * scale}px;top:${pane.height / 2 - center.y * scale}px;width:${source.width * scale}px;height:${source.height * scale}px`);
  const cursor = $derived(picking ? 'crosshair' : dragging === 'split' ? 'ew-resize' : dragging ? 'grabbing' : 'grab');
</script>

<div class="trace-root">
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
      <p class="hint">The most {settings.mode === 'grayscale' ? 'grays' : 'colors'} the trace may use. Flat artwork uses only as many as it has.</p>
      <label class="field">Merge similar {settings.mode === 'grayscale' ? 'grays' : 'colors'}
        <span class="slider"><input type="range" min="0" max={MAX_TRACE_COLOR_MERGE} aria-label="Merge similar colors" value={settings.colorMerge}
          oninput={event => set('colorMerge', event.currentTarget.valueAsNumber)} />
          <input type="number" min="0" max={MAX_TRACE_COLOR_MERGE} aria-label="Merge similar colors value" value={settings.colorMerge}
            onchange={event => integer(event, 'colorMerge', 0, MAX_TRACE_COLOR_MERGE)} /></span>
      </label>
      <p class="hint">Raise this when one flat color comes out as several close shades.</p>
    {/if}
    {#if canPick}
      <div class="picked" role="group" aria-label="Picked colors">
        <button type="button" class="pick" aria-pressed={picking} onclick={() => picking = !picking}>{picking ? 'Click a color in the preview…' : 'Pick colors from image'}</button>
        {#each settings.fixedColors as color (color)}
          <button type="button" class="chip" style:background={color} title={`${color.toUpperCase()} — remove`} aria-label={`Remove picked color ${color.toUpperCase()}`}
            onclick={() => set('fixedColors', settings.fixedColors.filter(item => item !== color))}></button>
        {/each}
        {#if settings.fixedColors.length > 1}<button type="button" class="clear" onclick={() => set('fixedColors', [])}>Clear</button>{/if}
      </div>
      <p class="hint">{settings.fixedColors.length
        ? 'The trace uses these colors exactly, then adds its own up to the Colors amount. Click a color to remove it.'
        : 'Pick the exact colors of a logo or character so the trace cannot miss or blend them.'}</p>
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
    <label class="check"><input type="checkbox" aria-label="Straighten lines" checked={settings.straighten} disabled={settings.curveFit === 'pixels'}
      onchange={event => set('straighten', event.currentTarget.checked)} />Straighten lines</label>
    <p class="hint">Long, nearly straight edges become exact straight lines. Good for logos and lettering.</p>
    <label class="field">Noise reduction
      <span class="slider"><input type="range" min="0" max="100" aria-label="Noise reduction" value={Math.min(100, settings.noise)}
        oninput={event => set('noise', event.currentTarget.valueAsNumber)} />
        <input type="number" min="0" max="500" aria-label="Noise reduction value" value={settings.noise}
          onchange={event => integer(event, 'noise', 0, 500)} /></span>
    </label>
    <p class="hint">Areas smaller than this many pixels merge into their neighbors.</p>
    <label class="field">Clean up image
      <select aria-label="Clean up image" value={settings.denoise} onchange={event => set('denoise', event.currentTarget.value as BitmapTraceOptions['denoise'])}>
        <option value="off">Off</option><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option>
      </select>
    </label>
    <p class="hint">Evens out grain, scan texture and JPEG blocks before tracing, keeping the edges.</p>
    {#if settings.mode === 'color'}
      <label class="field">Edge cleanup
        <select aria-label="Edge cleanup" value={settings.edgeCleanup} onchange={event => set('edgeCleanup', event.currentTarget.value as BitmapTraceOptions['edgeCleanup'])}>
          <option value="off">Off</option><option value="normal">Normal</option><option value="strong">Strong (blurry images)</option>
        </select>
      </label>
      <p class="hint">Removes the thin bands of in-between color that soft edges leave where two colors meet.</p>
    {/if}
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
      <span class="zoom">
        <label>Zoom
          <select aria-label="Preview zoom" value={zoom} onchange={event => zoomAt(Number(event.currentTarget.value))}>
            {#if !zoomLevels.includes(zoom)}<option value={zoom}>{Math.round(zoom * 100)}%</option>{/if}
            {#each zoomLevels as level (level)}<option value={level}>{level === 1 ? 'Fit' : `${level * 100}%`}</option>{/each}
          </select>
        </label>
        <button type="button" onclick={resetView} disabled={zoom === 1 && center.x === source.width / 2 && center.y === source.height / 2}>Fit</button>
      </span>
    </div>
    <div class="frames" class:busy={!!job} style:--cursor={cursor}>
      {#if view === 'side'}
        <figure>
          <figcaption>Original</figcaption>
          <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
          <div class="frame" tabindex="0" role="group" aria-label="Original preview" {@attach measure} onpointerdown={press} onpointermove={drag} onpointerup={release} onpointercancel={release}
            ondblclick={resetView} onkeydown={keys}>
            <span class="sheet" style={sheet} aria-hidden="true"></span>
            <canvas {@attach draw('original')} aria-label="Original bitmap"></canvas>
          </div>
        </figure>
        <figure>
          <figcaption>Traced</figcaption>
          <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
          <div class="frame" tabindex="0" role="group" aria-label="Traced preview" {@attach measure} onpointerdown={press} onpointermove={drag} onpointerup={release} onpointercancel={release}
            ondblclick={resetView} onkeydown={keys}>
            <span class="sheet" style={sheet} aria-hidden="true"></span>
            <canvas {@attach draw('traced')} aria-label="Bitmap trace preview"></canvas>
          </div>
        </figure>
      {:else if view === 'compare'}
        <figure>
          <figcaption>Original <span aria-hidden="true">|</span> Traced — drag the divider to compare</figcaption>
          <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
          <div class="frame" tabindex="0" role="group" aria-label="Compare preview" {@attach measure} onpointerdown={press} onpointermove={drag} onpointerup={release} onpointercancel={release}
            ondblclick={resetView} onkeydown={keys}>
            <span class="sheet" style={sheet} aria-hidden="true"></span>
            <canvas {@attach draw('original')} aria-label="Original bitmap"></canvas>
            <canvas {@attach draw('traced')} aria-label="Bitmap trace preview" style:clip-path={`inset(0 0 0 ${split}%)`}></canvas>
            <span class="divider" style:left={`${split}%`} aria-hidden="true"></span>
          </div>
        </figure>
      {:else}
        <figure>
          <figcaption>Paths and anchor points</figcaption>
          <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
          <div class="frame" tabindex="0" role="group" aria-label="Outline preview" {@attach measure} onpointerdown={press} onpointermove={drag} onpointerup={release} onpointercancel={release}
            ondblclick={resetView} onkeydown={keys}>
            <span class="sheet" style={sheet} aria-hidden="true"></span>
            <canvas {@attach draw('outline')} aria-label="Bitmap trace outlines"></canvas>
          </div>
        </figure>
      {/if}
      {#if job}<div class="working" role="status">Tracing…</div>{/if}
    </div>
    {#if view === 'compare'}
      <label class="compare">Compare position
        <input type="range" min="0" max="100" aria-label="Compare position" bind:value={split} /></label>
    {/if}
    <p class="hint gestures">{picking ? 'Click a color in the preview to add it to the picked colors.' : 'Drag to move around the image, scroll to zoom in and out, double-click to fit.'}</p>
    <div class="summary" role="status" aria-live="polite">
      {#if stats && result}
        <span>{stats.colors} {stats.colors === 1 ? 'color' : 'colors'} · {stats.paths} {stats.paths === 1 ? 'path' : 'paths'} ·
          {stats.anchors.toLocaleString()} anchor points{current ? '' : ' (previous settings)'}</span>
        <span class="palette" aria-label="Traced colors">
          {#each result.paint.slice(0, 96) as color, index (index)}<span style:background={color.fill} title={color.fill.toUpperCase()}></span>{/each}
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
</div>

<style>
  .trace-root { display: flex; flex-direction: column; height: 100%; min-height: 0; }
  .trace-window { flex: 1 1 auto; min-height: 0; display: grid; grid-template-columns: 250px minmax(0, 1fr); gap: 18px; align-items: stretch; }
  .settings { display: grid; gap: 8px; align-content: start; min-height: 0; overflow-y: auto; padding: 2px 6px 2px 2px; }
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
  .picked { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; }
  .pick, .clear { font-size: 12px; padding: 3px 8px; }
  .pick[aria-pressed='true'] { background: #1f6fe5; color: #fff; }
  .chip { width: 20px; height: 20px; padding: 0; border: 1px solid #8888; border-radius: 3px; cursor: pointer; }
  .chip:hover { outline: 2px solid #d4493f; outline-offset: 1px; }
  .update { justify-self: start; }
  .preview { display: flex; flex-direction: column; gap: 8px; min-width: 0; min-height: 0; }
  .toolbar { display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; }
  .views { display: inline-flex; gap: 2px; padding: 2px; border-radius: 5px; background: #8882; }
  .views button { padding: 3px 10px; border-radius: 4px; }
  .views button[aria-checked='true'] { background: #1f6fe5; color: #fff; }
  .zoom, .zoom label { display: flex; align-items: center; gap: 6px; font-size: 12px; }
  .zoom button { padding: 3px 10px; }
  /* The panes take all the room the window gives them. */
  .frames { position: relative; flex: 1 1 auto; min-height: 180px; display: flex; gap: 12px; }
  .frames.busy canvas { opacity: .55; transition: opacity .2s; }
  figure { margin: 0; flex: 1 1 0; min-width: 0; min-height: 0; display: flex; flex-direction: column; gap: 4px; }
  figcaption { font-size: 11px; opacity: .75; }
  .frame { position: relative; flex: 1 1 auto; min-height: 0; overflow: hidden; border: 1px solid #8885; border-radius: 4px;
    background: #8881; touch-action: none; user-select: none; cursor: var(--cursor, grab); }
  .frame:focus-visible { outline: 2px solid #1f8fff; outline-offset: 1px; }
  .sheet { position: absolute; background: repeating-conic-gradient(#d7dae0 0 25%, #f6f7f9 0 50%) 0 0 / 16px 16px; }
  .frame canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
  .divider { position: absolute; top: 0; bottom: 0; width: 2px; margin-left: -1px; background: #1f6fe5; box-shadow: 0 0 0 1px #fff8; cursor: ew-resize; }
  .divider::after { content: ''; position: absolute; top: 50%; left: 50%; width: 14px; height: 28px; margin: -14px 0 0 -7px; border-radius: 7px;
    background: #1f6fe5; box-shadow: 0 0 0 1px #fff8; }
  .divider::before { content: ''; position: absolute; top: 0; bottom: 0; left: -9px; right: -9px; }
  .compare { display: flex; align-items: center; gap: 8px; font-size: 12px; width: 100%; }
  .compare input { flex: 1; }
  .gestures { margin: 0; }
  .working { position: absolute; top: 28px; right: 10px; padding: 3px 10px; border-radius: 12px; background: #1f6fe5; color: #fff; font-size: 11px; pointer-events: none; }
  .summary { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; font-size: 12px; min-height: 18px; }
  .palette { display: flex; flex-wrap: wrap; gap: 2px; max-width: 55%; }
  .palette span { width: 12px; height: 12px; border: 1px solid #8886; border-radius: 2px; }
  .failure { margin: 0; color: #d4493f; font-size: 12px; }
  .note { margin: 12px 0 0; font-size: 12px; opacity: .75; }
  .trace-actions { display: flex; justify-content: flex-end; gap: .5rem; margin-top: .75rem; }
  @media (max-width: 760px) {
    .trace-root { height: auto; }
    .trace-window { grid-template-columns: 1fr; }
    .settings { overflow: visible; }
    .frames { min-height: 300px; }
  }
</style>
