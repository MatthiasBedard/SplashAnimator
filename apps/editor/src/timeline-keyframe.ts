import { id, layerFrameCount, setLayerFrameCount, validateProject, type AudioClip, type Layer, type LiveMotionSpan, type Project } from '../../../packages/document/src';
import { isAudioKeyframe } from '../../../packages/animation/src/audio-frame-anchors';
import { liveNumericChannels, liveColorChannels, validateLiveGraphicData } from '../../../packages/document/src/live-motion';
import { insertRootKey, editRootExposure, keyEveryFrame, shiftOwnedSpan } from '../../../packages/animation/src/timeline';
import { mapFrameAnnotations, publishFrameAnnotations } from '../../../packages/animation/src/frame-annotations';
import { selectionTrajectoryStamp } from '../../../packages/animation/src/selection-trajectory';
import { createMotionFrameSampler } from '../../../packages/animation/src/motion-frames';
import {
  prepareCreateLiveMotionSpans,
  prepareRemoveLiveMotionSpans,
} from '../../../packages/animation/src/live-motion';
import { detachBasicMotionSpan, promoteEditedTweenPoses, splitBasicMotionSpan } from '../../../packages/animation/src/motion-spans';
import { requireOwnedMotionInterior, checkMotionReconstruction, motionInteriorBaseline, sameMotionArtwork } from '../../../packages/animation/src/motion-ownership';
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

  if (!layer.motionSpans?.some(touches)) return;
  const anchored = new Set([
    ...project.frameLabels ?? [], ...project.frameComments ?? [], ...project.frameScripts ?? [],
  ].filter(entry => entry.layerId === layer.id || entry.layerId === undefined).map(entry => entry.frame));
  for (const clip of project.audioClips ?? []) if (clip.layerId === layer.id) anchored.add(clip.startFrame);
  const discarded = new Set<number>();
  for (const span of layer.motionSpans.filter(touches)) {
    if (!span.autoRefresh) continue;
    const baseline: Layer['keys'] = JSON.parse(span.baseline);
    for (const key of layer.keys) {
      if (key.frame <= at || key.frame <= span.start) continue;
      if (key.frame >= span.end || anchored.has(key.frame) ||
          !sameMotionArtwork(key, baseline[key.frame - span.start - 1], 0)) break;
      discarded.add(key.frame);
    }
    if (span.start >= previous) continue;
    const draft = { ...layer, visible: true };
    try {
      splitBasicMotionSpan({ ...project, layers: [draft] }, [layer.id], span.start, span.end, previous, true, true);
      layer.motionSpans = draft.motionSpans;
    } catch {
      // The stored poses already preserve the prefix, including hand edits.
    }
  }
  layer.keys = layer.keys.filter(key => !discarded.has(key.frame));
  layer.motionSpans = layer.motionSpans?.filter(span => !touches(span));
  if (!layer.motionSpans?.length) delete layer.motionSpans;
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

