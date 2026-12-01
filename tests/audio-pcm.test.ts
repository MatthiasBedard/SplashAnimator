import {expect,it} from 'vitest';
import {audioSampleRange,mixTimelinePcm,type TimelinePcmClip} from '../packages/audio/src/pcm';
const options={startFrame:0,endFrame:4,fps:8000,sampleRate:8000,channelCount:1 as const};
const clip=(samples:number[],startFrame=0,gain=1):TimelinePcmClip=>({startFrame,gain,sampleRate:8000,channels:[new Float32Array(samples)]});
it('aligns graphic clips to fractional scene frames and keeps the source phase when entering mid-clip', () => {
  const settings = { ...options, endFrame: 7, fps: 29.97 };
  const repeated = [.25, -.5, .75, .125, -.25];
  const mixes = [
    { ...clip(repeated, 1), loopToEnd: true, playbackFrames: 2,
      exposure: { startFrame: 0, endFrame: 3, localFrame: 2 } },
    { ...clip(repeated, 3), loopToEnd: true, exposure: { startFrame: 4, endFrame: 6, localFrame: 2 } },
  ];
  const sample = (frame: number) => Math.round(frame * settings.sampleRate / settings.fps);
  const output = mixTimelinePcm(mixes, settings).channels[0];
  const expected = Float32Array.from({ length: sample(7) }, (_, i) => {
    if (i < sample(1)) return repeated[(i + sample(1)) % repeated.length];
    if (i >= sample(5) && i < sample(6)) return repeated[(i - sample(5)) % repeated.length];
    return 0;
  });
  expect(output).toEqual(expected);
  expect(mixTimelinePcm(mixes, { ...settings, startFrame: 5 }).channels[0]).toEqual(output.slice(sample(5)));
});
it('limits playback at an absolute frame boundary without restarting repeated samples', () => {
  const settings = { ...options, endFrame: 12 };
  const source = { ...clip([.25, .5, .75], 1), loopToEnd: true, playbackFrames: 5 };
  const mixed = mixTimelinePcm([source], settings);
  expect([...mixed.channels[0]]).toEqual([0, .25, .5, .75, .25, .5, 0, 0, 0, 0, 0, 0]);
  expect(mixTimelinePcm([source], { ...settings, startFrame: 3 }).channels[0]).toEqual(mixed.channels[0].slice(3));
  for (const playbackFrames of [-1, 0, 1.5, 100001, NaN])
    expect(() => mixTimelinePcm([{ ...source, playbackFrames }], settings)).toThrow(/playback length/);
});
it('animates balance with held edges, trimmed loop phase and explicit mono folding',()=>{
 const source={...clip([0,1,1,1,1,1,1,0],1),offsetSamples:1,endSamples:7,loopToEnd:true,balance:.75,
  balanceEnvelope:[{sample:1,balance:-1},{sample:3,balance:1}]};
 const before=structuredClone(source),stereo={...options,endFrame:14,channelCount:2 as const,convertChannels:true};
 const full=mixTimelinePcm([source],stereo);
 expect(full.channels[0]).toEqual(new Float32Array([0,1,1,1,0,0,0,1,1,1,0,0,0,1]));
 expect(full.channels[1]).toEqual(new Float32Array([0,0,0,1,1,1,1,0,0,1,1,1,1,0]));
 expect(mixTimelinePcm([source],{...stereo,startFrame:5,endFrame:12}).channels).toEqual(full.channels.map(c=>c.slice(5,12)));
 expect(mixTimelinePcm([source],{...stereo,channelCount:1}).channels[0]).toEqual(Float32Array.from(full.channels[0],(v,i)=>(v+full.channels[1][i])/2));
 const distinct={...source,channels:[source.channels[0],new Float32Array(8).fill(.5)]};
 expect(mixTimelinePcm([distinct],{...stereo,channelCount:1}).channels[0].slice(1,5)).toEqual(new Float32Array([.5,.5,.75,.25]));
 expect(source).toEqual(before);
});
it('rejects invalid balance envelopes and retains static and source validation and work budgets',()=>{
 const source=clip([1,1,1,1]);
 for(const balanceEnvelope of [[],null,[null],Array(9).fill({sample:0,balance:0}),[{sample:0,balance:NaN}],[{sample:0,balance:1.01}],[{sample:4,balance:0}],[{sample:.5,balance:0}],[{sample:1,balance:0},{sample:1,balance:1}]])
  expect(()=>mixTimelinePcm([{...source,gain:0,balanceEnvelope:balanceEnvelope as TimelinePcmClip['balanceEnvelope']}],options)).toThrow(/balance envelope/);
 const animated={...source,balanceEnvelope:[{sample:0,balance:0},{sample:3,balance:1}]};
 expect(()=>mixTimelinePcm([animated],{...options,maxWorkSamples:15})).toThrow(/budget/);
 expect(()=>mixTimelinePcm([{...animated,balance:NaN}],options)).toThrow(/balance/);
 expect(()=>mixTimelinePcm([{...animated,channels:[new Float32Array([NaN,1,1,1])]}],options)).toThrow(/finite/);
});
it('loops trimmed PCM through the requested end with original phase and bounded storage',()=>{
 const source={...clip([1,.25,-.5,.75,-1],1),offsetSamples:1,endSamples:4,repeatCount:1,loopToEnd:true};
 const before=structuredClone(source),full=mixTimelinePcm([source],{...options,endFrame:12});
 expect(full.channels[0]).toEqual(new Float32Array([0,.25,-.5,.75,.25,-.5,.75,.25,-.5,.75,.25,-.5]));
 expect(mixTimelinePcm([source],{...options,startFrame:5,endFrame:11}).channels[0]).toEqual(full.channels[0].slice(5,11));
 const long=mixTimelinePcm([{...source,startFrame:0}],{...options,startFrame:30001,endFrame:30004});
 expect(long.channels[0]).toEqual(new Float32Array([-.5,.75,.25]));expect(source).toEqual(before);
 for(const loopToEnd of [null,1,'true'])expect(()=>mixTimelinePcm([{...source,loopToEnd:loopToEnd as unknown as boolean}],options)).toThrow(/loop/);
 expect(()=>mixTimelinePcm([{...source,endSamples:1}],options)).toThrow(/nonempty/);
 expect(()=>mixTimelinePcm([{...source,repeatCount:NaN}],options)).toThrow(/repeat/);
 expect(()=>mixTimelinePcm([{...source,channels:[new Float32Array([NaN,.25,-.5,.75,-1])]}],options)).toThrow(/finite/);
 expect(()=>mixTimelinePcm([source],{...options,maxBytes:1})).toThrow(/budget/);
 const faded={...source,fadeInSamples:2,fadeOutSamples:2,volumeEnvelope:[{sample:0,gain:.5}]};
 expect(mixTimelinePcm([faded],{...options,endFrame:8}).channels[0]).toEqual(new Float32Array([0,0,-.25,0,0,-.25,0,0]));
});
it('interpolates trimmed volume points, holds outer levels and restarts repeats without range resets',()=>{
 const source={...clip(Array(12).fill(1),1),offsetSamples:2,endSamples:10,repeatCount:2,
  volumeEnvelope:[{sample:1,gain:.5},{sample:3,gain:1},{sample:5,gain:0}]};
 const before=structuredClone(source),full=mixTimelinePcm([source],{...options,endFrame:19});
 const cycle=[.5,.5,.75,1,.5,0,0,0];
 expect(full.channels[0]).toEqual(new Float32Array([0,...cycle,...cycle,0,0]));
 expect(mixTimelinePcm([source],{...options,startFrame:6,endFrame:13}).channels[0]).toEqual(full.channels[0].slice(6,13));
 expect(source).toEqual(before);
});
it('combines envelopes with fades, balance and gain before final clipping',()=>{
 const source={...clip([1,1,1,1],0,2),balance:-1,fadeInSamples:4,volumeEnvelope:[{sample:0,gain:.5}]};
 const mixed=mixTimelinePcm([source],{...options,channelCount:2,convertChannels:true});
 expect(mixed.channels).toEqual([new Float32Array([0,1/3,2/3,1]),new Float32Array(4)]);expect(mixed.clippedSamples).toBe(0);
});
it('bounds and validates all envelope points and accounts for interpolation work',()=>{
 const source=clip([1,1,1,1]);
 const bad=[[],Array.from({length:9},(_,sample)=>({sample,gain:1})),[{sample:0,gain:NaN}],[{sample:0,gain:1.01}],[{sample:0,gain:-1}],[{sample:4,gain:1}],[{sample:.5,gain:1}],[{sample:1,gain:1},{sample:1,gain:0}],[{sample:2,gain:1},{sample:1,gain:0}],null,[null]];
 for(const volumeEnvelope of bad)expect(()=>mixTimelinePcm([{...source,startFrame:100,gain:0,volumeEnvelope:volumeEnvelope as TimelinePcmClip['volumeEnvelope']}],options)).toThrow(/envelope/);
 const envelope={...source,volumeEnvelope:[{sample:0,gain:1},{sample:3,gain:0}]};
 expect(()=>mixTimelinePcm([envelope],{...options,maxWorkSamples:15})).toThrow(/work budget/);
 expect(mixTimelinePcm([envelope],{...options,maxWorkSamples:16}).channels[0]).toEqual(new Float32Array([1,2/3,1/3,0]));
 expect(()=>mixTimelinePcm([{...envelope,channels:[new Float32Array([1,1,NaN,1])]}],options)).toThrow(/samples/);
});
it('balances stereo channels linearly before optional mono averaging',()=>{
 const source={...clip([.5,-.5]),channels:[new Float32Array([.5,-.5]),new Float32Array([-.25,.75])]},before=structuredClone(source);
 for(const [balance,left,right] of [[-1,1,0],[-.5,1,.5],[0,1,1],[.5,.5,1],[1,0,1]]){
  const stereo=mixTimelinePcm([{...source,balance}],{...options,channelCount:2});
  expect(stereo.channels[0]).toEqual(new Float32Array([.5*left,-.5*left||0,0,0]));
  expect(stereo.channels[1]).toEqual(new Float32Array([-.25*right||0,.75*right,0,0]));
  const mono=mixTimelinePcm([{...source,balance}],{...options,convertChannels:true});
  expect(mono.channels[0]).toEqual(new Float32Array([(.5*left-.25*right)/2,(-.5*left+.75*right)/2,0,0]));
 }
 expect(source).toEqual(before);
});
it('duplicates mono before balance and preserves repeats, fades and selected phase',()=>{
 const source={...clip([.5,.5,.5,.5]),balance:1,repeatCount:2,fadeInSamples:2};
 const full=mixTimelinePcm([source],{...options,endFrame:8,channelCount:2,convertChannels:true});
 expect(full.channels[0]).toEqual(new Float32Array(8));
 expect(full.channels[1]).toEqual(new Float32Array([0,.5,.5,.5,0,.5,.5,.5]));
 const part=mixTimelinePcm([source],{...options,startFrame:3,endFrame:7,channelCount:2,convertChannels:true});
 for(let c=0;c<2;c++)expect(part.channels[c]).toEqual(full.channels[c].slice(3,7));
 expect(mixTimelinePcm([source],options).channels[0]).toEqual(new Float32Array([0,.25,.25,.25]));
});
it('rejects invalid balance and validates suppressed channels before final-sum clipping',()=>{
 for(const balance of [null,NaN,Infinity,-1.01,1.01,'0'])expect(()=>mixTimelinePcm([{...clip([.5],100),balance:balance as number}],options)).toThrow(/balance/);
 expect(()=>mixTimelinePcm([{...clip([.5]),balance:-1,channels:[new Float32Array([.5]),new Float32Array([NaN])]}],{...options,channelCount:2})).toThrow(/samples/);
 const mixed=mixTimelinePcm([{...clip([1],0,2),balance:-1},{...clip([-1]),balance:-1}],{...options,channelCount:2,convertChannels:true});
 expect(mixed.channels[0]).toEqual(new Float32Array([1,0,0,0]));expect(mixed.channels[1]).toEqual(new Float32Array(4));expect(mixed.clippedSamples).toBe(0);
});
it('repeats only the trimmed source with per-play fades, exact seams and finite tail',()=>{
 const source={...clip([1,.2,.4,.6,.8,1],1),offsetSamples:1,endSamples:5,repeatCount:3,fadeInSamples:2,fadeOutSamples:2};
 const before=structuredClone(source),result=mixTimelinePcm([source],{...options,endFrame:15});
 expect(result.channels[0]).toEqual(new Float32Array([0,0,.4,.6,0,0,.4,.6,0,0,.4,.6,0,0,0]));
 expect(source).toEqual(before);
 const selected=mixTimelinePcm([source],{...options,startFrame:6,endFrame:13});
 expect(selected.channels[0]).toEqual(result.channels[0].slice(6,13));
});
it('preserves repeated stereo phase at fractional fps and mixes overlaps before clipping',()=>{
 const base={startFrame:0,endFrame:12,fps:29.97,sampleRate:8000,channelCount:2 as const};
 const source={startFrame:1,sampleRate:8000,offsetSamples:3,endSamples:73,repeatCount:40,gain:2,
  channels:[Float32Array.from({length:100},(_,i)=>i%3/4),new Float32Array(100).fill(-.75)]};
 const whole=mixTimelinePcm([source],base),part=mixTimelinePcm([source],{...base,startFrame:4,endFrame:9});
 for(let c=0;c<2;c++)expect(part.channels[c]).toEqual(whole.channels[c].slice(part.startSample,part.endSample));
 const start=Math.round(8000/29.97);
 for(let i=0;i<2800;i++){
  expect(whole.channels[0][start+i]).toBe(source.channels[0][3+i%70]*2);
  expect(whole.channels[1][start+i]).toBe(-1);
 }
 expect(whole.clippedSamples).toBe(2800);
 const summed=mixTimelinePcm([{...clip([1],0,2),repeatCount:3},{...clip([-1]),repeatCount:3}],options);
 expect(summed.channels[0]).toEqual(new Float32Array([1,1,1,0]));expect(summed.clippedSamples).toBe(0);
});
it('bounds repeats without allocating repeated buffers or bypassing original validation',()=>{
 const source={...clip([.5]),repeatCount:10000};
 expect(mixTimelinePcm([source],{...options,maxWorkSamples:5}).channels[0]).toEqual(new Float32Array(4).fill(.5));
 for(const repeatCount of [null,0,-1,1.5,10001,NaN,Infinity,'2'])expect(()=>mixTimelinePcm([{...source,repeatCount:repeatCount as number}],options)).toThrow(/repeat count/);
 expect(()=>mixTimelinePcm([{...source,channels:[new Float32Array([NaN])],gain:0}],options)).toThrow(/normalized/);
 expect(mixTimelinePcm([{...source,endSamples:0}],options).channels[0]).toEqual(new Float32Array(4));
 expect(()=>mixTimelinePcm([{...source,startFrame:Number.MAX_SAFE_INTEGER}],options)).toThrow(/numeric timing/);
 expect(()=>mixTimelinePcm([source],{...options,maxWorkSamples:4})).toThrow(/work budget/);
});
it('mixes gaps, overlaps, gains and source offsets without changing inputs',()=>{
  const clips=[clip([0.5,0.25],1),{...clip([-1,0.5,0.5],2,0.5),offsetSamples:1}],before=structuredClone(clips);
  const result=mixTimelinePcm(clips,options);
  expect(Array.from(result.channels[0])).toEqual([0,0.5,0.5,0.25]);expect(result.peak).toBe(0.5);expect(result.clippedSamples).toBe(0);expect(clips).toEqual(before);
  clips[0].channels[0].fill(0);expect(result.channels[0][1]).toBe(0.5);
});
it('clips only the final sum and reports channel samples and peak',()=>{
  const result=mixTimelinePcm([clip([1,-1,0.5],0,2),clip([-0.5,0.5,-0.5])],options);
  expect(Array.from(result.channels[0])).toEqual([1,-1,0.5,0]);expect(result.peak).toBe(1.5);expect(result.clippedSamples).toBe(2);
  expect(mixTimelinePcm([clip([1],0,2),clip([-1])],options).clippedSamples).toBe(0);
});
it('preserves selected-range sample phase at fractional fps and stereo separation',()=>{
  const base={startFrame:0,endFrame:10,fps:29.97,sampleRate:8000,channelCount:2 as const};
  const frames=audioSampleRange(0,10,29.97,8000).end;
  const clips=[{startFrame:0,sampleRate:8000,channels:[Float32Array.from({length:frames},(_,i)=>i%2?0.25:-0.25),new Float32Array(frames).fill(0.75)]}];
  const whole=mixTimelinePcm(clips,base),range=mixTimelinePcm(clips,{...base,startFrame:3,endFrame:7});
  expect(range.startSample).toBe(Math.round(3*8000/29.97));
  for(let c=0;c<2;c++)expect(range.channels[c]).toEqual(whole.channels[c].slice(range.startSample,range.endSample));
  expect(mixTimelinePcm([],{...options,channelCount:2}).channels).toEqual([new Float32Array(4),new Float32Array(4)]);
});
it('rejects invalid original samples even in inaudible clips and validates all inputs atomically',()=>{
  const valid=clip([0.5]);
  for(const bad of [clip([NaN]),clip([Infinity]),clip([1.01]),{...clip([0]),gain:17},{...clip([0]),offsetSamples:2},{...clip([0]),sampleRate:44100},clip([0],-1),{...clip([0]),channels:[new Float32Array(1),new Float32Array(2)]}]){
    expect(()=>mixTimelinePcm([valid,{...bad,startFrame:bad.startFrame===-1?-1:1000}],options)).toThrow();expect(valid.channels[0][0]).toBe(0.5);
  }
  for(const bad of [{...options,maxBytes:15},{...options,maxWorkSamples:3},{...options,channelCount:3 as 1},{...options,fps:0},{...options,endFrame:0}])expect(()=>mixTimelinePcm([],bad)).toThrow();
  expect(()=>audioSampleRange(0,Number.MAX_SAFE_INTEGER,0.1,48000)).toThrow();
});
it('uses exact output and work budget boundaries with exhausted source offsets',()=>{
  const source={...clip([0.5,0.25]),offsetSamples:2};
  expect(mixTimelinePcm([source],{...options,maxBytes:16,maxWorkSamples:6}).channels[0]).toEqual(new Float32Array(4));
  expect(()=>mixTimelinePcm([source],{...options,maxWorkSamples:5})).toThrow(/work budget/);
});

