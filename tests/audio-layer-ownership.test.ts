import { expect, it } from 'vitest';
import { clone, newLayer, newProject, setAudioClips, validateProject } from '../packages/document/src';
import { changeProjectScenes } from '../packages/document/src/scenes';
import { duplicateLayer, removeRootLayer } from '../packages/animation/src/layers';

function fixture() {
  const project=newProject();project.layers.push(newLayer('Other'));
  project.assets=[{id:'sound',path:'assets/audio/sound.wav',audio:{name:'Sound',format:'pcm16-wav',sampleRate:8000,channels:1,frames:100}}];
  return project;
}
const clip={id:'cue',assetId:'sound',startFrame:2,offsetSamples:10,endSamples:90,gain:.5,fadeOutSamples:20};

it('versions ownership against the current scene and retains newer schemas after detaching',()=>{
  const p=fixture(),before=clone(p),owned={...clip,layerId:p.layers[0].id};
  expect(()=>validateProject({...p,audioClips:[owned]})).toThrow(/schema 63/);
  for(const layerId of ['', 'missing', null, 3]){
    expect(()=>setAudioClips(p,[{...owned,layerId:layerId as string}])).toThrow();expect(p).toEqual(before);
  }
  setAudioClips(p,[owned]);expect(p.schemaVersion).toBe(63);
  const second=changeProjectScenes(p,{kind:'add',id:'second',data:{duration:24,layers:[newLayer('Second scene')]}});
  expect(validateProject(second).schemaVersion).toBe(63);
  const wrong=clone(second);wrong.scenes!.entries[0].data!.audioClips![0].layerId=second.layers[0].id;
  expect(()=>validateProject(wrong)).toThrow(/layer reference/);
  const restored=changeProjectScenes(second,{kind:'open',id:'main'});
  expect(restored.audioClips).toEqual([owned]);expect(restored.schemaVersion).toBe(63);
  setAudioClips(restored,[clip]);expect(restored.schemaVersion).toBe(63);
});

it('duplicates owned clips with fresh identities and deletes only the removed layer sound',()=>{
  const p=fixture(),owner=p.layers[0].id;
  setAudioClips(p,[{...clip,layerId:owner},{...clip,id:'scene'},{...clip,id:'other',layerId:p.layers[1].id}]);
  const original=clone(p),copyId=duplicateLayer(p,owner),copy=p.audioClips!.at(-1)!;
  expect(copy).toEqual({...clip,id:copy.id,layerId:copyId});expect(copy.id).not.toBe(clip.id);
  expect(p.assets).toEqual(original.assets);
  removeRootLayer(p,copyId);expect(p).toEqual(original);
  removeRootLayer(p,owner);expect(p.audioClips).toEqual(original.audioClips!.slice(1));
  expect(validateProject(p).assets).toEqual(original.assets);
});

it('rejects duplicate overflow and locked layer removal before changing any metadata',()=>{
  const p=fixture(),owner=p.layers[0].id;
  p.duration=10000;
  setAudioClips(p,Array.from({length:10000},(_,i)=>({...clip,id:`cue-${i}`,startFrame:i,layerId:owner})));
  let before=clone(p);expect(()=>duplicateLayer(p,owner)).toThrow(/count/);expect(p).toEqual(before);
  p.layers[0].locked=true;before=clone(p);
  expect(()=>removeRootLayer(p,owner)).toThrow(/unlocked/);expect(p).toEqual(before);
});
