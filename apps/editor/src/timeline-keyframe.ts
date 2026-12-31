import { id, layerFrameCount, setLayerFrameCount, assertProject, type AudioClip, type Keyframe, type Layer, type LiveMotionSpan, type Project } from '../../../packages/document/src';
import { cameraTweenAt } from './camera-tween';
import { splitCameraTiming } from '../../../packages/document/src/camera';
import { isAudioKeyframe } from '../../../packages/animation/src/audio-frame-anchors';
import { liveNumericChannels, liveColorChannels, validateLiveGraphicData } from '../../../packages/document/src/live-motion';
import { insertRootKey, editRootExposure, keyEveryFrame } from '../../../packages/animation/src/timeline';
import { mapFrameAnnotations, publishFrameAnnotations } from '../../../packages/animation/src/frame-annotations';
import { selectionTrajectoryStamp } from '../../../packages/animation/src/selection-trajectory';
import { createMotionFrameSampler } from '../../../packages/animation/src/motion-frames';
import {
  prepareCreateLiveMotionSpans,
  prepareRemoveLiveMotionSpans,
} from '../../../packages/animation/src/live-motion';
import { sameMotionArtwork } from '../../../packages/animation/src/motion-ownership';
import { motionSymbolPlayback } from '../../../packages/animation/src/motion-symbols';
import { splitLiveMotionLayerAtKey } from '../../../packages/animation/src/live-motion-split';
import { splitLiveGroupMotionLayerAtKey } from '../../../packages/animation/src/live-group-motion-split';
import { splitLiveGraphicMotionLayerAtKey } from '../../../packages/animation/src/live-graphic-motion-split';
import { splitLiveMovieMotionLayerAtKey } from '../../../packages/animation/src/live-movie-motion-split';
import { splitLiveMovieTreeMotionLayerAtKey } from '../../../packages/animation/src/live-movie-tree-motion-split';
import { timelineHeldKey, timelineTweenCell, tweenCellKind } from './timeline-tween-cell';
import { prepareTimelineTween } from './timeline-tween';

const preparing = new WeakMap<Project, { invalid: boolean }>();
function insertTimeAfter(span: LiveMotionSpan, at: number, count: number): LiveMotionSpan {
  if (span.end <= at) return span;
  if (span.start > at) return {...span, start:span.start+count, end:span.end+count};
  const shifted = {...span, end:span.end+count};
  for (const {field} of liveColorChannels) {
    const keys = span[field];
    if (keys) shifted[field] = keys.map(key => span.start+key.offset > at ? {...key,offset:key.offset+count} : key);
  }
  for (const {field} of liveNumericChannels) {
    const keys = span[field];
    if (keys) shifted[field] = keys.map(key => span.start+key.offset > at ? {...key,offset:key.offset+count} : key);
  }
  if (span.gradientColorTracks) shifted.gradientColorTracks=span.gradientColorTracks.map(row=>({...row,
    keys:row.keys.map(key=>span.start+key.offset>at ? {...key,offset:key.offset+count} : key)
  }));
  return shifted;
}
function splitLiveKey(project: Project, layer: Layer, span: LiveMotionSpan, at: number) {
  const split = span.rotation?.rigidGroups
    ? splitLiveGroupMotionLayerAtKey
    : span.symbolContinuity === 'movie-trees'
      ? splitLiveMovieTreeMotionLayerAtKey
      : span.symbolContinuity === 'movies'
        ? splitLiveMovieMotionLayerAtKey
        : span.symbolContinuity === 'graphics'
          ? splitLiveGraphicMotionLayerAtKey
          : splitLiveMotionLayerAtKey;
  return split(project, layer, span, at, id());
}

