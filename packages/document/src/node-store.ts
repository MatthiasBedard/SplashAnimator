import { MAX_AUDIO_FILE_BYTES } from './audio-limits';
import { promises as fs } from 'node:fs';
import { isScriptPath } from './script-path';
import path from 'node:path';
import { id, safePath } from './index';
import type { DirectoryStore, AudioAssetStore } from './storage';
/** The largest image file a project folder accepts. */
export const MAX_IMAGE_ASSET_BYTES = 256 * 1024 * 1024;
export class NodeDirectoryStore implements DirectoryStore, AudioAssetStore {
  constructor(readonly root: string) {
    if (!root.endsWith('.spl')) throw new Error('Project must be a .spl directory');
  }
  async resolve(relative: string): Promise<string> {
    safePath(relative);
    const root = path.resolve(this.root);
    // Reject symlinks/reparse points at every existing component, including root ancestors.
    const parsed = path.parse(root);
    let current = parsed.root;
    for (const part of [
      ...root.slice(parsed.root.length).split(path.sep),
      ...relative.split('/'),
    ]) {
      current = path.join(current, part);
      try {
        if ((await fs.lstat(current)).isSymbolicLink())
          throw new Error('Symbolic links are not allowed in projects');
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
      }
    }
    return path.join(root, relative);
  }
  async read(relative: string) {
    const file = await this.resolve(relative);
    if ((await fs.stat(file)).size > 32 * 1024 * 1024)
      throw new Error('Project JSON exceeds 32 MiB limit');
    return fs.readFile(file, 'utf8');
  }
  async exists(relative: string) {
    try {
      await fs.access(await this.resolve(relative));
      return true;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false;
      throw e;
    }
  }
  async writeNew(relative: string, content: string) {
    const file = await this.resolve(relative);
    await fs.mkdir(path.dirname(file), { recursive: true });
    const handle = await fs.open(file, 'wx');
    try {
      await handle.writeFile(content, 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
  }
  private imagePath(relative: string) {
    safePath(relative);
    if (!/^assets\/bitmaps\/[A-Za-z0-9_-]+\.(png|jpg|webp)$/.test(relative)) throw new Error('Invalid image asset path');
  }
  async readBytes(relative: string) {
    this.imagePath(relative);
    const file = await this.resolve(relative);
    if ((await fs.stat(file)).size > MAX_IMAGE_ASSET_BYTES) throw new Error('Image exceeds the size limit');
    return new Uint8Array(await fs.readFile(file));
  }
  async writeNewBytes(relative: string, bytes: Uint8Array) {
    this.imagePath(relative);
    if (bytes.byteLength > MAX_IMAGE_ASSET_BYTES) throw new Error('Image exceeds the size limit');
    const file = await this.resolve(relative);
    await fs.mkdir(path.dirname(file), { recursive: true });
    const handle = await fs.open(file, 'wx');
    try {
      await handle.writeFile(bytes);
      await handle.sync();
    } finally {
      await handle.close();
    }
  }
  private audioPath(relative:string){
    safePath(relative);
    if(!relative.startsWith('assets/audio/')||!relative.endsWith('.wav'))throw new Error('Invalid audio asset path');
  }
  async readAudio(relative:string,signal?:AbortSignal):Promise<Uint8Array>{
    this.audioPath(relative);signal?.throwIfAborted();
    const file=await this.resolve(relative),handle=await fs.open(file,'r');
    try{
      const stat=await handle.stat();
      if(!stat.isFile()||stat.size<12||stat.size>MAX_AUDIO_FILE_BYTES)throw new Error('Audio asset exceeds WAV byte limits');
      // One sentinel byte detects growth without an unbounded readFile allocation.
      const bytes=new Uint8Array(stat.size+1);let read=0;
      while(read<bytes.length){signal?.throwIfAborted();const chunk=await handle.read(bytes,read,bytes.length-read,null);if(!chunk.bytesRead)break;read+=chunk.bytesRead;}
      signal?.throwIfAborted();
      if(read!==stat.size)throw new Error('Audio asset size changed while reading');
      return bytes.slice(0,read);
    }finally{await handle.close();}
  }
  async writeNewAudio(relative:string,bytes:Uint8Array,signal?:AbortSignal):Promise<void>{
    this.audioPath(relative);signal?.throwIfAborted();
    const tag=Object.getOwnPropertyDescriptor(Object.getPrototypeOf(Uint8Array.prototype),Symbol.toStringTag)!.get!;
    const length=Object.getOwnPropertyDescriptor(ArrayBuffer.prototype,'byteLength')!.get!;
    if(tag.call(bytes)!=='Uint8Array'||bytes.byteLength<12||bytes.byteLength>MAX_AUDIO_FILE_BYTES)throw new Error('Invalid audio asset bytes');
    try{length.call(bytes.buffer);}catch{throw new Error('Audio asset requires nonshared bytes');}
    const snapshot=new Uint8Array(bytes.length);snapshot.set(bytes);
    const file=await this.resolve(relative);await fs.mkdir(path.dirname(file),{recursive:true});
    const temp=`${file}.${id()}.tmp`;let created=false;
    try{
      signal?.throwIfAborted();const handle=await fs.open(temp,'wx');created=true;
      try{await handle.writeFile(snapshot);await handle.sync();}finally{await handle.close();}
      signal?.throwIfAborted();
      // Atomic no-replace publication on the same filesystem. Never rename over artwork.
      // Cancellation after this boundary cannot revoke the successful write.
      await fs.link(temp,file);
    }finally{if(created)await fs.unlink(temp);}
  }
  async listScripts(includeFolders = false): Promise<string[]> {
    const files: string[] = [], folders = ['scripts'];
    if (!(await this.exists('scripts'))) return files;
    while (folders.length) {
      const folder = folders.pop()!;
      for (const entry of await fs.readdir(await this.resolve(folder), { withFileTypes: true })) {
        const name = folder + '/' + entry.name;
        if (entry.isDirectory() && isScriptPath(name + '/file.ts')) {
          folders.push(name);
          if (includeFolders) files.push(name + '/');
        }
        else if (entry.isFile() && isScriptPath(name)) files.push(name);
      }
    }
    return files.sort();
  }
  async scriptEntry(op: string, relative: string, folder: boolean, destination?: string, expected?: string | null) {
    const valid = (name: string) => name.startsWith('scripts/') && isScriptPath(folder ? name + '/file.ts' : name);
    if (!valid(relative)) throw Error('Invalid script path.');
    const file = await this.resolve(relative);
    if (op === 'mkdir' && folder) {
      await fs.mkdir(file);
      return;
    }
    if (op !== 'rename' && op !== 'delete') throw Error('Unknown script operation.');
    const lock = await fs.open(file + '.lock', 'wx');
    try {
      const stat = await fs.lstat(file);
      if (!(folder ? stat.isDirectory() : stat.isFile())) throw Error('Script entry changed on disk.');
      if (expected != null && (folder || await this.read(relative) !== expected)) throw Error('Script changed on disk. Reopen it before continuing.');
      if (op === 'delete') {
        const trash = await this.resolve('.splash/trash');
        await fs.mkdir(trash, {recursive:true});
        await fs.rename(file, path.join(trash, id() + '-' + path.basename(file)));
        return;
      }
      if (!destination || !valid(destination) || destination.startsWith(relative + '/')) throw Error('Invalid script destination.');
      const to = await this.resolve(destination);
      if (destination !== relative && destination.toLowerCase() === relative.toLowerCase() && await this.exists(destination)) {
        const other = await fs.lstat(to, {bigint:true}), original = await fs.lstat(file, {bigint:true});
        if (other.dev === original.dev && other.ino === original.ino) { await fs.rename(file, to); return; }
      }
      const destinationLock = await fs.open(to + '.lock', 'wx');
      try {
        if (await this.exists(destination)) throw Error('A file or folder already has that name.');
        await fs.rename(file, to);
      } finally { await destinationLock.close(); await fs.unlink(to + '.lock'); }
    } finally { await lock.close(); await fs.unlink(file + '.lock'); }
  }
  async commit(relative: string, content: string, expected: string | null) {
    if (isScriptPath(relative) && Buffer.byteLength(content, 'utf8') > 32 * 1024 * 1024)
      throw new Error('Script exceeds 32 MiB limit');
    if (!isScriptPath(relative) && !['project.json', '.splash/autosaves/latest.json'].includes(relative))
      throw new Error('Invalid commit target');
    const file = await this.resolve(relative);
    await fs.mkdir(path.dirname(file), { recursive: true });
    const lock = await fs.open(`${file}.lock`, 'wx').catch(() => {
      throw new Error(
        'Project is busy or has a stale lock; close other editors before removing the .lock file',
      );
    });
    const temp = `${file}.${id()}.tmp`;
    try {
      const current = (await this.exists(relative)) ? await this.read(relative) : null;
      if (current !== expected)
        throw new Error('Project changed on disk. Reopen or Save As to avoid overwriting changes.');
      if (current !== null && !isScriptPath(relative)) await this.writeNew(`.splash/autosaves/previous-${id()}.json`, current);
      const h = await fs.open(temp, 'wx');
      try {
        await h.writeFile(content);
        await h.sync();
      } finally {
        await h.close();
      }
      await fs.rename(temp, file);
    } finally {
      await lock.close();
      await fs.unlink(`${file}.lock`);
      await fs.unlink(temp).catch(() => {});
    }
  }
}
export async function createDirectory(root: string): Promise<void> {
  if (!root.endsWith('.spl')) throw new Error('Expected .spl directory');
  await fs.mkdir(root); // Exclusive: never re-use a destination silently.
  for (const dir of [
    'scenes',
    'timelines',
    'symbols',
    'vectors',
    'scripts',
    'assets/images',
    'assets/audio',
    'assets/video',
    'assets/fonts',
    'assets/imported',
    'settings',
    '.splash/autosaves',
    '.splash/cache',
  ])
    await fs.mkdir(path.join(root, dir), { recursive: true });
  await fs.writeFile(
    path.join(root, 'scripts/main.ts'),
    '// Class files for this project\'s scripts go in this folder, one class per file.\n',
  );
  await fs.writeFile(path.join(root, 'settings/export.json'), '{"format":"html"}\n');
}
export async function duplicateDirectory(source: string, target: string): Promise<void> {
  await fs.mkdir(target);
  async function copy(from: string, to: string): Promise<void> {
    for (const e of await fs.readdir(from, { withFileTypes: true })) {
      if (e.isSymbolicLink())
        throw new Error('Cannot duplicate a project containing symbolic links');
      const src = path.join(from, e.name),
        dest = path.join(to, e.name);
      if (e.isDirectory()) {
        await fs.mkdir(dest);
        await copy(src, dest);
      } else if (e.isFile()) await fs.copyFile(src, dest, 1);
    }
  }
  await copy(source, target);
}
