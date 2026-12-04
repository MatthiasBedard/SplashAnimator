import {compileMovieCollisions} from './movie-collision-library';
import {blendModes} from '../../../packages/document/src/blend-modes';
import movieWorkerAsset from '../../../packages/scripting/src/movie-clip-worker.ts?worker&url';
import {startMovieClipPlayer} from './movie-clip-player';
import {usesMovieClipScripts} from './movie-clip-scripts';
import runtimeAsset from './standalone-script-runtime.ts?worker&url';
import workerAsset from '../../../packages/scripting/src/quickjs-frame-worker.ts?worker&url';
import { compileScriptProgram } from '../../../packages/scripting/src/compile-program';
import { exportInteractiveArtworkHTML } from '../../../packages/export-web/src';
import type { Project } from '@splash/document';
import {captureScriptLibrary} from '../../../packages/scripting/src/stage-library';
import {decodePcm16WavAsync} from '../../../packages/audio/src/wav-async';
import type {PackedScriptSound} from './standalone-script-sound';
import type {ScriptSoundLoader} from './script-sound-preview';

async function readBundledRuntime(path: string, signal: AbortSignal) {
  const url = new URL(path, location.href);
  if (url.origin !== location.origin) throw Error('The standalone runtime must come from this editor build.');
  const response = await fetch(url, { signal, redirect: 'error' });
  const mime = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  if (!response.ok || !response.body || !['text/javascript', 'application/javascript', 'application/x-javascript'].includes(mime ?? ''))
    throw Error('The standalone runtime could not be loaded as JavaScript.');
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let text = '', size = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      signal.throwIfAborted();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > 2 * 1024 * 1024) throw Error('The standalone runtime exceeds its byte budget.');
      text += decoder.decode(chunk.value, { stream: true });
    }
    if (!size) throw Error('The standalone runtime is empty.');
    return text + decoder.decode();
  } finally { await reader.cancel().catch(() => {});reader.releaseLock(); }
}

const policy = `default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'unsafe-inline'; worker-src blob:; img-src data: blob:; font-src data: blob:; connect-src 'none'; base-uri 'none'; form-action 'none'`;
const transport = `<style>
body{grid-template-rows:minmax(0,1fr) auto;color:#f4f5f8;font:16px system-ui}
canvas{max-height:100%}.script-controls{padding:12px;display:grid;gap:8px;justify-items:center}
.script-controls p{margin:0;text-align:center}.script-controls input,.script-controls button{font:inherit}
</style><section class="script-controls" aria-label="Script playback">
<div><button id="script-play" disabled>Play scripts</button> <button id="script-step" disabled>Step script</button></div>
<form id="script-input"><label>Script input JSON <input maxlength="65536" value="{}"></label> <button disabled>Send JSON</button></form>
<p id="script-status" role="status">Preparing script playback…</p></section>`;

export async function buildMovieClipPlayer(project:Project, signal:AbortSignal, active:()=>void){
    const {program,diagnostics}=await compileScriptProgram({duration:project.duration,fps:project.fps,seed:0,
      frameLabels:project.frameLabels},project.frameScripts??[],{signal,standalone:'movie'});
    active();
    if(!program){const first=diagnostics[0];throw Error(first ? `Frame ${first.frame+1}, line ${first.line}: ${first.message}` : 'Movie Clip script compilation failed.');}
    const worker=await readBundledRuntime(import.meta.env.DEV?'/__splash/movie-clip-worker.js':movieWorkerAsset,signal);active();
    const data=JSON.stringify({collisions:compileMovieCollisions(project),blendModes:['normal',...blendModes.map(([name])=>name)],width:project.width,height:project.height,config:program.config,frames:program.frames,worker}).replace(/</g,'\\u003c');
  return `<script id="script-program" type="application/json">${data}</script><script>(${startMovieClipPlayer})();</script>`;
}

