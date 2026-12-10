import { inlineProjectBitmaps } from '../packages/document/src/bitmap-format';
import {
  convertToSymbol,
  symbolInstance,
  makeSymbolUnique,
  replaceSymbolArtwork,
  updateSymbolArtwork,
  updateSymbolTimeline,
} from '../packages/geometry/src/symbols';
import { createFolder, assignFolder } from '../packages/animation/src/folders';
import { duplicateLayer, positionLayer, layerDisplay } from '../packages/animation/src/layers';
import { afterEach, describe, expect, it } from 'vitest';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { newProject, id, type Vector } from '../packages/document/src';
import {
  createDirectory,
  NodeDirectoryStore,
  duplicateDirectory,
} from '../packages/document/src/node-store';
import { loadProject, saveProject, type DirectoryStore } from '../packages/document/src/storage';
import { prepareCreateLiveMotionSpans, captureLiveMotionTimeline } from '../packages/animation/src/live-motion';
import { newLayer } from '../packages/document/src';
import { liveSplitFixture } from './live-motion-split-fixture';
import {prepareMaskLayer,prepareMaskMember} from '../packages/document/src/mask-authoring';
const roots: string[] = [];
async function fixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'splash-test-'));
  roots.push(root);
  const project = path.join(root, 'Roundtrip.spl');
  await createDirectory(project);
  return { root, project, store: new NodeDirectoryStore(project) };
}
afterEach(async () => {
  for (const root of roots.splice(0)) await fs.rm(root, { recursive: true, force: true });
});
describe('real .spl directory persistence', () => {
  it('lists nested TypeScript files and protects changes made by another editor',async()=>{
    const {project,store}=await fixture(),file='scripts/game/player.ts';
    await store.commit(file,'export const hp=2;',null);
    const reopened=new NodeDirectoryStore(project);
    expect(await reopened.listScripts()).toEqual([file,'scripts/main.ts']);
    const original=await reopened.read(file);
    await reopened.commit(file,'export const hp=3;',original);
    await expect(store.commit(file,'stale',original)).rejects.toThrow('changed on disk');
    await expect(store.commit(file,'duplicate',null)).rejects.toThrow();
    for(const invalid of ['scripts/../outside.ts','scripts/con.ts','settings/config.ts','scripts/raw.json'])
      await expect(store.commit(invalid,'',null)).rejects.toThrow();
    expect(await reopened.read(file)).toBe('export const hp=3;');
  });
  it('manages script directories and files without overwriting a destination', async()=>{
    const {store}=await fixture();
    await store.scriptEntry('mkdir','scripts/ui',true);
    expect(await store.listScripts(true)).toContain('scripts/ui/');
    await store.commit('scripts/ui/button.ts','export class Button {}',null);
    await expect(store.scriptEntry('rename','scripts/ui/button.ts',false,'scripts/main.ts')).rejects.toThrow();
    await store.scriptEntry('rename','scripts/ui',true,'scripts/widgets');
    const file='scripts/widgets/button.ts';
    await expect(store.scriptEntry('delete',file,false,undefined,'stale')).rejects.toThrow();
    await store.scriptEntry('rename',file,false,'scripts/widgets/control.ts','export class Button {}');
    await store.scriptEntry('delete','scripts/widgets',true);
    expect(await store.listScripts(true)).toEqual(['scripts/main.ts']);
  });
  it('reopens independent live fill and stroke interval curves with sparse keys',async()=>{
    const {project,store}=await fixture();
    const p=liveSplitFixture((_project,span)=>{
      span.options={paint:true,strokeColor:true};
      span.fillColorKeys=[{offset:4,color:'#0000ff'}];
      span.fillKeyEases=[{kind:'cubic',x1:1/3,y1:0,x2:2/3,y2:0},'linear'];
      span.strokeColorKeys=[{offset:4,color:'#00ff00'}];
      span.strokeKeyEases=['out','linear'];
    });
    await saveProject(store,p,null);
    const reopened=(await loadProject(new NodeDirectoryStore(project))).project;
    expect(reopened).toEqual(p);
    expect(reopened.layers[0].keys.map(key=>key.frame)).toEqual([0,8,10]);
  });
  it('reopens independently eased live position intervals without baking sparse artwork',async()=>{
    const {project,store}=await fixture(),p=liveSplitFixture((_p,s)=>{
      s.xKeys=[{offset:4,value:72}];s.xKeyEases=[{kind:'cubic',x1:1/3,y1:0,x2:2/3,y2:0},'out'];
    });
    await saveProject(store,p,null);
    const recovered=(await loadProject(new NodeDirectoryStore(project))).project;
    expect(recovered).toEqual(p);expect(recovered.layers[0].keys.map(k=>k.frame)).toEqual([0,8,10]);
  });
  it('roundtrips separate matched gradient stop keys in a physical project',async()=>{
    const {project,store}=await fixture();
    const source=liveSplitFixture((p,span)=>{
      span.options={paint:true};
      for(const key of p.layers[0].keys.slice(0,2)) key.shapes[0].gradient={kind:'linear',from:{x:0,y:0},to:{x:20,y:0},stops:[{offset:0,color:'#000000'},{offset:1,color:'#ffffff'}]};
      span.gradientColorTracks=[{stop:0,keys:[{offset:3,color:'#ff0000'}]},{stop:1,keys:[{offset:5,color:'#00ff88'}],eases:['in',{kind:'cubic',x1:0.3,y1:0,x2:0.7,y2:1}]}];
    });
    await saveProject(store,source,null);
    expect((await loadProject(new NodeDirectoryStore(project))).project).toEqual(source);
  });
  it('roundtrips independent shear, rotation, scale, opacity, position, solid fill and stroke keys in a sparse live span', async () => {
    const { project, store } = await fixture();
    const original = liveSplitFixture((_p,span) => {
      span.options = { paint:true, strokeColor:true, affine:true };
      span.shearKeys = [{offset:2,value:-1.5},{offset:4,value:0}];
      span.rotationKeys = [{offset:2,value:-450},{offset:7,value:720}];
      span.scaleXKeys = [{offset:3,value:2}];
      span.sxKeyEases=['in','out'];span.syKeyEases=['out','linear'];
      span.shearKeyEases=[{kind:'cubic',x1:1/3,y1:0,x2:2/3,y2:0},'linear','out'];
      span.scaleYKeys = [{offset:5,value:0.5}];
      span.opacityKeys = [{offset:2,value:0},{offset:5,value:0.375}];
      span.xKeys = [{offset:2,value:-80.25}];
      span.yKeys = [{offset:6,value:42}];
      span.fillColorKeys = [{offset:3,color:'#Aa0088'}];
      span.strokeColorKeys = [{offset:5,color:'#00ff11'}];
    });
    await saveProject(store, original, null);
    expect((await loadProject(new NodeDirectoryStore(project))).project).toEqual(original);
  });
  it('roundtrips scene and symbol frame comments through a physical .spl directory', async () => {
    const { project, store } = await fixture();
    const p = newProject('Comments');
    p.duration = 8;
    p.layers[0].keys.push({ frame: 2, shapes: [] });
    p.frameComments = [{ frame: 2, text: 'Scene cue\nThen cut', layerId: p.layers[0].id }];
    p.symbols = [{
      id: 'clip', name: 'Clip', width: 12, height: 12,
      shapes: [{ id: 'art', kind: 'rectangle', x: 0, y: 0, width: 12, height: 12,
        rotation: 0, fill: '#ff0000', stroke: '#000000', strokeWidth: 0, points: [] }],
      timeline: { duration: 4, keys: [{ frame: 2, shapes: [] }],
        frameComments: [{ frame: 2, text: 'Local cue\nHold', layerId: '@base' }] },
    }];
    const saved = JSON.parse(await saveProject(store, p, null));
    expect(saved.document.frameComments).toEqual(p.frameComments);
    expect(saved.document.symbols[0].timeline.frameComments).toEqual(p.symbols[0].timeline?.frameComments);
    expect((await loadProject(new NodeDirectoryStore(project))).project).toEqual(p);
  });
  it('roundtrips editable vectors, timing and asset references through physical files', async () => {
    const { project, store } = await fixture();
    const p = newProject('Roundtrip');
    const shape: Vector = {
      id: id(),
      kind: 'path',
      x: 10,
      y: 20,
      width: 100,
      height: 60,
      rotation: 15,
      fill: '#123456',
      stroke: '#abcdef',
      strokeWidth: 3,
      points: [
        { x: 0, y: 0, pressure: 0.1 },
        { x: 100, y: 60, pressure: 0.9 },
      ],
    };
    shape.gradient = {
      transform: [1, 0, 0.5, 0.5],
      kind: 'linear',
      from: { x: 0, y: 0 },
      to: { x: 100, y: 0 },
      stops: [
        { offset: 0, color: '#123456', opacity: 0 },
        { offset: 1, color: '#abcdef', opacity: 0.65 },
      ],
    };
    p.layers[0].keys[0].shapes.push(shape);
    p.layers[0].keys[0].shapes.push({
      ...shape,
      id: id(),
      kind: 'polygon',
      points: [],
      fillRule: 'evenodd',
      closed: true,
      contours: [
        [
          { x: 0, y: 0, out: { x: 25, y: -20 } },
          { x: 100, y: 0, in: { x: 75, y: -20 } },
          { x: 100, y: 100 },
          { x: 0, y: 100 },
        ],
        [
          { x: 20, y: 20, out: { x: 30, y: 10 } },
          { x: 60, y: 20 },
          { x: 60, y: 60 },
          { x: 20, y: 60 },
        ],
      ],
    });
    p.layers[0].keys[0].shapes.push({
      ...shape,
      id: id(),
      kind: 'text',
      points: [],
      text: {
        content: 'Gradient text',
        font: 'Arial',
        size: 24,
        bold: false,
        italic: false,
        align: 'left',
      },
    });
    p.layers[0].keys[0].shapes.push({
      ...shape,
      id: id(),
      kind: 'brush',
      brush: {
        pressure: true,
        minimum: 0.1,
        aspect: 1,
        tilt: false,
        angle: 0,
        response: 2,
        twist: true,
      },
    });
    p.assets.push({ id: id(), path: 'assets/images/retained.png' });
    const asset = Buffer.from([137, 80, 78, 71, 0, 255]);
    await fs.writeFile(path.join(project, p.assets[0].path), asset);
    const raw = await saveProject(store, p, null);
    expect((await fs.stat(project)).isDirectory()).toBe(true);
    const opened = await loadProject(new NodeDirectoryStore(project));
    expect(opened.project).toEqual(p);
    expect(opened.manifest).toBe(raw);
    expect(opened.missingAssets).toEqual([]);
    expect(await fs.readFile(path.join(project, p.assets[0].path))).toEqual(asset);
    expect(await fs.readdir(path.join(project, 'vectors'))).toHaveLength(1);
  });
  it('preserves the last commit after interrupted writes and detects concurrent saves', async () => {
    const { store } = await fixture();
    const p = newProject();
    const raw = await saveProject(store, p, null);
    p.name = 'Changed';
    const broken: DirectoryStore = {
      read: (p) => store.read(p),
      exists: (p) => store.exists(p),
      writeNew: async (p, c) => {
        if (p.startsWith('vectors/')) throw new Error('disk full');
        await store.writeNew(p, c);
      },
      commit: (p, c, e) => store.commit(p, c, e),
    };
    await expect(saveProject(broken, p, raw)).rejects.toThrow('disk full');
    expect((await loadProject(store)).project.name).toBe('Untitled');
    const current = await saveProject(store, p, raw);
    await expect(saveProject(store, newProject('Stale editor'), raw)).rejects.toThrow(
      'changed on disk',
    );
    expect((await loadProject(store)).manifest).toBe(current);
  });
  it('keeps recoverable snapshots separate from explicit saves and detects missing assets', async () => {
    const { store } = await fixture();
    const p = newProject();
    await saveProject(store, p, null);
    p.name = 'Recovered';
    p.assets.push({ id: id(), path: 'assets/audio/missing.wav' });
    await saveProject(store, p, null, true);
    expect((await loadProject(store)).project.name).toBe('Untitled');
    const recovery = await loadProject(store, true);
    expect(recovery.project.name).toBe('Recovered');
    expect(recovery.missingAssets).toEqual(['assets/audio/missing.wav']);
  });
  it('duplicates all assets and unknown files without touching or overwriting the original', async () => {
    const { root, project, store } = await fixture();
    await saveProject(store, newProject(), null);
    const bytes = Buffer.from([0, 1, 255, 254]);
    await fs.writeFile(path.join(project, 'assets/imported/original.bin'), bytes);
    const target = path.join(root, 'Copy.spl');
    await duplicateDirectory(project, target);
    expect(await fs.readFile(path.join(target, 'assets/imported/original.bin'))).toEqual(bytes);
    expect((await loadProject(new NodeDirectoryStore(target))).project).toEqual(
      (await loadProject(store)).project,
    );
    await expect(createDirectory(project)).rejects.toThrow();
  });
  it('rejects traversal, absolute paths, and symlink escapes', async () => {
    const { root, project, store } = await fixture();
    for (const p of [
      '../secret',
      '/etc/passwd',
      'C:/secret',
      'a\\b',
      'a//b',
      'assets/../../secret',
    ])
      await expect(store.read(p)).rejects.toThrow();
    const outside = path.join(root, 'outside');
    await fs.mkdir(outside);
    await fs.symlink(
      outside,
      path.join(project, 'escape'),
      process.platform === 'win32' ? 'junction' : 'dir',
    );
    await expect(store.writeNew('escape/leak.txt', 'no')).rejects.toThrow('Symbolic');
  });
});

