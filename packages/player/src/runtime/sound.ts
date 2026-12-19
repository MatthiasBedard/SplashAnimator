import type { ClipData } from '../movie';
import { loadBytes } from './assets';
import { core } from './core';
import { Event, EventDispatcher } from './events';
import { clamp } from './geom';
import { getTimer } from './timer';

/** Volume (0 to 1) and position between the speakers (-1 left, 1 right). */
export class SoundTransform {
  constructor(public volume = 1, public pan = 0) {}
}
export interface SoundOptions {
  /** 1 is normal loudness. */
  volume?: number;
  /** -1 left, 0 middle, 1 right. */
  pan?: number;
  /** Speed and pitch: 2 is an octave higher. */
  rate?: number;
  /** Repeat until stopped. */
  loop?: boolean;
  /** Where to start, in milliseconds. */
  start?: number;
  /** Mixer group, such as 'music'. Its volume is `SoundMixer.bus('music').volume`. */
  bus?: string;
}

let ctx: AudioContext | undefined, master: GainNode | undefined;
let volume = 1, muted = false, paused = false;
const playing = new Set<SoundChannel>(), buses = new Map<string, Bus>();
/** Starts that wait for the first click or key: browsers keep a page silent until then. */
let waiting: (() => void)[] = [];

function audio(): AudioContext {
  if (!ctx) {
    ctx = new AudioContext({ latencyHint: 'interactive' });
    master = ctx.createGain();
    master.connect(ctx.destination);
    level();
    for (const type of ['pointerdown', 'pointerup', 'keydown', 'touchend']) window.addEventListener(type, unlock, true);
  }
  return ctx;
}
function unlock(): void {
  if (!ctx || ctx.state === 'running' || paused) return;
  void ctx.resume().then(() => {
    for (const start of waiting.splice(0)) start();
  });
}
function level(): void {
  if (master) master.gain.value = muted ? 0 : volume;
}
type Bus = { volume: number; muted: boolean; node: GainNode | undefined };
function busOf(name: string): Bus {
  let bus = buses.get(name);
  if (!bus) buses.set(name, (bus = { volume: 1, muted: false, node: undefined }));
  return bus;
}
function output(name: string): AudioNode {
  if (!name) return master!;
  const bus = busOf(name);
  if (!bus.node) {
    bus.node = audio().createGain();
    bus.node.gain.value = bus.muted ? 0 : bus.volume;
    bus.node.connect(master!);
  }
  return bus.node;
}

/** All sound together. */
export const SoundMixer = {
  get volume(): number { return volume; },
  set volume(v: number) { volume = Math.max(0, v); level(); },
  get muted(): boolean { return muted; },
  set muted(v: boolean) { muted = v; level(); },
  stopAll(): void { for (const channel of [...playing]) channel.stop(); },
  /** A group of sounds with its own volume. Put a sound in it with `play({ bus: 'music' })`. */
  bus: (name: string): { volume: number; muted: boolean } => ({
    get volume() { return busOf(name).volume; },
    set volume(v) { const b = busOf(name); b.volume = v; if (b.node) b.node.gain.value = b.muted ? 0 : v; },
    get muted() { return busOf(name).muted; },
    set muted(v) { const b = busOf(name); b.muted = v; if (b.node) b.node.gain.value = v ? 0 : b.volume; },
  }),
};