it('matches ordered scalar mixing across block boundaries, sparse clips and selected ranges',()=>{
  const config={startFrame:3,endFrame:28,fps:29.97,sampleRate:8000,channelCount:2 as const};
  const clips=Array.from({length:24},(_,i)=>({startFrame:i,offsetSamples:i%5,gain:i%3===0?-2:1.5,sampleRate:8000,
    channels:[Float32Array.from({length:1100},(_,j)=>((j*7+i)%17-8)/8),Float32Array.from({length:1100},(_,j)=>((j+i)%9-4)/4)]}));
  const actual=mixTimelinePcm(clips,config),expected=actual.channels.map(c=>new Float32Array(c.length));let peak=0,clipped=0;
  for(let i=0;i<expected[0].length;i++)for(let c=0;c<2;c++){
    const at=actual.startSample+i;let sum=0;
    for(const clip of clips){const index=at-Math.round(clip.startFrame*8000/29.97)+clip.offsetSamples;if(index>=clip.offsetSamples&&index<clip.channels[c].length)sum+=clip.channels[c][index]*clip.gain;}
    peak=Math.max(peak,Math.abs(sum));if(Math.abs(sum)>1)clipped++;expected[c][i]=Math.max(-1,Math.min(1,sum));
  }
  expect(actual.channels).toEqual(expected);expect(actual.peak).toBe(peak);expect(actual.clippedSamples).toBe(clipped);
  const sparse=mixTimelinePcm([clip([1],1023),clip([-1],1024),clip([0.5],4096)],{...options,endFrame:6144});
  expect(sparse.channels[0][1023]).toBe(1);expect(sparse.channels[0][1024]).toBe(-1);expect(sparse.channels[0][4096]).toBe(0.5);
  expect(sparse.channels[0].reduce((n,v)=>n+(v!==0?1:0),0)).toBe(3);
});

