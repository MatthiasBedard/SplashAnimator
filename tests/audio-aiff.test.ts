import {expect,it} from 'vitest';
import {decodePcmAiff} from '../packages/audio/src/aiff';
import {encodePcm16Wav} from '../packages/audio/src/wav-encode';
import {decodePcm16Wav} from '../packages/audio/src/wav';
import {audioImportFormat} from '../packages/audio/src/import-formats';
import {pcm8AiffFixture,pcm16AiffFixture,pcm24AiffFixture} from './aiff-fixture';
it('decodes signed PCM24 including low bits and rounds explicitly to project PCM16',()=>{
 const left=[-8388608,-8388607,-257,-129,-128,-1,0,1,127,128,129,8388607],right=[1,-1,128,-128,0,8388607,-8388608,257,-257,129,-129,456789];
 for(const channels of [[left],[left,right]])for(const offset of [0,3]){
  const source=pcm24AiffFixture(channels,offset),before=source.slice(),decoded=decodePcmAiff(source);
  expect(decoded.channels.map(c=>Array.from(c))).toEqual(channels.map(c=>c.map(v=>v/8388608)));
  const wav=decodePcm16Wav(encodePcm16Wav(decoded.channels,decoded.sampleRate));
  expect(wav.channels.map(c=>Array.from(c))).toEqual(channels.map(c=>c.map(v=>{const n=Math.min(32767,Math.max(-32768,Math.floor(v/256+.5)));return n===0?0:n/32768;})));
  expect(source).toEqual(before);
 }
 const odd=pcm24AiffFixture([[1,-1,8388607]]);expect(decodePcmAiff(odd).frames).toBe(3);
 expect(()=>decodePcmAiff(odd,{maxPcmBytes:11})).toThrow(/budget/);
 const noPadding=odd.slice(0,-1);new DataView(noPadding.buffer).setUint32(4,noPadding.length-8);expect(()=>decodePcmAiff(noPadding)).toThrow(/padding/);
});
it('preserves every mono/stereo signed PCM sample through WAV normalization, offsets and owned output',()=>{
 for(const source of [[[-32768,0,32767]],[[-32768,1,32767],[123,-1,-123]]])for(const offset of [0,3]){
  const original=pcm16AiffFixture(source,offset),backing=new Uint8Array(original.length+20);backing.set(original,10);
  const decoded=decodePcmAiff(backing.subarray(10,10+original.length));
  expect(decoded.sampleRate).toBe(44100);expect(decoded.frames).toBe(3);
  expect(decoded.channels.map(c=>Array.from(c))).toEqual(source.map(c=>c.map(n=>n/32768)));
  expect(decodePcm16Wav(encodePcm16Wav(decoded.channels,decoded.sampleRate))).toEqual(decoded);
  backing.fill(0);expect(decoded.channels[0][0]).toBe(-1);
 }
 expect(['sound.AIF','sound.AIFF','sound.aifc'].map(audioImportFormat)).toEqual(['aiff','aiff',undefined]);
});
it('rejects unsupported encodings, fractional rates, inconsistent lengths and original budgets',()=>{
 const mutations=[(v:DataView)=>v.setUint16(26,32),(v:DataView)=>v.setUint16(26,24),(v:DataView)=>v.setUint16(20,3),(v:DataView)=>v.setUint32(22,4),
  (v:DataView)=>v.setUint16(28,0xc00e),(v:DataView)=>v.setUint32(34,1),(v:DataView)=>v.setUint32(46,100),
  (v:DataView)=>v.setUint32(50,1),(v:DataView)=>v.setUint32(42,0xffffffff),(v:DataView)=>v.setUint32(4,10),
  (v:DataView)=>v.setUint8(11,67)];
 for(const mutate of mutations){const bytes=pcm16AiffFixture([[0,1,2]]);mutate(new DataView(bytes.buffer));expect(()=>decodePcmAiff(bytes)).toThrow();}
 for(const options of [{maxPcmBytes:11},{maxChunks:1},{maxInputBytes:12},{maxPcmBytes:NaN}])expect(()=>decodePcmAiff(pcm16AiffFixture([[0,1,2]]),options)).toThrow();
});
it('accepts exact supported sample-rate boundaries and rejects out-of-range rates',()=>{
 for(const rate of [7999,8000,48000,192000,192001]){
  const bytes=pcm16AiffFixture([[0]]),v=new DataView(bytes.buffer),power=Math.floor(Math.log2(rate));
  v.setUint16(28,16383+power);v.setBigUint64(30,BigInt(rate)<<BigInt(63-power));
  if(rate<8000||rate>192000)expect(()=>decodePcmAiff(bytes)).toThrow();else expect(decodePcmAiff(bytes).sampleRate).toBe(rate);
 }
});
it('skips padded metadata and accepts sound before common while rejecting duplicate chunks',()=>{
 const original=pcm16AiffFixture([[0,1,2]]),bytes=new Uint8Array(original.length+10);
 bytes.set(original.subarray(0,12));bytes.set(new TextEncoder().encode('NAME'),12);new DataView(bytes.buffer).setUint32(16,1);bytes[20]=65;
 bytes.set(original.subarray(38),22);bytes.set(original.subarray(12,38),22+original.length-38);new DataView(bytes.buffer).setUint32(4,bytes.length-8);
 expect(decodePcmAiff(bytes).frames).toBe(3);
 for(const chunk of [original.subarray(12,38),original.subarray(38)]){
  const duplicate=new Uint8Array(original.length+chunk.length);duplicate.set(original);duplicate.set(chunk,original.length);new DataView(duplicate.buffer).setUint32(4,duplicate.length-8);
  expect(()=>decodePcmAiff(duplicate)).toThrow(/duplicate/);
 }
});

it('imports signed PCM8 AIFF with offsets padding and exact normalized sample values',()=>{
 for(const channels of [[[-128,-1,0,1,127]],[[-128,0,127],[127,0,-128]]])for(const offset of [0,3]){
  const bytes=pcm8AiffFixture(channels,offset),before=bytes.slice(),decoded=decodePcmAiff(bytes);
  expect(decoded.channels.map(c=>Array.from(c))).toEqual(channels.map(c=>c.map(v=>v/128)));
  expect(decodePcm16Wav(encodePcm16Wav(decoded.channels,decoded.sampleRate))).toEqual(decoded);expect(bytes).toEqual(before);
  expect(()=>decodePcmAiff(bytes,{maxPcmBytes:channels.length*channels[0].length*4-1})).toThrow(/budget/);
  for(let n=0;n<bytes.length;n++)expect(()=>decodePcmAiff(bytes.slice(0,n))).toThrow();
 }
});
