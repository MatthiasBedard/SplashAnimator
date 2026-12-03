import { MAX_AUDIO_PCM_BYTES } from '../../document/src/audio-limits';
export interface ResampleOptions {signal?:AbortSignal;timeoutMs?:number;maxBytes?:number;waitForRenderer?:boolean;outputFrames?:number}
let rendering=false;
/** Explicit platform resampling, with nearest-integer duration and no channel conversion.
 * Cancellation discards output; it cannot stop the native offline renderer. Admission stays
 * occupied until that renderer settles. Copies/scans are synchronous and may delay abort.
 * Platform filters may overshoot: output is hard-clipped with pre-clip peak/count reports.
 */
export async function resamplePcm(channels:readonly Float32Array[],sourceRate:number,targetRate:number,options:ResampleOptions={}){
 const {signal,timeoutMs=10000,maxBytes=128*1024*1024}=options,deadline=Date.now()+timeoutMs;
 signal?.throwIfAborted();
 if(options.waitForRenderer!==undefined&&typeof options.waitForRenderer!=='boolean')throw new Error('Invalid resampling wait option.');
 if(!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>60000||!Number.isSafeInteger(maxBytes)||maxBytes<4||maxBytes>MAX_AUDIO_PCM_BYTES)throw new Error('Invalid resampling limits.');
 for(const rate of [sourceRate,targetRate])if(!Number.isInteger(rate)||rate<8000||rate>192000)throw new Error('Invalid resampling rate.');
 if(!Array.isArray(channels)||channels.length<1||channels.length>2)throw new Error('Resampling requires mono or stereo PCM.');
 const check=()=>{signal?.throwIfAborted();if(Date.now()>=deadline)throw new Error('Audio resampling timed out.');};
 if(rendering&&!options.waitForRenderer)throw new Error('An offline audio conversion is still rendering.');
 // Project waveform preparations share one renderer. Wait before allocations and
 // source validation; cancellation/timeouts cannot start a late native render.
 while(rendering){check();await new Promise<void>(resolve=>setTimeout(resolve,Math.min(25,Math.max(1,deadline-Date.now()))));}
 check();
 const sources=[...channels],tag=Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Float32Array.prototype),Symbol.toStringTag)!.get!,byteLength=Object.getOwnPropertyDescriptor(ArrayBuffer.prototype,'byteLength')!.get!;
 let frames=0;
 for(const channel of sources){if(tag.call(channel)!=='Float32Array'||!channel.length||(frames&&frames!==channel.length))throw new Error('Invalid resampling channels.');byteLength.call(channel.buffer);frames=channel.length;}
 const nearest=Math.round(frames*targetRate/sourceRate),outputFrames=options.outputFrames===undefined?nearest:options.outputFrames;
 // A selected timeline range rounds the two boundaries at each rate. Upsampling
 // scales the source rounding error (at most one source sample) into the target rate.
 // Allow one more sample for target boundary rounding and half for rounding nearest.
 const ratio=targetRate/sourceRate;
 const boundaryTolerance=ratio>1?Math.floor(ratio+1.5):ratio>.5&&ratio<1?2:1;
 if(options.outputFrames!==undefined&&(!Number.isSafeInteger(outputFrames)||Math.abs(outputFrames-nearest)>boundaryTolerance))
  throw Error('Resampling output length exceeds the source duration rounding tolerance.');
 if(!Number.isSafeInteger(outputFrames)||outputFrames<1||frames*sources.length*4>maxBytes||outputFrames*sources.length*4>maxBytes)throw new Error('Resampling exceeds input/output PCM budgets.');
 for(const channel of sources)for(const sample of channel)if(!Number.isFinite(sample)||Math.abs(sample)>1)throw new Error('Invalid resampling source samples.');
 check();
 const context=new OfflineAudioContext(sources.length,outputFrames,targetRate),buffer=context.createBuffer(sources.length,frames,sourceRate);
 sources.forEach((channel,i)=>buffer.copyToChannel(channel as Float32Array<ArrayBuffer>,i));check();
 const source=context.createBufferSource();source.buffer=buffer;source.connect(context.destination);
 return new Promise<{channels:Float32Array<ArrayBuffer>[];sampleRate:number;frames:number;peak:number;clippedSamples:number}>((resolve,reject)=>{
  let finished=false;
  const finish=(error?:unknown,result?:{channels:Float32Array<ArrayBuffer>[];sampleRate:number;frames:number;peak:number;clippedSamples:number})=>{
   if(finished)return;finished=true;clearTimeout(timer);signal?.removeEventListener('abort',abort);try{source.stop();}catch{/* Already ended. */}source.disconnect();source.buffer=null;
   if(error!==undefined)reject(error);else resolve(result!);
  };
  const abort=()=>finish(signal?.reason??new DOMException('Resampling cancelled.','AbortError'));
  const timer=setTimeout(()=>finish(new Error('Audio resampling timed out.')),Math.max(1,deadline-Date.now()));signal?.addEventListener('abort',abort,{once:true});
  try{
   check();source.start();rendering=true;
   context.startRendering().then(rendered=>{
    rendering=false;if(finished)return;
    try{check();if(rendered.length!==outputFrames||rendered.numberOfChannels!==sources.length||rendered.sampleRate!==targetRate)throw new Error('Invalid resampling output.');
     const output:Float32Array<ArrayBuffer>[]=[];let peak=0,clippedSamples=0;
     for(let c=0;c<sources.length;c++){
      const data=rendered.getChannelData(c),copy=new Float32Array(outputFrames);
      for(let i=0;i<outputFrames;i++){const sample=data[i];if(!Number.isFinite(sample))throw new Error('Invalid resampled sample.');peak=Math.max(peak,Math.abs(sample));if(Math.abs(sample)>1)clippedSamples++;copy[i]=Math.max(-1,Math.min(1,sample));}output.push(copy);
     }
     check();finish(undefined,{channels:output,sampleRate:targetRate,frames:outputFrames,peak,clippedSamples});
    }catch(error){finish(error);}
   },error=>{rendering=false;finish(error);});
  }catch(error){rendering=false;finish(error);}
 });
}
