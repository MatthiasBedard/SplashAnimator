import { applyLiveSplitParts, splitCheckerProject, splitLiveCorrespondences, splitLiveGradientOptions, splitLiveRotations } from './live-split-recipe';
import { splitIntervalEases, splitPositionTiming } from './motion-spans';
import { liveNumericChannels, liveColorChannels } from '../../document/src/live-motion';
import { validateProject, type Project, type Layer, type LiveMotionSpan } from '../../document/src';
import { createMotionFrameSampler, motionProgress } from './motion-frames';
import { keyframeSplitEases } from './motion-keyframe-ease';
import { splitPreservedMotionPath } from './motion-path';
import { sameMotionArtwork } from './motion-ownership';

/** Private caller admits original ownership/source and final complete candidate.
 * Restriction uses the legacy preserved-split rules, without baked key arrays. */
export function splitLiveMotionLayer(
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
export function splitLiveMotionLayerAtKey(project:Project,layer:Layer,span:LiveMotionSpan,at:number,rightId:string):Layer{
  return splitLayer(project,layer,span,at,rightId,true);
}
function splitLayer(project:Project,layer:Layer,span:LiveMotionSpan,at:number,rightId:string,atKey:boolean):Layer{
  if (span.groupPaths !== undefined) throw Error('Independent group trajectory restriction requires separate admission.');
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
  if (span.symbolContinuity !== undefined)throw Error('Live graphic split ownership requires separate admission.');
  if (span.rotation?.rigidGroups || [...first, ...last].some((shape) => shape.groups?.length))
    throw Error('Live complete-group split ownership requires separate admission.');
  const original = createMotionFrameSampler(project, layer.id, span);
  let leftPlan: ReturnType<typeof createMotionFrameSampler> | undefined, rightPlan: typeof leftPlan;
  try {
    const middle = original.sample(at);
    const eases = keyframeSplitEases(span.ease, fraction,atKey && !span.guide),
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
    if (span.path || span.guide) {
      const dx = last[0].x - first[0].x,
        dy = last[0].y - first[0].y;
      if (first.some((shape, i) => last[i].x - shape.x !== dx || last[i].y - shape.y !== dy))
        throw Error(
          'Preserved path splits require matching endpoint displacement for every artwork item.',
        );
      if (span.path) paths = splitPreservedMotionPath(
        first[0],
        last[0],
        span.path,
        motionProgress(fraction, span.ease),
      );
    }
    const halves = [structuredClone(span), structuredClone(span)];
    if (span.guide) {
      const range = span.guide.interval ?? {start:0,end:1};
      const cut = range.start + (range.end-range.start)*motionProgress(fraction,span.ease);
      if (!(cut > range.start && cut < range.end)) throw Error('Guide split progress is unresolved.');
      halves[0].guide!.interval = {start:range.start,end:cut};
      halves[1].guide!.interval = {start:cut,end:range.end};
    }
    applyLiveSplitParts(span, halves, { eases, opacityEases, paintEases, options, rotations, paths, correspondences }, at, rightId);
    for (const {field} of liveColorChannels) {
      const keys=span[field];
      if (!keys) continue;
      const splitOffset = at-span.start;
      halves[0][field] = keys.filter(key => key.offset < splitOffset);
      halves[1][field] = keys.filter(key => key.offset > splitOffset)
        .map(key => ({ ...key, offset:key.offset-splitOffset }));
    }
    for (const {field} of liveNumericChannels) {
      const keys=span[field];
      if (!keys) continue;
      const splitOffset = at-span.start;
      halves[0][field] = keys.filter(key => key.offset < splitOffset);
      halves[1][field] = keys.filter(key => key.offset > splitOffset)
        .map(key => ({ ...key, offset:key.offset-splitOffset }));
    }
    splitPositionTiming(span,at-span.start,halves);
    if (span.gradientColorTracks) {
      const offset=at-span.start;
      for (const [i,half] of halves.entries()) half.gradientColorTracks=span.gradientColorTracks.map(row=>({...row,
        ...(row.eases ? {eases:splitIntervalEases(row.keys,span.end-span.start,offset,row.eases)[i]} : {}),
        keys:i===0 ? row.keys.filter(key=>key.offset<offset) :
          row.keys.filter(key=>key.offset>offset).map(key=>({...key,offset:key.offset-offset}))
      }));
    }
    const draft: Layer = {
      ...layer,
      keys: [...layer.keys, { frame: at, shapes: middle }].sort((a, b) => a.frame - b.frame),
      liveMotionSpans: layer.liveMotionSpans!.flatMap((s) => (s.id === span.id ? halves : [s])),
    };
    const view = { ...project, layers: project.layers.map((l) => (l.id === layer.id ? draft : l)) };
    validateProject(view);
    if(halves[0].end-halves[0].start>=2)leftPlan = createMotionFrameSampler(view, layer.id, halves[0]);
    if(halves[1].end-halves[1].start>=2)rightPlan = createMotionFrameSampler(view, layer.id, halves[1]);
    // Full source/library admission belongs to the outer command. This temporary
    // numeric checker needs only original bitmap metadata, never duplicate payloads
    // or unrelated symbol artwork per proof frame. It changes no source budgets.
    const checker = splitCheckerProject(project, layer, []);
    for (let frame = span.start; frame <= span.end; frame++) {
      const before = original.sample(frame),
        after = (frame <= at ? leftPlan : rightPlan)?.sample(frame) ?? draft.keys.find(key=>key.frame===frame)!.shapes;
      if ((!atKey || span.guide) && !sameMotionArtwork(before, after))
        throw Error('Preserved sparse split cannot reproduce the original integer poses.');
      if (span.gradientColorTracks) {
        const prior=before[0].gradient!.stops, next=after[0].gradient!.stops;
        if (prior.length!==next.length || prior.some((stop,i)=>stop.color.toLowerCase()!==next[i].color.toLowerCase()))
          throw Error('Splitting here would change a matched gradient stop color.');
      }
      for (const {field,property} of liveColorChannels)
        if (span[field] && before[0][property].toLowerCase() !== after[0][property].toLowerCase())
          throw Error('This split would change a rounded '+property+' color. Choose an exact color key.');
      for (const shapes of [before, after]) {
        checker.layers[0].keys[0].shapes = shapes;
        validateProject(checker);
      }
    }
    return draft;
  } finally {
    original.dispose();
    leftPlan?.dispose();
    rightPlan?.dispose();
  }
}
