import { expect, it, vi } from 'vitest';
import { newProject, validateProject, type Vector } from '../packages/document/src';
import { copyVectors, ungroupVectors } from '../packages/document/src/groups';
import { groupDrawingPaint } from '../packages/geometry/src/symbols';
import { renderData } from '../packages/stage/src/render-data';
import { paintBoxBlur } from '../packages/stage/src/box-blur';
import { blendModes, type BlendMode } from '../packages/document/src/blend-modes';
import { validateSymbolMotionEffects } from '../packages/document/src/symbol-effects';
import { softwareBlend } from '../packages/stage/src/software-blend';
import { MAX_BLUR_RADIUS } from '../packages/document/src/blur';

const shape: Vector = {
  id: 'paint',
  kind: 'rectangle',
  x: 0,
  y: 0,
  width: 20,
  height: 20,
  rotation: 0,
  fill: '#ff0000',
  stroke: '#000000',
  strokeWidth: 0,
  points: [],
  blurRadius: 4,
};

it('validates the persisted radius and retains prior drawings with no filter', () => {
  const p = newProject();
  for (const radius of [undefined, 1, 32, 100, MAX_BLUR_RADIUS, {x: 0, y: 100}, {x: 0, y: 0}]) {
    p.layers[0].keys[0].shapes = [{ ...shape, blurRadius: radius }];
    expect(validateProject(p)).toEqual(p);
  }
  for (const radius of [-1, 0, 0.5, MAX_BLUR_RADIUS + 1, NaN, Infinity,
    {x: 0, y: -1}, {x: 1.5, y: 0}, {x: 0, y: MAX_BLUR_RADIUS + 1}]) {
    p.layers[0].keys[0].shapes = [{ ...shape, blurRadius: radius }];
    expect(() => validateProject(p)).toThrow(/blur radius/);
  }
});

it('admits the last scratch pixel and rejects an excess before allocating or drawing', () => {
  const view = {
    a: 1,
    b: 0,
    c: 0,
    d: 1,
    e: 0,
    f: 0,
    translate() {
      return this;
    },
    rotate() {
      return this;
    },
  };
  const allocate = vi.fn(() => {
    throw Error('allocation reached');
  });
  const target = {
    canvas: { width: 20, height: 20, ownerDocument: { createElement: allocate } },
    getTransform: () => view,
  };
  const paint = vi.fn();
  const capacity = 64 * 1024 * 1024 - 400 - 3 * 28 * 28 - 8 * 28;
  const run = (pixels: number) =>
    paintBoxBlur(target as unknown as CanvasRenderingContext2D, renderData(shape), paint, pixels);
  expect(() => run(capacity + 1)).toThrow(/budget/);
  expect(allocate).not.toHaveBeenCalled();
  expect(() => run(capacity)).toThrow('allocation reached');
  Object.assign(target,{maskReservedPixels:capacity+1});
  expect(() => run(0)).toThrow(/budget/);
  expect(allocate).toHaveBeenCalledTimes(1);
  expect(paint).not.toHaveBeenCalled();
});

it('keeps isolated blur and source geometry intact when a Boolean merge is requested', async () => {
  const { mergeVectors } = await import('../packages/geometry/src/merge');
  const source = structuredClone(shape);
  expect(() => mergeVectors([source])).toThrow(/Remove drawing blur/);
  expect(source).toEqual(shape);
});

it.each(blendModes)('accepts %s on drawings, groups, and symbols', (blendMode) => {
  const project = newProject();
  project.symbols = [{ id: 'pair', name: 'Pair', width: 20, height: 20, shapes: [shape] }];
  const drawing = { ...shape, blendMode };
  const group = { ...shape, id: 'grouped', groups: ['group'], groupBlur: { group: 'group', radius: 0, blendMode } };
  const placed: Vector = { ...shape, id: 'placed', kind: 'symbol', symbolId: 'pair', blurRadius: undefined, instanceBlend: blendMode };
  project.layers[0].keys[0].shapes = [drawing, group, placed];
  expect(validateProject(project)).toEqual(project);
  expect(() => validateSymbolMotionEffects(placed)).not.toThrow();
});

it('rejects unknown drawing blends and retains the existing merge guard', async () => {
  const project = newProject();
  const art: Vector = {...shape, blendMode: 'multiply'};
  project.layers[0].keys[0].shapes = [art];
  const {mergeVectors}=await import('../packages/geometry/src/merge');
  expect(()=>mergeVectors([art])).toThrow(/Normal blending/);
  Object.assign(art,{blendMode:'unknown'});
  expect(()=>validateProject(project)).toThrow(/blend mode/);
});

