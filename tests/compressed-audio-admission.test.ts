import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { inspectCompressedAudio } from '../packages/audio/src/compressed-audio-admission';
import { audioImportFormat } from '../packages/audio/src/import-formats';
import { withOggSerial } from './ogg-link-fixture';

const budget = 128 * 1024 * 1024;
const mp3 = Uint8Array.from(readFileSync(new URL('./fixtures/import-tone.mp3', import.meta.url)));
const opus = Uint8Array.from(readFileSync(new URL('./fixtures/import-tone.opus', import.meta.url)));
const vorbis = Uint8Array.from(readFileSync(new URL('./fixtures/import-tone.ogg', import.meta.url)));

describe('compressed audio admission', () => {
  it('routes extensions without treating arbitrary Ogg data as Opus', () => {
    expect(['test.WAV', 'test.MP3', 'test.Opus', 'test.ogg', 'test.oga', 'test.png'].map(audioImportFormat))
      .toEqual(['wav', 'mp3', 'opus', 'ogg', 'ogg', undefined]);
    const wrongCodec = opus.slice();
    wrongCodec[28] = 0;
    expect(() => inspectCompressedAudio(wrongCodec, 'opus', budget)).toThrow(/Opus audio/);
  });
  it('bounds variable bitrate MP3 and rejects truncated or mismatched files', () => {
    const result = inspectCompressedAudio(mp3, 'mp3', budget);
    expect(result.channels).toBe(1);
    expect(result.maxFrames).toBeGreaterThan(11520);
    expect(() => inspectCompressedAudio(mp3, 'mp3', result.maxFrames * 4 - 1)).toThrow(/budget/);
    expect(() => inspectCompressedAudio(mp3.subarray(0, mp3.length - 1), 'mp3', budget)).toThrow(/Truncated/);
    expect(() => inspectCompressedAudio(opus, 'mp3', budget)).toThrow(/MP3/);
  });
  it('admits exact Opus granule timing and rejects truncated streams and repeated serials', () => {
    expect(inspectCompressedAudio(opus, 'opus', budget)).toEqual({ channels: 2, maxFrames: 11520, exactFrames: 11520 });
    expect(() => inspectCompressedAudio(opus, 'opus', 11520 * 8 - 1)).toThrow(/budget/);
    expect(() => inspectCompressedAudio(opus.subarray(0, opus.length - 1), 'opus', budget)).toThrow(/Truncated/);
    const chained = new Uint8Array(opus.length * 2);
    chained.set(opus); chained.set(opus, opus.length);
    expect(() => inspectCompressedAudio(chained, 'opus', budget)).toThrow(/Ogg Opus/);
    expect(() => inspectCompressedAudio(mp3, 'opus', budget)).toThrow(/Ogg Opus/);
  });
  it('admits distinct sequential Opus links and applies the PCM budget to the whole chain', () => {
    const chained = new Uint8Array(opus.length * 2);
    const serial = new DataView(opus.buffer).getUint32(14, true);
    chained.set(opus);
    chained.set(withOggSerial(opus, (serial + 1) >>> 0), opus.length);
    for (const format of ['opus', 'ogg'] as const)
      expect(inspectCompressedAudio(chained, format, budget)).toEqual({
        channels: 2, maxFrames: 23040, exactFrames: 23040,
        oggLinks: [
          { end: opus.length, channels: 2, minFrames: 11520, maxFrames: 11520 },
          { end: chained.length, channels: 2, minFrames: 11520, maxFrames: 11520 },
        ],
      });
    expect(() => inspectCompressedAudio(chained, 'opus', 23040 * 8 - 1)).toThrow(/budget/);
    expect(() => inspectCompressedAudio(chained.subarray(0, chained.length - 1), 'opus', budget)).toThrow(/Truncated/);
    const tooMany = Buffer.concat(Array.from({ length: 65 }, (_, index) => withOggSerial(opus, index)));
    expect(() => inspectCompressedAudio(tooMany, 'opus', budget)).toThrow(/link count/);
  });
  it('admits Vorbis links with separate priming bounds and rejects a mixed-codec chain', () => {
    const serial = new DataView(vorbis.buffer).getUint32(14, true);
    const nextSerial = (serial + 1) >>> 0;
    const chained = Buffer.concat([vorbis, withOggSerial(vorbis, nextSerial)]);
    expect(inspectCompressedAudio(chained, 'ogg', budget)).toEqual({
      channels: 2, minFrames: 20992, maxFrames: 23040,
      oggLinks: [
        { end: vorbis.length, channels: 2, minFrames: 10496, maxFrames: 11520 },
        { end: chained.length, channels: 2, minFrames: 10496, maxFrames: 11520 },
      ],
    });
    expect(() => inspectCompressedAudio(chained.subarray(0, -1), 'ogg', budget)).toThrow(/Truncated/);
    expect(() => inspectCompressedAudio(chained, 'ogg', 23040 * 8 - 1)).toThrow(/budget/);
    expect(() => inspectCompressedAudio(Buffer.concat([vorbis, withOggSerial(opus, nextSerial)]), 'ogg', budget))
      .toThrow(/Vorbis headers/);
  });
  it.each([['opus', opus], ['ogg', vorbis]] as const)('admits mixed mono and stereo %s with a full stereo PCM budget', (format, stereo) => {
    const mono = Uint8Array.from(readFileSync(new URL(`./fixtures/import-mono.${format}`, import.meta.url)));
    const expected = inspectCompressedAudio(mono, format, budget).maxFrames + 11520;
    const chains = [
      Buffer.concat([withOggSerial(mono, 1), withOggSerial(stereo, 2)]),
      Buffer.concat([withOggSerial(stereo, 1), withOggSerial(mono, 2)]),
    ];
    for (const [index, chain] of chains.entries()) {
      const layouts = index === 0 ? [1, 2] : [2, 1];
      expect(inspectCompressedAudio(chain, format, budget)).toMatchObject({
        channels: 2, maxFrames: expected, oggLinks: layouts.map(channels => ({ channels })),
      });
      expect(() => inspectCompressedAudio(chain, format, expected * 8 - 1)).toThrow(/budget/);
    }
  });
  it('admits Vorbis separately from Opus and bounds synthesis before trusting granules',()=>{
    expect(()=>inspectCompressedAudio(vorbis,'opus',budget)).toThrow(/Opus audio/);
    expect(inspectCompressedAudio(vorbis,'ogg',budget)).toEqual({channels:2,maxFrames:11520,minFrames:10496});
    expect(inspectCompressedAudio(opus,'ogg',budget)).toEqual(inspectCompressedAudio(opus,'opus',budget));
    expect(()=>inspectCompressedAudio(vorbis,'ogg',11520*8-1)).toThrow(/budget/);
    expect(()=>inspectCompressedAudio(vorbis.subarray(0,vorbis.length-1),'ogg',budget)).toThrow(/Truncated/);
    const chained=new Uint8Array(vorbis.length*2);chained.set(vorbis);chained.set(vorbis,vorbis.length);expect(()=>inspectCompressedAudio(chained,'ogg',budget)).toThrow(/stream/);
    for(const mutate of [(v:DataView)=>v.setUint8(39,3),(v:DataView)=>v.setUint32(40,0,true),(v:DataView)=>v.setUint8(56,0xee),(v:DataView)=>v.setUint8(57,0),(v:DataView)=>v.setUint32(18,1,true)]){
      const broken=vorbis.slice();mutate(new DataView(broken.buffer));expect(()=>inspectCompressedAudio(broken,'ogg',budget)).toThrow();
    }
    const forged=vorbis.slice();let last=0;for(let at=0;at<forged.length;){last=at;const count=forged[at+26];at+=27+count+forged.subarray(at+27,at+27+count).reduce((n,v)=>n+v,0);}
    new DataView(forged.buffer).setBigInt64(last+6,999999999n,true);expect(()=>inspectCompressedAudio(forged,'ogg',budget)).toThrow(/sample positions/);
  });
});
