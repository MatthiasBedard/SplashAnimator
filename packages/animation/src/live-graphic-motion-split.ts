import { applyLiveSplitParts, splitCheckerProject, splitLiveCorrespondences, splitLiveGradientOptions, splitLiveRotations } from './live-split-recipe';
import { splitPoseDefinitions } from './split-pose-definitions';
import { splitSymbolPlacementKeys } from './motion-spans';
import { validateLiveGraphicData } from '../../document/src/live-motion';
import { selectionTrajectoryStamp } from './selection-trajectory';
import { validateProject, type Project, type Layer, type LiveMotionSpan } from '../../document/src';
import { createMotionFrameSampler, motionProgress } from './motion-frames';
import { keyframeSplitEases } from './motion-keyframe-ease';
import { splitPreservedMotionPath } from './motion-path';
import { sameMotionArtwork } from './motion-ownership';

/** Explicit pure-graphic restriction. Private original frame ownership and
 * all-request/history publication remain the caller's separate responsibility. */
export function splitLiveGraphicMotionLayer(
  project: Project,
  layer: Layer,
  span: LiveMotionSpan,
  at: number,
  rightId: string,
): Layer {
  return splitLayer(project,layer,span,at,rightId,false);
}
/** Standard keyframe insertion also admits a one-interval half, represented by
 * its two authored keys without an invalid zero-interior tween recipe. */
export function splitLiveGraphicMotionLayerAtKey(project:Project,layer:Layer,span:LiveMotionSpan,at:number,rightId:string):Layer{
  return splitLayer(project,layer,span,at,rightId,true);
}
function splitLayer(project:Project,layer:Layer,span:LiveMotionSpan,at:number,rightId:string,atKey:boolean):Layer{
  validateLiveGraphicData(project);
  validateLiveGraphicData(layer);
  validateLiveGraphicData(span);
  const sourceStamp = selectionTrajectoryStamp(project);
  const current = () => {
    validateLiveGraphicData(project);
    if (
      !project.layers.includes(layer) ||
      !layer.liveMotionSpans?.includes(span) ||
      selectionTrajectoryStamp(project) !== sourceStamp
    )
      throw Error('Original graphic split source or membership changed.');
  };
  current();
  validateProject(project);
  current();
  if (span.symbolContinuity !== 'graphics')
    throw Error('Choose an original explicit graphic continuity recipe.');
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
  if (span.rotation?.rigidGroups || [...first, ...last].some((shape) => shape.groups?.length))
    throw Error('Live complete-group split ownership requires separate admission.');
  const original = createMotionFrameSampler(project, layer.id, span);
  let leftPlan: ReturnType<typeof createMotionFrameSampler> | undefined, rightPlan: typeof leftPlan;
  try {
    const middle = original.sample(at);
    const eases = keyframeSplitEases(span.ease, fraction,atKey),
      opacityEases =
        span.opacityEase === undefined
          ? undefined
          : keyframeSplitEases(span.opacityEase, fraction,atKey),
      paintEases =
        span.paintEase === undefined ? undefined : keyframeSplitEases(span.paintEase, fraction,atKey);
    const correspondences = splitLiveCorrespondences(span, first, last);
    const options = splitLiveGradientOptions(span, first, last, middle);
    const rotations = splitLiveRotations(span, first, last, middle, fraction);
    let paths = [span.path, span.path];
    if (span.path) {
      const dx = last[0].x - first[0].x,
        dy = last[0].y - first[0].y;
      if (first.some((shape, i) => last[i].x - shape.x !== dx || last[i].y - shape.y !== dy))
        throw Error(
          'Preserved path splits require matching endpoint displacement for every artwork item.',
        );
      paths = splitPreservedMotionPath(
        first[0],
        last[0],
        span.path,
        motionProgress(fraction, span.ease),
      );
    }
    const halves = [structuredClone(span), structuredClone(span)];
    applyLiveSplitParts(span, halves, { eases, opacityEases, paintEases, options, rotations, paths, correspondences }, at, rightId);
    const offset = at - span.start;
    splitSymbolPlacementKeys(span,offset,halves);
    const draft: Layer = {
      ...layer,
      keys: [...layer.keys, { frame: at, shapes: middle }].sort((a, b) => a.frame - b.frame),
      liveMotionSpans: layer.liveMotionSpans!.flatMap((s) => (s.id === span.id ? halves : [s])),
    };
    const view = { ...project, layers: project.layers.map((l) => (l.id === layer.id ? draft : l)) };
    const expected = selectionTrajectoryStamp(draft);
    validateProject(view);
    current();
    if (selectionTrajectoryStamp(draft) !== expected)
      throw Error('Graphic split validation candidate changed.');
    if(halves[0].end-halves[0].start>=2)leftPlan = createMotionFrameSampler(view, layer.id, halves[0]);
    if(halves[1].end-halves[1].start>=2)rightPlan = createMotionFrameSampler(view, layer.id, halves[1]);
    // Original and replacement library/graph budgets are admitted above and at
    // output. Per-pose numeric validation uses only referenced root definition
    // metadata; it does not expand or duplicate the complete library per frame.
    // Use an existing non-symbol leaf solely to satisfy the definition schema.
    // This temporary checker is never an output scene or a replacement library.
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
    current();
    if (selectionTrajectoryStamp(draft) !== expected)
      throw Error('Graphic split candidate changed during proof.');
    const output = structuredClone(draft);
    validateLiveGraphicData(output);
    validateProject({
      ...project,
      layers: project.layers.map((item) => (item === layer ? output : item)),
    });
    current();
    if (
      selectionTrajectoryStamp(output) !== expected ||
      selectionTrajectoryStamp(draft) !== expected
    )
      throw Error('Graphic split layer clone or validation changed.');
    return output;
  } finally {
    original.dispose();
    leftPlan?.dispose();
    rightPlan?.dispose();
  }
}