function trimTweensForBlankKey(project: Project, layer: Layer, at: number) {
  const touches = (span: { start: number; end: number }) => span.start <= at && at <= span.end;
  const previous = at - 1;
  const live = layer.liveMotionSpans?.find(span => touches(span) && span.start < previous);
  if (live) {
    const visible = { ...layer, visible: true };
    const timeline = { ...project, layers: project.layers.map(track => track === layer ? visible : track) };
    const original = createMotionFrameSampler(timeline, layer.id, live);
    try {
      const split = splitLiveKey(timeline, visible, live, previous);
      const prefix = split.liveMotionSpans?.find(span => span.start === live.start && span.end === previous);
      if (prefix) {
        const shortened = createMotionFrameSampler({ ...timeline, layers: timeline.layers.map(track =>
          track === visible ? split : track) }, layer.id, prefix);
        try {
          for (let frame = live.start + 1; frame < previous; frame++)
            if (!sameMotionArtwork(original.sample(frame), shortened.sample(frame)))
              throw Error('The shortened tween changes an earlier pose.');
        } finally { shortened.dispose(); }
      }
      layer.keys = split.keys;
      layer.liveMotionSpans = split.liveMotionSpans;
    } catch {
      // Some path and paint interpolations cannot be split exactly. Keep the
      // actual poses before the blank rather than approximating their motion.
      const prefix: Layer['keys'] = [];
      for (let frame = live.start + 1; frame < at; frame++)
        prefix.push({ frame, shapes: original.sample(frame) });
      layer.keys = [...layer.keys, ...prefix].sort((a, b) => a.frame - b.frame);
    } finally { original.dispose(); }
  }
  if (layer.liveMotionSpans) {
    layer.liveMotionSpans = layer.liveMotionSpans.filter(span => !touches(span));
    if (!layer.liveMotionSpans.length) delete layer.liveMotionSpans;
  }

}

export type TimelineCellCommand =
  'key' | 'blank' | 'frame' | 'plain' | 'remove-motion' | 'remove-shape';

function annotationsAfterInsertion(source: Project, layers: ReadonlySet<string>, at: number, count: number) {
  const annotations: Pick<Project, 'frameLabels' | 'frameComments' | 'frameScripts'> = {};
  mapFrameAnnotations(source, annotations, entry =>
    entry.layerId !== undefined && layers.has(entry.layerId) && entry.frame > at
      ? { ...entry, frame: entry.frame + count } : entry);
  return annotations;
}

/** A copy of one layer that a row command may edit in place. A layer without tweens shares
 * each key's artwork with the source: its commands add, drop and renumber keys and never write
 * into a key's shapes, and a frame-by-frame layer can hold most of a project. */
function editableLayer(layer: Layer): Layer {
  if (layer.cameraLayer || layer.armature || layer.liveMotionSpans?.length ||
      layer.keys.some(key => key.openMotionTween || key.spatial))
    return structuredClone(layer);
  const own = (record: object, shared: string) => {
    const copy: Record<string, unknown> = { ...record };
    for (const [field, value] of Object.entries(copy))
      if (field !== shared && value && typeof value === 'object') copy[field] = structuredClone(value);
    return copy;
  };
  const copy = own(layer, 'keys');
  copy.keys = layer.keys.map(key => own(key, 'shapes'));
  return copy as unknown as Layer;
}
/** Equal data. Parts an edit left alone are the same objects, so most comparisons end here
 * without reading any artwork. */
function same(a: unknown, b: unknown) {
  return a === b || selectionTrajectoryStamp(a) === selectionTrajectoryStamp(b);
}
function sameKeys(a: readonly Keyframe[], b: readonly Keyframe[]) {
  return a.length === b.length && a.every((key, i) => {
    const other = b[i];
    return key === other || (key.shapes === other.shapes
      ? same({ ...key, shapes: undefined }, { ...other, shapes: undefined }) : same(key, other));
  });
}
/** Every project field apart from the layers and the duration. */
function sameSettings(a: Project, b: Project) {
  const left = a as unknown as Record<string, unknown>, right = b as unknown as Record<string, unknown>;
  return [...new Set([...Object.keys(left), ...Object.keys(right)])].every(field =>
    field === 'layers' || field === 'duration' || same(left[field], right[field]));
}
/** What the source holds, down to the keys of the edited layers, by identity. A command
 * prepares synchronously and never writes to its source; this catches an admission
 * callback that replaces any of it meanwhile, without reading the artwork. */
