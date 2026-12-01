import {audioSampleRange} from './pcm';
import {audioFrameAtSample,createAudioTransport,type AudioTransportConfig} from './transport';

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
 {fps,startFrame,endFrame,firstFrame,sampleRate=context.sampleRate,loop=true,allowTail=false}:Pick<AudioTransportConfig,'fps'|'startFrame'|'endFrame'|'loop'>&{firstFrame:number;sampleRate?:number;allowTail?:boolean},
){
 const rate=sampleRate,range=audioSampleRange(startFrame,endFrame,fps,rate),pictureSamples=range.end-range.start;
 const frames=allowTail?(channels[0]?.length??0):pictureSamples;
 if(context.state!=='running'||fps>rate||!Number.isSafeInteger(firstFrame)||firstFrame<startFrame||firstFrame>=endFrame||
   (allowTail&&(loop||frames<pictureSamples)))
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
   const sample=loop?absolute%frames:Math.min(absolute,pictureSamples-1);
   const frame=audioFrameAtSample(range.start+sample,startFrame,endFrame,fps,rate);
   const tailPlaying=!loop&&!ended&&absolute>=pictureSamples;
   return {frame,absoluteFrame:(loop?Math.floor(absolute/frames)*(endFrame-startFrame):0)+frame,ended,...(tailPlaying?{tailPlaying:true}:{})};
  },
  stop(){
   if(stopped)return;
   stopped=true;
   try{node.stop();}catch{/* The context may already have closed. */}finally{node.disconnect();}
  },
 };
}
