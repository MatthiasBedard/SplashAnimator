import { applyLiveSplitParts, splitLiveCorrespondences, splitLiveGradientOptions, splitLiveRotations } from './live-split-recipe';
import { validateLiveGraphicData } from '../../document/src/live-motion';
import { selectionTrajectoryStamp } from './selection-trajectory';
import { validateProject, symbolArtworks, type Project, type Layer, type LiveMotionSpan, type Vector } from '../../document/src';
import { createMotionFrameSampler, motionProgress } from './motion-frames';
import { keyframeSplitEases } from './motion-keyframe-ease';
import { splitSymbolPlacementKeys } from './motion-spans';
import { splitPreservedMotionPath } from './motion-path';
import { sameMotionArtwork } from './motion-ownership';
import { compileMovieClockPlan } from './movie-clock-plan';

const preparing = new WeakMap<Project, { invalid: boolean }>();

/** Explicit bounded nested-movie-root restriction. Private original frame ownership and
 * all-request/history publication remain the caller's separate responsibility. */
export function splitLiveMovieTreeMotionLayer(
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
export function splitLiveMovieTreeMotionLayerAtKey(project:Project,layer:Layer,span:LiveMotionSpan,at:number,rightId:string):Layer{
  return splitLayer(project,layer,span,at,rightId,true);
}
function splitLayer(project:Project,layer:Layer,span:LiveMotionSpan,at:number,rightId:string,atKey:boolean):Layer{
  const previous = preparing.get(project);
  if (previous) {
    previous.invalid = true;
    throw Error('Nested movie split preparation cannot reenter.');
  }
  const entry = { invalid: false };
  preparing.set(project, entry);
  try {
    const output = prepareMovieTreeSplit(project, layer, span, at, rightId,atKey);
    if (entry.invalid) throw Error('Nested movie split preparation reentered.');
    return output;
  } finally {
    preparing.delete(project);
  }
}

function prepareMovieTreeSplit(
  project: Project,
  layer: Layer,
  span: LiveMotionSpan,
  at: number,
  rightId: string,
  atKey:boolean,
): Layer {
  validateLiveGraphicData(project);
  validateLiveGraphicData(layer);
  validateLiveGraphicData(span);
  const sourceStamp = selectionTrajectoryStamp(project);
  const current = () => {
    validateLiveGraphicData(project);
    if (preparing.get(project)?.invalid) throw Error('Nested movie split preparation reentered.');
    if (
      !project.layers.includes(layer) ||
      !layer.liveMotionSpans?.includes(span) ||
      selectionTrajectoryStamp(project) !== sourceStamp
    )
      throw Error('Original movie split source or membership changed.');
  };
  current();
  validateProject(project);
  current();
  if (span.symbolContinuity !== 'movie-trees')
    throw Error('Choose an original explicit nested movie continuity recipe.');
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
  const sourcePlan = createMotionFrameSampler(project, layer.id, span);
  let original: ReturnType<typeof createMotionFrameSampler> | undefined;
  let leftPlan: ReturnType<typeof createMotionFrameSampler> | undefined, rightPlan: typeof leftPlan;
  try {
    // Equal authored offsets on promoted movie keys must never introduce a
    // new lifetime or reset an independently running movie. Compare the entire
    // original topology, including unrelated tracks and pre-span exposures.
    const topology = selectionTrajectoryStamp(compileMovieClockPlan(project));
    current();
    const middle = sourcePlan.sample(at);
    // Root geometry depends on authored instance fields, not descendant artwork.
    // Fully qualify the real tree once above and preserve its whole clock plan
    // below. A private metadata-only movie context keeps the unchanged shared
    // numeric sampler/proof from copying the complete library for every frame.
    // This context never owns source membership or becomes output artwork.
    let leaf: Vector | undefined;
    for (const definition of project.symbols ?? []) {
      for (const artwork of symbolArtworks(definition)) {
        leaf = artwork.find((shape) => shape.kind !== 'symbol');
        if (leaf) break;
      }
      if (leaf) break;
    }
    if (!leaf) throw Error('Nested movie split numeric admission needs existing leaf artwork.');
    const rootIds = new Set(
      layer.keys.flatMap((key) =>
        key.shapes.filter((s) => s.kind === 'symbol').map((s) => s.symbolId),
      ),
    );
    const numericProject: Project = {
      ...project,
      layers: [layer],
      symbols: (project.symbols ?? [])
        .filter((d) => rootIds.has(d.id))
        .map((d) => ({
          id: d.id,
          name: d.name,
          width: d.width,
          height: d.height,
          shapes: [leaf!],
          ...(d.timeline ? { timeline: { duration: d.timeline.duration, keys: [] } } : {}),
        })),
      layerMasks: undefined,
      opacityBindings: undefined,
      frameScripts: undefined,
      frameLabels: undefined,
      frameComments: undefined,
      audioClips: undefined,
      assets: project.assets.map((asset) =>
        asset.bitmap
          ? {
              ...asset,
              bitmap: {
                name: asset.bitmap.name,
                width: asset.bitmap.width,
                height: asset.bitmap.height,
              },
            }
          : asset,
      ),
    };
    const numericRecipe = (recipe: LiveMotionSpan): LiveMotionSpan => ({
      ...recipe,
      symbolContinuity: 'movies',
    });
    original = createMotionFrameSampler(numericProject, layer.id, numericRecipe(span));
    if (!sameMotionArtwork(middle, original.sample(at)))
      throw Error('Nested movie root numeric context changed original geometry.');
    current();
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
    splitSymbolPlacementKeys(span, at-span.start, halves);
    const draft: Layer = {
      ...layer,
      keys: [...layer.keys, { frame: at, shapes: middle }].sort((a, b) => a.frame - b.frame),
      liveMotionSpans: layer.liveMotionSpans!.flatMap((s) => (s.id === span.id ? halves : [s])),
    };
    const view = { ...project, layers: project.layers.map((l) => (l.id === layer.id ? draft : l)) };
    const expected = selectionTrajectoryStamp(draft);
    validateProject(view);
    current();
    if (selectionTrajectoryStamp(compileMovieClockPlan(view)) !== topology)
      throw Error('Nested movie split changed original clock topology or exposure lifetimes.');
    current();
    if (selectionTrajectoryStamp(draft) !== expected)
      throw Error('Nested movie split validation candidate changed.');
    const numericView = { ...numericProject, layers: [draft] };
    if(halves[0].end-halves[0].start>=2)leftPlan = createMotionFrameSampler(numericView, layer.id, numericRecipe(halves[0]));
    if(halves[1].end-halves[1].start>=2)rightPlan = createMotionFrameSampler(numericView, layer.id, numericRecipe(halves[1]));
    // Original and replacement library/graph budgets are admitted above and at
    // output. Per-pose numeric validation uses only referenced root definition
    // metadata; it does not expand or duplicate the complete library per frame.
    // Use an existing non-symbol leaf solely to satisfy the definition schema.
    // This temporary checker is never an output scene or a replacement library.
    const checker: Project = {
      ...numericProject,
      duration: 1,
      layers: [
        {
          ...layer,
          liveMotionSpans: undefined,
          motionSpans: undefined,
          keys: [{ frame: 0, shapes: [] }],
        },
      ],
    };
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
      throw Error('Nested movie split candidate changed during proof.');
    const output = structuredClone(draft);
    validateLiveGraphicData(output);
    const outputView = {
      ...project,
      layers: project.layers.map((item) => (item === layer ? output : item)),
    };
    validateProject(outputView);
    if (selectionTrajectoryStamp(compileMovieClockPlan(outputView)) !== topology)
      throw Error(
        'Nested movie split output changed original clock topology or exposure lifetimes.',
      );
    current();
    if (
      selectionTrajectoryStamp(output) !== expected ||
      selectionTrajectoryStamp(draft) !== expected
    )
      throw Error('Nested movie split layer clone or validation changed.');
    return output;
  } finally {
    sourcePlan.dispose();
    original?.dispose();
    leftPlan?.dispose();
    rightPlan?.dispose();
  }
}
