import type { AudioGainPoint } from '../../document/src';
import { MAX_AUDIO_ENVELOPE_POINTS, MAX_AUDIO_PCM_BYTES } from '../../document/src/audio-limits';

export const audioExportSampleRates: readonly number[] = [8000, 11025, 16000, 22050, 44100, 48000, 96000];
export const MAX_TIMELINE_MIX_SAMPLES = 300_000_000;

/** Average the two channels of a validated planar stereo source. */
export function averageStereoChannels(left:Float32Array,right:Float32Array){
  if(left.length!==right.length)throw Error('Stereo channels must have equal lengths.');
  return left.map((sample,i)=>(sample+right[i])/2);
}

/** Absolute frame boundaries avoid accumulating per-frame sample rounding. */
export function audioSampleRange(startFrame:number,endFrame:number,fps:number,sampleRate:number){
  if(!Number.isSafeInteger(startFrame)||!Number.isSafeInteger(endFrame)||startFrame<0||endFrame<=startFrame||
    !Number.isFinite(fps)||fps<=0||!Number.isInteger(sampleRate)||sampleRate<8000||sampleRate>192000)
    throw new Error('Invalid audio frame range, frame rate or sample rate.');
  const start=Math.round(startFrame*sampleRate/fps),end=Math.round(endFrame*sampleRate/fps);
  if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||end<=start)throw new Error('Audio sample range exceeds numeric limits or is empty.');
  return {start,end};
}
/** A continuous, advancing window onto a graphic's local timeline. */
export type PcmExposure = { startFrame: number; endFrame: number; localFrame: number };

export interface TimelinePcmClip {
  /** Up to eight linear volume points relative to the trimmed source in point.
   * Values multiply clip gain/fades; outer values hold and repeats restart them. */
  volumeEnvelope?:readonly AudioGainPoint[];
  leftVolumeEnvelope?:readonly AudioGainPoint[];
  rightVolumeEnvelope?:readonly AudioGainPoint[];
  /** Root-timeline start; source offset is measured at the declared output sample rate. */
  startFrame:number;
  exposure?: PcmExposure;
  offsetSamples?:number;
  /** Exclusive source out point at this PCM's sample rate; omitted means source end.
   * Original buffers remain intact and fully validated, including trimmed samples. */
  endSamples?:number;
  /** Total plays of the trimmed source, 1..10000 (default 1). Fades restart each
   * play; repeats are contiguous samples, not rounded to timeline frames. */
  repeatCount?:number;
  /** Repeat the trimmed source through the requested timeline end without expanding PCM. */
  loopToEnd?:boolean;
  /** Optional hard playback limit in timeline frames from the clip start. */
  playbackFrames?:number;
  /** A split fragment starts partway through the unchanged source, including its effects. */
  playbackOffsetFrames?:number;
  playbackWindowFrames?:number;
  gain?:number;
  /** Linear stereo balance: -1 keeps left only, 0 preserves both, 1 keeps right
   * only. Mono sources duplicate before balance; mono output averages afterward. */
  balance?:number;
  /** Up to eight trim-relative balance points override static balance; outer
   * values hold, linear interpolation and repeats use the original source phase. */
  balanceEnvelope?:readonly {sample:number;balance:number}[];
  /** Linear fades over the playable source after offset. Zero disables; one silences
   * the endpoint sample. Overlapping fades multiply. Selected ranges do not restart them. */
  fadeInSamples?:number;
  fadeOutSamples?:number;
  /** Mono or stereo planar PCM. Rates must match; channel conversion requires explicit opt-in. */
  channels:readonly Float32Array[];
  sampleRate:number;
}

function gainPoints(points: readonly AudioGainPoint[] | undefined, span: number) {
  if (points === undefined) return [];
  if (!Array.isArray(points) || points.length < 1 || points.length > MAX_AUDIO_ENVELOPE_POINTS)
    throw Error('Invalid audio volume envelope.');
  let previous = -1;
  return Array.from(points, (point: AudioGainPoint) => {
    if (!point || typeof point !== 'object' || Array.isArray(point) || !Number.isSafeInteger(point.sample) ||
        point.sample <= previous || point.sample >= span || !Number.isFinite(point.gain) || point.gain < 0 || point.gain > 1)
      throw Error('Invalid audio volume envelope point.');
    previous = point.sample;
    return { sample: point.sample, gain: point.gain };
  });
}

