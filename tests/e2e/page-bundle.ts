import { build, type Plugin } from 'vite';
import { existsSync, readdirSync } from 'node:fs';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Points `new URL('./name.ts', import.meta.url)` at a test address, or at the built app's copy of that worker. */
function workerAddresses(workers: Record<string, string>): Plugin {
  const assets = existsSync('dist/assets') ? readdirSync('dist/assets') : [];
  return {
    name: 'page-bundle-worker-addresses',
    enforce: 'pre',
    transform(source) {
      const next = source.replace(/new URL\(\s*(['"])\.\/([\w.-]+)\.ts\1\s*,\s*import\.meta\.url\s*\)/g, (found, _quote, name: string) => {
        const address = workers[name + '.ts'] ?? (() => {
          const built = assets.find((file) => new RegExp(`^${escape(name)}-[\\w-]+\\.js$`).test(file));
          return built && '/assets/' + built;
        })();
        return address ? `new URL(${JSON.stringify(address)},location.href)` : found;
      });
      return next === source ? undefined : next;
    },
  };
}

/**
 * Bundles source files and everything they import into one classic script for a test page.
 * `modules` maps each file to the exports to put on `window`; a worker's own file can expose none.
 * A worker the code starts loads the address `workers` gives for its file name, or else the
 * built app's copy of it.
 */
export async function bundleForPage(
  modules: Record<string, readonly string[]>,
  { workers = {} }: { workers?: Record<string, string> } = {},
): Promise<string> {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'splash-page-bundle-'));
  const main = path.join(folder, 'entry.ts');
  const names = Object.values(modules).flat();
  await fs.writeFile(
    main,
    Object.entries(modules)
      .map(([file, expose]) => {
        const from = JSON.stringify(path.resolve(file).replaceAll('\\', '/'));
        return expose.length ? `import { ${expose.join(', ')} } from ${from};` : `import ${from};`;
      })
      .join('\n') + (names.length ? `\nObject.assign(globalThis, { ${names.join(', ')} });\n` : '\n'),
  );
  try {
    const result = await build({
      configFile: false,
      logLevel: 'silent',
      plugins: [workerAddresses(workers)],
      build: {
        write: false,
        minify: false,
        target: 'es2022',
        lib: { entry: main, formats: ['iife'], name: 'pageBundle', fileName: () => 'page-bundle.js' },
      },
    });
    const chunk = (Array.isArray(result) ? result : [result])
      .flatMap((output) => ('output' in output ? output.output : []))
      .find((output) => output.type === 'chunk');
    if (!chunk || chunk.type !== 'chunk') throw Error(`Could not bundle ${Object.keys(modules).join(', ')}.`);
    return chunk.code;
  } finally {
    await fs.rm(folder, { recursive: true, force: true });
  }
}
