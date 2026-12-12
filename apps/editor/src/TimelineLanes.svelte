<script lang="ts">
  import type { AudioGainPoint, Layer, Project } from '../../../packages/document/src';
  import type { MotionCurvePoint, MotionEase } from '../../../packages/document/src/motion-ease';
  import { motionEaseCurvePoints } from '../../../packages/document/src/motion-ease-presets';
  import TimelineCurveLane from './TimelineCurveLane.svelte';
  import TimelineVolumeLane from './TimelineVolumeLane.svelte';
  import {
    effectSpanValues, effectValueText, isCurveLane, laneEase, laneSpans, layerAudioClips, volumeLaneField,
    type LaneBox, type RowBox, type TimelineLane,
  } from './timeline-lanes';
  import type { CurveSegment } from './curve-lane-edit';

  type Row = Layer & { folderRowId?: string | null };
  let {
    rows, project, frameStart, cellWidth, width, frame, fps, disabled = false,
    commitEase, commitEnvelope, resize,
  }: {
    rows: RowBox<Row>[];
    project: Project;
    frameStart: number;
    cellWidth: number;
    width: number;
    frame: number;
    fps: number;
    disabled?: boolean;
    /** Save a curve lane's timing for one tween span. */
    commitEase: (layerId: string, spanId: string, lane: TimelineLane, ease: MotionEase) => void;
    commitEnvelope: (clipId: string, field: (typeof volumeLaneField)[keyof typeof volumeLaneField], points: AudioGainPoint[]) => void;
    resize: (layerId: string, laneKey: string, height: number, final: boolean) => void;
  } = $props();

  const frameX = (at: number) => (at - frameStart + 0.5) * cellWidth;
  function curveSegments(layer: Row, lane: TimelineLane): CurveSegment[] {
    return laneSpans(layer, lane).map(span => ({ id: span.id, left: frameX(span.start), right: frameX(span.end),
      points: motionEaseCurvePoints(laneEase(span, lane)), label: `${layer.name} frames ${span.start + 1} to ${span.end + 1}` }));
  }
  /** Effect lanes read out the effect's own values; the tween lane reads progress. */
  function valueText(layer: Row, lane: TimelineLane) {
    if (lane.kind !== 'effect' || !lane.effect) return (y: number) => `${Math.round(y * 100)}% of the way`;
    const spans = laneSpans(layer, lane), span = spans.find(s => s.start <= frame && frame <= s.end) ?? spans[0];
    const values = span && effectSpanValues(layer, span, lane.effect);
    return (y: number) => values ? effectValueText(values, y) : `${Math.round(y * 100)}%`;
  }
  function volumeSegments(layer: Row, field: (typeof volumeLaneField)[keyof typeof volumeLaneField]) {
    return layerAudioClips(project, layer.id).flatMap(clip => {
      const audio = project.assets.find(asset => asset.id === clip.assetId)?.audio;
      if (!audio) return [];
      const span = (clip.endSamples ?? audio.frames) - clip.offsetSamples;
      const left = (clip.startFrame - frameStart) * cellWidth;
      return [{ id: clip.id, left, right: left + span / audio.sampleRate * fps * cellWidth, span,
        points: (clip[field] ?? []).map(p => ({ ...p })), label: `${layer.name} sound at frame ${clip.startFrame + 1}` }];
    });
  }
  const easeOf = (points: MotionCurvePoint[]): MotionEase => ({ kind: 'curve', points });

  let sizing: { pointer: number; layerId: string; key: string; y: number; height: number } | null = null;
  function startResize(event: PointerEvent, layerId: string, box: LaneBox) {
    if (event.button !== 0 || disabled) return;
    event.preventDefault();
    (event.currentTarget as Element).setPointerCapture(event.pointerId);
    sizing = { pointer: event.pointerId, layerId, key: box.lane.key, y: event.clientY, height: box.height };
  }
  function moveResize(event: PointerEvent, final = false) {
    if (!sizing || event.pointerId !== sizing.pointer) return;
    resize(sizing.layerId, sizing.key, sizing.height + event.clientY - sizing.y, final);
    if (final) sizing = null;
  }
  const playhead = $derived((frame - frameStart + 0.5) * cellWidth);
</script>

<!-- Lanes have no context menu for now; right-clicking a curve point still deletes it. -->
<div class="timeline-lanes" aria-label="Expanded layer lanes">
  {#each rows as box (box.row.id)}
    {#each box.lanes as laneBox (laneBox.lane.key)}
      {@const lane = laneBox.lane}
      <div class="lane" style:top={`${laneBox.top}px`} style:height={`${laneBox.height}px`}
        data-lane={lane.kind} data-lane-effect={lane.effect} data-lane-layer={box.row.id} role="group" aria-label={`${box.row.name} ${lane.label}`}
        oncontextmenu={event => { event.preventDefault(); event.stopPropagation(); }}>
        {#if isCurveLane(lane)}
          {#key lane.channel}<TimelineCurveLane segments={curveSegments(box.row, lane)} {width} height={laneBox.height - 4}
            disabled={disabled || box.row.locked || !box.row.visible} tone={lane.kind === 'effect' ? 'effect' : 'tween'}
            label={`${box.row.name} ${lane.label} curve`} valueText={valueText(box.row, lane)}
            change={(spanId, points, final) => { if (final) commitEase(box.row.id, spanId, lane, easeOf(points)); }} />{/key}
        {:else}
          {@const field = volumeLaneField[lane.kind as keyof typeof volumeLaneField]}
          <TimelineVolumeLane segments={volumeSegments(box.row, field)} {width} height={laneBox.height - 4} {disabled}
            label={`${box.row.name} ${lane.label}`}
            change={(clipId, points, final) => { if (final) commitEnvelope(clipId, field, points); }} />
        {/if}
        <span class="playhead" style:left={`${playhead}px`}></span>
        <div class="lane-resize" role="separator" aria-orientation="horizontal" aria-label={`Resize ${box.row.name} ${lane.label}`}
          onpointerdown={event => startResize(event, box.row.id, laneBox)}
          onpointermove={event => moveResize(event)} onpointerup={event => moveResize(event, true)}
          onpointercancel={event => moveResize(event, true)}></div>
      </div>
    {/each}
  {/each}
</div>

<style>
  .timeline-lanes { position: absolute; inset: 0; pointer-events: none; overflow: hidden; z-index: 1; }
  .lane { position: absolute; left: 0; right: 0; pointer-events: auto; background: var(--panel-bg, #1b1e24);
    border-bottom: 1px solid #242730; box-sizing: border-box; }
  .playhead { position: absolute; top: 0; bottom: 0; width: 1px; background: #ff7d87; pointer-events: none; }
  .lane-resize { position: absolute; left: 0; right: 0; bottom: -2px; height: 6px; cursor: ns-resize; }
  .lane-resize:hover { background: color-mix(in srgb, var(--accent, #60a5fa) 40%, transparent); }
</style>
