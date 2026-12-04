import { expect, it } from 'vitest';
import { editRootExposure, insertRootKey, removeLayerKeyframes, routeLayerFrameClipboard } from '../packages/animation/src/timeline';
import { captureAnimatedFrameClipboard, prepareAnimatedFramePaste } from '../packages/animation/src/animated-frame-clipboard';
import { createBasicMotionSpan } from '../packages/animation/src/motion-spans';
import { clone, layerFrameCount, newLayer, newProject, setAudioClips, setAudioMix, setLayerFrameCount, validateProject } from '../packages/document/src';
import { copyLayerFrames, cutLayerFrames, editLayerFrameRanges, moveLayerFrames, pasteFrames, pasteLayerFrames, retimeLayerFrameRanges, relocateFrameKeys, transferFrameTracks, transferFrameBlock } from '../packages/animation/src/timeline';

function fixture() {
  const p=newProject();p.duration=24;p.layers.push(newLayer('Other'));
  p.assets=[{id:'sound',path:'assets/audio/sound.wav',audio:{name:'Sound',format:'pcm16-wav',sampleRate:8000,channels:1,frames:100}}];
  const sound={assetId:'sound',offsetSamples:10,endSamples:90,gain:.5,fadeOutSamples:20};
  setAudioClips(p,[...[2,5,8,12].map(startFrame=>({...sound,id:`cue-${startFrame}`,startFrame,layerId:p.layers[0].id})),
    {...sound,id:'other',startFrame:5,layerId:p.layers[1].id},{...sound,id:'scene',startFrame:5}]);
  return p;
}
const anchors=(p:ReturnType<typeof fixture>)=>Object.fromEntries(p.audioClips!.map(c=>[c.id,c.startFrame]));
it('owns balance points through ordinary and animated clipboard paste and older schema promotion',()=>{
 const p=fixture();setAudioClips(p,p.audioClips!.map(c=>({...c,balanceEnvelope:[{sample:0,balance:-1},{sample:30,balance:1}]})));
 const copied=copyLayerFrames(p,[p.layers[0].id],4,8);copied.audioClips![0].balanceEnvelope![0].balance=0;
 expect(p.audioClips![1].balanceEnvelope![0].balance).toBe(-1);
 const {clipboard,project}=captureAnimatedFrameClipboard(p,[p.layers[0].id],4,8,false);project.audioClips![1].balanceEnvelope![0].balance=1;
 const animated=prepareAnimatedFramePaste(p,15,[p.layers[1].id],clipboard);expect(animated.audioClips!.slice(-2).every(c=>c.balanceEnvelope![0].balance===-1)).toBe(true);
 delete p.audioClips;p.schemaVersion=62;pasteLayerFrames(p,10,copied);expect(p.schemaVersion).toBe(71);
 copied.audioClips![0].balanceEnvelope![0].balance=1;expect(p.audioClips![0].balanceEnvelope![0].balance).toBe(0);expect(validateProject(p)).toEqual(p);
});
it('pastes split playback windows after undo to an older schema', () => {
 const p = fixture(), owner = p.layers[0].id;
 const source = { ...p.audioClips![0], repeatCount: 15, playbackOffsetFrames: 1, playbackWindowFrames: 2 };
 setAudioClips(p, [source]);
 const clipboard = copyLayerFrames(p, [owner], 2, 2);
 delete p.audioClips;
 p.schemaVersion = 62;
 pasteLayerFrames(p, 10, clipboard);
 expect(p.schemaVersion).toBe(78);
 expect(p.audioClips).toEqual([{ ...source, id: expect.any(String), startFrame: 10 }]);
 expect(validateProject(p)).toEqual(p);
});
it('pastes looped clips into an older schema and keeps them during master edits',()=>{
 const p=fixture();setAudioClips(p,p.audioClips!.map(c=>({...c,loopToEnd:true,repeatCount:3})));
 const copied=copyLayerFrames(p,[p.layers[0].id],4,8);delete p.audioClips;p.schemaVersion=62;
 pasteLayerFrames(p,10,copied);expect(p.schemaVersion).toBe(70);expect(p.audioClips!.every(c=>c.loopToEnd&&c.repeatCount===3)).toBe(true);
 setAudioMix(p,p.audioClips!,.5);expect(p.schemaVersion).toBe(70);expect(validateProject(p)).toEqual(p);
});
it('keeps destination scene master volume when pasting audio frames',()=>{
 const p=fixture(),copy=copyLayerFrames(p,[p.layers[0].id],4,8);setAudioMix(p,p.audioClips!,.25);
 pasteLayerFrames(p,10,copy);expect(p.schemaVersion).toBe(69);expect(p.audioMasterGain).toBe(.25);expect(validateProject(p)).toEqual(p);
});
it('retains saved solo when pasting into an older document and never downgrades schema 68',()=>{
 const p=fixture();setAudioClips(p,p.audioClips!.map(c=>({...c,solo:true})));
 const copied=copyLayerFrames(p,[p.layers[0].id],4,8);delete p.audioClips;p.schemaVersion=62;
 pasteLayerFrames(p,10,copied);expect(p.schemaVersion).toBe(68);expect(p.audioClips!.every(c=>c.solo===true)).toBe(true);
 const plain=clone(p);for(const clip of plain.audioClips??[])delete clip.solo;
 const plainCopy=copyLayerFrames(plain,[plain.layers[0].id],10,15);
 pasteLayerFrames(p,0,plainCopy);expect(p.schemaVersion).toBe(68);expect(validateProject(p)).toEqual(p);
});
it('retains stereo balance when pasting after undo to an older schema',()=>{
 const p=fixture();setAudioClips(p,p.audioClips!.map(c=>({...c,balance:.5})));
 const copied=copyLayerFrames(p,[p.layers[0].id],4,8);delete p.audioClips;p.schemaVersion=62;
 pasteLayerFrames(p,10,copied);expect(p.schemaVersion).toBe(66);
 expect(p.audioClips!.every(c=>c.balance===.5)).toBe(true);expect(validateProject(p)).toEqual(p);
});
for(const repeatCount of [undefined,3])it(`pastes muted owned cues with repeats=${repeatCount} after undo without downgrading schema`,()=>{
 const p=fixture();setAudioClips(p,p.audioClips!.map(c=>({...c,muted:true,...(repeatCount?{repeatCount}:{})})));
 const clipboard=copyLayerFrames(p,[p.layers[0].id],4,8),saved=clone(clipboard);
 delete p.audioClips;p.schemaVersion=62;
 pasteLayerFrames(p,10,clipboard);expect(p.schemaVersion).toBe(repeatCount?65:64);
 expect(p.audioClips!.every(c=>c.repeatCount===repeatCount)).toBe(true);
 expect(p.audioClips!.every(c=>c.muted===true)).toBe(true);expect(clipboard).toEqual(saved);
 expect(validateProject(p)).toEqual(p);
});

