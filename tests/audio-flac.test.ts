import {readFileSync} from 'node:fs';
import {expect,it} from 'vitest';
import {inspectFlac} from '../packages/audio/src/flac-admission';
import {flacWithoutSampleTotal} from './flac-fixture';
const bytes=new Uint8Array(readFileSync(new URL('./fixtures/import-tone.flac',import.meta.url)));
it('admits independently encoded silence noise and 24-bit resampled sources',()=>{
 for(const [name,frames,rate,channels] of [['silence',1920,48000,2],['noise',1323,44100,1],['24bit',1764,44100,2]] as const){
  const input=new Uint8Array(readFileSync(new URL(`./fixtures/import-${name}.flac`,import.meta.url)));expect(inspectFlac(input,128*1024*1024)).toMatchObject({sourceFrames:frames,sampleRate:rate,channels,maxFrames:Math.ceil(frames*48000/rate)});
 }
 expect(()=>inspectFlac(new Uint8Array(new SharedArrayBuffer(42)),1024)).toThrow();
});
it('counts complete compressed FLAC frames under source and output budgets',()=>{
 const before=bytes.slice();expect(inspectFlac(bytes,128*1024*1024)).toEqual({channels:2,sourceFrames:11520,sampleRate:48000,minFrames:11520,maxFrames:11520});expect(bytes).toEqual(before);
 expect(()=>inspectFlac(bytes,11520*2*4-1)).toThrow(/budget/);
});
it('counts frames when the FLAC sample total is unknown', () => {
 const input = flacWithoutSampleTotal(bytes), before = input.slice();
 expect(inspectFlac(input, 11520 * 2 * 4)).toEqual(inspectFlac(bytes, 11520 * 2 * 4));
 expect(input).toEqual(before);
 expect(() => inspectFlac(input, 11520 * 2 * 4 - 1)).toThrow(/budget/);

 const noise = flacWithoutSampleTotal(readFileSync(new URL('./fixtures/import-noise.flac', import.meta.url)));
 expect(inspectFlac(noise, 1440 * 4)).toMatchObject({sourceFrames: 1323, sampleRate: 44100, maxFrames: 1440});
 expect(() => inspectFlac(noise, 1440 * 4 - 1)).toThrow(/budget/);
 expect(() => inspectFlac(input.subarray(0, input.length - 1), 11520 * 2 * 4)).toThrow(/FLAC/);
 const headerOnly = input.slice(0, 42);
 headerOnly[4] |= 0x80; // STREAMINFO is the last metadata block.
 expect(() => inspectFlac(headerOnly, 11520 * 2 * 4)).toThrow(/FLAC/);
 input[input.length - 1] ^= 1;
 expect(() => inspectFlac(input, 11520 * 2 * 4)).toThrow(/FLAC/);
});

it('rejects false sample totals, damaged frame data, truncations and trailing bytes',()=>{
 for(const count of [1,11519,11521,0xfffffffff]){const copy=bytes.slice(),view=new DataView(copy.buffer),packed=view.getBigUint64(18);view.setBigUint64(18,(packed&~0xfffffffffn)|BigInt(count));expect(()=>inspectFlac(copy,128*1024*1024)).toThrow();}
 for(let at=0;at<bytes.length;at+=Math.max(1,Math.floor(bytes.length/100)))expect(()=>inspectFlac(bytes.slice(0,at),128*1024*1024)).toThrow();
 const bad=bytes.slice();bad[bad.length-3]^=1;expect(()=>inspectFlac(bad,128*1024*1024)).toThrow();
 const extra=new Uint8Array(bytes.length+1);extra.set(bytes);expect(()=>inspectFlac(extra,128*1024*1024)).toThrow();
});