it('explicitly duplicates mono and averages stereo before gain and final clipping',()=>{
 const mono=clip([0.5,-1]),stereo={...clip([1,-1]),channels:[new Float32Array([1,-1]),new Float32Array([-1,0.5])]};
 expect(()=>mixTimelinePcm([mono,stereo],options)).toThrow(/channels/);
 const down=mixTimelinePcm([mono,stereo],{...options,convertChannels:true});expect(Array.from(down.channels[0])).toEqual([0.5,-1,0,0]);expect(down.peak).toBe(1.25);expect(down.clippedSamples).toBe(1);
 const up=mixTimelinePcm([mono,stereo],{...options,channelCount:2,convertChannels:true});expect(Array.from(up.channels[0])).toEqual([1,-1,0,0]);expect(Array.from(up.channels[1])).toEqual([-0.5,-0.5,0,0]);
 expect(()=>mixTimelinePcm([mono],{...options,convertChannels:'yes' as unknown as boolean})).toThrow(/conversion/);
 const invalid={...stereo,channels:[stereo.channels[0],new Float32Array([NaN,0])]};expect(()=>mixTimelinePcm([invalid],{...options,convertChannels:true})).toThrow(/samples/);
 expect(()=>mixTimelinePcm([stereo],{...options,convertChannels:true,maxWorkSamples:11})).toThrow(/work budget/);
 expect(mixTimelinePcm([stereo],{...options,convertChannels:true,maxWorkSamples:12}).channels[0][1]).toBe(-0.25);
});