/** One playing of a sound. Sends 'soundComplete' at its end. */
export class SoundChannel extends EventDispatcher {
  /** @internal */ _node: AudioBufferSourceNode | undefined;
  private _gain: GainNode | undefined;
  private _pan: StereoPannerNode | undefined;
  private _began = 0;
  private _from = 0;
  private _done = false;
  private _rate: number;
  /** @internal */
  constructor(private _options: SoundOptions) {
    super();
    this._rate = _options.rate ?? 1;
    playing.add(this);
  }
  get isPlaying(): boolean { return !this._done; }
  get volume(): number { return this._options.volume ?? 1; }
  set volume(v: number) {
    this._options.volume = Math.max(0, v);
    if (!this._gain) return;
    this._gain.gain.cancelScheduledValues(0);
    this._gain.gain.value = this._options.volume;
  }
  get pan(): number { return this._options.pan ?? 0; }
  set pan(v: number) {
    this._options.pan = clamp(v, -1, 1);
    if (this._pan) this._pan.pan.value = this._options.pan;
    else if (this._gain && v) this._connect();
  }
  get rate(): number { return this._rate; }
  set rate(v: number) {
    this._from = this.position / 1000;
    this._began = ctx?.currentTime ?? 0;
    this._rate = v;
    if (this._node) this._node.playbackRate.value = v;
  }
  /** Milliseconds into the sound. */
  get position(): number { return this._node ? (this._from + (ctx!.currentTime - this._began) * this._rate) * 1000 : this._from * 1000; }
  get soundTransform(): SoundTransform { return new SoundTransform(this.volume, this.pan); }
  set soundTransform(v: SoundTransform) { this.volume = v.volume; this.pan = v.pan; }
  stop(): void {
    this._done = true;
    playing.delete(this);
    if (!this._node) return;
    this._node.onended = null;
    this._node.stop();
    this._node.disconnect();
    this._node = undefined;
  }
  /** Change the volume over time, then stop if it reaches 0. */
  fadeTo(target: number, milliseconds: number): void {
    const gain = this._gain?.gain;
    if (gain) {
      const now = ctx!.currentTime;
      gain.cancelScheduledValues(now);
      gain.setValueAtTime(gain.value, now);
      gain.linearRampToValueAtTime(target, now + milliseconds / 1000);
    }
    this._options.volume = target;
    if (target === 0 && this._node) this._node.stop(ctx!.currentTime + milliseconds / 1000);
  }
  fadeOut(milliseconds = 500): void { this.fadeTo(0, milliseconds); }
  /** @internal */
  _start(buffer: AudioBuffer, clip?: ClipData, offset = 0): void {
    if (this._done) return;
    const audioContext = audio(), node = audioContext.createBufferSource(), { loop, start = 0 } = this._options;
    node.buffer = buffer;
    node.playbackRate.value = this._rate;
    this._gain = audioContext.createGain();
    this._gain.gain.value = this.volume;
    let head: AudioNode = node;
    const from = clip ? clip.from : 0, to = clip?.to ?? buffer.duration, length = Math.max(0.001, to - from);
    const loops = clip?.endless || loop ? Infinity : (clip?.loops ?? 1), now = audioContext.currentTime;
    this._node = node;
    this._connect();
    if (clip) {
      const passes = Math.min(loops, 200);
      const shape = (param: AudioParam, points: [number, number][]) => {
        for (let pass = Math.floor(offset / length); pass < passes; pass++) {
          const zero = now + pass * length - offset;
          points.forEach(([at, value], i) => {
            const when = zero + at;
            if (when <= now) {
              // Started inside the curve: begin where it is now.
              const next = points[i + 1], t = next ? (now - when) / (next[0] - at || 1) : 2;
              if (t >= 0 && (t < 1 || !next)) param.setValueAtTime(next ? value + (next[1] - value) * t : value, now);
            } else if (i) param.linearRampToValueAtTime(value, when);
            else param.setValueAtTime(value, when);
          });
        }
      };
      if (clip.env) {
        const gain = audioContext.createGain();
        shape(gain.gain, clip.env);
        head.connect(gain);
        head = gain;
      }
      if (clip.envL || clip.envR) {
        const split = audioContext.createChannelSplitter(2), merge = audioContext.createChannelMerger(2), stereo = audioContext.createGain();
        // A mono sound goes to both sides first.
        stereo.channelCount = 2;
        stereo.channelCountMode = 'explicit';
        head.connect(stereo);
        stereo.connect(split);
        [clip.envL, clip.envR].forEach((points, side) => {
          const gain = audioContext.createGain();
          if (points) shape(gain.gain, points);
          split.connect(gain, side);
          gain.connect(merge, 0, side);
        });
        head = merge;
      }
    }
    head.connect(this._gain);
    this._began = now;
    this._from = clip ? from + (offset % length) : start / 1000;
    if (loops > 1) {
      node.loop = true;
      node.loopStart = from;
      node.loopEnd = to;
      node.start(0, this._from);
      if (loops < Infinity) node.stop(now + (loops * length - offset) / this._rate);
    } else if (clip) node.start(0, this._from, Math.max(0, length - offset));
    else node.start(0, this._from);
    // A clip may end at a frame of its timeline before the sound does.
    if (clip?.stop !== undefined && clip.sync !== 'stream') node.stop(now + clip.stop / core.movie!.fps);
    node.onended = () => {
      this._node = undefined;
      this._done = true;
      playing.delete(this);
      this.dispatchEvent(new Event('soundComplete'));
    };
  }
  private _connect(): void {
    const gain = this._gain!, out = output(this._options.bus ?? '');
    gain.disconnect();
    if (!this.pan) {
      gain.connect(out);
      return;
    }
    this._pan ??= audio().createStereoPanner();
    this._pan.pan.value = this.pan;
    gain.connect(this._pan);
    this._pan.connect(out);
  }
}

