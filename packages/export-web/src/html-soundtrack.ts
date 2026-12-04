import { encodeReplayWave, replayWaveByteLimit } from './replay-wave';
import { audioSampleRange } from '../../audio/src/pcm';
import { movieAudioPlaybackSource } from '../../audio/src/playback';

export interface HTMLSoundtrack {
  format: 'wav' | 'opus';
  bytes: Uint8Array;
  onePass?: true;
  movieLoop?: { startFrame: number; endFrame: number };
  events?: { gain: number; cues: { startSample: number; frames: number; bytes: Uint8Array;
    assetGroup?: number; ifIdle?: true; stopSample?: number; startFrame?: number; stopFrame?: number; movieCue?: true }[] };
}

export function htmlEventAudio(soundtrack: HTMLSoundtrack, frames: number, fps: number,
  add: (path: string, data: string) => string) {
  const { events, bytes, movieLoop } = soundtrack;
  if (soundtrack.format !== 'wav' || (!events && !movieLoop) || (events && (!events.cues.length || events.cues.length > 10000 ||
      !Number.isFinite(events.gain) || events.gain < 1 || events.gain > 262144))) throw Error('Invalid HTML Event soundtrack.');
  if (movieLoop && (!Number.isSafeInteger(movieLoop.startFrame) || !Number.isSafeInteger(movieLoop.endFrame) ||
      movieLoop.startFrame < 0 || movieLoop.startFrame >= movieLoop.endFrame ||
      movieLoop.endFrame > 20000 || movieLoop.startFrame % frames || movieLoop.endFrame % frames))
    throw Error('Invalid HTML Movie Clip loop.');
  if (!(bytes instanceof Uint8Array) || bytes.length < 46) throw Error('Invalid HTML Event soundtrack WAV.');
  const rateOf = (pcm: Uint8Array) => new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength).getUint32(24, true);
  const sampleRate = rateOf(bytes), sceneSamples = audioSampleRange(0, frames, fps, sampleRate).end;
  const samples = movieLoop ? audioSampleRange(0, movieLoop.endFrame, fps, sampleRate).end : sceneSamples;
  if (movieLoop) {
    const repeatSamples = (movieLoop.endFrame - movieLoop.startFrame) * sampleRate / fps;
    if (Math.abs(repeatSamples - Math.round(repeatSamples)) >= 1e-7)
      throw Error('HTML Movie Clip loop does not align to the WAV sample grid.');
  }
  const channels = (bytes.length - 44) / (samples * 2);
  if (channels !== 1 && channels !== 2) throw Error('Invalid HTML Event soundtrack channels.');
  const eventCues = events?.cues ?? [];
  if (eventCues.reduce((size, cue) => size + cue.bytes.length, bytes.length) > replayWaveByteLimit)
    throw Error('HTML Event audio exceeds the WAV export size limit.');
  const addWav = (path: string, pcm: Uint8Array, length: number) => {
    if (pcm.length !== 44 + length * channels * 2 || rateOf(pcm) !== sampleRate)
      throw Error('Invalid HTML Event WAV layout.');
    return add(path, 'data:audio/wav;base64,' + encodeReplayWave(pcm, length - 1, sampleRate));
  };
  const main = { path: addWav('assets/audio/soundtrack.wav', bytes, samples), frames: samples };
  const cues = eventCues.map((cue, index) => {
    const { assetGroup, ifIdle, stopSample, startFrame, stopFrame, movieCue } = cue;
    if (movieCue !== undefined && (movieCue !== true || !movieLoop))
      throw Error('Invalid HTML Movie Clip cue clock.');
    if (!Number.isSafeInteger(cue.startSample) || cue.startSample < 0 || cue.startSample >= (movieCue ? samples : sceneSamples) ||
        !Number.isSafeInteger(cue.frames) || cue.frames < 1) throw Error('Invalid HTML Event cue range.');
    if ((assetGroup !== undefined && (!Number.isSafeInteger(assetGroup) || assetGroup < 0 || assetGroup >= eventCues.length)) ||
        (ifIdle !== undefined && (ifIdle !== true || assetGroup === undefined))) throw Error('Invalid HTML Start cue identity.');
    if (stopSample !== undefined && (!Number.isSafeInteger(stopSample) || stopSample <= cue.startSample ||
        (!movieCue && stopSample > sceneSamples)))
      throw Error('Invalid HTML Stop cue range.');
    if (movieLoop && (!Number.isSafeInteger(startFrame) || startFrame! < 0 || startFrame! >= (movieCue ? movieLoop.endFrame : frames) ||
        Math.round(startFrame! * sampleRate / fps) !== cue.startSample ||
        ((stopSample === undefined) !== (stopFrame === undefined)) ||
        (stopFrame !== undefined && (!Number.isSafeInteger(stopFrame) || stopFrame <= startFrame! ||
          stopFrame > (movieCue ? movieLoop.endFrame + 10000 : frames) || Math.round(stopFrame * sampleRate / fps) !== stopSample))))
      throw Error('Invalid HTML Movie Clip event timing.');
    return { startSample: cue.startSample, frames: cue.frames,
      ...(movieLoop ? { startFrame, stopFrame, ...(movieCue ? { movieCue } : {}) } : {}),
      ...(assetGroup === undefined ? {} : { assetGroup }), ...(ifIdle ? { ifIdle } : {}),
      ...(stopSample === undefined ? {} : { stopSample }),
      path: addWav(`assets/audio/event-${index + 1}.wav`, cue.bytes, cue.frames) };
  });
  return { main, cues, channels, sampleRate, gain: events?.gain ?? 1, movieLoop, onePass: soundtrack.onePass === true };
}