it('applies clip-relative endpoint fades after offsets and preserves selected-range phase',()=>{
 const source={...clip(Array(10).fill(1),2,2),offsetSamples:2,fadeInSamples:3,fadeOutSamples:4};
 const full=mixTimelinePcm([source],{...options,endFrame:12});
 expect(Array.from(full.channels[0])).toEqual([0,0,0,1,1,1,1,1,Math.fround(2/3),0,0,0]);expect(full.peak).toBe(2);expect(full.clippedSamples).toBe(4);
 const selected=mixTimelinePcm([source],{...options,startFrame:4,endFrame:9});expect(selected.channels[0]).toEqual(full.channels[0].slice(4,9));
 expect(mixTimelinePcm([{...clip([1,1,1,1]),fadeInSamples:4,fadeOutSamples:4}],options).channels[0]).toEqual(new Float32Array([0,2/9,2/9,0]));
 expect(mixTimelinePcm([{...clip([1,1,1,1]),fadeInSamples:1,fadeOutSamples:1}],options).channels[0]).toEqual(new Float32Array([0,1,1,0]));
});
it('validates original fade lengths even outside the selected range',()=>{
 for(const value of [-1,1.5,Infinity,NaN,null,5])for(const field of ['fadeInSamples','fadeOutSamples'])expect(()=>mixTimelinePcm([{...clip([1,1,1,1],100),[field]:value}],options)).toThrow(/fade/);
 expect(()=>mixTimelinePcm([{...clip([1,1]),offsetSamples:2,fadeInSamples:1}],options)).toThrow(/fade/);
 const source=clip([NaN]);expect(()=>mixTimelinePcm([{...source,fadeInSamples:1}],options)).toThrow(/samples/);
});

