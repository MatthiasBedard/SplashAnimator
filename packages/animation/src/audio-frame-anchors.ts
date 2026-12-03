import type { AudioClip, Layer, Project } from '../../document/src';
import { hasAnnotationKey } from '../../document/src/frame-annotation-owner';

export function isAudioKeyframe(layer: Layer | undefined, frame: number): boolean {
  return !!layer && hasAnnotationKey(layer, frame) &&
    !layer.motionSpans?.some(span => span.autoRefresh && span.start < frame && frame < span.end);
}

/** Existing clips can still be mixed or removed after opening older projects. */
export function assertAudioKeyframePlacements(project: Project, clips: readonly AudioClip[],
    sceneCuts: readonly Pick<AudioClip, 'id' | 'layerId' | 'startFrame'>[] = []): void {
  const previous = project.audioClips ?? [];
  const original = new Map(previous.map(clip => [clip.id, clip]));
  const sceneStarts = new Map(sceneCuts.filter(clip => clip.layerId === undefined).map(clip => [clip.id, clip.startFrame]));
  const layers = new Map(project.layers.map(layer => [layer.id, layer]));
  for (const clip of clips) {
    const prior = original.get(clip.id);
    if (prior && prior.layerId === clip.layerId && prior.startFrame === clip.startFrame) continue;
    if (clip.layerId === undefined && sceneStarts.get(clip.id) === clip.startFrame) continue;
    const layer = clip.layerId === undefined ? undefined : layers.get(clip.layerId);
    if (!layer || layer.locked || !isAudioKeyframe(layer, clip.startFrame))
      throw Error('Choose a keyframe on an unlocked layer to place audio.');
  }
}

export function retimeAudioKeyframes(source: Project, destination: Project,
    keyTimes: ReadonlyMap<string, (frame: number) => number | undefined>,
    legacyTime: (frame: number) => number): AudioClip[] {
  const before = new Map(source.layers.map(layer => [layer.id, layer]));
  const after = new Map(destination.layers.map(layer => [layer.id, layer]));
  return (source.audioClips ?? []).map(clip => {
    if (clip.layerId === undefined) return clip;
    const mapped = keyTimes.get(clip.layerId);
    if (!mapped) return clip;
    if (!isAudioKeyframe(before.get(clip.layerId), clip.startFrame))
      return { ...clip, startFrame: legacyTime(clip.startFrame) };
    const startFrame = mapped(clip.startFrame);
    if (startFrame === undefined || !isAudioKeyframe(after.get(clip.layerId), startFrame))
      throw Error('This time edit would discard a keyframe with audio.');
    return { ...clip, startFrame };
  });
}

/** Layer ownership is versioned in the document; plans do not mutate it. */
export type LayerAudioAnchor = AudioClip;
export type AudioFrameEdit =
  | { kind: 'insert'; at: number; count: number }
  | { kind: 'remove' | 'clear'; start: number; end: number };

/** Plan cue-start movement without mutating clips or touching source sample ranges.
 * Callers must validate the whole document and commit this with the artwork transaction.
 * Scene-level clips and other layers retain absolute timing. This does not implement
 * Flash Stream slicing or Event playback; it only maps layer-owned start anchors.
 */
export function planAudioFrameAnchors(
  clips: readonly LayerAudioAnchor[], layerIds: readonly string[],
  duration: number, nextDuration: number, edit: AudioFrameEdit,
): LayerAudioAnchor[] {
  const validDuration = (value: number) => Number.isSafeInteger(value) && value >= 1 && value <= 100000;
  if (!validDuration(duration) || !validDuration(nextDuration)) throw Error('Invalid audio timeline duration.');
  if (!Array.isArray(clips) || clips.length > 10000 || !Array.isArray(layerIds)
    || !layerIds.length || layerIds.some(id => typeof id !== 'string' || !id))
    throw Error('Invalid audio layer selection or clip count.');
  const selected = new Set(layerIds), identities = new Set<string>();
  for (const clip of clips) {
    if (!clip || typeof clip.id !== 'string' || !clip.id || identities.has(clip.id)
      || (clip.layerId !== undefined && (typeof clip.layerId !== 'string' || !clip.layerId))
      || !Number.isSafeInteger(clip.startFrame) || clip.startFrame < 0 || clip.startFrame >= duration)
      throw Error('Invalid original audio frame anchor.');
    identities.add(clip.id);
  }
  if (!edit || !['insert', 'remove', 'clear'].includes(edit.kind)) throw Error('Invalid audio frame edit.');
  if (edit.kind === 'insert') {
    if (!Number.isSafeInteger(edit.at) || edit.at < 0 || edit.at > duration
      || !Number.isSafeInteger(edit.count) || edit.count < 1 || edit.count > 100000)
      throw Error('Invalid audio insertion range.');
  } else if (!Number.isSafeInteger(edit.start) || !Number.isSafeInteger(edit.end)
    || edit.start < 0 || edit.end < edit.start || edit.end >= duration) {
    throw Error('Invalid audio removal range.');
  }
  const result: LayerAudioAnchor[] = [];
  for (const clip of clips) {
    let startFrame = clip.startFrame;
    if (clip.layerId !== undefined && selected.has(clip.layerId)) {
      if (edit.kind === 'insert') {
        if (startFrame >= edit.at) startFrame += edit.count;
      } else {
        if (startFrame >= edit.start && startFrame <= edit.end) continue;
        if (edit.kind === 'remove' && startFrame > edit.end) startFrame -= edit.end - edit.start + 1;
      }
    }
    if (startFrame >= nextDuration) throw Error('Frame edit would leave an audio cue outside the document.');
    result.push({ ...clip, startFrame });
  }
  return result;
}
