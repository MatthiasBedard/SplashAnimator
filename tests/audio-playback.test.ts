import {expect,it,vi} from 'vitest';
import {createAudioPlayback,startMovieAudioWithEvents,startTimelineAudioPlayback} from '../packages/audio/src/playback';
const config={startFrame:0,endFrame:24,fps:24,sampleRate:8000};
it('auditions selected PCM precision in owned playback buffers without changing the mix',()=>{
 const {context}=fixture(),input=new Float32Array(8000);input.set([-1,-.5,-1/256,0,1/256,.123456,1]);const before=input.slice();
 let copied=new Float32Array(8000);
 context.createBuffer.mockImplementation(()=>({copyToChannel:(source:Float32Array)=>copied.set(source),getChannelData:()=>copied,numberOfChannels:1}) as never);
 for(const [bitDepth,expected] of [[8,[-1,-.5,0,0,1/128,16/128,127/128]],[16,[-1,-.5,-1/256,0,1/256,4045/32768,32767/32768]],[24,[-1,-.5,-1/256,0,1/256,1035624/8388608,8388607/8388608]]] as const){
  const quantized=createAudioPlayback(context as unknown as AudioContext,[input],{...config,bitDepth});
  expect([...copied.slice(0,7)]).toEqual(expected);expect(input).toEqual(before);quantized.dispose();
 }
 copied=new Float32Array(8000);const original=createAudioPlayback(context as unknown as AudioContext,[input],config);expect(copied).toEqual(before);original.dispose();
 context.createBuffer.mockClear();expect(()=>createAudioPlayback(context as unknown as AudioContext,[input],{...config,bitDepth:64 as 8})).toThrow(/precision/);expect(context.createBuffer).not.toHaveBeenCalled();
});
function fixture(loop=false){
 const nodes:{start:ReturnType<typeof vi.fn>;stop:ReturnType<typeof vi.fn>;disconnect:ReturnType<typeof vi.fn>;connect:ReturnType<typeof vi.fn>;onended:(()=>void)|null;buffer:unknown}[]=[];
 const copyToChannel=vi.fn(),context={sampleRate:8000,state:'running',currentTime:0,destination:{},resume:vi.fn(async()=>{}),close:vi.fn(),createBuffer:vi.fn(()=>({copyToChannel})),createBufferSource:vi.fn(()=>{const n={start:vi.fn(),stop:vi.fn(),disconnect:vi.fn(),connect:vi.fn(),onended:null as (()=>void)|null,buffer:null as unknown};nodes.push(n);return n;})};
 const playback=createAudioPlayback(context as unknown as AudioContext,[new Float32Array(8000)],{...config,loop});return {context,nodes,playback,copyToChannel};
}
it('creates silently, schedules offsets, pauses and seeks without implicit playback',async()=>{
 const {context,nodes,playback}=fixture();expect(nodes).toHaveLength(0);await playback.play();expect(nodes[0].start).toHaveBeenCalledWith(0,0);context.currentTime=0.25;expect(playback.pause()).toMatchObject({frame:6,playing:false});expect(nodes[0].stop).toHaveBeenCalledOnce();context.currentTime=1;await playback.play();expect(nodes[1].start).toHaveBeenCalledWith(1,0.25);expect(playback.seek(12)).toMatchObject({frame:12,playing:false});expect(nodes[1].disconnect).toHaveBeenCalledOnce();await playback.play();expect(nodes[2].start).toHaveBeenCalledWith(1,0.5);playback.dispose();playback.dispose();expect(context.close).not.toHaveBeenCalled();expect(nodes[2].stop).toHaveBeenCalledOnce();expect(()=>playback.position()).toThrow();
});
it('invalid seeks preserve an active source and duplicate play does not restart',async()=>{
 const {nodes,playback}=fixture();await playback.play();await playback.play();expect(nodes).toHaveLength(1);expect(()=>playback.seek(24)).toThrow();expect(nodes[0].stop).not.toHaveBeenCalled();expect(playback.position().playing).toBe(true);
});
it('loops a single source across wraps and pauses, resumes and seeks on the same range',async()=>{
 const {context,nodes,playback}=fixture(true);
 await playback.play();expect(nodes[0]).toMatchObject({loop:true});
 context.currentTime=2.25;expect(playback.position()).toMatchObject({frame:6,playing:true,ended:false});
 await playback.play();expect(nodes).toHaveLength(1);
 expect(playback.pause()).toMatchObject({frame:6,playing:false});
 context.currentTime=3;await playback.play();expect(nodes[1].start).toHaveBeenCalledWith(3,.25);
 expect(nodes[1]).toMatchObject({loop:true});
 playback.seek(12);expect(nodes[1].stop).toHaveBeenCalledOnce();
 await playback.play();expect(nodes[2].start).toHaveBeenCalledWith(3,.5);
 playback.dispose();expect(nodes[2].stop).toHaveBeenCalledOnce();expect(context.close).not.toHaveBeenCalled();
});
it('changes preview volume without restarting sources or changing prepared PCM',async()=>{
 const {context,nodes,playback,copyToChannel}=fixture();
 const gain={gain:{value:1,setValueAtTime:vi.fn()},connect:vi.fn(),disconnect:vi.fn()};
 Object.assign(context,{createGain:vi.fn(()=>gain)});
 await playback.play();playback.setVolume(.5);
 expect(gain.gain.value).toBe(.5);expect(nodes[0].connect).toHaveBeenLastCalledWith(gain);
 expect(nodes[0].stop).not.toHaveBeenCalled();expect(nodes).toHaveLength(1);
 context.currentTime=.25;playback.setVolume(0);expect(gain.gain.setValueAtTime).toHaveBeenLastCalledWith(0,.25);
 for(const value of [-1,1.1,NaN,Infinity])expect(()=>playback.setVolume(value)).toThrow();
 expect(copyToChannel).toHaveBeenCalledTimes(1);
 playback.pause();await playback.play();expect(nodes[1].connect).toHaveBeenCalledWith(gain);
 playback.dispose();expect(gain.disconnect).toHaveBeenCalledOnce();expect(()=>playback.setVolume(1)).toThrow();
});
it('pending resume cannot revive paused, sought or disposed playback',async()=>{
 for(const mode of ['pause','seek','dispose']){const {context,nodes,playback}=fixture();let release!:()=>void;context.resume.mockImplementation(()=>new Promise<void>(r=>release=r));const pending=playback.play();if(mode==='pause')playback.pause();if(mode==='seek')playback.seek(4);if(mode==='dispose')playback.dispose();release();expect(await pending).toBeNull();expect(nodes).toHaveLength(0);}
});
it('source start failures clean up and a retry can succeed',async()=>{
 const {context,nodes,playback}=fixture(),create=context.createBufferSource.getMockImplementation()!;context.createBufferSource.mockImplementationOnce(()=>{const n=create();n.start.mockImplementation(()=>{throw Error('start failed');});return n;});await expect(playback.play()).rejects.toThrow('start failed');expect(nodes[0].disconnect).toHaveBeenCalledOnce();expect(playback.position().playing).toBe(false);await playback.play();expect(playback.position().playing).toBe(true);
});
it('rejects invalid original PCM before creating platform buffers',()=>{
 const {context}=fixture();context.createBuffer.mockClear();const samples=new Float32Array(8000);samples[7999]=NaN;expect(()=>createAudioPlayback(context as unknown as AudioContext,[samples],config)).toThrow();expect(context.createBuffer).not.toHaveBeenCalled();expect(Number.isNaN(samples[7999])).toBe(true);
});

