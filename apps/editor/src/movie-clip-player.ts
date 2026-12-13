import type {
  MovieChange,
  MovieDescriptor,
  MovieInput,
  MovieEventName,
} from '../../../packages/scripting/src/movie-clip';

export function startMovieClipPlayer() {
  const canvas = document.querySelector('canvas') as HTMLCanvasElement & {
    splashPresentScriptFrame?: (frame: number, tick: number, bindings?:Record<string,string>) => void;
    splashPresentAudio?: (frame: number, playing: boolean) => void;
    splashMovieArtwork: {
      apply(changes: MovieChange[]): void;
      clips(): MovieDescriptor[];
      hand(token: string): boolean;
      hit(x: number, y: number): string | undefined;
    };
  };
  const element = document.getElementById('script-program')!;
  const program = JSON.parse(element.textContent!);
  element.remove();
  const url = URL.createObjectURL(new Blob([program.worker], { type: 'text/javascript' }));
  const worker = new Worker(url);
  let frame = 0,
    tick = 0,
    enter = true,
    closed = false,
    pending = false,
    ticking = false;
  let timer: ReturnType<typeof setTimeout>, deadline: ReturnType<typeof setTimeout>;
  const period = 1000 / program.config.fps;
  let nextTick = performance.now() + period;
  const soundControl = document.querySelector<HTMLButtonElement>('#script-sound');
  const soundtrack = soundControl && document.querySelector('audio');
  let audioPlaying = false;
  let audioFrame = -1;
  let playRequest = 0;
  function seekSound(seconds: number) {
    if (!soundtrack || Math.abs(soundtrack.currentTime - seconds) < 0.01) return;
    // A server without byte-range support can restart the file on an unavailable seek.
    const ranges = soundtrack.seekable;
    for (let i = 0; i < ranges.length; i++) {
      if (seconds >= ranges.start(i) && seconds <= ranges.end(i)) {
        soundtrack.currentTime = seconds;
        return;
      }
    }
  }
  function playSound() {
    if (!soundtrack || !soundControl || !audioPlaying) return;
    seekSound(audioFrame * period / 1000);
    const request = ++playRequest;
    void soundtrack.play().then(() => {
      if (request === playRequest) soundControl.hidden = true;
    }, (error: DOMException) => {
      if (request !== playRequest) return;
      soundControl.hidden = false;
      soundControl.disabled = error.name !== 'NotAllowedError';
      soundControl.textContent = soundControl.disabled ? 'Audio unavailable' : 'Enable sound';
    });
  }
  if (soundControl) soundControl.onclick = playSound;
  function syncSound(position: number, playing: boolean) {
    if (!soundtrack || !soundControl) return;
    const seconds = position * period / 1000;
    const jumped = position !== audioFrame && (!playing || position !== audioFrame + 1);
    if (playing !== audioPlaying || jumped ||
        (playing && !soundtrack.paused && Math.abs(soundtrack.currentTime - seconds) > 0.15)) {
      seekSound(seconds);
    }
    audioFrame = position;
    if (playing === audioPlaying) return;
    audioPlaying = playing;
    if (playing) playSound();
    else {
      ++playRequest;
      soundtrack.pause();
      soundControl.hidden = true;
    }
  }
  const events: MovieInput[] = [];
  const stop = () => {
    closed = true;
    ++playRequest;
    soundtrack?.pause();
    clearTimeout(timer);
    clearTimeout(deadline);
    worker.terminate();
    URL.revokeObjectURL(url);
  };
  const fail = (message: string) => {
    stop();
    const error = document.createElement('p');
    error.setAttribute('role', 'alert');
    error.textContent = message;
    canvas.after(error);
  };
  const guard = () => {
    clearTimeout(deadline);
    deadline = setTimeout(() => fail('Movie Clip script stopped responding.'), 5000);
  };
  function send(advance: boolean) {
    if (closed || pending || !canvas.splashPresentScriptFrame) return;
    clearTimeout(timer);
    pending = true;
    ticking = advance;
    guard();
    worker.postMessage({
      frame,
      enter,
      tick: advance,
      clips: canvas.splashMovieArtwork.clips(),
      events: events.splice(0),
    });
  }
  let initialized = false;
  function begin() {
    if (initialized && canvas.splashPresentScriptFrame) send(false);
  }
  worker.onmessage = ({ data }) => {
    clearTimeout(deadline);
    if (data.error) {
      fail(data.error);
      return;
    }
    if (data.ready) {
      initialized = true;
      begin();
      return;
    }
    if (
      !Number.isInteger(data.frame) ||
      data.frame < 0 ||
      data.frame >= program.config.duration ||
      !Array.isArray(data.changes)
    ) {
      fail('Invalid Movie Clip presentation.');
      return;
    }
    pending = false;
    enter = frame !== data.frame;
    frame = data.frame;
    if (ticking) tick++;
    const valid = new Map(canvas.splashMovieArtwork.clips().map((clip) => [clip.token, clip]));
    const changes: MovieChange[] = [];
    function validProperty(
      clip: MovieDescriptor,
      overrides: MovieChange['effects'],
      key: string,
      value: unknown,
    ) {
      const owner = {
        alpha: 'opacity',
        blurX: 'blur',
        blurY: 'blur',
        tintColor: 'tint',
        tintAmount: 'tint',
        blendMode: 'blend',
      } as const;
      if (
        Object.hasOwn(owner, key) &&
        !(
          overrides?.[owner[key as keyof typeof owner]] ??
          clip.appliedEffects.includes(owner[key as keyof typeof owner])
        )
      )
        return false;
      switch (key) {
        case 'visible':
        case 'mouseEnabled':
        case 'mouseChildren':
        case 'buttonMode':
        case 'useHandCursor':
          return typeof value === 'boolean';
        case 'name':
          return typeof value === 'string' && !!value.trim() && value.length <= 200;
        case 'tintColor':
          return typeof value === 'string' && /^#[a-f0-9]{6}$/i.test(value);
        case 'blendMode':
          return program.blendModes.includes(value);
      }
      if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > 1e6)
        return false;
      switch (key) {
        case 'blurX':
        case 'blurY':
          return Number.isInteger(value) && value >= 0 && value <= 256;
        case 'alpha':
        case 'tintAmount':
          return value >= 0 && value <= 1;
        case 'width':
        case 'height':
          return value >= 0;
        default:
          return ['x', 'y', 'rotation', 'scaleX', 'scaleY', 'pivotX', 'pivotY'].includes(key);
      }
    }
    for (const change of data.changes as MovieChange[]) {
      const clip = change && valid.get(change.token);
      if (
        !clip ||
        (change.effects !== undefined &&
          (!change.effects ||
            typeof change.effects !== 'object' ||
            Array.isArray(change.effects) ||
            !Object.entries(change.effects).every(
              ([key, value]) =>
                ['blur', 'tint', 'opacity', 'blend'].includes(key) && typeof value === 'boolean',
            ))) ||
        !change.values ||
        typeof change.values !== 'object' ||
        (change.frame !== undefined &&
          (!Number.isInteger(change.frame) ||
            change.frame < 0 ||
            change.frame >= clip.totalFrames)) ||
        !Object.entries(change.values).every(([key, value]) =>
          validProperty(clip, change.effects, key, value),
        )
      ) {
        fail('Invalid Movie Clip property change.');
        return;
      }
      changes.push(change);
    }
    try {
      canvas.splashMovieArtwork.apply(changes);
      canvas.splashPresentScriptFrame!(frame, tick, data.cameraBindings);
      syncSound(frame, data.playing);
      canvas.splashPresentAudio?.(frame, data.playing);
    } catch (error) {
      fail(String(error));
      return;
    }
    if (ticking) nextTick = Math.max(nextTick + period, performance.now());
    if (enter && ticking) send(false);
    else if (enter) timer = setTimeout(() => send(false), period);
    else if (performance.now() >= nextTick) send(true);
    else if (events.length) send(false);
    else timer = setTimeout(() => send(true), nextTick - performance.now());
  };
  worker.onerror = (e) => fail(e.message);
  canvas.addEventListener('splash-script-artwork', begin, { once: true });
  canvas.tabIndex = 0;
  let over: string | undefined, pressed: string | undefined, focused: string | undefined;
  function queue(type: MovieEventName, token?: string, detail: Partial<MovieInput> = {}) {
    if (token && events.length < 256) {
      events.push({ ...detail, token, type });
      if (initialized && !pending)
        queueMicrotask(() => {
          if (events.length) send(false);
        });
    }
  }
  function pointer(e: MouseEvent) {
    const r = canvas.getBoundingClientRect();
    const stageX = ((e.clientX - r.left) * program.width) / r.width,
      stageY = ((e.clientY - r.top) * program.height) / r.height;
    return {
      token: canvas.splashMovieArtwork?.hit(stageX, stageY),
      detail: {
        stageX,
        stageY,
        button: e.button,
        ctrlKey: e.ctrlKey,
        altKey: e.altKey,
        shiftKey: e.shiftKey,
        pointerId: e instanceof PointerEvent ? e.pointerId : 0,
        pointerType: e instanceof PointerEvent ? e.pointerType : 'mouse',
      },
    };
  }
  canvas.onpointermove = (e) => {
    const { token, detail } = pointer(e);
    canvas.style.cursor = token && canvas.splashMovieArtwork.hand(token) ? 'pointer' : '';
    if (token !== over) {
      queue('mouseOut', over, detail);
      queue('rollOut', over, detail);
      queue('mouseOver', token, detail);
      queue('rollOver', token, detail);
      over = token;
    }
    queue('pointerMove', token, detail);
    queue('mouseMove', token, detail);
  };
  canvas.onpointerleave = () => {
    queue('mouseOut', over);
    queue('rollOut', over);
    over = undefined;
  };
  canvas.onpointerdown = (e) => {
    const { token, detail } = pointer(e);
    pressed = token;
    canvas.setPointerCapture(e.pointerId);
    canvas.focus();
    if (focused !== token) {
      queue('focusOut', focused);
      focused = token;
      queue('focusIn', focused);
    }
    queue('pointerDown', token, detail);
    queue(
      e.button === 2 ? 'rightMouseDown' : e.button === 1 ? 'middleMouseDown' : 'mouseDown',
      token,
      detail,
    );
  };
  canvas.onpointerup = (e) => {
    const { token, detail } = pointer(e);
    queue('pointerUp', token, detail);
    queue(
      e.button === 2 ? 'rightMouseUp' : e.button === 1 ? 'middleMouseUp' : 'mouseUp',
      token,
      detail,
    );
    if (pressed === token)
      queue(
        e.button === 2 ? 'rightClick' : e.button === 1 ? 'middleClick' : 'click',
        token,
        detail,
      );
    else queue('releaseOutside', pressed, detail);
    pressed = undefined;
  };
  canvas.onpointercancel = () => {
    queue('pointerCancel', pressed);
    queue('releaseOutside', pressed);
    pressed = undefined;
  };
  canvas.ondblclick = (e) => {
    const { token, detail } = pointer(e);
    queue('doubleClick', token, detail);
  };
  canvas.onwheel = (e) => {
    const { token, detail } = pointer(e);
    queue('mouseWheel', token, { ...detail, delta: e.deltaY });
  };
  canvas.onblur = () => {
    queue('focusOut', focused);
    focused = undefined;
  };
  canvas.onkeydown = (e) =>
    queue('keyDown', focused, {
      key: e.key,
      altKey: e.altKey,
      ctrlKey: e.ctrlKey,
      shiftKey: e.shiftKey,
    });
  canvas.onkeyup = (e) =>
    queue('keyUp', focused, {
      key: e.key,
      altKey: e.altKey,
      ctrlKey: e.ctrlKey,
      shiftKey: e.shiftKey,
    });
  addEventListener('pagehide', stop, { once: true });
  guard();
  worker.postMessage({ frames: program.frames, config: program.config, collisions:program.collisions });
}
