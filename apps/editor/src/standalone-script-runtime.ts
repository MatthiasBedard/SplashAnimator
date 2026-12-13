import { scriptTextStateKey } from '../../../packages/scripting/src/dynamic-text';
import { createScriptSession, type ScriptFrameSource } from '../../../packages/scripting/src/session';
import { cloneScriptState, type ScriptState, type ScriptTimelineConfig } from '../../../packages/scripting/src/timeline';
import {captureStagePlacements} from '../../../packages/scripting/src/stage-placements';
import {createStandaloneScriptSound,type PackedScriptSound} from './standalone-script-sound';

type ScriptArtwork = HTMLCanvasElement & { splashPresentScriptFrame?: (frame: number, tick: number, bindings?:unknown) => void };
const canvas = document.querySelector<ScriptArtwork>('canvas')!;
const status = document.querySelector<HTMLElement>('#script-status')!;
const play = document.querySelector<HTMLButtonElement>('#script-play')!;
const step = document.querySelector<HTMLButtonElement>('#script-step')!;
const form = document.querySelector<HTMLFormElement>('#script-input')!;
const field = form.querySelector<HTMLInputElement>('input')!;
const send = form.querySelector<HTMLButtonElement>('button')!;
const entry = document.querySelector('#script-program')!;

void (async()=>{try {
  const program = JSON.parse(entry.textContent ?? '') as {
    config: ScriptTimelineConfig; frames: ScriptFrameSource[]; worker: string;sounds?:PackedScriptSound[];
  };
  entry.remove();
  const audio=program.sounds?createStandaloneScriptSound(program.sounds):undefined;
  const placements=program.sounds?await captureStagePlacements([],{
    symbols:[],assets:program.sounds.map(({item},index)=>({id:item.id,path:`assets/audio/${index}.wav`,audio:{name:item.name,format:item.format,sampleRate:item.sampleRate,channels:item.channels,frames:item.frames}})),
    libraryLinks:program.sounds.map(({item})=>({id:item.id,kind:'audio' as const,name:item.link})),
  }):undefined;
  const session = createScriptSession(program.config, program.frames, {}, 'entry',
    undefined, audio?{width:canvas.width,height:canvas.height,layerCount:0}:undefined, placements, !!audio, undefined, true,
    () => new Worker(url, { name: 'Splash bounded standalone script' }));
  const url = URL.createObjectURL(new Blob([program.worker], { type: 'text/javascript' }));
  let ready = false, playing = false, closed = false,soundNeedsSync=true;
  let pending: AbortController | undefined, timer: ReturnType<typeof setTimeout> | undefined;
  let playbackOrigin: { tick: number; time: number } | undefined;
  const playbackTime = () => audio ? audio.currentTime() : performance.now() / 1000;
  const controls = () => {
    play.disabled = !ready || closed;
    step.disabled = send.disabled = !ready || closed || !!pending || playing;
    play.textContent = playing ? 'Pause scripts' : 'Play scripts';
  };
  const stop = () => { playing = false; playbackOrigin = undefined; clearTimeout(timer); };
  const pausePlayback = () => {
    stop();
    pending?.abort();
    audio?.pause();
    soundNeedsSync = true;
    controls();
  };
  const label = (frame: number, tick: number) => `Frame ${frame + 1} · Tick ${tick}`;
  async function advance(input?: ScriptState, changePlaying?: boolean) {
    if (!ready || closed || pending) return;
    const current = session.checkpoint().timeline;
    const before=session.checkpoint();
    const job = new AbortController();
    const deadline=setTimeout(()=>job.abort(Error('Script playback preparation timed out.')),10000);
    pending = job;controls();
    try {
      if(audio)await Promise.race([audio.activate(),new Promise<never>((_,reject)=>job.signal.addEventListener('abort',()=>reject(job.signal.reason),{once:true}))]);
      job.signal.throwIfAborted();
      const result = await session.runWithPresentation(1, {
        signal: job.signal, timeoutMs: 1000,
        ...(changePlaying !== undefined ? { playback: [{ tick: current.tick, playing: changePlaying }] } : {}),
        ...(input !== undefined ? { events: [{ tick: current.tick, data: input }] } : {}),
      });
      job.signal.throwIfAborted();
      const next = result.checkpoint.timeline;
      const publish=audio&&(result.soundCues?.length||soundNeedsSync)?audio.prepare(result.checkpoint.state,next.tick,program.config.fps):undefined;
      job.signal.throwIfAborted();publish?.();
      soundNeedsSync=false;
      if (playing && next.playing) playbackOrigin ??= { tick: next.tick, time: playbackTime() };
      canvas.splashPresentScriptFrame!(next.frame, next.tick, result.checkpoint.state[scriptTextStateKey]);
      status.textContent = label(next.frame, next.tick);
      if (!next.playing) stop();
      if (playbackOrigin) {
        // Schedule against one clock origin so browser delays do not compound across ticks.
        const due = playbackOrigin.time + (next.tick - playbackOrigin.tick + 1) / program.config.fps;
        timer = setTimeout(() => void advance(), Math.max(0, (due - playbackTime()) * 1000));
      }
    } catch (error) {
      session.restore(before);audio?.pause();soundNeedsSync=true;
      stop();
      if (!closed) status.textContent = job.signal.aborted ? 'Script playback paused.' : String(error).slice(0, 2000);
    } finally { clearTimeout(deadline);pending = undefined; controls(); }
  }
  function artworkReady() {
    ready = canvas.dataset.scriptArtwork === 'ready' && typeof canvas.splashPresentScriptFrame === 'function';
    status.textContent = ready ? 'Ready. Press Play scripts, Step script or Send JSON to run saved scripts.' : 'Artwork could not load.';
    controls();
  }
  if (canvas.dataset.scriptArtwork) artworkReady();
  else canvas.addEventListener('splash-script-artwork', artworkReady, { once: true });
  play.onclick = () => {
    if (playing) { pausePlayback(); return; }
    if (pending) return;
    playing = true;
    void advance(undefined, true);
  };
  step.onclick = () => { void advance(undefined, false); };
  form.onsubmit = event => {
    event.preventDefault();
    if (!ready || closed || pending || playing) return;
    try {
      if (field.value.length > 65536) throw Error('Script input exceeds 65,536 characters.');
      const input = cloneScriptState(JSON.parse(field.value));
      void advance(input, false);
    } catch (error) { status.textContent = String(error).slice(0, 2000); }
  };
  addEventListener('pagehide', event => {
    if (event.persisted) {
      pausePlayback();
      return;
    }
    closed = true;stop();pending?.abort();audio?.close();URL.revokeObjectURL(url);controls();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && !closed) pausePlayback();
  });
} catch (error) {
  status.textContent = String(error).slice(0, 2000);
}})();
