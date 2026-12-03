import { MAX_AUDIO_FILE_BYTES } from '../../document/src/audio-limits';
/** Bound a single Ogg Vorbis stream before the browser's native decode allocates PCM.
 * Packet counts and the largest legal block bound synthesis, independently of granules.
 * The native decoder remains responsible for codec setup and packet bitstreams. */
export function inspectVorbisLink(bytes:Uint8Array,start:number,maxPcmBytes:number){
 const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),prefix=new Uint8Array(30);
 const signature=(data:Uint8Array,at:number,text:string)=>[...text].every((c,i)=>data[at+i]===c.charCodeAt(0));
 let at=start,page=0,serial=0,size=0,packet=0,ended=false,channels:1|2=1,rate=0,block=0,maximum=0,granule=0;
 const budget=(frames:number)=>{if(!Number.isSafeInteger(frames)||frames<1||frames*channels*4>maxPcmBytes||frames*channels*2+44>MAX_AUDIO_FILE_BYTES)throw Error('Decoded Vorbis exceeds the project PCM or WAV byte budget.');};
 while(at<bytes.length&&!ended){
  if(at+27>bytes.length||!signature(bytes,at,'OggS')||bytes[at+4]!==0)throw Error('Invalid Ogg Vorbis stream.');
  const flags=bytes[at+5],laces=bytes[at+26],first=at+27,nextGranule=view.getBigInt64(at+6,true),stream=view.getUint32(at+14,true);
  if(!page)serial=stream;
  if(first+laces>bytes.length||stream!==serial||view.getUint32(at+18,true)!==page||flags>7||!!(flags&2)!==(page===0)||!!(flags&1)!==(size>0))throw Error('Invalid or multiplexed Ogg Vorbis stream.');
  ended=!!(flags&4);let body=first+laces;const firstPacket=packet;
  for(let i=0;i<laces;i++){
   const length=bytes[first+i];if(body+length>bytes.length)throw Error('Truncated Ogg Vorbis page.');
   if(size<prefix.length)prefix.set(bytes.subarray(body,body+Math.min(length,prefix.length-size)),size);
   size+=length;body+=length;if(length===255)continue;
   if(packet<3){
    if(size<7||prefix[0]!==[1,3,5][packet]||!signature(prefix,1,'vorbis'))throw Error('Missing Ogg Vorbis headers.');
    if(packet===0){
     const header=new DataView(prefix.buffer),small=prefix[28]&15,large=prefix[28]>>4;
     if(size!==30||header.getUint32(7,true)!==0||(prefix[11]!==1&&prefix[11]!==2)||small<6||large>13||small>large||prefix[29]!==1)throw Error('Unsupported Vorbis identification header.');
     channels=prefix[11];rate=header.getUint32(12,true);block=2**large;
     if(rate<8000||rate>192000)throw Error('Vorbis requires an 8000–192000 Hz sample rate.');
    }else if(size<8||size>1024*1024)throw Error('Invalid or oversized Vorbis setup/comment header.');
   }else{
    if(!size||(prefix[0]&1)!==0)throw Error('Invalid Vorbis audio packet.');
    maximum+=block;budget(Math.ceil(maximum*48000/rate));
   }
   packet++;size=0;
  }
  if(packet>Math.max(firstPacket,3)){
   if(nextGranule<BigInt(granule)||nextGranule>BigInt(maximum))throw Error('Invalid Vorbis sample positions.');
   granule=Number(nextGranule);
  }else if(nextGranule!==BigInt(packet>firstPacket?0:-1))throw Error('Invalid Vorbis header or continuation position.');
  if(page===0&&(packet!==1||size||ended))throw Error('Invalid Vorbis identification page.');
  at=body;page++;
 }
 if(!ended||size||packet<5||granule<1)throw Error('Incomplete Ogg Vorbis stream.');
 // Decoders can discard the initial half-window. Bound that trim using the
 // largest declared block, rather than assuming the granule is a PCM length.
 const maxFrames=Math.ceil(granule*48000/rate),minFrames=Math.max(1,Math.floor((granule-block/2)*48000/rate));budget(maxFrames);
 return {channels,maxFrames,minFrames,end:at,serial};
}
