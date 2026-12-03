import {decodePcm16Wav,decodePcmWav,type WavDecodeOptions} from './wav';
import {decodePcmAiff} from './aiff';
import {decodePcmAu} from './au';
import {decodeSoundDesignerII} from './sound-designer';
const scope=self as unknown as {onmessage:((event:MessageEvent)=>void)|null;postMessage:(message:unknown,transfer?:Transferable[])=>void};
scope.onmessage=event=>{
  scope.onmessage=null;
  try{const {bytes,options,format}=event.data as {bytes:Uint8Array;options:WavDecodeOptions;format?:string};
    if(format!==undefined&&format!=='wav'&&format!=='aiff'&&format!=='au'&&format!=='sd2'&&format!=='wav-import')throw new Error('Unsupported PCM format.');
    const decode = format==='aiff'?decodePcmAiff:format==='au'?decodePcmAu:format==='sd2'?decodeSoundDesignerII:format==='wav-import'?decodePcmWav:decodePcm16Wav;
    const result=decode(bytes,options);scope.postMessage({ok:true,result},result.channels.map(c=>c.buffer as ArrayBuffer));
  }catch(error){scope.postMessage({ok:false,error:(error instanceof Error?error.message:String(error)).slice(0,2000)});}
};
