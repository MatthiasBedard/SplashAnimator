import { build, type Plugin } from 'vite';
import { fileURLToPath } from 'node:url';

const id = 'virtual:splash-tween-runtime';
const resolved = '\0' + id;
const entry = fileURLToPath(new URL('./src/tween-runtime.ts', import.meta.url));

/** Bundle the compact tween runtime into one minified script that defines `SplashTweens`. */
export async function bundleTweenRuntime(): Promise<string> {
  const output = await build({
    configFile: false, logLevel: 'error',
    build: {
      write: false, minify: true,
      lib: { entry, name: 'SplashTweens', formats: ['iife'] },
      rollupOptions: { output: { inlineDynamicImports: true } },
    },
  });
  const result = Array.isArray(output) ? output[0] : output;
  if (!('output' in result) || result.output[0].type !== 'chunk') throw Error('Could not bundle the compact tween runtime.');
  const code = result.output[0].code.trim();
  // The page embeds the script inline.
  if (/<\/script/i.test(code)) throw Error('The compact tween runtime cannot be embedded in a page.');
  return code;
}

/** `import runtime from 'virtual:splash-tween-runtime'` gives the bundled runtime as a string. */
export function tweenRuntime(): Plugin {
  let bundled: Promise<string> | undefined;
  return {
    name: 'splash-tween-runtime',
    resolveId: (source) => (source === id ? resolved : undefined),
    async load(module) {
      if (module !== resolved) return;
      bundled ??= bundleTweenRuntime().catch((cause) => { bundled = undefined; throw cause; });
      return `export default ${JSON.stringify(await bundled)};`;
    },
    configureServer(server) {
      server.watcher.on('change', (file) => {
        if (!file.replace(/\\/g, '/').includes('/packages/')) return;
        bundled = undefined;
        const module = server.moduleGraph.getModuleById(resolved);
        if (module) server.moduleGraph.invalidateModule(module);
      });
    },
  };
}