it('uses the original rounded sample for playback start and wraps the visual frame with the audio buffer',()=>{
 const {context,nodes}=fixture();
 const loop=startTimelineAudioPlayback(context as unknown as AudioContext,[new Float32Array(1335)],{fps:29.97,startFrame:0,endFrame:5,firstFrame:2});
 expect(nodes[0]).toMatchObject({loop:true});
 expect(nodes[0].start).toHaveBeenCalledWith(0,534/8000);
 expect(loop.position()).toEqual({frame:2,absoluteFrame:2,ended:false});
 context.currentTime=(1335-534-0.25)/8000;
 expect(loop.position()).toEqual({frame:4,absoluteFrame:4,ended:false});
 context.currentTime=(1335-534+0.25)/8000;
 expect(loop.position()).toEqual({frame:0,absoluteFrame:5,ended:false});
 context.currentTime=(1335-534+267.25)/8000;
 expect(loop.position()).toEqual({frame:1,absoluteFrame:6,ended:false});
 loop.stop();loop.stop();
 expect(nodes[0].stop).toHaveBeenCalledOnce();
 expect(nodes[0].disconnect).toHaveBeenCalledOnce();
 expect(()=>loop.position()).toThrow();
});

it('loops only a selected fractional-rate range on the absolute frame boundaries', () => {
 const {context,nodes}=fixture();
 const options = {fps:29.97,startFrame:2,endFrame:5,firstFrame:3};
 const loop = startTimelineAudioPlayback(context as unknown as AudioContext, [new Float32Array(801)], options);
 expect(nodes[0].start).toHaveBeenCalledWith(0, (801 - 534) / 8000);
 expect(loop.position()).toEqual({frame:3,absoluteFrame:3,ended:false});
 context.currentTime = (534 - .25) / 8000;
 expect(loop.position()).toEqual({frame:4,absoluteFrame:4,ended:false});
 context.currentTime = (534 + .25) / 8000;
 expect(loop.position()).toEqual({frame:2,absoluteFrame:5,ended:false});
 expect(() => startTimelineAudioPlayback(context as unknown as AudioContext, [new Float32Array(801)],
   {...options,firstFrame:0})).toThrow(/position/);
 loop.stop();
});

