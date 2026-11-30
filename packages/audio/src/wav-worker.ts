import {decodePcm16Wav,decodePcmWav,type WavDecodeOptions} from './wav';
import {decodePcmAiff} from './aiff';
import {decodePcmAu} from './au';
const scope=self as unknown as {onmessage:((event:MessageEvent)=>void)|null;postMessage:(message:unknown,transfer?:Transferable[])=>void};
scope.onmessage=event=>{
  scope.onmessage=null;
  try{const {bytes,options,format}=event.data as {bytes:Uint8Array;options:WavDecodeOptions;format?:string};
    if(format!==undefined&&format!=='wav'&&format!=='aiff'&&format!=='au'&&format!=='wav-import')throw new Error('Unsupported PCM format.');
    const result=format==='aiff'?decodePcmAiff(bytes,options):format==='au'?decodePcmAu(bytes,options):format==='wav-import'?decodePcmWav(bytes,options):decodePcm16Wav(bytes,options);scope.postMessage({ok:true,result},result.channels.map(c=>c.buffer as ArrayBuffer));
  }catch(error){scope.postMessage({ok:false,error:String(error).slice(0,2000)});}
};
