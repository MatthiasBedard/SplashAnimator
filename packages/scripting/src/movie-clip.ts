import type { BlendMode } from '../../document/src/blend-modes';
export const movieClipEvents = [
  'click',
  'doubleClick',
  'mouseDown',
  'mouseUp',
  'mouseMove',
  'mouseOver',
  'mouseOut',
  'rollOver',
  'rollOut',
  'rightClick',
  'rightMouseDown',
  'rightMouseUp',
  'middleClick',
  'middleMouseDown',
  'middleMouseUp',
  'pointerDown',
  'pointerUp',
  'pointerMove',
  'pointerCancel',
  'releaseOutside',
  'mouseWheel',
  'keyDown',
  'keyUp',
  'focusIn',
  'focusOut',
  'enterFrame',
  'addedToStage',
  'removedFromStage',
] as const;
export type MovieEventName = (typeof movieClipEvents)[number];
export interface MovieValues {
  name: string;
  mouseChildren: boolean;
  buttonMode: boolean;
  useHandCursor: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  alpha: number;
  blurX: number;
  blurY: number;
  tintColor: string;
  tintAmount: number;
  blendMode: BlendMode | 'normal';
  scaleX: number;
  scaleY: number;
  pivotX: number;
  pivotY: number;
  visible: boolean;
  mouseEnabled: boolean;
}
export interface MovieDescriptor extends MovieValues {
  token: string;
  parentToken?: string;
  id: string;
  name: string;
  symbolId: string;
  layerId: string;
  currentFrame: number;
  totalFrames: number;
  labels?: ReadonlyArray<{ name: string; frame: number }>;
}
export interface MovieInput {
  token: string;
  type: MovieEventName;
  stageX?: number;
  stageY?: number;
  key?: string;
  button?: number;
  delta?: number;
  shiftKey?: boolean;
  altKey?: boolean;
  ctrlKey?: boolean;
  pointerId?: number;
  pointerType?: string;
}
export interface MovieChange {
  token: string;
  values: Partial<MovieValues>;
  frame?: number;
}
export interface MovieStep {
  clips: MovieDescriptor[];
  events: MovieInput[];
  tick: boolean;
  frame: number;
  enter: boolean;
}
type Handler = (event: object) => void;
// Serialized into QuickJS. Keep all executable dependencies inside the factory.
export function createMovieStage(events: readonly string[], blends: readonly string[]) {
  let registeringFrame: number | undefined;
  function create(desc: MovieDescriptor) {
    const values: Partial<MovieValues> = {};
    const listeners = new Map<string, Set<Handler>>();
    const slots = new Map<string, Handler[]>();
    const counts = new Map<string, number>();
    let frame: number | undefined,
      playing = true,
      active = true;
    const valid = (type: string) => {
      if (!events.includes(type)) throw Error('Unknown Movie Clip event: ' + type);
    };
    function seek(target: number | string) {
      const value =
        typeof target === 'string'
          ? desc.labels?.find((label) => label.name === target)?.frame
          : target;
      if (value === undefined) throw Error('Unknown Movie Clip frame label.');
      if (!Number.isInteger(value) || value < 0 || value >= desc.totalFrames)
        throw Error('Movie Clip frame is outside the timeline.');
      frame = value;
    }
    const api = {
      get id() {
        return desc.id;
      },
      get name() {
        return values.name ?? desc.name;
      },
      set name(value: string) {
        if (!active || typeof value !== 'string' || !value.trim() || value.length > 200)
          throw Error('Invalid Movie Clip instance name.');
        values.name = value;
      },
      get layerId() {
        return desc.layerId;
      },
      get symbolId() {
        return desc.symbolId;
      },
      get totalFrames() {
        return desc.totalFrames;
      },
      get currentFrame() {
        return frame ?? desc.currentFrame;
      },
      get currentLabel() {
        return desc.labels?.filter((label) => label.frame <= (frame ?? desc.currentFrame)).at(-1)
          ?.name;
      },
      get playing() {
        return playing;
      },
      stop() {
        frame ??= desc.currentFrame;
        playing = false;
      },
      play() {
        playing = true;
      },
      gotoAndStop(value: number | string) {
        seek(value);
        playing = false;
      },
      gotoAndPlay(value: number | string) {
        seek(value);
        playing = true;
      },
      nextFrame() {
        seek(Math.min(desc.totalFrames - 1, api.currentFrame + 1));
        playing = false;
      },
      prevFrame() {
        seek(Math.max(0, api.currentFrame - 1));
        playing = false;
      },
      addEventListener(type: string, handler: Handler) {
        valid(type);
        if (!active || typeof handler !== 'function') throw Error('Invalid Movie Clip listener.');
        const list = listeners.get(type) ?? new Set<Handler>();
        if (registeringFrame !== undefined) {
          const slot = registeringFrame + '/' + type,
            index = counts.get(slot) ?? 0;
          const previous = slots.get(slot) ?? [];
          if (previous[index] && previous[index] !== handler) list.delete(previous[index]);
          previous[index] = handler;
          slots.set(slot, previous);
          counts.set(slot, index + 1);
        }
        list.add(handler);
        listeners.set(type, list);
      },
      removeEventListener(type: string, handler: Handler) {
        listeners.get(type)?.delete(handler);
      },
      getChildMovieClip(name: string) {
        return lookup(name, undefined, desc.token);
      },
      dispatchEvent(type: MovieEventName) {
        valid(type);
        if (active) dispatch({ token: desc.token, type });
      },
      hasEventListener(type: string) {
        return !!listeners.get(type)?.size;
      },
    };
    for (const key of [
      'x',
      'y',
      'width',
      'height',
      'rotation',
      'alpha',
      'scaleX',
      'scaleY',
      'pivotX',
      'pivotY',
      'blurX',
      'blurY',
      'tintColor',
      'tintAmount',
      'blendMode',
      'visible',
      'mouseEnabled',
      'mouseChildren',
      'buttonMode',
      'useHandCursor',
    ] as const) {
      Object.defineProperty(api, key, {
        enumerable: true,
        get: () => values[key] ?? desc[key],
        set: (value: unknown) => {
          if (!active) throw Error('Movie Clip is off stage.');
          if (
            key === 'visible' ||
            key === 'mouseEnabled' ||
            key === 'mouseChildren' ||
            key === 'buttonMode' ||
            key === 'useHandCursor'
          ) {
            if (typeof value !== 'boolean') throw Error('Expected a boolean for ' + key);
            values[key] = value;
          } else if (key === 'tintColor') {
            if (typeof value !== 'string' || !/^#[a-f0-9]{6}$/i.test(value))
              throw Error('Expected a hex tint color.');
            values.tintColor = value;
          } else if (key === 'blendMode') {
            if (typeof value !== 'string' || (value !== 'normal' && !blends.includes(value)))
              throw Error('Unknown blend mode.');
            values.blendMode = value as MovieValues['blendMode'];
          } else {
            if (
              typeof value !== 'number' ||
              !Number.isFinite(value) ||
              Math.abs(value) > 1e6 ||
              ((key === 'width' || key === 'height') && value < 0) ||
              ((key === 'alpha' || key === 'tintAmount') && (value < 0 || value > 1)) ||
              ((key === 'blurX' || key === 'blurY') &&
                (value < 0 || value > 256 || !Number.isInteger(value)))
            )
              throw Error('Invalid Movie Clip ' + key);
            values[key] = value;
            if (key === 'scaleX' && desc.scaleX)
              values.width = Math.abs((desc.width * value) / desc.scaleX);
            if (key === 'scaleY' && desc.scaleY)
              values.height = Math.abs((desc.height * value) / desc.scaleY);
            if (key === 'width' && desc.width) values.scaleX = (desc.scaleX * value) / desc.width;
            if (key === 'height' && desc.height)
              values.scaleY = (desc.scaleY * value) / desc.height;
          }
        },
      });
    }
    Object.freeze(api);
    function dispatch(event: MovieInput, target: object = api) {
      let stopped = false,
        immediate = false;
      const list = listeners.get(event.type);
      if (!list) return;
      const data = Object.freeze({
        stageX: 0,
        stageY: 0,
        key: '',
        button: 0,
        delta: 0,
        shiftKey: false,
        altKey: false,
        ctrlKey: false,
        pointerId: 0,
        pointerType: '',
        ...event,
        target,
        currentTarget: api,
        stopPropagation() {
          stopped = true;
        },
        stopImmediatePropagation() {
          immediate = stopped = true;
        },
      });

      for (const fn of [...list]) {
        if (immediate) break;
        if (list.has(fn)) fn.call(api, data);
      }
      return stopped;
    }
    return {
      api,
      dispatch,
      get parent() {
        return desc.parentToken;
      },
      resetRegistration() {
        counts.clear();
      },
      update(next: MovieDescriptor, tick: boolean) {
        desc = next;
        if (tick && playing && frame !== undefined) frame = (frame + 1) % desc.totalFrames;
      },
      remove() {
        active = false;
        try {
          dispatch({ token: desc.token, type: 'removedFromStage' });
        } finally {
          listeners.clear();
        }
      },
      change(): MovieChange {
        return { token: desc.token, values, ...(frame === undefined ? {} : { frame }) };
      },
    };
  }
  const clips = new Map<string, ReturnType<typeof create>>();
  function lookup(
    name: string,
    layerId?: string,
    parent?: string,
  ): ReturnType<typeof create>['api'] | undefined {
    const matches = [...clips.values()].filter(
      (clip) =>
        clip.parent === parent &&
        clip.api.name === name &&
        (layerId === undefined || layerId === clip.api.layerId),
    );
    if (matches.length > 1) throw Error('Ambiguous Movie Clip name: ' + name);
    return matches[0]?.api;
  }
  const stage = Object.freeze({
    getMovieClip: (name: string, layerId?: string) => lookup(name, layerId),
  });
  return {
    stage,
    step(step: MovieStep, run: () => void) {
      const live = new Set(step.clips.map((c) => c.token));
      for (const [key, clip] of clips)
        if (!live.has(key)) {
          clips.delete(key);
          clip.remove();
        }
      const added: string[] = [];
      for (const desc of step.clips) {
        const clip = clips.get(desc.token);
        if (clip) clip.update(desc, step.tick);
        else {
          clips.set(desc.token, create(desc));
          added.push(desc.token);
        }
      }
      registeringFrame = step.enter ? step.frame : undefined;
      if (step.enter) for (const clip of clips.values()) clip.resetRegistration();
      try {
        run();
      } finally {
        registeringFrame = undefined;
      }
      for (const token of added) clips.get(token)?.dispatch({ token, type: 'addedToStage' });
      for (const event of step.events) {
        let clip = clips.get(event.token);
        const target = clip?.api;
        while (clip) {
          if (clip.dispatch(event, target)) break;
          if (event.type === 'rollOver' || event.type === 'rollOut') break;
          clip = clip.parent ? clips.get(clip.parent) : undefined;
        }
      }
      if (step.tick)
        for (const [token, clip] of clips) clip.dispatch({ token, type: 'enterFrame' });
      return [...clips.values()]
        .map((clip) => clip.change())
        .filter((change) => change.frame !== undefined || Object.keys(change.values).length);
    },
  };
}