it('plays owned stereo samples backwards across fractional frame boundaries', () => {
 const {context,nodes}=fixture();
 const left=Float32Array.from({length:801},(_,i)=>i/801),right=Float32Array.from(left,sample=>-sample);
 const channels=[left,right].map(channel=>new Float32Array(channel.length));
 context.createBuffer.mockImplementation(()=>({numberOfChannels:2,
   copyToChannel:(source:Float32Array,channel:number)=>channels[channel].set(source),
   getChannelData:(channel:number)=>channels[channel]}) as never);
 const playback=startTimelineAudioPlayback(context as unknown as AudioContext,[left,right],
   {fps:29.97,startFrame:2,endFrame:5,firstFrame:3,loop:false,reverse:true});
 expect(nodes[0].start).toHaveBeenCalledWith(0,267/8000);
 expect(channels[0][800]).toBe(left[0]);
 expect(channels[1][0]).toBe(right[800]);
 expect(left[0]).toBe(0);
 expect(playback.position()).toEqual({frame:3,absoluteFrame:3,ended:false});
 context.currentTime=(267-.25)/8000;
 expect(playback.position()).toEqual({frame:3,absoluteFrame:3,ended:false});
 context.currentTime=(267+.25)/8000;
 expect(playback.position()).toEqual({frame:2,absoluteFrame:4,ended:false});
 context.currentTime=534/8000;
 expect(playback.position()).toEqual({frame:2,absoluteFrame:4,ended:true});
 playback.stop();
});

it('tracks the timeline loop with the buffer rate when the device rate differs', () => {
 const {context,nodes}=fixture();
 context.createBuffer.mockClear();
 const loop = startTimelineAudioPlayback(context as unknown as AudioContext, [new Float32Array(12000)],
   {fps:24,startFrame:2,endFrame:5,firstFrame:3,sampleRate:96000});
 expect(context.createBuffer).toHaveBeenCalledWith(1, 12000, 96000);
 expect(nodes[0].start).toHaveBeenCalledWith(0, 4000 / 96000);
 context.currentTime = (8000 - .25) / 96000;
 expect(loop.position()).toEqual({frame:4,absoluteFrame:4,ended:false});
 context.currentTime = (8000 + .25) / 96000;
 expect(loop.position()).toEqual({frame:2,absoluteFrame:5,ended:false});
 loop.stop();
});

