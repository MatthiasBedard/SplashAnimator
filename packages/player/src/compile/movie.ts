import {
  movieLayerView, symbolLayers, type AudioClip, type Keyframe, type Layer, type Project, type Vector,
} from '../../../document/src';
import { visibleSymbolEffects, instancePixelFilters } from '../../../document/src/symbol-effects';
import { hasCamera } from '../../../document/src/camera';
import { cameraRig } from '../../../stage/src/camera-render';
import { blurAxes, hasBlur } from '../../../document/src/blur';
import { usesStyledLayout } from '../../../document/src/text-format';
import { projectScenes, projectWithSceneData, type SceneData } from '../../../document/src/scenes';
import { matrix as placeOf, multiply } from '../../../geometry/src/affine';
import { armatureSpan, artworkBones } from '../../../geometry/src/armature';
import { boundStreamAudioClip } from '../../../audio/src/clip-timing';
import { prepareLiveHTMLTimeline } from '../../../export-web/src/live-timeline';
import { renderData } from '../../../stage/src/render-data';
import { MOVIE_FORMAT, type ArtData, type Box, type ClipData, type FilterData, type ItemData, type LayerData, type Mat, type MovieData, type PaintShape, type PlacedItem, type RigData, type SceneCamera, type SymbolData } from '../movie';
import { collisionOutline } from './collisions';

/** A script on a timeline, as the user wrote it. */
export type TimelineScript = { frame: number; source: string; layerId?: string };
/** What the script compiler needs to know about a symbol. */
export interface SymbolInfo {
  name: string;
  /** Document symbol id, or the scene id for a main timeline. */
  id: string;
  scene: boolean;
  button: boolean;
  cls?: string;
  scripts: TimelineScript[];
  /** Named instances: the symbol they show, or 'text'. The last one wins, and 'mixed' is both. */
  instances: Map<string, number | 'text'>;
}
export interface CompiledMovie {
  movie: MovieData;
  symbols: SymbolInfo[];
  /** Document asset id of each entry in `movie.sounds`; the caller fills in `src`. */
  soundAssets: string[];
}
export interface CompileOptions {
  name?: string;
  /** Words in the project's scripts: library items named by them are published without a link name. */
  mentions?: ReadonlySet<string>;
  /** Include the whole library, for testing in the editor. */
  all?: boolean;
}

const round = (v: number, digits = 1000) => Math.round(v * digits) / digits || 0;
const IDENTITY: Mat = [1, 0, 0, 1, 0, 0];
const matrixData = (m: readonly number[]): Mat => [round(m[0], 1e5), round(m[1], 1e5), round(m[2], 1e5), round(m[3], 1e5), round(m[4]), round(m[5])];
const same = (a: readonly number[], b: readonly number[]) => a.every((v, i) => v === b[i]);