it('persists immutable bitmap payloads outside manifests and detects missing/conflicting assets', async () => {
  const { project, store } = await fixture();
  const p = newProject();
  const dataUrl =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX9sAAAAASUVORK5CYII=';
  p.assets.push({
    id: 'bitmap',
    path: 'assets/bitmaps/bitmap.png',
    bitmap: { name: 'Pixel', width: 1, height: 1, dataUrl },
  });
  const manifest = await saveProject(store, p, null);
  expect(manifest).not.toContain('data:image');
  // Opened images are held by the session; inlined they are the saved bytes.
  expect(inlineProjectBitmaps((await loadProject(store)).project)).toEqual(p);
  // The image is saved as the PNG file itself.
  expect((await fs.readFile(path.join(project, 'assets/bitmaps/bitmap.png'))).toString('base64')).toBe(dataUrl.split(',')[1]);
  p.layers[0].keys[0].shapes = [
    {
      id: 'text',
      kind: 'text',
      x: 10,
      y: 20,
      width: 100,
      height: 80,
      rotation: 0,
      points: [],
      fill: '#ffffff',
      stroke: '#000000',
      strokeWidth: 0,
      text: {
        content: 'Bitmap text',
        wordSpacing: 12,
        direction: 'rtl',
        kerning: 'none',
        font: 'Arial',
        size: 24,
        bold: false,
        italic: false,
        align: 'left',
        runs: [{ start: 0, end: 1, style: { bold: true, color: '#00aa00' } }],
      },
      bitmap: {
        assetId: 'bitmap',
        x: 0,
        y: 0,
        width: 100,
        height: 80,
        transform: [1, 0.2, 0.3, 1],
      },
    },
  ];
  p.assets[0].bitmap!.name = 'Renamed';
  const next = await saveProject(store, p, manifest);
  expect(inlineProjectBitmaps((await loadProject(store)).project)).toEqual(p);
  await fs.writeFile(path.join(project, p.assets[0].path), '{}');
  await expect(saveProject(store, p, next)).rejects.toThrow('conflict');
  expect(await store.read('project.json')).toBe(next);
  await fs.unlink(path.join(project, p.assets[0].path));
  const missing = await loadProject(store);
  expect(missing.missingAssets).toEqual([p.assets[0].path]);
  expect(missing.project.assets[0].bitmap!.dataUrl).toBeUndefined();
});