it('finishes a non-looping timeline at its exclusive sample end and holds the last frame', () => {
 const {context,nodes}=fixture();
 const playback = startTimelineAudioPlayback(context as unknown as AudioContext, [new Float32Array(801)],
   {fps:29.97,startFrame:2,endFrame:5,firstFrame:3,loop:false});
 expect(nodes[0]).toMatchObject({loop:false});
 expect(nodes[0].start).toHaveBeenCalledWith(0,267/8000);
 context.currentTime = (534 - .25) / 8000;
 expect(playback.position()).toEqual({frame:4,absoluteFrame:4,ended:false});
 context.currentTime = (534 + .25) / 8000;
 expect(playback.position()).toEqual({frame:4,absoluteFrame:4,ended:true});
 context.currentTime = 5;
 expect(playback.position()).toEqual({frame:4,absoluteFrame:4,ended:true});
 playback.stop();
 expect(nodes[0].disconnect).toHaveBeenCalledOnce();
});

it('keeps Event tails across a selected range wrap while reporting absolute timeline frames', () => {
 const {context,nodes}=fixture();
 context.createBuffer.mockImplementation((_channels?:number,length=0,rate=8000)=>({
   length,duration:length/rate,copyToChannel:vi.fn(),
 }));
 const playback=startMovieAudioWithEvents(context as unknown as AudioContext,[new Float32Array(1600)],
   [{startSample:800,channels:[new Float32Array(2400)]}],
   {fps:10,startFrame:5,endFrame:7,sampleRate:8000,playbackGain:1,loop:true});
 try {
   expect(playback.position().frame).toBe(5);
   context.currentTime=.21;
   expect(playback.position()).toMatchObject({frame:5,absoluteFrame:7,eventsPlaying:true});
   expect(nodes[1].start).toHaveBeenCalledWith(.1,0);
   expect(nodes[1].stop).not.toHaveBeenCalled();
 } finally { playback.stop(); }
});

it('keeps scene Event starts and stops on absolute sample boundaries inside the longer Movie Clip loop', () => {
 const { context, nodes } = fixture();
 context.createBuffer.mockImplementation((_channels?:number,length=0,rate=8000)=>({
  length,duration:length/rate,copyToChannel:vi.fn(),
 }));
 const playback=startMovieAudioWithEvents(context as unknown as AudioContext,[new Float32Array(1600)],[
  {startSample:0,stopSample:267,startFrame:0,stopFrame:1,channels:[new Float32Array(800)]},
 ],{fps:30,endFrame:6,sampleRate:8000,playbackGain:1,loop:true,movieLoop:{startFrame:3,sceneFrames:1}});
 try {
  expect(nodes[0]).toMatchObject({loop:true,loopStart:.1,loopEnd:.2});
  const boundary=[0,267,533,800,1067,1333,1600,1867];
  expect(nodes.slice(1).map(node=>Math.round(node.start.mock.calls[0][0]*8000))).toEqual(boundary);
  expect(nodes.slice(1).map(node=>Math.round(node.stop.mock.calls[0][0]*8000))).toEqual([...boundary.slice(1),2133]);
  context.currentTime=.202;
  expect(playback.position()).toMatchObject({frame:0,absoluteFrame:6,eventsPlaying:true});
  playback.pause();
  context.currentTime=.3;
  playback.resume();
  const resumed=nodes.find(node=>node.start.mock.calls[0][0]===.3&&node.start.mock.calls[0][1]>0)!;
  expect(resumed.start.mock.calls[0][1]).toBeCloseTo(.102,9);
 } finally { playback.stop(); }
});

