import { MAX_AUDIO_FILE_BYTES } from '../../../packages/document/src/audio-limits';
import type { AudioAssetStore, DirectoryStore } from '../../../packages/document/src/storage';

const prefix = 'draft-audio:';
const wavPath = /^assets\/audio\/([a-f0-9-]{36}\.wav)$/i;

export function draftAudioLocation(projectId: string) {
  return prefix + projectId;
}

export function isDraftAudioLocation(location: string) {
  return location.startsWith(prefix);
}

export function draftAudioAvailable() {
  return typeof navigator.storage?.getDirectory === 'function' && !!navigator.locks;
}

async function projectDirectory(location: string, create = false) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(location));
  const name = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
  const root = await navigator.storage.getDirectory();
  const drafts = await root.getDirectoryHandle('splash-draft-audio', { create });
  return { drafts, name, directory: await drafts.getDirectoryHandle(name, { create }) };
}

async function existingProjectDirectory(location: string) {
  try {
    return await projectDirectory(location);
  } catch (cause) {
    if (!(cause instanceof DOMException && cause.name === 'NotFoundError')) throw cause;
  }
}

function fileName(path: string) {
  const match = wavPath.exec(path);
  if (!match) throw Error('Invalid temporary WAV asset path.');
  return match[1];
}

async function readAudio(handle: FileSystemFileHandle, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const file = await handle.getFile();
  if (file.size < 12 || file.size > MAX_AUDIO_FILE_BYTES) throw Error('Temporary WAV exceeds audio byte limits.');
  const contents = new Uint8Array(await file.arrayBuffer());
  signal?.throwIfAborted();
  return contents;
}

export function temporaryAudioDirectory(location: string): AudioAssetStore {
  return {
    async readAudio(path, signal) {
      const name = fileName(path);
      signal?.throwIfAborted();
      const { directory } = await projectDirectory(location);
      return readAudio(await directory.getFileHandle(name), signal);
    },
    async writeNewAudio(path, bytes, signal) {
      const name = fileName(path);
      if (bytes.byteLength < 12 || bytes.byteLength > MAX_AUDIO_FILE_BYTES)
        throw Error('Temporary WAV exceeds audio byte limits.');
      await navigator.locks.request(location, async () => {
        signal?.throwIfAborted();
        const { directory } = await projectDirectory(location, true);
        try {
          await directory.getFileHandle(name);
          throw Error('Temporary WAV already exists.');
        } catch (cause) {
          if (!(cause instanceof DOMException && cause.name === 'NotFoundError')) throw cause;
        }
        try {
          const handle = await directory.getFileHandle(name, { create: true });
          const writer = await handle.createWritable();
          try {
            await writer.write(new Uint8Array(bytes));
            signal?.throwIfAborted();
            await writer.close();
          } catch (cause) {
            await writer.abort().catch(() => {});
            throw cause;
          }
          signal?.throwIfAborted();
        } catch (cause) {
          await directory.removeEntry(name).catch(() => {});
          throw cause;
        }
      });
    },
  };
}

export async function hasTemporaryAudio(location: string) {
  return !!(draftAudioAvailable() && await existingProjectDirectory(location));
}

/** Copy drafts and publish the manifest under the same lock. Keep drafts on failure. */
export async function publishTemporaryAudio<T>(
  location: string, destination: AudioAssetStore, projectFiles: DirectoryStore,
  requiredPaths: readonly string[], checkSource: () => void, publish: () => Promise<T>,
) {
  if (!draftAudioAvailable()) {
    if (requiredPaths.length) throw Error('Temporary audio storage is unavailable.');
    return publish();
  }
  return navigator.locks.request(location, async () => {
    const source = await existingProjectDirectory(location);
    if (!source) {
      if (requiredPaths.length) throw Error('Temporary audio is missing. Reimport the affected sounds before saving.');
      return publish();
    }
    const required = new Set(requiredPaths.map(fileName));
    const files = source.directory as FileSystemDirectoryHandle & AsyncIterable<[string, FileSystemHandle]>;
    // Copy files retained by Undo and Redo as well as the current project assets.
    for await (const [name, handle] of files) {
      const path = `assets/audio/${name}`;
      if (handle.kind !== 'file' || !wavPath.test(path)) continue;
      checkSource();
      const bytes = await readAudio(handle as FileSystemFileHandle);
      if (await projectFiles.exists(path)) {
        const existing = await destination.readAudio(path);
        if (existing.length !== bytes.length || existing.some((byte, index) => byte !== bytes[index]))
          throw Error('Audio asset conflict. The original file was preserved.');
      } else {
        await destination.writeNewAudio(path, bytes);
      }
      required.delete(name);
    }
    if (required.size) throw Error('Temporary audio is missing. Reimport the affected sounds before saving.');
    checkSource();
    return publish();
  });
}

export async function discardTemporaryAudio(location: string) {
  if (!draftAudioAvailable()) return;
  await navigator.locks.request(location, async () => {
    const source = await existingProjectDirectory(location);
    if (source) await source.drafts.removeEntry(source.name, { recursive: true });
  });
}