function sourceOutline(source: Project, layerIds: readonly string[]) {
  const outline: unknown[] = [];
  for (const [field, value] of Object.entries(source)) outline.push(field, value);
  for (const layer of source.layers) {
    outline.push(layer);
    if (!layerIds.includes(layer.id)) continue;
    for (const [field, value] of Object.entries(layer)) outline.push(field, value);
    for (const key of layer.keys) outline.push(key, key.frame, key.shapes, key.shapes.length);
  }
  return outline;
}
/** The plain-data checks look at one value at a time, so parts shared with the source need
 * no second pass. */
function validateChangedGraphicData(source: Project, candidate: Project) {
  const changed: unknown[] = [], settings = source as unknown as Record<string, unknown>;
  for (const [field, value] of Object.entries(candidate))
    if (field !== 'layers' && value !== settings[field]) changed.push(value);
  const before = new Map(source.layers.map(layer => [layer.id, layer]));
  for (const layer of candidate.layers) {
    const prior = before.get(layer.id);
    if (layer === prior) continue;
    const known = new Set(prior?.keys.map(key => key.shapes));
    changed.push({ ...layer, keys: layer.keys.map(key => known.has(key.shapes) ? { ...key, shapes: [] } : key) });
  }
  validateLiveGraphicData(changed);
}
/** One command on one source: refuses reentry, runs the synchronous preparation, checks the
 * complete result once and confirms the source is still the one it started from. */
function prepareOnce(source: Project, layerIds: readonly string[], validate: () => void,
    run: (current: () => void) => Project, detach: boolean): Project {
  const prior = preparing.get(source);
  if (prior) {
    prior.invalid = true;
    throw Error('Keyframe preparation cannot reenter.');
  }
  const entry = { invalid: false };
  preparing.set(source, entry);
  try {
    const outline = sourceOutline(source, layerIds);
    const current = () => {
      const result = validate() as unknown;
      if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
        void Promise.resolve(result).catch(() => {});
        throw Error('Keyframe admission must be synchronous.');
      }
      if (entry.invalid) throw Error('Original keyframe source changed or reentered.');
    };
    current();
    const candidate = run(current);
    assertProject(candidate);
    if (detach) validateLiveGraphicData(candidate);
    else validateChangedGraphicData(source, candidate);
    const output = detach ? structuredClone(candidate) : candidate;
    current();
    const after = sourceOutline(source, layerIds);
    if (after.length !== outline.length || after.some((item, i) => !Object.is(item, outline[i])))
      throw Error('Original keyframe source changed or reentered.');
    return output;
  } finally {
    preparing.delete(source);
  }
}

/** Insert frames, keys or blank keys on several rows as one edit. The result shares every
 * part the command left alone with `source`, so the cost follows the edited layers and not
 * the project: pass a detached copy that nothing else will write to. */
export function prepareTimelineRowInsertions(source: Project, layerIds: readonly string[], at: number,
    action: TimelineCellCommand, validate: () => void, symbolId?: string, count = 1) {
  return prepareOnce(source, layerIds, validate, current => {
    let candidate = source;
    const batchAnnotations = layerIds.length > 1 && action === 'frame' &&
      (source.frameLabels?.length || source.frameScripts?.length || source.frameComments?.length);
    // Adjacent annotated keys can move together into each other's old columns.
    // Resolve ownership on the complete block before preparing individual rows.
    const annotations = batchAnnotations ? annotationsAfterInsertion(source, new Set(layerIds), at, count) : undefined;
    if (annotations) {
      candidate = { ...source };
      publishFrameAnnotations(candidate, {});
    }
    for (const id of layerIds) candidate = insertTimelineFrames(candidate, id, at, action, current, symbolId, count);
    if (annotations) {
      if (candidate === source) candidate = { ...source };
      publishFrameAnnotations(candidate, annotations);
    }
    return candidate;
  }, false);
}