it('schedules Movie Clip intro Events once and repeats the later cues with seam-crossing Stops', () => {
 const { context, nodes } = fixture();
 context.createBuffer.mockImplementation((_channels?:number,length=0,rate=8000)=>({
  length,duration:length/rate,copyToChannel:vi.fn(),
 }));
 const playback=startMovieAudioWithEvents(context as unknown as AudioContext,[new Float32Array(960)],[
  {startSample:0,startFrame:0,movieCue:true,channels:[new Float32Array(320)]},
  {startSample:880,startFrame:11,stopSample:1040,stopFrame:13,movieCue:true,channels:[new Float32Array(320)]},
 ],{fps:100,endFrame:12,sampleRate:8000,playbackGain:1,loop:true,movieLoop:{startFrame:3,sceneFrames:3}});
 try {
  expect(nodes.slice(1).map(node=>Math.round(node.start.mock.calls[0][0]*8000))).toEqual([0,880,1600]);
  expect(nodes.slice(2).map(node=>Math.round(node.stop.mock.calls[0][0]*8000))).toEqual([1040,1760]);
  context.currentTime=.25;
  playback.position();
  expect(nodes.slice(1).map(node=>Math.round(node.start.mock.calls[0][0]*8000))).toEqual([0,880,1600,2320,3040,3760]);
 } finally { playback.stop(); }
});

it('pauses untriggered Events, lets active Events finish and resumes the same picture position', () => {
 const { context, nodes } = fixture();
 context.createBuffer.mockImplementation((_channels?:number,length=0,rate=8000)=>({
  length,duration:length/rate,copyToChannel:vi.fn(),
 }));
 const playback=startMovieAudioWithEvents(context as unknown as AudioContext,[new Float32Array(8000)],[
  {startSample:1600,channels:[new Float32Array(6400)]},
  {startSample:6400,channels:[new Float32Array(3200)]},
 ],{fps:10,endFrame:10,sampleRate:8000,playbackGain:1});
 expect(nodes[1].start).toHaveBeenCalledWith(.2,0);
 expect(nodes[2].start).toHaveBeenCalledWith(.8,0);
 context.currentTime=.5;
 playback.pause!();
 expect(nodes[0].stop).toHaveBeenCalledOnce();
 expect(nodes[1].stop).not.toHaveBeenCalled();
 expect(nodes[2].stop).toHaveBeenCalledOnce();
 context.currentTime=1.1;
 nodes[1].onended?.();
 expect(playback.position()).toMatchObject({frame:5,ended:false});
 playback.resume!();
 expect(nodes).toHaveLength(5);
 expect(nodes[3].start).toHaveBeenCalledWith(1.1,.5);
 expect(nodes[4].start.mock.calls[0][0]).toBeCloseTo(1.4,10);
 context.currentTime=1.65;
 expect(playback.position()).toMatchObject({frame:9,tailPlaying:true,ended:false});
 context.currentTime=1.81;
 expect(playback.position()).toMatchObject({frame:9,tailPlaying:false,ended:true});
 playback.stop();
 expect(nodes[4].stop).toHaveBeenCalledOnce();
});

it('retimes a scheduled authored Stop when the animation pauses and resumes', () => {
 const { context, nodes } = fixture();
 context.createBuffer.mockImplementation((_channels?:number,length=0,rate=8000)=>({
  length,duration:length/rate,copyToChannel:vi.fn(),
 }));
 const playback=startMovieAudioWithEvents(context as unknown as AudioContext,[new Float32Array(8000)],[
  {startSample:800,stopSample:2400,channels:[new Float32Array(3200)]},
 ],{fps:10,endFrame:10,sampleRate:8000,playbackGain:1});
 expect(nodes[1].stop).toHaveBeenNthCalledWith(1,.3);
 context.currentTime=.2;
 playback.pause();
 expect(nodes[1].stop).toHaveBeenNthCalledWith(2,.5);
 context.currentTime=.36;
 expect(playback.position()).toMatchObject({frame:2,eventsPlaying:true});
 playback.resume();
 expect(nodes[1].stop.mock.calls[2][0]).toBeCloseTo(.46,10);
 context.currentTime=.47;
 expect(playback.position()).toMatchObject({frame:3,eventsPlaying:false});
 expect(nodes[2].stop).not.toHaveBeenCalled();
 playback.stop();
});