it('trims at an exclusive source out point and anchors fades to the trimmed span',()=>{
 const source={...clip([1,1,1,1,1,1,1,1,1,1],1),offsetSamples:2,endSamples:7,fadeInSamples:3,fadeOutSamples:3};
 const before=structuredClone(source),full=mixTimelinePcm([source],{...options,endFrame:10});
 expect(full.channels[0]).toEqual(new Float32Array([0,0,.5,1,.5,0,0,0,0,0]));
 expect(mixTimelinePcm([source],{...options,startFrame:3,endFrame:7}).channels[0]).toEqual(full.channels[0].slice(3,7));
 expect(source).toEqual(before);
 expect(mixTimelinePcm([{...source,endSamples:2,fadeInSamples:0,fadeOutSamples:0}],options).channels[0]).toEqual(new Float32Array(4));
});

it('validates out points and the entire original source even when trims make it inaudible',()=>{
 for(const endSamples of [-1,1,2.5,11,NaN,Infinity,null]){
  const source={...clip(Array(10).fill(.5),100),offsetSamples:2,endSamples:endSamples as number};
  expect(()=>mixTimelinePcm([source],options)).toThrow(/out point/);
 }
 expect(()=>mixTimelinePcm([{...clip([1,1,1,1]),endSamples:2,fadeOutSamples:3}],options)).toThrow(/fade/);
 expect(()=>mixTimelinePcm([{...clip([1,NaN]),endSamples:1}],options)).toThrow(/samples/);
 expect(()=>mixTimelinePcm([{...clip([1,1,1,1]),endSamples:1}],{...options,maxWorkSamples:7})).toThrow(/work budget/);
});
