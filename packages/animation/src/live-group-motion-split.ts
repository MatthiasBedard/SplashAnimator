import { applyLiveSplitParts, splitCheckerProject, splitLiveCorrespondences, splitLiveGradientOptions, splitLiveRotations } from './live-split-recipe';
import { compileMovieClockPlan } from './movie-clock-plan';
import { splitPoseDefinitions } from './split-pose-definitions';
import { splitIndependentGroupPaths } from './independent-group-path-split';
import { splitRestrictedGroupPaths, splitRecursiveRestrictedGroupPaths } from './restricted-group-path-split';
import { validateProject, type Project, type Layer, type LiveMotionSpan, type Vector } from '../../document/src';
import { colorChannels, createMotionFrameSampler, motionProgress } from './motion-frames';
import { keyframeSplitEases } from './motion-keyframe-ease';
import { splitPreservedMotionPath } from './motion-path';
import { prepareRigidGroups } from './motion-rigid';
import { validateLiveMotionData } from '../../document/src/live-motion';
import { selectionTrajectoryStamp } from './selection-trajectory';
import { sameMotionArtwork } from './motion-ownership';

/** A stored RGB endpoint must lie on the original channel line before rounding.
 * Check the rational frame fraction by cross multiplication, including at non-dyadic cuts. */
function certifySolidColor(from:string, to:string, promoted:string, ease:LiveMotionSpan['ease'], offset:number, duration:number) {
  if (from === to) return;
  const linear = ease === 'linear' || (typeof ease === 'object' && ease.x1 === ease.y1 && ease.x2 === ease.y2);
  if (!linear) throw Error('Changing solid colors require linear paint timing for an original-distance split.');
  const first = colorChannels(from), last = colorChannels(to), middle = colorChannels(promoted);
  for (let i=0; i<first.length; i++) {
    if ((last[i]-first[i])*offset !== (middle[i]-first[i])*duration)
      throw Error('This distance cut would round a promoted color channel. Choose an exact color key.');
  }
}

/** Explicit complete-group restriction only. The outer command must still own
 * original source/revision and final all-track publication. This kernel returns
 * a detached layer with one key/two sparse recipes, never baked fallback keys. */
export function splitLiveGroupMotionLayer(
  project: Project,
  layer: Layer,
  span: LiveMotionSpan,
  at: number,
  rightId: string,
): Layer {
  return splitGroupLayer(project, layer, span, at, rightId, false);
}

/** Separately explicit original-clock preparation. Artwork changes require independently certified channels;
 * easing restriction and distance correspondence are checked independently. */
export function splitRestrictedArcLiveGroupMotionLayer(
  project: Project,
  layer: Layer,
  span: LiveMotionSpan,
  at: number,
  rightId: string,
): Layer {
  return splitGroupLayer(project, layer, span, at, rightId, true);
}
/** Separate recursive persisted-clock kernel. Original-clock creation and the
 * ordinary split remain guarded against already restricted source banks. */
