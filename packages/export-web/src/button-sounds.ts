import type { ButtonSoundState, Project } from '../../document/src';
import { encodeReplayWave, replayWaveByteLimit } from './replay-wave';

export type HTMLButtonSound = { bytes: Uint8Array; frames: number; channels: number; sampleRate: number };
export type HTMLButtonSounds = ReadonlyMap<string, HTMLButtonSound>;
type ButtonAudioFile = { path: string; frames: number; channels: number; sampleRate: number };
type Binding = Partial<Record<ButtonSoundState, number>>;

export function htmlButtonAudio(project: Project, buttons: { symbolId: string }[], sounds: HTMLButtonSounds,
  add: (path: string, data: string) => string) {
  const bySymbol = new Map(project.symbols?.map(symbol => [symbol.id, symbol.buttonSounds]));
  const indices = new Map<string, number>(), files: ButtonAudioFile[] = [];
  let total = 0;
  const bindings = buttons.map(({ symbolId }) => {
    const binding: Binding = {};
    for (const [state, assetId] of Object.entries(bySymbol.get(symbolId) ?? {})) {
      let index = indices.get(assetId);
      if (index === undefined) {
        const sound = sounds.get(assetId);
        if (!sound) throw Error('A published button sound is missing.');
        const { bytes, frames, channels, sampleRate } = sound;
        total += bytes.length;
        if (total > replayWaveByteLimit) throw Error('Button WAV files exceed the 48 MiB export limit.');
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        if (bytes.length < 46 || view.getUint16(22, true) !== channels || view.getUint32(24, true) !== sampleRate)
          throw Error('Button WAV metadata changed.');
        index = files.length;
        const path = add(`assets/audio/button-${index + 1}.wav`, 'data:audio/wav;base64,' + encodeReplayWave(bytes, frames - 1, sampleRate));
        files.push({ path, frames, channels, sampleRate });
        indices.set(assetId, index);
      }
      binding[state as ButtonSoundState] = index;
    }
    return binding;
  });
  return { bindings, files };
}

function createHTMLButtonPlayer(control: HTMLButtonElement, manifest: ReturnType<typeof htmlButtonAudio>, local: Record<string, string> | undefined, embedded: boolean) {
  let context: AudioContext | undefined, request: AbortController | undefined;
  let buffers: AudioBuffer[] = [];
  const sources = new Set<AudioBufferSourceNode>();
  function stop(source: AudioBufferSourceNode) {
    sources.delete(source);
    source.onended = null;
    try { source.stop(); } catch { /* The source may have ended. */ }
    source.disconnect();
  }
  function release() {
    request?.abort(); request = undefined;
    for (const source of sources) stop(source);
    buffers = [];
    void context?.close().catch(() => {}); context = undefined;
    control.textContent = 'Enable button sounds';
  }
  control.onclick = async () => {
    if (context || request) { release(); return; }
    const pending = new AbortController(); request = pending;
    control.textContent = 'Cancel loading button sounds';
    try {
      const audio = new AudioContext(); context = audio;
      await audio.resume();
      pending.signal.throwIfAborted();
      if (audio.state !== 'running') throw Error('Audio could not start.');
      const prepared: AudioBuffer[] = [];
      for (const { path, frames, channels, sampleRate } of manifest.files) {
        const expected = 44 + frames * channels * 2;
        let bytes: Uint8Array;
        if (local?.[path]) {
          const prefix = 'data:audio/wav;base64,';
          if (local[path].length !== prefix.length + Math.ceil(expected / 3) * 4 || !local[path].startsWith(prefix))
            throw Error('Button sound size changed.');
          const wave = atob(local[path].slice(prefix.length));
          if (wave.length !== expected) throw Error('Button sound size changed.');
          bytes = new Uint8Array(expected);
          for (let i = 0; i < expected; i++) bytes[i] = wave.charCodeAt(i);
        } else {
          const response = await fetch(path, { signal: pending.signal });
          if (!response.ok) throw Error('Button sound could not be loaded.');
          const reader = response.body?.getReader();
          if (!reader) throw Error('Button sound has no data.');
          bytes = new Uint8Array(expected);
          let offset = 0;
          try {
            for (;;) {
              const { value, done } = await reader.read();
              if (done) break;
              if (offset + value.length > expected) throw Error('Button sound size changed.');
              bytes.set(value, offset); offset += value.length;
            }
            if (offset !== expected) throw Error('Button sound size changed.');
          } finally { try { await reader.cancel(); } finally { reader.releaseLock(); } }
        }
        pending.signal.throwIfAborted();
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        if (bytes.length !== expected || view.getUint32(0, false) !== 0x52494646 || view.getUint32(4, true) !== expected - 8 ||
          view.getUint32(8, false) !== 0x57415645 || view.getUint32(12, false) !== 0x666d7420 || view.getUint32(16, true) !== 16 ||
          view.getUint16(20, true) !== 1 || view.getUint16(22, true) !== channels || view.getUint32(24, true) !== sampleRate ||
          view.getUint16(34, true) !== 16 || view.getUint32(36, false) !== 0x64617461 || view.getUint32(40, true) !== expected - 44)
          throw Error('Button sound WAV layout changed.');
        const buffer = audio.createBuffer(channels, frames, sampleRate);
        for (let channel = 0; channel < channels; channel++) {
          const samples = buffer.getChannelData(channel);
          for (let frame = 0; frame < frames; frame++) samples[frame] = view.getInt16(44 + (frame * channels + channel) * 2, true) / 32768;
        }
        prepared.push(buffer);
      }
      pending.signal.throwIfAborted();
      request = undefined; buffers = prepared;
      control.textContent = 'Mute button sounds';
    } catch {
      if (pending.signal.aborted) return;
      release(); control.textContent = 'Retry button sounds';
    }
  };
  window.addEventListener('pagehide', release);
  if (embedded) {
    window.addEventListener('splash-app-pause', release);
    document.addEventListener('visibilitychange', () => { if (document.hidden) release(); });
  }
  return (index: number, state: ButtonSoundState) => {
    const id = manifest.bindings[index]?.[state];
    const buffer = id === undefined ? undefined : buffers[id];
    if (!buffer || context?.state !== 'running') return;
    if (sources.size >= 8) stop(sources.values().next().value!);
    const source = context.createBufferSource();
    source.buffer = buffer; source.connect(context.destination); sources.add(source);
    source.onended = () => { sources.delete(source); source.disconnect(); };
    try { source.start(); } catch { release(); control.textContent = 'Retry button sounds'; }
  };
}

export function htmlButtonPlayback(manifest: ReturnType<typeof htmlButtonAudio>, embeddedMedia?: Record<string, string>) {
  const media = embeddedMedia ? JSON.stringify(embeddedMedia).replace(/</g, '\\u003c') : 'localMedia';
  return `(${createHTMLButtonPlayer.toString()})(document.getElementById('button-sounds'),${JSON.stringify(manifest)},${media},${!!embeddedMedia})`;
}
