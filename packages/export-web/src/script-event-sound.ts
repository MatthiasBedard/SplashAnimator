import type { decodeEventBuffer, htmlEventAudio } from './html-soundtrack';

// Embedded in exported pages. The script worker owns the playhead, including holds and jumps.
export async function prepareScriptEventSound(canvas: HTMLCanvasElement, fps: number,
  manifest: ReturnType<typeof htmlEventAudio>, local: Record<string, string> | undefined,
  decode: typeof decodeEventBuffer) {
  const enable = document.querySelector<HTMLButtonElement>('#enable-script-audio')!;
  const stopEvents = document.querySelector<HTMLButtonElement>('#stop-event-sounds')!;
  const context = new AudioContext({ sampleRate: manifest.sampleRate });
  const controller = new AbortController();
  const output = context.createGain();
  output.gain.value = manifest.gain;
  output.connect(context.destination);
  const voices = new Map<AudioBufferSourceNode, {group?: number; stopFrame?: number}>();
  let track: AudioBufferSourceNode | undefined;
  let origin = 0, current = -1, presented = -1, playing = false;
  function stop(node: AudioBufferSourceNode) {
    node.onended = null;
    node.stop();
    node.disconnect();
    voices.delete(node);
  }
  stopEvents.onclick = () => {
    for (const node of voices.keys()) stop(node);
    stopEvents.disabled = true;
  };
  const resume = () => {
    if (context.state === 'suspended') void context.resume().catch(() => { enable.hidden = false; });
  };
  canvas.addEventListener('pointerdown', resume);
  canvas.addEventListener('keydown', resume);
  enable.onclick = resume;
  function release() {
    controller.abort();
    canvas.removeEventListener('pointerdown', resume);
    canvas.removeEventListener('keydown', resume);
    context.onstatechange = null;
    void context.close().catch(() => {});
  }
  window.addEventListener('pagehide', release, {once:true});
  try {
    const main = await decode(context, manifest.main, manifest, local, controller.signal);
    const decoded = new Map([[manifest.main.path, main]]);
    const cues = new Map<number, {index: number; buffer: AudioBuffer}[]>();
    for (const [index, cue] of manifest.cues.entries()) {
      const frame = Math.round(cue.startSample * fps / manifest.sampleRate);
      const list = cues.get(frame) ?? [];
      let buffer = decoded.get(cue.path);
      if (!buffer) {
        buffer = await decode(context, cue, manifest, local, controller.signal);
        decoded.set(cue.path, buffer);
      }
      list.push({index, buffer});
      cues.set(frame, list);
    }
    function source(buffer: AudioBuffer, offset = 0) {
      const node = context.createBufferSource();
      node.buffer = buffer;
      node.connect(output);
      node.start(0, offset);
      return node;
    }
    function present() {
      if (current < 0 || controller.signal.aborted) return;
      enable.hidden = context.state === 'running' || (!playing && !cues.has(current));
      if (context.state !== 'running') return;
      const seconds = current / fps;
      const jump = current !== presented && current !== presented + 1;
      if (track && (!playing || jump || Math.abs(context.currentTime - origin - seconds) > 0.15)) {
        stop(track);
        track = undefined;
      }
      if (playing && !track && seconds < main.duration) {
        track = source(main, seconds);
        origin = context.currentTime - seconds;
      }
      if (current !== presented) {
        for (const [node, voice] of voices) if (voice.stopFrame === current) stop(node);
        for (const {index, buffer} of cues.get(current) ?? []) {
          const cue = manifest.cues[index];
          if (cue.ifIdle && [...voices.values()].some(v => v.group === cue.assetGroup)) continue;
          const node = source(buffer);
          voices.set(node, {group: cue.assetGroup, stopFrame: cue.stopSample === undefined ? undefined :
            Math.round(cue.stopSample * fps / manifest.sampleRate)});
          node.onended = () => { node.disconnect(); voices.delete(node); stopEvents.disabled = !voices.size; };
        }
        presented = current;
        stopEvents.disabled = !voices.size;
      }
    }
    context.onstatechange = present;
    return (frame: number, running: boolean) => { current = frame; playing = running; present(); };
  } catch (error) {
    release();
    throw error;
  }
}
