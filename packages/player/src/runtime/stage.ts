import type { Mat } from '../movie';
import { core, guard } from './core';
import { DisplayObjectContainer, live, type InteractiveObject } from './display';
import { broadcast, Event, FocusEvent, UpdateEvent } from './events';
import { clamp, Rectangle, toCss, toRgb, type Color } from './geom';
import { makeSymbol, playing, runScripts, type MovieClip } from './movieclip';

/** How the movie fits its window. */
export type ScaleMode =
  /** As large as fits, keeping its shape. */
  | 'showAll'
  /** Fills the window, cutting off what sticks out. */
  | 'noBorder'
  /** Fills the window by stretching. */
  | 'exactFit'
  /** Not scaled: `stageWidth` and `stageHeight` follow the window. */
  | 'noScale';
export const StageScaleMode = { SHOW_ALL: 'showAll', NO_BORDER: 'noBorder', EXACT_FIT: 'exactFit', NO_SCALE: 'noScale' } as const;
export type StageQuality = 'low' | 'medium' | 'high' | 'best';

/** What draws the stage. WebGL today; another renderer only has to do this. @internal */
export interface Renderer {
  /** Draw the stage. `view` maps stage pixels to canvas pixels. */
  render(stage: Stage, view: Mat, background: number): void;
  resize(width: number, height: number): void;
  readonly stats: { draws: number; objects: number; textures: number };
  dispose(): void;
}

/** The area the movie plays in. There is one: use the global `stage`. */
export class Stage extends DisplayObjectContainer {
  /** The main timeline of the scene playing. `root` is the same object. */
  scene: MovieClip = null as unknown as MovieClip;
  /** Draw a ring around the object the Tab key moved to. */
  stageFocusRect = true;
  /** Speed of everything that uses time: 0.5 is slow motion, 0 freezes. */
  timeScale = 1;
  /** Pause while the page is hidden. */
  pauseWhenHidden = true;
  /** What a camera on the timeline looks at when its target is a variable: `stage.cameraTargets.player = 'hero'`. */
  cameraTargets: Record<string, string> = {};
  /** Frames drawn in the last second. */
  readonly fps: number = 0;
  /** @internal */ _canvas: HTMLCanvasElement | undefined;
  /** @internal */ _renderer: Renderer | undefined;
  /** @internal */ pointerX = 0;
  /** @internal */ pointerY = 0;
  /** @internal */ dragged: { _drag: ((x: number, y: number) => void) | null; stopDrag(): void } | null = null;
  /** Stage pixels to canvas pixels. @internal */
  _view: Mat = [1, 0, 0, 1, 0, 0];
  /** @internal */ _w = 0;
  /** @internal */ _h = 0;
  /** @internal */ _sceneIndex = 0;
  private _rate = 24;
  private _back = 0xffffff;
  private _mode: ScaleMode = 'showAll';
  private _grade: StageQuality = 'high';
  private _focused: InteractiveObject | null = null;
  private _raf = 0;
  private _last = 0;
  private _wait = 0;
  private _paused = false;
  private _hidden = false;
  private _drawn = -1;
  private _frames = 0;
  private _counted = 0;
  private _updating = new UpdateEvent('update');
  private _observer: ResizeObserver | undefined;

  /** Width of the visible stage in movie pixels. */
  get stageWidth(): number { return this._w; }
  get stageHeight(): number { return this._h; }
  get width(): number { return this._w; }
  get height(): number { return this._h; }
  /** Timeline frames per second. */
  get frameRate(): number { return this._rate; }
  set frameRate(v: number) { this._rate = clamp(v, 0.01, 240); }
  get color(): Color { return this._back; }
  set color(v: Color) {
    this._back = toRgb(v);
    if (this._canvas) this._canvas.style.background = toCss(this._back);
    this._touch();
  }
  get scaleMode(): ScaleMode { return this._mode; }
  set scaleMode(v: ScaleMode) { this._mode = v; this._fit(); }
  /** 'low' draws at half size, 'medium' at one to one, 'high' at the screen's resolution up to double, 'best' without a limit. */
  get quality(): StageQuality { return this._grade; }
  set quality(v: StageQuality) { this._grade = v; this._fit(); }
  /** Name of the scene playing. */
  get currentScene(): string { return core.movie?.scenes[this._sceneIndex]?.[0] ?? ''; }
  get scenes(): string[] { return (core.movie?.scenes ?? []).map(([name]) => name); }
  /** The object that keyboard events go to first. */
  get focus(): InteractiveObject | null { return this._focused; }
  set focus(v: InteractiveObject | null) {
    const was = this._focused;
    if (v === was) return;
    this._focused = v;
    was?.dispatchEvent(new FocusEvent('focusOut', true));
    v?.dispatchEvent(new FocusEvent('focusIn', true));
  }
  get paused(): boolean { return this._paused; }
  /** Stop time: timelines, updates, timers and sounds wait. */
  pause(): void { this._setPaused(true, this._hidden); }
  resume(): void { this._setPaused(false, this._hidden); }

