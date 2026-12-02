import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { isOggFlac, prepareOggFlac } from '../packages/audio/src/ogg-flac';
import { withOggSerial } from './ogg-link-fixture';

const audio = new Uint8Array(readFileSync(new URL('./fixtures/import-tone-ogg-flac.oga', import.meta.url)));
const maximum = 11520 * 2 * 4;

function pageStartAfter(bytes: Uint8Array, start: number) {
  const laces = bytes.subarray(start + 27, start + 27 + bytes[start + 26]);
  return start + 27 + laces.length + laces.reduce((sum, size) => sum + size, 0);
}

function checksum(page: Uint8Array) {
  const header = new DataView(page.buffer, page.byteOffset, page.byteLength);
  header.setUint32(22, 0, true);
  let crc = 0;
  for (const byte of page) {
    crc ^= byte << 24;
    for (let bit = 0; bit < 8; bit++)
      crc = (crc << 1) ^ ((crc >>> 31) * 0x04c11db7);
  }
  header.setUint32(22, crc, true);
}

it('recognizes Ogg FLAC and extracts the original bounded FLAC frames', () => {
  const before = audio.slice();
  expect(isOggFlac(audio)).toBe(true);
  expect(isOggFlac(new Uint8Array(readFileSync(new URL('./fixtures/import-tone.ogg', import.meta.url))))).toBe(false);
  const { buffer, admission } = prepareOggFlac(audio, maximum);
  expect(new TextDecoder().decode(buffer.slice(0, 4))).toBe('fLaC');
  expect(buffer.byteLength).toBeLessThan(audio.byteLength);
  expect(admission).toEqual({ channels: 2, sourceFrames: 11520, sampleRate: 48000, minFrames: 11520, maxFrames: 11520 });
  expect(audio).toEqual(before);
  expect(() => prepareOggFlac(audio, maximum - 1)).toThrow(/budget/);
});

it('counts audio samples and metadata packets when both totals are omitted', () => {
  const copy = audio.slice();
  const view = new DataView(copy.buffer);
  view.setUint16(35, 0);
  view.setBigUint64(55, view.getBigUint64(55) & ~0xfffffffffn);
  checksum(copy.subarray(0, pageStartAfter(copy, 0)));
  expect(prepareOggFlac(copy, maximum).admission).toEqual(prepareOggFlac(audio, maximum).admission);
});

it('rejects damaged, truncated and repeated-serial Ogg FLAC pages', () => {
  const corrupted = audio.slice();
  corrupted[corrupted.length - 1] ^= 1;
  expect(() => prepareOggFlac(corrupted, maximum)).toThrow(/Ogg FLAC/);
  for (const length of [78, 79, 106, audio.length - 1])
    expect(() => prepareOggFlac(audio.subarray(0, length), maximum)).toThrow(/Ogg FLAC/);
  const chained = new Uint8Array(audio.length * 2);
  chained.set(audio);
  chained.set(audio, audio.length);
  expect(() => prepareOggFlac(chained, maximum * 2)).toThrow(/Ogg FLAC/);
});

it('extracts both FLAC links and accounts for their combined PCM budget', () => {
  const nextSerial = (new DataView(audio.buffer).getUint32(14, true) + 1) >>> 0;
  const chained = Buffer.concat([audio, withOggSerial(audio, nextSerial)]);
  const single = new Uint8Array(prepareOggFlac(audio, maximum).buffer);
  const result = prepareOggFlac(chained, maximum * 2);
  expect(new Uint8Array(result.buffer)).toEqual(Uint8Array.from([...single, ...single]));
  expect(result.admission).toEqual({
    channels: 2, minFrames: 23040, maxFrames: 23040,
    oggLinks: [
      { end: single.length, channels: 2, minFrames: 11520, maxFrames: 11520 },
      { end: single.length * 2, channels: 2, minFrames: 11520, maxFrames: 11520 },
    ],
  });
  expect(() => prepareOggFlac(chained, maximum * 2 - 1)).toThrow(/budget/);
  const damaged = Uint8Array.from(chained);
  damaged[damaged.length - 1] ^= 1;
  expect(() => prepareOggFlac(damaged, maximum * 2)).toThrow(/Ogg FLAC/);
});

it('admits mono followed by stereo FLAC and counts the whole output as stereo', () => {
  const mono = Uint8Array.from(readFileSync(new URL('./fixtures/import-mono.oga', import.meta.url)));
  const chained = Buffer.concat([withOggSerial(mono, 1), withOggSerial(audio, 2)]);
  const mixedBudget = (7200 + 11520) * 8;
  expect(prepareOggFlac(chained, mixedBudget).admission).toMatchObject({
    channels: 2, minFrames: 18720, maxFrames: 18720,
    oggLinks: [{ channels: 1, maxFrames: 7200 }, { channels: 2, maxFrames: 11520 }],
  });
  expect(() => prepareOggFlac(chained, mixedBudget - 1)).toThrow(/budget/);
});

it('accepts a packet continued across pages and verifies its final sample position', () => {
  const audioPageStart = pageStartAfter(audio, pageStartAfter(audio, 0));
  const audioPage = audio.subarray(audioPageStart);
  expect(audioPage[27]).toBe(255);
  const laces = audioPage.subarray(27, 27 + audioPage[26]);
  const data = audioPage.subarray(27 + laces.length);
  const first = new Uint8Array(28 + 255);
  first.set(audioPage.subarray(0, 28));
  first[5] = 0;
  first[26] = 1;
  first.set(data.subarray(0, 255), 28);
  new DataView(first.buffer).setBigInt64(6, -1n, true);
  checksum(first);

  const second = new Uint8Array(27 + laces.length - 1 + data.length - 255);
  second.set(audioPage.subarray(0, 27));
  second[5] = 5; // Continuation and end of stream.
  second[26] = laces.length - 1;
  second.set(laces.subarray(1), 27);
  second.set(data.subarray(255), 27 + second[26]);
  const header = new DataView(second.buffer);
  header.setUint32(18, header.getUint32(18, true) + 1, true);
  checksum(second);
  const segmented = new Uint8Array(audioPageStart + first.length + second.length);
  segmented.set(audio.subarray(0, audioPageStart));
  segmented.set(first, audioPageStart);
  segmented.set(second, audioPageStart + first.length);
  expect(prepareOggFlac(segmented, maximum)).toEqual(prepareOggFlac(audio, maximum));

  header.setBigInt64(6, 11519n, true);
  checksum(second);
  segmented.set(second, audioPageStart + first.length);
  expect(() => prepareOggFlac(segmented, maximum)).toThrow(/Ogg FLAC/);
});
