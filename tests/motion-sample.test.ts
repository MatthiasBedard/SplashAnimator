import {expect,it} from 'vitest';
import {clone,newProject,type Vector} from '../packages/document/src';
import {sampleMotionFrame,createMotionFrameSampler,type MotionFrameRecipe} from '../packages/animation/src/motion-frames';
import {symbolInstance} from '../packages/geometry/src/symbols';
function fixture(){const p=newProject();p.duration=10;const a:Vector={id:'a',kind:'rectangle',x:0,y:0,width:20,height:20,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:1,points:[]};p.layers[0].keys=[{frame:0,shapes:[a]},{frame:8,shapes:[{...clone(a),x:80,y:40,rotation:60}]}];return p;}
it('preserves source and target contour ordering with aligned node matching',()=>{
 const p=fixture();for(const key of p.layers[0].keys){const shape=key.shapes[0];shape.kind='polygon';shape.contours=[[{x:0,y:0},{x:20,y:0},{x:0,y:20}]];}
 const recipe:MotionFrameRecipe={start:0,end:8,ease:'linear',options:{nodes:true},correspondence:{source:{start:1,reverse:true},start:2,reverse:true,nodes:true}};
 const endpoint=sampleMotionFrame(p,p.layers[0].id,recipe,0);expect(endpoint).toEqual(p.layers[0].keys[0].shapes);endpoint[0].contours![0][0].x=999;expect(p.layers[0].keys[0].shapes[0].contours![0][0].x).toBe(0);
});
it('evaluates one pose in a long span without adopting edited interior keys',()=>{
 const p=fixture();p.duration=10000;p.layers[0].keys[1].frame=9999;p.layers[0].keys.splice(1,0,{frame:5000,shapes:[{...clone(p.layers[0].keys[0].shapes[0]),x:999}]});const before=clone(p),recipe:MotionFrameRecipe={start:0,end:9999,ease:'linear'};
 const sample=sampleMotionFrame(p,p.layers[0].id,recipe,5000);expect(sample[0].x).toBe(80*(5000/9999));expect(p).toEqual(before);sample[0].x=123;expect(sampleMotionFrame(p,p.layers[0].id,recipe,5000)[0].x).not.toBe(123);
});
it('rejects invalid originals and ranges without mutation even at authored endpoints',()=>{
 for(const mode of ['nan','locked','missing','source','duplicate']){const p=fixture(),recipe:MotionFrameRecipe={start:0,end:8,ease:'linear'};
  if(mode==='nan')p.layers[0].keys[1].shapes[0].x=NaN;if(mode==='locked')p.layers[0].locked=true;if(mode==='missing')p.layers[0].keys.pop();if(mode==='duplicate')p.layers[0].keys.push(p.layers[0].keys[0]);if(mode==='source')recipe.correspondence={source:{start:1}};
  const before=structuredClone(p);expect(()=>sampleMotionFrame(p,p.layers[0].id,recipe,0)).toThrow();expect(p).toEqual(before);
 }
 const p=fixture();for(const frame of [-1,0.5,9,NaN])expect(()=>sampleMotionFrame(p,p.layers[0].id,{start:0,end:8,ease:'linear'},frame)).toThrow();
});

it('captures reusable recipe preparation independently of sources and returned poses',()=>{
 const p=fixture(),id=p.layers[0].id,recipe:MotionFrameRecipe={start:0,end:8,ease:'in',path:{startX:30,startY:0,endX:-30,endY:0,tangent:true,headingOffset:20,headingOffsetEnd:-10}};
 const expected=Array.from({length:9},(_,frame)=>sampleMotionFrame(p,id,recipe,frame));
 const plan=createMotionFrameSampler(p,id,recipe);
 recipe.path!.headingOffset=999;recipe.ease='out';p.layers[0].keys[1].shapes[0].x=1234;p.duration=1;p.layers=[];
 for(const frame of [8,4,0,7,1,4]){const result=plan.sample(frame);expect(result).toEqual(expected[frame]);result[0].x=999;}
 expect(()=>plan.sample(NaN)).toThrow();expect(plan.sample(4)).toEqual(expected[4]);
 plan.dispose();plan.dispose();expect(()=>plan.sample(4)).toThrow(/disposed/);
});
it('captures symbol clock metadata and rejects invalid originals during preparation',()=>{
 const p=fixture(),definition={id:'graphic',name:'Graphic',width:20,height:20,shapes:clone(p.layers[0].keys[0].shapes),timeline:{duration:3,keys:[]}};p.symbols=[definition];
 const a=symbolInstance(definition,0,0),b=clone(a);b.x=80;p.layers[0].keys=[{frame:0,shapes:[a]},{frame:8,shapes:[b]}];
 const plan=createMotionFrameSampler(p,p.layers[0].id,{start:0,end:8,ease:'linear'});definition.timeline.duration=1;a.symbolPlayback={mode:'single',firstFrame:0};
 expect(plan.sample(4)[0].symbolPlayback).toEqual({mode:'loop',firstFrame:1});plan.dispose();
 b.x=NaN;expect(()=>createMotionFrameSampler(p,p.layers[0].id,{start:0,end:8,ease:'linear'})).toThrow();
});
