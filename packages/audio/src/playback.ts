import { MAX_AUDIO_PCM_BYTES } from '../../document/src/audio-limits';
import {audioSampleRange} from './pcm';
import {audioFrameAtSample,createAudioTransport,type AudioTransportConfig} from './transport';
import type {PreparedMovieEvent} from './project-preview';
import type {WavPcmBits} from './wav-encode';

type MovieAudioLoop = {startFrame:number;sceneFrames:number};

export type TimelineAudioPlayback = {
 position():{frame:number;absoluteFrame:number;ended:boolean;tailPlaying?:boolean};
 stop():void;
 pause?():void;
 resume?():void;
};

/** Quantize an owned platform buffer for listening; never apply to the prepared source mix. */
export function applyPlaybackPrecision(buffer:AudioBuffer,bitDepth:WavPcmBits){
 if(bitDepth!==8&&bitDepth!==16&&bitDepth!==24&&bitDepth!==32)throw Error('Invalid playback PCM precision.');
 const scale=2**(bitDepth-1);
 for(let channel=0;channel<buffer.numberOfChannels;channel++){
  const samples=buffer.getChannelData(channel);
  for(let i=0;i<samples.length;i++)samples[i]=Math.min(scale-1,Math.max(-scale,Math.round(samples[i]*scale)))/scale||0;
 }
}
function makePlaybackBuffer(quantize:typeof applyPlaybackPrecision,maxPcmBytes:number){
 return function(context:AudioContext,channels:readonly Float32Array[],frames:number,sampleRate:number,bitDepth?:WavPcmBits){
 if(bitDepth!==undefined&&bitDepth!==8&&bitDepth!==16&&bitDepth!==24&&bitDepth!==32)throw Error('Invalid playback PCM precision.');
 if(!Array.isArray(channels)||channels.length<1||channels.length>2||frames*channels.length*4>maxPcmBytes)throw new Error('Invalid or oversized playback PCM.');
 const sources=[...channels],tag=Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Float32Array.prototype),Symbol.toStringTag)!.get!,length=Object.getOwnPropertyDescriptor(ArrayBuffer.prototype,'byteLength')!.get!;
 for(const channel of sources){if(tag.call(channel)!=='Float32Array'||channel.length!==frames)throw new Error('Playback channels must match the prepared range.');length.call(channel.buffer);for(const sample of channel)if(!Number.isFinite(sample)||Math.abs(sample)>1)throw new Error('Invalid playback samples.');}
 const buffer=context.createBuffer(sources.length,frames,sampleRate);
 sources.forEach((channel,i)=>buffer.copyToChannel(channel as Float32Array<ArrayBuffer>,i));
 if(bitDepth!==undefined)quantize(buffer,bitDepth);
 return buffer;
 };
}
const playbackBuffer=makePlaybackBuffer(applyPlaybackPrecision,MAX_AUDIO_PCM_BYTES);

/** Explicit playback on a caller-owned context. Creation is silent; dispose stops sources
 * but never closes the shared context. Seek pauses. Resume is guarded against intervening
 * pause/seek/dispose calls. Optional looping uses the buffer's hardware clock.
 * No stage mutation or source execution.
 */
