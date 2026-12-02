import type { Project } from '../../document/src';
import {splitBasicMotionSpan} from './motion-spans';

/** Subdivide one remembered range at ordered absolute frame indices.
 * All tracks and cuts prepare before publication. Original-value validation is
 * delegated to preserved splitting; structuredClone retains NaN/Infinity rather
 * than laundering invalid geometry through JSON. No source objects are retained
 * in the published key/recipe arrays.
 */
export function subdividePreservedMotionSpan(
  project:Pick<Project,'layers'|'duration'|'symbols'>,ids:readonly string[],
  start:number,end:number,cuts:readonly number[],
):void{
  validateCuts(project.duration,start,end,cuts);
  const selected=[...new Set(ids)];
  if(!selected.length)throw new Error('Choose motion tracks.');
  const originals=selected.map(id=>{
    const layer=project.layers.find(l=>l.id===id);
    if(!layer||!layer.visible||layer.locked)throw new Error('Choose visible, unlocked motion tracks.');
    return layer;
  });
  const draft={...project,layers:structuredClone(originals)};
  // Split around the middle requested cut first, avoiding a long chain of
  // repeatedly restricted right-hand recipes. Each derived recipe still passes
  // the existing exact-baseline and full-pose reconstruction checks.
  const pending=[{start,end,lo:0,hi:cuts.length}];
  while(pending.length){
    const section=pending.pop()!;if(section.lo===section.hi)continue;
    const middle=Math.floor((section.lo+section.hi)/2),cut=cuts[middle];
    splitBasicMotionSpan(draft,selected,section.start,section.end,cut,true);
    pending.push({start:cut,end:section.end,lo:middle+1,hi:section.hi},{start:section.start,end:cut,lo:section.lo,hi:middle});
  }
  originals.forEach((layer,i)=>{layer.keys=draft.layers[i].keys;layer.motionSpans=draft.layers[i].motionSpans;});
}

function validateCuts(duration:number,start:number,end:number,cuts:readonly number[]):void{
  if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end>=duration||
    !Array.isArray(cuts)||!cuts.length)throw new Error('Choose an interior subdivision range and cuts.');
  let previous=start;
  for(const cut of cuts){
    if(!Number.isSafeInteger(cut)||cut-previous<2||end-cut<2)
      throw new Error('Subdivision cuts must increase with at least three frames in each section.');
    previous=cut;
  }
}
