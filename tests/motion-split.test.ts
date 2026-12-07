import { splitCubicMotionPath, splitPreservedMotionPath, createMotionPathSampler, motionPathPosition } from '../packages/animation/src/motion-path';
import { splitSimpleMotionEase } from '../packages/animation/src/motion-split';
import { motionProgress } from '../packages/animation/src/motion-frames';
import { expect, it } from 'vitest';


it('restricts simple easing trajectories at arbitrary fractions with independent polynomial samples', () => {
  for (const ease of ['linear', 'in', 'out', 'in-out'] as const)
    for (const fraction of ease === 'in-out' ? [0.5] : [0.2, 0.5, 0.8]) {
      const [left, right] = splitSimpleMotionEase(ease, fraction);
      const value = (t: number) => ease === 'linear' ? t : ease === 'in' ? t * t : ease === 'out' ? 2 * t - t * t : t < 0.5 ? 2 * t * t : 1 - 2 * (1 - t) ** 2;
      const at = value(fraction);
      for (let i = 0; i <= 100; i++) {
        const t = i / 100;
        expect(at * motionProgress(t, left)).toBeCloseTo(value(fraction * t), 13);
        expect(at + (1 - at) * motionProgress(t, right)).toBeCloseTo(value(fraction + (1 - fraction) * t), 13);
      }
    }
});

it('restricts custom cubic easing using independent parametric curve samples', () => {
  const ease = { kind: 'cubic' as const, x1: 0.15, y1: 0.05, x2: 0.7, y2: 0.9 };
  const cubic = (u: number, a: number, b: number) => 3*(1-u)**2*u*a + 3*(1-u)*u*u*b + u**3;
  for (const u of [0.2, 0.5, 0.8]) {
    const f = cubic(u,ease.x1,ease.x2), progress = cubic(u,ease.y1,ease.y2);
    const [left,right] = splitSimpleMotionEase(ease,f);
    for (let i=0;i<=100;i++) {
      const v=i/100, x=cubic(v,ease.x1,ease.x2), y=cubic(v,ease.y1,ease.y2);
      const actual = x<=f ? progress*motionProgress(x/f,left) : progress+(1-progress)*motionProgress((x-f)/(1-f),right);
      expect(actual).toBeCloseTo(y,13);
    }
  }
  expect(() => splitSimpleMotionEase({kind:'cubic',x1:1/3,x2:2/3,y1:1,y2:0},0.75)).toThrow(/representable/);
});

it('subdivides a cubic route at eased progress with dense independent Bernstein samples', () => {
  const from={x:10,y:20},to={x:90,y:55},path={startX:25,startY:-40,endX:-10,endY:70};
  const sample=(t:number)=>({x:(1-t)**3*10+3*(1-t)**2*t*35+3*(1-t)*t*t*80+t**3*90,
    y:(1-t)**3*20+3*(1-t)**2*t*(-20)+3*(1-t)*t*t*125+t**3*55});
  for(const u of [0.1,0.25,0.5,0.9]){
    const [left,right]=splitCubicMotionPath(from,to,path,u),middle=sample(u);
    for(let i=0;i<=100;i++){
      const t=i/100, a=motionPathPosition(from,middle,t,left), b=motionPathPosition(middle,to,t,right);
      expect(a.x).toBeCloseTo(sample(u*t).x,11); expect(a.y).toBeCloseTo(sample(u*t).y,11);
      expect(b.x).toBeCloseTo(sample(u+(1-u)*t).x,11); expect(b.y).toBeCloseTo(sample(u+(1-u)*t).y,11);
    }
  }
});

it('restricts distance waypoint routes inside segments and at exact corners',()=>{
  const path={startX:0,startY:0,endX:0,endY:0,distance:true,waypoints:[{x:30,y:0},{x:30,y:40}]};
  const from={x:10,y:20},to={x:70,y:60};
  const expected=(t:number)=>t<=0.3?{x:10+100*t,y:20}:t<=0.7?{x:40,y:20+100*(t-0.3)}:{x:40+100*(t-0.7),y:60};
  for(const fraction of [0.15,0.3,0.5,0.7,0.85]){
    const [left,right]=splitPreservedMotionPath(from,to,path,fraction),middle=expected(fraction);
    const a=createMotionPathSampler(from,middle,left),b=createMotionPathSampler(middle,to,right);
    for(let i=0;i<=100;i++){
      const t=i/100;
      expect(a(t).x).toBeCloseTo(expected(t*fraction).x,11);expect(a(t).y).toBeCloseTo(expected(t*fraction).y,11);
      expect(b(t).x).toBeCloseTo(expected(fraction+(1-fraction)*t).x,11);expect(b(t).y).toBeCloseTo(expected(fraction+(1-fraction)*t).y,11);
    }
  }
});

it('preserves equal-time straight and curved waypoint junctions including independent handles',()=>{
  for(const curved of [false,true])for(const custom of [false,true]){
    const path={startX:0,startY:0,endX:0,endY:0,waypoints:[{x:20,y:30},{x:50,y:-20},{x:60,y:40}],curvedWaypoints:curved,
      ...(curved&&custom?{waypointTangents:[{x:10,y:0},{x:5,y:10},{x:10,y:5},{x:10,y:-5},{x:5,y:5}],waypointIncoming:[{x:-5,y:20},{x:-10,y:3},{x:-7,y:-9}]}:{})};
    const from={x:10,y:20},to={x:90,y:20},sample=createMotionPathSampler(from,to,path);
    for(const fraction of [0.125,0.25,0.375,0.5,0.75,0.875]){
      const [left,right]=splitPreservedMotionPath(from,to,path,fraction),middle=sample(fraction);
      const a=createMotionPathSampler(from,middle,left),b=createMotionPathSampler(middle,to,right);
      for(let i=0;i<=100;i++)for(const field of ['x','y'] as const){
        const t=i/100;
        expect(a(t)[field]).toBeCloseTo(sample(t*fraction)[field],11);
        expect(b(t)[field]).toBeCloseTo(sample(fraction+(1-fraction)*t)[field],11);
      }
    }
  }
});
