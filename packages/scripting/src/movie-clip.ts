import { createCollisionQueries, type Vertex } from './movie-collision';
import { SYMBOL_EFFECTS } from '../../document/src/symbol-effects';
import type { SymbolEffectId } from '../../document/src/symbol-effects';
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
  inheritedAlpha?: number;
  basis?: [number, number, number, number];
  registration?: { x: number; y: number };
  appliedEffects: readonly SymbolEffectId[];
  hiddenEffects?: readonly SymbolEffectId[];
  /** The clip's authored filters (drop shadow, glow, bevel, gradients, adjust color), compiled for the painter. */
  filters?: readonly object[];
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
export const movieEffectDefaults = Object.fromEntries(
  SYMBOL_EFFECTS.flatMap((effect): [string, Record<string, unknown>][] => {
    switch (effect.id) {
      case 'opacity':
        return [[effect.id, { alpha: effect.initial }]];
      case 'blur':
        return [[effect.id, { blurX: effect.initial, blurY: effect.initial }]];
      case 'tint':
        return [[effect.id, { tintColor: effect.initial.color, tintAmount: effect.initial.amount }]];
      case 'blend':
        return [[effect.id, { blendMode: effect.initial }]];
      default:
        // Filters (drop shadow, glow, bevel, gradients, adjust color) are authored, not scripted.
        return [];
    }
  }),
) as Record<SymbolEffectId, Partial<MovieValues>>;
export interface MovieChange {
  effects?: Partial<Record<SymbolEffectId, boolean>>;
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
export function createMovieStage(
  events: readonly string[],
  blends: readonly string[],
  defaults: typeof movieEffectDefaults,
  collision = createCollisionQueries([]),
) {
  let collisionVersion = 0;
  const regions = new WeakMap<object, () => ReturnType<typeof collision.project>>();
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
      collisionVersion++;
      frame = value;
    }
    const effectFields = {
      alpha: ['opacity', 'value'],
      blurX: ['blur', 'x'],
      blurY: ['blur', 'y'],
      tintColor: ['tint', 'color'],
      tintAmount: ['tint', 'amount'],
      blendMode: ['blend', 'mode'],
    } as const;
    type EffectField = keyof typeof effectFields;
    const handles = new Map<SymbolEffectId, object>();
    const overrides: Partial<Record<SymbolEffectId, boolean>> = {};
    function checkEffect(id: SymbolEffectId) {
      if (!active) throw Error('Movie Clip is off stage.');
      if (typeof id !== 'string' || !Object.hasOwn(defaults, id))
        throw Error('Unknown Movie Clip effect.');
    }
    function add(id: SymbolEffectId) {
      checkEffect(id);
      if (!handles.has(id)) {
        overrides[id] = true;
        Object.assign(values, defaults[id]);
        refreshEffects();
      }
      return handles.get(id)!;
    }
    function remove(id: SymbolEffectId) {
      checkEffect(id);
      if (!handles.has(id)) return false;
      overrides[id] = false;
      refreshEffects();
      return true;
    }
    const collection: Partial<Record<SymbolEffectId, object>> & {
      add: typeof add;
      remove: typeof remove;
    } = Object.create(null);
    Object.defineProperties(collection, { add: { value: add }, remove: { value: remove } });
    const effects = new Proxy(collection, {
      set: () => false,
      deleteProperty: () => false,
      defineProperty: () => false,
      preventExtensions: () => false,
      setPrototypeOf: () => false,
    });
    function refreshEffects() {
      const applied = [
        ...desc.appliedEffects.filter((id) => overrides[id] === undefined),
        ...(Object.keys(overrides) as SymbolEffectId[]).filter((id) => overrides[id]),
      ];
      for (const [field, [id]] of Object.entries(effectFields)) {
        if (!applied.includes(id)) {
          handles.delete(id);
          delete values[field as EffectField];
        }
      }
      for (const id of applied) {
        if (handles.has(id)) continue;
        const handle = {};
        handles.set(id, handle);
        for (const [field, [owner, name]] of Object.entries(effectFields)) {
          if (owner !== id) continue;
          const key = field as EffectField;
          function check() {
            if (!active || handles.get(id) !== handle)
              throw Error('This Movie Clip effect is no longer applied.');
          }
          Object.defineProperty(handle, name, {
            enumerable: true,
            get() {
              check();
              return values[key] ?? desc[key];
            },
            set(value: unknown) {
              check();
              setProperty(key, value);
            },
          });
        }
        Object.freeze(handle);
      }
      for (const key of Object.keys(collection) as SymbolEffectId[]) delete collection[key];
      for (const id of applied)
        Object.defineProperty(collection, id, {
          value: handles.get(id),
          enumerable: true,
          configurable: true,
        });
    }
    // The renderer bakes authored ancestor transforms into each placement. Apply script deltas
    // from the innermost instance out, including writes made earlier in this same callback.
    function delta(point: Vertex): Vertex {
      const angle = (desc.rotation * Math.PI) / 180,
        c = Math.cos(angle),
        n = Math.sin(angle);
      const px = values.pivotX ?? desc.pivotX,
        py = values.pivotY ?? desc.pivotY;
      const dx = point[0] - desc.x,
        dy = point[1] - desc.y;
      const x =
        (dx * c + dy * n - px) * (desc.scaleX ? (values.scaleX ?? desc.scaleX) / desc.scaleX : 1);
      const y =
        (dy * c - dx * n - py) * (desc.scaleY ? (values.scaleY ?? desc.scaleY) / desc.scaleY : 1);
      const rot = ((values.rotation ?? desc.rotation) * Math.PI) / 180;
      const p: Vertex = [
        (values.x ?? desc.x) + px * c - py * n + x * Math.cos(rot) - y * Math.sin(rot),
        (values.y ?? desc.y) + px * n + py * c + x * Math.sin(rot) + y * Math.cos(rot),
      ];
      return (desc.parentToken && clips.get(desc.parentToken)?.delta(p)) || p;
    }
    let cached: ReturnType<typeof collision.project> | undefined,
      cachedVersion = -1;
    function region(): ReturnType<typeof collision.project> {
      if (cached && cachedVersion === collisionVersion) return cached;
      const [a, b, c, d] = desc.basis ?? [1, 0, 0, 1],
        angle = (desc.rotation * Math.PI) / 180;
      const cos = Math.cos(angle),
        sin = Math.sin(angle);
      const origin = delta([desc.x, desc.y]);
      const u = delta([
        desc.x + (a * cos - b * sin) * desc.scaleX,
        desc.y + (a * sin + b * cos) * desc.scaleX,
      ]);
      const v = delta([
        desc.x + (c * cos - d * sin) * desc.scaleY,
        desc.y + (c * sin + d * cos) * desc.scaleY,
      ]);
      const x = -(desc.registration?.x ?? 0),
        y = -(desc.registration?.y ?? 0);
      const w = desc.scaleX ? desc.width / desc.scaleX : 0,
        h = desc.scaleY ? desc.height / desc.scaleY : 0;
      cached = collision.project(
        desc.symbolId,
        frame ?? desc.currentFrame,
        [
          [
            [x, y],
            [x + w, y],
            [x + w, y + h],
            [x, y + h],
          ],
        ],
        ([x, y]) => [
          origin[0] + x * (u[0] - origin[0]) + y * (v[0] - origin[0]),
          origin[1] + x * (u[1] - origin[1]) + y * (v[1] - origin[1]),
        ],
      );
      cachedVersion = collisionVersion;
      return cached;
    }
    const api = {
      getBounds() {
        return active ? { ...region().bounds } : { x: 0, y: 0, width: 0, height: 0 };
      },
      hitTestPoint(x: number, y: number) {
        return (
          active && Number.isFinite(x) && Number.isFinite(y) && collision.point(region(), x, y)
        );
      },
      hitTestObject(other?: object) {
        if (!active) return false;
        const hit = (candidate: object) => {
          const get = regions.get(candidate);
          return candidate !== api && !!get && collision.overlap(region(), get());
        };
        if (other !== undefined) return hit(other);
        return anyOverlap(region().bounds, hit);
      },
      get effects() {
        return effects;
      },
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
    function setProperty(key: Exclude<keyof MovieValues, 'name'>, value: unknown) {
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
        collisionVersion++;
        if (key === 'scaleX' && desc.scaleX)
          values.width = Math.abs((desc.width * value) / desc.scaleX);
        if (key === 'scaleY' && desc.scaleY)
          values.height = Math.abs((desc.height * value) / desc.scaleY);
        if (key === 'width' && desc.width) values.scaleX = (desc.scaleX * value) / desc.width;
        if (key === 'height' && desc.height) values.scaleY = (desc.scaleY * value) / desc.height;
      }
    }
    for (const key of [
      'x',
      'y',
      'width',
      'height',
      'rotation',
      'scaleX',
      'scaleY',
      'pivotX',
      'pivotY',
      'visible',
      'mouseEnabled',
      'mouseChildren',
      'buttonMode',
      'useHandCursor',
    ] as const) {
      Object.defineProperty(api, key, {
        enumerable: true,
        get: () => values[key] ?? desc[key],
        set: (value: unknown) => setProperty(key, value),
      });
    }
    refreshEffects();
    Object.freeze(api);
    regions.set(api, region);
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
      delta,
      dispatch,
      get parent() {
        return desc.parentToken;
      },
      resetRegistration() {
        counts.clear();
      },
      update(next: MovieDescriptor, tick: boolean) {
        const changed =
          desc.appliedEffects.length !== next.appliedEffects.length ||
          next.appliedEffects.some((id, index) => desc.appliedEffects[index] !== id);
        desc = next;
        if (changed) refreshEffects();
        if (tick && playing && frame !== undefined) frame = (frame + 1) % desc.totalFrames;
      },
      remove() {
        active = false;
        regions.delete(api);
        try {
          dispatch({ token: desc.token, type: 'removedFromStage' });
        } finally {
          listeners.clear();
        }
      },
      change(): MovieChange {
        return {
          token: desc.token,
          values,
          ...(Object.keys(overrides).length ? { effects: overrides } : {}),
          ...(frame === undefined ? {} : { frame }),
        };
      },
    };
  }
  const clips = new Map<string, ReturnType<typeof create>>();
  // Build the broad phase only for whole-stage queries in larger scenes. Oversized colliders
  // remain in a separate list so a single large background cannot allocate millions of cells.
  let gridVersion = -1;
  const grid = new Map<string, object[]>(),
    large: object[] = [];
  function cells(b: ReturnType<typeof collision.project>['bounds']) {
    const l = Math.floor(b.x / 128),
      r = Math.floor((b.x + b.width) / 128);
    const t = Math.floor(b.y / 128),
      d = Math.floor((b.y + b.height) / 128);
    if (![l, r, t, d].every(Number.isSafeInteger) || (r - l + 1) * (d - t + 1) > 64)
      return undefined;
    const keys: string[] = [];
    for (let x = l; x <= r; x++) for (let y = t; y <= d; y++) keys.push(x + ',' + y);
    return keys;
  }
  function anyOverlap(
    bounds: ReturnType<typeof collision.project>['bounds'],
    hit: (api: object) => boolean,
  ) {
    const query = clips.size >= 32 ? cells(bounds) : undefined;
    if (!query) {
      for (const clip of clips.values()) if (hit(clip.api)) return true;
      return false;
    }
    if (gridVersion !== collisionVersion) {
      grid.clear();
      large.length = 0;
      for (const { api } of clips.values()) {
        const b = regions.get(api)!().bounds;
        if (!b.width || !b.height) continue;
        const keys = cells(b);
        if (!keys) {
          large.push(api);
          continue;
        }
        for (const key of keys) {
          const bucket = grid.get(key);
          if (bucket) bucket.push(api);
          else grid.set(key, [api]);
        }
      }
      gridVersion = collisionVersion;
    }
    const checked = new Set<object>();
    for (const key of query)
      for (const api of grid.get(key) ?? []) {
        if (!checked.has(api) && hit(api)) return true;
        checked.add(api);
      }
    return large.some(hit);
  }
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
      collisionVersion++;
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
        .filter(
          (change) =>
            change.effects !== undefined ||
            change.frame !== undefined ||
            Object.keys(change.values).length,
        );
    },
  };
}