it('routes ordinary clipboard audio owners with destination tracks without mutating the clipboard',()=>{
  const p=fixture(),[a,b]=p.layers.map(l=>l.id),clipboard=copyLayerFrames(p,[a],4,8),saved=clone(clipboard);
  const routed=routeLayerFrameClipboard(clipboard,[b]);pasteLayerFrames(p,10,routed);
  expect(p.audioClips!.slice(-2).map(c=>[c.layerId,c.startFrame])).toEqual([[b,11],[b,14]]);
  expect(clipboard).toEqual(saved);
  expect(()=>routeLayerFrameClipboard(clipboard,[])).toThrow();
  const bad=clone(clipboard);bad.audioClips![0].layerId='missing';
  expect(()=>routeLayerFrameClipboard(bad,[b])).toThrow(/source track/);
});

it('preserves audio-only animated clipboard rows and upgrades a paste after undo',()=>{
  const p=fixture(),[a,b]=p.layers.map(l=>l.id),before=clone(p);
  const {clipboard,project}=captureAnimatedFrameClipboard(p,[a],4,8,true);
  expect(project.layers).toEqual(before.layers);expect(anchors(project)['cue-5']).toBeUndefined();
  const reverted=clone(p);delete reverted.audioClips;reverted.schemaVersion=62;
  const pasted=prepareAnimatedFramePaste(reverted,10,[b],clipboard);
  expect(pasted.schemaVersion).toBe(63);expect(pasted.layers).toEqual(before.layers);
  expect(pasted.audioClips!.map(c=>[c.layerId,c.startFrame])).toEqual([[b,11],[b,14]]);
  expect(p).toEqual(before);
});

