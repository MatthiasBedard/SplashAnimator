<script lang="ts">
  import { insertMotionCurveKnot, MOTION_CURVE_MAX_POINTS, type MotionCurvePoint } from '../../../packages/document/src/motion-ease';
  import { moveCurveHandle, moveCurvePoint, removeCurvePoint, type CurveSegment } from './curve-lane-edit';
  let {
    segments,
    width,
    height,
    label,
    disabled = false,
    valueText = (y: number) => `${Math.round(y * 100)}%`,
    tone = 'tween',
    change,
  }: {
    segments: CurveSegment[];
    width: number;
    height: number;
    label: string;
    disabled?: boolean;
    valueText?: (y: number) => string;
    /** Line color family: tween timing (blue) or an effect's timing (orange). */
    tone?: 'tween' | 'effect';
    /** `final` is false while dragging (preview) and true on release. */
    change: (id: string, points: MotionCurvePoint[], final: boolean) => void;
  } = $props();

  const pad = 8;
  let drafts = $state<Record<string, MotionCurvePoint[]>>({});
  let selected = $state<{ id: string; index: number } | null>(null);
  let drag: { pointer: number; id: string; index: number; part: 'point' | 'in' | 'out'; moved: boolean } | null = null;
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

  const shown = (segment: CurveSegment) => drafts[segment.id] ?? segment.points;
  // One vertical range for the whole lane so segments compare at a glance.
  const range = $derived.by(() => {
    let low = -0.1, high = 1.1;
    for (const segment of segments)
      for (const p of shown(segment))
        for (const y of [p.y, p.y + p.iy, p.y + p.oy]) { low = Math.min(low, y - 0.05); high = Math.max(high, y + 0.05); }
    return { low, high };
  });
  const toY = (y: number) => pad + (range.high - y) / (range.high - range.low) * Math.max(1, height - 2 * pad);
  const fromY = (py: number) => range.high - (py - pad) / Math.max(1, height - 2 * pad) * (range.high - range.low);
  const toX = (segment: CurveSegment, x: number) => segment.left + x * (segment.right - segment.left);
  const fromX = (segment: CurveSegment, px: number) => (px - segment.left) / Math.max(1, segment.right - segment.left);

  function path(segment: CurveSegment) {
    const points = shown(segment);
    let d = `M${toX(segment, points[0].x)},${toY(points[0].y)}`;
    for (let i = 1; i < points.length; i++) {
      const p = points[i - 1], q = points[i];
      d += ` C${toX(segment, p.x + p.ox)},${toY(p.y + p.oy)} ${toX(segment, q.x + q.ix)},${toY(q.y + q.iy)} ${toX(segment, q.x)},${toY(q.y)}`;
    }
    return d;
  }
  function local(event: PointerEvent) {
    const box = svg!.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  }
  function segmentOf(id: string) { return segments.find(segment => segment.id === id); }
  function publish(id: string, points: MotionCurvePoint[], final: boolean) {
    if (final) {
      drafts = withoutDraft(id);
    } else drafts = { ...drafts, [id]: points };
    // Hand out plain records: draft state is a reactive proxy that cannot be cloned.
    change(id, points.map(point => ({ ...$state.snapshot(point) })), final);
  }
  function begin(event: PointerEvent, id: string, index: number, part: 'point' | 'in' | 'out') {
    if (disabled || drag || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    (event.currentTarget as Element).setPointerCapture(event.pointerId);
    selected = { id, index };
    if (part === 'point') active = { id, index };
    drag = { pointer: event.pointerId, id, index, part, moved: false };
  }
  function addAt(event: PointerEvent, segment: CurveSegment) {
    if (disabled || drag || event.button !== 0 || !svg) return;
    const points = shown(segment);
    if (points.length >= MOTION_CURVE_MAX_POINTS) return;
    const at = fromX(segment, local(event).x);
    const inserted = insertMotionCurveKnot(points, at);
    if (!inserted) return;
    event.preventDefault();
    drafts = { ...drafts, [segment.id]: inserted.points };
    begin(event, segment.id, inserted.index, 'point');
    drag!.moved = true; // a click that adds a point always publishes it
  }
  function move(event: PointerEvent) {
    if (!drag || event.pointerId !== drag.pointer || !svg) return;
    const segment = segmentOf(drag.id);
    if (!segment) return;
    const { x, y } = local(event), points = shown(segment), p = points[drag.index];
    if (!p) return;
    let next: MotionCurvePoint[];
    if (drag.part === 'point') next = moveCurvePoint(points, drag.index, fromX(segment, x), fromY(y));
    else next = moveCurveHandle(points, drag.index, drag.part, fromX(segment, x) - p.x, fromY(y) - p.y, event.altKey);
    drag.moved = true;
    publish(drag.id, next, false);
  }
  function end(event: PointerEvent) {
    if (!drag || event.pointerId !== drag.pointer) return;
    const done = drag;
    drag = null;
    active = null;
    // Keep the readout if the pointer was released over the point (no enter event fires then).
    const under = document.elementFromPoint(event.clientX, event.clientY);
    hover = under instanceof SVGCircleElement && under.classList.contains('point') && svg?.contains(under) ? { id: done.id, index: done.index } : null;
    const segment = segmentOf(done.id);
    if (done.moved && segment) publish(done.id, shown(segment), true);
    else if (drafts[done.id]) { drafts = withoutDraft(done.id); }
  }
  function remove(id: string, index: number) {
    const segment = segmentOf(id);
    if (!segment || disabled) return;
    const points = shown(segment);
    if (index <= 0 || index >= points.length - 1) return;
    selected = null;
    hover = null;
    publish(id, removeCurvePoint(points, index), true);
  }
  function key(event: KeyboardEvent, id: string, index: number) {
    const segment = segmentOf(id);
    if (!segment || disabled) return;
    const points = shown(segment), p = points[index];
    if (event.key === 'Delete' || event.key === 'Backspace') { remove(id, index); event.preventDefault(); event.stopPropagation(); return; }
    const step = event.shiftKey ? 0.1 : 0.01;
    const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
    const delta = moves[event.key];
    if (!delta) return;
    event.preventDefault();
    event.stopPropagation();
    publish(id, moveCurvePoint(points, index, p.x + delta[0], p.y + delta[1]), true);
  }
</script>

<svg bind:this={svg} class="curve-lane" class:effect={tone === 'effect'} {width} {height} role="group" aria-label={label}
  onpointermove={move} onpointerup={end} onpointercancel={end} onlostpointercapture={end}>
  {#each segments as segment (segment.id)}
    {@const points = shown(segment)}
    {@const w = Math.max(0, segment.right - segment.left)}
    <g data-curve-segment={segment.id}>
      <rect class="span" x={segment.left} y="0" width={w} {height} role="presentation"
        onpointerdown={event => addAt(event, segment)} />
      <line class="guide" x1={segment.left} x2={segment.right} y1={toY(0)} y2={toY(0)} />
      <line class="guide" x1={segment.left} x2={segment.right} y1={toY(1)} y2={toY(1)} />
      <path class="curve" d={path(segment)} />
      {#each points as p, index}
        {#if selected?.id === segment.id && selected.index === index}
          {#if index > 0}
            <line class="arm" x1={toX(segment, p.x)} y1={toY(p.y)} x2={toX(segment, p.x + p.ix)} y2={toY(p.y + p.iy)} />
            <circle class="handle" cx={toX(segment, p.x + p.ix)} cy={toY(p.y + p.iy)} r="4" role="presentation"
              onpointerdown={event => begin(event, segment.id, index, 'in')} />
          {/if}
          {#if index < points.length - 1}
            <line class="arm" x1={toX(segment, p.x)} y1={toY(p.y)} x2={toX(segment, p.x + p.ox)} y2={toY(p.y + p.oy)} />
            <circle class="handle" cx={toX(segment, p.x + p.ox)} cy={toY(p.y + p.oy)} r="4" role="presentation"
              onpointerdown={event => begin(event, segment.id, index, 'out')} />
          {/if}
        {/if}
        <circle class="point" class:selected={selected?.id === segment.id && selected.index === index}
          class:fixed={index === 0 || index === points.length - 1}
          cx={toX(segment, p.x)} cy={toY(p.y)} r="5" tabindex={disabled ? -1 : 0} role="button"
          aria-label={`${segment.label} point ${index + 1} of ${points.length}: time ${Math.round(p.x * 100)}%, ${valueText(p.y)}`}
          onpointerdown={event => begin(event, segment.id, index, 'point')}
          onfocus={() => selected = { id: segment.id, index }}
          onpointerenter={() => hover = { id: segment.id, index }}
          onpointerleave={() => { if (hover?.id === segment.id && hover.index === index) hover = null; }}
          oncontextmenu={event => { event.preventDefault(); event.stopPropagation(); remove(segment.id, index); }}
          onkeydown={event => key(event, segment.id, index)}></circle>
      {/each}
    </g>
  {/each}
  {#if tip}
    {@const tipSegment = segments.find(s => s.id === tip.id)}
    {@const tipPoint = tipSegment && shown(tipSegment)[tip.index]}
    {#if tipSegment && tipPoint}
      {@const text = valueText(tipPoint.y)}
      {@const box = tipBox(toX(tipSegment, tipPoint.x), toY(tipPoint.y), text)}
      <g class="tip" data-point-tip aria-hidden="true">
        <rect x={box.x} y={box.y} width={box.w} height={box.h} rx="3" />
        <text x={box.x + box.w / 2} y={box.y + box.h / 2}>{text}</text>
      </g>
    {/if}
  {/if}
</svg>

<style>
  .curve-lane { display: block; overflow: hidden; touch-action: none; user-select: none;
    --line: #70c8ff; --span: rgba(96, 165, 250, 0.08); --point: #a4ddff; --point-edge: #163e62; --tip-stroke: #70c8ff; }
  .curve-lane.effect { --line: #fb923c; --span: rgba(251, 146, 60, 0.08); --point: #fed7aa; --point-edge: #7c2d12; --tip-stroke: #fb923c; }
  .span { fill: var(--span); cursor: crosshair; }
  .guide { stroke: var(--text-muted, #777); stroke-width: 1; stroke-dasharray: 3 3; opacity: 0.6; pointer-events: none; }
  .curve { fill: none; stroke: var(--line); stroke-width: 2; pointer-events: none; }
  .arm { stroke: #ffd45b; stroke-width: 1; pointer-events: none; }
  .handle { fill: #ffd45b; stroke: #3d2f00; cursor: move; }
  .point { fill: var(--point); stroke: var(--point-edge); stroke-width: 1.5; cursor: move; }
  .point.fixed { fill: #6b7b8c; cursor: pointer; }
  .point.selected { fill: #ffffff; stroke: #ffd45b; stroke-width: 2; }
  .point:focus-visible { outline: none; stroke: #ffd45b; stroke-width: 3; }
  .tip { pointer-events: none; }
  .tip rect { fill: #11151b; stroke: var(--tip-stroke); stroke-width: 1; opacity: 0.95; }
  .tip text { fill: #f1f5f9; font-size: 11px; dominant-baseline: central; text-anchor: middle; }
</style>