export async function decodeEventBuffer(audio: AudioContext, file: {path: string; frames: number},
  manifest: {channels: number; sampleRate: number}, local: Record<string, string> | undefined, signal: AbortSignal) {
  const {path, frames: length} = file;
  const source = local?.[path] ?? path, prefix = 'data:audio/wav;base64,';
  const expected = 44 + length * manifest.channels * 2;
  let bytes: ArrayBuffer;
  if (source.startsWith(prefix)) {
    // Embedded app audio is available even with a connect-src 'none' policy.
    if (source.length - prefix.length !== Math.ceil(expected / 3) * 4) throw Error('Audio file size changed.');
    const wave = atob(source.slice(prefix.length));
    if (wave.length !== expected) throw Error('Audio file size changed.');
    const decoded = new Uint8Array(expected);
    for (let i = 0; i < expected; i++) decoded[i] = wave.charCodeAt(i);
    bytes = decoded.buffer;
  } else {
    const response = await fetch(source, { signal: signal });
    if (!response.ok) throw Error('Audio file could not be loaded.');
    bytes = await response.arrayBuffer();
  }
  signal.throwIfAborted();
  if (bytes.byteLength !== expected) throw Error('Audio file size changed.');
  const wave = await audio.decodeAudioData(bytes);
  signal.throwIfAborted();
  if (wave.length !== length || wave.sampleRate !== manifest.sampleRate || wave.numberOfChannels !== manifest.channels)
    throw Error('Audio file layout changed.');
  return wave;
}