it('validates a graphic instance radius independently of vector blur',()=>{
  const p=newProject();
  p.layers[0].drawingMode='object';
  p.symbols=[{id:'pair',name:'Pair',width:20,height:20,shapes:[shape]}];
  const placed:Vector={...shape,kind:'symbol',symbolId:'pair',blurRadius:undefined,instanceBlur:{x:100,y:0}};
  p.layers[0].keys[0].shapes=[placed];
  expect(validateProject(p)).toEqual(p);
  for(const radius of [0,-1,.5,MAX_BLUR_RADIUS+1,Infinity,NaN]){
    placed.instanceBlur=radius;
    expect(()=>validateProject(p)).toThrow(/symbol blur radius/);
  }
  p.layers[0].keys[0].shapes=[{...shape,instanceBlur:1}];
  expect(()=>validateProject(p)).toThrow(/symbol blur radius/);
});

it('accounts for the enclosing raster before allocating a graphic group tile',()=>{
  const tile=vi.fn(()=>{throw Error('Unexpected allocation')});
  const target={canvas:{width:100,height:80,ownerDocument:{createElement:tile}},
    getTransform:()=>({a:1,b:0,c:0,d:1,e:0,f:0}),maskReservedPixels:64*1024*1024-8000};
  expect(()=>paintBoxBlur(target as unknown as CanvasRenderingContext2D,
    {blurRadius:2,opacity:.5,worldBounds:{left:0,right:20,top:0,bottom:20}},()=>{},0)).toThrow(/budget/);
  expect(tile).not.toHaveBeenCalled();
});

it('keeps copied group blur local and removes it on ungroup',()=>{
  const a={...shape,groups:['pair'],groupBlur:{group:'pair',radius:4}};
  const b={...a,id:'second'};
  const copies=copyVectors([a,b],0);
  expect(copies[0].groupBlur?.group).toBe(copies[0].groups[0]);
  expect(copies[0].groups[0]).not.toBe('pair');
  expect(groupDrawingPaint([a,b,...copies])).toHaveLength(2);
  ungroupVectors(copies,[copies[0].id],[]);
  expect(copies.every(s=>!s.groupBlur)).toBe(true);
  expect(a.groupBlur).toEqual({group:'pair',radius:4});
  const p=newProject();
  for(const radius of [0,NaN,Infinity,1.25,MAX_BLUR_RADIUS+1]){
    p.layers[0].keys[0].shapes=[{...a,groupBlur:{group:'pair',radius}}];
    expect(()=>validateProject(p)).toThrow(/group blur/);
  }
});

it('isolates serialized members of one directional group blur in a single pass', () => {
  const groupBlur = { group: 'pair', radius: { x: 140, y: 0 } };
  const first = { ...shape, groups: ['pair'], groupBlur };
  const second = structuredClone({ ...first, id: 'other', x: 20 });
  const p = newProject();
  p.layers[0].keys[0].shapes = [first, second];
  expect(validateProject(p)).toEqual(p);
  expect(groupDrawingPaint([first, second])).toMatchObject([{
    kind: 'masked-symbol', blurRadius: { x: 140, y: 0 }, layers: [{ items: [first, second] }],
  }]);
  const noBlur = [first, second].map(shape => ({
    ...shape, groupBlur: { ...shape.groupBlur, radius: { x: 0, y: 0 } },
  }));
  expect(groupDrawingPaint(noBlur)).toEqual(noBlur);
});

it('accepts placement blends only for symbol instances and rejects unknown modes',()=>{
  const project=newProject(),art={...shape,blurRadius:undefined};
  project.symbols=[{id:'pair',name:'Pair',width:20,height:20,shapes:[art]}];
  const placed:Vector={...art,kind:'symbol',symbolId:'pair',instanceBlend:'screen'};
  project.layers[0].keys[0].shapes=[placed];
  expect(validateProject(project)).toEqual(project);
  Object.assign(placed,{instanceBlend:'unknown'});
  expect(()=>validateProject(project)).toThrow(/symbol blend mode/);
  expect(()=>validateSymbolMotionEffects(placed)).toThrow(/symbol motion blend mode/);
  project.layers[0].keys[0].shapes=[{...art,instanceBlend:'multiply'}];
  expect(()=>validateProject(project)).toThrow(/symbol blend mode/);
});

const softwareCases: [BlendMode, number[]][] = [
  ['linear-burn', [1, 0, 65]], ['darker-color', [192, 80, 96]],
  ['linear-dodge', [255, 208, 255]], ['lighter-color', [64, 128, 224]],
  ['vivid-light', [130, 53, 214]], ['linear-light', [193, 33, 161]],
  ['pin-light', [129, 128, 192]], ['hard-mix', [255, 0, 255]],
  ['subtract', [0, 48, 128]], ['divide', [85, 255, 255]],
  ['invert', [191, 127, 31]],
];

