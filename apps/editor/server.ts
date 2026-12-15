import type { Plugin } from 'vite';
import {audioAssetHandler} from './audio-server';
import { cleanupProject, type CleanupChoice } from '../../packages/document/src/node-cleanup';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import {
  MAX_IMAGE_ASSET_BYTES,
  NodeDirectoryStore,
  createDirectory,
  duplicateDirectory,
} from '../../packages/document/src/node-store';
/** Filesystem bridge for local Vite development. Bundled playback needs no server. */
export function projectServer(): Plugin {
  const root = path.resolve(process.env.SPLASH_PROJECTS || '.local-projects');
  const firstSaves = new Map<string, { dev: bigint; ino: bigint }>();
  const projectPath = (name: string) => {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9 _-]{0,80}\.spl$/.test(name))
      throw new Error('Use a project name containing letters, numbers, spaces, - or _');
    return path.join(root, name);
  };
  return {
    name: 'splash-local-projects',
    configureServer(server) {
      server.middlewares.use('/api/audio-assets', audioAssetHandler(root, async name => {
        const original = firstSaves.get(name);
        if (!original) return false;
        const current = await fs.lstat(projectPath(name), { bigint: true });
        return current.isDirectory() && current.dev === original.dev && current.ino === original.ino;
      }));
      server.middlewares.use('/api/projects', async (req, res) => {
        res.setHeader('Content-Type', 'application/json');
        try {
          // Dev-only bridge: loopback server, same-origin POSTs; no arbitrary host paths.
          if (
            req.method !== 'POST' ||
            req.headers['content-type'] !== 'application/json' ||
            (req.headers.origin && req.headers.origin !== `http://${req.headers.host}`) ||
            !/^127\.0\.0\.1:1420$/.test(req.headers.host || '')
          )
            throw new Error('Rejected cross-origin or non-loopback request');
          let body = '';
          for await (const chunk of req) {
            body += String(chunk);
            // Image files travel as base64 text.
            if (body.length > Math.ceil(MAX_IMAGE_ASSET_BYTES / 3) * 4 + 4096) throw new Error('Request exceeds limit');
          }
          const q = JSON.parse(body) as {
            op: string;
            project: string;
            path: string;
            content: string;
            expected: string | null;
            source: string;
            directory?: boolean;
            revision: string;
            cleanup?: CleanupChoice;
          };
          await fs.mkdir(root, { recursive: true });
          let result: unknown;
          if (q.op === 'list')
            result = (await fs.readdir(root, { withFileTypes: true }))
              .filter((d) => d.isDirectory() && d.name.endsWith('.spl'))
              .map((d) => d.name);
          else {
            const project = projectPath(q.project);
            const store = new NodeDirectoryStore(project);
            await store.resolve('project.json');
            switch (q.op) {
              case 'cleanup':
                result = await cleanupProject(store, q.revision, q.cleanup);
                break;
              case 'create':
                await createDirectory(project);
                firstSaves.set(q.project, await fs.lstat(project, { bigint: true }));
                result = q.project;
                break;
              case 'duplicate':
                await new NodeDirectoryStore(projectPath(q.source)).resolve('project.json');
                await duplicateDirectory(projectPath(q.source), project);
                result = q.project;
                break;
              case 'listScripts':
                result = await store.listScripts(q.content === 'tree');
                break;
              case 'scriptEntry':
                await store.scriptEntry(q.content, q.path, q.directory === true, q.source, q.expected);
                result = true;
                break;
              case 'read':
                result = await store.read(q.path);
                break;
              case 'exists':
                result = await store.exists(q.path);
                break;
              case 'readBytes':
                result = Buffer.from(await store.readBytes(q.path)).toString('base64');
                break;
              case 'writeBytes':
                await store.writeNewBytes(q.path, new Uint8Array(Buffer.from(q.content, 'base64')));
                result = true;
                break;
              case 'write':
                await store.writeNew(q.path, q.content);
                result = true;
                break;
              case 'commit':
                await store.commit(q.path, q.content, q.expected);
                if (q.path === 'project.json') firstSaves.delete(q.project);
                result = true;
                break;
              default:
                throw new Error('Unknown project operation');
            }
          }
          res.end(JSON.stringify({ result }));
        } catch (e) {
          res.statusCode = 400;
          res.end(JSON.stringify({ error: (e as Error).message }));
        }
      });
    },
  };
}