it('opens images saved as JSON by earlier versions and saves them as image files', async () => {
  const { project, store } = await fixture();
  const p = newProject();
  const dataUrl =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX9sAAAAASUVORK5CYII=';
  p.assets.push({ id: 'old', path: 'assets/bitmaps/old.png', bitmap: { name: 'Pixel', width: 1, height: 1, dataUrl } });
  const manifest = await saveProject(store, p, null);
  // Rewrite the save the way earlier versions kept images.
  await fs.unlink(path.join(project, 'assets/bitmaps/old.png'));
  await store.writeNew('assets/bitmaps/old.json', JSON.stringify({ dataUrl }));
  const raw = await store.read('project.json');
  await store.commit('project.json', raw.replace('assets/bitmaps/old.png', 'assets/bitmaps/old.json'), manifest);
  const opened = await loadProject(store);
  expect(opened.missingAssets).toEqual([]);
  expect(opened.project.assets[0].path).toBe('assets/bitmaps/old.png');
  expect(inlineProjectBitmaps(opened.project).assets).toEqual(p.assets);
  await saveProject(store, opened.project, opened.manifest);
  expect((await fs.readFile(path.join(project, 'assets/bitmaps/old.png'))).toString('base64')).toBe(dataUrl.split(',')[1]);
});