it('shifts audio with time and removes only the cue attached to the removed key',()=>{
  const p=fixture(),owner=p.layers[0].id;
  editRootExposure(p,owner,5,'insert-frame');
  expect(anchors(p)).toEqual({'cue-2':2,'cue-5':5,'cue-8':9,'cue-12':13,other:5,scene:5});
  insertRootKey(p,owner,5,true);editRootExposure(p,owner,5,'remove-key');
  insertRootKey(p,owner,9);removeLayerKeyframes(p,[owner],9,9);
  expect(anchors(p)).toEqual({'cue-2':2,'cue-12':13,other:5,scene:5});expect(p.duration).toBe(25);
});

it('moves audio-only ranges across layers and captures overlapping source rows before replacement',()=>{
  const p=fixture(),[a,b]=p.layers.map(l=>l.id),before=clone(p);
  expect(relocateFrameKeys(p,[{sourceId:a,targetId:b},{sourceId:b,targetId:a}],4,8,4)).toBe(true);
  expect(p.audioClips).toEqual(before.audioClips!.map(c=>({...c,layerId:c.layerId===a&&c.startFrame>=4&&c.startFrame<=8?b:c.id==='other'?a:c.layerId})).map(c=>{if(c.layerId===undefined)delete c.layerId;return c;}));
  expect(p.layers).toEqual(before.layers);expect(p.assets).toEqual(before.assets);
});

it('transfers audio with fresh copy identities, rejects occupied sound destinations, and swaps owners',()=>{
  const p=fixture(),[a,b]=p.layers.map(l=>l.id),before=clone(p);
  expect(()=>transferFrameTracks(p,[{sourceId:a,targetId:b}],4,8,4,'move')).toThrow(/audio/i);
  expect(p).toEqual(before);
  transferFrameTracks(p,[{sourceId:a,targetId:b}],4,8,15,'copy');
  expect(p.audioClips!.slice(-2)).toEqual(before.audioClips!.slice(1,3).map(c=>({...c,id:expect.any(String),layerId:b,startFrame:c.startFrame+11})));
  expect(p.audioClips!.slice(-2).every(c=>!before.audioClips!.some(old=>old.id===c.id))).toBe(true);
  const swapped=fixture(),[x,y]=swapped.layers.map(l=>l.id);
  transferFrameTracks(swapped,[{sourceId:x,targetId:y},{sourceId:y,targetId:x}],4,8,4,'swap');
  expect(swapped.audioClips!.find(c=>c.id==='cue-5')!.layerId).toBe(y);
  expect(swapped.audioClips!.find(c=>c.id==='other')!.layerId).toBe(x);
});

it('copies a frame block by inserting target anchors and preserving source audio',()=>{
  const p=fixture(),[a,b]=p.layers.map(l=>l.id),before=clone(p);
  transferFrameBlock(p,[{sourceId:a,targetId:b}],4,8,4,true);
  expect(anchors(p).other).toBe(10);expect(anchors(p)['cue-5']).toBe(5);
  expect(p.audioClips!.slice(-2).map(c=>[c.layerId,c.startFrame])).toEqual([[b,5],[b,8]]);
  expect(p.assets).toEqual(before.assets);expect(validateProject(p)).toEqual(p);
});