/** Prepare the ordinary timeline key command without writing source or history.
 * Private original recipes, never a public sampled scene, own the inserted pose. */
export function prepareTimelineKeyframe(
  source: Project,
  layerId: string,
  at: number,
  blank = false,
  validate: () => void = () => {},
): Project {
  if (typeof blank !== 'boolean') throw Error('Choose an original keyframe type.');
  return prepareTimelineFrameInsertion(source, layerId, at, blank ? 'blank' : 'key', validate);
}

export type AudioCutAnchor = Pick<AudioClip, 'id' | 'layerId' | 'startFrame'>;

/** A split or trim-start on a layer creates its boundary key in the same edit. */
export function prepareAudioCutKeys(source: Project, clips: readonly AudioClip[], cuts: readonly AudioCutAnchor[],
    symbolId?: string): Project {
  const pending = new Map(cuts.map(cut => [cut.id, cut]));
  let candidate = source;
  for (const clip of clips) {
    const cut = pending.get(clip.id);
    if (!cut?.layerId || cut.layerId !== clip.layerId || cut.startFrame !== clip.startFrame) continue;
    if (!isAudioKeyframe(candidate.layers.find(layer => layer.id === cut.layerId), cut.startFrame))
      candidate = prepareTimelineFrameInsertion(candidate, cut.layerId, cut.startFrame, 'key', undefined, symbolId);
  }
  return candidate;
}
/** The tween that continues from a held tween endpoint into a later key. Paths,
 * turns, easing and contour alignment describe the preceding segment, so they stop there. */
export function continuationSpan(previous: LiveMotionSpan, key: Keyframe, start: number, end: number): LiveMotionSpan {
  const nodes = previous.correspondence?.nodes;
  return {
    id: id(),
    start,
    end,
    ease: 'linear',
    ...(previous.options ? { options: previous.options } : {}),
    ...(previous.nestedGraphicMovies ? { nestedGraphicMovies: previous.nestedGraphicMovies } : {}),
    ...(nodes ? { correspondence: { nodes } } : {}),
    ...(previous.rotation?.rigidGroups
      ? { rotation: { direction: 'shortest', turns: 0, rigidGroups: true } }
      : {}),
    ...(previous.symbolContinuity || key.shapes.some((s) => s.kind === 'symbol')
      ? {
          symbolContinuity:
            previous.symbolContinuity ??
            (key.shapes.some((s) => s.symbolPlayback?.mode === 'movie') ? 'movies' : 'graphics'),
        }
      : {}),
  };
}

/** The clicked authoring column owns the target independently of the current
 * playable frame. Duration extension is part of the same detached edit. */
export function prepareTimelineFrameInsertion(
  source: Project,
  layerId: string,
  at: number,
  action: TimelineCellCommand,
  validate: () => void = () => {},
  symbolId?: string,
  count = 1,
): Project {
  return prepareOnce(source, [layerId], validate,
    current => insertTimelineFrames(source, layerId, at, action, current, symbolId, count), true);
}

/** The edit itself. It writes only to copies it made, and returns a project that shares every
 * untouched layer, key and setting with `source`. */