const decoded = new Map<string, Promise<AudioBuffer>>();
const ready = new Map<string, AudioBuffer>();
let quiet: OfflineAudioContext | undefined;
// Effects are ready before they are needed. Music is decoded when it is first played.
core.start.push(() => {
  for (const { src, length } of core.movie!.sounds) if (length < 10) decode(src).catch(() => {});
});
function decode(src: string): Promise<AudioBuffer> {
  let buffer = decoded.get(src);
  if (!buffer) {
    // Decoding before the first click must not start the real audio output.
    buffer = loadBytes(src).then((bytes) => (ctx ?? (quiet ??= new OfflineAudioContext(1, 1, 48000))).decodeAudioData(bytes));
    decoded.set(src, buffer);
    buffer.then((b) => ready.set(src, b), (error) => core.report(error));
  }
  return buffer;
}

/** A short sound made from numbers, for `Sound.tone`. */
export interface ToneOptions {
  wave?: 'square' | 'sine' | 'triangle' | 'sawtooth' | 'noise';
  /** Pitch in hertz at the start: 440 is the A above middle C. */
  from?: number;
  /** Pitch at the end. The same as the start by default. */
  to?: number;
  /** Milliseconds. */
  length?: number;
  volume?: number;
}
let tones = 0;
/** A sound from the library, by link name, or from a web address. `new Sound('Jump').play();` */
export class Sound extends EventDispatcher {
  private _src: string;
  private _length = 0;
  constructor(nameOrUrl: string) {
    super();
    const link = core.movie!.links[nameOrUrl];
    if (link?.[0] === 'sound') ({ src: this._src, length: this._length } = core.movie!.sounds[link[1]]);
    else if (/[./:]/.test(nameOrUrl)) this._src = nameOrUrl;
    else {
      const names = Object.keys(core.movie!.links).filter((name) => core.movie!.links[name][0] === 'sound');
      throw Error(`The library has no sound with the link name "${nameOrUrl}".${names.length ? ` There is ${names.join(', ')}.` : ' Set a link name in the Library panel.'}`);
    }
    void decode(this._src).then(() => this.dispatchEvent(new Event('complete')), () => {});
  }
  /**
   * Make a sound effect without a file: jumps, coins, shots and clicks.
   * `const jump = Sound.tone({ from: 300, to: 700, length: 140 }); jump.play();`
   */
  static tone({ wave = 'square', from = 440, to = from, length = 120, volume = 0.3 }: ToneOptions = {}): Sound {
    const rate = 44100, n = Math.max(1, Math.round((length / 1000) * rate)), buffer = new AudioBuffer({ length: n, sampleRate: rate }), data = buffer.getChannelData(0);
    let phase = 0, noise = 0;
    for (let i = 0; i < n; i++) {
      const t = i / n, step = (from * (to / from) ** t) / rate, before = phase;
      phase = (phase + step) % 1;
      if (wave === 'noise' && phase < before) noise = Math.random() * 2 - 1;
      const v = wave === 'sine' ? Math.sin(phase * Math.PI * 2) : wave === 'triangle' ? 1 - Math.abs(phase * 4 - 2) : wave === 'sawtooth' ? phase * 2 - 1 : wave === 'noise' ? noise : phase < 0.5 ? 1 : -1;
      // A few samples to fade in, so it doesn't click, and a tail that dies away.
      data[i] = v * volume * Math.min(1, i / 60) * (1 - t) ** 1.5;
    }
    const src = `tone:${++tones}`;
    decoded.set(src, Promise.resolve(buffer));
    ready.set(src, buffer);
    return new Sound(src);
  }
  /** Milliseconds. A sound from a web address has 0 until it is loaded. */
  get length(): number { return (ready.get(this._src)?.duration ?? this._length) * 1000; }
  /**
   * Play it and get the channel that controls this playing.
   * `play({ volume: 0.5, loop: true })`, or as in ActionScript `play(startMilliseconds, loops)`.
   */
  play(options?: SoundOptions): SoundChannel;
  play(startTime: number, loops?: number, transform?: SoundTransform): SoundChannel;
  play(options: SoundOptions | number = {}, loops = 0, transform?: SoundTransform): SoundChannel {
    if (typeof options === 'number') options = { start: options, loop: loops > 1000, volume: transform?.volume, pan: transform?.pan };
    const channel = new SoundChannel({ ...options });
    const clip = !options.loop && loops > 1 ? ({ from: 0, loops } as ClipData) : undefined;
    begin(this._src, channel, (buffer) => channel._start(buffer, clip), !!options.loop);
    return channel;
  }
}
/** Start when the sound is decoded and the browser allows sound. */
function begin(src: string, channel: SoundChannel, start: (buffer: AudioBuffer) => void, long: boolean): void {
  const at = getTimer(), go = (buffer: AudioBuffer) => {
    if (audio().state === 'running' || paused) start(buffer);
    else waiting.push(() => {
      // Music begins late; a short effect from before the first click is over.
      if (long || buffer.duration > 4 || getTimer() - at < 300) start(buffer);
      else channel.stop();
    });
  };
  const now = ready.get(src);
  if (now) go(now);
  else void decode(src).then(go, () => channel.stop());
}