it.each(softwareCases)('%s blends color without changing source alpha or the backdrop', (mode, expected) => {
  const source = new Uint8ClampedArray([192, 80, 96, 127, 192, 80, 96, 127, 0, 0, 0, 0]);
  const backdrop = new Uint8ClampedArray([64, 128, 224, 255, 0, 0, 0, 0, 64, 128, 224, 255]);
  const originalBackdrop = backdrop.slice();
  softwareBlend(mode)!(source, backdrop);
  expect([...source]).toEqual([...expected, 127, 192, 80, 96, 127, 0, 0, 0, 0]);
  expect(backdrop).toEqual(originalBackdrop);
});

it('weights the blended source color by backdrop opacity', () => {
  const source = new Uint8ClampedArray([192, 80, 96, 128]);
  softwareBlend('subtract')!(source, new Uint8ClampedArray([64, 128, 224, 128]));
  expect([...source]).toEqual([96, 64, 112, 128]);
});

it('charges for the two software blend readbacks before allocating', () => {
  const allocate = vi.fn(() => { throw Error('allocation reached'); });
  const target = {
    canvas: { width: 20, height: 20, ownerDocument: { createElement: allocate } },
    getTransform: () => ({ a: 1, b: 0, c: 0, d: 1 }),
  } as unknown as CanvasRenderingContext2D;
  const paint = (decoded: number) =>
    paintBoxBlur(target, { blurRadius: 0, opacity: 1, blendMode: 'linear-dodge' }, vi.fn(), decoded);
  const available = 64 * 1024 * 1024 - 4 * 400;
  expect(() => paint(available + 1)).toThrow(/budget/);
  expect(allocate).not.toHaveBeenCalled();
  expect(() => paint(available)).toThrow('allocation reached');
});

it('validates group blend and blur independently and copies their shared owner',()=>{
  const p=newProject(), a:Vector={...shape,groups:['pair'],groupBlur:{group:'pair',radius:0,blendMode:'screen'}};
  const b={...a,id:'second'};
  p.layers[0].keys[0].shapes=[a,b];
  expect(validateProject(p)).toEqual(p);
  const copies=copyVectors([a,b],0);
  expect(groupDrawingPaint(copies)).toMatchObject([{kind:'masked-symbol',drawingGroup:true,blurRadius:0,blendMode:'screen'}]);
  expect(copies[0].groupBlur?.group).toBe(copies[0].groups[0]);
  Object.assign(a.groupBlur!,{blendMode:'bad'});
  expect(()=>validateProject(p)).toThrow(/group blur/);
  Object.assign(a.groupBlur!,{blendMode:'multiply',radius:-1});
  expect(()=>validateProject(p)).toThrow(/group blur/);
});

it('admits finite symbol tint amounts with RGB colors, including dormant zero strength',()=>{
  const project=newProject(), art={...shape,blurRadius:undefined};
  project.symbols=[{id:'pair',name:'Pair',width:20,height:20,shapes:[art]}];
  const instance:Vector={...art,kind:'symbol',symbolId:'pair'};
  project.layers[0].keys[0].shapes=[instance];
  for(const amount of [0,.5,1]){
    instance.instanceTint={color:'#00Ff80',amount};
    expect(validateProject(project)).toEqual(project);
  }
  for(const tint of [{color:'#fff',amount:1},{color:'#ffffff80',amount:1},
    ...[-1,1.01,NaN,Infinity].map(amount=>({color:'#ffffff',amount}))]){
    instance.instanceTint=tint;
    expect(()=>validateProject(project)).toThrow(/symbol tint/);
  }
  project.layers[0].keys[0].shapes=[{...art,instanceTint:{color:'#ffffff',amount:.5}}];
  expect(()=>validateProject(project)).toThrow(/symbol tint/);
});

it('charges the additional tint readback even when blur is zero',()=>{
  const allocate=vi.fn(()=>{throw Error('allocation reached');});
  const target={canvas:{width:20,height:20,ownerDocument:{createElement:allocate}},
    getTransform:()=>({a:1,b:0,c:0,d:1,e:0,f:0})} as unknown as CanvasRenderingContext2D;
  const apply=(decoded:number)=>paintBoxBlur(target,{blurRadius:0,opacity:1,tint:{color:'#abcdef',amount:.25}},vi.fn(),decoded);
  const available=64*1024*1024-3*400;
  expect(()=>apply(available+1)).toThrow(/budget/);
  expect(allocate).not.toHaveBeenCalled();
  expect(()=>apply(available)).toThrow('allocation reached');
});

