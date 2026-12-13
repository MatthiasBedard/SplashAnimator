import { createSubscriber } from 'svelte/reactivity';
import { type AudioClip, type FrameComment, type FrameLabel, type Layer } from '../../../packages/document/src';
import { hasAnnotationKey } from '../../../packages/document/src/frame-annotation-owner';
import { timelineHeldKey, timelineTweenCell, tweenCellKind } from './timeline-tween-cell';
import { DEFAULT_FRAME_WIDTH } from './timeline-zoom';
import { displayPixelRatio } from './display-pixel-ratio';
import { canvasTheme } from './canvas-theme';
const forcedColorsQuery = '(forced-colors: active)';
const subscribeForcedColors = createSubscriber(update => {
  const media = window.matchMedia(forcedColorsQuery);
  media.addEventListener('change', update);
  return () => media.removeEventListener('change', update);
});
export type TimelinePaint = {
  width: number;
  height: number;
  layers: (Layer & { folderRowId?: string })[];
  duration: number;
  frame: number;
  frameLabels?: readonly FrameLabel[];
  frameComments?: readonly FrameComment[];
  frameScripts?: readonly { frame: number; layerId?: string }[];
  audioClips?: readonly AudioClip[];
  frameStart: number;
  cellWidth: number;
  layerId: string;
  start: number;
  end: number;
  selectedTracks: string[];
  blockSelected: boolean;
  multiTrack?: boolean;
  hideGeneratedKeyMarkers?: boolean;
  timelineDrag?: {
    block?: boolean;
    cross?: boolean;
    target?: string | null;
    layers: string[];
    targets?: string[];
    at: number;
    start: number;
    end: number;
  } | null;
  timelineContextCell?: { layerId: string; frame: number } | null;
  /** A key a floating (not yet committed) move will write; drawn like a filled key. */
  pendingKey?: { layerId: string; frame: number } | null;
  /** Top of each visible row when expanded layers push later rows down. */
  rowTops?: readonly number[];
};
/** Shared scene/definition timeline raster: dimensions, keys, tweens and playhead stay identical. */
export function paintTimeline(canvas: HTMLCanvasElement, model: TimelinePaint) {
  const {
    width,
    height,
    layers,
    duration,
    frame,
    frameLabels,
    frameComments,
    frameScripts,
    audioClips,
    frameStart,
    cellWidth,
    layerId,
    start,
    end,
    selectedTracks,
    blockSelected,
    multiTrack = selectedTracks.length > 1,
    hideGeneratedKeyMarkers,
    timelineDrag,
    timelineContextCell,
    pendingKey,
    rowTops,
  } = model;
  const c = canvas,
    dpr = displayPixelRatio();
  subscribeForcedColors();
  const forcedColors = window.matchMedia(forcedColorsQuery).matches;
  const colors = canvasTheme();
  c.width = Math.round(width * dpr);
  c.height = Math.round(height * dpr);
  const ctx = c.getContext('2d')!;
  ctx.scale(dpr, dpr);
  ctx.font = '10px system-ui';
  const count = Math.ceil(width / cellWidth);
  const annotationRow = (entry: { frame: number; layerId?: string }) =>
    layers.findIndex(layer => layer.id === entry.layerId && hasAnnotationKey(layer, entry.frame));
  const rowTop = (row: number) => rowTops?.[row] ?? 25 + row * 28;
  const inset = (value: number) => value * cellWidth / DEFAULT_FRAME_WIDTH;
  // Spatial tweens live on keys. Track the visible span so its cells and arrow agree.
  const spatialEnds = layers.map(() => -1);
  const tweenSpans = layers.map((layer) => {
    const spans: { start: number; end: number }[] = layer.folderRowId ? [] : [...(layer.liveMotionSpans ?? [])];
    // A pending key in tween cells will close a tween to it when it is written, so
    // draw that arrow too.
    if (!layer.folderRowId && pendingKey?.layerId === layer.id && pendingKey.frame < duration) {
      const held = timelineHeldKey(layer, pendingKey.frame);
      // Frames held after a tween's end key (or an open motion key) are tween cells,
      // and a key written there extends the motion from that key.
      if (held && held.frame < pendingKey.frame && held.shapes.length &&
          (held.openMotionTween || layer.liveMotionSpans?.some(span => span.end === held.frame)))
        spans.push({ start: held.frame, end: pendingKey.frame });
    }
    return spans;
  });
  for (let i = 0; i < count; i++) {
    const f = i + frameStart,
      x = i * cellWidth;
    ctx.fillStyle = colors.timelineRulerBackground;
    ctx.fillRect(x, 0, cellWidth, 25);
    ctx.fillStyle = colors.timelineRulerText;
    if (f === 0 || (f + 1) % 5 === 0) ctx.fillText(String(f + 1), x + 2, 16);
    layers.forEach((l, row) => {
      const y = rowTop(row);
      const held = f < duration && !l.folderRowId ? timelineHeldKey(l, f) : undefined;
      const tween = held && timelineTweenCell(l, f, held.frame)?.span;
      if (held && !held.endOfLayer && (f === frameStart || f === held.frame) &&
          (held.spatial?.interpolate || Object.values(held.spatial?.depth?.tweens ?? {}).some(Boolean) ||
            held.shapes.some(shape => shape.depth?.tweens?.rx || shape.depth?.tweens?.ry))) {
        const next = l.keys[l.keys.indexOf(held) + 1];
        if (next && !next.endOfLayer && (!l.cameraLayer || (held.spatial?.camera && next.spatial?.camera))) {
          spatialEnds[row] = next.frame;
          if (tween?.start !== held.frame || tween.end !== next.frame)
            tweenSpans[row].push({ start: held.frame, end: next.frame });
        }
      }
      const spatialTween = f < spatialEnds[row];
      const openMotion = held?.shapes.length && held.openMotionTween;
      // Pose layers (IK armatures) draw their span in one color with markers on pose keyframes only;
      // the keys between them are generated from the rig.
      const armature = l.folderRowId ? undefined : l.armature;
      const posed = armature && f >= armature.poses[0].frame && f < (armature.end ?? duration);
      ctx.fillStyle =
        f >= duration || held?.endOfLayer
          ? colors.timelineOutside
          : posed
            ? '#b9a4ff'
          : l.cameraLayer && !forcedColors ? (l.id === layerId ? '#f6ce53' : '#bf9f45')
          : tween
            ? tweenCellKind(tween) === 'shape'
              ? '#4ade80'
              : '#60a5fa'
            : openMotion
              ? '#60a5fa'
            : l.id === layerId
              ? f % 5 === 4
                ? colors.timelineActiveFifth
                : colors.timelineActiveRow
              : f % 5 === 4
                ? colors.timelineFifth
                : colors.timelineRow;
      ctx.fillRect(x, y, cellWidth - 1, 27);
      if (
        !l.folderRowId &&
        (l.id === layerId || (multiTrack && selectedTracks.includes(l.id))) &&
        (end > start || blockSelected) &&
        f >= start &&
        f <= end
      ) {
        if (tween || spatialTween || openMotion) {
          ctx.strokeStyle = colors.timelineOutline;
          ctx.strokeRect(x + 0.5, y + 0.5, cellWidth - 2, 26);
        } else {
          ctx.fillStyle = colors.timelineSelection;
          ctx.fillRect(x, y, cellWidth - 1, 27);
        }
      }
      if (
        timelineDrag &&
        (timelineDrag.block
          ? timelineDrag.targets?.includes(l.id)
          : timelineDrag.cross
            ? timelineDrag.target === l.id
            : timelineDrag.layers.includes(l.id)) &&
        f >= timelineDrag.at &&
        f <= timelineDrag.at + timelineDrag.end - timelineDrag.start
      ) {
        ctx.fillStyle = '#91632f';
        ctx.fillRect(x, y, cellWidth - 1, 27);
      }
      if (timelineContextCell?.layerId === l.id && timelineContextCell.frame === f) {
        ctx.strokeStyle = colors.timelineOutline;
        ctx.strokeRect(x + 0.5, y + 0.5, cellWidth - 2, 26);
      }
      if (f < duration && !l.folderRowId && !held?.endOfLayer) {
        const generated = hideGeneratedKeyMarkers && tween && 'autoRefresh' in tween &&
          tween.autoRefresh && tween.start < f && f < tween.end;
        const key = held?.frame === f && !generated && !posed ? held : undefined;
        const pending = pendingKey?.layerId === l.id && pendingKey.frame === f;
        ctx.fillStyle = tween || openMotion || l.cameraLayer && !forcedColors ? '#000000' : l.visible ? colors.timelineKey : colors.timelineHiddenKey;
        if (key || pending) {
          ctx.beginPath();
          ctx.arc(x + inset(8), y + 17, 3, 0, Math.PI * 2);
          if (pending || key!.shapes.length || key!.spatial?.camera) ctx.fill();
          else {
            ctx.strokeStyle = colors.timelineEmptyKey;
            ctx.stroke();
          }
        } else if (posed && armature.poses.some(item => item.frame === f)) {
          // A pose keyframe: a small diamond, as Flash marks pose keys.
          ctx.fillStyle = '#000000';
          ctx.beginPath();
          ctx.moveTo(x + inset(8), y + 13);
          ctx.lineTo(x + inset(8) + 4, y + 17);
          ctx.lineTo(x + inset(8), y + 21);
          ctx.lineTo(x + inset(8) - 4, y + 17);
          ctx.closePath();
          ctx.fill();
        } else if (!tween && !spatialTween && !posed && (held?.shapes.length || held?.spatial?.camera)) {
          ctx.fillRect(x + inset(4), y + 19, inset(10), 1);
        }
      }
    });
  }
  // One continuous arrow per authored span, clipped at the viewport rather than
  // inventing endpoints when its source or destination scrolls off screen.
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 25, width, height - 25);
  ctx.clip();
  tweenSpans.forEach((spans, row) => {
    for (const span of spans) {
      const start = (span.start - frameStart) * cellWidth + inset(12),
        end = (span.end - frameStart) * cellWidth + inset(3),
        y = rowTop(row) + 17.5;
      ctx.strokeStyle = '#000000';
      ctx.fillStyle = '#000000';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(start, y);
      ctx.lineTo(end, y);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(end, y);
      ctx.lineTo(end - 5, y - 4);
      ctx.lineTo(end - 5, y + 4);
      ctx.closePath();
      ctx.fill();
    }
  });
  ctx.restore();
  const x = (frame - frameStart) * cellWidth;
  ctx.fillStyle = forcedColors ? 'Highlight' : '#ff7d87';
  ctx.fillRect(x, 0, cellWidth, 23);
  const line = x + inset(8), lineHeight = Math.max(0, height - 23);
  ctx.fillRect(line - (forcedColors ? 1 : 0), 23, forcedColors ? 3 : 1, lineHeight);
  ctx.fillStyle = forcedColors ? 'HighlightText' : '#251a20';
  if (forcedColors) ctx.fillRect(line, 23, 1, lineHeight);
  ctx.fillText(String(frame + 1), x + 3, 16);
  if (frameLabels?.length) {
    ctx.fillStyle = colors.timelineLabel;
    const placed = frameLabels.map(label => ({ label, row: annotationRow(label) }));
    const nextLabelByRow = new Map<number, number>();
    for (const { label, row } of placed.reverse()) {
      if (row < 0) continue;
      const nextLabel = nextLabelByRow.get(row) ?? duration;
      nextLabelByRow.set(row, label.frame);
      const left = (label.frame - frameStart) * cellWidth;
      if (left >= width) continue;
      const labelLayer = layers[row];
      const nextKey = labelLayer.keys.find(({ frame: at }) => {
        if (at <= label.frame) return false;
        const span = hideGeneratedKeyMarkers && timelineTweenCell(labelLayer, at, at)?.span;
        return !(span && 'autoRefresh' in span && span.start < at && at < span.end);
      });
      const next = Math.min(nextKey?.frame ?? duration, nextLabel);
      const right = Math.min(width, (next - frameStart) * cellWidth);
      if (right <= 0) continue;
      const top = rowTop(row);
      const textLeft = left + 9, clipLeft = Math.max(0, textLeft);
      if (clipLeft < right) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(clipLeft, top + 19, right - clipLeft, 8);
        ctx.clip();
        ctx.font = '8px system-ui';
        ctx.fillText(label.name, textLeft, top + 26);
        ctx.restore();
      }
      if (left >= 0) {
        const flag = top + 20;
        ctx.fillRect(left + 1, flag, 1, 6);
        ctx.beginPath();
        ctx.moveTo(left + 2, flag);
        ctx.lineTo(left + 7, flag + 2);
        ctx.lineTo(left + 2, flag + 4);
        ctx.fill();
      }
    }
  }
  const audioStarts = new Map<number, Set<number>>();
  for (const { layerId: owner, startFrame } of audioClips ?? []) {
    if (!owner || startFrame < frameStart || startFrame >= frameStart + count || startFrame >= duration) continue;
    const row = layers.findIndex(layer => layer.id === owner && !layer.folderRowId);
    if (row < 0) continue;
    const starts = audioStarts.get(row) ?? new Set<number>();
    starts.add(startFrame);
    audioStarts.set(row, starts);
  }
  const compact = cellWidth < DEFAULT_FRAME_WIDTH;
  const compactScriptCells = new Set<string>();
  ctx.font = 'bold 8px monospace';
  for (const script of frameScripts ?? []) {
    const at = script.frame;
    if (at < frameStart || at >= frameStart + count || at >= duration) continue;
    const row = annotationRow(script);
    if (row < 0) continue;
    const sharesAudio = compact && audioStarts.get(row)?.has(at);
    if (sharesAudio) compactScriptCells.add(`${row}:${at}`);
    const top = rowTop(row) + (sharesAudio ? 0 : 2);
    const left = (at - frameStart) * cellWidth + Math.max(0, cellWidth - 8);
    ctx.fillStyle = '#164e63';
    ctx.fillRect(left, top, 7, 9);
    ctx.fillStyle = '#ecfeff';
    ctx.fillText('S', left + 1, top + 7);
  }
  for (const [row, starts] of audioStarts) {
    for (const at of starts) {
      const aboveAudio = compactScriptCells.has(`${row}:${at}`);
      const left = (at - frameStart) * cellWidth + (compact ? 2 : 1);
      const top = rowTop(row) + (aboveAudio ? 9 : 2);
      const size = compact ? 5 : 8;
      ctx.save();
      ctx.translate(left, top);
      ctx.scale(size / 8, size / 8);
      ctx.fillStyle = forcedColors ? 'Canvas' : '#243042';
      ctx.fillRect(0, 0, 8, 8);
      ctx.fillStyle = ctx.strokeStyle = forcedColors ? 'CanvasText' : '#deedff';
      ctx.beginPath();
      ctx.moveTo(1, 3);
      ctx.lineTo(2.5, 3);
      ctx.lineTo(4.5, 1);
      ctx.lineTo(4.5, 7);
      ctx.lineTo(2.5, 5);
      ctx.lineTo(1, 5);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(5.75, 2);
      ctx.quadraticCurveTo(8, 4, 5.75, 6);
      ctx.stroke();
      ctx.restore();
    }
  }
  for (const comment of frameComments ?? []) {
    const at = comment.frame;
    if (at < frameStart || at >= frameStart + count || at >= duration) continue;
    const row = annotationRow(comment);
    if (row < 0) continue;
    const left = (at - frameStart) * cellWidth;
    ctx.fillStyle = colors.timelineComment;
    const sharesAudio = audioStarts.get(row)?.has(at);
    const besideAudio = compactScriptCells.has(`${row}:${at}`);
    const top = sharesAudio ? 11 : cellWidth < 14 ? 12 : 2;
    ctx.fillRect(left + (besideAudio ? 0 : 2), rowTop(row) + top, besideAudio ? 2 : Math.min(6, cellWidth - 3), 3);
  }
}