function insertTimelineFrames(
  source: Project,
  layerId: string,
  at: number,
  action: TimelineCellCommand,
  current: () => void,
  symbolId: string | undefined,
  count: number,
): Project {
    current();
    if (
      !Number.isSafeInteger(at) ||
      at < 0 ||
      at >= 100000 ||
      !['key', 'blank', 'frame', 'plain', 'remove-motion', 'remove-shape'].includes(action)
    )
      throw Error('Choose a frame from 1 to 100000 and a valid insertion type.');
    if (!Number.isSafeInteger(count) || count < 1 || (action !== 'frame' && action !== 'key' && action !== 'blank' && count !== 1))
      throw Error('Choose a valid number of frames to insert.');
    const blank = action === 'blank';
    const sourceLayer = source.layers.find(layer => layer.id === layerId);
    if (!sourceLayer || sourceLayer.locked) throw Error('Timeline layer is locked or missing.');
    if (blank && count > 1) {
      // Every selected frame becomes a blank key, as in Flash. The far end goes first so each
      // earlier blank key never holds artwork carried from a later one.
      if (at + count - 1 >= 100000) throw Error('Timeline duration limit exceeded.');
      let blanked = source;
      for (let cell = at + count - 1; cell >= at; cell--)
        blanked = insertTimelineFrames(blanked, layerId, cell, 'blank', current, symbolId, 1);
      return blanked;
    }
    const keyRange = action === 'key' && count > 1;
    const end = keyRange ? at + count - 1 : at;
    if (end >= 100000) throw Error('Timeline duration limit exceeded.');
    const originalLength = layerFrameCount(sourceLayer, source.duration);
    const nextLength = action === 'frame'
      ? Math.max(originalLength, at) + count : Math.max(originalLength, end + 1);
    const duration = Math.max(source.duration, nextLength);
    if (duration > 100000) throw Error('Timeline duration limit exceeded.');
    const layer = editableLayer(sourceLayer);
    let candidate: Project = { ...source, layers: source.layers.map(track => track === sourceLayer ? layer : track) };
    current();
    const capturedKeys = layer.keys;
    if (blank) trimTweensForBlankKey(candidate, layer, at);
    const keysBeforeInsertion = capturedKeys === layer.keys ? sourceLayer.keys : structuredClone(layer.keys);
    if (keyRange && (sourceLayer.cameraLayer || sourceLayer.liveMotionSpans?.length ||
        sourceLayer.keys.some(key => key.openMotionTween))) {
      // Use the same pose-preserving split as F6 for each tween cell. The far end
      // establishes the continuation before its interior is promoted to keys.
      let keyed = candidate;
      for (let cell = end; cell >= at; cell--)
        keyed = insertTimelineFrames(keyed, layerId, cell, 'key', current, symbolId, 1);
      return keyed;
    }
    const removing = action === 'remove-motion' || action === 'remove-shape';
    const extendingLayer = !removing && end >= originalLength;
    if (extendingLayer && layer.keys.at(-1)?.endOfLayer) {
      layer.keys.pop();
      if (!layer.keys.length) layer.keys.push({ frame: 0, shapes: [] });
    }
    const held = timelineHeldKey(layer, at);
    const tween = timelineTweenCell(layer, at, held.frame);
    const open = held.shapes.length ? held.openMotionTween : undefined;
    const removingOpen = action === 'remove-motion' && !!open && at < source.duration;
    let completedOpen = false;
    const cameraTween=cameraTweenAt(layer,at);
    if(removing && action==='remove-motion' && cameraTween && at<source.duration){
      const timing=cameraTween.key.spatial!;
      timing.interpolate=false;
      delete timing.ease;
      delete timing.cameraEases;
      delete timing.rollRotation;
    }else if (removingOpen) {
      delete held.openMotionTween;
    } else if (removing) {
      if (at >= source.duration || !tween || action !== `remove-${tweenCellKind(tween.span)}`)
        throw Error('The selected cell no longer owns that tween.');
      return prepareRemoveLiveMotionSpans(candidate, [{ layerId, spanId: tween.span.id }], {
        validate: current,
      });
    }
    candidate.duration = Math.max(source.duration, end + 1);
    const span = layer.liveMotionSpans?.find((span) => span.start < at && at < span.end);
    if (action === 'plain' && ((tween && at <= tween.span.end) || (cameraTween && at<=cameraTween.end)))
      throw Error('Remove the tween before inserting a plain key inside it.');
    if (action === 'frame') {
      if (at < originalLength) {
        if (layer.liveMotionSpans?.some((s) => s.end > at)) {
          const spans = layer.liveMotionSpans;
          const samplingProject = () => ({
            ...candidate,
            layers: candidate.layers.map((l) => (l === layer ? { ...l, visible: true } : l)),
          });
          for (const span of spans) {
            if (span.end <= at) continue;
            const sampler = createMotionFrameSampler(samplingProject(), layerId, span);
            sampler.dispose();
            current();
          }
          // The exposure kernel owns ordinary keys and absolute binding guards.
          // Give it a detached sparse-free layer, then admit keys AND retimed
          // recipes together. No intermediate state reaches source or history.
          const exposureLayer = { ...layer };
          delete exposureLayer.liveMotionSpans;
          const exposure = {
            ...candidate,
            layers: candidate.layers.map((l) => (l === layer ? exposureLayer : l)),
          };
          editRootExposure(exposure, layerId, at, 'insert-frame', duration, count);
          candidate.duration = exposure.duration;
          publishFrameAnnotations(candidate, exposure);
          if (exposure.audioClips) candidate.audioClips = exposure.audioClips;
          else delete candidate.audioClips;
          layer.keys = exposureLayer.keys;
          layer.liveMotionSpans = spans.map(span => insertTimeAfter(span, at, count));
          assertProject(candidate);
          for (const [i, span] of layer.liveMotionSpans.entries()) {
            if (spans[i].end <= at) continue;
            const sampler = createMotionFrameSampler(samplingProject(), layerId, span);
            sampler.dispose();
            current();
          }
        } else editRootExposure(candidate, layerId, at, 'insert-frame', duration, count);
      }
    } else if (keyRange) {
      layer.keys = keyEveryFrame(layer, at, end, candidate.symbols, true);
    } else if (span) {
      const sampler = createMotionFrameSampler(candidate, layerId, span);
      let promoted: string;
      try {
        promoted = selectionTrajectoryStamp(sampler.sample(at));
      } finally {
        sampler.dispose();
      }
      candidate.layers[candidate.layers.indexOf(layer)] = splitLiveKey(candidate, layer, span, at);
      if (
        selectionTrajectoryStamp(
          candidate.layers
            .find((layer) => layer.id === layerId)!
            .keys.find((key) => key.frame === at)!.shapes,
        ) !== promoted
      )
        throw Error('The inserted key must retain the original sampled pose.');
    } else if (!removing) {
      insertRootKey(candidate, layerId, at, blank);
      if (action === 'key' && open && held.frame < at) {
        const clock = motionSymbolPlayback(candidate.symbols ?? []);
        const key = layer.keys.find(key => key.frame === at)!;
        for (const shape of key.shapes) {
          const playback = clock(shape);
          if (playback) shape.symbolPlayback = playback(at - held.frame);
        }
        if (at === held.frame + 1) {
          // Adjacent keys have no in-between frame. Keep the tween type on the new hold.
          key.openMotionTween = structuredClone(open);
        } else {
          candidate = prepareTimelineTween(candidate, layerId,
            { start: held.frame, end: at, ...open, kind: 'motion', createEndpoints: false },
            current, symbolId);
          completedOpen = true;
        }
      } else if (action === 'key' && tween && at > tween.span.end && held.frame < at) {
        // Start a fresh segment from the held endpoint. Paths, turns, easing and
        // contour alignment describe the preceding segment, so they stop there.
        const previous = tween.span;
        const clock = motionSymbolPlayback(candidate.symbols ?? []);
        const key = layer.keys.find((key) => key.frame === at)!;
        for (const shape of key.shapes) {
          const playback = clock(shape);
          if (playback) shape.symbolPlayback = playback(at - held.frame);
        }
        candidate = prepareCreateLiveMotionSpans(
          candidate,
          [{ layerId, span: continuationSpan(previous, key, held.frame, at) }],
          { validate: current },
        );
      }
    }
    current();
    const preparedDuration = action === 'frame' && at < originalLength
      ? duration : Math.max(source.duration, end + 1);
    if (candidate.duration !== preparedDuration) throw Error('Keyframe preparation changed the timeline duration unexpectedly.');
    candidate.duration = duration;
    const originalLayer = source.layers.find((layer) => layer.id === layerId)!;
    const editedLayer = candidate.layers.find((layer) => layer.id === layerId)!;
    const expectedSettings = { ...source };
    if (action === 'frame' && at < originalLength) {
      publishFrameAnnotations(expectedSettings, annotationsAfterInsertion(source, new Set([layerId]), at, count));
      if (source.audioClips?.length) expectedSettings.audioClips = source.audioClips.map(clip =>
        clip.layerId === layerId && clip.startFrame > at ? { ...clip, startFrame: clip.startFrame + count } : clip);
    }
    const originalFrames = keyRange ? new Set(originalLayer.keys.filter(key => !key.endOfLayer).map(key => key.frame)) : undefined;
    // Camera insertion may subdivide the preceding curve. Compare the exact
    // expected timing as well as all other authored settings and artwork.
    const originalCamera=cameraTweenAt(originalLayer,at);
    const expectedKeys=originalCamera && (removing || (action==='key' && at>originalCamera.start && at<originalCamera.end))
      ? keysBeforeInsertion.map(key=>{
          if(key.frame!==originalCamera.start)return key;
          const spatial={...key.spatial};
          if(removing){
            spatial.interpolate=false;
            delete spatial.ease;
            delete spatial.cameraEases;
            delete spatial.rollRotation;
            return {...key,spatial};
          }
          return {...key,spatial:splitCameraTiming(spatial,(at-key.frame)/(originalCamera.end-key.frame),originalLayer.keys.find(item=>item.frame===originalCamera.end)!.spatial!.camera!)[0]};
        })
      :keysBeforeInsertion;
    const outsideKeys = (keys: typeof editedLayer.keys) => keys
      .filter(key => !extendingLayer || !key.endOfLayer || key.frame !== originalLength)
      .filter(key => !(extendingLayer && originalLength === 0 && key.frame === 0 && key.shapes.length === 0))
      .filter(key => originalFrames
        ? key.frame < at || key.frame > end || originalFrames.has(key.frame)
        : key.frame !== at || removingOpen)
      .filter(key => !completedOpen || key.frame <= held.frame || key.frame > at)
      .map(key => {
        if ((!completedOpen && !removingOpen) || key.frame !== held.frame) return key;
        const artwork = { ...key };
        delete artwork.openMotionTween;
        return artwork;
      });
    if (
      candidate.duration !== duration ||
      // Settings only: every layer is compared on its own below.
      !sameSettings(candidate, expectedSettings) ||
      candidate.layers.length !== source.layers.length ||
      candidate.layers.some((layer, i) => layer.id !== source.layers[i].id ||
        (layer.id !== layerId && !same(layer, source.layers[i]))) ||
      (action === 'frame'
        ? !same(editedLayer.liveMotionSpans,
            originalLayer.liveMotionSpans?.map(span => insertTimeAfter(span, at, count))) ||
          !same({ ...editedLayer, keys: undefined, liveMotionSpans: undefined },
            { ...originalLayer, keys: undefined, liveMotionSpans: undefined }) ||
          !sameKeys(editedLayer.keys,
            (extendingLayer ? originalLayer.keys.filter(key => !key.endOfLayer || key.frame !== originalLength) : originalLayer.keys)
              .map((key) => at < originalLength && key.frame > at ? { ...key, frame: key.frame + count } : key)
              .filter(key => !key.endOfLayer || key.frame !== duration)
              .concat(extendingLayer && originalLength === 0 ? [{ frame: 0, shapes: [] }] : []))
        : !sameKeys(outsideKeys(editedLayer.keys), outsideKeys(expectedKeys)))
    )
      throw Error('Keyframe preparation changed outside artwork or project settings.');
    if (!removing) {
      for (const [i, track] of candidate.layers.entries()) {
        if (track.id === layerId) {
          setLayerFrameCount(track, nextLength, duration);
          continue;
        }
        // Another layer keeps its length. It stays the source's own object unless a longer
        // scene means it now needs a marker for where it ends.
        const fitted = { ...track };
        setLayerFrameCount(fitted, layerFrameCount(source.layers[i], source.duration), duration);
        if (!sameKeys(fitted.keys, track.keys)) candidate.layers[i] = fitted;
      }
    }
    current();
    return candidate;
}