// ---- Sounds on timelines

type Running = { clip: object; data: ClipData; channel: SoundChannel };
let running: Running[] = [];
core.playIndex = (index) => {
  const channel = new SoundChannel({}), { src } = core.movie!.sounds[index];
  begin(src, channel, (buffer) => channel._start(buffer), false);
};
core.clipSound = (clip, frame, from) => {
  const list: ClipData[] | undefined = clip._symbol?.clips;
  if (!list) return;
  if (frame < 0) {
    stop((r) => r.clip === clip && r.data.sync === 'stream');
    return;
  }
  const { fps, sounds } = core.movie!;
  for (const data of list) {
    const ours = running.find((r) => r.clip === clip && r.data === data && r.channel.isPlaying);
    if (data.sync !== 'stream') {
      if (data.frame !== frame || (data.sync === 'start' && running.some((r) => r.data.s === data.s && r.channel.isPlaying))) continue;
      play(clip, data, 0);
      continue;
    }
    const length = (data.to ?? sounds[data.s].length) - data.from, offset = (frame - data.frame) / fps;
    const total = data.endless ? Infinity : length * (data.loops ?? 1);
    const inside = frame >= data.frame && offset < total && (data.stop === undefined || frame < data.frame + data.stop);
    const jumped = frame !== from + 1;
    if (ours && (!inside || jumped)) stop((r) => r === ours);
    if (inside && (!ours || jumped)) play(clip, data, offset);
  }
};
function play(clip: object, data: ClipData, offset: number): void {
  const channel = new SoundChannel({ volume: data.gain, pan: data.pan });
  running = running.filter((r) => r.channel.isPlaying);
  running.push({ clip, data, channel });
  const asked = getTimer();
  begin(core.movie!.sounds[data.s].src, channel, (buffer) => {
    // Sound that follows the timeline keeps its place when it could not start at once.
    const late = data.sync === 'stream' ? (getTimer() - asked) / 1000 : 0;
    channel._start(buffer, data, offset + (late > 0.05 ? late : 0));
  }, !!data.endless || data.sync === 'stream');
}
function stop(which: (r: Running) => boolean): void {
  running = running.filter((r) => {
    if (!which(r)) return true;
    r.channel.stop();
    return false;
  });
}
// A stopped timeline silences the sounds that follow it.
core.hooks.settle.push((inTick) => {
  if (inTick && running.length) stop((r) => r.data.sync === 'stream' && !(r.clip as { _playing: boolean })._playing);
});
core.hooks.pause.push((now) => {
  paused = now;
  if (now) void ctx?.suspend();
  else void ctx?.resume();
});
core.start.push(() => {
  for (const { src } of core.movie!.sounds) void decode(src);
});
core.hooks.reset.push(() => {
  for (const channel of [...playing]) channel.stop();
  if (typeof window !== 'undefined') for (const type of ['pointerdown', 'pointerup', 'keydown', 'touchend']) window.removeEventListener(type, unlock, true);
  void ctx?.close();
  ctx = master = undefined;
  running = [];
  waiting = [];
  buses.clear();
  decoded.clear();
  ready.clear();
  volume = 1;
  muted = paused = false;
});
