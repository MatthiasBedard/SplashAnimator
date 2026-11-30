import {expect,it} from 'vitest';
import {decodePcm16Aiff} from '../packages/audio/src/aiff';
import {encodePcm16Wav} from '../packages/audio/src/wav-encode';
import {decodePcm16Wav} from '../packages/audio/src/wav';
import {audioImportFormat} from '../packages/audio/src/import-formats';
import {pcm16AiffFixture} from './aiff-fixture';
it('preserves every mono/stereo signed PCM sample through WAV normalization, offsets and owned output',()=>{
 for(const source of [[[-32768,0,32767]],[[-32768,1,32767],[123,-1,-123]]])for(const offset of [0,3]){
  const original=pcm16AiffFixture(source,offset),backing=new Uint8Array(original.length+20);backing.set(original,10);
  const decoded=decodePcm16Aiff(backing.subarray(10,10+original.length));
  expect(decoded.sampleRate).toBe(44100);expect(decoded.frames).toBe(3);
  expect(decoded.channels.map(c=>Array.from(c))).toEqual(source.map(c=>c.map(n=>n/32768)));
  expect(decodePcm16Wav(encodePcm16Wav(decoded.channels,decoded.sampleRate))).toEqual(decoded);
  backing.fill(0);expect(decoded.channels[0][0]).toBe(-1);
 }
 expect(['sound.AIF','sound.AIFF','sound.aifc'].map(audioImportFormat)).toEqual(['aiff','aiff',undefined]);
});
it('rejects unsupported encodings, fractional rates, inconsistent lengths and original budgets',()=>{
 const mutations=[(v:DataView)=>v.setUint16(26,24),(v:DataView)=>v.setUint16(20,3),(v:DataView)=>v.setUint32(22,4),
  (v:DataView)=>v.setUint16(28,0xc00e),(v:DataView)=>v.setUint32(34,1),(v:DataView)=>v.setUint32(46,100),
  (v:DataView)=>v.setUint32(50,1),(v:DataView)=>v.setUint32(42,0xffffffff),(v:DataView)=>v.setUint32(4,10),
  (v:DataView)=>v.setUint8(11,67)];
 for(const mutate of mutations){const bytes=pcm16AiffFixture([[0,1,2]]);mutate(new DataView(bytes.buffer));expect(()=>decodePcm16Aiff(bytes)).toThrow();}
 for(const options of [{maxPcmBytes:11},{maxChunks:1},{maxInputBytes:12},{maxPcmBytes:NaN}])expect(()=>decodePcm16Aiff(pcm16AiffFixture([[0,1,2]]),options)).toThrow();
});
it('accepts exact supported sample-rate boundaries and rejects out-of-range rates',()=>{
 for(const rate of [7999,8000,48000,192000,192001]){
  const bytes=pcm16AiffFixture([[0]]),v=new DataView(bytes.buffer),power=Math.floor(Math.log2(rate));
  v.setUint16(28,16383+power);v.setBigUint64(30,BigInt(rate)<<BigInt(63-power));
  if(rate<8000||rate>192000)expect(()=>decodePcm16Aiff(bytes)).toThrow();else expect(decodePcm16Aiff(bytes).sampleRate).toBe(rate);
 }
});
it('skips padded metadata and accepts sound before common while rejecting duplicate chunks',()=>{
 const original=pcm16AiffFixture([[0,1,2]]),bytes=new Uint8Array(original.length+10);
 bytes.set(original.subarray(0,12));bytes.set(new TextEncoder().encode('NAME'),12);new DataView(bytes.buffer).setUint32(16,1);bytes[20]=65;
 bytes.set(original.subarray(38),22);bytes.set(original.subarray(12,38),22+original.length-38);new DataView(bytes.buffer).setUint32(4,bytes.length-8);
 expect(decodePcm16Aiff(bytes).frames).toBe(3);
 for(const chunk of [original.subarray(12,38),original.subarray(38)]){
  const duplicate=new Uint8Array(original.length+chunk.length);duplicate.set(original);duplicate.set(chunk,original.length);new DataView(duplicate.buffer).setUint32(4,duplicate.length-8);
  expect(()=>decodePcm16Aiff(duplicate)).toThrow(/duplicate/);
 }
});
