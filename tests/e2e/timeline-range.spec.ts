
import { test, expect, type Page } from '@playwright/test';
import { newProject, newLayer, type Project, type Vector, type Point } from '../../packages/document/src';
const openPropertyGroups = (page: import('@playwright/test').Page) =>
  page.evaluate(() => {
    // Frame Range keeps its less common tools in collapsed sections.
    const titles = ['Advanced', 'Multi-frame editing', 'Numeric transform', 'Bake motion in-betweens', 'Node matching', 'Gradient matching', 'Validation'];
    for (const d of document.querySelectorAll<HTMLDetailsElement>('details.prop-group'))
      if (titles.includes(d.querySelector('summary')?.textContent?.trim() ?? '')) d.open = true;
  });
// Layer organization lives in the layer context menu (right-click the current layer).
const layerAction = async (page: Page, name: string) => {
  await page.locator('.layer-row.current').first().click({ button: 'right' });
  await page.getByRole('menu', { name: 'Editing actions' }).getByRole('menuitem', { name, exact: true }).click();
};
test('move range anchors keeps attached fill and stroke junctions together across held exposures', async ({page}) => {
  const p = newProject(), merge = p.layers[0], objects = newLayer('Objects');
  p.duration = 32;
  merge.drawingMode = 'merge'; objects.drawingMode = 'object'; p.layers.push(objects);
  const edge: Vector = {id:'path',kind:'bezier',x:400,y:240,width:80,height:10,rotation:0,
    points:[],nodes:[{x:0,y:0,out:{x:12,y:8}},{x:40,y:10,in:{x:25,y:14}},{x:80,y:0}],
    drawingMode:'merge',fill:'#000000',fillEnabled:false,stroke:'#000000',strokeWidth:2};
  const boundary=[...structuredClone(edge.nodes!),{x:80,y:80},{x:0,y:80}];
  const fill:Vector={...edge,id:'fill',kind:'polygon',closed:true,fillRule:'evenodd',fill:'#ff0000',fillEnabled:true,
    strokeWidth:0,height:80,contours:[boundary]};
  delete fill.nodes;
  const branch:Vector={...edge,id:'branch',height:60,width:0,nodes:[{x:0,y:0},{x:0,y:60}]};
  const object:Vector={...edge,drawingMode:'object',x:510,transform:[0.5,0,0,1]};
  merge.keys=Array.from({length:16},(_,i)=>({frame:i*2,shapes:structuredClone([fill,branch,edge])}));
  objects.keys=Array.from({length:32},(_,frame)=>({frame,shapes:structuredClone([object])}));
  objects.keys[23].shapes[0].nodes!.pop();
  await page.addInitScript(project=>{if(!localStorage.getItem('splash-recovery-v1'))localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null}));},p);
  await page.goto('/');
  const recover=()=>page.getByRole('button',{name:'Recover changes',exact:true}).click();
  await recover();
  await page.getByRole('combobox',{name:'Zoom',exact:true}).selectOption('1');
  const grid=(await page.getByLabel('Timeline frames').boundingBox())!;
  await page.mouse.click(grid.x+18+9,grid.y+40);
  await page.keyboard.down('Shift'); await page.mouse.click(grid.x+23*18+9,grid.y+40); await page.keyboard.up('Shift');
  await openPropertyGroups(page);
  await page.getByText('Multi-layer frame edits',{exact:true}).click();
  await openPropertyGroups(page);
  await page.getByRole('button',{name:'Select all timeline layers'}).click();
  await openPropertyGroups(page);
  await page.getByLabel('Move multiple frames',{exact:true}).check();
  await openPropertyGroups(page);
  await page.getByLabel('Pick multi-frame objects',{exact:true}).check();
  await openPropertyGroups(page);
  await page.getByLabel('Multi-frame selection gesture',{exact:true}).selectOption('box');
  const stage=page.getByLabel('Drawing stage',{exact:true}), box=(await stage.boundingBox())!;
  const pointer=(x:number,y:number,steps=1)=>page.mouse.move(box.x+box.width/2+x-p.width/2,box.y+box.height/2+y-p.height/2,{steps});
  await pointer(390,225); await page.mouse.down(); await pointer(565,255,20); await page.mouse.up();
  const picks=page.getByText('35 picked members',{exact:true});
  await expect(picks).toBeVisible();
  const read=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  await openPropertyGroups(page);
  const number=page.getByLabel('Multi-frame anchor number'), move=page.getByRole('button',{name:'Move multi-frame anchors',exact:true});
  await openPropertyGroups(page);
  await page.getByLabel('Multi-frame X offset',{exact:true}).fill('8'); await page.getByLabel('Multi-frame Y offset',{exact:true}).fill('-6');
  await number.fill('3'); await move.click();
  await expect(page.getByText(/Anchor 3 is missing on Objects, frame 24/)).toBeVisible();
  expect(await read()).toEqual(p);
  await number.fill('1');
  await page.evaluate(() => {
    const original = JSON.stringify;
    JSON.stringify = new Proxy(original,{apply(target,receiver,args) {
      const value = args[0];
      if (value?.project?.layers?.[0]?.keys[0]?.shapes[0]?.contours?.[0]?.[0]?.x === 8) {
        JSON.stringify = original;
        const field = document.querySelector<HTMLInputElement>('[aria-label="Multi-frame X offset"]')!;
        field.value = '12'; field.dispatchEvent(new Event('input',{bubbles:true}));
      }
      return Reflect.apply(target,receiver,args);
    }});
  });
  await move.click();
  await expect(page.getByText(/multi-frame artwork or anchor inputs changed/)).toBeVisible();
  expect(await read()).toEqual(p);
  await openPropertyGroups(page);
  await page.getByLabel('Multi-frame X offset',{exact:true}).fill('8');
  await move.click(); await expect(picks).toBeVisible();
  const expected=structuredClone(p);
  for(const key of expected.layers[0].keys.filter(k=>k.frame<24)) {
    for(const node of [key.shapes[0].contours![0][0],key.shapes[1].nodes![0],key.shapes[2].nodes![0]]) {
      node.x+=8; node.y-=6;
      if(node.out){node.out.x+=8;node.out.y-=6;}
    }
  }
  for(const key of expected.layers[1].keys.filter(k=>k.frame>=1&&k.frame<24)) {
    const n=key.shapes[0].nodes![0]; n.x+=16;n.y-=6;n.out!.x+=16;n.out!.y-=6;
  }
  expect(await read()).toEqual(expected);
  await stage.focus();await page.keyboard.press('Control+z');expect(await read()).toEqual(p);
  await page.keyboard.press('Control+Shift+z');expect(await read()).toEqual(expected);
  await page.reload();await recover();expect(await read()).toEqual(expected);
});
for (const operation of ['skew','pivot'] as const)
test('broad multi-frame '+operation+' retains merged curves and object artwork through a sustained drag', async ({page}) => {
  const p = newProject();
  p.duration = 32;
  const merge = p.layers[0], objects = newLayer('Objects');
  merge.drawingMode = 'merge';
  objects.drawingMode = 'object';
  p.layers.push(objects);
  const fill: Vector = {id:'ink',kind:'polygon',closed:true,x:400,y:220,width:100,height:100,rotation:0,
    fill:'#ff0000',stroke:'#000000',strokeWidth:0,points:[{x:0,y:0},{x:100,y:0},{x:100,y:100},{x:0,y:100}]};
  const curve: Vector = {...fill,id:'edge',kind:'bezier',closed:false,fillEnabled:false,strokeWidth:2,
    x:410,y:230,width:60,height:30,points:[],nodes:[{x:0,y:0,out:{x:18,y:25}},{x:60,y:30,in:{x:40,y:10}}]};
  const object: Vector = {...fill,id:'box',kind:'rectangle',x:520,y:240,width:40,height:40,points:[]};
  for (const layer of p.layers) layer.keys = Array.from({length:32},(_,frame)=>({frame,
    shapes:structuredClone(layer===merge?[fill,curve]:[object])}));
  if (operation === 'pivot') for (const key of objects.keys) key.shapes.push({...object,id:'outside',x:650});
  await page.addInitScript(project=>localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null})),p);
  await page.goto('/');
  await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  await page.getByRole('combobox',{name:'Zoom',exact:true}).selectOption('1');
  const grid = await page.getByLabel('Timeline frames').boundingBox();
  await page.mouse.click(grid!.x+9,grid!.y+40);
  await page.keyboard.down('Shift');
  await page.mouse.click(grid!.x+23*18+9,grid!.y+40);
  await page.keyboard.up('Shift');
  await openPropertyGroups(page);
  await page.getByText('Multi-layer frame edits',{exact:true}).click();
  await openPropertyGroups(page);
  await page.getByRole('button',{name:'Select all timeline layers'}).click();
  await openPropertyGroups(page);
  await page.getByLabel('Move multiple frames',{exact:true}).check();
  const stage=page.getByLabel('Drawing stage',{exact:true});
  const read=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  if (operation === 'pivot') {
    await openPropertyGroups(page);
    await page.getByLabel('Pick multi-frame objects',{exact:true}).check();
    await openPropertyGroups(page);
    await page.getByLabel('Multi-frame selection gesture',{exact:true}).selectOption('box');
    const pointer = async (x:number,y:number,steps=1) => {
      const box=(await stage.boundingBox())!;
      await page.mouse.move(box.x+box.width/2+x-p.width/2,box.y+box.height/2+y-p.height/2,{steps});
    };
    await pointer(390,210); await page.mouse.down(); await pointer(570,330,8); await page.mouse.up();
    const picks=page.getByText('72 picked members',{exact:true});
    await expect(picks).toBeVisible();
    await openPropertyGroups(page);
    await page.getByLabel('Multi-frame transform handles',{exact:true}).check();
    await openPropertyGroups(page);
    const pivotX=page.getByLabel('Multi-frame pivot X',{exact:true}),pivotY=page.getByLabel('Multi-frame pivot Y',{exact:true});
    const start={x:Number(await pivotX.inputValue()),y:Number(await pivotY.inputValue())};
    const dragPivot=async()=>{
      await pointer(start.x,start.y); await page.mouse.down(); await pointer(start.x+30,start.y+20,20);
    };
    await dragPivot(); await page.keyboard.press('Escape'); await page.mouse.up();
    expect(Number(await pivotX.inputValue())).toBe(start.x);
    expect(await read()).toEqual(p);
    await dragPivot(); await page.mouse.up();
    const pivot={x:Number(await pivotX.inputValue()),y:Number(await pivotY.inputValue())};
    expect(pivot.x).toBeCloseTo(start.x+30,0); expect(pivot.y).toBeCloseTo(start.y+20,0);
    await openPropertyGroups(page);
    await page.getByRole('button',{name:'Remember pivot',exact:true}).click();
    const remembered={...p,multiFramePivot:pivot};
    expect(await read()).toEqual(remembered); await expect(picks).toBeVisible();
    await openPropertyGroups(page);
    await page.getByRole('button',{name:'Forget saved pivot',exact:true}).click();
    expect(await read()).toEqual(p); await expect(picks).toBeVisible();
    await pivotX.fill(String(pivot.x)); await pivotY.fill(String(pivot.y));
    await openPropertyGroups(page);
    await page.getByRole('button',{name:'Remember pivot',exact:true}).click();
    await openPropertyGroups(page);
    await page.getByLabel('Multi-frame rotation',{exact:true}).fill('180');
    await openPropertyGroups(page);
    await page.getByRole('button',{name:'Transform multi-frame artwork',exact:true}).click();
    const rotated=await read();
    expect(rotated.multiFramePivot).toEqual(pivot);
    for (const [i,layer] of p.layers.entries()) for (const key of layer.keys) {
      const result=rotated.layers[i].keys[key.frame];
      expect(result.frame).toBe(key.frame);
      for (const [j,original] of key.shapes.entries()) {
        const moved=result.shapes[j];
        if(key.frame>=24 || original.id==='outside') expect(moved).toEqual(original);
        else {
          expect(moved.x).toBeCloseTo(2*pivot.x-original.x,8);
          expect(moved.y).toBeCloseTo(2*pivot.y-original.y,8);
          expect({...moved,x:original.x,y:original.y,transform:undefined}).toEqual({...original,transform:undefined});
        }
      }
    }
    await stage.focus(); await page.keyboard.press('Control+z'); expect(await read()).toEqual(remembered);
    await page.keyboard.press('Control+Shift+z'); expect(await read()).toEqual(rotated);
    return;
  }
  await openPropertyGroups(page);
  await page.getByLabel('Multi-frame transform handles',{exact:true}).check();
  const previewEdge=()=>stage.evaluate((c:HTMLCanvasElement) => {
    const scale=c.width/c.getBoundingClientRect().width;
    // Probe the shifted right edge outside opaque current-frame artwork.
    const data=c.getContext('2d')!.getImageData(c.width/2+(577-480)*scale,c.height/2+(248-270)*scale,9*scale,5*scale).data;
    for(let i=0;i<data.length;i+=4) if(data[i+2]>data[i]+40 && data[i+1]>data[i]+40) return true;
    return false;
  });
  const drag=async()=>{
    const box=(await stage.boundingBox())!;
    const x=box.x+box.width/2+480-p.width/2,y=box.y+box.height/2+220-p.height/2;
    await page.mouse.move(x,y); await page.mouse.down();
    await page.mouse.move(x+30,y+12,{steps:20});
  };
  expect(await previewEdge()).toBe(false);
  await drag();
  await expect.poll(previewEdge).toBe(true);
  expect(await read()).toEqual(p);
  await page.keyboard.press('Escape'); await page.mouse.up();
  expect(await read()).toEqual(p);
  await drag(); await page.mouse.up();
  const edited=await read();
  for (const [i,layer] of p.layers.entries()) {
    expect(edited.layers[i].keys.slice(24)).toEqual(layer.keys.slice(24));
    for (const key of layer.keys.slice(0,24)) {
      const after=edited.layers[i].keys[key.frame];
      expect(after.frame).toBe(key.frame);
      for (const [j,s] of key.shapes.entries()) {
        const moved=after.shapes[j];
        expect(moved.transform![2]).toBeCloseTo(-0.3,2);
        expect(moved.x).toBeCloseTo(s.x + (320-s.y)*0.3,1);
        expect({...moved,x:s.x,transform:undefined}).toEqual({...s,transform:undefined});
      }
    }
  }
  await stage.focus(); await page.keyboard.press('Control+z');
  expect(await read()).toEqual(p);
  await page.keyboard.press('Control+Shift+z');
  expect(await read()).toEqual(edited);
  // The translated merge roots fit the document limit; the later object track exceeds it.
  await openPropertyGroups(page);
  await page.getByLabel('Multi-frame X offset',{exact:true}).fill('9999520');
  await openPropertyGroups(page);
  await page.getByRole('button',{name:'Move multi-frame artwork',exact:true}).click();
  expect(await read()).toEqual(edited);
  await stage.focus(); await page.keyboard.press('Control+z');
  expect(await read()).toEqual(p);
});
test('timeline Shift ranges duplicate and remove exposures with undo and key navigation', async ({
  page,
}) => {
  const p = newProject();
  p.duration = 12;
  p.layers[0].keys = [
    { frame: 0, shapes: [] },
    { frame: 3, shapes: [] },
    { frame: 7, shapes: [] },
  ];
  await page.addInitScript(
    (p) =>
      localStorage.setItem(
        'splash-recovery-v1',
        JSON.stringify({ project: p, folder: null, manifest: null }),
      ),
    p,
  );
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes' }).click();
  const timeline = page.getByLabel('Timeline frames'),
    b = (await timeline.boundingBox())!;
  const read = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  await page.mouse.click(b.x + 18 + 9, b.y + 40);
  await page.keyboard.down('Shift');
  await page.mouse.click(b.x + 4 * 18 + 9, b.y + 40);
  await page.keyboard.up('Shift');
  await expect(page.getByText('Frames 2–5 · 4 selected', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Duplicate frame range', exact: true }).click();
  const dup = await read();
  expect(dup.duration).toBe(16);
  expect(dup.layers[0].keys.map((k) => k.frame)).toEqual([0, 3, 5, 7, 9, 11]);
  await page.getByLabel('Drawing stage').focus();
  await page.keyboard.press('Control+z');
  expect(await read()).toEqual(p);
  await page.keyboard.press('Control+Shift+z');
  expect(await read()).toEqual(dup);
  await page.mouse.click(b.x + 18 + 9, b.y + 40);
  await page.keyboard.down('Shift');
  await page.mouse.click(b.x + 4 * 18 + 9, b.y + 40);
  await page.keyboard.up('Shift');
  await expect(page.getByText('Frames 2–5 · 4 selected', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Remove layer frames', exact: true }).click();
  expect((await read()).duration).toBe(dup.duration - 4);
  await page.getByLabel('Drawing stage').focus();
  await page.keyboard.press('Control+z');
  expect(await read()).toEqual(dup);
  await page.mouse.click(b.x + 4 * 18 + 9, b.y + 40);
  await timeline.press('Control+ArrowLeft');
  await expect(page.locator('.frame-readout')).toContainText('Frame 4');
  await timeline.press('Control+ArrowRight');
  await expect(page.locator('.frame-readout')).toContainText('Frame 6');
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('frame copy cut paste and dragging preserve recovery until commit and cancel with Escape', async ({
  page,
}) => {
  const p = newProject();
  p.duration = 15;
  p.layers[0].keys = [
    {
      frame: 0,
      shapes: [
        {
          id: 'a',
          kind: 'rectangle',
          x: 20,
          y: 20,
          width: 50,
          height: 50,
          rotation: 0,
          fill: '#ff0000',
          stroke: '#000000',
          strokeWidth: 0,
          points: [],
        },
      ],
    },
    { frame: 2, shapes: [] },
    { frame: 10, shapes: [] },
  ];
  await page.addInitScript(
    (p) =>
      localStorage.setItem(
        'splash-recovery-v1',
        JSON.stringify({ project: p, folder: null, manifest: null }),
      ),
    p,
  );
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes' }).click();
  const b = (await page.getByLabel('Timeline frames').boundingBox())!;
  const cell = (n: number) => ({ x: b.x + n * 18 + 9, y: b.y + 40 });
  const click = async (n: number) => {
    const c = cell(n);
    await page.mouse.click(c.x, c.y);
  };
  const read = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  await click(0);
  await page.keyboard.down('Shift');
  await click(1);
  await page.keyboard.up('Shift');
  await page.getByRole('button', { name: 'Copy frames', exact: true }).click();
  expect(await read()).toEqual(p);
  await page.getByRole('button', { name: 'Cut frames', exact: true }).click();
  expect((await read()).layers[0].keys[0].shapes).toEqual([]);
  await page.getByLabel('Drawing stage').focus();
  await page.keyboard.press('Control+z');
  expect(await read()).toEqual(p);
  await click(4);
  await page.getByRole('button', { name: 'Paste frames', exact: true }).click();
  const pasted = await read();
  expect(pasted.duration).toBe(17);
  expect(pasted.layers[0].keys.find((k) => k.frame === 4)!.shapes).toEqual(
    p.layers[0].keys[0].shapes,
  );
  await page.getByLabel('Drawing stage').focus();
  await page.keyboard.press('Control+z');
  expect(await read()).toEqual(p);
  await click(0);
  await page.keyboard.down('Shift');
  await click(1);
  await page.keyboard.up('Shift');
  await openPropertyGroups(page);
  await page.getByLabel('Drag selected frames', { exact: true }).check();
  const a = cell(0),
    d = cell(5);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(d.x, d.y);
  await expect(page.getByText('Move to frames 6–7', { exact: true })).toBeVisible();
  expect(await read()).toEqual(p);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  expect(await read()).toEqual(p);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(d.x, d.y);
  await page.mouse.up();
  const moved = await read();
  expect(moved.layers[0].keys[0].shapes).toEqual([]);
  expect(moved.layers[0].keys.find((k) => k.frame === 5)!.shapes).toEqual(
    p.layers[0].keys[0].shapes,
  );
  await page.getByLabel('Drawing stage').focus();
  await page.keyboard.press('Control+z');
  expect(await read()).toEqual(p);
  await page.keyboard.press('Control+Shift+z');
  expect(await read()).toEqual(moved);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('edge dragging scrolls without pointer motion and stops on Escape', async ({ page }) => {
  const p = newProject();
  p.duration = 300;
  await page.addInitScript(
    (p) =>
      localStorage.setItem(
        'splash-recovery-v1',
        JSON.stringify({ project: p, folder: null, manifest: null }),
      ),
    p,
  );
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes' }).click();
  const b = (await page.getByLabel('Timeline frames').boundingBox())!;
  await page.mouse.click(b.x + 9, b.y + 40);
  await openPropertyGroups(page);
  await page.getByLabel('Drag selected frames', { exact: true }).check();
  await page.mouse.move(b.x + 9, b.y + 40);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width - 4, b.y + 40);
  const scroll = page.getByLabel('Timeline scroll');
  await expect.poll(async () => await scroll.evaluate(el => el.scrollLeft)).toBeGreaterThan(0);
  const first = await scroll.evaluate(el => el.scrollLeft);
  await expect.poll(async () => await scroll.evaluate(el => el.scrollLeft)).toBeGreaterThan(first);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  const stopped = await scroll.evaluate(el => el.scrollLeft);
  await page.waitForTimeout(250);
  expect(await scroll.evaluate(el => el.scrollLeft)).toBe(stopped);
  expect(
    await page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project),
  ).toEqual(p);
});
test('layer organization duplicates, reorders, scopes visibility and locking with undo', async ({
  page,
}) => {
  await page.goto('/');
  const b = (await page.getByLabel('Timeline frames').boundingBox())!;
  await page.mouse.click(b.x + 9, b.y + 40);
  const read = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  await layerAction(page, 'Duplicate layer');
  const duplicated = await read(),
    copy = duplicated.layers[1].id;
  expect(duplicated.layers).toHaveLength(2);
  expect(duplicated.layers[1].name).toContain('copy');
  await layerAction(page, 'Send layer to back');
  expect((await read()).layers[0].id).toBe(copy);
  await layerAction(page, 'Show only this layer');
  expect((await read()).layers.filter((l) => l.visible).map((l) => l.id)).toEqual([copy]);
  await layerAction(page, 'Lock other layers');
  expect((await read()).layers.filter((l) => l.locked)).toHaveLength(1);
  await layerAction(page, 'Show all layers');
  await layerAction(page, 'Unlock all layers');
  expect((await read()).layers.every((l) => l.visible && !l.locked)).toBe(true);
  await page.getByLabel('Drawing stage').focus();
  for (let i = 0; i < 5; i++) await page.keyboard.press('Control+z');
  expect(await read()).toEqual(duplicated);
  await page.keyboard.press('Control+z');
  expect((await read()).layers).toHaveLength(1);
  await page.keyboard.press('Control+Shift+z');
  expect(await read()).toEqual(duplicated);
});

test('layer folders nest, collapse rows, retain artwork and remove with undo', async ({ page }) => {
  await page.goto('/');
  const b = (await page.getByLabel('Timeline frames').boundingBox())!;
  await page.mouse.click(b.x + 9, b.y + 40);
  await expect(page.getByText('Layer folders', { exact: true })).toHaveCount(0);
  const read = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  const folderAction = async (folder: string, action: string) => {
    await page.getByRole('group', { name: 'Folder row ' + folder, exact: true }).click({ button: 'right' });
    await page.getByRole('menuitem', { name: action, exact: true }).click();
  };
  await page.getByRole('button', { name: 'Add new folder', exact: true }).click();
  await page.getByLabel('Folder name', { exact: true }).fill('Characters');
  await page.getByRole('button', { name: 'Create folder', exact: true }).click();
  const root = (await read()).folders![0].id;
  await folderAction('Characters', 'Add subfolder…');
  await expect(page.getByLabel('Folder parent')).toHaveValue(root);
  await page.getByLabel('Folder name', { exact: true }).fill('Hero');
  await page.getByRole('button', { name: 'Create folder', exact: true }).click();
  const child = (await read()).folders![1].id;
  const row = page.getByRole('group', { name: 'Layer row Layer 1', exact: true });
  await row.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Move layer to folder', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Characters / Hero', exact: true }).click();
  const assigned = await read();
  expect(assigned.layers[0].folderId).toBe(child);
  await expect(row.locator('.layer-name span')).toHaveText('Layer 1');
  await expect(row.locator('.folder-guides')).toHaveCSS('width', '20px');
  await expect(page.getByRole('group', { name: 'Folder row Hero', exact: true }).locator('.folder-guides')).toHaveCSS('width', '10px');
  const toggle = page.getByRole('button', { name: 'Toggle folder Characters', exact: true });
  await toggle.click();
  await expect(row).toHaveCount(0);
  expect(await read()).toEqual(assigned);
  await toggle.click();
  await expect(row).toBeVisible();
  await folderAction('Characters', 'Lock folder layers');
  expect((await read()).layers[0].locked).toBe(true);
  await folderAction('Characters', 'Unlock folder layers');
  expect(await read()).toEqual(assigned);
  await folderAction('Characters', 'Folder properties…');
  await page.getByLabel('Folder name', { exact: true }).fill('Cast');
  await page.getByRole('button', { name: 'Update folder', exact: true }).click();
  await expect(row.locator('.layer-name span')).toHaveText('Layer 1');
  const renamed = await read();
  await folderAction('Cast', 'Remove folder, keep layers');
  expect((await read()).folders).toEqual([{ id: child, name: 'Hero' }]);
  expect((await read()).layers).toEqual(assigned.layers);
  await page.getByLabel('Drawing stage').focus();
  await page.keyboard.press('Control+z');
  expect(await read()).toEqual(renamed);
  await page.keyboard.press('Control+Shift+z');
  expect((await read()).folders).toHaveLength(1);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('the timeline layer divider resizes the header, frame grid and toolbar together', async ({ page }) => {
  await page.goto('/');
  const divider = page.getByRole('separator', { name: 'Resize timeline layers' });
  const list = page.getByRole('group', { name: 'Timeline layers' });
  const width = async () => Math.round((await list.boundingBox())!.width);
  const original = await width();
  const box = (await divider.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 90, box.y + box.height / 2);
  await page.mouse.up();
  await expect.poll(width).toBe(original + 90);
  await expect(page.locator('.layer-actions')).toHaveCSS('width', (original + 90) + 'px');
  expect((await page.getByLabel('Timeline frames', { exact: true }).boundingBox())!.x)
    .toBe((await list.boundingBox())!.x + original + 90);
  await page.reload();
  await expect.poll(width).toBe(original + 90);
  await divider.press('ArrowLeft');
  await expect.poll(width).toBe(original + 80);
  await divider.dblclick();
  await expect.poll(width).toBe(original);
});

test('folder tree drag reparenting preserves paint order and supports root drops and undo', async ({
  page,
}) => {
  const p = newProject();
  p.folders = [
    { id: 'a', name: 'A' },
    { id: 'b', name: 'B' },
  ];
  const originalOrder = p.layers.map((l) => l.id);
  await page.addInitScript(
    (p) =>
      localStorage.setItem(
        'splash-recovery-v1',
        JSON.stringify({ project: p, folder: null, manifest: null }),
      ),
    p,
  );
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes' }).click();
  const read = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  await expect(page.getByRole('group', { name: 'Folder row B', exact: true })).toBeVisible();
  await page
    .getByRole('group', { name: 'Layer row Layer 1', exact: true })
    .dragTo(page.getByRole('group', { name: 'Folder row A', exact: true }));
  expect((await read()).layers[0].folderId).toBe('a');
  expect((await read()).layers.map((l) => l.id)).toEqual(originalOrder);
  await page.getByRole('button', { name: 'Toggle folder A', exact: true }).click();
  await expect(page.getByRole('group', { name: 'Layer row Layer 1', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Toggle folder A', exact: true }).click();
  await page
    .getByRole('group', { name: 'Folder row A', exact: true })
    .dragTo(page.getByRole('group', { name: 'Folder row B', exact: true }));
  const nested = await read();
  expect(nested.folders!.find((f) => f.id === 'a')!.parentId).toBe('b');
  expect(nested.layers.map((l) => l.id)).toEqual(originalOrder);
  await page
    .getByRole('group', { name: 'Folder row B', exact: true })
    .dragTo(page.getByRole('group', { name: 'Folder row A', exact: true }));
  expect(await read()).toEqual(nested);
  await expect(page.getByRole('alert')).toContainText('cycle');
  // A valid drag remains possible after a rejected cycle.
  await page
    .getByRole('group', { name: 'Folder row A', exact: true })
    .dragTo(page.getByRole('group', { name: 'Root layer organization', exact: true }));
  expect((await read()).folders!.find((f) => f.id === 'a')!.parentId).toBeUndefined();
  await page.getByLabel('Drawing stage').focus();
  await page.keyboard.press('Control+z');
  expect(await read()).toEqual(nested);
});

test('adding a layer reveals it beyond a paginated folder tree', async ({ page }) => {
  const p = newProject();
  p.folders = Array.from({ length: 8 }, (_, i) => ({ id: 'folder' + i, name: 'Folder ' + i }));
  await page.addInitScript(
    (p) =>
      localStorage.setItem(
        'splash-recovery-v1',
        JSON.stringify({ project: p, folder: null, manifest: null }),
      ),
    p,
  );
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes' }).click();
  await expect(page.getByRole('group', { name: 'Layer row Layer 1', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Add layer', exact: true }).click();
  await expect(page.getByRole('group', { name: 'Layer row Layer 2', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Delete layer', exact: true }).click();
  await expect(page.getByRole('group', { name: 'Layer row Layer 1', exact: true })).toBeVisible();
});

test('multi-layer range batches share duration, undo together and reject locked members', async ({
  page,
}) => {
  const p = newProject();
  p.duration = 12;
  p.layers.push(newLayer('Second'));
  for (const layer of p.layers)
    layer.keys = [
      { frame: 0, shapes: [] },
      { frame: 3, shapes: [] },
      { frame: 7, shapes: [] },
    ];
  await page.addInitScript(
    (p) =>
      localStorage.setItem(
        'splash-recovery-v1',
        JSON.stringify({ project: p, folder: null, manifest: null }),
      ),
    p,
  );
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes' }).click();
  const b = (await page.getByLabel('Timeline frames').boundingBox())!;
  const read = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  await page.mouse.click(b.x + 27, b.y + 40);
  await page.keyboard.down('Shift');
  await page.mouse.click(b.x + 81, b.y + 40);
  await page.keyboard.up('Shift');
  await openPropertyGroups(page);
  await page.getByText('Multi-layer frame edits', { exact: true }).click();
  await openPropertyGroups(page);
  await page.getByRole('button', { name: 'Select all timeline layers', exact: true }).click();
  await page
    .getByRole('button', { name: 'Duplicate frames on selected layers', exact: true })
    .click();
  const duplicated = await read();
  expect(duplicated.duration).toBe(16);
  for (const layer of duplicated.layers)
    expect(layer.keys.map((k) => k.frame)).toEqual([0, 3, 5, 7, 9, 11]);
  await page.getByLabel('Drawing stage').focus();
  await page.keyboard.press('Control+z');
  expect(await read()).toEqual(p);
  await openPropertyGroups(page);
  await page.getByRole('button', { name: 'Clear frames on selected layers', exact: true }).click();
  const cleared = await read();
  expect(cleared.duration).toBe(12);
  for (const layer of cleared.layers) expect(layer.keys.map((k) => k.frame)).toEqual([0, 1, 5, 7]);
  await page.getByLabel('Drawing stage').focus();
  await page.keyboard.press('Control+z');
  expect(await read()).toEqual(p);
  await openPropertyGroups(page);
  await page.getByRole('button', { name: 'Remove frames on selected layers', exact: true }).click();
  const removed = await read();
  expect(removed.duration).toBe(12);
  for (const layer of removed.layers) expect(layer.keys.map((k) => k.frame)).toEqual([0, 1, 3, 8]);
  await page.getByLabel('Drawing stage').focus();
  await page.keyboard.press('Control+z');
  expect(await read()).toEqual(p);
  await openPropertyGroups(page);
  await page.getByRole('button', { name: 'Copy selected layer frames', exact: true }).click();
  await openPropertyGroups(page);
  await page.getByLabel('Batch destination frame', { exact: true }).fill('6');
  await openPropertyGroups(page);
  await page.getByRole('button', { name: 'Insert multi-layer clipboard', exact: true }).click();
  expect((await read()).duration).toBe(16);
  for (const layer of (await read()).layers)
    expect(layer.keys.map((k) => k.frame)).toEqual([0, 3, 5, 7, 9, 11]);
  await page.getByLabel('Drawing stage').focus();
  await page.keyboard.press('Control+z');
  expect(await read()).toEqual(p);
  await openPropertyGroups(page);
  await page.getByRole('button', { name: 'Cut selected layer frames', exact: true }).click();
  expect(await read()).toEqual(cleared);
  await page.getByLabel('Drawing stage').focus();
  await page.keyboard.press('Control+z');
  expect(await read()).toEqual(p);
  await openPropertyGroups(page);
  await page.getByLabel('Batch destination frame', { exact: true }).fill('13');
  await openPropertyGroups(page);
  await page.getByRole('button', { name: 'Move selected layer frames', exact: true }).click();
  expect((await read()).duration).toBe(16);
  for (const layer of (await read()).layers)
    expect(layer.keys.map((k) => k.frame)).toEqual([0, 1, 5, 7, 12, 14]);
  await page.getByLabel('Drawing stage').focus();
  await page.keyboard.press('Control+z');
  expect(await read()).toEqual(p);
  await page
    .getByRole('group', { name: 'Layer row Second', exact: true })
    .getByRole('button', { name: /Toggle lock/ })
    .click();
  const locked = await read();
  await page
    .getByRole('button', { name: 'Duplicate frames on selected layers', exact: true })
    .click();
  await expect(page.getByRole('alert')).toContainText('unlocked timeline layers');
  expect(await read()).toEqual(locked);
});

test('multi-layer dragging previews every track, cancels, commits atomically and autoscrolls', async ({
  page,
}) => {
  const p = newProject();
  p.duration = 300;
  p.layers.push(newLayer('Second'));
  const shape = {
    id: 'art',
    kind: 'rectangle' as const,
    x: 20,
    y: 20,
    width: 40,
    height: 40,
    rotation: 0,
    fill: '#ff0000',
    stroke: '#000000',
    strokeWidth: 0,
    points: [],
  };
  for (const layer of p.layers)
    layer.keys = [
      { frame: 0, shapes: [{ ...shape, id: layer.id + 'art' }] },
      { frame: 2, shapes: [] },
    ];
  p.layers[0].keys.push(
    { frame: 8, shapes: [{ ...shape, id: 'occupied' }] },
    { frame: 10, shapes: [] },
  );
  await page.addInitScript(
    (p) =>
      localStorage.setItem(
        'splash-recovery-v1',
        JSON.stringify({ project: p, folder: null, manifest: null }),
      ),
    p,
  );
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes' }).click();
  const timeline = page.getByLabel('Timeline frames'),
    b = (await timeline.boundingBox())!;
  const read = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  const x = (f: number) => b.x + f * 18 + 9;
  await page.mouse.click(x(0), b.y + 40);
  await page.keyboard.down('Shift');
  await page.mouse.click(x(1), b.y + 40);
  await page.keyboard.up('Shift');
  await openPropertyGroups(page);
  await page.getByText('Multi-layer frame edits', { exact: true }).click();
  await openPropertyGroups(page);
  await page.getByRole('button', { name: 'Select all timeline layers', exact: true }).click();
  await openPropertyGroups(page);
  await page.getByLabel('Drag selected layer ranges together', { exact: true }).check();
  const drag = async (f: number) => {
    // Start on the other selected row, keeping the active-layer anchor intact.
    await page.mouse.move(x(0), b.y + 68);
    await page.mouse.down();
    await page.mouse.move(x(f), b.y + 68);
  };
  await drag(5);
  await expect(page.getByText('2 layers in drag', { exact: true })).toBeVisible();
  const colors = await timeline.evaluate((el) => {
    const c = el as HTMLCanvasElement,
      ctx = c.getContext('2d')!,
      scale = c.width / c.getBoundingClientRect().width;
    return [29, 57].map((y) =>
      Array.from(ctx.getImageData(Math.round(92 * scale), Math.round(y * scale), 1, 1).data),
    );
  });
  expect(colors).toEqual([
    [145, 99, 47, 255],
    [145, 99, 47, 255],
  ]);
  expect(await read()).toEqual(p);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  expect(await read()).toEqual(p);
  await drag(5);
  await page.mouse.up();
  const moved = await read();
  for (const layer of moved.layers) {
    expect(layer.keys[0].shapes).toEqual([]);
    expect(layer.keys.find((k) => k.frame === 5)!.shapes[0].id).toBe(layer.id + 'art');
  }
  await page.getByLabel('Drawing stage').focus();
  await page.keyboard.press('Control+z');
  expect(await read()).toEqual(p);
  // Reselect original range after the committed drag updated the anchor.
  await openPropertyGroups(page);
  await page.getByLabel('Drag selected layer ranges together', { exact: true }).uncheck();
  await page.mouse.click(x(0), b.y + 40);
  await page.keyboard.down('Shift');
  await page.mouse.click(x(1), b.y + 40);
  await page.keyboard.up('Shift');
  await openPropertyGroups(page);
  await page.getByRole('button', { name: 'Select all timeline layers', exact: true }).click();
  await openPropertyGroups(page);
  await page.getByLabel('Drag selected layer ranges together', { exact: true }).check();
  await drag(8);
  await expect(page.getByText('2 layers in drag', { exact: true })).toBeVisible();
  await page.mouse.up();
  const replaced=await read();
  expect(replaced.duration).toBe(p.duration);
  for(const layer of replaced.layers){
    expect(layer.keys.find(k=>k.frame===8)!.shapes[0].id).toBe(layer.id+'art');
    expect(layer.keys.map(k=>k.frame)).toEqual(layer.id===p.layers[0].id?[0,2,8,10]:[0,2,8]);
  }
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.getByLabel('Drawing stage').focus();
  await page.keyboard.press('Control+z');
  expect(await read()).toEqual(p);
  await openPropertyGroups(page);
  await page.getByLabel('Drag selected layer ranges together', { exact: true }).uncheck();
  await page.mouse.click(x(0), b.y + 40);
  await page.keyboard.down('Shift');
  await page.mouse.click(x(1), b.y + 40);
  await page.keyboard.up('Shift');
  await openPropertyGroups(page);
  await page.getByRole('button', { name: 'Select all timeline layers', exact: true }).click();
  await openPropertyGroups(page);
  await page.getByLabel('Drag selected layer ranges together', { exact: true }).check();
  await drag(5);
  await page.mouse.move(b.x + b.width - 4, b.y + 68);
  const scroll = page.getByLabel('Timeline scroll');
  await expect.poll(async () => await scroll.evaluate(el => el.scrollLeft)).toBeGreaterThan(0);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  const stopped = await scroll.evaluate(el => el.scrollLeft);
  await page.waitForTimeout(200);
  expect(await scroll.evaluate(el => el.scrollLeft)).toBe(stopped);
  expect(await read()).toEqual(p);
});

test('cross-layer range copy and move protect destinations and undo both tracks', async ({
  page,
}) => {
  const p = newProject();
  p.duration = 12;
  p.layers.push(newLayer('Target'));
  p.layers[0].keys = [
    {
      frame: 0,
      shapes: [
        {
          id: 'source-art',
          kind: 'rectangle',
          x: 20,
          y: 20,
          width: 30,
          height: 30,
          rotation: 0,
          fill: '#ff0000',
          stroke: '#000000',
          strokeWidth: 0,
          points: [],
        },
      ],
    },
    { frame: 2, shapes: [] },
  ];
  await page.addInitScript(
    (p) =>
      localStorage.setItem(
        'splash-recovery-v1',
        JSON.stringify({ project: p, folder: null, manifest: null }),
      ),
    p,
  );
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes' }).click();
  const b = (await page.getByLabel('Timeline frames').boundingBox())!;
  await page.mouse.click(b.x + 9, b.y + 68);
  await page.keyboard.down('Shift');
  await page.mouse.click(b.x + 27, b.y + 68);
  await page.keyboard.up('Shift');
  await openPropertyGroups(page);
  await page.getByText('Transfer frames between layers', { exact: true }).click();
  await page
    .getByLabel('Frame transfer destination layer', { exact: true })
    .selectOption(p.layers[1].id);
  await openPropertyGroups(page);
  await page.getByLabel('Frame transfer destination frame', { exact: true }).fill('5');
  const read = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  await openPropertyGroups(page);
  await page.getByRole('button', { name: 'Copy range to layer', exact: true }).click();
  const copied = await read();
  expect(copied.layers[0]).toEqual(p.layers[0]);
  expect(copied.layers[1].keys.find((k) => k.frame === 4)!.shapes).toHaveLength(1);
  await openPropertyGroups(page);
  await page.getByRole('button', { name: 'Move range to layer', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Destination contains artwork');
  expect(await read()).toEqual(copied);
  await page.getByLabel('Drawing stage').focus();
  await page.keyboard.press('Control+z');
  expect(await read()).toEqual(p);
  await openPropertyGroups(page);
  await page.getByRole('button', { name: 'Move range to layer', exact: true }).click();
  const moved = await read();
  expect(moved.layers[0].keys[0].shapes).toEqual([]);
  expect(moved.layers[1].keys.find((k) => k.frame === 4)!.shapes).toHaveLength(1);
  await page.getByLabel('Drawing stage').focus();
  await page.keyboard.press('Control+z');
  expect(await read()).toEqual(p);
});

test('explicit multi-track mapping copies and moves together with undo and duplicate-target rejection', async ({
  page,
}) => {
  const p = newProject();
  p.duration = 12;
  p.layers.push(newLayer('Second'), newLayer('Dest A'), newLayer('Dest B'));
  for (const layer of p.layers.slice(0, 2))
    layer.keys = [
      {
        frame: 0,
        shapes: [
          {
            id: layer.id + 'art',
            kind: 'rectangle',
            x: 20,
            y: 20,
            width: 30,
            height: 30,
            rotation: 0,
            fill: layer.id === p.layers[0].id ? '#ff0000' : '#0000ff',
            stroke: '#000000',
            strokeWidth: 0,
            points: [],
          },
        ],
      },
      { frame: 2, shapes: [] },
    ];
  await page.addInitScript(
    (p) =>
      localStorage.setItem(
        'splash-recovery-v1',
        JSON.stringify({ project: p, folder: null, manifest: null }),
      ),
    p,
  );
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes' }).click();
  const b = (await page.getByLabel('Timeline frames').boundingBox())!;
  await page.mouse.click(b.x + 9, b.y + 40);
  await page.keyboard.down('Shift');
  await page.mouse.click(b.x + 27, b.y + 40);
  await page.keyboard.up('Shift');
  await openPropertyGroups(page);
  await page.getByText('Multi-layer frame edits', { exact: true }).click();
  await openPropertyGroups(page);
  await page.getByLabel('Batch layer Layer 1', { exact: true }).check();
  await openPropertyGroups(page);
  await page.getByLabel('Batch layer Second', { exact: true }).check();
  await openPropertyGroups(page);
  await page.getByText('Map multiple frame tracks', { exact: true }).click();
  await openPropertyGroups(page);
  await page.getByLabel('Destination for Layer 1', { exact: true }).selectOption(p.layers[2].id);
  await openPropertyGroups(page);
  await page.getByLabel('Destination for Second', { exact: true }).selectOption(p.layers[2].id);
  await openPropertyGroups(page);
  await page.getByLabel('Mapped tracks destination frame', { exact: true }).fill('5');
  const read = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  await openPropertyGroups(page);
  await page.getByRole('button', { name: 'Copy mapped frame tracks', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('unique destination');
  expect(await read()).toEqual(p);
  await openPropertyGroups(page);
  await page.getByLabel('Destination for Second', { exact: true }).selectOption(p.layers[3].id);
  await openPropertyGroups(page);
  await page.getByRole('button', { name: 'Copy mapped frame tracks', exact: true }).click();
  const copied = await read();
  expect(copied.layers.slice(0, 2)).toEqual(p.layers.slice(0, 2));
  for (const layer of copied.layers.slice(2))
    expect(layer.keys.find((k) => k.frame === 4)!.shapes).toHaveLength(1);
  await page.getByLabel('Drawing stage').focus();
  await page.keyboard.press('Control+z');
  expect(await read()).toEqual(p);
  await openPropertyGroups(page);
  await page.getByRole('button', { name: 'Move mapped frame tracks', exact: true }).click();
  const moved = await read();
  for (const layer of moved.layers.slice(0, 2)) expect(layer.keys[0].shapes).toEqual([]);
  for (const layer of moved.layers.slice(2))
    expect(layer.keys.find((k) => k.frame === 4)!.shapes).toHaveLength(1);
  await page.getByLabel('Drawing stage').focus();
  await page.keyboard.press('Control+z');
  expect(await read()).toEqual(p);
  await openPropertyGroups(page);
  await page.getByLabel('Destination for Layer 1', { exact: true }).selectOption(p.layers[1].id);
  await openPropertyGroups(page);
  await page.getByLabel('Destination for Second', { exact: true }).selectOption(p.layers[0].id);
  await openPropertyGroups(page);
  await page.getByRole('button', { name: 'Swap mapped frame tracks', exact: true }).click();
  const swapped = await read();
  expect(swapped.layers[0].keys[0].shapes[0].fill).toBe('#0000ff');
  expect(swapped.layers[1].keys[0].shapes[0].fill).toBe('#ff0000');
  expect(swapped.duration).toBe(p.duration);
  expect(swapped.layers.slice(2)).toEqual(p.layers.slice(2));
  await page.getByLabel('Drawing stage').focus();
  await page.keyboard.press('Control+z');
  expect(await read()).toEqual(p);
});

test('cross-layer pointer drops preview, cancel and undo while vertical keys preserve artwork', async ({
  page,
}) => {
  const p = newProject();
  p.duration = 12;
  p.layers.push(newLayer('Target'));
  p.layers[0].keys = [
    {
      frame: 0,
      shapes: [
        {
          id: 'art',
          kind: 'rectangle',
          x: 20,
          y: 20,
          width: 30,
          height: 30,
          rotation: 0,
          fill: '#ff0000',
          stroke: '#000000',
          strokeWidth: 0,
          points: [],
        },
      ],
    },
    { frame: 2, shapes: [] },
  ];
  await page.addInitScript(
    (p) =>
      localStorage.setItem(
        'splash-recovery-v1',
        JSON.stringify({ project: p, folder: null, manifest: null }),
      ),
    p,
  );
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes' }).click();
  const timeline = page.getByLabel('Timeline frames'),
    b = (await timeline.boundingBox())!;
  await page.mouse.click(b.x + 9, b.y + 68);
  await page.keyboard.down('Shift');
  await page.mouse.click(b.x + 27, b.y + 68);
  await page.keyboard.up('Shift');
  await openPropertyGroups(page);
  await page.getByLabel('Drag active range between layers', { exact: true }).check();
  const read = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  const drag = async () => {
    await page.mouse.move(b.x + 9, b.y + 68);
    await page.mouse.down();
    await page.mouse.move(b.x + 81, b.y + 40);
  };
  await drag();
  await expect(page.getByText('Drop layer: Target', { exact: true })).toBeVisible();
  expect(await read()).toEqual(p);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  expect(await read()).toEqual(p);
  await drag();
  await page.mouse.up();
  const moved = await read();
  expect(moved.layers[0].keys[0].shapes).toEqual([]);
  expect(moved.layers[1].keys.find((k) => k.frame === 4)!.shapes).toHaveLength(1);
  await page.getByLabel('Drawing stage').focus();
  await page.keyboard.press('Control+z');
  expect(await read()).toEqual(p);
  await timeline.focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('group', { name: 'Layer row Layer 1', exact: true })).toHaveClass(
    /current/,
  );
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('group', { name: 'Layer row Target', exact: true })).toHaveClass(
    /current/,
  );
  expect(await read()).toEqual(p);
});

test('cross-layer drag vertically scrolls rows and stops on cancellation', async ({ page }) => {
  const p = newProject();
  for (let i = 2; i <= 8; i++) p.layers.push(newLayer('Layer ' + i));
  await page.addInitScript(
    (p) =>
      localStorage.setItem(
        'splash-recovery-v1',
        JSON.stringify({ project: p, folder: null, manifest: null }),
      ),
    p,
  );
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes' }).click();
  const b = (await page.getByLabel('Timeline frames').boundingBox())!;
  await page.mouse.click(b.x + 9, b.y + 40);
  await openPropertyGroups(page);
  await page.getByLabel('Drag active range between layers', { exact: true }).check();
  await page.mouse.move(b.x + 9, b.y + 40);
  await page.mouse.down();
  await page.mouse.move(b.x + 81, b.y + 187);
  await expect(page.getByRole('group', { name: 'Layer row Layer 1', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await page.waitForTimeout(200);
  await expect(page.getByRole('group', { name: 'Layer row Layer 1', exact: true })).toBeVisible();
  expect(
    await page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project),
  ).toEqual(p);
});

test('folder sibling and artwork ordering are separate and undoable', async ({ page }) => {
  const p = newProject();
  p.layers.push(newLayer('Outside'), newLayer('Nested'));
  p.folders = [
    { id: 'a', name: 'A' },
    { id: 'child', name: 'Child', parentId: 'a' },
    { id: 'b', name: 'B' },
  ];
  p.layers[0].folderId = 'a';
  p.layers[2].folderId = 'child';
  await page.addInitScript(
    (p) =>
      localStorage.setItem(
        'splash-recovery-v1',
        JSON.stringify({ project: p, folder: null, manifest: null }),
      ),
    p,
  );
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes' }).click();
  const act = async (action: string) => {
    await page.getByRole('group', { name: 'Folder row A', exact: true }).click({ button: 'right' });
    await page.getByRole('menuitem', { name: action, exact: true }).click();
  };
  const read = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  await act('Move folder later');
  expect((await read()).folders!.map((f) => f.id)).toEqual(['b', 'child', 'a']);
  expect((await read()).layers).toEqual(p.layers);
  await page.getByLabel('Drawing stage').focus();
  await page.keyboard.press('Control+z');
  expect(await read()).toEqual(p);
  await act('Bring folder artwork to front');
  expect((await read()).layers.map((l) => l.name)).toEqual(['Outside', 'Layer 1', 'Nested']);
  await page.getByLabel('Drawing stage').focus();
  await page.keyboard.press('Control+z');
  expect(await read()).toEqual(p);
  await act('Send folder artwork to back');
  expect((await read()).layers.map((l) => l.name)).toEqual(['Layer 1', 'Nested', 'Outside']);
  await page.getByLabel('Drawing stage').focus();
  await page.keyboard.press('Control+z');
  expect(await read()).toEqual(p);
  await act('Lock folder layers');
  const locked = await read();
  await act('Bring folder artwork to front');
  await expect(page.getByRole('alert')).toContainText('Unlock all folder layers');
  expect(await read()).toEqual(locked);
});

test('main timeline onion tint changes ghosts without changing artwork', async ({ page }) => {
  const p = newProject();
  p.background = '#ffffff';
  p.duration = 3;
  p.layers[0].keys = [
    {
      frame: 0,
      shapes: [
        {
          id: 'red',
          kind: 'rectangle',
          x: 50,
          y: 50,
          width: 150,
          height: 150,
          rotation: 0,
          fill: '#ff0000',
          stroke: '#000000',
          strokeWidth: 0,
          points: [],
        },
      ],
    },
    { frame: 1, shapes: [] },
  ];
  await page.addInitScript(
    (p) =>
      localStorage.setItem(
        'splash-recovery-v1',
        JSON.stringify({ project: p, folder: null, manifest: null }),
      ),
    p,
  );
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const timeline = (await page.getByLabel('Timeline frames').boundingBox())!;
  await page.mouse.click(timeline.x + 27, timeline.y + 40);
  await openPropertyGroups(page);
  await page.getByText('Onion skin settings', { exact: true }).click();
  await page.getByRole('button', { name: 'Onion skin', exact: true }).click();
  await openPropertyGroups(page);
  await page.getByLabel('Onion opacity', { exact: true }).fill('50');
  await openPropertyGroups(page);
  await page.getByLabel('Onion tint', { exact: true }).check();
  await openPropertyGroups(page);
  await page.getByLabel('Onion past color', { exact: true }).fill('#0000ff');
  const count = (red: number, green: number, blue: number) =>
    page.getByLabel('Drawing stage', { exact: true }).evaluate(
      (c, rgb) => {
        const canvas = c as HTMLCanvasElement,
          data = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
        const matches = (actual: number, expected: number) => Math.abs(actual - expected) <= (expected === 127 ? 1 : 0);
        let n = 0;
        for (let i = 0; i < data.length; i += 4)
          if (data[i + 3] === 255 && matches(data[i], rgb[0]) && matches(data[i + 1], rgb[1]) && matches(data[i + 2], rgb[2])) n++;
        return n;
      },
      [red, green, blue],
    );
  await expect.poll(() => count(127, 127, 255)).toBeGreaterThan(100);
  const filledCount = await count(127, 127, 255);
  await openPropertyGroups(page);
  await page.getByLabel('Onion outlines', { exact: true }).check();
  await expect.poll(() => count(127, 127, 255)).toBeLessThan(filledCount / 10);
  const blueEdges = () =>
    page.getByLabel('Drawing stage', { exact: true }).evaluate((c) => {
      const canvas = c as HTMLCanvasElement;
      const data = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
      let count = 0;
      for (let i = 0; i < data.length; i += 4)
        if (data[i + 2] > data[i] + 10 && data[i] === data[i + 1]) count++;
      return count;
    });
  await expect.poll(blueEdges).toBeGreaterThan(10);
  await expect.poll(blueEdges).toBeLessThan(filledCount / 10);
  await openPropertyGroups(page);
  await page.getByLabel('Onion outlines', { exact: true }).uncheck();
  await expect.poll(() => count(127, 127, 255)).toBe(filledCount);
  await openPropertyGroups(page);
  await page.getByLabel('Onion tint', { exact: true }).uncheck();
  await expect.poll(() => count(255, 127, 127)).toBeGreaterThan(100);
  const saved = await page.evaluate(
    () => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project,
  );
  expect(saved).toEqual(p);
});

test('canvas multi-frame movement previews whole exposures, cancels and commits one undo step', async ({
  page,
}) => {
  const p = newProject();
  p.duration = 8;
  const art = {
    id: 'art',
    kind: 'rectangle' as const,
    x: 100,
    y: 100,
    width: 80,
    height: 60,
    rotation: 0,
    fill: '#ff0000',
    stroke: '#000000',
    strokeWidth: 0,
    points: [],
  };
  p.layers[0].keys = [
    { frame: 0, shapes: [art] },
    { frame: 3, shapes: [{ ...art, x: 300 }] },
    { frame: 6, shapes: [{ ...art, x: 500 }] },
  ];
  await page.addInitScript(
    (p) =>
      localStorage.setItem(
        'splash-recovery-v1',
        JSON.stringify({ project: p, folder: null, manifest: null }),
      ),
    p,
  );
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const read = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  const b = (await page.getByLabel('Timeline frames').boundingBox())!;
  await page.mouse.click(b.x + 27, b.y + 40);
  await page.keyboard.down('Shift');
  await page.mouse.click(b.x + 3 * 18 + 9, b.y + 40);
  await page.keyboard.up('Shift');
  await openPropertyGroups(page);
  await page.getByLabel('Move multiple frames', { exact: true }).check();
  const stage = page.getByLabel('Drawing stage', { exact: true });
  await expect
    .poll(() =>
      stage.evaluate((c) => {
        const canvas = c as HTMLCanvasElement,
          d = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
        let count = 0;
        for (let i = 0; i < d.length; i += 4)
          if (d[i + 2] > d[i] + 20 && d[i] > d[i + 1] + 10) count++;
        return count;
      }),
    )
    .toBeGreaterThan(10);
  const box = (await stage.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2 + 20);
  expect(await read()).toEqual(p);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  expect(await read()).toEqual(p);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.keyboard.down('Shift');
  await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2 + 20);
  await page.mouse.up();
  await page.keyboard.up('Shift');
  const moved = await read();
  const dx = moved.layers[0].keys[0].shapes[0].x - 100;
  expect(dx).toBeGreaterThan(0);
  expect(moved.layers[0].keys[1].shapes[0].x).toBeCloseTo(300 + dx);
  expect(moved.layers[0].keys.map((k) => k.shapes[0].y)).toEqual([100, 100, 100]);
  expect(moved.layers[0].keys[2]).toEqual(p.layers[0].keys[2]);
  await page.keyboard.press('Control+z');
  expect(await read()).toEqual(p);
  await openPropertyGroups(page);
  await page.getByLabel('Multi-frame X offset', { exact: true }).fill('12');
  await openPropertyGroups(page);
  await page.getByLabel('Multi-frame Y offset', { exact: true }).fill('-5');
  await openPropertyGroups(page);
  await page.getByRole('button', { name: 'Move multi-frame artwork', exact: true }).click();
  expect((await read()).layers[0].keys.map((k) => k.shapes[0].x)).toEqual([112, 312, 500]);
  await stage.focus();
  await page.keyboard.press('Control+z');
  expect(await read()).toEqual(p);
});

test('multi-frame picking keeps exposure groups distinct and transforms only picked artwork', async ({
  page,
}) => {
  const p = newProject();
  p.duration = 6;
  const art = {
    id: 'same',
    kind: 'rectangle' as const,
    x: 440,
    y: 240,
    width: 60,
    height: 60,
    rotation: 0,
    fill: '#ff0000',
    stroke: '#000000',
    strokeWidth: 0,
    points: [],
    groups: ['group'],
  };
  p.layers[0].keys = [
    { frame: 0, shapes: [art, { ...art, id: 'sibling', x: 540 }] },
    { frame: 3, shapes: [{ ...art, x: 200, groups: undefined }] },
  ];
  await page.addInitScript(
    (p) =>
      localStorage.setItem(
        'splash-recovery-v1',
        JSON.stringify({ project: p, folder: null, manifest: null }),
      ),
    p,
  );
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const b = (await page.getByLabel('Timeline frames').boundingBox())!;
  await page.mouse.click(b.x + 9, b.y + 40);
  await page.keyboard.down('Shift');
  await page.mouse.click(b.x + 3 * 18 + 9, b.y + 40);
  await page.keyboard.up('Shift');
  await openPropertyGroups(page);
  await page.getByLabel('Move multiple frames', { exact: true }).check();
  await openPropertyGroups(page);
  await page.getByLabel('Pick multi-frame objects', { exact: true }).check();
  const stage = page.getByLabel('Drawing stage', { exact: true });
  const box = (await stage.boundingBox())!,
    zoom = Number(await page.locator('select[aria-label="Zoom"]').inputValue());
  const clickWorld = async (x: number, y: number) =>
    page.mouse.click(
      box.x + box.width / 2 + (x - p.width / 2) * zoom,
      box.y + box.height / 2 + (y - p.height / 2) * zoom,
    );
  await clickWorld(470, 270);
  await expect(page.getByText('2 picked members', { exact: true })).toBeVisible();
  await openPropertyGroups(page);
  await page.getByLabel('Multi-frame rotation', { exact: true }).fill('90');
  await openPropertyGroups(page);
  await page.getByRole('button', { name: 'Transform multi-frame artwork', exact: true }).click();
  const read = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  const result = await read();
  expect(result.layers[0].keys[0].shapes[0].x).toBeCloseTo(-240);
  expect(result.layers[0].keys[0].shapes[0].y).toBeCloseTo(440);
  expect(result.layers[0].keys[0].shapes[1].y).toBeCloseTo(540);
  expect(result.layers[0].keys[1]).toEqual(p.layers[0].keys[1]);
  await stage.focus();
  await page.keyboard.press('Control+z');
  expect(await read()).toEqual(p);
  await clickWorld(470, 270);
  await page.keyboard.down('Shift');
  await clickWorld(230, 270);
  await page.keyboard.up('Shift');
  await expect(page.getByText('3 picked members', { exact: true })).toBeVisible();
  await openPropertyGroups(page);
  await page.getByLabel('Multi-frame rotation', { exact: true }).fill('0');
  await openPropertyGroups(page);
  await page.getByLabel('Multi-frame scale', { exact: true }).fill('200');
  await openPropertyGroups(page);
  await page.getByLabel('Multi-frame pivot X', { exact: true }).fill('440');
  await openPropertyGroups(page);
  await page.getByLabel('Multi-frame pivot Y', { exact: true }).fill('240');
  await openPropertyGroups(page);
  await page.getByRole('button', { name: 'Transform multi-frame artwork', exact: true }).click();
  expect((await read()).layers[0].keys.map((k) => k.shapes[0].x)).toEqual([440, -40]);
  await stage.focus();
  await page.keyboard.press('Control+z');
  expect(await read()).toEqual(p);
  const world = (x: number, y: number) => ({
    x: box.x + box.width / 2 + (x - p.width / 2) * zoom,
    y: box.y + box.height / 2 + (y - p.height / 2) * zoom,
  });
  const region = async (points: number[][], cancel = false) => {
    const first = world(points[0][0], points[0][1]);
    await page.mouse.move(first.x, first.y);
    await page.mouse.down();
    for (const [x, y] of points.slice(1)) {
      const q = world(x, y);
      await page.mouse.move(q.x, q.y, { steps: 3 });
    }
    expect(await read()).toEqual(p);
    await openPropertyGroups(page);
    if (cancel) await page.keyboard.press('Escape');
    await page.mouse.up();
  };
  await openPropertyGroups(page);
  await page.getByLabel('Multi-frame selection gesture', { exact: true }).selectOption('box');
  await region([
    [430, 230],
    [510, 310],
  ]);
  await expect(page.getByText('2 picked members', { exact: true })).toBeVisible();
  expect(await read()).toEqual(p);
  await region(
    [
      [190, 230],
      [270, 310],
    ],
    true,
  );
  await expect(page.getByText('2 picked members', { exact: true })).toBeVisible();
  await page.keyboard.down('Alt');
  await region([
    [430, 230],
    [510, 310],
  ]);
  await page.keyboard.up('Alt');
  await expect(page.getByText('0 picked members', { exact: true })).toBeVisible();
  await openPropertyGroups(page);
  await page.getByLabel('Multi-frame selection gesture', { exact: true }).selectOption('lasso');
  await region([
    [190, 230],
    [270, 230],
    [270, 310],
    [190, 310],
    [190, 230],
  ]);
  await expect(page.getByText('1 picked members', { exact: true })).toBeVisible();
  await openPropertyGroups(page);
  await page.getByRole('button', { name: 'Delete multi-frame artwork', exact: true }).click();
  const deleted = await read();
  expect(deleted.layers[0].keys[0]).toEqual(p.layers[0].keys[0]);
  expect(deleted.layers[0].keys[1]).toEqual({ frame: 3, shapes: [] });
  await stage.focus();
  await page.keyboard.press('Control+z');
  expect(await read()).toEqual(p);
  await openPropertyGroups(page);
  await page.getByLabel('Multi-frame selection gesture', { exact: true }).selectOption('point');
  await openPropertyGroups(page);
  await page.getByRole('button', { name: 'Select all multi-frame objects', exact: true }).click();
  await openPropertyGroups(page);
  await page.getByLabel('Multi-frame transform handles', { exact: true }).check();
  await region(
    [
      [600, 300],
      [700, 360],
    ],
    true,
  );
  expect(await read()).toEqual(p);
  await region([
    [600, 300],
    [700, 360],
  ]);
  const scaled = await read();
  expect(scaled.layers[0].keys[0].shapes[0].x).toBeCloseTo(500, 0);
  expect(scaled.layers[0].keys[0].shapes[0].transform![0]).toBeCloseTo(1.25, 1);
  expect(scaled.layers[0].keys[0].shapes[0].transform![3]).toBeCloseTo(2, 1);
  await stage.focus();
  await page.keyboard.press('Control+z');
  expect(await read()).toEqual(p);
  await openPropertyGroups(page);
  await page.getByRole('button', { name: 'Select all multi-frame objects', exact: true }).click();
  await openPropertyGroups(page);
  await page.getByRole('button', { name: 'Center multi-frame pivot', exact: true }).click();
  const radius = 30 + 24 / zoom;
  await page.keyboard.down('Shift');
  await region([
    [400, 240 - 24 / zoom],
    [400 + radius, 270],
  ]);
  await page.keyboard.up('Shift');
  const rotated = await read();
  expect(rotated.layers[0].keys[0].shapes[0].x).toBeCloseTo(430, 0);
  expect(rotated.layers[0].keys[0].shapes[0].y).toBeCloseTo(310, 0);
  await stage.focus();
  await page.keyboard.press('Control+z');
  expect(await read()).toEqual(p);
});

test('multi-frame edge skew previews cancels and commits selected holds with pivot modifiers', async ({
  page,
}) => {
  const p = newProject();
  p.duration = 6;
  const art = {
    id: 'same',
    kind: 'rectangle' as const,
    x: 440,
    y: 240,
    width: 60,
    height: 60,
    rotation: 0,
    fill: '#ff0000',
    stroke: '#000000',
    strokeWidth: 0,
    points: [],
    groups: ['group'],
  };
  p.layers[0].keys = [
    { frame: 0, shapes: [art, { ...art, id: 'sibling', x: 540 }] },
    { frame: 3, shapes: [{ ...art, x: 200, groups: undefined }] },
  ];
  await page.addInitScript(
    (p) =>
      localStorage.setItem(
        'splash-recovery-v1',
        JSON.stringify({ project: p, folder: null, manifest: null }),
      ),
    p,
  );
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const b = (await page.getByLabel('Timeline frames').boundingBox())!;
  await page.mouse.click(b.x + 9, b.y + 40);
  await page.keyboard.down('Shift');
  await page.mouse.click(b.x + 3 * 18 + 9, b.y + 40);
  await page.keyboard.up('Shift');
  await openPropertyGroups(page);
  await page.getByLabel('Move multiple frames', { exact: true }).check();
  await openPropertyGroups(page);
  await page.getByLabel('Pick multi-frame objects', { exact: true }).check();
  const stage = page.getByLabel('Drawing stage', { exact: true });
  const box = (await stage.boundingBox())!,
    zoom = Number(await page.locator('select[aria-label="Zoom"]').inputValue());
  const clickWorld = async (x: number, y: number) =>
    page.mouse.click(
      box.x + box.width / 2 + (x - p.width / 2) * zoom,
      box.y + box.height / 2 + (y - p.height / 2) * zoom,
    );
  await clickWorld(470, 270); // Select the complete group in the first exposure only.
  await page.getByLabel('Multi-frame transform handles', { exact: true }).check();
  const read = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  const drag = async (x: number, y: number, dx: number, dy: number) => {
    await page.mouse.move(
      box.x + box.width / 2 + (x - p.width / 2) * zoom,
      box.y + box.height / 2 + (y - p.height / 2) * zoom,
    );
    await page.mouse.down();
    await page.mouse.move(
      box.x + box.width / 2 + (x + dx - p.width / 2) * zoom,
      box.y + box.height / 2 + (y + dy - p.height / 2) * zoom,
    );
  };
  await drag(520, 240, 30, 12);
  expect(await read()).toEqual(p); // Live outline does not mutate saved artwork.
  await page.keyboard.press('Escape');
  await page.mouse.up();
  expect(await read()).toEqual(p);
  await drag(520, 240, 30, 12);
  await page.mouse.up();
  const skewed = await read();
  for (let i = 0; i < 2; i++) {
    const a = skewed.layers[0].keys[0].shapes[i];
    expect(a.x).toBeCloseTo(p.layers[0].keys[0].shapes[i].x + 30, 0);
    expect(a.y).toBe(240);
    expect(a.transform![2]).toBeCloseTo(-0.5, 1);
    expect(a.groups).toEqual(['group']);
    expect(a.fill).toBe('#ff0000');
  }
  expect(skewed.layers[0].keys[1]).toEqual(p.layers[0].keys[1]);
  await stage.focus();
  await page.keyboard.press('Control+z');
  expect(await read()).toEqual(p);
  await page.keyboard.press('Control+Shift+z');
  expect(await read()).toEqual(skewed);
  await page.keyboard.press('Control+z');
  await openPropertyGroups(page);
  await page.getByRole('button', { name: 'Select all multi-frame objects', exact: true }).click();
  await openPropertyGroups(page);
  await page.getByRole('button', { name: 'Center multi-frame pivot', exact: true }).click();
  await page.keyboard.down('Alt');
  await page.keyboard.down('Shift');
  await drag(600, 270, 10, 60);
  await page.mouse.up();
  await page.keyboard.up('Shift');
  await page.keyboard.up('Alt');
  const centered = await read();
  const shear = Math.tan(Math.PI / 12);
  for (const key of centered.layers[0].keys)
    for (const a of key.shapes) {
      expect(a.transform![1]).toBeCloseTo(shear, 5);
      expect(a.y).toBeCloseTo(240 + shear * (a.x - 400), 4);
    }
  expect(centered.layers[0].keys.map((k) => k.frame)).toEqual([0, 3]);
  await stage.focus();
  await page.keyboard.press('Control+z');
  expect(await read()).toEqual(p);
});

test('configured angles control main multi-frame rotation and skew with a matching cue', async ({ page }) => {
  const project = newProject();
  project.duration = 6;
  const artwork: Vector = { id: 'angle-art', kind: 'rectangle', x: 540, y: 240, width: 60, height: 60,
    rotation: 0, fill: '#ff0000', stroke: '#000000', strokeWidth: 0, points: [] };
  project.layers[0].drawingMode = 'object';
  project.layers[0].keys = [
    { frame: 0, shapes: [artwork] },
    { frame: 3, shapes: [{ ...artwork, x: 200 }] },
    { frame: 5, shapes: [{ ...artwork, x: 720 }] },
  ];
  await page.addInitScript(p => {
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project: p, folder: null, manifest: null }));
    const original = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (text, x, y, maxWidth) {
      if (this.fillStyle === '#ed428b' && text.endsWith('°')) this.canvas.dataset.rangeAngle = text;
      if (maxWidth === undefined) original.call(this, text, x, y);
      else original.call(this, text, x, y, maxWidth);
    };
  }, project);
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await expect(page.getByLabel('Drawing stage', { exact: true })).toBeFocused();
  await page.getByRole('combobox', { name: 'Zoom', exact: true }).selectOption('1');
  const view = page.getByRole('button', { name: 'View', exact: true });
  await view.click();
  await page.getByLabel('Angle increment', { exact: true }).selectOption('30');
  await view.click();
  const timeline = (await page.getByLabel('Timeline frames').boundingBox())!;
  await page.mouse.click(timeline.x + 9, timeline.y + 40);
  await page.keyboard.down('Shift');
  await page.mouse.click(timeline.x + 3 * 18 + 9, timeline.y + 40);
  await page.keyboard.up('Shift');
  await openPropertyGroups(page);
  await page.getByLabel('Move multiple frames', { exact: true }).check();
  await openPropertyGroups(page);
  await page.getByLabel('Pick multi-frame objects', { exact: true }).check();
  await openPropertyGroups(page);
  await page.getByLabel('Multi-frame transform handles', { exact: true }).check();
  const select = async () => {
    await openPropertyGroups(page);
    await page.getByRole('button', { name: 'Select all multi-frame objects', exact: true }).click();
    await openPropertyGroups(page);
    await page.getByRole('button', { name: 'Center multi-frame pivot', exact: true }).click();
  };
  await select();
  const stage = page.getByLabel('Drawing stage', { exact: true });
  const box = (await stage.boundingBox())!;
  const x = box.x + (box.width - project.width) / 2, y = box.y + (box.height - project.height) / 2;
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  const drag = async (start: Point, end: Point, alt = false) => {
    await page.mouse.move(x + start.x, y + start.y);
    await page.mouse.down();
    await page.keyboard.down('Shift');
    if (alt) await page.keyboard.down('Alt');
    await page.mouse.move(x + end.x, y + end.y);
  };
  const release = async (alt = false) => {
    await page.mouse.up();
    if (alt) await page.keyboard.up('Alt');
    await page.keyboard.up('Shift');
  };
  const before = await read(), pivot = { x: 400, y: 270 };
  const angle = 38 * Math.PI / 180, rotateFrom = { x: 400, y: 216 };
  const rotateTo = { x: pivot.x + 54 * Math.sin(angle), y: pivot.y - 54 * Math.cos(angle) };
  await drag(rotateFrom, rotateTo);
  await expect(stage).toHaveAttribute('data-range-angle', '30°');
  expect(await read()).toEqual(before);
  await stage.press('Escape');
  await release();
  expect(await read()).toEqual(before);

  await drag(rotateFrom, { x: 406, y: 216 });
  await expect(stage).toHaveAttribute('data-range-angle', '0°');
  await release();
  expect(await read()).toEqual(before);

  await drag(rotateFrom, rotateTo);
  await release();
  await expect.poll(read).not.toEqual(before);
  const rotated = await read();
  const keys = (p: Project) => p.layers[0].keys;
  expect(keys(rotated)[2]).toEqual(keys(before)[2]);
  for (const [i, key] of keys(rotated).slice(0, 2).entries()) {
    const shape = key.shapes[0], dx = keys(before)[i].shapes[0].x - pivot.x;
    expect(shape.x).toBeCloseTo(pivot.x + Math.sqrt(3) / 2 * dx + 15, 9);
    expect(shape.y).toBeCloseTo(pivot.y + dx / 2 - 30 * Math.sqrt(3) / 2, 9);
  }
  await stage.press('Control+z');
  await expect.poll(read).toEqual(before);
  await stage.press('Control+Shift+z');
  await expect.poll(read).toEqual(rotated);
  await stage.press('Control+z');
  await select();

  await drag({ x: 400, y: 240 }, { x: 435, y: 240 }, true);
  await expect(stage).toHaveAttribute('data-range-angle', '-60°');
  expect(await read()).toEqual(before);
  await release(true);
  await expect.poll(read).not.toEqual(before);
  const skewed = await read();
  expect(keys(skewed)[2]).toEqual(keys(before)[2]);
  await openPropertyGroups(page);
  for (const [i, key] of keys(skewed).slice(0, 2).entries()) {
    expect(key.shapes[0].transform?.[2]).toBeCloseTo(-Math.sqrt(3), 9);
    expect(key.shapes[0].x).toBeCloseTo(keys(before)[i].shapes[0].x + 30 * Math.sqrt(3), 9);
    expect(key.shapes[0].y).toBe(240);
  }
  await stage.press('Control+z');
  await expect.poll(read).toEqual(before);
  await stage.press('Control+Shift+z');
  await expect.poll(read).toEqual(skewed);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('multi-frame shared pivot drags without artwork edits and constrains its axis', async ({
  page,
}) => {
  const p = newProject();
  p.duration = 6;
  const art = {
    id: 'same',
    kind: 'rectangle' as const,
    x: 440,
    y: 240,
    width: 60,
    height: 60,
    rotation: 0,
    fill: '#ff0000',
    stroke: '#000000',
    strokeWidth: 0,
    points: [],
    groups: ['group'],
  };
  p.layers[0].keys = [
    { frame: 0, shapes: [art, { ...art, id: 'sibling', x: 540 }] },
    { frame: 3, shapes: [{ ...art, x: 200, groups: undefined }] },
  ];
  await page.addInitScript(
    (p) =>
      localStorage.setItem(
        'splash-recovery-v1',
        JSON.stringify({ project: p, folder: null, manifest: null }),
      ),
    p,
  );
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const b = (await page.getByLabel('Timeline frames').boundingBox())!;
  await page.mouse.click(b.x + 9, b.y + 40);
  await page.keyboard.down('Shift');
  await page.mouse.click(b.x + 3 * 18 + 9, b.y + 40);
  await page.keyboard.up('Shift');
  await openPropertyGroups(page);
  await page.getByLabel('Move multiple frames', { exact: true }).check();
  await openPropertyGroups(page);
  await page.getByLabel('Pick multi-frame objects', { exact: true }).check();
  const stage = page.getByLabel('Drawing stage', { exact: true });
  const box = (await stage.boundingBox())!,
    zoom = Number(await page.locator('select[aria-label="Zoom"]').inputValue());
  const clickWorld = async (x: number, y: number) =>
    page.mouse.click(
      box.x + box.width / 2 + (x - p.width / 2) * zoom,
      box.y + box.height / 2 + (y - p.height / 2) * zoom,
    );
  await clickWorld(470, 270); // Select the complete group in the first exposure only.
  await page.getByLabel('Multi-frame transform handles', { exact: true }).check();
  const read = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  const drag = async (x: number, y: number, dx: number, dy: number) => {
    await page.mouse.move(
      box.x + box.width / 2 + (x - p.width / 2) * zoom,
      box.y + box.height / 2 + (y - p.height / 2) * zoom,
    );
    await page.mouse.down();
    await page.mouse.move(
      box.x + box.width / 2 + (x + dx - p.width / 2) * zoom,
      box.y + box.height / 2 + (y + dy - p.height / 2) * zoom,
    );
  };
  await openPropertyGroups(page);
  const x = page.getByLabel('Multi-frame pivot X', { exact: true });
  await openPropertyGroups(page);
  const y = page.getByLabel('Multi-frame pivot Y', { exact: true });
  await drag(520, 270, 40, 20);
  expect(await read()).toEqual(p);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(x).toHaveValue('520');
  await expect(y).toHaveValue('270');
  await page.keyboard.down('Shift');
  await drag(520, 270, 40, 20);
  await page.mouse.up();
  await page.keyboard.up('Shift');
  expect(Number(await x.inputValue())).toBeCloseTo(560, 0);
  await expect(y).toHaveValue('270');
  expect(await read()).toEqual(p);
  await openPropertyGroups(page);
  await page.getByLabel('Multi-frame rotation', { exact: true }).fill('180');
  await openPropertyGroups(page);
  await page.getByRole('button', { name: 'Transform multi-frame artwork', exact: true }).click();
  const result = await read();
  expect(result.layers[0].keys[0].shapes[0].x).toBeCloseTo(680, 0);
  expect(result.layers[0].keys[0].shapes[0].y).toBeCloseTo(300, 0);
  expect(result.layers[0].keys[1]).toEqual(p.layers[0].keys[1]);
  await stage.focus();
  await page.keyboard.press('Control+z');
  expect(await read()).toEqual(p);
});

test('main timeline reverses active and checked layers with atomic undo', async ({ page }) => {
  const p = newProject();
  p.duration = 8;
  const art = {
    id: 'a',
    kind: 'rectangle' as const,
    x: 0,
    y: 0,
    width: 20,
    height: 20,
    rotation: 0,
    fill: '#ff0000',
    stroke: '#000000',
    strokeWidth: 0,
    points: [],
  };
  p.layers[0].keys = [
    { frame: 0, shapes: [art] },
    { frame: 2, shapes: [{ ...art, id: 'b', fill: '#0000ff' }] },
    { frame: 5, shapes: [] },
  ];
  const other = newLayer('Other');
  other.keys = [
    { frame: 0, shapes: [{ ...art, id: 'c' }] },
    { frame: 3, shapes: [] },
  ];
  p.layers.push(other);
  await page.addInitScript(
    (p) =>
      localStorage.setItem(
        'splash-recovery-v1',
        JSON.stringify({ project: p, folder: null, manifest: null }),
      ),
    p,
  );
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const read = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  const before = await read();
  const select = async () => {
    const b = (await page.getByLabel('Timeline frames').boundingBox())!;
    await page.mouse.click(b.x + 18 + 9, b.y + 64);
    await page.keyboard.down('Shift');
    await page.mouse.click(b.x + 6 * 18 + 9, b.y + 64);
    await page.keyboard.up('Shift');
  };
  await select();
  await page.getByRole('button', { name: 'Reverse frame range', exact: true }).click();
  const single = await read();
  expect(single.layers[0].keys.map((k) => k.frame)).toEqual([0, 1, 3, 6, 7]);
  expect(single.layers[1]).toEqual(before.layers[1]);
  await page.getByLabel('Drawing stage').focus();
  await page.keyboard.press('Control+z');
  expect(await read()).toEqual(before);
  await select();
  await openPropertyGroups(page);
  await page.getByText('Multi-layer frame edits', { exact: true }).click();
  await openPropertyGroups(page);
  await page.getByRole('button', { name: 'Select all timeline layers', exact: true }).click();
  await page
    .getByRole('button', { name: 'Reverse frames on selected layers', exact: true })
    .click();
  const both = await read();
  expect(both.duration).toBe(8);
  expect(both.layers[0].keys).toEqual(single.layers[0].keys);
  expect(both.layers[1].keys.map((k) => k.frame)).toEqual([0, 1, 5, 7]);
  await page.getByLabel('Drawing stage').focus();
  await page.keyboard.press('Control+z');
  expect(await read()).toEqual(before);
  await page.keyboard.press('Control+Shift+z');
  expect(await read()).toEqual(both);
});

test('multi-frame Alt-click cycles overlapping exposure groups without moving artwork', async ({
  page,
}) => {
  const p = newProject();
  p.duration = 6;
  const art = {
    id: 'same',
    kind: 'rectangle' as const,
    x: 440,
    y: 240,
    width: 60,
    height: 60,
    rotation: 0,
    fill: '#ff0000',
    stroke: '#000000',
    strokeWidth: 0,
    points: [],
    groups: ['group'],
  };
  p.layers[0].keys = [
    { frame: 0, shapes: [art, { ...art, id: 'sibling', x: 540 }] },
    { frame: 3, shapes: [{ ...art, x: 440, groups: undefined }] },
  ];
  await page.addInitScript(
    (p) =>
      localStorage.setItem(
        'splash-recovery-v1',
        JSON.stringify({ project: p, folder: null, manifest: null }),
      ),
    p,
  );
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const b = (await page.getByLabel('Timeline frames').boundingBox())!;
  await page.mouse.click(b.x + 9, b.y + 40);
  await page.keyboard.down('Shift');
  await page.mouse.click(b.x + 3 * 18 + 9, b.y + 40);
  await page.keyboard.up('Shift');
  await openPropertyGroups(page);
  await page.getByLabel('Move multiple frames', { exact: true }).check();
  await openPropertyGroups(page);
  await page.getByLabel('Pick multi-frame objects', { exact: true }).check();
  const stage = page.getByLabel('Drawing stage', { exact: true });
  const box = (await stage.boundingBox())!,
    zoom = Number(await page.locator('select[aria-label="Zoom"]').inputValue());
  const clickWorld = async (x: number, y: number) =>
    page.mouse.click(
      box.x + box.width / 2 + (x - p.width / 2) * zoom,
      box.y + box.height / 2 + (y - p.height / 2) * zoom,
    );
  const read = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  await clickWorld(470, 270);
  await expect(page.getByText('1 picked members', { exact: true })).toBeVisible();
  await page.keyboard.down('Alt');
  await clickWorld(470, 270);
  await expect(page.getByText('2 picked members', { exact: true })).toBeVisible();
  await clickWorld(470, 270);
  await expect(page.getByText('1 picked members', { exact: true })).toBeVisible();
  await clickWorld(470, 270);
  await page.keyboard.up('Alt');
  expect(await read()).toEqual(p);
  await openPropertyGroups(page);
  await page.getByLabel('Multi-frame X offset', { exact: true }).fill('10');
  await openPropertyGroups(page);
  await page.getByRole('button', { name: 'Move multi-frame artwork', exact: true }).click();
  const result = await read();
  expect(result.layers[0].keys[0].shapes.map((s) => s.x)).toEqual([450, 550]);
  expect(result.layers[0].keys[1]).toEqual(p.layers[0].keys[1]);
  await stage.focus();
  await page.keyboard.press('Control+z');
  expect(await read()).toEqual(p);
});

test('multi-frame point picks follow layer stack when scope checkboxes are reversed', async ({
  page,
}) => {
  const p = newProject();
  p.duration = 6;
  const art = {
    id: 'same',
    kind: 'rectangle' as const,
    x: 440,
    y: 240,
    width: 60,
    height: 60,
    rotation: 0,
    fill: '#ff0000',
    stroke: '#000000',
    strokeWidth: 0,
    points: [],
    groups: ['group'],
  };
  p.layers[0].keys = [{ frame: 0, shapes: [{ ...art, groups: undefined }] }];
  p.layers[0].name = 'Bottom';
  const top = newLayer('Top');
  top.keys = [{ frame: 0, shapes: [{ ...art, id: 'top', groups: undefined }] }];
  p.layers.push(top);
  await page.addInitScript(
    (p) =>
      localStorage.setItem(
        'splash-recovery-v1',
        JSON.stringify({ project: p, folder: null, manifest: null }),
      ),
    p,
  );
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const b = (await page.getByLabel('Timeline frames').boundingBox())!;
  await page.mouse.click(b.x + 9, b.y + 40);
  await page.keyboard.down('Shift');
  await page.mouse.click(b.x + 3 * 18 + 9, b.y + 40);
  await page.keyboard.up('Shift');
  await openPropertyGroups(page);
  await page.getByText('Multi-layer frame edits', { exact: true }).click();
  await openPropertyGroups(page);
  await page.getByLabel('Batch layer Top', { exact: true }).check();
  await openPropertyGroups(page);
  await page.getByLabel('Batch layer Bottom', { exact: true }).check();
  await openPropertyGroups(page);
  await page.getByLabel('Move multiple frames', { exact: true }).check();
  await openPropertyGroups(page);
  await page.getByLabel('Pick multi-frame objects', { exact: true }).check();
  const stage = page.getByLabel('Drawing stage', { exact: true });
  const box = (await stage.boundingBox())!,
    zoom = Number(await page.locator('select[aria-label="Zoom"]').inputValue());
  const clickWorld = async (x: number, y: number) =>
    page.mouse.click(
      box.x + box.width / 2 + (x - p.width / 2) * zoom,
      box.y + box.height / 2 + (y - p.height / 2) * zoom,
    );
  const read = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  await clickWorld(470, 270);
  await openPropertyGroups(page);
  await page.getByLabel('Multi-frame X offset', { exact: true }).fill('10');
  await openPropertyGroups(page);
  await page.getByRole('button', { name: 'Move multi-frame artwork', exact: true }).click();
  let result = await read();
  expect(result.layers[0]).toEqual(p.layers[0]);
  expect(result.layers[1].keys[0].shapes[0].x).toBe(450);
  await stage.focus();
  await page.keyboard.press('Control+z');
  expect(await read()).toEqual(p);
  await clickWorld(470, 270);
  await page.keyboard.down('Alt');
  await clickWorld(470, 270);
  await page.keyboard.up('Alt');
  await openPropertyGroups(page);
  await page.getByRole('button', { name: 'Move multi-frame artwork', exact: true }).click();
  result = await read();
  expect(result.layers[0].keys[0].shapes[0].x).toBe(450);
  expect(result.layers[1]).toEqual(p.layers[1]);
  await stage.focus();
  await page.keyboard.press('Control+z');
  expect(await read()).toEqual(p);
});

test('range retiming stretches and compresses checked tracks with blank timing and atomic undo', async ({
  page,
}) => {
  const p = newProject();
  p.duration = 10;
  const art = {
    id: 'paint',
    kind: 'rectangle' as const,
    x: 20,
    y: 20,
    width: 30,
    height: 30,
    rotation: 0,
    fill: '#ff0000',
    stroke: '#000000',
    strokeWidth: 0,
    points: [],
  };
  p.layers[0].keys = [
    { frame: 0, shapes: [art] },
    { frame: 3, shapes: [] },
    { frame: 5, shapes: [{ ...art, id: 'later' }] },
  ];
  const other = newLayer('Other');
  other.keys = [
    { frame: 0, shapes: [{ ...art, id: 'other' }] },
    { frame: 4, shapes: [] },
  ];
  p.layers.push(other);
  await page.addInitScript(
    (p) =>
      localStorage.setItem(
        'splash-recovery-v1',
        JSON.stringify({ project: p, folder: null, manifest: null }),
      ),
    p,
  );
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const read = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  const before = await read();
  const select = async (start: number, end: number) => {
    const b = (await page.getByLabel('Timeline frames').boundingBox())!;
    await page.mouse.click(b.x + start * 18 + 9, b.y + 64);
    await page.keyboard.down('Shift');
    await page.mouse.click(b.x + end * 18 + 9, b.y + 64);
    await page.keyboard.up('Shift');
  };
  const undo = async () => {
    await page.getByLabel('Drawing stage').focus();
    await page.keyboard.press('Control+z');
  };
  await select(1, 6);
  await page.getByLabel('Retimed range length', { exact: true }).fill('12');
  await page.getByRole('button', { name: 'Retime frame range', exact: true }).click();
  const stretched = await read();
  expect(stretched.duration).toBe(16);
  expect(stretched.layers[0].keys.map((k) => k.frame)).toEqual([0, 1, 5, 9, 13]);
  expect(stretched.layers[0].keys[1].shapes).toEqual(before.layers[0].keys[0].shapes);
  expect(stretched.layers[1]).toEqual(before.layers[1]);
  await expect(page.getByText('Frames 2–13 · 12 selected', { exact: true })).toBeVisible();
  await undo();
  expect(await read()).toEqual(before);
  await select(1, 6);
  await openPropertyGroups(page);
  await page.getByText('Multi-layer frame edits', { exact: true }).click();
  await openPropertyGroups(page);
  await page.getByRole('button', { name: 'Select all timeline layers', exact: true }).click();
  await openPropertyGroups(page);
  await page.getByRole('button', { name: 'Retime frames on selected layers', exact: true }).click();
  const batch = await read();
  expect(batch.duration).toBe(16);
  expect(batch.layers[0].keys).toEqual(stretched.layers[0].keys);
  expect(batch.layers[1].keys.map((k) => k.frame)).toEqual([0, 1, 7, 13]);
  await page.getByLabel('Retimed range length', { exact: true }).fill('6');
  await openPropertyGroups(page);
  await page.getByRole('button', { name: 'Retime frames on selected layers', exact: true }).click();
  const compressed = await read();
  expect(compressed.duration).toBe(16);
  expect(compressed.layers[0].keys.map((k) => k.frame)).toEqual([0, 1, 3, 5, 7, 10]);
  expect(compressed.layers[1].keys.map((k) => k.frame)).toEqual([0, 1, 4, 7, 10]);
  expect(compressed.layers.every((l) => l.keys.at(-1)!.shapes.length === 0)).toBe(true);
  await undo();
  expect(await read()).toEqual(batch);
  await page.keyboard.press('Control+Shift+z');
  expect(await read()).toEqual(compressed);
  await select(1, 6);
  await page.getByLabel('Retimed range length', { exact: true }).fill('1');
  await openPropertyGroups(page);
  await page.getByRole('button', { name: 'Retime frames on selected layers', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('collapse keyframes');
  expect(await read()).toEqual(compressed);
});

test('remembered multi-frame pivot survives recovery and undo without changing artwork', async ({
  page,
}) => {
  await page.addInitScript((p) => {
    if (!localStorage.getItem('splash-recovery-v1'))
      localStorage.setItem(
        'splash-recovery-v1',
        JSON.stringify({ project: p, folder: null, manifest: null }),
      );
  }, newProject());
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const timelineBox = (await page.getByLabel('Timeline frames').boundingBox())!;
  await page.mouse.click(timelineBox.x + 9, timelineBox.y + 40);
  await openPropertyGroups(page);
  await page.getByLabel('Move multiple frames', { exact: true }).check();
  await openPropertyGroups(page);
  const x = page.getByLabel('Multi-frame pivot X', { exact: true });
  await openPropertyGroups(page);
  const y = page.getByLabel('Multi-frame pivot Y', { exact: true });
  await x.fill('-40.5');
  await y.fill('125');
  await openPropertyGroups(page);
  await page.getByRole('button', { name: 'Remember pivot', exact: true }).click();
  const read = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  const saved = await read();
  expect(saved.multiFramePivot).toEqual({ x: -40.5, y: 125 });
  await page.getByLabel('Drawing stage', { exact: true }).focus();
  await page.keyboard.press('Control+z');
  expect((await read()).multiFramePivot).toBeUndefined();
  await expect(x).toHaveValue('0');
  await page.keyboard.press('Control+Shift+z');
  expect(await read()).toEqual(saved);
  await page.reload();
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const reopenedBox = (await page.getByLabel('Timeline frames').boundingBox())!;
  await page.mouse.click(reopenedBox.x + 9, reopenedBox.y + 40);
  await openPropertyGroups(page);
  await page.getByLabel('Move multiple frames', { exact: true }).check();
  await openPropertyGroups(page);
  await page.getByLabel('Multi-frame transform handles', { exact: true }).check();
  await expect(x).toHaveValue('-40.5');
  await expect(y).toHaveValue('125');
  await openPropertyGroups(page);
  await page.getByRole('button', { name: 'Forget saved pivot', exact: true }).click();
  expect((await read()).multiFramePivot).toBeUndefined();
  expect((await read()).layers).toEqual(saved.layers);
});

test('key every frame materializes a selected range across layers with one undo', async ({
  page,
}) => {
  const p = newProject();
  p.duration = 10;
  const art = {
    id: 'art',
    kind: 'rectangle' as const,
    x: 20,
    y: 20,
    width: 30,
    height: 30,
    rotation: 0,
    fill: '#ff0000',
    stroke: '#000000',
    strokeWidth: 0,
    points: [],
  };
  p.layers[0].keys = [
    { frame: 0, shapes: [art] },
    { frame: 3, shapes: [] },
    { frame: 6, shapes: [{ ...art, id: 'later' }] },
  ];
  const other = newLayer('Other');
  other.keys = [{ frame: 0, shapes: [{ ...art, id: 'other' }] }];
  p.layers.push(other);
  await page.addInitScript(
    (project) =>
      localStorage.setItem(
        'splash-recovery-v1',
        JSON.stringify({ project, folder: null, manifest: null }),
      ),
    p,
  );
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const read = () =>
      page.evaluate(
        () => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project,
      ),
    before = await read();
  const b = (await page.getByLabel('Timeline frames').boundingBox())!;
  await page.mouse.click(b.x + 18 + 9, b.y + 64);
  await page.keyboard.down('Shift');
  await page.mouse.click(b.x + 4 * 18 + 9, b.y + 64);
  await page.keyboard.up('Shift');
  await openPropertyGroups(page);
  await page.getByText('Multi-layer frame edits', { exact: true }).click();
  await openPropertyGroups(page);
  await page.getByRole('button', { name: 'Select all timeline layers', exact: true }).click();
  await page
    .getByRole('button', { name: 'Key every frame on selected layers', exact: true })
    .click();
  const after = await read();
  expect(after.duration).toBe(10);
  expect(after.layers[0].keys.map((k) => k.frame)).toEqual([0, 1, 2, 3, 4, 6]);
  expect(after.layers[0].keys[4].shapes).toEqual([]);
  expect(after.layers[1].keys.map((k) => k.frame)).toEqual([0, 1, 2, 3, 4]);
  expect(after.layers[1].keys[4].shapes).toEqual(before.layers[1].keys[0].shapes);
  await page.getByLabel('Drawing stage').focus();
  await page.keyboard.press('Control+z');
  expect(await read()).toEqual(before);
  await page.keyboard.press('Control+Shift+z');
  expect(await read()).toEqual(after);
});

test('distribute artwork rejects changing stack order without recovery or history changes', async ({
  page,
}) => {
  const p = newProject();
  const a = {
    id: 'a',
    kind: 'rectangle' as const,
    x: 50,
    y: 40,
    width: 60,
    height: 45,
    rotation: 0,
    fill: '#ff0000',
    stroke: '#000000',
    strokeWidth: 0,
    points: [],
  };
  const b = { ...a, id: 'b', fill: '#0000ff' };
  p.layers[0].keys = [
    { frame: 0, shapes: [a, b] },
    { frame: 3, shapes: [b, a] },
  ];
  await page.addInitScript(
    (p) =>
      localStorage.setItem(
        'splash-recovery-v1',
        JSON.stringify({ project: p, folder: null, manifest: null }),
      ),
    p,
  );
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes' }).click();
  const read = () => page.evaluate(() => localStorage.getItem('splash-recovery-v1'));
  const before = await read();
  const timeline = (await page.getByLabel('Timeline frames').boundingBox())!;
  await page.mouse.click(timeline.x + 9, timeline.y + 40);
  await layerAction(page, 'Distribute artwork to layers');
  await expect(page.getByRole('alert')).toContainText(
    'Error: Artwork changes stacking order across keys. Separate layers cannot preserve it.',
  );
  expect(await read()).toBe(before);
  await page.getByLabel('Drawing stage').focus();
  await page.keyboard.press('Control+z');
  expect(await read()).toBe(before);
});

for (const mode of ['object', 'merge', 'merge-affine'] as const) {
  test(`motion in-betweens generate editable ${mode} frames with atomic undo`, async ({ page }) => {
    const p = newProject();
    p.duration = 8;
    p.layers[0].drawingMode = mode === 'object' ? 'object' : 'merge';
    const a: Vector = {
      id: 'motion',
      kind: 'rectangle' as const,
      x: 20,
      y: 40,
      width: 50,
      height: 40,
      rotation: 350,
      fill: '#ff0000',
      stroke: '#000000',
      strokeWidth: 0,
      points: [],
      transform: [1, 0.2, 0.3, 1] as [number, number, number, number],
    };
    p.layers[0].keys = [
      { frame: 0, shapes: [a] },
      { frame: 4, shapes: [{ ...a, x: 100, y: 80, rotation: -350, opacity: 0.2 }] },
      { frame: 6, shapes: [] },
    ];
    if (mode !== 'merge') {
      p.layers[0].keys[1].shapes[0].strokeWidth = 20;
      a.transform = [1, 0, 0, 1];
      p.layers[0].keys[1].shapes[0].transform = [3, 0, 2, 5];
    }
    if (mode === 'merge-affine') {
      a.kind = 'bezier';
      a.closed = true;
      a.nodes = [
        { x: 0, y: 0, out: { x: 20, y: 0 } },
        { x: 50, y: 0 },
        { x: 25, y: 40 },
      ];
      Object.assign(p.layers[0].keys[1].shapes[0], {
        kind: 'bezier',
        closed: true,
        nodes: [
          { x: 0, y: 20, out: { x: 20, y: 20 } },
          { x: 50, y: 0 },
          { x: 25, y: 40 },
        ],
      });
      p.layers[0].keys[1].shapes[0].fill = '#0000ff';
      p.layers[0].keys[1].shapes[0].stroke = '#00ff00';
    }
    if (mode === 'object') {
      const other = newLayer('Motion companion');
      other.keys = JSON.parse(JSON.stringify(p.layers[0].keys));
      for (const key of other.keys) for (const shape of key.shapes) shape.id = 'companion';
      p.layers.push(other);
    }
    await page.addInitScript(
      (project) =>
        localStorage.setItem(
          'splash-recovery-v1',
          JSON.stringify({ project, folder: null, manifest: null }),
        ),
      p,
    );
    await page.goto('/');
    await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
    const read = () =>
      page.evaluate(
        () => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project,
      );
    const t = (await page.getByLabel('Timeline frames').boundingBox())!;
    await page.mouse.click(t.x + 9, t.y + 40);
    await page.keyboard.down('Shift');
    await page.mouse.click(t.x + 4 * 18 + 9, t.y + 40);
    await page.keyboard.up('Shift');
    await openPropertyGroups(page);
    await page.getByLabel('Motion easing', { exact: true }).selectOption('in');
    if (mode === 'merge') {
      await openPropertyGroups(page);
      await page.getByLabel('Motion easing', { exact: true }).selectOption('custom');
      await openPropertyGroups(page);
      for (const [key, value] of [
        ['X1', '0'],
        ['X2', '0'],
        ['Y1', String(1 / 3)],
        ['Y2', String(2 / 3)],
      ])
        await page.getByLabel(`Motion easing ${key}`, { exact: true }).fill(value);
    }
    await openPropertyGroups(page);
    if (mode !== 'merge')
      await page.getByLabel('Motion interpolate scale and skew', { exact: true }).check();
    if (mode === 'merge-affine') {
      await openPropertyGroups(page);
      await page.getByLabel('Motion interpolate paint colors', { exact: true }).check();
      await openPropertyGroups(page);
      await page.getByLabel('Motion interpolate curve nodes', { exact: true }).check();
    }
    if (mode === 'object') {
      await openPropertyGroups(page);
      await page.getByLabel('Motion rotation', { exact: true }).selectOption('clockwise');
      await openPropertyGroups(page);
      await page.getByLabel('Motion rotation extra turns', { exact: true }).fill('1');
      await openPropertyGroups(page);
      await page.getByLabel('Motion path', { exact: true }).check();
      await openPropertyGroups(page);
      await page.getByLabel('Motion path even distance', { exact: true }).check();
      await openPropertyGroups(page);
      await page.getByLabel('Motion path Start Y', { exact: true }).fill('0');
      await openPropertyGroups(page);
      await page.getByLabel('Motion path End Y', { exact: true }).fill('0');
      await openPropertyGroups(page);
      await page.getByText('Multi-layer frame edits', { exact: true }).click();
      await openPropertyGroups(page);
      await page.getByRole('button', { name: 'Select all timeline layers', exact: true }).click();
    }
    const generate = page.getByRole('button', {
      name:
        mode === 'object' ? 'Generate motion on selected layers' : 'Generate motion in-betweens',
      exact: true,
    });
    if (mode === 'object') {
      await openPropertyGroups(page);
      // Extra turns is a whole-number field, so a fraction is rounded on entry.
      await page.getByLabel('Motion rotation extra turns', { exact: true }).fill('0.5');
      await page.getByLabel('Motion rotation extra turns', { exact: true }).press('Tab');
      await expect(page.getByLabel('Motion rotation extra turns', { exact: true })).not.toHaveValue('0.5');
      await openPropertyGroups(page);
      await page.getByLabel('Motion rotation extra turns', { exact: true }).fill('1');
      await openPropertyGroups(page);
      await page.getByLabel('Motion path Start X', { exact: true }).fill('');
      await generate.click();
      await expect(page.getByRole('alert')).toContainText('finite numbers');
      expect(await read()).toEqual(p);
      await openPropertyGroups(page);
      await page.getByLabel('Motion path Start X', { exact: true }).fill('0');
    }
    if (mode === 'merge') {
      await openPropertyGroups(page);
      // Easing handles are limited to 0–1, so an out-of-range entry is clamped.
      await page.getByLabel('Motion easing X1', { exact: true }).fill('1.1');
      await page.getByLabel('Motion easing X1', { exact: true }).press('Tab');
      await expect(page.getByLabel('Motion easing X1', { exact: true })).toHaveValue('1');
      await openPropertyGroups(page);
      await page.getByLabel('Motion easing X1', { exact: true }).fill('0');
    }
    if (mode !== 'merge') {
      await generate.click();
      await expect(page.getByRole('alert')).toContainText('enabled motion properties');
      expect(await read()).toEqual(p);
      await openPropertyGroups(page);
      await page.getByLabel('Motion interpolate stroke width', { exact: true }).check();
    }
    await generate.click();
    const after = await read(),
      keys = after.layers[0].keys;
    expect(keys.map((k) => k.frame)).toEqual([0, 1, 2, 3, 4, 6]);
    const progress = mode === 'merge' ? Math.cbrt(0.5) : 0.25;
    const middle = keys[2].shapes[0];
    expect(middle.strokeWidth).toBeCloseTo(mode === 'merge' ? 0 : 20 * progress);
    expect(middle.x).toBeCloseTo(
      mode === 'object' ? 40 : 20 + 80 * progress,
      mode === 'object' ? 2 : 10,
    );
    expect(middle.y).toBeCloseTo(
      mode === 'object' ? 50 : 40 + 40 * progress,
      mode === 'object' ? 2 : 10,
    );
    expect(middle.rotation).toBeCloseTo(350 + (mode === 'object' ? 380 : 20) * progress, 10);
    expect(middle.opacity).toBeCloseTo(1 - 0.8 * progress, 10);
    expect({
      ...middle,
      x: a.x,
      y: a.y,
      rotation: a.rotation,
      opacity: undefined,
      nodes: a.nodes,
      transform: a.transform,
      fill: a.fill,
      stroke: a.stroke,
      strokeWidth: a.strokeWidth,
    }).toEqual(a);
    if (mode === 'merge-affine')
      expect(middle.nodes).toEqual([
        { x: 0, y: 5, out: { x: 20, y: 5 } },
        { x: 50, y: 0 },
        { x: 25, y: 40 },
      ]);
    expect(middle.fill).toBe(mode === 'merge-affine' ? '#bf0040' : a.fill);
    expect(middle.stroke).toBe(mode === 'merge-affine' ? '#004000' : a.stroke);
    expect(middle.transform).toEqual(mode !== 'merge' ? [1.5, 0, 0.5, 2] : a.transform);
    expect(keys[0]).toEqual(p.layers[0].keys[0]);
    expect(keys[4]).toEqual(p.layers[0].keys[1]);
    expect(keys[5]).toEqual(p.layers[0].keys[2]);
    expect(after.duration).toBe(8);
    if (mode === 'object') {
      expect(after.layers[1].keys.map((k) => k.frame)).toEqual([0, 1, 2, 3, 4, 6]);
      expect(after.layers[1].keys[2].shapes[0]).toEqual({ ...keys[2].shapes[0], id: 'companion' });
    }
    await generate.click();
    await expect(page.getByRole('alert')).toContainText('overwrite intermediate keys');
    expect(await read()).toEqual(after);
    await page.getByLabel('Drawing stage').focus();
    await page.keyboard.press('Control+z');
    expect(await read()).toEqual(p);
    await page.keyboard.press('Control+Shift+z');
    expect(await read()).toEqual(after);
  });
}

for (const mode of ['object', 'merge'] as const) {
  test(`distribute artwork to layers preserves ${mode} exposure history and undo`, async ({
    page,
  }) => {
    const p = newProject();
    p.duration = 9;
    p.folders = [{ id: 'folder', name: 'Scene' }];
    const source = p.layers[0];
    source.folderId = 'folder';
    source.drawingMode = mode;
    const a = {
      id: 'a',
      kind: 'rectangle' as const,
      x: 50,
      y: 40,
      width: 60,
      height: 45,
      rotation: 18,
      fill: '#ff0000',
      stroke: '#000000',
      strokeWidth: 0,
      points: [],
      transform: [1, 0.2, 0.3, 1] as [number, number, number, number],
    };
    const b = {
      ...a,
      id: 'b',
      x: 80,
      fill: '#0000ff',
      ...(mode === 'object' ? { groups: ['outer', 'inner'] } : {}),
    };
    const c = {
      ...a,
      id: 'c',
      x: 150,
      fill: '#00ff00',
      ...(mode === 'object' ? { groups: ['outer'] } : {}),
    };
    source.keys = [
      { frame: 0, shapes: [a, b, c] },
      { frame: 3, shapes: [] },
      { frame: 5, shapes: [{ ...a, x: 100 }, b, c] },
    ];
    const neighbor = newLayer('Unchanged');
    p.layers.push(neighbor);
    await page.addInitScript(
      (p) =>
        localStorage.setItem(
          'splash-recovery-v1',
          JSON.stringify({ project: p, folder: null, manifest: null }),
        ),
      p,
    );
    await page.goto('/');
    await page.getByRole('button', { name: 'Recover changes' }).click();
    const read = () =>
      page.evaluate(
        () => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project,
      );
    const timeline = (await page.getByLabel('Timeline frames').boundingBox())!;
    await page.mouse.click(timeline.x + 9, timeline.y + 64);
    const stagePixels = await page.getByLabel('Drawing stage').screenshot();
    await layerAction(page, 'Distribute artwork to layers');
    const result = await read();
    await expect(async () =>
      expect(await page.getByLabel('Drawing stage').screenshot()).toEqual(stagePixels),
    ).toPass();
    const distributed = result.layers.slice(0, -1);
    expect(distributed).toHaveLength(mode === 'object' ? 2 : 3);
    expect(result.layers.at(-1)).toEqual(neighbor);
    expect(result.duration).toBe(p.duration);
    expect(distributed[0].id).toBe(source.id);
    expect(new Set(distributed.map((l) => l.id)).size).toBe(distributed.length);
    for (let i = 0; i < source.keys.length; i++) {
      expect(distributed.flatMap((l) => l.keys[i].shapes)).toEqual(source.keys[i].shapes);
      expect(
        distributed.every(
          (l) =>
            l.keys[i].frame === source.keys[i].frame &&
            l.folderId === 'folder' &&
            l.drawingMode === mode,
        ),
      ).toBe(true);
    }
    await page.getByLabel('Drawing stage').focus();
    await page.keyboard.press('Control+z');
    expect(await read()).toEqual(p);
    await page.keyboard.press('Control+Shift+z');
    expect(await read()).toEqual(result);
  });
}