it('roundtrips styled text runs with gradient paint', async () => {
  const { store } = await fixture();
  const p = newProject();
  const s: Vector = {
    id: id(),
    kind: 'text',
    x: 0,
    y: 0,
    width: 200,
    height: 100,
    rotation: 0,
    fill: '#000000',
    stroke: '#000000',
    strokeWidth: 0,
    points: [],
    text: {
      content: 'abc אבג',
      font: 'Arial',
      size: 24,
      bold: false,
      italic: false,
      align: 'left',
      runs: [
        {
          start: 0,
          end: 3,
          style: {
            size: 48,
            bold: true,
            color: '#ff0000',
            letterSpacing: 4,
            wordSpacing: 12,
            kerning: 'none',
          },
        },
      ],
    },
  };
  p.layers[0].keys[0].shapes = [s];
  const manifest = await saveProject(store, p, null);
  expect((await loadProject(store)).project).toEqual(p);
  s.gradient = {
    kind: 'linear',
    from: { x: 0, y: 0 },
    to: { x: 10, y: 0 },
    stops: [
      { offset: 0, color: '#000000' },
      { offset: 1, color: '#ffffff' },
    ],
  };
  await saveProject(store, p, manifest);
  expect((await loadProject(store)).project).toEqual(p);
});

it('roundtrips duplicated and organized layers in a physical directory', async () => {
  const { store } = await fixture(),
    p = newProject();
  const copied = duplicateLayer(p, p.layers[0].id);
  positionLayer(p, copied, 'bottom');
  layerDisplay(p, copied, 'solo');
  layerDisplay(p, copied, 'lockOthers');
  await saveProject(store, p, null);
  expect((await loadProject(store)).project).toEqual(p);
});

