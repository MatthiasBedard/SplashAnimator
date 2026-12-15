import { MAX_AUDIO_FILE_BYTES } from '../../../packages/document/src/audio-limits';
import type { DirectoryStore, AudioAssetStore, CommitReceipt } from '../../../packages/document/src/storage';
import { isDraftAudioLocation, temporaryAudioDirectory } from './draft-audio-storage';
import {chunkedReadRequired,INLINE_WAV_BYTES,readNativeAudioChunks,writeNativeAudioChunks} from './native-audio-chunks';
const native = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
export const android = native && import.meta.env.TAURI_ENV_PLATFORM === 'android';
export const desktop = native && !android;
export async function request<T>(op: string, args: Record<string, unknown> = {}): Promise<T> {
  if (native) {
    const { invoke } = await import('@tauri-apps/api/core');
    if (op === 'cleanup') return invoke<T>('project_cleanup', args);
    return invoke<T>('project_operation', { request: { op, ...args } });
  }
  const response = await fetch('/api/projects', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ op, ...args }),
  });
  const data = (await response.json()) as { result: T; error?: string };
  if (data.error) throw new Error(data.error);
  return data.result;
}
export function directory(project: string): DirectoryStore {
  return {
    read: (path) => request('read', { project, path }),
    exists: (path) => request('exists', { project, path }),
    writeNew: (path, content) => request('write', { project, path, content }),
    location: project,
    // Image files travel as base64 text through the same bridge as the project's JSON.
    async readBytes(path) {
      const text = atob(await request<string>('readBytes', { project, path }));
      return Uint8Array.from(text, (c) => c.charCodeAt(0));
    },
    async writeNewBytes(path, bytes) {
      let text = '';
      for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      await request('writeBytes', { project, path, content: btoa(text) });
    },
    async commit(path, content, expected) {
      const args = { project, path, content, expected };
      if (native) return request<CommitReceipt>('commit', args);
      await request('commit', args);
    },
  };
}

const maxNativeAudioOutputBytes = 64 * 1024 * 1024;

export async function saveNativeAudioFile(format: 'wav' | 'opus', bytes: Uint8Array) {
  if (bytes.byteLength < 12 || bytes.byteLength > maxNativeAudioOutputBytes)
    throw Error('Audio output exceeds byte limits.');
  const payload = new Uint8Array(bytes.byteLength + 1);
  payload[0] = format === 'wav' ? 0 : 1;
  payload.set(bytes, 1);
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<string | null>('export_audio_file', payload.buffer);
}
const pendingNativeAudioTransfers: (() => void)[] = [];
let nativeAudioTransferActive = false;

function startNativeAudioTransfer() {
  if (nativeAudioTransferActive) return;
  const start = pendingNativeAudioTransfers.shift();
  if (!start) return;
  nativeAudioTransferActive = true;
  start();
}

function queueNativeAudioTransfer<T>(signal: AbortSignal | undefined, transfer: () => Promise<T>): Promise<T> {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const cancel = () => {
      const index = pendingNativeAudioTransfers.indexOf(run);
      if (index === -1) return;
      pendingNativeAudioTransfers.splice(index, 1);
      reject(signal?.reason);
    };
    const run = async () => {
      signal?.removeEventListener('abort', cancel);
      try {
        signal?.throwIfAborted();
        resolve(await transfer());
      } catch (error) {
        reject(error);
      } finally {
        // The native command retains its transfer slot until it settles, even after cancellation.
        nativeAudioTransferActive = false;
        startNativeAudioTransfer();
      }
    };
    signal?.addEventListener('abort', cancel, { once: true });
    pendingNativeAudioTransfers.push(run);
    startNativeAudioTransfer();
  });
}