it('replaces destination audio on a key-range move and rejects copy overflow atomically',()=>{
  const p=fixture(),[a,b]=p.layers.map(l=>l.id);
  expect(relocateFrameKeys(p,[{sourceId:a,targetId:b}],4,8,4)).toBe(true);
  expect(p.audioClips!.some(c=>c.id==='other')).toBe(false);
  expect(p.audioClips!.find(c=>c.id==='cue-8')).toMatchObject({layerId:b,startFrame:8});
  const full=fixture(),owner=full.layers[0].id;
  // Fill the 10,000-clip limit with one layer cue and scene-level sounds, which have
  // no keyframe, so copying the cue must fail on the count alone.
  const {layerId:_unused,...sceneSound}=full.audioClips![0];
  setAudioClips(full,[full.audioClips![0],...Array.from({length:9999},(_,i)=>({...sceneSound,id:`sound-${i}`}))]);
  const before=clone(full);
  expect(()=>relocateFrameKeys(full,[{sourceId:owner,targetId:full.layers[1].id}],2,2,10,true)).toThrow(/count/);
  expect(full).toEqual(before);
});

it('reverses existing unkeyed cue starts without reversing or trimming source samples',()=>{
  const p=fixture(),before=clone(p),owner=p.layers[0].id;
  editLayerFrameRanges(p,[owner],1,9,'reverse');
  expect(anchors(p)).toEqual({'cue-2':8,'cue-5':5,'cue-8':2,'cue-12':12,other:5,scene:5});
  expect(p.audioClips).toEqual(before.audioClips!.map(c=>({...c,startFrame:anchors(p)[c.id]})));
  expect(p.assets).toEqual(before.assets);expect(validateProject(p)).toEqual(p);
  editLayerFrameRanges(p,[owner],1,9,'reverse');expect(p.audioClips).toEqual(before.audioClips);
});

it('reverses audio with the start of its owning keyframe exposure', () => {
  const p = fixture(), layer = p.layers[0];
  layer.keys = [0, 2, 5, 8, 12].map(frame => ({ frame, shapes: [] }));
  const before = clone(p);
  editLayerFrameRanges(p, [layer.id], 2, 9, 'reverse');
  expect(layer.keys.map(key => key.frame)).toEqual([0, 2, 4, 7, 10, 12]);
  const starts = new Map([['cue-2', 7], ['cue-5', 4], ['cue-8', 2]]);
  expect(p.audioClips).toEqual(before.audioClips!.map(clip => ({
    ...clip, startFrame: starts.get(clip.id) ?? clip.startFrame,
  })));
  editLayerFrameRanges(p, [layer.id], 2, 9, 'reverse');
  expect(p.audioClips).toEqual(before.audioClips);
});

it('retimes audio with its owning remembered motion endpoint', () => {
  const p = fixture(), layer = p.layers[0];
  const art = { id: 'art', kind: 'rectangle' as const, x: 0, y: 0,
    width: 20, height: 20, rotation: 0, fill: '#ff0000', stroke: '#000000', strokeWidth: 0, points: [] };
  layer.keys = [0, 2, 8, 12].map(frame => ({ frame, shapes: [{ ...art, x: frame * 4 }] }));
  createBasicMotionSpan(p, [layer.id], 2, 8, 'linear');
  const before = clone(p);
  retimeLayerFrameRanges(p, [layer.id], 2, 8, 14);
  expect(layer.motionSpans?.[0].end).toBe(15);
  expect(p.audioClips!.find(clip => clip.id === 'cue-8')).toEqual({ ...before.audioClips![2], startFrame: 15 });
});

it('retimes selected cue starts and following anchors without stretching the audio',()=>{
  const p=fixture(),before=clone(p),owner=p.layers[0].id;
  retimeLayerFrameRanges(p,[owner],2,8,14);
  expect(anchors(p)).toEqual({'cue-2':2,'cue-5':8,'cue-8':14,'cue-12':19,other:5,scene:5});
  expect(p.duration).toBe(31);
  expect(p.audioClips).toEqual(before.audioClips!.map(c=>({...c,startFrame:anchors(p)[c.id]})));
  expect(p.assets).toEqual(before.assets);expect(validateProject(p)).toEqual(p);
  // Compressing three cue starts into one frame would put three sounds on one keyframe,
  // which the one-sound-per-keyframe rule rejects without changing anything.
  const compressed=fixture(),unchanged=clone(compressed);
  expect(()=>retimeLayerFrameRanges(compressed,[compressed.layers[0].id],2,8,1)).toThrow(/only one sound/);
  expect(compressed).toEqual(unchanged);
});