export function splitRecursiveRestrictedArcLiveGroupMotionLayer(
  project: Project,
  layer: Layer,
  span: LiveMotionSpan,
  at: number,
  rightId: string,
): Layer {
  return splitGroupLayer(project, layer, span, at, rightId, true, false, true);
}
/** Standard timeline keyframe insertion, retaining complete original group admission. */
export function splitLiveGroupMotionLayerAtKey(project:Project,layer:Layer,span:LiveMotionSpan,at:number,rightId:string):Layer{
  return splitGroupLayer(project,layer,span,at,rightId,false,true);
}
function splitGroupLayer(
  project: Project,
  layer: Layer,
  span: LiveMotionSpan,
  at: number,
  rightId: string,
  restricted: boolean,
  atKey=false,
  recursive=false,
): Layer {
  validateLiveMotionData(project);
  validateLiveMotionData(layer);
  validateLiveMotionData(span);
  validateProject(project);
  if (!project.layers.includes(layer) || !layer.liveMotionSpans?.includes(span))
    throw Error('Choose the original complete-group layer and recipe.');
  if (span.rotation?.rigidGroups !== true)
    throw Error('Explicit complete-group split requires original group admission.');
  if (!Number.isSafeInteger(at) || at - span.start < (atKey?1:2) || span.end - at < (atKey?1:2))
    throw Error('Split requires at least three frames in each half.');
  if (
    !rightId ||
    typeof rightId !== 'string' ||
    layer.liveMotionSpans?.some((s) => s.id === rightId) ||
    layer.motionSpans?.some((s) => s.id === rightId)
  )
    throw Error('Choose a distinct new live span identity.');
  const first = layer.keys.find((key) => key.frame === span.start)!.shapes,
    last = layer.keys.find((key) => key.frame === span.end)!.shapes,
    fraction = (at - span.start) / (span.end - span.start);
  const stationaryData = (shapes: Vector[]) =>
    selectionTrajectoryStamp(shapes.map((shape) => {
      const fixed = { ...shape, x: 0, y: 0 };
      delete fixed.opacity;
      if (span.options?.paint && !shape.gradient) fixed.fill = '';
      if (span.options?.paint || span.options?.strokeColor) fixed.stroke = '';
      if (span.options?.strokeWidth) fixed.strokeWidth = 0;
      return fixed;
    }));
  if (
    restricted &&
    (first.some((shape) => shape.kind === 'symbol') ||
      span.correspondence !== undefined ||
      span.rotation.turns !== 0 ||
      stationaryData(first) !== stationaryData(last))
  )
    throw Error(
      'Original-clock split currently requires fixed artwork apart from position, opacity, enabled stroke width and solid colors.',
    );
  const movieClocks = span.nestedGraphicMovies ? selectionTrajectoryStamp(compileMovieClockPlan(project)) : undefined;
  const members = prepareRigidGroups(first, last, span.rotation);
  const original = createMotionFrameSampler(project, layer.id, span);
  let leftPlan: ReturnType<typeof createMotionFrameSampler> | undefined, rightPlan: typeof leftPlan;
  try {
    const middle = original.sample(at);
    if (restricted && stationaryData(middle) !== stationaryData(first))
      throw Error('Original-clock split cannot change continuous artwork properties.');
    if (restricted) {
      const paintEase = span.paintEase ?? span.ease;
      first.forEach((shape,i) => {
        if (span.options?.paint && !shape.gradient)
          certifySolidColor(shape.fill,last[i].fill,middle[i].fill,paintEase,at-span.start,span.end-span.start);
        if (span.options?.paint || span.options?.strokeColor)
          certifySolidColor(shape.stroke,last[i].stroke,middle[i].stroke,span.options.strokeColor ? span.ease : paintEase,at-span.start,span.end-span.start);
      });
    }
    const eases = keyframeSplitEases(span.ease, fraction,atKey),
      opacityEases =
        span.opacityEase === undefined
          ? undefined
          : keyframeSplitEases(span.opacityEase, fraction,atKey),
      paintEases =
        span.paintEase === undefined ? undefined : keyframeSplitEases(span.paintEase, fraction,atKey);
    const correspondences = splitLiveCorrespondences(span, first, last);
    const options = splitLiveGradientOptions(span, first, last, middle);
    const rotations = splitLiveRotations(span, first, last, middle, fraction, {
      ignoreRotationKeys: true,
      affineAngle: (i) => !members[i],
    });
    // Restricting document-axis scaling after a rotated middle pose requires
    // the existing shared-shear representation on the right. This derives recipe
    // metadata, as in legacy preserved group splitting; no interpolation option
    // is enabled and both halves still undergo their complete geometric proof.
    if (span.rotation.axisGroupScale) rotations[1] = { ...rotations[1]!, axisGroupShear: true };
    let paths = [span.path, span.path];
    if (span.path) {
      const bank = new Set(span.groupPaths?.map((binding) => binding.groupId));
      // Unbanked leaders/loose roots retain the shared path exactly. Banked
      // leaders may have different travel: their restricted route compensates
      // the shared header's new endpoint basis. Legacy no-bank reference is0.
      const reference = first.findIndex(
        (shape, i) =>
          (!members[i] || members[i]!.leader === i) && !bank.has(shape.groups?.[0] ?? ''),
      );
      const leader = reference < 0 ? 0 : reference;
      const dx = last[leader].x - first[leader].x,
        dy = last[leader].y - first[leader].y;
      if (
        first.some(
          (shape, i) =>
            (!members[i] || members[i]!.leader === i) &&
            !bank.has(shape.groups?.[0] ?? '') &&
            (last[i].x - shape.x !== dx || last[i].y - shape.y !== dy),
        )
      )
        throw Error(
          'Preserved path splits require matching endpoint displacement for every group leader and loose root.',
        );
      paths = splitPreservedMotionPath(
        first[leader],
        last[leader],
        span.path,
        motionProgress(fraction, span.ease),
      );
    }
    const groupPaths = restricted
      ? (recursive ? splitRecursiveRestrictedGroupPaths : splitRestrictedGroupPaths)(layer, span, middle, motionProgress(fraction, span.ease))
      : splitIndependentGroupPaths(layer, span, middle, motionProgress(fraction, span.ease), paths);
    const halves = [structuredClone(span), structuredClone(span)].map((half) =>
      restricted ? { ...half } : half,
    );
    applyLiveSplitParts(span, halves, { eases, opacityEases, paintEases, options, rotations, paths, correspondences }, at, rightId, {
      withPaths: (half, i) => {
        if (groupPaths[i] !== undefined) half.groupPaths = structuredClone(groupPaths[i]);
      },
      check: (half) => {
        if (
          restricted &&
          (selectionTrajectoryStamp(half.options) !== selectionTrajectoryStamp(span.options) ||
            selectionTrajectoryStamp(half.rotation) !== selectionTrajectoryStamp(span.rotation))
        )
          throw Error(
            'Original-clock split cannot enable or rederive original options or group settings.',
          );
      },
    });
    const draft: Layer = {
      ...layer,
      keys: [...layer.keys, { frame: at, shapes: middle }].sort((a, b) => a.frame - b.frame),
      liveMotionSpans: layer.liveMotionSpans!.flatMap((s) => (s.id === span.id ? halves : [s])),
    };
    const view = { ...project, layers: project.layers.map((l) => (l.id === layer.id ? draft : l)) };
    validateProject(view);
    if (movieClocks !== undefined && selectionTrajectoryStamp(compileMovieClockPlan(view)) !== movieClocks)
      throw Error('The group key would change an independent movie exposure.');
    if(halves[0].end-halves[0].start>=2)leftPlan = createMotionFrameSampler(view, layer.id, halves[0]);
    if(halves[1].end-halves[1].start>=2)rightPlan = createMotionFrameSampler(view, layer.id, halves[1]);
    // Full source/library admission belongs to the outer command. This temporary
    // numeric checker needs only original bitmap metadata, never duplicate payloads
    // or unrelated symbol artwork per proof frame. It changes no source budgets.
    const checker = splitCheckerProject(project, layer, splitPoseDefinitions(project, first));
    for (let frame = span.start; frame <= span.end; frame++) {
      const before = original.sample(frame),
        after = (frame <= at ? leftPlan : rightPlan)?.sample(frame) ?? draft.keys.find(key=>key.frame===frame)!.shapes;
      if (!atKey && !sameMotionArtwork(before, after))
        throw Error('Preserved sparse split cannot reproduce the original integer poses.');
      for (const shapes of [before, after]) {
        checker.layers[0].keys[0].shapes = shapes;
        validateProject(checker);
      }
    }
    const expected = selectionTrajectoryStamp(draft),
      output = structuredClone(draft);
    validateLiveMotionData(output);
    if (selectionTrajectoryStamp(output) !== expected)
      throw Error('Complete-group split layer clone changed.');
    return output;
  } finally {
    original.dispose();
    leftPlan?.dispose();
    rightPlan?.dispose();
  }
}
