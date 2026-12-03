import { MAX_AUDIO_FILE_BYTES, MAX_AUDIO_PCM_BYTES } from '../../document/src/audio-limits';
/** Strict native-FLAC envelope admission. Counts complete subframes rather than trusting
 * STREAMINFO's sample total, which can be zero when the length is unknown.
 * No PCM allocation or decoding; run in the import worker. */
export function inspectFlac(bytes:Uint8Array,maxPcmBytes:number){
 const fail=():never=>{throw Error('Invalid or unsupported FLAC stream.');};
 if(!(bytes instanceof Uint8Array)||bytes.length<42||bytes.length>MAX_AUDIO_FILE_BYTES||!Number.isSafeInteger(maxPcmBytes)||maxPcmBytes<4||maxPcmBytes>MAX_AUDIO_PCM_BYTES)fail();
 try{Object.getOwnPropertyDescriptor(ArrayBuffer.prototype,'byteLength')!.get!.call(bytes.buffer);}catch{fail();}
 const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 if(view.getUint32(0)!==0x664c6143)fail();
 let at=4,last=false,metadata=0,rate=0,channels=0,depth=0,declared=0,maxBlock=0;
 while(!last){
  if(at+4>bytes.length||++metadata>10000)fail();const kind=bytes[at]&127;last=!!(bytes[at]&128);
  const size=bytes[at+1]*65536+bytes[at+2]*256+bytes[at+3];at+=4;if(at+size>bytes.length||kind===127)fail();
  if(metadata===1){
   if(kind!==0||size!==34)fail();const minBlock=view.getUint16(at);maxBlock=view.getUint16(at+2);
   const packed=view.getBigUint64(at+10);rate=Number(packed>>44n);channels=Number((packed>>41n)&7n)+1;depth=Number((packed>>36n)&31n)+1;declared=Number(packed&0xfffffffffn);
   if(minBlock<16||maxBlock<minBlock||rate<8000||rate>192000||channels>2||![8,16,24].includes(depth))fail();
  }else if(kind===0)fail();
  at+=size;
 }
 const budget=(frames:number)=>{const output=Math.ceil(frames*48000/rate);if(frames*channels*4>maxPcmBytes||output*channels*4>maxPcmBytes||44+output*channels*2>MAX_AUDIO_FILE_BYTES)throw Error('FLAC exceeds the project PCM or WAV byte budget.');};
 if (declared !== 0) budget(declared);
 let bit=at*8,total=0,frameCount=0,strategy=-1,firstBlock=0,previousBlock=0;
 const read=(count:number)=>{if(count<0||count>32||bit+count>bytes.length*8)fail();let value=0;for(let i=0;i<count;i++,bit++)value=value*2+((bytes[bit>>3]>>(7-(bit&7)))&1);return value;};
 const skip=(count:number)=>{if(!Number.isSafeInteger(count)||count<0||bit+count>bytes.length*8)fail();bit+=count;};
 const unary=()=>{let n=0;while(read(1)===0)n++;return n;};
 const crc=(start:number,end:number,width:8|16)=>{let value=0;for(let i=start;i<end;i++){value^=bytes[i]<<(width-8);for(let j=0;j<8;j++)value=((value<<1)^((value&(1<<(width-1)))?(width===8?7:0x8005):0))&((1<<width)-1);}return value;};
 while(bit<bytes.length*8){
  const start=bit/8;if(read(15)!==0x7ffc)fail();const mode=read(1),blockCode=read(4),rateCode=read(4),assignment=read(4),depthCode=read(3);
  if(read(1)!==0||blockCode===0||rateCode===15||depthCode===3||assignment>10||(assignment>1&&assignment<8))fail();
  if(strategy!==-1&&strategy!==mode)fail();strategy=mode;
  const count=assignment===0?1:2,bits=[depth,8,12,0,16,20,24,32][depthCode];if(count!==channels||bits!==depth)fail();
  const head=read(8);let number=head;
  if(head>=128){let length=0;while(length<8&&(head&(128>>length)))length++;if(length<2||length>7||(mode===0&&length>6))fail();number=head&((1<<(7-length))-1);for(let i=1;i<length;i++){const next=read(8);if((next&192)!==128)fail();number=number*64+(next&63);}if(number<[0,0,128,2048,65536,2097152,67108864,2147483648][length])fail();}
  if(number!==(mode?total:frameCount))fail();
  const block=blockCode===1?192:blockCode<6?144*2**blockCode:blockCode===6?read(8)+1:blockCode===7?read(16)+1:2**blockCode;
  const sampleRate=rateCode===0?rate:rateCode===12?read(8)*1000:rateCode===13?read(16):rateCode===14?read(16)*10:[0,88200,176400,192000,8000,16000,22050,24000,32000,44100,48000,96000][rateCode];
  if(sampleRate!==rate||block>maxBlock||block>65535||(frameCount&&previousBlock<16)||(!mode&&frameCount&&(block>firstBlock||previousBlock!==firstBlock)))fail();
  if(!frameCount)firstBlock=block;previousBlock=block;
  const headerEnd=bit/8;if(read(8)!==crc(start,headerEnd,8))fail();
  total += block;
  budget(total);
  if (declared !== 0 && total > declared) fail();
  for(let channel=0;channel<channels;channel++){
   if(read(1)!==0)fail();const type=read(6),wasted=read(1)?unary()+1:0;
   const side=(assignment===8&&channel===1)||(assignment===9&&channel===0)||(assignment===10&&channel===1),width=depth+(side?1:0)-wasted;
   if(width<1)fail();
   if(type===0){skip(width);continue;}if(type===1){skip(width*block);continue;}
   const order=type>=32?type-31:type>=8&&type<=12?type-8:-1;if(order<0||order>=block)fail();
   skip(order*width);
   if(type>=32){const precision=read(4)+1;if(precision===16||read(5)>15)fail();skip(order*precision);}
   const method=read(2);if(method>1)fail();const partitions=2**read(4),per=block/partitions;if(!Number.isInteger(per)||per<=order)fail();
   const parameterBits=method?5:4;
   for(let partition=0;partition<partitions;partition++){
    const parameter=read(parameterBits),samples=per-(partition===0?order:0);
    if(parameter===(1<<parameterBits)-1){skip(read(5)*samples);continue;}
    for(let i=0;i<samples;i++){const upper=unary(),lower=read(parameter);if(upper*2**parameter+lower>4294967294)fail();}
   }
  }
  if(bit%8&&read(8-bit%8)!==0)fail();const frameEnd=bit/8;if(read(16)!==crc(start,frameEnd,16))fail();frameCount++;
 }
 if (!frameCount || (declared !== 0 && total !== declared)) fail();
 return {channels:channels as 1|2,maxFrames:Math.ceil(total*48000/rate),minFrames:Math.max(1,Math.floor(total*48000/rate)),sourceFrames:total,sampleRate:rate};
}