it('rejects invalid original sound metadata before reversing or retiming artwork',()=>{
  for(const action of ['reverse','retime']){
    const p=fixture();p.audioClips![0].gain=NaN;const before=structuredClone(p);
    if(action==='reverse')expect(()=>editLayerFrameRanges(p,[p.layers[0].id],2,8,'reverse')).toThrow();
    else expect(()=>retimeLayerFrameRanges(p,[p.layers[0].id],2,8,14)).toThrow();
    expect(p).toEqual(before);
  }
});

it('clears selected sound anchors and removes frames without moving other tracks or scene cues',()=>{
  const p=fixture(),before=clone(p),owner=p.layers[0].id;
  editLayerFrameRanges(p,[owner],4,8,'clear');
  expect(anchors(p)).toEqual({'cue-2':2,'cue-12':12,other:5,scene:5});
  const removed=clone(before);editLayerFrameRanges(removed,[owner],4,8,'remove');
  expect(anchors(removed)).toEqual({'cue-2':2,'cue-12':7,other:5,scene:5});
  expect(removed.assets).toEqual(before.assets);expect(validateProject(removed)).toEqual(removed);
  const tail=fixture();setAudioClips(tail,[{...tail.audioClips![0],startFrame:23}]);
  editLayerFrameRanges(tail,[tail.layers[0].id],20,23,'remove');
  // Only the selected layer ends early. The other layer keeps the scene at 24 frames.
  expect(tail.duration).toBe(24);
  expect(tail.layers.map(layer => layerFrameCount(layer, tail.duration))).toEqual([20, 24]);
  expect(tail.audioClips).toBeUndefined();
});

it('uses shifted audio ends to calculate scene duration after deleting layer frames', () => {
  const project = fixture();
  const target = project.layers[0];
  project.schemaVersion = 72;
  setLayerFrameCount(target, 20, project.duration);
  setLayerFrameCount(project.layers[1], 18, project.duration);
  project.assets[0].audio!.frames = 4000;
  const clip = { ...project.audioClips![0], startFrame: 12, offsetSamples: 400, endSamples: 2400, repeatCount: 2 };
  const sceneClip = { ...project.audioClips!.at(-1)!, startFrame: 19 };
  setAudioClips(project, [clip, sceneClip]);
  editLayerFrameRanges(project, [target.id], 4, 6, 'remove');
  expect(project.duration).toBe(21);
  expect(project.layers.map(layer => layerFrameCount(layer, project.duration))).toEqual([17, 18]);
  expect(project.audioClips).toEqual([{ ...clip, startFrame: 9 }, sceneClip]);
  expect(validateProject(project)).toEqual(project);
});

it('copies trimmed audio with fresh identities and shifts existing selected anchors on paste',()=>{
  const p=fixture(),owner=p.layers[0].id,before=clone(p),clipboard=copyLayerFrames(p,[owner],4,8),saved=clone(clipboard);
  pasteLayerFrames(p,10,clipboard);
  expect(anchors(p)['cue-12']).toBe(17);
  expect(p.audioClips!.slice(-2)).toEqual(before.audioClips!.slice(1,3).map(c=>({...c,id:expect.any(String),startFrame:c.startFrame+6})));
  expect(p.audioClips!.slice(-2).every(c=>!before.audioClips!.some(old=>old.id===c.id))).toBe(true);
  expect(clipboard).toEqual(saved);expect(p.assets).toEqual(before.assets);
  const cut=fixture(),cutOwner=cut.layers[0].id,cutClip=cutLayerFrames(cut,[cutOwner],4,8);
  expect(anchors(cut)['cue-5']).toBeUndefined();pasteLayerFrames(cut,4,cutClip);
  expect(cut.audioClips!.slice(-2).map(c=>c.startFrame)).toEqual([5,8]);
  const single=fixture();pasteFrames(single,single.layers[0].id,4,copyLayerFrames(single,[single.layers[0].id],0,1).tracks[0].clip);
  expect(anchors(single)['cue-5']).toBe(7);
});