  get fullscreen(): boolean { return typeof document !== 'undefined' && !!document.fullscreenElement; }
  /** Browsers only allow this while handling a click or key press. */
  set fullscreen(on: boolean) {
    if (on === this.fullscreen) return;
    const done = on ? this._canvas?.parentElement?.requestFullscreen?.() : document.exitFullscreen();
    done?.catch(() => {});
  }
  /** ActionScript's way: 'fullScreen' or 'normal'. */
  get displayState(): 'normal' | 'fullScreen' { return this.fullscreen ? 'fullScreen' : 'normal'; }
  set displayState(v: 'normal' | 'fullScreen') { this.fullscreen = v === 'fullScreen'; }

  /** Open a scene by name or number (1 is the first). */
  gotoScene(scene: string | number, frame: number | string = 1): void {
    const scenes = core.movie!.scenes;
    const index = typeof scene === 'number' ? scene - 1 : scenes.findIndex(([name]) => name === scene);
    if (!scenes[index]) throw Error(`There is no scene "${scene}".`);
    this._open(index);
    if (frame !== 1) this.scene.gotoAndPlay(frame);
  }
  nextScene(): void { this._open(Math.min(this._sceneIndex + 1, core.movie!.scenes.length - 1)); }
  prevScene(): void { this._open(Math.max(this._sceneIndex - 1, 0)); }