export function createAudioPlayback(context:AudioContext,channels:readonly Float32Array[],config:AudioTransportConfig&{bitDepth?:WavPcmBits}){
 const settings={...config},transport=createAudioTransport(settings),range=audioSampleRange(settings.startFrame,settings.endFrame,settings.fps,settings.sampleRate);
 if(context.state==='closed'||context.sampleRate!==settings.sampleRate)throw new Error('Audio context rate must match the prepared mix.');
 let buffer:AudioBuffer|undefined=playbackBuffer(context,channels,range.end-range.start,settings.sampleRate,settings.bitDepth);
 let source:AudioBufferSourceNode|undefined,version=0,disposed=false;
 let output:GainNode|undefined;
 const active=()=>{if(disposed||context.state==='closed')throw new Error('Audio playback is disposed or its context closed.');};
 const stop=()=>{const old=source;source=undefined;if(old){old.onended=null;try{old.stop();}catch{/* May have already ended. */}old.disconnect();}};
 return {
  setVolume(value:number){
   active();if(!Number.isFinite(value)||value<0||value>1)throw Error('Preview volume must be between 0 and 1.');
   if(!output){
    if(value===1)return;
    const node=context.createGain();node.gain.value=value;node.connect(context.destination);
    if(source){source.disconnect();source.connect(node);}output=node;
   }else output.gain.setValueAtTime(value,context.currentTime);
  },
  position(){active();return transport.position(context.currentTime);},
  async play(){
   active();if(source&&transport.position(context.currentTime).playing)return transport.position(context.currentTime);
   const token=++version;
   try{
    await context.resume();
    if(disposed||token!==version)return null;
    active();if(context.state!=='running')throw new Error('Audio context did not resume.');
    const now=context.currentTime,position=transport.position(now);if(position.ended)return position;
    stop();const node=context.createBufferSource();source=node;node.buffer=buffer!;node.loop=!!settings.loop;node.connect(output??context.destination);
    node.onended=()=>{if(source===node){source=undefined;node.onended=null;node.disconnect();transport.pause(context.currentTime);}};
    node.start(now,position.offsetSeconds);return transport.play(now);
   }catch(error){if(!disposed&&token===version){stop();transport.pause(context.currentTime);}throw error;}
  },
  pause(){active();const position=transport.pause(context.currentTime);version++;stop();return position;},
  seek(frame:number){active();const now=context.currentTime;transport.seek(frame,now);const position=transport.pause(now);version++;stop();return position;},
  dispose(){if(disposed)return;disposed=true;version++;stop();output?.disconnect();output=undefined;buffer=undefined;},
 };
}

/** A shared audio clock keeps visual wrap or completion aligned with the soundtrack. */
export function startTimelineAudioPlayback(
 context:AudioContext,channels:readonly Float32Array[],
 {fps,startFrame,endFrame,firstFrame,sampleRate=context.sampleRate,loop=true,movieLoop,reverse=false}:Pick<AudioTransportConfig,'fps'|'startFrame'|'endFrame'|'loop'>&{
  firstFrame:number;sampleRate?:number;movieLoop?:MovieAudioLoop;reverse?:boolean;
 },
):TimelineAudioPlayback{
 const rate=sampleRate,range=audioSampleRange(startFrame,endFrame,fps,rate),frames=range.end-range.start;
 if(context.state!=='running'||fps>rate||!Number.isSafeInteger(firstFrame)||firstFrame<startFrame||firstFrame>=endFrame)
  throw Error('Invalid timeline audio playback position or context.');
 if(reverse&&(loop||movieLoop))throw Error('Reverse timeline playback requires a finite range.');
 const firstSample=reverse
  ? range.end-Math.round((firstFrame+1)*rate/fps)
  : Math.round(firstFrame*rate/fps)-range.start;
 if(movieLoop&&(!loop||startFrame!==0||firstFrame!==0||!Number.isSafeInteger(movieLoop.sceneFrames)||movieLoop.sceneFrames<1||
   !Number.isSafeInteger(movieLoop.startFrame)||movieLoop.startFrame<0||movieLoop.startFrame>=endFrame||
   movieLoop.startFrame%movieLoop.sceneFrames||endFrame%movieLoop.sceneFrames))
  throw Error('Invalid Movie Clip audio loop.');
 const repeatSample=movieLoop?Math.round(movieLoop.startFrame*rate/fps):0;
 const repeatLength=frames-repeatSample;
 // Web Audio resamples the buffer for the device. The playhead uses the
 // source buffer's sample grid on the same elapsed context clock.
 const buffer=playbackBuffer(context,channels,frames,rate);
 if(reverse)for(let channel=0;channel<buffer.numberOfChannels;channel++)buffer.getChannelData(channel).reverse();
 const node=context.createBufferSource();
 node.buffer=buffer;
 node.loop=loop;
 if(movieLoop){
  node.loopStart=repeatSample/rate;
  node.loopEnd=frames/rate;
 }
 node.connect(context.destination);
 const initialTime=context.currentTime;
 try{node.start(initialTime,firstSample/rate);}catch(error){node.disconnect();throw error;}
 let stopped=false;
 return {
  position(){
   if(stopped||context.state==='closed')throw Error('Timeline audio playback has ended.');
   const absolute=firstSample+Math.floor(Math.max(0,context.currentTime-initialTime)*rate);
   const ended=!loop&&absolute>=frames;
   const passes=loop&&absolute>=frames?1+Math.floor((absolute-frames)/repeatLength):0;
   const sample=passes?repeatSample+(absolute-frames)%repeatLength:Math.min(absolute,frames-1);
   const sourceSample=reverse?range.end-1-sample:range.start+sample;
   const frame=audioFrameAtSample(sourceSample,startFrame,endFrame,fps,rate);
   const absoluteFrame=reverse?firstFrame+(firstFrame-frame):passes*(endFrame-(movieLoop?.startFrame??startFrame))+frame;
   return {frame:movieLoop?frame%movieLoop.sceneFrames:frame,absoluteFrame,ended};
  },
  stop(){
   if(stopped)return;
   stopped=true;
   try{node.stop();}catch{/* The context may already have closed. */}finally{node.disconnect();}
  },
 };
}

