import {expect,it} from 'vitest';
import {newProject,migrateProject,type Vector} from '../packages/document/src';
import {createBasicMotionSpan,refreshBasicMotionSpan} from '../packages/animation/src/motion-spans';
import { subdividePreservedMotionSpan } from '../packages/animation/src/motion-subdivide';
function fixture(){const p=newProject();p.duration=20;const shape:Vector={id:'art',kind:'rectangle',x:0,y:0,width:10,height:10,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]};p.layers[0].keys=[{frame:0,shapes:[shape]},{frame:16,shapes:[{...shape,x:64}]}];return p;}
it('subdivides all requested tracks and retains exact artwork through reopen and refresh',()=>{
 const p=fixture();const second=structuredClone(p.layers[0]);second.id='second';p.layers.push(second);const ids=p.layers.map(l=>l.id);
 createBasicMotionSpan(p,ids,0,16,'linear',undefined,{startX:0,startY:0,endX:0,endY:0,curvedWaypoints:true,waypoints:[{x:32,y:32}]});
 const before=structuredClone(p),cuts=[4,8,12],oldKeys=p.layers.map(l=>l.keys);subdividePreservedMotionSpan(p,ids,0,16,cuts);
 p.layers.forEach((layer,i)=>{expect(layer.keys).toEqual(before.layers[i].keys);expect(layer.keys).not.toBe(oldKeys[i]);expect(layer.motionSpans!.map(s=>[s.start,s.end])).toEqual([[0,4],[4,8],[8,12],[12,16]]);});expect(cuts).toEqual([4,8,12]);
 const loaded=migrateProject(JSON.parse(JSON.stringify(p)));for(const [start,end] of [[0,4],[4,8],[8,12],[12,16]])refreshBasicMotionSpan(loaded,ids,start,end);
 loaded.layers.forEach((layer,i)=>layer.keys.forEach((key,j)=>{expect(key.shapes[0].x).toBeCloseTo(before.layers[i].keys[j].shapes[0].x,11);expect(key.shapes[0].y).toBeCloseTo(before.layers[i].keys[j].shapes[0].y,11);}));expect(p.duration).toBe(20);oldKeys[0][0].shapes[0].x=999;expect(p.layers[0].keys[0].shapes[0].x).toBe(0);
});
it('rejects a later over-budget split without publishing an earlier successful cut',()=>{
 const p=fixture();p.duration=2049;p.layers[0].keys[1].frame=2048;const ids=[p.layers[0].id];
 createBasicMotionSpan(p,ids,0,2048,'linear',undefined,{startX:0,startY:0,endX:0,endY:0,curvedWaypoints:true,waypoints:[{x:16,y:16},{x:32,y:32},{x:48,y:16}]});
 const before=structuredClone(p),keys=p.layers[0].keys;
 expect(()=>subdividePreservedMotionSpan(p,ids,0,2048,[2,1024])).toThrow(/subdivision budget/);expect(p).toEqual(before);expect(p.layers[0].keys).toBe(keys);
});
it('rejects invalid cuts and original invalid geometry without writing any tracks',()=>{
 const p=fixture();createBasicMotionSpan(p,[p.layers[0].id],0,16,'linear');const before=structuredClone(p);
 for(const cuts of [[],[1],[4,4],[8,4],[4,15],[NaN],[4,Infinity]]){expect(()=>subdividePreservedMotionSpan(p,[p.layers[0].id],0,16,cuts)).toThrow();expect(p).toEqual(before);}
 const second=structuredClone(p.layers[0]);second.id='second';second.keys.at(-1)!.shapes[0].x=Infinity;p.layers.push(second);const invalid=structuredClone(p);expect(()=>subdividePreservedMotionSpan(p,p.layers.map(l=>l.id),0,16,[4,8,12])).toThrow();expect(p).toEqual(invalid);
});
