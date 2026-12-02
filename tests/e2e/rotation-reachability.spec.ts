import {test,expect} from '@playwright/test';
import {newProject,type Project,type Vector} from '../../packages/document/src';
import {createBasicMotionSpan,promoteSampledMotionFrame} from '../../packages/animation/src/motion-spans';
import {rotateRememberedEndpoint} from '../../packages/animation/src/motion-junction';
import {captureRememberedGroupAuthoringFrame} from '../../packages/animation/src/group-motion-owner';
import {sampledRotationHandle,sampledGroupRotationHandle,rotationLocal,type RotationView} from '../../apps/editor/src/sampled-rotation-handle';

for(const group of [false,true])for(const mode of ['left','right','top','bottom','css','cancel','source']as const)
test('off-view sampled rotation remains reachable '+(('root'))+' '+(group?'group':'single')+' '+mode,async({page})=>{
 const p=newProject();p.width=200;p.height=100;p.duration=12;const layer=p.layers[0];layer.id='root';layer.drawingMode='object';
 const px=mode==='right'?2000:mode==='top'||mode==='bottom'?100:-2000,py=mode==='top'?-2000:mode==='bottom'?2000:20;
 const ink=(id:string,x:number,y:number):Vector=>({id,kind:'rectangle',x,y,width:12,height:12,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[],pivot:{x:px-x,y:py-y},...(group?{groups:['outer']}:{})});
 const shapes=[ink('a',0,10),ink('b',40,40)];layer.keys=[{frame:0,shapes},{frame:8,shapes:shapes.map(s=>({...structuredClone(s),x:s.x+80}))},{frame:10,shapes:[]}];
 createBasicMotionSpan(p,['root'],0,8,'linear',{affine:true},undefined,group?{direction:'shortest',turns:0,rigidGroups:true,axisGroupScale:true,savedGroupPivots:true}:undefined);layer.keys[8].shapes.forEach(s=>s.x+=80);

 await page.addInitScript(project=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null})),p);const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
 const read=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project),before=await read();
 {await page.getByLabel('Timeline frames').click({position:{x:81,y:40}});await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Show sampled motion on stage',exact:true}).click();await page.getByRole('combobox',{name:'Zoom',exact:true}).selectOption('1');if(group)await page.getByLabel('Select complete sampled stage groups').check();}
 const canvas=page.getByLabel(('Drawing stage'),{exact:true}),choice=page.getByLabel(('Sampled stage artwork'),{exact:true}),angle=page.getByLabel(('Sampled stage rotation'),{exact:true});
 await choice.selectOption(JSON.stringify([('root'),'a']));await angle.fill('');await page.getByLabel((group?'Rotate sampled group with handle':'Rotate sampled pose with handle'),{exact:true}).check();if(group)await angle.fill('');
 if(mode==='css')await canvas.evaluate(el=>{(el as HTMLElement).style.width='420px';(el as HTMLElement).style.height='240px';});await canvas.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
 const geometry=await canvas.evaluate(el=>{const c=el as HTMLCanvasElement,r=c.getBoundingClientRect(),w=c.width/devicePixelRatio,h=c.height/devicePixelRatio;return {left:r.left,top:r.top,view:{origin:({x:(w-200)/2,y:(h-100)/2}),zoom:(1),width:(w),height:(h),cssWidth:r.width,cssHeight:r.height}};});
 let members:Vector[];
 {const cap=captureRememberedGroupAuthoringFrame(()=>({project:before,revision:0,frame:4}));members=cap.scene[0].key.shapes;cap.dispose();}
 const view=geometry.view as RotationView,h=group?sampledGroupRotationHandle(members,view):sampledRotationHandle(members[0],view);
 expect(h.pivot).toEqual({x:px+80,y:py});expect(h.knob.x).toBeGreaterThanOrEqual(6);expect(h.knob.x).toBeLessThanOrEqual(view.cssWidth-6);expect(h.knob.y).toBeGreaterThanOrEqual(6);expect(h.knob.y).toBeLessThanOrEqual(view.cssHeight-6);
 await canvas.evaluate(el=>{for(const type of ['pointerdown','pointermove'])el.addEventListener(type,e=>{const p=e as PointerEvent;(el as HTMLElement).dataset[type]=JSON.stringify({x:p.clientX,y:p.clientY,id:p.pointerId});});});
 await page.mouse.move(geometry.left+h.knob.x,geometry.top+h.knob.y);await page.mouse.down();await expect(choice).toBeDisabled();expect(await read()).toEqual(before);await page.mouse.up();if(group)await expect(angle).toHaveValue('');
 await page.mouse.move(geometry.left+h.knob.x,geometry.top+h.knob.y);await page.mouse.down();
 const start=JSON.parse((await canvas.getAttribute('data-pointerdown'))!)as{x:number;y:number;id:number},local=rotationLocal({x:start.x-geometry.left,y:start.y-geometry.top},view),r=(mode==='right'?-1:1)*Math.PI/180,c=Math.cos(r),n=Math.sin(r),end={x:h.pivot.x+c*(local.x-h.pivot.x)-n*(local.y-h.pivot.y),y:h.pivot.y+n*(local.x-h.pivot.x)+c*(local.y-h.pivot.y)};
 await page.mouse.move(geometry.left+(end.x*view.zoom+view.origin.x)*view.cssWidth/view.width,geometry.top+(end.y*view.zoom+view.origin.y)*view.cssHeight/view.height);
 await expect(choice).toBeDisabled();const delivered=JSON.parse((await canvas.getAttribute('data-pointermove'))!)as{x:number;y:number},finish=rotationLocal({x:delivered.x-geometry.left,y:delivered.y-geometry.top},view);let delta=Math.atan2(finish.y-h.pivot.y,finish.x-h.pivot.x)-Math.atan2(local.y-h.pivot.y,local.x-h.pivot.x);while(delta>Math.PI)delta-=2*Math.PI;while(delta< -Math.PI)delta+=2*Math.PI;const degrees=delta*180/Math.PI;expect(Math.abs(degrees)).toBeGreaterThan(.8);expect(Math.abs(degrees)).toBeLessThan(1.2);expect(await read()).toEqual(before);
 if(mode==='source'){
  await page.getByRole('button',{name:'Add layer',exact:true}).evaluate(el=>(el as HTMLButtonElement).click());await page.mouse.up();
  await page.getByRole('button',{name:'Return to authored stage',exact:true}).click();
  const changed=await read();expect(changed.layers).toHaveLength(before.layers.length+1);expect(changed.layers[0]).toEqual(before.layers[0]);expect(changed.symbols).toEqual(before.symbols);await page.getByLabel('Drawing stage',{exact:true}).focus();await page.keyboard.press('Control+z');expect(await read()).toEqual(before);expect(errors).toEqual([]);return;
 }
 if(mode==='cancel'){await page.keyboard.press('Escape');await page.mouse.up();if(group)if(group)await expect(angle).toHaveValue('');expect(await read()).toEqual(before);expect(await read()).toEqual(before);expect(errors).toEqual([]);return;}
 await page.mouse.up();
 await expect(page.getByRole('region',{name:'Sampled motion stage'})).toBeHidden();
 const result=await read(),authored=((result.layers[0].keys[4]))!.shapes.find(s=>s.id==='a')!.rotation;expect(authored).toBeCloseTo(degrees,10);{let wanted:Project;if(group){const cap=captureRememberedGroupAuthoringFrame(()=>({project:before,revision:0,frame:4}));try{wanted=cap.prepareGroupPromotion('root','a',undefined,authored);}finally{cap.dispose();}}else{wanted=structuredClone(before);promoteSampledMotionFrame(wanted,['root'],0,8,4);rotateRememberedEndpoint(wanted,4,[{layerId:'root',shapeIds:['a']}],authored);}expect(result.layers[0].keys).toEqual(wanted.layers[0].keys);}
 await page.getByLabel('Drawing stage',{exact:true}).focus();await page.keyboard.press('Control+z');expect(await read()).toEqual(before);await page.keyboard.press('Control+Shift+z');expect(await read()).toEqual(result);expect(errors).toEqual([]);
});
