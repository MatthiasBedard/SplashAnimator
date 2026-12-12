import { cameraSegments } from './camera-tween';
import type { CameraChannel } from '../../../packages/document/src/camera';
import type { AudioClip, Layer, Project } from '../../../packages/document/src';
import { hasAudioChannelEnvelopes } from '../../../packages/document/src';
import type { LiveMotionSpan } from '../../../packages/document/src/live-motion';
import { cloneMotionEase, type MotionEase } from '../../../packages/document/src/motion-ease';
import { effectTween, effectTweens, type EffectChannel } from '../../../packages/animation/src/effect-tweens';
import { poseSpanEase } from '../../../packages/geometry/src/armature-edit';

/** Pose spans of an armature layer, shaped like tween spans for the easing lane. Ids are `pose:<frame>`. */
export const POSE_SPAN_PREFIX = 'pose:';
export function poseLaneSpans(layer: Row): LaneSpan[] {
  const poses = layer.armature?.poses ?? [];
  return poses.slice(0, -1).map((pose, i) =>
    ({ id: POSE_SPAN_PREFIX + pose.frame, start: pose.frame, end: poses[i + 1].frame, ease: poseSpanEase(pose) }));
}

/** Editing lanes shown under an expanded timeline layer. */
export type TimelineLaneKind = 'tween' | 'volume' | 'volume-left' | 'volume-right' | 'effect';
/** `effect` names the registered effect an effect lane times. */
export type TimelineLane = { key: string; kind: TimelineLaneKind; label: string; effect?: string; camera?: boolean; channel?: CameraChannel };
export const TIMELINE_ROW_ORIGIN = 25;
export const TIMELINE_ROW_HEIGHT = 28;
export const TIMELINE_LANE_HEIGHT = 72;
export const TIMELINE_LANE_MIN = 36;
export const TIMELINE_LANE_MAX = 480;

type Row = Pick<Layer, 'id'> & Partial<Pick<Layer, 'keys' | 'liveMotionSpans' | 'cameraLayer' | 'armature'>> & { folderRowId?: string | null };

/** Clips placed on a layer, in time order. */
export function layerAudioClips(project: Pick<Project, 'audioClips'>, layerId: string): AudioClip[] {
  return (project.audioClips ?? []).filter(clip => clip.layerId === layerId).sort((a, b) => a.startFrame - b.startFrame);
}

/** Channels of an effect at both ends of a span, from the first symbol that has it
 * at either end; undefined when the span does not carry that effect. */
export function effectSpanValues(layer: Partial<Pick<Layer, 'keys'>>, span: { start: number; end: number }, effectId: string) {
  const effect = effectTween(effectId);
  if (!effect) return undefined;
  const at = (frame: number) => layer.keys?.find(key => key.frame === frame)?.shapes.filter(shape => shape.kind === 'symbol') ?? [];
  const first = at(span.start), last = at(span.end);
  const index = Math.max(first.findIndex(shape => effect.channels(shape)), last.findIndex(shape => effect.channels(shape)));
  if (index < 0) return undefined;
  const from = first[index] && effect.channels(first[index]), to = last[index] && effect.channels(last[index]);
  // An effect missing at one end blends from or to its neutral value, like the sampler does.
  const zero = (list: EffectChannel[]) => list.map(channel => ({ ...channel, value: channel.neutral ?? 0 }));
  return { from: from ?? zero(to!), to: to ?? zero(from!) };
}

/** Readout for one progress value, such as "Blur X 6 px, Blur Y 2 px". */
export function effectValueText(values: { from: EffectChannel[]; to: EffectChannel[] }, progress: number) {
  return values.from.map((channel, index) => {
    const to = values.to[index]?.value ?? channel.value;
    const value = Math.max(channel.min ?? -Infinity, Math.min(channel.max ?? Infinity, channel.value + (to - channel.value) * progress));
    return `${channel.label} ${Math.round(value)}${channel.unit === '%' ? '%' : channel.unit ? ' ' + channel.unit : ''}`;
  }).join(', ');
}

/** Lanes a layer offers. An empty list means the layer has no expand control. */
export function timelineLanes(project: Pick<Project, 'audioClips'>, layer: Row, channel?: CameraChannel): TimelineLane[] {
  if (layer.folderRowId) return [];
  const lanes: TimelineLane[] = [];
  if (layer.cameraLayer && layer.keys?.some((key,index)=>key.spatial?.interpolate && key.spatial.camera && layer.keys?.[index+1]?.spatial?.camera))
    lanes.push({key:'tween',kind:'tween',label:'Tween easing',camera:true,channel});
  else if (layer.liveMotionSpans?.length) lanes.push({ key: 'tween', kind: 'tween', label: 'Tween easing' });
  else if ((layer.armature?.poses.length ?? 0) > 1) lanes.push({ key: 'tween', kind: 'tween', label: 'Pose easing' });
  const clips = layerAudioClips(project, layer.id);
  if (clips.length) {
    if (clips.some(hasAudioChannelEnvelopes)) {
      lanes.push({ key: 'volume-left', kind: 'volume-left', label: 'Left volume' });
      lanes.push({ key: 'volume-right', kind: 'volume-right', label: 'Right volume' });
    } else lanes.push({ key: 'volume', kind: 'volume', label: 'Volume' });
  }
  // One lane per registered effect (built-in or plugin) that a tween on this layer carries.
  for (const effect of effectTweens())
    if ((layer.liveMotionSpans ?? []).some(span => effectSpanValues(layer, span, effect.id)))
      lanes.push({ key: `effect:${effect.id}`, kind: 'effect', effect: effect.id, label: `${effect.label} effect` });
  return lanes;
}