/** Turn a project into the movie the player loads. Never changes the project. */
export function compileMovie(source: Project, options: CompileOptions = {}): CompiledMovie {
  const symbols: SymbolData[] = [], infos: SymbolInfo[] = [], art: ArtData[] = [], artAt = new Map<string, number>();
  const bitmaps: MovieData['bitmaps'] = [], bitmapAt = new Map<string, number>();
  const sounds: MovieData['sounds'] = [], soundAssets: string[] = [], soundAt = new Map<string, number>();
  const symbolAt = new Map<string, number>(), families = new Set<string>();
  const project = movieLayerView(source);
  const definitions = new Map((project.symbols ?? []).map((d) => [d.id, d])), originals = new Map((source.symbols ?? []).map((d) => [d.id, d]));
  const assets = new Map(project.assets.map((a) => [a.id, a]));

  function bitmap(id: string): number {
    let index = bitmapAt.get(id);
    const data = assets.get(id)?.bitmap;
    if (index === undefined) {
      index = bitmaps.length;
      bitmapAt.set(id, index);
      if (!data?.dataUrl) throw Error('A picture used in this movie is missing.');
      bitmaps.push({ name: data.name, w: data.width, h: data.height, src: data.dataUrl });
    }
    return index;
  }
  function sound(id: string): number {
    let index = soundAt.get(id);
    if (index === undefined) {
      index = sounds.length;
      soundAt.set(id, index);
      const audio = assets.get(id)?.audio;
      if (!audio) throw Error('A sound used in this movie is missing.');
      sounds.push({ name: audio.name, src: '', length: round(audio.frames / audio.sampleRate, 1e6) });
      soundAssets.push(id);
    }
    return index;
  }

  /** One painted shape without its defaults. With `local`, its placement is left out. */
  function paintShape(shape: Vector, local: boolean): { data: PaintShape; box: Box; flat?: number } {
    const r = renderData(shape), data: PaintShape = { kind: r.kind === 'text' || r.kind === 'brush' ? r.kind : 'path' };
    const closed = r.kind !== 'line' && r.kind !== 'path' && r.kind !== 'bezier' ? true : !!r.closed;
    // The kind only matters for text, brushes and whether an outline is closed.
    if (data.kind === 'path' && closed) data.closed = true;
    const x = local ? 0 : round(r.x), y = local ? 0 : round(r.y);
    if (x) data.x = x;
    if (y) data.y = y;
    if (!local && r.rotation) data.rotation = round(r.rotation, 1e5);
    if (!local && r.transform && !same(r.transform, [1, 0, 0, 1])) data.transform = r.transform.map((v) => round(v, 1e5));
    if ((r.opacity ?? 1) !== 1) data.opacity = round(r.opacity!, 1e4);
    if (r.fill !== '#000000') data.fill = r.fill;
    if (r.strokeWidth) {
      data.strokeWidth = round(r.strokeWidth);
      if (r.stroke !== '#000000') data.stroke = r.stroke;
      if (r.strokeCap && r.strokeCap !== 'round') data.strokeCap = r.strokeCap;
      if (r.strokeJoin && r.strokeJoin !== 'round') data.strokeJoin = r.strokeJoin;
      if (r.strokeGradient) data.strokeGradient = r.strokeGradient;
      if (r.strokeParts) data.strokeParts = r.strokeParts;
    }
    if (r.gradient) data.gradient = r.gradient;
    if (r.fillRule) data.fillRule = r.fillRule;
    if (r.fillEnabled === false) data.fillEnabled = false;
    if (r.pressurePaint) data.pressurePaint = r.pressurePaint;
    if (r.bitmap) {
      const { assetId, ...rest } = r.bitmap;
      data.bitmap = { i: bitmap(assetId), ...rest };
    }
    let left = 0, top = 0, right = r.width, bottom = r.height;
    if (r.kind === 'text' && r.text) {
      data.text = r.text;
      data.width = round(r.width);
      data.height = round(r.height);
      note(r.text);
      const pad = r.text.size * 0.5 + (r.strokeWidth ?? 0);
      [left, top, right, bottom] = [Math.min(0, right) - pad, Math.min(0, bottom) - pad, Math.max(0, right) + pad, Math.max(0, bottom) + pad];
    } else {
      data.d = outline(r.commands);
      left = top = Infinity;
      right = bottom = -Infinity;
      const all = r.pressurePaint ? [...r.commands, ...r.pressurePaint.flatMap((p) => p.commands)] : r.commands;
      for (const command of all)
        for (let i = 1; i < command.length; i += 2) {
          const px = command[i] as number, py = command[i + 1] as number;
          left = Math.min(left, px);
          right = Math.max(right, px);
          top = Math.min(top, py);
          bottom = Math.max(bottom, py);
        }
      if (left > right) left = top = right = bottom = 0;
      // Sharp corners reach further than half a line.
      const pad = r.strokeWidth && r.kind !== 'brush' ? (r.strokeWidth / 2) * (r.strokeJoin === 'miter' ? 4 : r.strokeParts ? 3 : r.strokeCap === 'square' ? 1.5 : 1) : 0;
      left -= pad;
      top -= pad;
      right += pad;
      bottom += pad;
    }
    const m = local ? IDENTITY : placeOf(shape), box: Box = [Infinity, Infinity, -Infinity, -Infinity];
    for (const px of [left, right]) for (const py of [top, bottom]) {
      const qx = m[0] * px + m[2] * py + m[4], qy = m[1] * px + m[3] * py + m[5];
      box[0] = Math.min(box[0], qx);
      box[1] = Math.min(box[1], qy);
      box[2] = Math.max(box[2], qx);
      box[3] = Math.max(box[3], qy);
    }
    return { data, box: box.map((v) => round(v)) as Box, flat: flatColor(data) };
  }
  /** Color of a shape that is nothing but one opaque upright rectangle. */
  function flatColor(s: PaintShape): number | undefined {
    const fill = (s.fill as string | undefined) ?? '#000000';
    if (!s.closed || s.strokeWidth || s.gradient || s.bitmap || s.opacity !== undefined || s.rotation || s.transform || s.pressurePaint || s.fillEnabled === false || !/^#[0-9a-f]{6}$/i.test(fill)) return undefined;
    const steps = s.d?.match(/[A-Z][^A-Z]*/g) ?? [];
    const points = steps.filter((p) => p !== 'Z').map((p) => p.slice(1).split(' ').map(Number));
    if (steps.some((p, i) => p[0] !== (i ? (p === 'Z' ? 'Z' : 'L') : 'M')) || steps.at(-1) !== 'Z') return undefined;
    if (points.length === 5 && same(points[0], points[4])) points.pop();
    if (points.length !== 4) return undefined;
    const upright = points.every((p, i) => {
      const q = points[(i + 1) % 4], o = points[(i + 2) % 4];
      return (p[0] === q[0]) !== (p[1] === q[1]) && (p[0] === q[0] ? q[1] === o[1] : q[0] === o[0]);
    });
    return upright ? parseInt(fill.slice(1), 16) : undefined;
  }
  function addArt(shapes: Vector[], local = false): number {
    const painted = shapes.map((shape) => paintShape(shape, local));
    const b: Box = [Infinity, Infinity, -Infinity, -Infinity];
    for (const { box } of painted) {
      b[0] = Math.min(b[0], box[0]);
      b[1] = Math.min(b[1], box[1]);
      b[2] = Math.max(b[2], box[2]);
      b[3] = Math.max(b[3], box[3]);
    }
    const data: ArtData = { b, s: painted.map((p) => p.data), ...(painted.length === 1 && painted[0].flat !== undefined ? { r: painted[0].flat } : {}) };
    const key = JSON.stringify(data);
    let index = artAt.get(key);
    if (index === undefined) {
      index = art.length;
      artAt.set(key, index);
      art.push(data);
    }
    return index;
  }
  function note(text: NonNullable<Vector['text']>): void {
    families.add(text.font);
    for (const run of text.runs ?? []) if (run.style.font) families.add(run.style.font);
  }

  function placeSymbol(shape: Vector, track: number): PlacedItem {
    const definition = definitions.get(shape.symbolId!);
    if (!definition) throw Error('An instance uses a symbol that is not in the library.');
    const paint = visibleSymbolEffects(shape), item: PlacedItem = { i: track, s: symbol(definition.id) };
    if (shape.instanceName) item.n = shape.instanceName;
    if (shape.clickAction) {
      const { kind, target, scene } = shape.clickAction;
      item.act = [kind, ...(target === undefined ? [] : [/^\d+$/.test(target) && kind !== 'url' ? +target : target]), ...(scene ? [scene] : [])] as PlacedItem['act'];
    }
    const m = matrixData(multiply(placeOf(shape), [shape.width / (definition.width || 1), 0, 0, shape.height / (definition.height || 1), 0, 0]));
    if (!same(m, IDENTITY)) item.m = m;
    if ((paint.opacity ?? 1) !== 1) item.o = round(paint.opacity!, 1e4);
    if (!definition.buttonStates) {
      const playback = shape.symbolPlayback ?? { mode: 'loop' as const, firstFrame: 0 };
      // A symbol with code runs by itself, as a movie clip does.
      const alive = playback.mode === 'movie' || (playback.mode === 'loop' && (!!definition.scriptClass || !!definition.timeline?.frameScripts?.length));
      if (!alive && (definition.timeline || playback.mode !== 'loop')) item.g = [playback.mode as 'loop', playback.firstFrame];
      else if (playback.firstFrame) item.f = playback.firstFrame;
      const filters = instancePixelFilters(paint);
      if (filters) item.fx = filters as FilterData[];
      else {
        if (hasBlur(paint.instanceBlur)) item.fx = [blurData(paint.instanceBlur)];
        if (paint.instanceTint?.amount) item.tint = [paint.instanceTint.color, round(paint.instanceTint.amount, 1e4)];
      }
      if (paint.instanceBlend) item.blend = paint.instanceBlend;
    }
    return item;
  }
  function blurData(blur: Vector['instanceBlur']): FilterData {
    const { x, y } = blurAxes(blur);
    return { kind: 'blur', blurX: round(x), blurY: round(y), passes: 1 };
  }
  function placeText(shape: Vector, track: number): PlacedItem {
    const { content, dynamicBinding, input, ...f } = shape.text!, m = matrixData(placeOf(shape));
    const paint: Record<string, unknown> = {};
    for (const key of ['stroke', 'strokeWidth', 'gradient', 'fillEnabled'] as const) if (shape[key] !== undefined && shape[key] !== 0) paint[key] = shape[key];
    note(shape.text!);
    const item: PlacedItem = { i: track, t: { text: content, w: round(shape.width), h: round(shape.height), color: shape.fill,
      ...(dynamicBinding ? { bind: dynamicBinding } : {}), ...(input ? { input: true as const } : {}), f: { ...f, ...(Object.keys(paint).length ? { paint } : {}) } } };
    if (dynamicBinding) item.n = dynamicBinding;
    if (!same(m, IDENTITY)) item.m = m;
    if ((shape.opacity ?? 1) !== 1) item.o = round(shape.opacity!, 1e4);
    return item;
  }
  const separate = (s: Vector) => s.kind === 'symbol' || (s.kind === 'text' && (!!s.text?.dynamicBinding || !!s.text?.input)) || hasBlur(s.blurRadius) || !!s.tint?.amount || !!s.blendMode || !!s.groupBlur || !!s.depth;

  const tracksOf = new Map<Layer, Map<string, number>>();
  /** The camera and depths of a scene, with layers and instances named as the player knows them. */
  function compileCamera(scene: Project, index: Map<string, number>): SceneCamera {
    const { layers, ...rest } = cameraRig(scene), size: SceneCamera['size'] = {}, all = new Map(scene.layers.map((l) => [l.id, l]));
    return { size, rig: { ...rest, layers: layers.flatMap((layer) => {
      const at = index.get(layer.id), authored = all.get(layer.id)!, tracks = tracksOf.get(authored);
      if (at === undefined && !layer.cameraLayer) return [];
      return [{ ...layer, id: at === undefined ? 'camera ' + layer.id : String(at), keys: layer.keys.map((key) => ({ ...key, shapes: key.shapes.flatMap((shape) => {
        const track = tracks?.get(shape.id), id = `${at}/${track}`;
        if (track === undefined) return [];
        const symbol = definitions.get(shape.symbolId!), w = symbol?.width ?? shape.width, h = symbol?.height ?? shape.height;
        size[id] ??= [w, h, shape.pivot ? (shape.pivot.x / (shape.width || 1)) * w : w / 2, shape.pivot ? (shape.pivot.y / (shape.height || 1)) * h : h / 2];
        return [{ ...shape, id }];
      }) })) }];
    }) } };
  }
  /** `tweens` are the frames where live tweens move things: there every shape is its own object. */
  function compileKeys(layer: Layer, tweens: readonly { start: number; end: number }[]): LayerData['k'] {
    const tracks = new Map<string, number>();
    tracksOf.set(layer, tracks);
    const trackOf = (id: string) => {
      let track = tracks.get(id);
      if (track === undefined) tracks.set(id, (track = tracks.size));
      return track;
    };
    let previous: Vector[] = [], last = '';
    const keys: LayerData['k'] = [];
    for (const key of layer.keys) {
      const moving = tweens.some((t) => key.frame >= t.start && key.frame <= t.end);
      // A tween's last key goes on showing the instances that were moving.
      if (tweens.some((t) => key.frame > t.start && key.frame <= t.end)) adopt(key, previous, tracks);
      const items: ItemData[] = [], shapes = key.shapes;
      for (let i = 0; i < shapes.length; i++) {
        const shape = shapes[i];
        if (shape.kind === 'symbol') items.push(placeSymbol(shape, trackOf(shape.id)));
        else if (shape.kind === 'text' && (shape.text?.dynamicBinding || shape.text?.input)) items.push(placeText(shape, trackOf(shape.id)));
        else if (shape.groupBlur) {
          const { group, radius, tint, blendMode } = shape.groupBlur, run = [shape];
          while (shapes[i + 1]?.groupBlur?.group === group) run.push(shapes[++i]);
          items.push(withPaint({ i: trackOf('group ' + group), a: addArt(run) }, radius, tint, blendMode));
        } else if (moving || separate(shape)) {
          const item: PlacedItem = { i: trackOf(shape.id), a: addArt([shape], true) }, m = matrixData(placeOf(shape));
          if (!same(m, IDENTITY)) item.m = m;
          items.push(withPaint(item, shape.blurRadius, shape.tint, shape.blendMode));
        } else {
          const run = [shape];
          while (shapes[i + 1] && !separate(shapes[i + 1])) run.push(shapes[++i]);
          items.push(addArt(run));
        }
      }
      previous = shapes;
      const text = JSON.stringify(items);
      // A keyframe that changes nothing is left out. Graphics count their frames from it.
      if (text === last && !items.some((item) => typeof item === 'object' && item.g)) continue;
      last = text;
      keys.push([key.frame, items]);
    }
    return keys;
  }
  function withPaint(item: PlacedItem, blur: Vector['blurRadius'], tint: Vector['tint'], blend: Vector['blendMode']): PlacedItem {
    if (hasBlur(blur)) item.fx = [blurData(blur)];
    if (tint?.amount) item.tint = [tint.color, round(tint.amount, 1e4)];
    if (blend) item.blend = blend;
    return item;
  }
  function adopt(key: Keyframe, previous: Vector[], tracks: Map<string, number>): void {
    const known = new Set(previous.map((s) => s.id)), taken = new Set(key.shapes.map((s) => s.id));
    for (const shape of key.shapes) {
      if (known.has(shape.id)) continue;
      const before = previous.filter((s) => !taken.has(s.id) && s.kind === shape.kind && s.symbolId === shape.symbolId);
      if (before.length !== 1 || !tracks.has(before[0].id)) continue;
      tracks.set(shape.id, tracks.get(before[0].id)!);
      taken.add(before[0].id);
    }
  }
  /** The bones of an armature layer and its artwork at rest, for scripts to pose. */
  function compileRig(layer: Layer, duration: number): RigData {
    const armature = layer.armature!, tracks = tracksOf.get(layer)!, follows = artworkBones(armature);
    const trackOf = (id: string) => tracks.get(id) ?? (tracks.set(id, tracks.size), tracks.size - 1);
    return { name: armature.name, ...armatureSpan(armature, duration), bones: armature.bones, poses: armature.poses,
      items: armature.artwork.map((shape, i) => {
        if (shape.kind === 'symbol') return [placeSymbol(shape, trackOf(shape.id)), follows[i]];
        if (shape.kind === 'text' && (shape.text?.dynamicBinding || shape.text?.input)) return [placeText(shape, trackOf(shape.id)), follows[i]];
        const item: PlacedItem = { i: trackOf(shape.id), a: addArt([shape], true), m: matrixData(placeOf(shape)) };
        return [withPaint(item, shape.blurRadius, shape.tint, shape.blendMode), follows[i]];
      }) };
  }
  type Spans = readonly { start: number; end: number }[] | undefined;
  function compileLayers(layers: Layer[], duration: number, masks: Project['layerMasks'], tweens: (layer: Layer) => Spans): { layers: LayerData[]; index: Map<string, number> } {
    const maskOf = new Map((masks ?? []).flatMap((m) => m.layerIds.map((id) => [id, m.maskLayerId] as const)));
    const byId = new Map(layers.map((l) => [l.id, l]));
    const shown = layers.filter((layer) => {
      // A hidden mask shows nothing of what it masks.
      for (let id: string | undefined = layer.id; id; id = maskOf.get(id)) if (!byId.get(id)?.visible) return false;
      return !layer.cameraLayer && layer.keys.some((k) => k.shapes.length);
    });
    const index = new Map(shown.map((l, i) => [l.id, i]));
    const kept = shown.map((layer): LayerData | null => {
      const mask = maskOf.get(layer.id);
      // The mask has no artwork at all: nothing of this layer ever shows.
      if (mask !== undefined && !index.has(mask)) return { k: [] };
      const k = compileKeys(layer, tweens(layer) ?? []), posed = layer.armature && (options.all || options.mentions?.has('getArmature'));
      return { ...(mask !== undefined ? { mask: index.get(mask)! } : {}), k, ...(posed ? { rig: compileRig(layer, duration) } : {}) };
    });
    return { layers: kept as LayerData[], index };
  }
  function compileClips(clips: readonly AudioClip[] | undefined, scope: Pick<Project, 'duration' | 'layers'>, gain = 1): ClipData[] | undefined {
    const solo = clips?.some((c) => c.solo);
    const out = (clips ?? []).filter((c) => !c.muted && (!solo || c.solo) && c.gain).map((authored): ClipData => {
      const clip = boundStreamAudioClip(authored, scope), audio = assets.get(clip.assetId)!.audio!, rate = audio.sampleRate;
      const from = clip.offsetSamples / rate, to = (clip.endSamples ?? audio.frames) / rate, length = to - from;
      const shift = (clip.playbackOffsetFrames ?? 0) / project.fps;
      const stop = Math.min(clip.playbackFrames ?? Infinity, clip.playbackWindowFrames ?? Infinity);
      const data: ClipData = { s: sound(clip.assetId), frame: clip.startFrame, sync: clip.startMode === 'event' ? 'event' : clip.startMode === 'if-idle' ? 'start' : 'stream',
        from: round(from + (shift % length || 0), 1e6), gain: round(Math.abs(clip.gain) * gain, 1e4) };
      if (clip.endSamples !== undefined) data.to = round(to, 1e6);
      if ((clip.repeatCount ?? 1) > 1) data.loops = clip.repeatCount;
      if (clip.loopToEnd) data.endless = true;
      if (stop !== Infinity) data.stop = stop;
      const points = (list: readonly { sample: number; gain: number }[] | undefined) => list?.map((p) => [p.sample / rate, p.gain] as [number, number]);
      const fades: [number, number][][] = [];
      if (clip.fadeInSamples) fades.push([[0, 0], [clip.fadeInSamples / rate, 1]]);
      if (clip.fadeOutSamples) fades.push([[length - clip.fadeOutSamples / rate, 1], [length, 0]]);
      const env = product([points(clip.volumeEnvelope), ...fades]);
      if (env) data.env = env;
      const balance = clip.balanceEnvelope?.map((p) => [p.sample / rate, p.balance] as const) ?? (clip.balance ? [[0, clip.balance] as const] : []);
      const side = (sign: 1 | -1) => balance.length ? balance.map(([at, b]) => [at, Math.min(1, 1 + sign * b)] as [number, number]) : undefined;
      const left = product([points(clip.leftVolumeEnvelope), side(-1)]), right = product([points(clip.rightVolumeEnvelope), side(1)]);
      if (left || right) {
        data.envL = left ?? [[0, 1]];
        data.envR = right ?? [[0, 1]];
      }
      return data;
    });
    return out.length ? out : undefined;
  }
  function instances(layers: LayerData[]): SymbolInfo['instances'] {
    const found: SymbolInfo['instances'] = new Map();
    for (const layer of layers) for (const [, items] of layer.k) for (const item of items)
      if (typeof item === 'object' && item.n && (item.s !== undefined || item.t)) found.set(item.n, item.s ?? 'text');
    return found;
  }
  /** Compile a library symbol, once. */
  function symbol(id: string): number {
    const known = symbolAt.get(id);
    if (known !== undefined) return known;
    const definition = definitions.get(id)!, timeline = definition.timeline, index = symbols.length;
    symbolAt.set(id, index);
    const data: SymbolData = { name: definition.name, w: round(definition.width), h: round(definition.height), frames: timeline?.duration ?? 1, layers: [] };
    const info: SymbolInfo = { name: definition.name, id, scene: false, button: !!definition.buttonStates, scripts: timeline?.frameScripts ?? [], instances: new Map() };
    symbols.push(data);
    infos.push(info);
    const layers = symbolLayers(definition);
    const spans = new Map<string, Spans>([['@base', timeline?.liveMotionSpans], ...(timeline?.layers ?? []).map((l) => [l.id, l.liveMotionSpans] as const)]);
    data.layers = compileLayers(layers, data.frames, timeline?.layerMasks, (layer) => spans.get(layer.id)).layers;
    if (timeline?.frameLabels?.length) data.labels = timeline.frameLabels.map((l) => [l.frame, l.name]);
    if (definition.buttonStates) {
      const { up, over, down, hit } = definition.buttonStates, s = definition.buttonSounds;
      data.button = [up, over, down, hit];
      if (s) data.bsounds = [s.up, s.over, s.down].map((asset) => (asset ? sound(asset) : null)) as [number | null, number | null, number | null];
    }
    const clips = compileClips(timeline?.audioClips, { duration: data.frames, layers });
    if (clips) data.clips = clips;
    const original = originals.get(id)!.timeline?.layers?.find((l) => l.collisionLayer);
    if (original) data.hit = collisionOutline(project, original, data.frames);
    if (definition.scriptClass) data.cls = info.cls = definition.scriptClass;
    info.instances = instances(data.layers);
    return index;
  }

  const catalog = projectScenes(source), scenes: MovieData['scenes'] = [];
  let cameras: MovieData['cameras'];
  for (const entry of catalog.entries) {
    const authored = entry.id === catalog.activeId ? source : projectWithSceneData(source, entry.data as SceneData);
    const spans = new Map(authored.layers.map((l) => [l.id, l.liveMotionSpans]));
    const scene = movieLayerView(authored.layers.some((l) => l.visible && l.liveMotionSpans?.length) ? prepareLiveHTMLTimeline(withoutScenes(authored)) : authored);
    const index = symbols.length;
    const data: SymbolData = { name: entry.name, w: source.width, h: source.height, frames: scene.duration, layers: [] };
    const info: SymbolInfo = { name: entry.name, id: entry.id, scene: true, button: false, scripts: scene.frameScripts ?? [], instances: new Map() };
    symbols.push(data);
    infos.push(info);
    const placed = compileLayers(scene.layers, scene.duration, scene.layerMasks, (layer) => spans.get(layer.id));
    data.layers = placed.layers;
    if (hasCamera(scene)) (cameras ??= {})[scenes.length] = compileCamera(scene, placed.index);
    if (scene.frameLabels?.length) data.labels = scene.frameLabels.map((l) => [l.frame, l.name]);
    const clips = compileClips(scene.audioClips, scene, scene.audioMasterGain);
    if (clips) data.clips = clips;
    info.instances = instances(data.layers);
    scenes.push([entry.name, index]);
  }

  // What scripts can make: items with a link name, and items whose name a script mentions.
  const links: MovieData['links'] = {}, named = (name: string) => !!options.all || !!options.mentions?.has(name);
  const link = (kind: 'symbol' | 'bitmap' | 'sound', name: string, index: () => number) => {
    if (name && !(name in links)) links[name] = [kind, index()];
  };
  for (const { kind, id, name } of source.libraryLinks ?? []) {
    if (kind === 'symbol' && definitions.has(id)) link('symbol', name, () => symbol(id));
    else if (kind === 'bitmap' && assets.get(id)?.bitmap) link('bitmap', name, () => bitmap(id));
    else if (kind === 'audio' && assets.get(id)?.audio) link('sound', name, () => sound(id));
  }
  const bare = (name: string) => name.replace(/\.[a-z0-9]{2,5}$/i, '');
  for (const d of definitions.values()) {
    if (named(d.name)) link('symbol', d.name, () => symbol(d.id));
    if (d.scriptClass && named(d.scriptClass)) symbol(d.id);
  }
  for (const { id, bitmap: picture, audio } of project.assets) {
    for (const name of new Set([picture?.name, audio?.name].flatMap((n) => (n ? [n, bare(n)] : []))))
      if (named(name)) link(picture ? 'bitmap' : 'sound', name, () => (picture ? bitmap(id) : sound(id)));
  }
  const fonts = project.assets.flatMap(({ font }) => (font?.dataUrl && (families.has(font.family) || named(font.family)) ? [{ family: font.family, src: font.dataUrl }] : []));
  const movie: MovieData = { format: MOVIE_FORMAT, name: options.name ?? 'Movie', width: source.width, height: source.height, fps: source.fps,
    background: source.background, art, symbols, scenes, bitmaps, sounds, fonts, links, ...(cameras ? { cameras } : {}) };
  return { movie, symbols: infos, soundAssets };
}
/** A path as text. Curves that are straight lines become lines, and steps that go nowhere are left out. */
function outline(commands: readonly (readonly (string | number)[])[]): string {
  let out = '', x = NaN, y = NaN;
  for (const [step, ...rest] of commands) {
    const p = rest.map((n) => round(n as number)), ex = p.at(-2), ey = p.at(-1);
    if (step === 'C') {
      const still = [0, 2, 4].every((i) => p[i] === x && p[i + 1] === y);
      if (still) continue;
      if (p[0] === x && p[1] === y && p[2] === ex && p[3] === ey) {
        out += `L${ex} ${ey}`;
        [x, y] = [ex!, ey!];
        continue;
      }
    } else if (step === 'L' && ex === x && ey === y) continue;
    out += step + p.join(' ');
    if (ex !== undefined) [x, y] = [ex, ey!];
  }
  return out;
}
/** One scene by itself: the tween code looks at the scene that is open. */
function withoutScenes(project: Project): Project {
  const one = { ...project };
  delete one.scenes;
  return one;
}
/** Multiply volume curves made of straight lines. */
function product(curves: ([number, number][] | undefined)[]): [number, number][] | undefined {
  const list = curves.filter((c): c is [number, number][] => !!c?.length);
  if (!list.length) return undefined;
  const at = (curve: [number, number][], t: number) => {
    if (t <= curve[0][0]) return curve[0][1];
    for (let i = 1; i < curve.length; i++)
      if (t < curve[i][0]) return curve[i - 1][1] + ((curve[i][1] - curve[i - 1][1]) * (t - curve[i - 1][0])) / (curve[i][0] - curve[i - 1][0]);
    return curve.at(-1)![1];
  };
  const times = [...new Set([0, ...list.flatMap((c) => c.map(([t]) => Math.max(0, t)))])].sort((a, b) => a - b);
  // The product of two slopes is curved: a few points in between follow it closely.
  const all = list.length > 1 ? times.flatMap((t, i) => (i + 1 < times.length ? [0, 0.25, 0.5, 0.75].map((f) => t + (times[i + 1] - t) * f) : [t])) : times;
  return all.map((t) => [round(t, 1e5), round(list.reduce((v, c) => v * at(c, t), 1), 1e4)]);
}
/** What parts of the player a movie's content needs. */
export function contentFeatures(movie: MovieData): Set<string> {
  const needs = new Set<string>();
  if (movie.cameras) {
    needs.add('camera');
    if (/"dof":true/.test(JSON.stringify(movie.cameras))) needs.add('filters');
  }
  for (const s of movie.symbols) {
    if (s.button) needs.add('button');
    if (s.clips || s.bsounds) needs.add('sound');
    for (const layer of s.layers) for (const [, items] of layer.k) for (const item of items) {
      if (typeof item === 'number') continue;
      if (item.t) needs.add('text');
      if (item.t?.input) needs.add('textinput');
      if (item.fx) needs.add('filters');
      if (item.blend) needs.add('blend');
      if (item.act) needs.add('actions');
    }
  }
  for (const a of movie.art) for (const s of a.s) if (s.text && usesStyledLayout(s.text as never)) needs.add('richtext');
  if (JSON.stringify(movie.symbols).includes('"runs"')) needs.add('richtext');
  return needs;
}