function runEventAudio(canvas: HTMLCanvasElement, transport: HTMLButtonElement, stopEvents: HTMLButtonElement | null,
  stopAnimation: HTMLButtonElement | null, ready: Promise<unknown>,
  draw: (timestamp: number, frame: number) => void, frames: number, fps: number,
  manifest: ReturnType<typeof htmlEventAudio>, local: Record<string, string> | undefined, embedded: boolean,
  start: typeof import('../../audio/src/playback').startMovieAudioWithEvents,
  decodeBuffer: typeof decodeEventBuffer,
  stops?: ReturnType<typeof import('./frame-stops').createFrameStopCursor>) {
  let held: number | undefined;
  let context: AudioContext | undefined, playback: ReturnType<typeof start> | undefined;
  let loading: AbortController | undefined, paused = true, raf = 0;
  function show(isPaused: boolean) {
    paused = isPaused;
    transport.textContent = paused ? 'Play animation' : 'Pause animation';
    canvas.dataset.audio = paused ? 'paused' : 'playing';
  }
  function setStopAvailable(available: boolean) {
    if (!stopEvents || stopEvents.disabled === !available) return;
    const restoreFocus = !available && document.activeElement === stopEvents;
    stopEvents.disabled = !available;
    if (restoreFocus) transport.focus();
  }
  function release() {
    cancelAnimationFrame(raf);
    setStopAvailable(false);
    if (stopAnimation) stopAnimation.disabled = true;
    loading?.abort();
    loading = undefined;
    playback?.stop();
    playback = undefined;
    void context?.close().catch(() => {});
    context = undefined;
  }
  function fail() {
    release();
    transport.disabled = true;
    transport.textContent = 'Audio unavailable';
    canvas.dataset.audio = 'error';
  }
  function paint() {
    if (!playback) return;
    try {
      const position = playback.position();
      const stopAt = held === undefined && !paused ? stops?.visit(position.absoluteFrame) : undefined;
      if (stopAt !== undefined) {
        held = stopAt;
        playback.pause(stopAt);
        show(true);
      }
      draw(0, held ?? position.absoluteFrame);
      canvas.dataset.frame = String(held === undefined ? position.frame : held % frames);
      if (position.ended && held === undefined) {
        paused = true;
        transport.disabled = false;
        transport.textContent = 'Replay animation';
        canvas.dataset.audio = 'ended';
        release();
        return;
      }
      if (position.tailPlaying && held === undefined) {
        transport.disabled = true;
        transport.textContent = 'Finishing Event sounds…';
        canvas.dataset.audio = 'tail';
      }
      setStopAvailable(position.eventsPlaying);
      raf = requestAnimationFrame(paint);
    } catch { fail(); }
  }
  transport.onclick = async () => {
    if (loading) return;
    if (playback) {
      try {
        if (paused) { held = undefined; playback.resume?.(); }
        else playback.pause?.();
        show(!paused);
      } catch { fail(); }
      return;
    }
    held = undefined;
    stops?.reset();
    stops?.visit(0); // Play resumes an initial stop on frame one.
    const request = new AbortController();
    loading = request;
    transport.disabled = true;
    transport.textContent = 'Loading audio…';
    try {
      const audio = new AudioContext({ sampleRate: manifest.sampleRate });
      context = audio;
      const running = audio.resume();
      const decoded = new Map<string, Float32Array[]>();
      const decode = async (file: {path: string; frames: number}) => {
        const existing = decoded.get(file.path);
        if (existing) return existing;
        const wave = await decodeBuffer(audio, file, manifest, local, request.signal);
        const channels = Array.from({length: manifest.channels}, (_, i) => wave.getChannelData(i));
        decoded.set(file.path, channels);
        return channels;
      };
      await running;
      const main = await decode(manifest.main), events = [];
      for (const cue of manifest.cues) events.push({ startSample: cue.startSample, channels: await decode(cue),
        assetId: cue.assetGroup === undefined ? undefined : String(cue.assetGroup), ifIdle: cue.ifIdle,
        stopSample: cue.stopSample, startFrame: cue.startFrame, stopFrame: cue.stopFrame, movieCue: cue.movieCue });
      request.signal.throwIfAborted();
      const loop = manifest.movieLoop;
      playback = start(audio, main, events, { fps, endFrame: loop?.endFrame ?? frames, sampleRate: manifest.sampleRate,
        playbackGain: manifest.gain, loop: !manifest.onePass, movieLoop: loop ? { startFrame: loop.startFrame, sceneFrames: frames } : undefined });
      loading = undefined;
      show(false);
      transport.disabled = false;
      if (stopAnimation) stopAnimation.disabled = false;
      paint();
    } catch { if (!request.signal.aborted) fail(); }
  };
  if (stopEvents) stopEvents.onclick = () => {
    try {
      playback?.stopEvents();
      // During a finishing tail, paint restores the Replay control before
      // disabling the focused Stop Event sounds button.
      if (!transport.disabled) setStopAvailable(false);
    } catch { fail(); }
  };
  const stop = () => {
    const active = loading !== undefined || playback !== undefined;
    release();
    if (active && canvas.dataset.audio !== 'error') { show(true); transport.disabled = false; }
  };
  if (stopAnimation) stopAnimation.onclick = () => {
    stop();
    try { draw(0, 0); canvas.dataset.frame = '0'; transport.focus(); }
    catch { fail(); }
  };
  window.addEventListener('pagehide', stop);
  if (embedded) {
    window.addEventListener('splash-app-pause', stop);
    document.addEventListener('visibilitychange', () => { if (document.hidden) stop(); });
  }
  Promise.all([ready, document.fonts.ready]).then(() => {
    draw(0, 0);
    canvas.dataset.frame = '0';
    show(true);
    transport.disabled = false;
  }).catch(fail);
}

export function htmlEventPlayback(manifest: ReturnType<typeof htmlEventAudio>, usesFolder: boolean, hasStops = false) {
  return `(${runEventAudio.toString()})(c,document.querySelector('button'),document.getElementById('stop-event-sounds'),document.getElementById('stop-audio-animation'),ready,draw,p.duration,p.fps,${JSON.stringify(manifest)},${usesFolder ? 'localMedia' : 'undefined'},${!usesFolder},${movieAudioPlaybackSource()},${decodeEventBuffer.toString()}${hasStops ? ',frameStops' : ''});`;
}

