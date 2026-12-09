import { test, expect } from '@playwright/test';
import { newProject, newLayer, type Project } from '../../packages/document/src';

for (const command of ['Shift+F5','menu'] as const) test(`${command} removes held tail frames and F5 extends only the selected layer`, async ({page}) => {
  const p=newProject();p.duration=10;
  const target=newLayer('Target');p.layers.push(target);
  target.keys[0].shapes=[{id:'art',kind:'rectangle',x:0,y:0,width:30,height:30,rotation:0,fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[]}];
  await page.addInitScript(p=>{
    if(!sessionStorage.getItem('layer-end-fixture')) {
      sessionStorage.setItem('layer-end-fixture','1');
      localStorage.setItem('splash-recovery-v1',JSON.stringify({project:p,folder:null,manifest:null}));
    }
  },p);
  await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  await expect(page.locator('[data-project-recovery]')).toHaveCount(0);
  const timeline=page.getByLabel('Timeline frames',{exact:true});
  const read=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  const point=async(frame:number,row=0)=>{const box=(await timeline.boundingBox())!;return {x:box.x+frame*18+9,y:box.y+39+row*28};};
  const select=async(start:number,end=start)=>{const a=await point(start),b=await point(end);await page.mouse.move(a.x,a.y);await page.mouse.down();await page.mouse.move(b.x,b.y,{steps:3});await page.mouse.up();};
  await select(7,9);
  if(command==='Shift+F5')await timeline.press(command);
  else {const at=await point(8);await page.mouse.click(at.x,at.y,{button:'right'});await page.getByRole('menuitem',{name:'Delete frames',exact:true}).click();}
  const removed=structuredClone(p);removed.layers[1].keys.push({frame:7,shapes:[],endOfLayer:true});
  await expect.poll(read).toEqual(removed);
  await select(5,6);await timeline.press('Shift+F5');
  removed.layers[1].keys[1].frame=5;
  await expect.poll(read).toEqual(removed);
  // The removed cells use the outside-timeline appearance, not a blank-key span.
  const colors=await timeline.evaluate((canvas:HTMLCanvasElement)=>{
    const ctx=canvas.getContext('2d')!;
    const pixel=(frame:number,row:number)=>Array.from(ctx.getImageData((frame*18+2)*devicePixelRatio,(27+row*28)*devicePixelRatio,1,1).data);
    return [pixel(8,0),pixel(20,0),pixel(8,1)];
  });
  expect(colors[0]).toEqual(colors[1]);expect(colors[0]).not.toEqual(colors[2]);
  await timeline.press('Control+z');await expect.poll(read).toEqual({...removed,layers:[removed.layers[0],{...removed.layers[1],keys:[target.keys[0],{frame:7,shapes:[],endOfLayer:true}]}]});
  await timeline.press('Control+Shift+z');await expect.poll(read).toEqual(removed);
  await select(4);await timeline.press('F5');
  const grown=structuredClone(removed);grown.layers[1].keys[1].frame=6;
  await expect.poll(read).toEqual(grown);
  await select(12);await timeline.press('F5');
  const extended=structuredClone(grown);extended.duration=13;extended.layers[1].keys.pop();extended.layers[0].keys.push({frame:10,shapes:[],endOfLayer:true});
  await expect.poll(read).toEqual(extended);
  await timeline.press('Control+z');await expect.poll(read).toEqual(grown);
  await timeline.press('Control+Shift+z');await expect.poll(read).toEqual(extended);
  await page.reload();await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  await expect.poll(read).toEqual(extended);
});