export const isCurveLane = (lane: TimelineLane) => lane.kind === 'tween' || lane.kind === 'effect';
export const volumeLaneField = { volume: 'volumeEnvelope', 'volume-left': 'leftVolumeEnvelope', 'volume-right': 'rightVolumeEnvelope' } as const;

/** Spans a curve lane shows: every tween, or only those carrying the lane's effect. */
type LaneSpan=Pick<LiveMotionSpan,'id'|'start'|'end'|'ease'|'opacityEase'|'effectEases'> & {inherited?: boolean};
export function laneSpans(layer: Row, lane: TimelineLane): LaneSpan[] {
  if(lane.camera)return cameraSegments(layer.keys??[],lane.channel);
  if (layer.armature && !layer.liveMotionSpans?.length && lane.kind === 'tween') return poseLaneSpans(layer);
  return (layer.liveMotionSpans ?? []).filter(span => lane.kind === 'tween' || (lane.effect !== undefined && !!effectSpanValues(layer, span, lane.effect)));
}
/** Timing a curve lane shows for a span. Effects without their own curve follow the
 * tween (Opacity first follows the dialog's opacity easing). */
export function laneEase(span: LaneSpan, lane: TimelineLane): MotionEase {
  if (lane.kind !== 'effect' || lane.effect === undefined) return span.ease;
  return span.effectEases?.[lane.effect] ?? (lane.effect === 'opacity' ? span.opacityEase : undefined) ?? span.ease;
}
/** Live tween change that saves `ease` for this lane. */
export function laneEaseChange(span: LaneSpan, lane: TimelineLane, ease: MotionEase): Partial<Pick<LiveMotionSpan, 'ease' | 'effectEases'>> {
  if (lane.kind !== 'effect' || lane.effect === undefined) return { ease };
  // Copy the other effects' curves into plain records: the span may be a reactive
  // proxy, which structuredClone (history, validation) cannot copy.
  const effectEases: Record<string, MotionEase> = {};
  for (const [id, value] of Object.entries(span.effectEases ?? {})) effectEases[id] = cloneMotionEase(value);
  effectEases[lane.effect] = cloneMotionEase(ease);
  return { effectEases };
}

export type LaneBox = { lane: TimelineLane; top: number; height: number };
export type RowBox<R> = { row: R; top: number; lanes: LaneBox[] };
export type TimelineRowLayout<R> = { rows: RowBox<R>[]; bottom: number; layerMax: number };

/** Lay out rows from `start` until the panel is full. A row and its lanes scroll
 * as one block, so `layerStart` stays an index into the row list. */
export function layoutTimelineRows<R extends Row>(
  rows: readonly R[], start: number, height: number,
  lanesOf: (row: R) => TimelineLane[], expanded: ReadonlySet<string>, laneHeight: (row: R, lane: TimelineLane) => number,
): TimelineRowLayout<R> {
  const blockHeight = (row: R) => TIMELINE_ROW_HEIGHT +
    (expanded.has(row.id) && !row.folderRowId ? lanesOf(row).reduce((sum, lane) => sum + laneHeight(row, lane), 0) : 0);
  // Highest start whose rows still fill the panel; keeps at least one row.
  let layerMax = rows.length - 1, fill = TIMELINE_ROW_ORIGIN;
  for (let index = rows.length - 1; index >= 0; index--) {
    fill += blockHeight(rows[index]);
    if (fill > height) { layerMax = Math.min(rows.length - 1, index + 1); break; }
    layerMax = index;
  }
  layerMax = Math.max(0, layerMax);
  const boxes: RowBox<R>[] = [];
  let y = TIMELINE_ROW_ORIGIN;
  for (let index = Math.max(0, start); index < rows.length; index++) {
    // Whole layer rows only, as before; an expanded row's lanes may run past the bottom.
    if (boxes.length && y + TIMELINE_ROW_HEIGHT > height) break;
    const row = rows[index];
    const box: RowBox<R> = { row, top: y, lanes: [] };
    y += TIMELINE_ROW_HEIGHT;
    if (expanded.has(row.id) && !row.folderRowId)
      for (const lane of lanesOf(row)) {
        const laneHeightPx = laneHeight(row, lane);
        box.lanes.push({ lane, top: y, height: laneHeightPx });
        y += laneHeightPx;
      }
    boxes.push(box);
  }
  return { rows: boxes, bottom: y, layerMax };
}

/** Visible row under `y` (relative to the frame canvas). Lanes belong to the
 * row above them; with `lanes: 'skip'` a lane hit returns -1. */
export function timelineRowAt(tops: readonly number[], bottoms: readonly number[], y: number, lanes: 'owner' | 'skip' = 'skip') {
  for (let index = tops.length - 1; index >= 0; index--) {
    if (y < tops[index]) continue;
    if (y < tops[index] + TIMELINE_ROW_HEIGHT) return index;
    return lanes === 'owner' && y < bottoms[index] ? index : -1;
  }
  return -1;
}

export function clampLaneHeight(value: number) {
  return Math.round(Math.max(TIMELINE_LANE_MIN, Math.min(TIMELINE_LANE_MAX, value)));
}