function envelopeGainAt(points: readonly AudioGainPoint[], age: number) {
  if (!points.length) return 1;
  let point = points[0];
  for (let index = 1; index < points.length && age > point.sample; index++) {
    const next = points[index];
    if (age < next.sample)
      return point.gain + (next.gain - point.gain) * (age - point.sample) / (next.sample - point.sample);
    point = next;
  }
  return point.gain;
}
export interface TimelinePcmOptions {
  startFrame:number;endFrame:number;fps:number;sampleRate:number;channelCount:1|2;
  /** Bounds output Float32 storage, not caller-owned source buffers or total process memory. */
  maxBytes?:number;
  /** Explicit mono duplication or stereo arithmetic mean; no rate conversion. */
  convertChannels?:boolean;
  /** Upper bound for source validation plus sample/clip visits in this synchronous call. */
  maxWorkSamples?:number;
}
/** Convert the same absolute frame boundaries for mix, waveform, and start scheduling. */
export function audioClipPlaybackBounds(
  clip: Pick<TimelinePcmClip, 'startFrame' | 'repeatCount' | 'loopToEnd' | 'playbackFrames' | 'playbackOffsetFrames' | 'playbackWindowFrames'>,
  frameShift: number, fps: number, rate: number, span: number, loopEnd: number,
) {
  const sampleAt = (frame: number) => Math.round(frame * rate / fps);
  const frame = clip.startFrame + frameShift;
  const start = sampleAt(frame);
  const phaseStart = sampleAt(frame - (clip.playbackOffsetFrames ?? 0));
  let end = clip.loopToEnd ? Math.max(start, loopEnd) : phaseStart + span * (clip.repeatCount ?? 1);
  const length = Math.min(clip.playbackFrames ?? Infinity, clip.playbackWindowFrames ?? Infinity);
  if (length !== Infinity) end = Math.min(end, sampleAt(frame + length));
  return { start, phaseStart, end };
}
/** Offline, synchronous mixer. No resampling or source execution. Validates all source samples
 * before allocation, mixes in input order, hard-clips to [-1,1], and reports pre-clip peak/count.
 * Frame range is end-exclusive. Clips may start before it; gaps produce silence.
 */
