import {expect,it} from 'vitest';


import { createMotionPathSampler } from '../packages/animation/src/motion-path';

it('uses distance progress for angular corrections while the tangent follows the cubic parameter', () => {
 const from={x:0,y:0},to={x:96,y:32};
 const raw={startX:1,startY:60,endX:-60,endY:12,tangent:true,distance:true};
 const uncorrected=createMotionPathSampler(from,to,raw);
 const settings={...raw,headingOffset:-20,headingOffsetEnd:80};
 const corrected=createMotionPathSampler(from,to,settings);
 settings.headingOffsetEnd=200;
 for(const t of [0,.1,.25,.625,.9,1]){
   const a=uncorrected(t),b=corrected(t);
   expect([b.x,b.y]).toEqual([a.x,a.y]);
   expect(b.tangentAngle!-a.tangentAngle!).toBeCloseTo(-20+100*t,11);
 }
});