export function htmlSoundtrackSource(soundtrack: HTMLSoundtrack, frames: number, fps: number) {
  const { format, bytes } = soundtrack;
  if (format === 'wav') return 'data:audio/wav;base64,' + encodeReplayWave(bytes, frames - 1, fps);
  if (format !== 'opus' || !(bytes instanceof Uint8Array) || bytes.length < 47 ||
      bytes.length > replayWaveByteLimit || String.fromCharCode(...bytes.subarray(0, 4)) !== 'OggS') {
    throw Error('Invalid HTML Ogg Opus soundtrack.');
  }
  let base64 = '';
  for (let start = 0; start < bytes.length; start += 24576)
    base64 += btoa(String.fromCharCode(...bytes.subarray(start, start + 24576)));
  return 'data:audio/ogg;base64,' + base64;
}

/** Only used by normal animation HTML with an embedded soundtrack. */
export const soundtrackPlayback = (onePass: boolean, hasStops = false) => `const soundtrack=document.querySelector('audio'),transport=document.querySelector('button');
const onePass=${onePass};
let failed=false,raf=0,cycle=0,previous=0;
${hasStops ? 'let held;' : ''}
const fail=()=>{
  failed=true;
  soundtrack.pause();
  cancelAnimationFrame(raf);
  transport.disabled=true;
  transport.textContent='Audio unavailable';
  c.dataset.audio='error';
};
const audioReady=new Promise((resolve,reject)=>{
  if(soundtrack.error)reject(soundtrack.error);
  else if(soundtrack.readyState>=1)resolve();
  else {
    soundtrack.addEventListener('loadedmetadata',resolve,{once:true});
    soundtrack.addEventListener('error',reject,{once:true});
  }
});
function paintSound(){
  if(failed)return;
  try{
    const seconds=soundtrack.currentTime;
    if(!onePass&&seconds<previous)cycle++;
    previous=seconds;
    const frame=onePass&&soundtrack.ended?p.duration-1:Math.min(p.duration-1,Math.floor(seconds*p.fps));
    ${hasStops ? `const target=cycle*p.duration+frame;
    const stopAt=held===undefined?frameStops.visit(target):undefined;
    if(stopAt!==undefined){
      held=stopAt;
      soundtrack.pause();
      transport.textContent='Play animation';c.dataset.audio='paused';
      cycle=Math.floor(stopAt/p.duration);
      previous=(stopAt%p.duration)/p.fps;
      soundtrack.currentTime=previous;
    }
    const position=held??target;
    draw(0,position);c.dataset.frame=String(position%p.duration);` :
    `draw(0,cycle*p.duration+frame);c.dataset.frame=String(frame);`}
    raf=requestAnimationFrame(paintSound);
  }catch{fail();}
}
soundtrack.addEventListener('error',fail);
soundtrack.addEventListener('play',()=>{transport.textContent='Pause animation';c.dataset.audio='playing';});
soundtrack.addEventListener('pause',()=>{if(!failed&&!(onePass&&soundtrack.ended)){transport.textContent='Play animation';c.dataset.audio='paused';}});
soundtrack.addEventListener('ended',()=>{if(onePass&&!failed${hasStops ? '&&held===undefined' : ''}){transport.textContent='Replay animation';c.dataset.audio='ended';}});
window.addEventListener('pagehide',()=>soundtrack.pause());
transport.onclick=async()=>{
  if(!soundtrack.paused){soundtrack.pause();return;}
  transport.disabled=true;
  try{
    ${hasStops ? 'held=undefined;' : ''}
    if(onePass&&soundtrack.ended){soundtrack.currentTime=0;previous=0;${hasStops ? 'frameStops.reset();frameStops.visit(0);' : ''}draw(0,0);c.dataset.frame='0';}
    await soundtrack.play();
  }catch(error){
    if(!failed&&error?.name==='AbortError'&&soundtrack.paused&&!soundtrack.error){
      transport.textContent='Play animation';c.dataset.audio='paused';
    }else fail();
  }
  if(!failed)transport.disabled=false;
};
Promise.all([ready,document.fonts.ready,audioReady]).then(()=>{
  c.dataset.audio='paused';
  paintSound();
  if(!failed)transport.disabled=false;
}).catch(fail);`;