it('honors same-frame Start order and asset identity during one-pass playback', () => {
 const { context, nodes } = fixture();
 context.createBuffer.mockImplementation((_channels?:number,length=0,rate=8000)=>({
  length,duration:length/rate,copyToChannel:vi.fn(),
 }));
 const cue=(assetId:string,ifIdle=false)=>({assetId,ifIdle,startSample:1600,channels:[new Float32Array(6400)]});
 const playback=startMovieAudioWithEvents(context as unknown as AudioContext,[new Float32Array(8000)],[
  cue('starts-first',true),cue('starts-first'),cue('event-first'),cue('event-first',true),cue('different',true),
 ],{fps:10,endFrame:10,sampleRate:8000,playbackGain:1});
 try {
  expect(nodes).toHaveLength(3);
  context.currentTime=.2;
  expect(playback.position()).toMatchObject({frame:2,eventsPlaying:true});
  // The first Start and the unrelated Start play. The Start following its
  // same-frame Event is suppressed.
  expect(nodes).toHaveLength(5);
  expect(nodes[3].start).toHaveBeenCalledWith(.2,0);
  expect(nodes[4].start).toHaveBeenCalledWith(.2,0);
 } finally { playback.stop(); }
});

it('stops current Events while preserving later cues and the timeline clock', () => {
 const { context, nodes } = fixture();
 context.createBuffer.mockImplementation((_channels?:number,length=0,rate=8000)=>({
  length,duration:length/rate,copyToChannel:vi.fn(),
 }));
 const playback=startMovieAudioWithEvents(context as unknown as AudioContext,[new Float32Array(8000)],[
  {startSample:1600,channels:[new Float32Array(9600)]},
  {startSample:6400,channels:[new Float32Array(9600)]},
 ],{fps:10,endFrame:10,sampleRate:8000,playbackGain:1,loop:true});
 try {
  context.currentTime=.55;
  expect(playback.position()).toMatchObject({frame:5,eventsPlaying:true});
  expect(nodes[2].start).toHaveBeenCalledWith(.8,0);
  playback.stopEvents();
  expect(nodes[1].stop).toHaveBeenCalledOnce();
  expect(nodes[2].stop).not.toHaveBeenCalled();
  expect(nodes[0].stop).not.toHaveBeenCalled();
  expect(playback.position()).toMatchObject({frame:5,eventsPlaying:false});
  context.currentTime=.85;
  expect(playback.position()).toMatchObject({frame:8,eventsPlaying:true});
  playback.stopEvents();
  expect(nodes[2].stop).toHaveBeenCalledOnce();
  context.currentTime=3.5;
  playback.stopEvents();
  expect(playback.position()).toMatchObject({absoluteFrame:35,eventsPlaying:false});
  expect(nodes).toHaveLength(3);
  context.currentTime=3.6;
  expect(playback.position()).toMatchObject({absoluteFrame:36,eventsPlaying:false});
  expect(nodes).toHaveLength(4);
  expect(nodes[3].start.mock.calls[0][0]).toBeCloseTo(3.8,10);
 } finally { playback.stop(); }
});

it('resumes a missed scheduler window from the still-audible Event offsets', () => {
 const { context, nodes } = fixture();
 context.createBuffer.mockImplementation((_channels?:number,length=0,rate=8000)=>({
  length,duration:length/rate,copyToChannel:vi.fn(),
 }));
 const playback=startMovieAudioWithEvents(context as unknown as AudioContext,[new Float32Array(8000)],[
  {startSample:6400,channels:[new Float32Array(16000)]},
 ],{fps:10,endFrame:10,sampleRate:8000,playbackGain:1,loop:true,firstFrame:9});
 try {
  expect(nodes).toHaveLength(1);
  expect(nodes[0].start).toHaveBeenCalledWith(0,.9);
  context.currentTime=4.25;
  expect(playback.position()).toMatchObject({frame:1,absoluteFrame:51,ended:false});
  expect(nodes).toHaveLength(3);
  expect(nodes[1].start.mock.calls[0][1]).toBeCloseTo(1.35,10);
  expect(nodes[2].start.mock.calls[0][1]).toBeCloseTo(.35,10);
  playback.position();
  expect(nodes).toHaveLength(3);
 } finally {
  playback.stop();
 }
});