export async function buildInteractiveScriptHTML(project: Project, signal: AbortSignal, validate: () => void,loadSound?:ScriptSoundLoader) {
  const active = () => { signal.throwIfAborted();validate();signal.throwIfAborted(); };
  async function interruptible<T>(operation:Promise<T>):Promise<T>{
    signal.throwIfAborted();
    let abort=()=>{};
    const cancelled=new Promise<never>((_,reject)=>{abort=()=>reject(signal.reason);signal.addEventListener('abort',abort,{once:true});});
    try{return await Promise.race([operation,cancelled]);}finally{signal.removeEventListener('abort',abort);}
  }
  active();
  const sources = project.frameScripts ?? [];
  if (!sources.length) throw Error('Attach at least one main-timeline script before exporting.');
  if(usesMovieClipScripts(project)){
    const script=await buildMovieClipPlayer(project,signal,active);
    const html=exportInteractiveArtworkHTML(project,true)
      .replace('<meta charset="utf-8">',`<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}">`)
      .replace(/<\/html>$/,()=>script+'</html>');
    if(new Blob([html]).size>64*1024*1024)throw Error('Interactive HTML exceeds 64 MiB.');
    active();return html;
  }
  if (import.meta.env.DEV) throw Error('Interactive HTML requires a built editor.');
  const sounds:PackedScriptSound[]=[];
  let sourceBytes=0,pcmBytes=0;
  if(loadSound)for(const item of captureScriptLibrary(project,[]).filter(item=>item.kind==='audio')){
    active();
    if(sounds.length>=256)throw Error('Published sound supports at most 256 linked WAV files.');
    pcmBytes+=item.frames*item.channels*4;
    if(pcmBytes>128*1024*1024)throw Error('Published sound exceeds the PCM budget.');
    const blob=await interruptible(loadSound(project.assets.find(asset=>asset.id===item.id)!.path,signal));active();
    sourceBytes+=blob.size;
    if(sourceBytes>24*1024*1024)throw Error('Published sound sources exceed 24 MiB.');
    const bytes=new Uint8Array(await interruptible(blob.arrayBuffer()));active();
    const wav=await decodePcm16WavAsync(bytes,{signal,maxPcmBytes:item.frames*item.channels*4});active();
    if(wav.frames!==item.frames||wav.sampleRate!==item.sampleRate||wav.channels.length!==item.channels)throw Error('Published WAV does not match its captured metadata.');
    let base64='';for(let i=0;i<bytes.length;i+=24576)base64+=btoa(String.fromCharCode(...bytes.subarray(i,i+24576)));
    sounds.push({item,bytes:base64});
  }
  const { program, diagnostics } = await compileScriptProgram({
    duration: project.duration, fps: project.fps, seed: 0,
    ...(project.frameLabels ? { frameLabels: project.frameLabels } : {}),
  }, sources, { signal, standalone: loadSound?'sound':true });
  active();
  if (!program) {
    const first = diagnostics[0];
    throw Error(first ? `Frame ${first.frame + 1}, line ${first.line}: ${first.message}` : 'No standalone script program was produced.');
  }
  const [runtime, worker] = await Promise.all([
    readBundledRuntime(runtimeAsset, signal), readBundledRuntime(workerAsset, signal),
  ]);
  active();
  const data = JSON.stringify({ config: program.config, frames: program.frames, worker,...(loadSound?{sounds}:{}) }).replace(/</g, '\\u003c');
  const html = exportInteractiveArtworkHTML(project)
    .replace('<meta charset="utf-8">', `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}">`)
    .replace(/<\/html>$/, () => `${transport}<script id="script-program" type="application/json">${data}</script><script>${runtime.replace(/<\/script/gi, '<\\/script')}</script></html>`);
  if (new TextEncoder().encode(html).length > 64 * 1024 * 1024) throw Error('Interactive HTML exceeds 64 MiB.');
  active();
  return html;
}
