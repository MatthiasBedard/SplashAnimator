import {expect,it} from 'vitest';

import { type MotionPath } from '../packages/document/src/motion-path';
import { createMotionPathSampler, splitPreservedMotionPath } from '../packages/animation/src/motion-path';
const route:MotionPath={startX:0,startY:0,endX:0,endY:0,curvedWaypoints:true,
  waypoints:[{x:30,y:30},{x:60,y:10}],tangent:true,headingOffset:10,headingOffsetEnd:30};
it('retains curved headings between keys in the same lifted branch',()=>{
  const from={x:0,y:0},to={x:90,y:40},progress=1/3,original=createMotionPathSampler(from,to,route),cut=original(progress);
  const halves=splitPreservedMotionPath(from,to,route,progress);
  halves.forEach((path,i)=>{
    const sample=createMotionPathSampler(i?cut:from,i?to:cut,path);
    for(const t of [.05,.2,.45,.7,.95]){
      const actual=sample(t),wanted=original(i?progress+(1-progress)*t:progress*t);
      expect(actual.x).toBeCloseTo(wanted.x,10);expect(actual.y).toBeCloseTo(wanted.y,10);
      expect(actual.tangentAngle!+(i?1-t:t)*cut.tangentAngle!).toBeCloseTo(wanted.tangentAngle!,10);
    }
  });
});

it('aligns independently lifted branches on winding curved waypoint halves',()=>{
  for(const sign of [-1,1])for(const progress of [.1,.3,.4,.5,.6,.7,.8,.9]){
    const from={x:0,y:0},to={x:100,y:0},path:MotionPath={startX:0,startY:0,endX:0,endY:0,
      tangent:true,curvedWaypoints:true,waypoints:[{x:100,y:0},{x:100,y:100*sign},{x:0,y:100*sign},{x:0,y:0}],
      headingOffset:360,headingOffsetEnd:400};
    const sample=createMotionPathSampler(from,to,path),cut=sample(progress);
    const halves=splitPreservedMotionPath(from,to,path,progress);
    halves.forEach((half,i)=>{
      const local=createMotionPathSampler(i?cut:from,i?to:cut,half);
      for(const t of [.03,.17,.39,.73,.97]){
        const actual=local(t),wanted=sample(i?progress+(1-progress)*t:progress*t);
        expect(actual.x).toBeCloseTo(wanted.x,9);expect(actual.y).toBeCloseTo(wanted.y,9);
        expect(actual.tangentAngle!+(i?1-t:t)*cut.tangentAngle!).toBeCloseTo(wanted.tangentAngle!,9);
      }
    });
  }
});
