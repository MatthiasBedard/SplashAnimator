import {audioSampleRange} from './pcm';
import {audioFrameAtSample,createAudioTransport,type AudioTransportConfig} from './transport';
import type {PreparedMovieEvent} from './project-preview';

export type TimelineAudioPlayback = {
 position():{frame:number;absoluteFrame:number;ended:boolean;tailPlaying?:boolean};
 stop():void;
 pause?():void;
 resume?():void;
};

/** Quantize an owned platform buffer for listening; never apply to the prepared source mix. */
export function applyPlaybackPrecision(buffer:AudioBuffer,bitDepth:8|16|24){
 if(bitDepth!==8&&bitDepth!==16&&bitDepth!==24)throw Error('Invalid playback PCM precision.');
 const scale=2**(bitDepth-1);
 for(let channel=0;channel<buffer.numberOfChannels;channel++){
  const samples=buffer.getChannelData(channel);
  for(let i=0;i<samples.length;i++)samples[i]=Math.min(scale-1,Math.max(-scale,Math.round(samples[i]*scale)))/scale||0;
 }
}
function playbackBuffer(context:AudioContext,channels:readonly Float32Array[],frames:number,sampleRate:number,bitDepth?:8|16|24){
 if(bitDepth!==undefined&&bitDepth!==8&&bitDepth!==16&&bitDepth!==24)throw Error('Invalid playback PCM precision.');
 if(!Array.isArray(channels)||channels.length<1||channels.length>2||frames*channels.length*4>128*1024*1024)throw new Error('Invalid or oversized playback PCM.');
 const sources=[...channels],tag=Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Float32Array.prototype),Symbol.toStringTag)!.get!,length=Object.getOwnPropertyDescriptor(ArrayBuffer.prototype,'byteLength')!.get!;
 for(const channel of sources){if(tag.call(channel)!=='Float32Array'||channel.length!==frames)throw new Error('Playback channels must match the prepared range.');length.call(channel.buffer);for(const sample of channel)if(!Number.isFinite(sample)||Math.abs(sample)>1)throw new Error('Invalid playback samples.');}
 const buffer=context.createBuffer(sources.length,frames,sampleRate);
 sources.forEach((channel,i)=>buffer.copyToChannel(channel as Float32Array<ArrayBuffer>,i));
 if(bitDepth!==undefined)applyPlaybackPrecision(buffer,bitDepth);
 return buffer;
}

/** Explicit playback on a caller-owned context. Creation is silent; dispose stops sources
 * but never closes the shared context. Seek pauses. Resume is guarded against intervening
 * pause/seek/dispose calls. Optional looping uses the buffer's hardware clock.
 * No stage mutation or source execution.
 */
export function createAudioPlayback(context:AudioContext,channels:readonly Float32Array[],config:AudioTransportConfig&{bitDepth?:8|16|24}){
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
 {fps,startFrame,endFrame,firstFrame,sampleRate=context.sampleRate,loop=true}:Pick<AudioTransportConfig,'fps'|'startFrame'|'endFrame'|'loop'>&{firstFrame:number;sampleRate?:number},
):TimelineAudioPlayback{
 const rate=sampleRate,range=audioSampleRange(startFrame,endFrame,fps,rate),frames=range.end-range.start;
 if(context.state!=='running'||fps>rate||!Number.isSafeInteger(firstFrame)||firstFrame<startFrame||firstFrame>=endFrame)
  throw Error('Invalid timeline audio playback position or context.');
 const firstSample=Math.round(firstFrame*rate/fps)-range.start;
 // Web Audio resamples the buffer for the device. The playhead uses the
 // source buffer's sample grid on the same elapsed context clock.
 const buffer=playbackBuffer(context,channels,frames,rate);
 const node=context.createBufferSource();
 node.buffer=buffer;
 node.loop=loop;
 node.connect(context.destination);
 const initialTime=context.currentTime;
 try{node.start(initialTime,firstSample/rate);}catch(error){node.disconnect();throw error;}
 let stopped=false;
 return {
  position(){
   if(stopped||context.state==='closed')throw Error('Timeline audio playback has ended.');
   const absolute=firstSample+Math.floor(Math.max(0,context.currentTime-initialTime)*rate);
   const ended=!loop&&absolute>=frames;
   const sample=loop?absolute%frames:Math.min(absolute,frames-1);
   const frame=audioFrameAtSample(range.start+sample,startFrame,endFrame,fps,rate);
   return {frame,absoluteFrame:(loop?Math.floor(absolute/frames)*(endFrame-startFrame):0)+frame,ended};
  },
  stop(){
   if(stopped)return;
   stopped=true;
   try{node.stop();}catch{/* The context may already have closed. */}finally{node.disconnect();}
  },
 };
}

