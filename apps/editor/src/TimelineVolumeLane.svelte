<script lang="ts">
  import type { AudioGainPoint } from '../../../packages/document/src';
  import { MAX_AUDIO_ENVELOPE_POINTS } from '../../../packages/document/src/audio-limits';

  /** One clip's envelope in lane pixels. `span` counts trimmed source samples. */
  type Segment = { id: string; left: number; right: number; span: number; points: AudioGainPoint[]; label: string };
  let { segments, width, height, label, disabled = false, change }: {
    segments: Segment[];
    width: number;
    height: number;
    label: string;
    disabled?: boolean;
    /** Empty `points` removes the envelope (full volume). */
    change: (id: string, points: AudioGainPoint[], final: boolean) => void;
  } = $props();

  const pad = 6;
  let drafts = $state<Record<string, AudioGainPoint[]>>({});
  let selected = $state<{ id: string; index: number } | null>(null);
  let drag: { pointer: number; id: string; index: number; moved: boolean } | null = null;
  let svg = $state<SVGSVGElement>();
  // Value readout shown at once on hover and live while dragging (native titles lag).
  let hover = $state<{ id: string; index: number } | null>(null);
  let active = $state<{ id: string; index: number } | null>(null);
  const tip = $derived(active ?? hover);
  function tipBox(x: number, y: number, text: string) {
    const w = Math.ceil(text.length * 6.2) + 12, h = 18;
    const left = Math.max(1, Math.min(width - w - 1, x - w / 2));
    const top = y - h - 9 >= 1 ? y - h - 9 : Math.min(height - h - 1, y + 9);
    return { x: left, y: top, w, h };
  }
  function withoutDraft(id: string) { const next = { ...drafts }; delete next[id]; return next; }
  const shown = (segment: Segment) => drafts[segment.id] ?? segment.points;
  const toY = (gain: number) => pad + (1 - gain) * Math.max(1, height - 2 * pad);
  const fromY = (py: number) => Math.max(0, Math.min(1, 1 - (py - pad) / Math.max(1, height - 2 * pad)));
  const scale = (segment: Segment) => (segment.right - segment.left) / Math.max(1, segment.span);
  const toX = (segment: Segment, sample: number) => segment.left + sample * scale(segment);
  const fromX = (segment: Segment, px: number) => Math.round((px - segment.left) / scale(segment));
  const gainAt = (points: readonly AudioGainPoint[], sample: number) => {
    if (!points.length) return 1;
    if (sample <= points[0].sample) return points[0].gain;
    for (let i = 1; i < points.length; i++)
      if (sample < points[i].sample) {
        const a = points[i - 1], b = points[i];
        return a.gain + (b.gain - a.gain) * (sample - a.sample) / (b.sample - a.sample);
      }
    return points[points.length - 1].gain;
  };
  function line(segment: Segment) {
    const points = shown(segment);
    if (!points.length) return `M${segment.left},${toY(1)} H${segment.right}`;
    return `M${segment.left},${toY(points[0].gain)} ` + points.map(p => `L${toX(segment, p.sample)},${toY(p.gain)}`).join(' ') +
      ` L${segment.right},${toY(points[points.length - 1].gain)}`;
  }
  const local = (event: PointerEvent) => {
    const box = svg!.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  };
  function publish(id: string, points: AudioGainPoint[], final: boolean) {
    if (final) { drafts = withoutDraft(id); }
    else drafts = { ...drafts, [id]: points };
    // Hand out plain records: draft state is a reactive proxy that cannot be cloned.
    change(id, points.map(point => ({ ...$state.snapshot(point) })), final);
  }
  function place(segment: Segment, points: readonly AudioGainPoint[], index: number, sample: number, gain: number) {
    const next = points.map(p => ({ ...p }));
    const min = index ? next[index - 1].sample + 1 : 0, max = index + 1 < next.length ? next[index + 1].sample - 1 : segment.span - 1;
    next[index] = { sample: Math.max(min, Math.min(max, Math.round(sample))), gain: Math.round(Math.max(0, Math.min(1, gain)) * 1000) / 1000 };
    return next;
  }
  function begin(event: PointerEvent, id: string, index: number) {
    if (disabled || drag || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    (event.currentTarget as Element).setPointerCapture(event.pointerId);
    selected = { id, index };
    active = { id, index };
    drag = { pointer: event.pointerId, id, index, moved: false };
  }
  function addAt(event: PointerEvent, segment: Segment) {
    if (disabled || drag || event.button !== 0 || !svg) return;
    const points = shown(segment);
    if (points.length >= MAX_AUDIO_ENVELOPE_POINTS || segment.span < 1) return;
    const { x, y } = local(event);
    const sample = Math.max(0, Math.min(segment.span - 1, fromX(segment, x)));
    if (points.some(p => p.sample === sample)) return;
    // Without points the clip plays at full volume; start from where the user clicked.
    const gain = points.length ? gainAt(points, sample) : fromY(y);
    const next = [...points.map(p => ({ ...p })), { sample, gain }].sort((a, b) => a.sample - b.sample);
    const index = next.findIndex(p => p.sample === sample);
    drafts = { ...drafts, [segment.id]: next };
    begin(event, segment.id, index);
    drag!.moved = true;
  }
  function move(event: PointerEvent) {
    if (!drag || event.pointerId !== drag.pointer || !svg) return;
    const segment = segments.find(s => s.id === drag!.id);
    if (!segment) return;
    const { x, y } = local(event);
    drag.moved = true;
    publish(drag.id, place(segment, shown(segment), drag.index, fromX(segment, x), fromY(y)), false);
  }
  function end(event: PointerEvent) {
    if (!drag || event.pointerId !== drag.pointer) return;
    const done = drag;
    drag = null;
    active = null;
    // Keep the readout if the pointer was released over the point (no enter event fires then).
    const under = document.elementFromPoint(event.clientX, event.clientY);
    hover = under instanceof SVGCircleElement && under.classList.contains('point') && svg?.contains(under) ? { id: done.id, index: done.index } : null;
    const segment = segments.find(s => s.id === done.id);
    if (done.moved && segment) publish(done.id, shown(segment), true);
    else if (drafts[done.id]) { drafts = withoutDraft(done.id); }
  }
  function remove(id: string, index: number) {
    const segment = segments.find(s => s.id === id);
    if (!segment || disabled) return;
    selected = null;
    hover = null;
    publish(id, shown(segment).filter((_, at) => at !== index), true);
  }
  function key(event: KeyboardEvent, segment: Segment, index: number) {
    if (disabled) return;
    if (event.key === 'Delete' || event.key === 'Backspace') { remove(segment.id, index); event.preventDefault(); event.stopPropagation(); return; }
    const p = shown(segment)[index];
    const frameSamples = Math.max(1, Math.round(1 / scale(segment) * (event.shiftKey ? 50 : 5)));
    const gainStep = event.shiftKey ? 0.1 : 0.01;
    const moves: Record<string, [number, number]> = { ArrowLeft: [-frameSamples, 0], ArrowRight: [frameSamples, 0], ArrowUp: [0, gainStep], ArrowDown: [0, -gainStep] };
    const delta = moves[event.key];
    if (!delta || !p) return;
    event.preventDefault();
    event.stopPropagation();
    publish(segment.id, place(segment, shown(segment), index, p.sample + delta[0], p.gain + delta[1]), true);
  }
</script>

<svg bind:this={svg} class="volume-lane" {width} {height} role="group" aria-label={label}
  onpointermove={move} onpointerup={end} onpointercancel={end} onlostpointercapture={end}>
  {#each segments as segment (segment.id)}
    {@const points = shown(segment)}
    <g data-volume-segment={segment.id}>
      <rect class="span" x={segment.left} y="0" width={Math.max(0, segment.right - segment.left)} {height} role="presentation"
        onpointerdown={event => addAt(event, segment)} />
      <line class="guide" x1={segment.left} x2={segment.right} y1={toY(0.5)} y2={toY(0.5)} />
      <path class="curve" d={line(segment)} />
      {#each points as p, index}
        <circle class="point" class:selected={selected?.id === segment.id && selected.index === index}
          cx={toX(segment, p.sample)} cy={toY(p.gain)} r="5" tabindex={disabled ? -1 : 0} role="button"
          aria-label={`${segment.label} volume point ${index + 1}: ${Math.round(p.gain * 100)} percent`}
          onpointerdown={event => begin(event, segment.id, index)}
          onfocus={() => selected = { id: segment.id, index }}
          onpointerenter={() => hover = { id: segment.id, index }}
          onpointerleave={() => { if (hover?.id === segment.id && hover.index === index) hover = null; }}
          oncontextmenu={event => { event.preventDefault(); event.stopPropagation(); remove(segment.id, index); }}
          onkeydown={event => key(event, segment, index)}></circle>
      {/each}
    </g>
  {/each}
  {#if tip}
    {@const tipSegment = segments.find(s => s.id === tip.id)}
    {@const tipPoint = tipSegment && shown(tipSegment)[tip.index]}
    {#if tipSegment && tipPoint}
      {@const text = `${Math.round(tipPoint.gain * 100)}%`}
      {@const box = tipBox(toX(tipSegment, tipPoint.sample), toY(tipPoint.gain), text)}
      <g class="tip" data-point-tip aria-hidden="true">
        <rect x={box.x} y={box.y} width={box.w} height={box.h} rx="3" />
        <text x={box.x + box.w / 2} y={box.y + box.h / 2}>{text}</text>
      </g>
    {/if}
  {/if}
</svg>

<style>
  .volume-lane { display: block; overflow: hidden; touch-action: none; user-select: none; --tip-stroke: #4ade80; }
  .span { fill: rgba(74, 222, 128, 0.08); cursor: crosshair; }
  .guide { stroke: var(--text-muted, #777); stroke-dasharray: 3 3; opacity: 0.5; pointer-events: none; }
  .curve { fill: none; stroke: #4ade80; stroke-width: 2; pointer-events: none; }
  .point { fill: #bbf7d0; stroke: #14532d; stroke-width: 1.5; cursor: move; }
  .point.selected { fill: #fff; stroke: #ffd45b; stroke-width: 2; }
  .point:focus-visible { outline: none; stroke: #ffd45b; stroke-width: 3; }
  .tip { pointer-events: none; }
  .tip rect { fill: #11151b; stroke: var(--tip-stroke); stroke-width: 1; opacity: 0.95; }
  .tip text { fill: #f1f5f9; font-size: 11px; dominant-baseline: central; text-anchor: middle; }
</style>
