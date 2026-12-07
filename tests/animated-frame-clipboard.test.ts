import { expect, it } from 'vitest';
import { newLayer, setAudioClips } from '../packages/document/src';
import { captureAnimatedFrameClipboard, prepareAnimatedFramePaste } from '../packages/animation/src/animated-frame-clipboard';
import { liveSplitFixture } from './live-motion-split-fixture';

function fixture() {
  const source = liveSplitFixture();
  const copy = structuredClone(source.layers[0]);
  copy.id = 'copy';
  const first = { ...newLayer('First'), id: 'first' }, second = { ...newLayer('Second'), id: 'second' };
  source.layers.push(copy, first, second);
  return source;
}

it('cuts and repeatedly pastes detached audio with animated frames onto the destination owners',()=>{
  const source=fixture();
  source.assets=[{id:'sound',path:'assets/audio/sound.wav',audio:{name:'Sound',format:'pcm16-wav',sampleRate:8000,channels:1,frames:100}}];
  const cue={id:'cue',assetId:'sound',layerId:'track',startFrame:2,offsetSamples:10,endSamples:90,gain:.5};
  setAudioClips(source,[cue,{...cue,id:'scene',layerId:undefined}]);
  const before=structuredClone(source),{clipboard,project}=captureAnimatedFrameClipboard(source,['track','copy'],0,8,true);
  expect(source).toEqual(before);expect(project.audioClips!.map(c=>c.id)).toEqual(['scene']);
  source.audioClips![0].gain=.1;
  const out=prepareAnimatedFramePaste(project,2,['first','second'],clipboard);
  expect(out.audioClips!.at(-1)).toEqual({...cue,id:expect.any(String),layerId:'first',startFrame:4});
  const repeat=prepareAnimatedFramePaste(out,2,['first','second'],clipboard);
  expect(repeat.audioClips).toHaveLength(2);expect(repeat.audioClips!.at(-1)!.id).not.toBe(out.audioClips!.at(-1)!.id);
  expect(out.assets).toEqual(before.assets);
  const locked=structuredClone(project);locked.layers[3].locked=true;const saved=structuredClone(locked);
  expect(()=>prepareAnimatedFramePaste(locked,2,['first','second'],clipboard)).toThrow(/unlocked/);expect(locked).toEqual(saved);
});

it('pastes animation beyond the scene end while retaining other layer lengths', () => {
  const source = fixture(), before = structuredClone(source);
  const { clipboard } = captureAnimatedFrameClipboard(source, ['track', 'copy'], 0, 8, false);
  const out = prepareAnimatedFramePaste(source, 15, ['first', 'second'], clipboard);
  expect(out.duration).toBe(24);
  expect(out.layers[2].keys.map(key => key.frame)).toEqual([0, 15, 23]);
  expect(out.layers[2].liveMotionSpans![0]).toMatchObject({ start: 15, end: 23 });
  expect(out.layers[3].liveMotionSpans![0]).toMatchObject({ start: 15, end: 23 });
  for (const [index, layer] of out.layers.slice(0, 2).entries()) {
    expect(layer).toEqual({ ...before.layers[index], keys: [
      ...before.layers[index].keys, { frame: 12, shapes: [], endOfLayer: true },
    ] });
  }
  expect(source).toEqual(before);
});