export function mixTimelinePcm(clips:readonly TimelinePcmClip[],options:TimelinePcmOptions){
  const {startFrame,endFrame,fps,sampleRate,channelCount,maxBytes=128*1024*1024,maxWorkSamples=50000000,convertChannels=false}=options;
  if(typeof convertChannels!=='boolean')throw new Error('Invalid channel conversion option.');
  const range=audioSampleRange(startFrame,endFrame,fps,sampleRate),length=range.end-range.start;
  if(channelCount!==1&&channelCount!==2)throw new Error('Audio requires one or two output channels.');
  if(!Number.isSafeInteger(maxBytes)||maxBytes<1||maxBytes>MAX_AUDIO_PCM_BYTES||length*channelCount*4>maxBytes)
    throw new Error('Audio output exceeds the PCM byte budget.');
  if(!Array.isArray(clips)||clips.length>10000)throw new Error('Audio requires at most 10000 clips.');
  if(!Number.isSafeInteger(maxWorkSamples)||maxWorkSamples<1||maxWorkSamples>MAX_TIMELINE_MIX_SAMPLES)throw new Error('Invalid audio work budget.');
  let work=length*channelCount*Math.max(1,clips.length);
  const prepared=clips.map(clip=>{
    if(!clip||clip.sampleRate!==sampleRate||!Number.isSafeInteger(clip.startFrame)||clip.startFrame<0||
      !Array.isArray(clip.channels)||(clip.channels.length!==channelCount&&(!convertChannels||(clip.channels.length!==1&&clip.channels.length!==2))))
      throw new Error('Invalid audio clip timing, channels or sample rate.');
    const gain=clip.gain??1,offset=clip.offsetSamples??0,channels=[...clip.channels];
    if(!Number.isFinite(gain)||Math.abs(gain)>16||!Number.isSafeInteger(offset)||offset<0)
      throw new Error('Invalid audio clip gain or source offset.');
    const balance=clip.balance===undefined?0:clip.balance;
    if(typeof balance!=='number'||!Number.isFinite(balance)||Math.abs(balance)>1)throw new Error('Invalid audio clip balance.');
    if(channels.length===2&&channelCount===1)work+=length;
    const fadeIn=clip.fadeInSamples===undefined?0:clip.fadeInSamples,fadeOut=clip.fadeOutSamples===undefined?0:clip.fadeOutSamples;
    const frames=channels[0]?.length;
    if(!frames||offset>frames)throw new Error('Invalid audio clip source length or offset.');
    const endSamples=clip.endSamples===undefined?frames:clip.endSamples;
    if(!Number.isSafeInteger(endSamples)||endSamples<offset||endSamples>frames)throw new Error('Invalid audio clip source out point.');
    const repeatCount=clip.repeatCount===undefined?1:clip.repeatCount;
    if(!Number.isSafeInteger(repeatCount)||repeatCount<1||repeatCount>10000)throw new Error('Invalid audio clip repeat count.');
    if(clip.loopToEnd!==undefined&&typeof clip.loopToEnd!=='boolean')throw new Error('Invalid audio clip loop flag.');
    if(clip.loopToEnd&&endSamples===offset)throw new Error('Audio looping requires a nonempty source span.');
    const span = endSamples - offset;
    const envelope = gainPoints(clip.volumeEnvelope, span);
    const leftEnvelope = gainPoints(clip.leftVolumeEnvelope, span);
    const rightEnvelope = gainPoints(clip.rightVolumeEnvelope, span);
    work += length * (channelCount * envelope.length + leftEnvelope.length + rightEnvelope.length);
    const rawBalance=clip.balanceEnvelope;
    if(rawBalance!==undefined&&(!Array.isArray(rawBalance)||rawBalance.length<1||rawBalance.length>8))throw new Error('Invalid audio balance envelope.');
    const balanceEnvelope=(rawBalance??[]).map((point:{sample:number;balance:number})=>{
      if(!point||typeof point!=='object'||Array.isArray(point))throw new Error('Invalid audio balance envelope point.');
      return {sample:point.sample,balance:point.balance};
    });
    let previous=-1;
    for(const point of balanceEnvelope){
      if(!Number.isSafeInteger(point.sample)||point.sample<=previous||point.sample<0||point.sample>=endSamples-offset||typeof point.balance!=='number'||!Number.isFinite(point.balance)||Math.abs(point.balance)>1)throw new Error('Invalid audio balance envelope point.');
      previous=point.sample;
    }
    work+=length*channelCount*balanceEnvelope.length;
    if(!Number.isSafeInteger(fadeIn)||!Number.isSafeInteger(fadeOut)||fadeIn<0||fadeOut<0||fadeIn>endSamples-offset||fadeOut>endSamples-offset)throw new Error('Invalid audio clip fade lengths.');
    for(const channel of channels){
      if(!(channel instanceof Float32Array)||channel.length!==frames)throw new Error('Audio channels must be equal-length Float32 PCM.');
      work+=channel.length;
    }
    const exposure = clip.exposure;
    let frameShift = 0, windowStart = 0, windowEnd = range.end;
    if (exposure !== undefined) {
      if (!exposure || !Number.isSafeInteger(exposure.localFrame) || exposure.localFrame < 0 || exposure.localFrame >= 10000)
        throw Error('Invalid graphic audio exposure.');
      const window = audioSampleRange(exposure.startFrame, exposure.endFrame, fps, sampleRate);
      frameShift = exposure.startFrame - exposure.localFrame;
      windowStart = window.start;
      windowEnd = window.end;
    }
    for (const count of [clip.playbackFrames, clip.playbackOffsetFrames, clip.playbackWindowFrames])
      if (count !== undefined && (!Number.isSafeInteger(count) || count < 1 || count > 100000))
        throw Error('Invalid audio clip playback length.');
    const { start, phaseStart, end } = audioClipPlaybackBounds(clip, frameShift, fps, sampleRate, span, range.end);
    if (![start, phaseStart, end, phaseStart + span * repeatCount].every(Number.isSafeInteger))
      throw new Error('Audio clip exceeds numeric timing limits.');
    return {channels,gain,offset,fadeIn,fadeOut,at:phaseStart,first:Math.max(windowStart,start),span,balance,balanceEnvelope,envelope,leftEnvelope,rightEnvelope,end:Math.min(end,windowEnd)};
  });
  if(!Number.isSafeInteger(work)||work>maxWorkSamples)throw new Error('Audio mixing exceeds the synchronous work budget.');
  for(const clip of prepared)for(const channel of clip.channels)for(const sample of channel)
    if(!Number.isFinite(sample)||Math.abs(sample)>1)throw new Error('Audio source samples must be finite and normalized.');
  const channels=Array.from({length:channelCount},()=>new Float32Array(length));
  let peak=0,clippedSamples=0;
  // Sum in double precision before the single Float32 write; clipping is never applied per clip.
  // Reject budgets above remain conservative: block culling never admits extra work.
  // Keep input order for identical double-precision sums, including cancellation.
  for(let block=0;block<length;block+=1024){
    const limit=Math.min(length,block+1024),first=range.start+block,last=range.start+limit;
    const active=prepared.filter(clip=>clip.first<last&&clip.end>first);
    if(active.length===0)continue; // Fresh output is already silent.
    for(let i=block;i<limit;i++)for(let c=0;c<channelCount;c++){
      const at=range.start+i;let sample=0;
      for(const clip of active)if(at>=clip.first&&at<clip.end){
        const age=(at-clip.at)%clip.span,index=age+clip.offset;
        let balance=clip.balance;
        if(clip.balanceEnvelope.length){
          let point=clip.balanceEnvelope[0];balance=point.balance;
          for(let n=1;n<clip.balanceEnvelope.length&&age>point.sample;n++){
            const next=clip.balanceEnvelope[n];
            if(age<next.sample){balance=point.balance+(next.balance-point.balance)*(age-point.sample)/(next.sample-point.sample);break;}
            point=next;balance=point.balance;
          }
        }
        const left=(balance>0?1-balance:1) * (channelCount===1||c===0?envelopeGainAt(clip.leftEnvelope,age):1);
        const right=(balance<0?1+balance:1) * (channelCount===1||c===1?envelopeGainAt(clip.rightEnvelope,age):1);
        const value=channelCount===2
          ?clip.channels[clip.channels.length===1?0:c][index]*(c===0?left:right)
          :clip.channels.length===1?clip.channels[0][index]*(left+right)/2
          :(clip.channels[0][index]*left+clip.channels[1][index]*right)/2;
        const remaining=clip.span-1-age;
        const fadeIn=clip.fadeIn===0?1:clip.fadeIn===1?(age===0?0:1):Math.min(1,age/(clip.fadeIn-1));
        const fadeOut=clip.fadeOut===0?1:clip.fadeOut===1?(remaining===0?0:1):Math.min(1,remaining/(clip.fadeOut-1));
        const envelopeGain = envelopeGainAt(clip.envelope, age);
        sample+=value*clip.gain*fadeIn*fadeOut*envelopeGain;
      }
      peak=Math.max(peak,Math.abs(sample));if(Math.abs(sample)>1)clippedSamples++;
      channels[c][i]=Math.max(-1,Math.min(1,sample));
    }
  }
  return {channels,sampleRate,startSample:range.start,endSample:range.end,peak,clippedSamples};
}
