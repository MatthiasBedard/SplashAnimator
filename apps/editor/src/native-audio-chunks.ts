import type {invoke} from '@tauri-apps/api/core';
import {MAX_AUDIO_FILE_BYTES} from '../../../packages/document/src/audio-limits';

type Invoke = typeof invoke;
type AudioOwner = {project: string; path: string};

// Match the bounded WebView transfers in audio_storage.rs.
export const INLINE_WAV_BYTES = 32 * 1024 * 1024;
const chunkBytes = 8 * 1024 * 1024;
const headerBytes = 20;
export const chunkedReadRequired = 'Project WAV requires chunked transfer.';

export async function readNativeAudioChunks(invoke: Invoke, owner: AudioOwner, signal?: AbortSignal) {
  const read = async (offset: number) => {
    signal?.throwIfAborted();
    const response = await invoke<ArrayBuffer>('project_audio_read_chunk',{owner,offset});
    signal?.throwIfAborted();
    if (!(response instanceof ArrayBuffer) || response.byteLength <= headerBytes)
      throw Error('Invalid WAV chunk response.');
    return new Uint8Array(response);
  };
  const first = await read(0);
  const length = new DataView(first.buffer).getUint32(0,true);
  if (length <= INLINE_WAV_BYTES || length > MAX_AUDIO_FILE_BYTES) throw Error('Invalid WAV transfer size.');
  const result = new Uint8Array(length);
  const header = first.subarray(0,headerBytes);
  for (let offset = 0; offset < result.length; offset += chunkBytes) {
    const chunk = offset === 0 ? first : await read(offset);
    if (header.some((byte,index) => byte !== chunk[index]) ||
        chunk.length !== headerBytes + Math.min(chunkBytes,result.length - offset))
      throw Error('Audio asset changed during reading.');
    result.set(chunk.subarray(headerBytes),offset);
  }
  return result;
}

export async function writeNativeAudioChunks(invoke: Invoke, owner: AudioOwner, bytes: Uint8Array, signal?: AbortSignal) {
  const upload = crypto.randomUUID();
  const hex = upload.replaceAll('-','');
  const id = Uint8Array.from({length:16},(_,index) => Number.parseInt(hex.slice(index*2,index*2+2),16));
  const payload = new Uint8Array(headerBytes + chunkBytes);
  payload.set(id);
  const view = new DataView(payload.buffer);
  let complete = false;
  try {
    signal?.throwIfAborted();
    await invoke('project_audio_begin_upload',{owner,upload,size:bytes.length});
    for (let offset = 0; offset < bytes.length; offset += chunkBytes) {
      signal?.throwIfAborted();
      const chunk = bytes.subarray(offset,offset+chunkBytes);
      view.setUint32(16,offset,true);
      payload.set(chunk,headerBytes);
      await invoke('project_audio_write_chunk',chunk.length === chunkBytes ? payload.buffer : payload.buffer.slice(0,headerBytes+chunk.length));
    }
    signal?.throwIfAborted();
    await invoke('project_audio_finish_upload',{upload});
    complete = true;
    signal?.throwIfAborted();
  } finally {
    if (!complete) await invoke('project_audio_abort_upload',{upload}).catch(() => {});
  }
}