export function prepareTimelineRowInsertions(source: Project, layerIds: readonly string[], at: number,
    action: TimelineCellCommand, validate: () => void, symbolId?: string, count = 1) {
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
  for (const id of layerIds) candidate = prepareTimelineFrameInsertion(candidate, id, at, action, validate, symbolId, count);
  if (annotations) {
    publishFrameAnnotations(candidate, annotations);
    validateProject(candidate);
  }
  return candidate;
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
/** A drag edits the sampled pose. Ordinary F6 still requires an exact preserved split. */
export function prepareTimelineMoveKey(source: Project, layerId: string, at: number,
    validate: () => void, symbolId?: string) {
  const span = source.layers.find(layer => layer.id === layerId)?.motionSpans?.find(span =>
    span.autoRefresh && span.start < at && at < span.end);
  if (!span) return prepareTimelineFrameInsertion(source, layerId, at, 'key', validate, symbolId);
  validate();
  const candidate = structuredClone(source);
  splitBasicMotionSpan(candidate, [layerId], span.start, span.end, at, true, true, 'edit-endpoint');
  validateProject(candidate);
  validate();
  return candidate;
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
  const prior = preparing.get(source);
  if (prior) {
    prior.invalid = true;
    throw Error('Keyframe preparation cannot reenter.');
  }
  const entry = { invalid: false };
  preparing.set(source, entry);
  try {
    validateLiveGraphicData(source);
    validateProject(source);
    const stamp = selectionTrajectoryStamp(source);
    // This function never writes to source, so only the caller's admission
    // callback could. Each step re-admits; the complete source comparison runs
    // once more before the prepared project is returned (see unchanged below).
    const current = () => {
      const result = validate() as unknown;
      if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
        void Promise.resolve(result).catch(() => {});
        throw Error('Keyframe admission must be synchronous.');
      }
      if (entry.invalid) throw Error('Original keyframe source changed or reentered.');
    };
    const unchanged = () => {
      current();
      if (selectionTrajectoryStamp(source) !== stamp)
        throw Error('Original keyframe source changed or reentered.');
    };
    current();
    if (
      !Number.isSafeInteger(at) ||
      at < 0 ||
      at >= 100000 ||
      !['key', 'blank', 'frame', 'plain', 'remove-motion', 'remove-shape'].includes(action)
    )
      throw Error('Choose a frame from 1 to 100000 and a valid insertion type.');
    if (!Number.isSafeInteger(count) || count < 1 || (action !== 'frame' && action !== 'key' && count !== 1))
      throw Error('Choose a valid number of frames to insert.');
    const blank = action === 'blank';
    const sourceLayer = source.layers.find(layer => layer.id === layerId);
    if (!sourceLayer || sourceLayer.locked) throw Error('Timeline layer is locked or missing.');
    const keyRange = action === 'key' && count > 1;
    const end = keyRange ? at + count - 1 : at;
    if (end >= 100000) throw Error('Timeline duration limit exceeded.');
    const originalLength = layerFrameCount(sourceLayer, source.duration);
    const nextLength = action === 'frame'
      ? Math.max(originalLength, at) + count : Math.max(originalLength, end + 1);
    const duration = Math.max(source.duration, nextLength);
    if (duration > 100000) throw Error('Timeline duration limit exceeded.');
    let candidate = structuredClone(source);
    current();
    if (selectionTrajectoryStamp(candidate) !== stamp)
      throw Error('Keyframe source clone changed.');
    const layer = candidate.layers.find((layer) => layer.id === layerId);
    if (!layer || layer.locked) throw Error('Timeline layer is locked or missing.');
    const capturedKeys = layer.keys;
    if (blank) trimTweensForBlankKey(candidate, layer, at);
    if (action === 'key' && symbolId !== undefined)
      promoteEditedTweenPoses(candidate, layer, at, end, true);
    const keysBeforeInsertion = capturedKeys === layer.keys ? sourceLayer.keys : structuredClone(layer.keys);
    if (keyRange && (sourceLayer.liveMotionSpans?.length || sourceLayer.motionSpans?.length ||
        sourceLayer.keys.some(key => key.openMotionTween))) {
      // Use the same pose-preserving split as F6 for each tween cell. The far end
      // establishes the continuation before its interior is promoted to keys.
      let keyed = candidate;
      for (let cell = end; cell >= at; cell--)
        keyed = prepareTimelineFrameInsertion(keyed, layerId, cell, 'key', current, symbolId);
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
    const removedGenerated = new Set<number>();
    if (removingOpen) {
      delete held.openMotionTween;
    } else if (removing) {
      if (at >= source.duration || !tween || action !== `remove-${tweenCellKind(tween.span)}`)
        throw Error('The selected cell no longer owns that tween.');
      if (tween.live)
        return prepareRemoveLiveMotionSpans(candidate, [{ layerId, spanId: tween.live.id }], {
          validate: current,
        });
      const generated = symbolId !== undefined && 'autoRefresh' in tween.span && tween.span.autoRefresh
        ? requireOwnedMotionInterior(layer, tween.span) : [];
      if (generated.length) {
        // A symbol timeline stores the in-between frames as generated keys. Removing the
        // tween removes them too, so the frames hold the start pose as on the scene.
        checkMotionReconstruction(candidate, { ...layer, visible: true }, tween.span, generated,
          'Refresh remembered motion before removing its generated keys.');
        const owned = new Set(generated);
        layer.keys = layer.keys.filter(key => !owned.has(key));
        for (const key of generated) removedGenerated.add(key.frame);
      }
      detachBasicMotionSpan(candidate, [layerId], tween.span.start, tween.span.end);
    }
    candidate.duration = Math.max(source.duration, end + 1);
    const span = layer.liveMotionSpans?.find((span) => span.start < at && at < span.end);
    const remembered = symbolId === undefined ? undefined : layer.motionSpans?.find((span) =>
      span.autoRefresh && span.start < at && at < span.end,
    );
    if (action === 'plain' && tween && at <= tween.span.end)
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
          validateProject(candidate);
          for (const [i, span] of layer.liveMotionSpans.entries()) {
            if (spans[i].end <= at) continue;
            const sampler = createMotionFrameSampler(samplingProject(), layerId, span);
            sampler.dispose();
            current();
          }
        } else editRootExposure(candidate, layerId, at, 'insert-frame', duration, count);
      }
    } else if (keyRange) {
      layer.keys = keyEveryFrame(layer, at, end, candidate.symbols);
    } else if (remembered && !removing) {
      splitBasicMotionSpan(candidate, [layerId], remembered.start, remembered.end, at, true, true);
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
        const nodes = previous.correspondence?.nodes;
        candidate = prepareCreateLiveMotionSpans(
          candidate,
          [
            {
              layerId,
              span: {
                id: id(),
                start: held.frame,
                end: at,
                ease: 'linear',
                ...(previous.options ? { options: previous.options } : {}),
                ...(tween.live?.nestedGraphicMovies
                  ? { nestedGraphicMovies: tween.live.nestedGraphicMovies }
                  : {}),
                ...(nodes ? { correspondence: { nodes } } : {}),
                ...(previous.rotation?.rigidGroups
                  ? { rotation: { direction: 'shortest', turns: 0, rigidGroups: true } }
                  : {}),
                ...(tween.live?.symbolContinuity || key.shapes.some((s) => s.kind === 'symbol')
                  ? {
                      symbolContinuity:
                        tween.live?.symbolContinuity ??
                        (key.shapes.some((s) => s.symbolPlayback?.mode === 'movie')
                          ? 'movies'
                          : 'graphics'),
                    }
                  : {}),
              },
            },
          ],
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
    const outsideKeys = (keys: typeof editedLayer.keys) => keys
      .filter(key => !extendingLayer || !key.endOfLayer || key.frame !== originalLength)
      .filter(key => !(extendingLayer && originalLength === 0 && key.frame === 0 && key.shapes.length === 0))
      .filter(key => originalFrames
        ? key.frame < at || key.frame > end || originalFrames.has(key.frame)
        : key.frame !== at || removingOpen)
      .filter(key => !completedOpen || key.frame <= held.frame || key.frame > at)
      .filter(key => !removedGenerated.has(key.frame))
      .map(key => {
        if ((!completedOpen && !removingOpen) || key.frame !== held.frame) return key;
        const artwork = { ...key };
        delete artwork.openMotionTween;
        return artwork;
      });
    if (
      candidate.duration !== duration ||
      // Settings only: every layer is compared on its own below.
      selectionTrajectoryStamp({
        ...candidate,
        duration: source.duration,
        layers: [],
      }) !== selectionTrajectoryStamp({ ...expectedSettings, layers: [] }) ||
      selectionTrajectoryStamp(candidate.layers.map((layer) => layer.id)) !==
        selectionTrajectoryStamp(source.layers.map((layer) => layer.id)) ||
      candidate.layers.some(
        (layer, i) =>
          layer.id !== layerId &&
          selectionTrajectoryStamp(layer) !== selectionTrajectoryStamp(source.layers[i]),
      ) ||
      (action === 'frame'
        ? selectionTrajectoryStamp(editedLayer.liveMotionSpans) !==
            selectionTrajectoryStamp(
              originalLayer.liveMotionSpans?.map(span => insertTimeAfter(span, at, count)),
            ) ||
          selectionTrajectoryStamp({
            ...editedLayer,
            keys: undefined,
            liveMotionSpans: undefined,
          }) !==
            selectionTrajectoryStamp({
              ...originalLayer,
              keys: undefined,
              liveMotionSpans: undefined,
            }) ||
          selectionTrajectoryStamp(editedLayer.keys) !==
            selectionTrajectoryStamp(
              (extendingLayer ? originalLayer.keys.filter(key => !key.endOfLayer || key.frame !== originalLength) : originalLayer.keys)
                .map((key) => at < originalLength && key.frame > at ? { ...key, frame: key.frame + count } : key)
                .filter(key => !key.endOfLayer || key.frame !== duration)
                .concat(extendingLayer && originalLength === 0 ? [{ frame: 0, shapes: [] }] : []),
            )
        : selectionTrajectoryStamp(outsideKeys(editedLayer.keys)) !==
          selectionTrajectoryStamp(outsideKeys(keysBeforeInsertion)))
    )
      throw Error('Keyframe preparation changed outside artwork or project settings.');
    if (action === 'frame' && originalLayer.motionSpans?.some(span => span.autoRefresh && span.end > at)) {
      // Symbol tweens store their in-between poses. Move the recipe along with
      // its keys so an old endpoint cannot turn into an extra authored key.
      editedLayer.motionSpans = originalLayer.motionSpans.map(span => {
        if (!span.autoRefresh || span.end <= at) return span;
        if (span.start > at) return shiftOwnedSpan(originalLayer, span, count);
        const generated = requireOwnedMotionInterior(originalLayer, span);
        checkMotionReconstruction(source, { ...originalLayer, visible: true }, span, generated,
          'Refresh the tween before inserting frames into edited in-between artwork.');
        const recipe = { ...span, ...insertTimeAfter(span, at, count) };
        const keys = editedLayer.keys.filter(key => key.frame <= recipe.start || key.frame >= recipe.end);
        const sampler = createMotionFrameSampler({ ...candidate, layers: [{ ...editedLayer, visible: true, keys }] }, layerId, recipe);
        const interior: typeof keys = [];
        try {
          for (let frame = recipe.start + 1; frame < recipe.end; frame++)
            interior.push({ frame, shapes: sampler.sample(frame) });
        } finally {
          sampler.dispose();
        }
        editedLayer.keys = [...keys, ...interior].sort((a, b) => a.frame - b.frame);
        return { ...recipe, baseline: motionInteriorBaseline(interior) };
      });
    }
    if (!removing) {
      for (const [i, track] of candidate.layers.entries()) {
        const length = track.id === layerId ? nextLength : layerFrameCount(source.layers[i], source.duration);
        setLayerFrameCount(track, length, duration);
      }
      if (candidate.schemaVersion < 72 && candidate.layers.some(track => track.keys.some(key => key.endOfLayer))) candidate.schemaVersion = 72;
    }
    validateProject(candidate);
    validateLiveGraphicData(candidate);
    // Callers publish the detached copy. Equal stamps prove it is the exact
    // validated candidate, so validating the copy again would repeat the same work.
    const expected = selectionTrajectoryStamp(candidate);
    const output = structuredClone(candidate);
    unchanged();
    if (
      selectionTrajectoryStamp(candidate) !== expected ||
      selectionTrajectoryStamp(output) !== expected
    )
      throw Error('Complete keyframe candidate changed.');
    return output;
  } finally {
    preparing.delete(source);
  }
}
