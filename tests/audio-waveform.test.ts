import {describe,it,expect} from 'vitest';
import {audioWaveformPath,audioWaveformPaths,boundLayerWaveformClip,skippedTimelineAudioStarts,timelineWaveformSampleRate,waveformClipSamples,waveformProjectRange,waveformRepeatMarks,waveformStopMarkers} from '../apps/editor/src/audio-waveform';
import {newProject,clone,setLayerFrameCount,validateProject} from '../packages/document/src';
import {mixTimelinePcm} from '../packages/audio/src/pcm';
import {automaticProjectAudioSampleRate} from '../packages/audio/src/clip-timing';
const signal=()=>new AbortController().signal;
it('keeps a common high waveform rate and ignores unreferenced sounds', () => {
  const project = newProject();
  const audio = { name: 'Tone', format: 'pcm16-wav' as const, channels: 1 as const, frames: 8000 };
  project.assets = [
    { id: 'high', path: 'assets/audio/high.wav', audio: { ...audio, sampleRate: 96000 } },
    { id: 'standard', path: 'assets/audio/standard.wav', audio: { ...audio, sampleRate: 48000 } },
  ];
  const clip = { id: 'a', assetId: 'high', startFrame: 0, offsetSamples: 0, gain: 1 };
  expect(timelineWaveformSampleRate(project)).toBe(48000);
  project.audioClips = [clip];
  expect(timelineWaveformSampleRate(project)).toBe(96000);
  project.audioClips.push({ ...clip, id: 'b', assetId: 'standard' });
  expect(timelineWaveformSampleRate(project)).toBe(48000);
  project.audioClips[0] = { ...clip, offsetSamples: 1, endSamples: 1 };
  expect(timelineWaveformSampleRate(project)).toBe(48000);
  project.audioClips[0] = { ...clip, offsetSamples: 1, volumeEnvelope: [{ sample: 0, gain: .25 }, { sample: 1, gain: 1 }] };
  expect(timelineWaveformSampleRate(project)).toBe(96000);
  project.audioClips[0] = { ...clip, offsetSamples: 1, endSamples: 2 };
  expect(timelineWaveformSampleRate(project)).toBe(96000);
  project.audioClips[0] = { ...clip, offsetSamples: 1, balanceEnvelope: [{ sample: 7998, balance: 1 }] };
  expect(timelineWaveformSampleRate(project)).toBe(96000);
  expect(automaticProjectAudioSampleRate(project)).toBe(96000);
  project.assets[1].audio!.sampleRate = 8000;
  project.audioClips = [{ ...clip, assetId: 'standard' }];
  expect(automaticProjectAudioSampleRate(project)).toBe(8000);
  expect(timelineWaveformSampleRate(project)).toBe(48000);
});
it('uses scene order for idle-only starts and retains arbitration after viewport culling', () => {
  const p = newProject();
  p.schemaVersion = 74;
  p.fps = 10;
  p.assets = [{ id: 'a', path: 'assets/audio/a.wav', audio: { name: 'A', format: 'pcm16-wav', sampleRate: 48000, channels: 1, frames: 24000 } }];
  const base = { assetId: 'a', offsetSamples: 0, gain: 1 };
  p.audioClips = [{ ...base, id: 'early', startFrame: 4, startMode: 'if-idle' },
    { ...base, id: 'first', startFrame: 1 }, { ...base, id: 'on-stop', startFrame: 6, startMode: 'if-idle' },
    { ...base, id: 'tie', startFrame: 6, startMode: 'if-idle' }];
  expect([...skippedTimelineAudioStarts(p)]).toEqual(['early', 'tie']);
  const clipped = waveformProjectRange(p, 6, 7, 48000);
  expect(clipped.audioClips!.map(clip => [clip.id, clip.muted, clip.startMode])).toEqual([
    ['early', true, undefined], ['on-stop', undefined, undefined], ['tie', true, undefined],
  ]);
  p.audioClips[1].muted = true;
  expect([...skippedTimelineAudioStarts(p)]).toEqual(['on-stop', 'tie']);
});
it('places one stop marker per visible frame and retains the viewport left edge', () => {
  const clip = { id: 'stop', assetId: 'a', startFrame: 2, offsetSamples: 0, gain: 1 };
  const clips = [clip, { ...clip, playbackFrames: 3 }, { ...clip, playbackFrames: 6 },
    { ...clip, startFrame: 4, playbackFrames: 4 }, { ...clip, playbackFrames: 8 }, { ...clip, playbackFrames: 10 }];
  expect(waveformStopMarkers(clips, 8, 24, 48, 16)).toEqual([{ frame: 9, x: 0 }]);
  expect(waveformStopMarkers(clips, 8, 18, 60, 12)).toEqual([{ frame: 9, x: 0 }, { frame: 11, x: 36 }]);
});
describe('waveform viewport selection',()=>{
  it('clips the layer plot to the owning key and layer end while retaining the full scene sound', () => {
    const project = newProject();
    project.schemaVersion = 72;
    project.duration = 12;
    project.fps = 10;
    const layer = project.layers[0];
    layer.keys.push({ frame: 3, shapes: [] });
    setLayerFrameCount(layer, 6, project.duration);
    project.assets = [{ id: 'tone', path: 'assets/audio/tone.wav', audio: {
      name: 'Tone', format: 'pcm16-wav', sampleRate: 8000, channels: 1, frames: 6400,
    } }];
    const clip = { id: 'cue', assetId: 'tone', layerId: layer.id, startFrame: 0, offsetSamples: 0, gain: 1 };
    project.audioClips = [clip];
    const before = clone(project);
    const visible = waveformProjectRange(project, 0, 5, 48000, boundLayerWaveformClip);
    expect(validateProject(visible).audioClips).toEqual([{ ...clip, playbackFrames: 3 }]);
    expect(waveformProjectRange(project, 3, 5, 48000, boundLayerWaveformClip).audioClips).toEqual([]);
    expect(waveformProjectRange(project, 3, 5, 48000).audioClips).toEqual([clip]);
    expect(project).toEqual(before);
    project.audioClips = [{ ...clip, startFrame: 3 }];
    expect(waveformProjectRange(project, 3, 7, 48000, boundLayerWaveformClip).audioClips)
      .toEqual([{ ...clip, startFrame: 3, playbackFrames: 3 }]);
  });
  it('retains a loop near the scene end after finite repeats would have finished',()=>{
    const p=newProject();p.schemaVersion=70;p.fps=29.97;p.duration=200;
    p.assets=[{id:'a',path:'assets/audio/a.wav',audio:{name:'A',format:'pcm16-wav',sampleRate:8000,channels:1,frames:160}}];
    p.audioClips=[{id:'c',assetId:'a',startFrame:1,offsetSamples:80,endSamples:160,gain:1,repeatCount:3,loopToEnd:true}];
    const before=clone(p);expect(waveformProjectRange(p,199,200,48000).audioClips).toEqual(p.audioClips);
    expect(waveformProjectRange(p,0,1,48000).audioClips).toEqual([]);expect(p).toEqual(before);
    delete p.audioClips[0].loopToEnd;expect(waveformProjectRange(p,199,200,48000).audioClips).toEqual([]);
  });
  it('retains global solo silence when the solo is offscreen or on another layer',()=>{
    const p=newProject();p.schemaVersion=68;p.duration=200;
    p.assets=[{id:'a',path:'assets/audio/a.wav',audio:{name:'A',format:'pcm16-wav',sampleRate:8000,channels:1,frames:8000}}];
    p.audioClips=[{id:'visible',assetId:'a',startFrame:0,offsetSamples:0,gain:1},{id:'solo',assetId:'a',startFrame:100,offsetSamples:0,gain:1,solo:true}];
    const before=clone(p),visible=waveformProjectRange(p,0,1,48000);
    expect(visible.audioClips).toEqual([{...p.audioClips[0],muted:true}]);expect(p).toEqual(before);
    p.audioClips[1].startFrame=0;const together=waveformProjectRange(p,0,1,48000);
    expect(together.audioClips![0].muted).toBe(true);expect(together.audioClips![1].muted).toBeUndefined();
  });
  it('retains later repeats through viewport culling and removes the exact final boundary',()=>{
    const p=newProject();p.schemaVersion=65;p.fps=100;p.duration=20;
    p.assets=[{id:'a',path:'assets/audio/a.wav',audio:{name:'A',format:'pcm16-wav',sampleRate:8000,channels:1,frames:160}}];
    p.audioClips=[{id:'c',assetId:'a',startFrame:0,offsetSamples:80,endSamples:160,gain:1,repeatCount:3}];
    expect(waveformProjectRange(p,2,3,48000).audioClips).toHaveLength(1);
    expect(waveformProjectRange(p,3,4,48000).audioClips).toHaveLength(0);
  });
  const fixture=()=>{
    const project=newProject();project.fps=100;project.duration=200;
    project.assets=[{id:'a',path:'assets/audio/a.wav',audio:{name:'A',format:'pcm16-wav',sampleRate:8000,channels:1,frames:160}}];
    project.audioClips=[0,2,4,100].map(startFrame=>({id:`c${startFrame}`,assetId:'a',startFrame,offsetSamples:0,gain:1}));
    return project;
  };
  it('excludes clips ending at the left edge and starting at the right edge without changing the document',()=>{
    const project=fixture(),before=clone(project);
    expect(waveformProjectRange(project,2,4,48000).audioClips!.map(c=>c.id)).toEqual(['c2']);
    expect(waveformProjectRange(project,50,60,48000).audioClips).toEqual([]);
    expect(project).toEqual(before);
  });
  it('uses converted source length minus converted offset, including fractional frame rates',()=>{
    const project=fixture();project.fps=29.97;project.assets[0].audio!.sampleRate=44100;project.assets[0].audio!.frames=1472;
    project.audioClips=[{id:'edge',assetId:'a',startFrame:0,offsetSamples:0,gain:1}];
    // Frame 1 begins at sample 1602; the resampled clip contains 1602 samples.
    expect(waveformProjectRange(project,1,2,48000).audioClips).toEqual([]);
    project.assets[0].audio!.frames=1473;
    expect(waveformProjectRange(project,1,2,48000).audioClips).toHaveLength(1);
    project.audioClips[0].offsetSamples=1;
    expect(waveformProjectRange(project,1,2,48000).audioClips).toEqual([]);
  });
  it('validates offscreen clips before filtering and rejects invalid viewport ranges',()=>{
    const project=fixture();project.audioClips![3].gain=NaN;
    expect(()=>waveformProjectRange(project,0,2,48000)).toThrow();
    expect(()=>waveformProjectRange(fixture(),199,201,48000)).toThrow();
  });
  it('culls trimmed spans using their rounded out point instead of the original source end',()=>{
    const project=fixture();project.schemaVersion=62;
    project.audioClips=[{id:'trim',assetId:'a',startFrame:0,offsetSamples:0,endSamples:80,gain:1}];
    expect(waveformProjectRange(project,0,1,48000).audioClips).toHaveLength(1);
    expect(waveformProjectRange(project,1,2,48000).audioClips).toEqual([]);
    project.audioClips[0].endSamples=81;
    expect(waveformProjectRange(project,1,2,48000).audioClips).toHaveLength(1);
  });
});
describe('waveform repeat markers', () => {
  const viewport = { frameStart: 0, width: 96, cellWidth: 24, fps: 100, duration: 4, sampleRate: 48000 };
  it('marks only internal, visible starts at the rounded trim length and merges overlapping ticks', () => {
    const finite = { start: 0, end: 1440, passSamples: 480 };
    expect(waveformRepeatMarks([finite, { ...finite, start: 20 }], viewport)).toBe('M24,0v1M48,0v1');
    expect(waveformRepeatMarks([finite], { ...viewport, frameStart: 1, width: 48 })).toBe('M24,0v1');
    expect(waveformRepeatMarks([finite], { ...viewport, width: 48 })).toBe('M24,0v1');
    expect(waveformRepeatMarks([finite], { ...viewport, duration: 2 })).toBe('M24,0v1');
    expect(waveformRepeatMarks([{ ...finite, end: 480 }], viewport)).toBe('');
    expect(waveformRepeatMarks([{ ...finite, start: 600, phaseStart: -240 }], viewport)).toBe('M36,0v1M60,0v1');
  });
  it('skips dense loops and uses separately rounded source in and out points', () => {
    const clip = { id: 'c', assetId: 'a', startFrame: 1, offsetSamples: 5, endSamples: 6, gain: 1, loopToEnd: true };
    const timing = waveformClipSamples(clip, { frames: 100, sampleRate: 44100 }, viewport, 48000);
    expect(timing).toEqual({ start: 480, phaseStart: 480, end: 1920, passSamples: 2 });
    expect(waveformRepeatMarks([timing], viewport)).toBe('');
    expect(waveformRepeatMarks([{ start: 480, end: 1920, passSamples: 480 }], viewport)).toBe('M48,0v1M72,0v1');
  });
});
describe('timeline waveform envelopes',()=>{
  it('keeps silence empty and preserves signed peaks from both stereo channels',async()=>{
    expect(await audioWaveformPath([new Float32Array(80)],8000,100,0,2,2,signal())).toBe('');
    const left=new Float32Array(80),right=new Float32Array(80);
    left[1]=.5;right[20]=-1;right[50]=1;
    expect(await audioWaveformPath([left,right],8000,100,0,2,2,signal())).toBe('M0.5,13.00V43.00M1.5,3.00V23.00');
  });
  it('draws combined and separate stereo paths from the same signed samples',async()=>{
    const left=new Float32Array(80),right=new Float32Array(80);
    left[20]=.5;right[20]=-1;right[40]=.25;
    expect(await audioWaveformPaths([left,right],8000,100,0,2,2,signal(),true)).toEqual({
      combined:'M0.5,13.00V43.00M1.5,18.00V23.00',
      left:'M0.5,13.00V23.00',right:'M0.5,23.00V43.00M1.5,18.00V23.00',
    });
  });
  it('uses absolute sample boundaries when the viewport starts at a fractional-rate frame',async()=>{
    const rate=8000,fps=29.97,first=7,base=Math.round(first*rate/fps);
    const samples=new Float32Array(Math.round((first+2)*rate/fps)-base);
    samples[Math.round((first+.5)*rate/fps)-base]=1;
    expect(await audioWaveformPath([samples],rate,fps,first,2,4,signal())).toBe('M1.5,3.00V23.00');
  });
  it('shows the actual mixed offset and gain at the timeline frame',async()=>{
    const samples=new Float32Array(160);samples.fill(1,80);
    const mixed=mixTimelinePcm([{startFrame:2,offsetSamples:80,gain:.5,channels:[samples],sampleRate:8000}],
      {startFrame:0,endFrame:4,fps:100,sampleRate:8000,channelCount:1});
    expect(await audioWaveformPath(mixed.channels,8000,100,0,2,8,signal())).toBe('M4.5,13.00V23.00M5.5,13.00V23.00');
  });
  it('cancels during a long scan',async()=>{
    const controller=new AbortController();
    const work=audioWaveformPath([new Float32Array(100000)],8000,1,0,8,100,controller.signal);
    controller.abort();await expect(work).rejects.toThrow();
  });
  it('preserves the mixed fade envelope',async()=>{
    const mixed=mixTimelinePcm([{startFrame:0,fadeInSamples:80,channels:[new Float32Array(80).fill(1)],sampleRate:8000}],
      {startFrame:0,endFrame:1,fps:100,sampleRate:8000,channelCount:1});
    expect(await audioWaveformPath(mixed.channels,8000,100,0,2,2,signal())).toBe('M0.5,13.13V23.00M1.5,3.00V23.00');
  });
  it('rejects invalid dimensions and sample values',async()=>{
    await expect(audioWaveformPath([new Float32Array([NaN])],8000,100,0,2,2,signal())).rejects.toThrow('sample');
    await expect(audioWaveformPath([new Float32Array(80)],8000,100,0,2,9000,signal())).rejects.toThrow('range');
  });
});
it('draws repeated volume envelopes at their actual sample positions',async()=>{
 const channels=mixTimelinePcm([{startFrame:0,sampleRate:8000,channels:[new Float32Array(80).fill(1)],repeatCount:2,volumeEnvelope:[{sample:0,gain:0},{sample:40,gain:1}]}],{startFrame:0,endFrame:2,fps:100,sampleRate:8000,channelCount:1}).channels;
 expect(await audioWaveformPath(channels,8000,100,0,2,4,signal())).toBe('M0.5,3.50V23.00M1.5,3.00V23.00M2.5,3.50V23.00M3.5,3.00V23.00');
});