it('roundtrips nested folders and membership without rewriting layer artwork', async () => {
  const { store } = await fixture(),
    p = newProject();
  const a = createFolder(p, 'Characters'),
    b = createFolder(p, 'Hero', a);
  assignFolder(p, p.layers[0].id, b);
  await saveProject(store, p, null);
  expect((await loadProject(store)).project).toEqual(p);
});

it('roundtrips shared symbol definitions and multiple instance references physically', async () => {
  const { store } = await fixture(),
    p = newProject();
  p.layers[0].keys[0].shapes = [
    {
      id: 'symbol-art',
      kind: 'rectangle',
      x: 10,
      y: 20,
      width: 30,
      height: 40,
      rotation: 0,
      fill: '#ff0000',
      stroke: '#000000',
      strokeWidth: 0,
      points: [],
    },
  ];
  convertToSymbol(p, p.layers[0].id, 0, ['symbol-art'], 'Shared');
  p.layers[0].keys[0].shapes.push(symbolInstance(p.symbols![0], 100, 200));
  const instances = p.layers[0].keys[0].shapes;
  makeSymbolUnique(p, p.layers[0].id, 0, instances[0].id);
  instances.push({
    id: 'replacement',
    kind: 'ellipse',
    x: 300,
    y: 100,
    width: 60,
    height: 80,
    rotation: 0,
    fill: '#0000ff',
    stroke: '#000000',
    strokeWidth: 0,
    points: [],
  });
  replaceSymbolArtwork(p, instances[1].symbolId!, p.layers[0].id, 0, ['replacement']);
  const artwork = structuredClone(p.symbols![0].shapes);
  artwork[0].x += 12;
  artwork[0].opacity = 0.6;
  updateSymbolArtwork(p, p.symbols![0].id, artwork);
  const animated = structuredClone(p.symbols![0]);
  animated.timeline = {
    duration: 6,
    keys: [
      { frame: 2, shapes: structuredClone(artwork) },
      { frame: 5, shapes: [] },
    ],
  };
  updateSymbolTimeline(p, animated.id, animated);
  instances[1].symbolPlayback = { mode: 'movie', firstFrame: 2 };
  // Persist an independent movie referenced only from a later symbol key.
  const other = p.symbols!.find((d) => d.id !== animated.id)!;
  const nestedMovie = symbolInstance(other, 12, 8);
  nestedMovie.symbolPlayback = { mode: 'movie', firstFrame: 1 };
  animated.timeline!.keys[0].shapes.push(nestedMovie);
  updateSymbolTimeline(p, animated.id, animated);
  p.symbols![0].timeline!.layers = [
    {
      id: 'extra',
      name: 'Extra',
      visible: false,
      locked: true,
      keys: [
        { frame: 0, shapes: [] },
        { frame: 1, shapes: [symbolInstance(other, 20, 10)] },
      ],
    },
  ];
  await saveProject(store, p, null);
  expect((await loadProject(store)).project).toEqual(p);
});

