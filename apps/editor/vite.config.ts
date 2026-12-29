import { build, defineConfig, type Plugin } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { projectServer } from './server';
import { tweenRuntime } from '../../packages/export-web/tween-runtime-plugin';
import { splashPlayer } from '../../packages/player/player-plugin';
// Serve the same self-contained worker to opaque-origin development previews.
function movieClipDevelopmentWorker():Plugin {
  let bundled:Promise<string>|undefined;
  return {name:'movie-clip-development-worker',apply:'serve',configureServer(server){
    server.watcher.on('change',file=>{if(file.includes('packages'))bundled=undefined;});
    server.middlewares.use('/__splash/movie-clip-worker.js',async(_req,res,next)=>{
      try{
        // QuickJS runs in a blob worker. IIFE builds otherwise resolve import.meta.url
        // through document.baseURI, which doesn't exist in a worker.
        bundled??=build({configFile:false,logLevel:'error',define:{'import.meta.url':'self.location.href'},build:{write:false,
          lib:{entry:'packages/scripting/src/movie-clip-worker.ts',name:'SplashMovieClipWorker',formats:['iife']},
          rollupOptions:{output:{inlineDynamicImports:true}}}}).then(output=>{
          const result=Array.isArray(output)?output[0]:output;
          if(!('output' in result)||result.output[0].type!=='chunk')throw Error('Could not bundle Movie Clip worker.');
          return result.output[0].code;
        });
        const code=await bundled;
        res.setHeader('Content-Type','application/javascript');res.end(code);
      }catch(error){bundled=undefined;next(error);}
    });
  }};
}
export default defineConfig(({ command }) => ({
  root: 'apps/editor',
  envPrefix: ['VITE_', 'TAURI_ENV_PLATFORM'],
  // Keep development styles in the compiled component so a stale virtual CSS
  // request cannot fall back to serving raw, unscoped component source.
  plugins: [svelte({ emitCss: command === 'build' }), projectServer(), movieClipDevelopmentWorker(), tweenRuntime(), splashPlayer()],
  optimizeDeps: {
    include: [
      '@splash/geometry > polygon-clipping',
      'typescript',
      'quickjs-emscripten-core',
      '@jitl/quickjs-singlefile-browser-release-sync',
      'monaco-editor/editor/editor.api',
      'monaco-editor/languages/definitions/typescript/register',
      'monaco-editor/features/suggest/register',
      'monaco-editor/editor/contrib/suggest/browser/suggestController',
      'monaco-editor/features/hover/register',
      'monaco-editor/features/find/register',
      'monaco-editor/features/bracketMatching/register',
      'monaco-editor/features/toggleTabFocusMode/register',
    ],
  },
  server: { host: '127.0.0.1', port: 1420, strictPort: true },
  // Keep each worker self-contained, including the QuickJS variant's lazy loader.
  worker: { plugins: () => [splashPlayer()], rollupOptions: { output: { inlineDynamicImports: true } } },
  build: { outDir: '../../dist', emptyOutDir: true },
  clearScreen: false,
}));
