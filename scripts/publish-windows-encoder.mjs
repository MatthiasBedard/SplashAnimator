import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, mkdir, readdir, readFile, rename, rm } from 'node:fs/promises';
import path from 'node:path';

const [binary, release] = process.argv.slice(2);
if (!binary || !release) throw Error('Expected the built app executable path and release directory.');
const source = path.join(path.dirname(binary), 'video-encoder');
const target = path.join(release, 'video-encoder');
const [, expected] = (await readFile(path.join(source, 'version.txt'), 'utf8')).trim().split(/\r?\n/);
if (!/^[a-f0-9]{64}$/.test(expected ?? '')) throw Error('Invalid staged encoder fingerprint.');

await mkdir(target, { recursive: true });
async function publish(name) {
  const pending = path.join(target, name + '.' + randomUUID() + '.tmp');
  try {
    await copyFile(path.join(source, name), pending);
    if (name === 'ffmpeg.exe') {
      const hash = createHash('sha256');
      for await (const chunk of createReadStream(pending)) hash.update(chunk);
      if (hash.digest('hex') !== expected) throw Error('The staged FFmpeg executable failed verification.');
    }
    await rename(pending, path.join(target, name));
  } finally {
    await rm(pending, { force: true });
  }
}

for (const name of await readdir(source)) {
  if (name !== 'ffmpeg.exe' && name !== 'version.txt') await publish(name);
}
await publish('ffmpeg.exe');
await publish('version.txt');