it('persists button state mappings in current-schema physical files and rejects invalid saves', async () => {
  const { store } = await fixture();
  const p = newProject();
  p.symbols = [
    {
      id: 'button',
      name: 'Button',
      width: 10,
      height: 10,
      shapes: [
        {
          id: 'art',
          kind: 'rectangle',
          x: 0,
          y: 0,
          width: 10,
          height: 10,
          rotation: 0,
          fill: '#ff0000',
          stroke: '#000000',
          strokeWidth: 0,
          points: [],
        },
      ],
      timeline: { duration: 5, keys: [] },
      buttonStates: { up: 4, over: 1, down: 1, hit: 3 },
    },
  ];
  const manifest = await saveProject(store, p, null);
  expect((await loadProject(store)).project).toEqual(p);
  for (const value of [-1, 5, 1.5, NaN]) {
    p.symbols[0].buttonStates!.hit = value;
    await expect(saveProject(store, p, manifest)).rejects.toThrow('button state frame');
    expect((await loadProject(store)).manifest).toBe(manifest);
  }
  p.symbols[0].buttonStates!.hit = 3;
  const candidate = structuredClone(p.symbols[0]);
  candidate.buttonStates = undefined;
  updateSymbolTimeline(p, 'button', candidate);
  expect(p.symbols[0].buttonStates).toBeUndefined();
  await saveProject(store, p, manifest);
  expect((await loadProject(store)).project.symbols![0].buttonStates).toBeUndefined();
});

it('physically roundtrips independent project and symbol pivots through save and autosave', async () => {
  const { store } = await fixture();
  const p = newProject();
  p.multiFramePivot = { x: -32.25, y: 560 };
  p.symbols = [
    {
      id: 's',
      name: 'S',
      width: 100,
      height: 100,
      multiFramePivot: { x: 11, y: -8 },
      shapes: [
        {
          id: 'a',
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
        },
      ],
    },
  ];
  const manifest = await saveProject(store, p, null);
  expect((await loadProject(store)).project).toEqual(p);
  await saveProject(store, p, null, true);
  expect((await loadProject(store, true)).project).toEqual(p);
  delete p.multiFramePivot;
  delete p.symbols[0].multiFramePivot;
  await saveProject(store, p, manifest);
  expect((await loadProject(store)).project).toEqual(p);
});


it('roundtrips main-frame TypeScript bodies through save, recovery and Save As without executing',async()=>{
  const {store,root,project:folder}=await fixture();
  const project=newProject('Sources');
  project.layers[0].keys.push({frame:4,shapes:[]});
  const layerId=project.layers[0].id;
  project.frameLabels=[{frame:4,name:'Script cue',layerId}];
  project.frameScripts=[{frame:0,source:'throw new Error("never execute on load");'},{frame:4,source:'// Unicode: é 漢字\ntimeline.stop();',layerId}];
  await saveProject(store,project,null);
  expect((await loadProject(store)).project).toEqual(project);
  project.frameScripts[0].source='state.n = 2;';
  await saveProject(store,project,null,true);
  expect((await loadProject(store,true)).project).toEqual(project);
  expect((await loadProject(store)).project.frameScripts![0].source).toContain('never execute');
  const destination=path.join(root,'Copied.spl');await duplicateDirectory(folder,destination);
  const copied=(await loadProject(new NodeDirectoryStore(destination))).project;
  expect(copied.frameScripts![1]).toEqual(project.frameScripts[1]);
  expect(copied.frameLabels).toEqual(project.frameLabels);
});

