import { MAX_AUDIO_FILE_BYTES, MAX_AUDIO_PCM_BYTES } from '../../document/src/audio-limits';
import {wavEncodingHeader,wavEncodingLayout,type WavChunkOptions} from './wav-encode';
export interface WavStreamOptions extends WavChunkOptions {timeoutMs?:number}
export interface WavStreamReceipt {bytesWritten:number;frames:number;sampleRate:number;channelCount:number}
/** Copies admitted input views into the worker; acknowledges one validated owned chunk
 * only after the sink settles. Provisional output must be discarded on rejection. The
 * sink receives a job signal but uncooperative sink work can outlive cancellation. */
export async function streamPcmWav(channels:readonly Float32Array[],sampleRate:number,write:(bytes:Uint8Array,signal:AbortSignal)=>void|Promise<void>,job:WavStreamOptions={}):Promise<WavStreamReceipt>{
 const {signal,timeoutMs=10000,maxBytes=64*1024*1024,chunkFrames=16384,bitDepth=16,floating=false}=job,deadline=Date.now()+timeoutMs;
 signal?.throwIfAborted();
 if(typeof write!=='function'||!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>60000||!Number.isSafeInteger(chunkFrames)||chunkFrames<1||chunkFrames>16384)throw new Error('Invalid WAV stream options.');
 if(!Number.isInteger(sampleRate)||sampleRate<8000||sampleRate>192000||!Number.isSafeInteger(maxBytes)||maxBytes<44||maxBytes>MAX_AUDIO_FILE_BYTES)throw new Error('Invalid WAV encoding options.');
 if(!Array.isArray(channels)||channels.length<1||channels.length>2)throw new Error('Invalid WAV channels.');
 const sources=[...channels],count=sources.length,tag=Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Float32Array.prototype),Symbol.toStringTag)!.get!,bufferLength=Object.getOwnPropertyDescriptor(ArrayBuffer.prototype,'byteLength')!.get!;
 let frames=0;
 for(const source of sources){if(tag.call(source)!=='Float32Array'||!source.length||(frames&&frames!==source.length))throw new Error('Invalid WAV channel lengths.');bufferLength.call(source.buffer);frames=source.length;}
 const {headerBytes,dataBytes,total}=wavEncodingLayout(frames,count,bitDepth,floating);
 if(frames*count*4>MAX_AUDIO_PCM_BYTES)throw new Error('WAV source PCM exceeds byte budget.');
 if(!Number.isSafeInteger(total)||total>maxBytes)throw new Error('WAV output exceeds byte budget.');
 const header=wavEncodingHeader(count,sampleRate,frames,bitDepth,floating);
 const dataEnd=headerBytes+dataBytes;
 const snapshots=sources.map(source=>new Float32Array(source));
 signal?.throwIfAborted();const left=deadline-Date.now();if(left<1)throw new Error('WAV encoding timed out.');
 return new Promise((resolve,reject)=>{
  let worker:Worker|undefined,finished=false,busy=false,sequence=0,written=0;
  const sinkController=new AbortController();
  const finish=(error?:unknown)=>{
   if(finished)return;finished=true;clearTimeout(timer);signal?.removeEventListener('abort',abort);
   if(worker){worker.onmessage=null;worker.onerror=null;worker.onmessageerror=null;worker.terminate();}
   if(error!==undefined){sinkController.abort(error);reject(error);}else resolve({bytesWritten:written,frames,sampleRate,channelCount:count});
  };
  const abort=()=>finish(signal?.reason??new Error('WAV stream cancelled.'));
  const timer=setTimeout(()=>finish(new Error('WAV encoding timed out.')),left);signal?.addEventListener('abort',abort,{once:true});
  const active=()=>{if(Date.now()>=deadline)throw new Error('WAV encoding timed out.');sinkController.signal.throwIfAborted();};
  try{
   worker=new Worker(new URL('./wav-chunk-worker.ts',import.meta.url),{type:'module',name:'Splash WAV stream'});
   worker.onmessage=event=>{
    if(finished)return;
    void (async()=>{
     try{
      active();if(busy)throw new Error('Unsolicited WAV chunk response.');
      const message=event.data;
      if(message?.type==='error')throw new Error(typeof message.error==='string'?message.error.slice(0,2000):'WAV worker failed.');
      if(message?.sequence!==sequence)throw new Error('Invalid WAV chunk sequence.');
      if(message.type==='done'){
       const receipt=message.receipt;
       if(written!==total||!receipt||receipt.bytesWritten!==total||receipt.frames!==frames||receipt.sampleRate!==sampleRate||receipt.channelCount!==count)throw new Error('Invalid WAV completion receipt.');
       finish();return;
      }
      if(message.type!=='chunk'||written>=total)throw new Error('Invalid WAV chunk response.');
      const bytes=message.bytes,expected=sequence===0?headerBytes:written<dataEnd?Math.min(chunkFrames*count*(bitDepth/8),dataEnd-written):1;
      if(tag.call(bytes)!=='Uint8Array'||bytes.byteOffset!==0||bytes.byteLength!==expected||bufferLength.call(bytes.buffer)!==expected)throw new Error('Invalid WAV chunk envelope.');
      if(sequence>0&&written===dataEnd&&bytes[0]!==0)throw new Error('Invalid WAV padding.');
      if(sequence===0&&header.some((value,i)=>bytes[i]!==value))throw new Error('Invalid WAV encoding header.');
      busy=true;await write(bytes,sinkController.signal);if(finished)return;active();
      written+=expected;const ack=sequence++;busy=false;worker!.postMessage({type:'ack',sequence:ack});
     }catch(error){finish(error??new Error('WAV sink failed.'));}
    })();
   };
   worker.onerror=e=>{e.preventDefault();finish(new Error('WAV stream worker failed.'));};worker.onmessageerror=()=>finish(new Error('Unreadable WAV stream response.'));
   if(signal?.aborted){abort();return;}worker.postMessage({type:'start',channels:snapshots,sampleRate,options:{maxBytes,chunkFrames,bitDepth,floating}},snapshots.map(c=>c.buffer));
  }catch(error){finish(error??new Error('WAV stream failed.'));}
 });
}

export function streamPcm16Wav(channels:readonly Float32Array[],sampleRate:number,write:(bytes:Uint8Array,signal:AbortSignal)=>void|Promise<void>,job:WavStreamOptions={}){return streamPcmWav(channels,sampleRate,write,{...job,bitDepth:16,floating:false});}
