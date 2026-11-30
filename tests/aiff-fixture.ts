/** Independent PCM16 fixture with the standard 44100 Hz extended-rate bytes. */
export function pcm16AiffFixture(channels:readonly number[][],offset=0){
 const frames=channels[0].length,bytes=new Uint8Array(54+offset+frames*channels.length*2+(offset%2)),view=new DataView(bytes.buffer);
 const text=(at:number,value:string)=>bytes.set(new TextEncoder().encode(value),at);
 text(0,'FORM');view.setUint32(4,bytes.length-8);text(8,'AIFF');text(12,'COMM');view.setUint32(16,18);
 view.setUint16(20,channels.length);view.setUint32(22,frames);view.setUint16(26,16);
 bytes.set([0x40,0x0e,0xac,0x44,0,0,0,0,0,0],28);
 text(38,'SSND');view.setUint32(42,8+offset+frames*channels.length*2);view.setUint32(46,offset);
 for(let i=0;i<frames;i++)for(let c=0;c<channels.length;c++)view.setInt16(54+offset+(i*channels.length+c)*2,channels[c][i]);
 return bytes;
}