function nativeAudioDirectory(project: string): AudioAssetStore {
  return {
    async readAudio(path, signal) {
      return queueNativeAudioTransfer(signal, async () => {
        const { invoke } = await import('@tauri-apps/api/core');
        signal?.throwIfAborted();
        const owner = {project,path};
        let data: ArrayBuffer;
        try {
          data = await invoke<ArrayBuffer>('project_audio_read',{owner});
        } catch (cause) {
          if ((cause instanceof Error ? cause.message : String(cause)) !== chunkedReadRequired) throw cause;
          return readNativeAudioChunks(invoke,owner,signal);
        }
        signal?.throwIfAborted();
        if (!(data instanceof ArrayBuffer) || data.byteLength < 12 || data.byteLength > MAX_AUDIO_FILE_BYTES)
          throw Error('Audio asset response is missing or exceeds byte limits.');
        return new Uint8Array(data);
      });
    },
    async writeNewAudio(path, bytes, signal) {
      signal?.throwIfAborted();
      if (bytes.byteLength < 12 || bytes.byteLength > MAX_AUDIO_FILE_BYTES)
        throw Error('Audio upload exceeds byte limits.');
      const owner = {project,path};
      if (bytes.byteLength > INLINE_WAV_BYTES) {
        const snapshot = bytes.slice();
        return queueNativeAudioTransfer(signal, async () => {
          const {invoke} = await import('@tauri-apps/api/core');
          await writeNativeAudioChunks(invoke,owner,snapshot,signal);
        });
      }
      const encodedOwner = new TextEncoder().encode(JSON.stringify(owner));
      const payload = new Uint8Array(4 + encodedOwner.byteLength + bytes.byteLength);
      new DataView(payload.buffer).setUint32(0,encodedOwner.byteLength,true);
      payload.set(encodedOwner,4);
      payload.set(bytes,4+encodedOwner.byteLength);
      await queueNativeAudioTransfer(signal, async () => {
        const { invoke } = await import('@tauri-apps/api/core');
        signal?.throwIfAborted();
        await invoke('project_audio_write', payload.buffer);
        signal?.throwIfAborted();
      });
    },
  };
}

type RemoteAudioReader = (doc: string, path: string, signal?: AbortSignal) => Promise<Uint8Array>;
let remoteAudio: RemoteAudioReader | undefined;
/** Web Server browsers read a project's audio from the PC that shares it. */
export function setRemoteAudio(reader: RemoteAudioReader | undefined) { remoteAudio = reader; }

export function audioDirectory(project:string):AudioAssetStore{
 if(isDraftAudioLocation(project))return temporaryAudioDirectory(project);
 if(project.startsWith('remote:')){
  const doc=project.slice('remote:'.length);
  return {
   readAudio:(path,signal)=>remoteAudio?remoteAudio(doc,path,signal):Promise.reject(Error('The PC is not connected.')),
   writeNewAudio:()=>Promise.reject(Error('Import audio on the PC; it then appears here.')),
  };
 }
 if(native)return nativeAudioDirectory(project);
 return {async readAudio(path,signal){
  signal?.throwIfAborted();
  const response=await fetch('/api/audio-assets',{method:'POST',headers:{'Content-Type':'application/octet-stream','X-Splash-Project':project,'X-Splash-Path':path,'X-Splash-Operation':'read'},body:'',signal});
  const length=response.headers.get('Content-Length'),size=Number(length);
  if(!response.ok||response.headers.get('Content-Type')!=='audio/wav'||!length||!/^\d+$/.test(length)||!Number.isSafeInteger(size)||size<12||size>MAX_AUDIO_FILE_BYTES){await response.body?.cancel();throw new Error('Audio asset response is missing or exceeds byte limits.');}
  if(!response.body)throw new Error('Audio asset response has no body.');
  const reader=response.body.getReader(),bytes=new Uint8Array(size);let offset=0;
  try{
   while(true){signal?.throwIfAborted();const {value,done}=await reader.read();signal?.throwIfAborted();if(done)break;if(offset+value.byteLength>size)throw new Error('Audio asset response length changed.');bytes.set(value,offset);offset+=value.byteLength;}
   if(offset!==size)throw new Error('Audio asset response length changed.');return bytes;
  }finally{try{await reader.cancel();}finally{reader.releaseLock();}}
 },async writeNewAudio(path,bytes,signal){
  signal?.throwIfAborted();
  if(bytes.byteLength<12||bytes.byteLength>MAX_AUDIO_FILE_BYTES)throw new Error('Audio upload exceeds byte limits.');
  const payload=new Blob([new Uint8Array(bytes)],{type:'application/octet-stream'});
  const response=await fetch('/api/audio-assets',{method:'POST',headers:{'Content-Type':'application/octet-stream','X-Splash-Project':project,'X-Splash-Path':path},body:payload,signal});
  const result=await response.json() as {result?:boolean;error?:string};
  if(!response.ok||result.result!==true)throw new Error(result.error??'Audio upload failed.');
  signal?.throwIfAborted();
 }};
}