  /** @internal */ _isStage(): boolean { return true; }
  /** @internal */ _world(): Mat { return [1, 0, 0, 1, 0, 0]; }
  /** @internal */
  _open(index: number): void {
    const old = this.scene;
    if (old?.parent === this) this.removeChild(old);
    this._sceneIndex = index;
    this.scene = makeSymbol(core.movie!.scenes[index][1]);
    this.scene.name ||= 'root';
    this.addChildAt(this.scene, 0);
    if (old) this.dispatchEvent(new Event('sceneChange'));
  }
  /** @internal */
  _endOfScene(): void {
    this._open((this._sceneIndex + 1) % core.movie!.scenes.length);
  }
  /** @internal */
  _start(canvas: HTMLCanvasElement | undefined, renderer: Renderer | undefined): void {
    const movie = core.movie!;
    this._canvas = canvas;
    this._renderer = renderer;
    this._onStage = true;
    this._rate = movie.fps;
    this.color = movie.background;
    this._w = movie.width;
    this._h = movie.height;
    if (canvas) {
      this._observer = new ResizeObserver(() => this._fit());
      this._observer.observe(canvas.parentElement!);
      document.addEventListener('visibilitychange', this._shown);
      document.addEventListener('fullscreenchange', this._full);
      window.addEventListener('blur', this._blur);
      window.addEventListener('focus', this._blur);
      this._fit();
    }
  }
  /** Begin playing. @internal */
  _play(run: boolean, main: () => void): void {
    this._open(0);
    guard(main, undefined);
    runScripts();
    this._draw();
    if (run) this._raf = requestAnimationFrame(this._loop);
  }
  /** @internal */
  _restart(): void { this._wait = this._last = 0; this.timeScale = 1; }
  /** @internal */
  _stop(): void {
    if (!this._canvas) return;
    cancelAnimationFrame(this._raf);
    this._observer?.disconnect();
    document.removeEventListener('visibilitychange', this._shown);
    document.removeEventListener('fullscreenchange', this._full);
    window.removeEventListener('blur', this._blur);
    window.removeEventListener('focus', this._blur);
    this._renderer?.dispose();
  }
  private _loop = (now: number): void => {
    this._raf = requestAnimationFrame(this._loop);
    const delta = this._last ? (now - this._last) / 1000 : 0;
    this._last = now;
    this._frames++;
    if (now - this._counted >= 1000) {
      (this as { fps: number }).fps = Math.round((this._frames * 1000) / (now - this._counted));
      this._counted = now;
      this._frames = 0;
    }
    // After a long stall carry on from where the movie was instead of racing to catch up.
    if (this._paused || this._hidden) this._draw();
    else this._step(Math.min(delta, 0.1));
  };
  /** Move time on and draw. Deterministic: the same steps give the same movie. @internal */
  _step(delta: number): void {
    for (const poll of core.hooks.poll) poll();
    delta *= this.timeScale;
    core.time += delta;
    core.delta = delta;
    // A screen running at (a multiple of) the movie's rate gives exactly one tick each time,
    // despite small differences between refreshes.
    const ticks = delta * this._rate, whole = Math.round(ticks);
    this._wait += whole && Math.abs(ticks - whole) < 0.1 ? whole : ticks;
    for (let i = 0; this._wait >= 0.98; i++) {
      if (i === 4) {
        this._wait = 0;
        break;
      }
      this._wait = Math.max(0, this._wait - 1);
      this._tick();
    }
    for (const update of core.hooks.update) update(delta);
    const event = this._updating;
    event.delta = delta;
    event.time = core.time;
    broadcast(event);
    if (live.onUpdate.size) for (const object of Array.from(live.onUpdate)) if (object._onStage) guard(object.onUpdate!, object, delta);
    runScripts();
    for (const settle of core.hooks.settle) settle(false);
    this._draw();
  }
  /** One timeline frame. @internal */
  _tick(): void {
    core.tick++;
    core.inTick = true;
    for (const clip of Array.from(playing)) if (clip._onStage) clip._advance();
    broadcast(new Event('enterFrame'));
    if (live.onEnterFrame.size) for (const object of Array.from(live.onEnterFrame)) if (object._onStage) guard(object.onEnterFrame!, object);
    runScripts();
    broadcast(new Event('exitFrame'));
    if (live.onExitFrame.size) for (const object of Array.from(live.onExitFrame)) if (object._onStage) guard(object.onExitFrame!, object);
    for (const settle of core.hooks.settle) settle(true);
    core.inTick = false;
  }
  /** @internal */
  _draw(): void {
    core.lens?.update();
    if (!this._renderer || this._changed === this._drawn) return;
    this._drawn = this._changed;
    this._renderer.render(this, this._view, this._back);
    core.paint++;
  }
  /** Draw even if nothing seems to have changed. @internal */
  _redraw(): void { this._drawn = -1; }
  /** @internal */
  _fit(): void {
    const canvas = this._canvas, box = canvas?.parentElement;
    if (!canvas || !box || !core.movie) return;
    const { width, height } = core.movie, w = box.clientWidth || width, h = box.clientHeight || height;
    const screen = globalThis.devicePixelRatio || 1;
    const ratio = this._grade === 'low' ? 0.5 : this._grade === 'medium' ? 1 : this._grade === 'high' ? Math.min(2, screen) : screen;
    let sx = w / width, sy = h / height, cw = w, ch = h;
    if (this._mode === 'showAll') {
      sx = sy = Math.min(sx, sy);
      cw = width * sx;
      ch = height * sy;
    } else if (this._mode === 'noBorder') sx = sy = Math.max(sx, sy);
    else if (this._mode === 'noScale') sx = sy = 1;
    const pw = Math.max(1, Math.round(cw * ratio)), ph = Math.max(1, Math.round(ch * ratio));
    const free = this._mode === 'noScale';
    if (free && (this._w !== w || this._h !== h)) {
      this._w = w;
      this._h = h;
    } else if (!free) {
      this._w = width;
      this._h = height;
    }
    // Whole canvas pixels decide the final scale, so artwork at 100% stays sharp.
    const kx = this._mode === 'showAll' ? pw / width : sx * ratio, ky = this._mode === 'showAll' ? ph / height : sy * ratio;
    this._view = [kx, 0, 0, ky, free ? 0 : (pw - width * kx) / 2, free ? 0 : (ph - height * ky) / 2];
    canvas.style.width = cw + 'px';
    canvas.style.height = ch + 'px';
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
      this._renderer?.resize(pw, ph);
    }
    this._touch();
    this._redraw();
    this.dispatchEvent(new Event('resize'));
    if (this._paused || this._hidden) this._draw();
  }
  /** The part of the movie that can be seen: less than the whole stage with 'noBorder'. */
  get visibleBounds(): Rectangle {
    const v = this._view, c = this._canvas;
    return c ? new Rectangle(-v[4] / v[0], -v[5] / v[3], c.width / v[0], c.height / v[3]) : new Rectangle(0, 0, this._w, this._h);
  }
  private _setPaused(paused: boolean, hidden: boolean): void {
    const was = this._paused || this._hidden;
    this._paused = paused;
    this._hidden = hidden;
    const now = paused || hidden;
    if (now !== was) for (const hook of core.hooks.pause) hook(now);
    if (!now) this._last = 0;
  }
  private _shown = (): void => {
    this._setPaused(this._paused, document.hidden && this.pauseWhenHidden);
  };
  private _full = (): void => {
    this._fit();
    this.dispatchEvent(new Event('fullScreen'));
  };
  private _blur = (e: { type: string }): void => {
    broadcast(new Event(e.type === 'blur' ? 'deactivate' : 'activate'));
  };
}
/** The stage the movie plays on. */
export const stage: Stage = new Stage();
core.stage = stage;
core.hooks.reset.push(() => {
  stage.scene = null as unknown as MovieClip;
  stage.removeChildren();
  stage._events?.clear();
  stage._onStage = false;
  stage.cameraTargets = {};
  stage._restart();
  core.time = core.delta = 0;
});