/** One-pass movie playback. Pausing releases the main source and scheduled future
 * Events. Already-triggered Events keep their own time on the shared context. */
export function startMovieAudioWithEvents(context:AudioContext,channels:readonly Float32Array[],events:readonly PreparedMovieEvent[],
 {fps,endFrame,sampleRate,playbackGain}:Pick<AudioTransportConfig,'fps'|'endFrame'|'sampleRate'>&{playbackGain:number},
):TimelineAudioPlayback{
 const frames=audioSampleRange(0,endFrame,fps,sampleRate).end;
 if(context.state!=='running'||fps>sampleRate||!Number.isFinite(playbackGain)||playbackGain<1)
  throw Error('Invalid Event playback position or context.');
 const main=playbackBuffer(context,channels,frames,sampleRate);
 const voices=events.map(event=>{
  if(!Number.isSafeInteger(event.startSample)||event.startSample<0||event.startSample>=frames||
    event.channels.length!==channels.length||!event.channels[0]?.length)throw Error('Invalid Event playback samples.');
  return {start:event.startSample/sampleRate,buffer:playbackBuffer(context,event.channels,event.channels[0].length,sampleRate),
    node:undefined as AudioBufferSourceNode|undefined,when:0,triggered:false};
 });
 const gain=playbackGain===1?undefined:context.createGain();
 if(gain){gain.gain.value=playbackGain;gain.connect(context.destination);}
 const output=gain??context.destination;
 let track:AudioBufferSourceNode|undefined,anchor=0,offset=0,paused=true,stopped=false;
 const cursor=(now:number)=>Math.min(main.duration,offset+(paused?0:Math.max(0,now-anchor)));
 const release=(source:AudioBufferSourceNode)=>{
  source.onended=null;
  try{source.stop();}catch{/* The source may have ended. */}finally{source.disconnect();}
 };
 const start=(buffer:AudioBuffer,when:number,from:number,onEnd:()=>void)=>{
  const source=context.createBufferSource();
  source.buffer=buffer;
  source.connect(output);
  source.onended=()=>{source.disconnect();onEnd();};
  try{source.start(when,from);}catch(error){release(source);throw error;}
  return source;
 };
 const stop=()=>{
  if(stopped)return;
  stopped=true;
  if(track)release(track);
  for(const voice of voices)if(voice.node)release(voice.node);
  gain?.disconnect();
 };
 const resume=()=>{
  if(stopped||!paused||offset>=main.duration)return;
  try{
   const now=context.currentTime;
   track=start(main,now,offset,()=>{track=undefined;});
   for(const voice of voices)if(!voice.triggered){
    voice.when=now+Math.max(0,voice.start-offset);
    voice.node=start(voice.buffer,voice.when,0,()=>{voice.node=undefined;voice.triggered=true;});
   }
   anchor=now;
   paused=false;
  }catch(error){stop();throw error;}
 };
 resume();
 return {
  position(){
   if(stopped||context.state==='closed')throw Error('Timeline audio playback has ended.');
   const now=context.currentTime,at=cursor(now);
   const frame=audioFrameAtSample(Math.min(frames-1,Math.floor(at*sampleRate)),0,endFrame,fps,sampleRate);
   const pictureEnded=at>=main.duration;
   const tailPlaying=pictureEnded&&voices.some(voice=>voice.node&&now<voice.when+voice.buffer.duration);
   return {frame,absoluteFrame:frame,ended:pictureEnded&&!tailPlaying,tailPlaying};
  },
  pause(){
   if(stopped||paused)return;
   const now=context.currentTime;
   offset=cursor(now);
   if(offset>=main.duration)return;
   paused=true;
   if(track){release(track);track=undefined;}
   for(const voice of voices)if(voice.node){
    if(now>=voice.when)voice.triggered=true;
    else{release(voice.node);voice.node=undefined;}
   }
  },
  resume,stop,
 };
}