/** Movie playback on a shared clock. Pausing releases the main source and scheduled future
 * Events. Already-triggered Events keep their own time on the shared context. */
function createMovieAudioPlayback(audioSampleRange:typeof import('./pcm').audioSampleRange,
 audioFrameAtSample:typeof import('./transport').audioFrameAtSample,bufferFor:ReturnType<typeof makePlaybackBuffer>){
 return function startMovieAudioWithEvents(context:AudioContext,channels:readonly Float32Array[],events:readonly PreparedMovieEvent[],
 {fps,startFrame=0,endFrame,sampleRate,playbackGain,loop=false,firstFrame=startFrame,movieLoop}:Pick<AudioTransportConfig,'fps'|'endFrame'|'sampleRate'|'loop'>&{
  playbackGain:number;startFrame?:number;firstFrame?:number;movieLoop?:MovieAudioLoop;
 },
){
 const range=audioSampleRange(startFrame,endFrame,fps,sampleRate),frames=range.end-range.start;
 if(context.state!=='running'||fps>sampleRate||!Number.isFinite(playbackGain)||playbackGain<1||
   !Number.isSafeInteger(firstFrame)||firstFrame<startFrame||firstFrame>=endFrame)
  throw Error('Invalid Event playback position or context.');
 if(movieLoop&&(!loop||firstFrame!==0||!Number.isSafeInteger(movieLoop.sceneFrames)||movieLoop.sceneFrames<1||
   !Number.isSafeInteger(movieLoop.startFrame)||movieLoop.startFrame<0||movieLoop.startFrame>=endFrame||
   movieLoop.startFrame%movieLoop.sceneFrames||endFrame%movieLoop.sceneFrames))
  throw Error('Invalid Movie Clip audio loop.');
 const firstSample=Math.round(firstFrame*sampleRate/fps)-range.start,lookAhead=sampleRate/4;
 const repeatSample=movieLoop?Math.round(movieLoop.startFrame*sampleRate/fps):0,repeatLength=frames-repeatSample;
 // Independent Events repeat at the scene cadence, even if the mixed movie buffer has a longer period.
 const cuePeriod=movieLoop?movieLoop.sceneFrames*sampleRate/fps:frames;
 const sceneEnd=movieLoop?Math.round(cuePeriod):frames;
 // Round each absolute cue boundary so a scene with fractional samples never accumulates drift.
 const cueSample=(frame:number,cycle:number,movieCue?:true)=>Math.round(
  (frame+cycle*(movieCue?endFrame-movieLoop!.startFrame:movieLoop!.sceneFrames))*sampleRate/fps);
 const repeats=(event:PreparedMovieEvent)=>loop&&(!event.movieCue||event.startFrame!>=movieLoop!.startFrame);
 const passesAt=(sample:number)=>loop&&sample>=frames?1+Math.floor((sample-frames)/repeatLength):0;
 const bufferSample=(sample:number)=>passesAt(sample)?repeatSample+(sample-frames)%repeatLength:Math.min(sample,frames);
 const simultaneous=loop?events.reduce((count,event)=>{
  if((event.movieCue&&!movieLoop)||!repeats(event))return count+1;
  const period=event.movieCue?repeatLength:cuePeriod;
  return count+1+Math.ceil(((event.channels[0]?.length??0)+lookAhead)/Math.floor(period));
 },0):0;
 if(simultaneous>4096)
  throw Error('Too many Event sounds overlap during loop playback. Shorten the Events or turn off Loop movie with audio.');
 const main=bufferFor(context,channels,frames,sampleRate);
 const voices=events.map((event,order)=>{
  const frameLimit=event.movieCue?endFrame:movieLoop?.sceneFrames;
  const stopLimit=event.movieCue?endFrame+10000:frameLimit;
  if((event.movieCue!==undefined&&(event.movieCue!==true||!movieLoop))||
    !Number.isSafeInteger(event.startSample)||event.startSample<0||event.startSample>=(event.movieCue?frames:sceneEnd)||
    event.channels.length!==channels.length||!event.channels[0]?.length||
    (event.ifIdle&&(typeof event.assetId!=='string'||!event.assetId))||
    (event.stopSample!==undefined&&(!Number.isSafeInteger(event.stopSample)||event.stopSample<=event.startSample||
      (!event.movieCue&&event.stopSample>sceneEnd)))||
    (movieLoop&&(!Number.isSafeInteger(event.startFrame)||event.startFrame!<0||event.startFrame!>=frameLimit!||
      cueSample(event.startFrame!,0,event.movieCue)!==event.startSample||
      ((event.stopSample===undefined)!==(event.stopFrame===undefined))||
      (event.stopFrame!==undefined&&(!Number.isSafeInteger(event.stopFrame)||event.stopFrame<=event.startFrame!||
        event.stopFrame>stopLimit!||cueSample(event.stopFrame,0,event.movieCue)!==event.stopSample)))))
   throw Error('Invalid Event playback samples.');
  const cycle=loop&&event.startSample<firstSample?1:0;
  return {next:event.startSample+cycle*frames,cycle,startSample:event.startSample,startFrame:event.startFrame,stopFrame:event.stopFrame,
    assetId:event.assetId,ifIdle:event.ifIdle,order,movieCue:event.movieCue,repeat:repeats(event),
    stopOffset:event.stopSample===undefined?undefined:event.stopSample-event.startSample,
    buffer:bufferFor(context,event.channels,event.channels[0].length,sampleRate)};
 });
 function seekCue(voice:typeof voices[number],cycle:number){
  voice.cycle=cycle;
  voice.next=!voice.repeat&&cycle>0?Infinity:movieLoop?cueSample(voice.startFrame!,cycle,voice.movieCue):voice.startSample+cycle*frames;
 }
 function skipCues(voice:typeof voices[number],through:number){
  if(voice.next>through)return;
  if(!voice.repeat){seekCue(voice,1);return;}
  const period=voice.movieCue?repeatLength:cuePeriod;
  seekCue(voice,voice.cycle+Math.floor((through-voice.next)/period));
  while(voice.next<=through)seekCue(voice,voice.cycle+1);
 }
 const hasStarts=voices.some(voice=>voice.ifIdle);
 const gain=playbackGain===1?undefined:context.createGain();
 if(gain){gain.gain.value=playbackGain;gain.connect(context.destination);}
 const output=gain??context.destination;
 let track:AudioBufferSourceNode|undefined,anchor=0,offset=firstSample,paused=true,stopped=false;
 let timer:ReturnType<typeof setInterval>|undefined,failure:unknown;
 type ScheduledEvent={voice:typeof voices[number];sample:number;cycle:number;stopSample?:number;when:number;end:number;naturalEnd:number;node:AudioBufferSourceNode};
 const scheduled=new Set<ScheduledEvent>();
 const cursor=(now:number)=>Math.min(loop?Infinity:frames,offset+(paused?0:Math.max(0,now-anchor)*sampleRate));
 const release=(source:AudioBufferSourceNode)=>{
  source.onended=null;
  try{source.stop();}catch{/* The source may have ended. */}finally{source.disconnect();}
 };
 const start=(buffer:AudioBuffer,when:number,from:number,onEnd:()=>void,repeat=false)=>{
  const source=context.createBufferSource();
  source.buffer=buffer;
  source.loop=repeat;
  if(repeat&&movieLoop){source.loopStart=repeatSample/sampleRate;source.loopEnd=frames/sampleRate;}
  source.connect(output);
  source.onended=()=>{source.disconnect();onEnd();};
  try{source.start(when,from);}catch(error){release(source);throw error;}
  return source;
 };
 const stop=()=>{
  if(stopped)return;
  stopped=true;
  clearInterval(timer);
  if(track)release(track);
  for(const cue of scheduled)release(cue.node);
  scheduled.clear();
  gain?.disconnect();
 };
 const stopEvents=()=>{
  if(stopped)return;
  const now=context.currentTime,at=cursor(now);
  for(const cue of scheduled)if(cue.when<=now){
   release(cue.node);
   scheduled.delete(cue);
  }
  // A delayed scheduler must not revive a cue already crossed before Stop.
  for(const voice of voices)skipCues(voice,at);
 };
 const armStop=(cue:ScheduledEvent,now:number,at:number)=>{
  if(cue.stopSample===undefined||now>=cue.end)return;
  const when=now+Math.max(0,cue.stopSample-at)/sampleRate;
  if(when>=cue.end)return;
  cue.node.stop(when);
  cue.end=when;
 };
 const schedule=(now:number,at:number)=>{
  if(loop)for(const cue of scheduled)if(now>=cue.end){release(cue.node);scheduled.delete(cue);}
  const horizon=loop?at+lookAhead:Infinity;
  const due:{voice:typeof voices[number];sample:number;cycle:number}[]=[];
  const playCue=(voice:typeof voices[number],sample:number,cycle:number)=>{
   const stopSample=movieLoop&&voice.stopFrame!==undefined?cueSample(voice.stopFrame,cycle,voice.movieCue):
     voice.stopOffset===undefined?undefined:sample+voice.stopOffset;
   const from=Math.max(0,at-sample)/sampleRate;
   if(from>=voice.buffer.duration||(stopSample!==undefined&&stopSample<=at))return false;
   const when=now+Math.max(0,sample-at)/sampleRate;
   const naturalEnd=when+voice.buffer.duration-from;
   const cue:ScheduledEvent={voice,sample,cycle,stopSample,when,end:naturalEnd,naturalEnd,
     node:start(voice.buffer,when,from,()=>scheduled.delete(cue))};
   scheduled.add(cue);
   armStop(cue,now,at);
   return true;
  };
  for(const voice of voices){
   const duration=voice.buffer.length;
   if(loop)skipCues(voice,at-duration);
   // Start decides at playback time. Pause can let an earlier Event finish
   // even when the next cue has not moved on the animation timeline.
   while(voice.next<=(voice.ifIdle?at:horizon)&&Number.isFinite(voice.next)){
    const {next:sample,cycle}=voice;
    seekCue(voice,cycle+1);
    if(voice.ifIdle)due.push({voice,sample,cycle});
    else playCue(voice,sample,cycle);
   }
  }
  if(!due.length)return;
  const order=(a:typeof due[number],b:typeof due[number])=>a.sample-b.sample||a.voice.order-b.voice.order;
  const firstActive=new Map<string,typeof due[number]>();
  for(const cue of scheduled){
   const assetId=cue.voice.assetId;
   if(!assetId||cue.when>now||now>=cue.end)continue;
   const prior=firstActive.get(assetId);
   if(!prior||order(cue,prior)<0)firstActive.set(assetId,cue);
  }
  for(const candidate of due.sort(order)){
   const assetId=candidate.voice.assetId!,prior=firstActive.get(assetId);
   if(prior&&order(prior,candidate)<0)continue;
   if(playCue(candidate.voice,candidate.sample,candidate.cycle))firstActive.set(assetId,candidate);
  }
 };
 const resume=()=>{
  if(stopped||!paused||(!loop&&offset>=frames))return;
  try{
   const now=context.currentTime;
   track=start(main,now,bufferSample(offset)/sampleRate,()=>{track=undefined;},loop);
   for(const cue of scheduled)armStop(cue,now,offset);
   schedule(now,offset);
   anchor=now;
   paused=false;
  }catch(error){stop();throw error;}
 };
 resume();
 if(loop)timer=setInterval(()=>{
  if(paused||stopped)return;
  const now=context.currentTime;
  try{schedule(now,cursor(now));}catch(error){failure=error;stop();}
 },80);
 return {
  position(){
   if(failure)throw failure;
   if(stopped||context.state==='closed')throw Error('Timeline audio playback has ended.');
   const now=context.currentTime,at=cursor(now);
   if(!paused&&(loop||hasStarts))schedule(now,at);
   const sample=Math.min(frames-1,Math.floor(bufferSample(at)));
   const frame=audioFrameAtSample(sample+range.start,startFrame,endFrame,fps,sampleRate);
   const pictureEnded=!loop&&at>=frames;
   let eventsPlaying=false;
   for(const cue of scheduled)if(cue.when<=now&&now<cue.end){eventsPlaying=true;break;}
   const tailPlaying=pictureEnded&&eventsPlaying;
   return {frame:movieLoop?frame%movieLoop.sceneFrames:frame,absoluteFrame:passesAt(at)*(endFrame-(movieLoop?.startFrame??startFrame))+frame,
     ended:pictureEnded&&!tailPlaying,tailPlaying,eventsPlaying};
  },
  pause(atFrame?:number){
   if(stopped||paused)return;
   const now=context.currentTime, current=cursor(now);
   if(atFrame!==undefined&&(!Number.isSafeInteger(atFrame)||atFrame<startFrame))
    throw Error('Invalid timeline pause frame.');
   offset=atFrame===undefined?current:Math.min(current,Math.max(0,Math.round(atFrame*sampleRate/fps)-range.start));
   if(!loop&&offset>=frames)return;
   paused=true;
   if(track){release(track);track=undefined;}
   for(const cue of scheduled)if(now<cue.when){
    release(cue.node);
    scheduled.delete(cue);
    seekCue(cue.voice,Math.min(cue.voice.cycle,cue.cycle));
   }else if(now<cue.end&&cue.end<cue.naturalEnd){
    // Web Audio lets a pending stop be replaced before it takes effect.
    // Pause removes the timeline deadline but keeps already-triggered audio.
    cue.node.stop(cue.naturalEnd);
    cue.end=cue.naturalEnd;
   }
  },
  resume,stop,stopEvents,
 };
 };
}

// Bind the same transport in the editor and in the generated file://-capable player.
export const startMovieAudioWithEvents=createMovieAudioPlayback(audioSampleRange,audioFrameAtSample,playbackBuffer);
export function movieAudioPlaybackSource(){
 return `(${createMovieAudioPlayback.toString()})(${audioSampleRange.toString()},${audioFrameAtSample.toString()},(${makePlaybackBuffer.toString()})(${applyPlaybackPrecision.toString()},${MAX_AUDIO_PCM_BYTES}))`;
}