it('roundtrips schema 42 audio references while preserving external WAV bytes and missing reports',async()=>{
 const {project,store}=await fixture(),p=newProject();
 p.assets=[{id:'audio',path:'assets/audio/test.wav',audio:{name:'Test',format:'pcm16-wav',sampleRate:8000,channels:1,frames:2}}];
 p.audioClips=[{id:'clip',assetId:'audio',startFrame:2,offsetSamples:1,gain:0.5}];
 const manifest=await saveProject(store,p,null);expect((await loadProject(store)).missingAssets).toContain('assets/audio/test.wav');
 await fs.mkdir(path.join(project,'assets/audio'),{recursive:true});const bytes=Buffer.from((await import('./wav-fixture')).pcm16WavFixture([[0,16384]]));await fs.writeFile(path.join(project,'assets/audio/test.wav'),bytes);
 const loaded=await loadProject(store);expect(loaded.project).toEqual(p);expect(loaded.missingAssets).toEqual([]);
 await saveProject(store,loaded.project,manifest);expect(await fs.readFile(path.join(project,'assets/audio/test.wav'))).toEqual(bytes);
});

it('physically roundtrips sparse live endpoints and rejects downgrade/invalid-save requests without new revisions', async () => {
  const { project: dir, store } = await fixture(), p = newProject('Sparse motion'); p.duration = 100000;
  const art: Vector = { id: 'art', kind: 'rectangle', x: 0, y: 0, width: 40, height: 30, rotation: 0, fill: '#000000', stroke: '#000000', strokeWidth: 0, points: [] };
  p.layers[0].keys = [{ frame: 0, shapes: [art] }, { frame: 99999, shapes: [{ ...art, x: 80 }] }];
  p.assets.push({ id: 'opaque', path: 'assets/opaque.bin' });
  const bytes = Buffer.from([0, 255, 42, 0]); await fs.writeFile(path.join(dir, 'assets/opaque.bin'), bytes);
  const live = prepareCreateLiveMotionSpans(p, [{ layerId: p.layers[0].id, span: { id: 'live', start: 0, end: 99999, ease: 'linear' } }]);
  const raw = await saveProject(store, live, null), loaded = await loadProject(store);
   expect(loaded.project).toEqual(live);
  const timeline = JSON.parse(await store.read(JSON.parse(raw).timeline)); expect(timeline[0].keys).toHaveLength(2);
  const view = captureLiveMotionTimeline(() => ({ project: loaded.project, revision: 0 }));
  expect(view.sample(50000)[0].key.shapes[0].x).toBeCloseTo(80 * 50000 / 99999); view.dispose();
  expect(await fs.readFile(path.join(dir, 'assets/opaque.bin'))).toEqual(bytes);
  const revisions = await fs.readdir(path.join(dir, 'vectors')), invalid = structuredClone(live);
  invalid.layers[0].liveMotionSpans![0].end = NaN;
  await expect(saveProject(store, invalid, raw)).rejects.toThrow(/finite/);
  expect(await fs.readdir(path.join(dir, 'vectors'))).toEqual(revisions); expect((await loadProject(store)).manifest).toBe(raw);
  expect((await loadProject(store)).project).toEqual(live);
});

it('physically preserves layer outline preferences through save and autosave', async () => {
  const { store } = await fixture(),
    p = newProject();
  p.layers[0].outline = true;
  p.layers[0].outlineColor = '#ff8800';
  const saved = structuredClone(p),
    raw = await saveProject(store, p, null);
  expect((await loadProject(store)).project).toEqual(p);
  p.layers[0].outline = false;
  p.layers[0].outlineColor = '#00ff00';
  const next = await saveProject(store, p, null, true);
  expect(next).not.toBe(raw);
  expect((await loadProject(store, true)).project).toEqual(p);
  expect((await loadProject(store)).project).toEqual(saved);
});

it('physically preserves saved mask membership and all member artwork through directory reopen',async()=>{
  const {store}=await fixture(),p=newProject();p.layers=['Paint','Extra','Mask'].map(name=>newLayer(name));
  const source=p.layers[2],member=p.layers[0],extra=p.layers[1];
  const q=prepareMaskMember(prepareMaskLayer(p,source.id,true),source.id,member.id),before=structuredClone(q);
  await saveProject(store,q,null);const opened=await loadProject(store);
  expect(opened.project).toEqual(q);expect(opened.project.layerMasks).toEqual([{maskLayerId:source.id,layerIds:[extra.id,member.id]}]);expect(q).toEqual(before);
});
