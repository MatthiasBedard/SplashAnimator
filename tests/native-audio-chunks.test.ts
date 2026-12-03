import {expect,it,vi} from 'vitest';
import type {invoke} from '@tauri-apps/api/core';
import {INLINE_WAV_BYTES,readNativeAudioChunks,writeNativeAudioChunks} from '../apps/editor/src/native-audio-chunks';

const owner = {project:'Audio.spl',path:'assets/audio/sound.wav'};

it('publishes a large WAV after writing its short final chunk', async () => {
  const bytes = new Uint8Array(INLINE_WAV_BYTES+64);
  bytes[INLINE_WAV_BYTES] = 17;
  const lastChunks: [number,number,number][] = [];
  const call = vi.fn(async (command: string, payload: ArrayBuffer) => {
    if (command !== 'project_audio_write_chunk') return;
    const view = new DataView(payload);
    lastChunks.push([view.getUint32(16,true),view.byteLength-20,view.getUint8(20)]);
  });
  await writeNativeAudioChunks(call as unknown as typeof invoke,owner,bytes);
  expect(lastChunks).toHaveLength(5);
  expect(lastChunks.at(-1)).toEqual([INLINE_WAV_BYTES,64,17]);
  expect(call.mock.calls.at(-1)?.[0]).toBe('project_audio_finish_upload');
});

it('discards a staged large WAV after cancellation between chunks', async () => {
  const controller = new AbortController();
  const bytes = new Uint8Array(INLINE_WAV_BYTES+64);
  const call = vi.fn(async (command: string) => {
    if (command === 'project_audio_write_chunk') controller.abort(Error('Cancelled during upload.'));
  });
  await expect(writeNativeAudioChunks(call as unknown as typeof invoke,owner,bytes,controller.signal))
    .rejects.toThrow('Cancelled during upload.');
  expect(call.mock.calls.map(([command]) => command)).toEqual([
    'project_audio_begin_upload','project_audio_write_chunk','project_audio_abort_upload',
  ]);
});

it('rejects a stored WAV that changes between successive native reads', async () => {
  const bytes = new Uint8Array(20+8*1024*1024);
  const view = new DataView(bytes.buffer);
  view.setUint32(0,INLINE_WAV_BYTES+64,true);
  const changed = bytes.slice();
  changed[4] = 1;
  const call = vi.fn().mockResolvedValueOnce(bytes.buffer).mockResolvedValueOnce(changed.buffer);
  await expect(readNativeAudioChunks(call as typeof invoke,owner)).rejects.toThrow('Audio asset changed during reading.');
  expect(call.mock.calls).toEqual([
    ['project_audio_read_chunk',{owner,offset:0}],
    ['project_audio_read_chunk',{owner,offset:8*1024*1024}],
  ]);
});
