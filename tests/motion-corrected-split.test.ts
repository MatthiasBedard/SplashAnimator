import {expect,it} from 'vitest';
import { clone } from '../packages/document/src';
import {createMotionPathSampler,splitPreservedMotionPath} from '../packages/animation/src/motion-path';
it('preserves corrected zero-heading cubic cuts and validates progress',()=>{
 const from={x:0,y:0},to={x:100,y:100},path={startX:30,startY:30,endX:-30,endY:-30,tangent:true,headingOffset:-45},original=createMotionPathSampler(from,to,path);
 const halves=splitPreservedMotionPath(from,to,path,.5),cut=original(.5);for(const [i,half] of halves.entries()){const sample=createMotionPathSampler(i?cut:from,i?to:cut,half);for(let j=1;j<20;j++){const t=j/20,a=sample(t),b=original((i+t)/2);expect(a.x).toBeCloseTo(b.x,11);expect(a.y).toBeCloseTo(b.y,11);expect(a.tangentAngle).toBeCloseTo(b.tangentAngle!,11);}}
 expect(()=>splitPreservedMotionPath(from,to,path,NaN)).toThrow(/interior/);expect(path.headingOffset).toBe(-45);
});

it('rebases nonzero and linear corrected headings over unequal cubic restrictions',()=>{
 const from={x:0,y:0},to={x:96,y:48};
 for(const correction of [{},{headingOffset:12},{headingOffset:-25,headingOffsetEnd:60}])for(const u of [.25,.5,.75]){
  const path={startX:24,startY:48,endX:-24,endY:24,tangent:true,...correction},before=clone(path),original=createMotionPathSampler(from,to,path),cut=original(u),halves=splitPreservedMotionPath(from,to,path,u);
  for(const [i,half] of halves.entries()){const sample=createMotionPathSampler(i?cut:from,i?to:cut,half);for(let j=1;j<20;j++){
   const t=j/20,a=sample(t),b=original(i?u+(1-u)*t:u*t);
   expect(a.x).toBeCloseTo(b.x,10);expect(a.y).toBeCloseTo(b.y,10);
   expect(a.tangentAngle!+cut.tangentAngle!*(i?1-t:t)).toBeCloseTo(b.tangentAngle!,10);
  }}expect(path).toEqual(before);
 }
});

it('retains lifted branches across winding restrictions and rejects invalid original corrections',()=>{
 for(const reflection of [-1,1])for(const u of [.25,.5,.75]){
  const from={x:0,y:0},to={x:20,y:100*reflection},path={startX:280,startY:10*reflection,endX:-280,endY:-10*reflection,tangent:true,headingOffset:360,headingOffsetEnd:400};
  const original=createMotionPathSampler(from,to,path),cut=original(u),halves=splitPreservedMotionPath(from,to,path,u);
  for(const [i,half] of halves.entries()){const sample=createMotionPathSampler(i?cut:from,i?to:cut,half);for(let j=1;j<100;j++){const t=j/100;expect(sample(t).tangentAngle!+cut.tangentAngle!*(i?1-t:t)).toBeCloseTo(original(i?u+(1-u)*t:u*t).tangentAngle!,9);}}
 }
 const path={startX:30,startY:20,endX:-30,endY:20,tangent:true,headingOffset:NaN};expect(()=>splitPreservedMotionPath({x:0,y:0},{x:100,y:0},path,.5)).toThrow(/correction/);
});