it.each([0, 8])('pastes into an empty cell of a %i-frame layer without shifting audio cues', length => {
  const p = fixture(), owner = p.layers[0].id;
  setLayerFrameCount(p.layers[0], length, p.duration);
  p.schemaVersion = 72;
  const before = clone(p), clipboard = copyLayerFrames(p, [owner], 2, 3);
  pasteLayerFrames(p, 10, clipboard, { holdPastedArtwork: true });
  expect(p.duration).toBe(before.duration);
  expect(p.layers[1]).toEqual(before.layers[1]);
  expect(p.layers[0].keys.at(-1)).toEqual({ frame: 12, shapes: [], endOfLayer: true });
  expect(p.audioClips!.slice(0, -1)).toEqual(before.audioClips);
  expect(p.audioClips!.at(-1)).toEqual({ ...before.audioClips![0], id: expect.any(String), startFrame: 10 });
  expect(p.audioClips!.at(-1)!.id).not.toBe(before.audioClips![0].id);
});

it('moves overlapping anchors once with their identity and replaces destination cues',()=>{
  const p=fixture(),owner=p.layers[0].id;
  moveLayerFrames(p,[owner],2,8,6);
  expect(anchors(p)).toEqual({'cue-2':6,'cue-5':9,'cue-8':12,other:5,scene:5});
  expect(validateProject(p)).toEqual(p);
});

it('rejects malformed pasted audio atomically and upgrades a clipboard pasted after ownership undo',()=>{
  const p=fixture(),clipboard=copyLayerFrames(p,[p.layers[0].id],4,8),before=clone(p);
  for(const patch of [{gain:NaN},{layerId:'missing'},{startFrame:5}]){
    const bad=clone(clipboard);Object.assign(bad.audioClips![0],patch);
    expect(()=>pasteLayerFrames(p,10,bad)).toThrow();expect(p).toEqual(before);
  }
  expect(()=>pasteLayerFrames(p,99999,clipboard)).toThrow();expect(p).toEqual(before);
  delete p.audioClips;p.schemaVersion=62;
  pasteLayerFrames(p,10,clipboard);expect(p.schemaVersion).toBe(63);expect(validateProject(p)).toEqual(p);
});

it('copies nested envelopes independently and preserves them when pasting to older schemas',()=>{
 const p=fixture();setAudioClips(p,p.audioClips!.map(c=>({...c,volumeEnvelope:[{sample:0,gain:.5},{sample:30,gain:0}]})));
 const copied=copyLayerFrames(p,[p.layers[0].id],4,8);copied.audioClips![0].volumeEnvelope![0].gain=.25;
 expect(p.audioClips![1].volumeEnvelope![0].gain).toBe(.5);
 delete p.audioClips;p.schemaVersion=62;pasteLayerFrames(p,10,copied);expect(p.schemaVersion).toBe(67);
 copied.audioClips![0].volumeEnvelope![0].gain=1;expect(p.audioClips![0].volumeEnvelope![0].gain).toBe(.25);expect(validateProject(p)).toEqual(p);
});

it('keeps animated clipboard envelopes independent of the returned editable project',()=>{
 const p=fixture();setAudioClips(p,p.audioClips!.map(c=>({...c,volumeEnvelope:[{sample:0,gain:.5}]})));
 const {clipboard,project}=captureAnimatedFrameClipboard(p,[p.layers[0].id],4,8,false);
 project.audioClips![1].volumeEnvelope![0].gain=0;
 const result=prepareAnimatedFramePaste(p,15,[p.layers[1].id],clipboard);
 expect(result.audioClips!.slice(-2).map(c=>c.volumeEnvelope)).toEqual([[{sample:0,gain:.5}],[{sample:0,gain:.5}]]);
});
