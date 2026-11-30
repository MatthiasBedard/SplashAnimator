import { expect, it } from 'vitest';
import { newProject, newLayer, layerFrameCount, keyAt, validateProject } from '../packages/document/src';
import { editLayerFrameRanges } from '../packages/animation/src/timeline';
import { prepareTimelineFrameInsertion } from '../apps/editor/src/timeline-keyframe';
import { saveProject, loadProject, type DirectoryStore } from '../packages/document/src/storage';

function fixture() {
  const project = newProject();
  project.duration = 10;
  project.layers[0].keys[0].shapes = [{ id:'art',kind:'rectangle',x:0,y:0,width:20,height:20,rotation:0,stroke:'#000000',strokeWidth:0,points:[],fill:'#ff0000' }];
  project.layers.push(newLayer('Other'));
  return project;
}
it('removes held tail frames repeatedly without removing another layer or creating new blank frames', () => {
  const p = fixture(), other = structuredClone(p.layers[1]), id = p.layers[0].id;
  editLayerFrameRanges(p,[id],7,9,'remove');
  expect(layerFrameCount(p.layers[0],p.duration)).toBe(7);
  expect(keyAt(p.layers[0],6).shapes).toHaveLength(1);
  expect(keyAt(p.layers[0],7).shapes).toHaveLength(0);
  editLayerFrameRanges(p,[id],5,6,'remove');
  expect(layerFrameCount(p.layers[0],p.duration)).toBe(5);
  expect(p.layers[0].keys).toEqual([{frame:0,shapes:fixture().layers[0].keys[0].shapes},{frame:5,shapes:[],endOfLayer:true}]);
  expect(p.layers[1]).toEqual(other);
  expect(p.duration).toBe(10);
  const before=structuredClone(p);
  editLayerFrameRanges(p,[id],7,9,'remove');
  expect(p).toEqual(before);
  expect(validateProject(JSON.parse(JSON.stringify(p)))).toEqual(p);
});
it('insertion extends just its layer, and a shorter layer can grow without extending the scene', () => {
  const p=fixture(), id=p.layers[0].id, other=p.layers[1].id;
  const extended=prepareTimelineFrameInsertion(p,id,9,'frame');
  expect(extended.duration).toBe(11);
  expect(extended.layers.map(layer=>layerFrameCount(layer,extended.duration))).toEqual([11,10]);
  expect(extended.layers[1].keys).toEqual([...p.layers[1].keys,{frame:10,shapes:[],endOfLayer:true}]);
  editLayerFrameRanges(extended,[id],6,10,'remove');
  expect(extended.duration).toBe(10);
  const grown=prepareTimelineFrameInsertion(extended,id,8,'frame');
  expect(grown.duration).toBe(10);
  expect(grown.layers.map(layer=>layerFrameCount(layer,grown.duration))).toEqual([9,10]);
  expect(keyAt(grown.layers[0],8).shapes).toHaveLength(1);
  expect(keyAt(grown.layers[0],9).shapes).toHaveLength(0);
  const otherExtended=prepareTimelineFrameInsertion(grown,other,14,'key');
  expect(otherExtended.layers.map(layer=>layerFrameCount(layer,otherExtended.duration))).toEqual([9,15]);
  validateProject(otherExtended);
});
it('rejects artwork in a layer-end boundary and old-schema boundary data', () => {
  const source=fixture(), p=prepareTimelineFrameInsertion(source,source.layers[0].id,9,'frame');
  const old=structuredClone(p);old.schemaVersion=71;
  expect(()=>validateProject(old)).toThrow('layer end boundary');
  p.layers[1].keys.at(-1)!.shapes=source.layers[0].keys[0].shapes;
  expect(()=>validateProject(p)).toThrow('layer end boundary');
});
it('can insert held or explicit key frames on a fully removed layer', () => {
  const p=fixture(), id=p.layers[0].id;
  editLayerFrameRanges(p,[id],0,9,'remove');
  expect(layerFrameCount(p.layers[0],p.duration)).toBe(0);
  for(const command of ['frame','key','blank'] as const) {
    const q=prepareTimelineFrameInsertion(p,id,4,command);
    expect(layerFrameCount(q.layers[0],q.duration)).toBe(5);
    expect(q.duration).toBe(10);
    expect(q.layers[0].keys.every(key=>key.shapes.length===0)).toBe(true);
    validateProject(q);
  }
});
it('saves and reopens independent layer ends without changing artwork or restoring removed time', async () => {
  const source=fixture(), p=prepareTimelineFrameInsertion(source,source.layers[0].id,14,'frame');
  editLayerFrameRanges(p,[p.layers[0].id],6,14,'remove');
  const files=new Map<string,string>();
  const store:DirectoryStore={
    async read(path){const value=files.get(path);if(value===undefined)throw Error('Missing file');return value;},
    async writeNew(path,content){if(files.has(path))throw Error('Already exists');files.set(path,content);},
    async exists(path){return files.has(path);},
    async commit(path,content){files.set(path,content);},
  };
  await saveProject(store,p,null);
  const loaded=await loadProject(store);
  expect(loaded.project).toEqual(p);
  expect(loaded.project.layers.map(layer=>layerFrameCount(layer,p.duration))).toEqual([6,10]);
});