it('rejects malformed drawing and group tints and preserves the original paint during conversion',async()=>{
  const p=newProject(),art:Vector={...shape,blurRadius:undefined,tint:{color:'#0099ff',amount:.25}};
  p.layers[0].keys[0].shapes=[art];
  expect(validateProject(p)).toEqual(p);
  const {mergeVectors}=await import('../packages/geometry/src/merge');
  expect(()=>mergeVectors([art])).toThrow(/Remove drawing tint/);
  expect(art.fill).toEqual(shape.fill);
  for(const tint of [{color:'#fff',amount:.5},{color:'#123456',amount:NaN},{color:'#123456',amount:1.01}]){
    p.layers[0].keys[0].shapes=[{...art,tint}];expect(()=>validateProject(p)).toThrow(/drawing tint/);
    p.layers[0].keys[0].shapes=[{...art,groups:['pair'],groupBlur:{group:'pair',radius:0,tint}}];
    expect(()=>validateProject(p)).toThrow(/group blur/);
  }
  const dormant={...art,groups:['pair'],groupBlur:{group:'pair',radius:0,tint:{color:'#00ff00',amount:0}}};
  expect(groupDrawingPaint([dormant])).toEqual([dormant]);
});

// A recording 2D context: tiles painted by paintBoxBlur are plain objects with the same calls.
function compositeTarget(layerGroup?: boolean) {
  const calls: unknown[][] = [];
  const context = (width: number, height: number): Record<string, unknown> => {
    const state: Record<string, unknown> = {
      canvas: { width, height, ownerDocument: { createElement: () => {
        const tile = { width: 0, height: 0, getContext: () => context(tile.width, tile.height) };
        return tile;
      } } },
      globalAlpha: 1, globalCompositeOperation: 'source-over',
      getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
      getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }),
    };
    return new Proxy(state, {
      get: (target, key: string) => key in target || key === 'layerGroup' || key === 'maskReservedPixels' ? target[key] : (...args: unknown[]) => { calls.push([key, target.globalCompositeOperation, ...args.slice(5)]); },
      set: (target, key: string, value) => { target[key] = value; return true; },
    });
  };
  const target = context(20, 20);
  if (layerGroup !== undefined) target.layerGroup = layerGroup;
  return { target: target as unknown as CanvasRenderingContext2D, calls };
}
const blended = (blendMode: BlendMode) => ({ blurRadius: 0, opacity: 1, blendMode, worldBounds: { left: 2, top: 2, right: 12, bottom: 12 } });

it('draws Darken with the canvas operator and Layer as one flattened picture', () => {
  for (const [mode, operator] of [['darken', 'darken'], ['layer', 'source-over']] as const) {
    const { target, calls } = compositeTarget();
    let inside: unknown;
    paintBoxBlur(target, blended(mode), (tile) => { inside = (tile as unknown as { layerGroup: boolean }).layerGroup; }, 0);
    expect(calls.filter(([name]) => name === 'drawImage')).toEqual([['drawImage', operator, 0, 0, 14, 14]]);
    // Only a Layer picture is a surface that Alpha and Erase can cut into.
    expect(inside).toBe(mode === 'layer');
  }
});

it('cuts Alpha and Erase into a Layer parent and draws nothing without one', () => {
  for (const mode of ['alpha', 'erase'] as const) {
    const outside = compositeTarget();
    const paint = vi.fn();
    paintBoxBlur(outside.target, blended(mode), paint, 0);
    expect(paint).not.toHaveBeenCalled();
    expect(outside.calls).toEqual([]);
    const flat = compositeTarget(false);
    paintBoxBlur(flat.target, blended(mode), paint, 0);
    expect(flat.calls).toEqual([]);
  }
  const erase = compositeTarget(true);
  paintBoxBlur(erase.target, blended('erase'), () => {}, 0);
  expect(erase.calls.filter(([name]) => name === 'drawImage')).toEqual([['drawImage', 'destination-out', 0, 0, 14, 14]]);
  expect(erase.calls.some(([name]) => name === 'clip')).toBe(false);
  // Alpha keeps only what the object covers, so it is confined to the object's own tile.
  const alpha = compositeTarget(true);
  paintBoxBlur(alpha.target, blended('alpha'), () => {}, 0);
  expect(alpha.calls.map(([name]) => name).filter((name) => ['rect', 'clip', 'drawImage'].includes(name as string))).toEqual(['rect', 'clip', 'drawImage']);
  expect(alpha.calls.find(([name]) => name === 'drawImage')).toEqual(['drawImage', 'destination-in', 0, 0, 14, 14]);
});
