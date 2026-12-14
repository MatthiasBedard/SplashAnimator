import { MAX_SYMBOLS } from '../../document/src/limits';
import { preserveGraphicTweenBoundaries } from '../../document/src/graphic-clock';
import {
  clone,
  symbolLayers,
  symbolArtworks,
  id,
  keyAt,
  MAX_SYMBOL_ARTWORK,
  validateProject,
  type Project,
  type Point,
  type Vector,
  type SymbolDefinition,
} from '../../document/src';
import { objectBounds } from './layout';
import { projectSceneData } from '../../document/src/scenes';
import { hasBlur, sameBlur } from '../../document/src/blur';
import { instancePixelFilters, symbolEffectVisible, visibleSymbolEffects } from '../../document/src/symbol-effects';
import type { PixelFilter } from '../../document/src/filters';
import { copyVectors } from '../../document/src/groups';
import { matrix, multiply, type Matrix } from './affine';

/** A new button gets Flash's four labelled state frames: Up, Over, Down and Hit.
 * Only Up starts with artwork; the other states show it until they get a keyframe. */
export function flashButtonStates(): Pick<SymbolDefinition, 'buttonStates'> & { timeline: NonNullable<SymbolDefinition['timeline']> } {
  return {
    buttonStates: { up: 0, over: 1, down: 2, hit: 3 },
    timeline: { duration: 4, keys: [], frameLabels: ['Up', 'Over', 'Down', 'Hit'].map((name, frame) => ({ frame, name })) },
  };
}

export function symbolInstance(definition: SymbolDefinition, x: number, y: number): Vector {
  if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('Invalid symbol placement.');
  return {
    id: id(),
    kind: 'symbol',
    symbolId: definition.id,
    ...(definition.defaultPlayback==='movie'?{symbolPlayback:{mode:'movie' as const,firstFrame:0}}:{}),
    x,
    y,
    ...(definition.registrationOffset ? { pivot: { x: definition.width / 2 - definition.registrationOffset.x, y: definition.height / 2 - definition.registrationOffset.y } } : {}),
    width: definition.width,
    height: definition.height,
    rotation: 0,
    fill: '#000000',
    stroke: '#000000',
    strokeWidth: 0,
    points: [],
  };
}

/** Rebase every exposure and compensate placements so the artwork stays on stage. */
export function setSymbolRegistration(project: Project, definition: SymbolDefinition, index: number) {
  if (!Number.isInteger(index) || index < 0 || index > 8) throw Error('Choose a registration point.');
  const x = definition.width * (index % 3) / 2, y = definition.height * Math.floor(index / 3) / 2;
  const dx = x - (definition.registrationOffset?.x ?? 0), dy = y - (definition.registrationOffset?.y ?? 0);
  for (const art of symbolArtworks(definition)) for (const shape of art) {
    shape.x -= dx;
    shape.y -= dy;
  }
  const compensate = (instance: Vector) => {
    if (instance.symbolId !== definition.id || instance.kind !== 'symbol') return;
    const [a,b,c,d] = matrix(instance);
    const u = dx * (definition.width ? instance.width / definition.width : 1);
    const v = dy * (definition.height ? instance.height / definition.height : 1);
    const pivot = symbolLocalPivot(instance);
    instance.x += a*u + c*v;
    instance.y += b*u + d*v;
    instance.pivot = {x:pivot.x-u, y:pivot.y-v};
  };
  for (const scene of projectSceneData(project)) for (const layer of scene.layers)
    for (const key of layer.keys) key.shapes.forEach(compensate);
  for (const owner of project.symbols ?? []) for (const art of symbolArtworks(owner)) art.forEach(compensate);
  if (definition.multiFramePivot) { definition.multiFramePivot.x -= dx; definition.multiFramePivot.y -= dy; }
  if (index) definition.registrationOffset = {x,y};
  else delete definition.registrationOffset;
}

/** The instance's rotation point lives in placement coordinates, independent of its artwork. */
export function symbolLocalPivot(instance: Vector): Point {
  return instance.pivot ?? { x: instance.width / 2, y: instance.height / 2 };
}
export function symbolFrame(
  definition: SymbolDefinition,
  frame: number,
  playback?: Vector['symbolPlayback'],
): Vector[] {
  return symbolExposures(definition, frame, playback).flatMap((e) => e.shapes);
}
export function symbolLocalFrame(duration: number, frame: number, playback?: Vector['symbolPlayback']) {
  const start = Math.min(playback?.firstFrame ?? 0, duration - 1);
  const elapsed = Math.max(0, Math.floor(frame));
  return playback?.mode === 'single'
    ? start
    : playback?.mode === 'once'
      ? Math.min(start + elapsed, duration - 1)
      : (start + elapsed) % duration;
}
export function symbolExposures(
  definition: SymbolDefinition,
  frame: number,
  playback?: Vector['symbolPlayback'],
) {
  if (!definition.timeline) return definition.baseLayer?.visible===false ? [] : [{ shapes: definition.shapes, age: 0, layerId: '@base' }];
  // A button doesn't play through its frames: unless a player asks for a state's frame,
  // it shows its Up frame, as in Flash.
  const shown = definition.buttonStates && playback?.mode !== 'single'
    ? { mode: 'single' as const, firstFrame: definition.buttonStates.up } : playback;
  const f = symbolLocalFrame(definition.timeline.duration, frame, shown);
  return symbolLayers(definition)
    // Guide layers only steer motion; like on the main timeline they never draw in output.
    .filter((l) => l.visible && !l.collisionLayer && !l.guideLayer)
    .map((layer) => {
      const key = keyAt(layer, f);
      return { shapes: key.shapes, age: f - key.frame, layerId: layer.id };
    });
}
export function hasVisibleSymbolCompositing(shape: Vector) {
  return shape.kind === 'symbol' && (
    !!shape.instanceBlur && symbolEffectVisible(shape, 'blur') ||
    !!shape.instanceBlend && symbolEffectVisible(shape, 'blend') ||
    !!shape.instanceTint?.amount && symbolEffectVisible(shape, 'tint') ||
    !!instancePixelFilters(visibleSymbolEffects(shape)));
}
export function hasInstanceBlur(project: Pick<Project,'layers'|'symbols'>) {
  const filtered=(shape:Vector)=>!!shape.groupBlur || hasVisibleSymbolCompositing(shape);
  return project.layers.some(layer=>layer.keys.some(key=>key.shapes.some(filtered))) ||
    (project.symbols??[]).some(def=>symbolArtworks(def).some(art=>art.some(filtered)));
}
export type SymbolPaintItem = Vector | {
  kind: 'masked-symbol';
  drawingGroup?: true;
  blendMode?: Vector['instanceBlend'];
  tint?: Vector['instanceTint'];
  blurRadius?: Vector['blurRadius'];
  /** Drop shadow, glow, bevel, gradient and color filters in running order; includes the blur when present. */
  filters?: PixelFilter[];
  opacity: number;
  masks: NonNullable<Project['layerMasks']>;
  layers: { id: string; visible: boolean; items: SymbolPaintItem[] }[];
};

// A group is a contiguous run in the original paint order. Only combine members
// carrying the same effect and ancestry. The vectors stay available to hit testing.
export function groupDrawingPaint(items: SymbolPaintItem[]): SymbolPaintItem[] {
  if (!items.some(item => item.kind !== 'masked-symbol' && item.groupBlur)) return items;
  const output: SymbolPaintItem[] = [];
  let previous: Vector['groupBlur'], members: SymbolPaintItem[] = [];
  for (const item of items) {
    const effect = item.kind !== 'masked-symbol' && item.groupBlur && (hasBlur(item.groupBlur.radius) || item.groupBlur.blendMode || item.groupBlur.tint?.amount) && item.groups?.includes(item.groupBlur.group)
      ? item.groupBlur : undefined;
    if (!effect) output.push(item);
    else {
      if (effect.group !== previous?.group || !sameBlur(effect.radius, previous.radius) || effect.blendMode !== previous.blendMode ||
          effect.tint?.amount !== previous.tint?.amount || effect.tint?.color !== previous.tint?.color) {
        members = [];
        output.push({kind:'masked-symbol', drawingGroup:true, opacity:1, blurRadius:effect.radius, blendMode:effect.blendMode, tint:effect.tint?.amount?effect.tint:undefined, masks:[],
          layers:[{id:'drawing-group',visible:true,items:members}]});
      }
      members.push(item);
    }
    previous = effect;
  }
  return output;
}

/** The instance, definition size, layer and options a child was placed from. */
export type SymbolChildSource = { source: Vector; definition: Pick<SymbolDefinition, 'width' | 'height'>; layerId: string; options: SymbolPlacementOptions };
/** How `expandSymbols` placed one artwork shape of a symbol into its parent. */
export type SymbolChildPlacement = {
  /** The parent instance's matrix, scaled from the definition's size to the instance's. */
  parent: Matrix;
  prefix: string;
  opacity: number;
  groups?: string[];
  preserveAuthoredEffects?: boolean;
  omitDefaultOpacity?: boolean;
};
/** How `expandSymbols` treats an instance's opacity and effects. */
export type SymbolPlacementOptions = { painted?: boolean; ignoreSymbolOpacity?: boolean; preserveAuthoredEffects?: boolean; omitDefaultOpacity?: boolean };
/** Where `expandSymbols` places the artwork of one layer of an instance. `painted`: the instance
 * paints through a group (masks or effects) that applies its opacity instead. */
export function symbolChildPlacement(source: Vector, definition: Pick<SymbolDefinition, 'width' | 'height'>, layerId: string,
  options: SymbolPlacementOptions = {}): SymbolChildPlacement {
  const paint = options.preserveAuthoredEffects ? source : visibleSymbolEffects(source);
  return {
    parent: multiply(matrix(source), [
      definition.width ? source.width / definition.width : 1,
      0,
      0,
      definition.height ? source.height / definition.height : 1,
      0,
      0,
    ]),
    prefix: source.id + (layerId === '@base' ? '' : '/' + layerId),
    opacity: options.painted || options.ignoreSymbolOpacity ? 1 : paint.opacity ?? 1,
    groups: source.groups,
    preserveAuthoredEffects: options.preserveAuthoredEffects,
    omitDefaultOpacity: options.omitDefaultOpacity,
  };
}
/** Place one artwork shape of a symbol into its parent, as `expandSymbols` does. */
export function placeSymbolChild(original: Vector, placement: SymbolChildPlacement): Vector {
  const child = clone(placement.preserveAuthoredEffects ? original : visibleSymbolEffects(original)),
    m = multiply(placement.parent, matrix(child));
  child.id = placement.prefix + '/' + child.id;
  child.x = m[4];
  child.y = m[5];
  child.rotation = 0;
  child.transform = [m[0], m[1], m[2], m[3]];
  if (!placement.omitDefaultOpacity || child.opacity !== undefined || placement.opacity !== 1)
    child.opacity = (child.opacity ?? 1) * placement.opacity;
  if(child.groupBlur)child.groupBlur.group=placement.prefix+'/'+child.groupBlur.group;
  child.groups = [
    ...(placement.groups ?? []),
    ...(child.groups ?? []).map((g) => placement.prefix + '/' + g),
  ];
  return child;
}
export function expandSymbols(
  project: Pick<Project, 'symbols'>,
  shapes: Vector[],
  frame = 0,
  movieFrame?: (shape: Vector, buttonOwner?: string) => number,
  preserveMovie?: (shape: Vector) => boolean,
  preserveSymbol?: (shape: Vector, frame: number) => boolean,
  paintItems?: SymbolPaintItem[],
  buttonFrame?: (shape: Vector, container?: SymbolPaintItem[]) => number | undefined,
  options?: { omitDefaultOpacity?: boolean; ignoreSymbolOpacity?: boolean; preserveAuthoredEffects?: boolean; placedSymbol?: (placed:Vector, authored:Vector, inheritedAlpha:number)=>void;
    /** Called for each placed child, with the instance it was placed from. */
    placedChild?: (placed:Vector, authored:Vector, placement:SymbolChildPlacement, from:SymbolChildSource)=>void },
): Vector[] {
  const definitions = new Map((project.symbols ?? []).map((s) => [s.id, s]));
  const result: Vector[] = [];
  let visited = 0;
  function expand(shapes: Vector[], frame: number, ancestry: string[], items?: SymbolPaintItem[], buttonOwner?: string,
    ignoreSymbolOpacity = false) {
    for (const source of shapes) {
      if (++visited > 800000) throw new Error('Expanded symbol artwork exceeds the frame limit.');
      if (source.kind !== 'symbol') {
        result.push(source);
        items?.push(source);
        continue;
      }
      if (source.symbolPlayback?.mode === 'movie' && preserveMovie?.(source)) {
        result.push(source);
        items?.push(source);
        continue;
      }
      const definition = definitions.get(source.symbolId!);
      if (!definition) throw new Error('Missing symbol definition.');
      if (ancestry.includes(definition.id) || ancestry.length >= 8)
        throw new Error('Nested symbol cycle or depth limit.');
      if (preserveSymbol?.(source, frame)) {
        result.push(source);
        items?.push(source);
        continue;
      }
      const mapped = definition.buttonStates && buttonFrame?.(source, items);
      const exposures = symbolExposures(
        definition,
        source.symbolPlayback?.mode === 'movie' ? (movieFrame?.(source, buttonOwner) ?? 0) : frame,
        mapped === undefined ? source.symbolPlayback : { mode: 'single', firstFrame: mapped },
      );
      const paint = options?.preserveAuthoredEffects ? source : visibleSymbolEffects(source);
      const masks = items && definition.timeline?.layerMasks;
      const filters = items && !definition.buttonStates ? instancePixelFilters(paint) : undefined;
      const blurRadius = items && !filters && !definition.buttonStates && hasBlur(paint.instanceBlur) ? paint.instanceBlur : undefined;
      const blendMode=items && !definition.buttonStates ? paint.instanceBlend : undefined;
      const tint=items && !filters && !definition.buttonStates && paint.instanceTint?.amount ? paint.instanceTint : undefined;
      const paintedLayers = masks?.length || blurRadius || blendMode || tint || filters ? symbolLayers(definition).map(layer => ({
        id: layer.id, visible: layer.visible, items: [] as SymbolPaintItem[],
      })) : undefined;
      const instanceOpacity = ignoreSymbolOpacity ? 1 : paint.opacity ?? 1;
      if (paintedLayers) items!.push({ kind: 'masked-symbol', opacity: instanceOpacity, masks:masks??[], ...(blurRadius?{blurRadius}:{}), ...(blendMode?{blendMode}:{}), ...(tint?{tint}:{}), ...(filters?{filters}:{}), layers: paintedLayers });
      // Mask sources still use their authored alpha when clipping selectable artwork.
      const maskSources = ignoreSymbolOpacity && masks?.length ? new Set(masks.map(mask => mask.maskLayerId)) : undefined;
      const placementOptions: SymbolPlacementOptions = { painted: !!paintedLayers, ignoreSymbolOpacity,
        preserveAuthoredEffects: options?.preserveAuthoredEffects, omitDefaultOpacity: options?.omitDefaultOpacity };
      for (const exposure of exposures) {
        const layerItems = paintedLayers?.find(l => l.id === exposure.layerId)?.items ?? items;
        const artwork = exposure.shapes;
        if (result.length + artwork.length > 100000)
          throw new Error('Expanded symbol artwork exceeds the frame limit.');
        const placement = symbolChildPlacement(source, definition, exposure.layerId, placementOptions);
        const from: SymbolChildSource | undefined = options?.placedChild && { source, definition, layerId: exposure.layerId, options: placementOptions };
        for (const original of artwork) {
          const child = placeSymbolChild(original, placement);
          options?.placedChild?.(child, original, placement, from!);
          if (child.kind === 'symbol') {
            options?.placedSymbol?.(child,original,placement.opacity);
            expand([child], exposure.age, [...ancestry, definition.id], layerItems, mapped === undefined ? buttonOwner : source.id,
              ignoreSymbolOpacity && !maskSources?.has(exposure.layerId));
          } else {
            result.push(child);
            layerItems?.push(child);
          }
        }
      }
    }
  }
  expand(shapes, frame, [], paintItems, undefined, options?.ignoreSymbolOpacity);
  return result;
}
/** Flatten fixed graphic poses; retain movie and animated-parent boundaries. */
export function expandStaticButtonContainers(project: Project, shapes: Vector[], options?: Parameters<typeof expandSymbols>[8]): Vector[] {
  const definitions = new Map(project.symbols?.map((d) => [d.id, d]));
  return shapes.flatMap((source) => {
    const definition = definitions.get(source.symbolId!);
    if (
      source.kind !== 'symbol' ||
      !definition ||
      definition.buttonStates ||
      ((definition.timeline?.duration ?? 1) > 1 && source.symbolPlayback?.mode !== 'single') ||
      source.symbolPlayback?.mode === 'movie'
    )
      return [source];
    const ages = new Map<string, number>();
    return expandSymbols(project, [source], 0, undefined, undefined, (child, age) => {
      ages.set(child.id, age);
      const d = definitions.get(child.symbolId!);
      return (
        !!d?.buttonStates ||
        ((d?.timeline?.duration ?? 1) > 1 && child.symbolPlayback?.mode !== 'single') ||
        child.symbolPlayback?.mode === 'movie'
      );
    }, undefined, undefined, options).map((child) => {
      const d = definitions.get(child.symbolId!);
      // Detaching a fixed pose must retain the exposure age supplied to graphic children.
      const duration = d?.timeline?.duration ?? 1;
      const first = Math.min(child.symbolPlayback?.firstFrame ?? 0, duration - 1);
      const elapsed = Math.max(0, Math.floor(ages.get(child.id) ?? 0));
      if (
        child.kind === 'symbol' &&
        d?.timeline &&
        !d.buttonStates &&
        child.symbolPlayback?.mode !== 'movie'
      )
        return {
          ...child,
          symbolPlayback: {
            mode: 'single' as const,
            firstFrame:
              child.symbolPlayback?.mode === 'single'
                ? first
                : child.symbolPlayback?.mode === 'once'
                  ? Math.min(first + elapsed, duration - 1)
                  : (first + elapsed) % duration,
          },
        };
      return child;
    });
  });
}

export function convertToSymbol(
  project: Project,
  layerId: string,
  frame: number,
  selected: string[],
  name: string,
  registration = 0,
): Vector {
  if (!Number.isInteger(registration) || registration < 0 || registration > 8) throw Error('Choose a registration point.');
  const layer = project.layers.find((l) => l.id === layerId),
    label = name.trim();
  if (!layer || layer.locked || !layer.visible || layer.drawingMode === 'merge')
    throw new Error('Choose a visible unlocked object layer.');
  if (!label || label.length > 200 || (project.symbols?.length ?? 0) >= MAX_SYMBOLS)
    throw new Error(`Enter a symbol name (up to 200 characters); library limit is ${MAX_SYMBOLS.toLocaleString('en-US')}.`);
  const key = keyAt(layer, frame),
    shapes = key.shapes,
    ids = new Set(selected),
    chosen = shapes.filter((s) => ids.has(s.id));
  if (!chosen.length || chosen.length !== ids.size)
    throw new Error('Select artwork on this layer and frame.');
  const groups = new Set(chosen.flatMap((s) => s.groups ?? []));
  if (shapes.some((s) => !ids.has(s.id) && s.groups?.some((g) => groups.has(g))))
    throw new Error('Select complete groups before creating a symbol.');
  const first = shapes.findIndex((s) => ids.has(s.id));
  if (shapes.slice(first, first + chosen.length).some((s) => !ids.has(s.id)))
    throw new Error('Select consecutive artwork in the paint stack.');
  if (
    (project.symbols ?? []).reduce(
      (sum, s) => sum + symbolArtworks(s).reduce((n, art) => n + art.length, 0),
      0,
    ) +
      chosen.length >
    MAX_SYMBOL_ARTWORK
  )
    throw new Error('Symbol artwork budget exceeded.');
  let x = Infinity, y = Infinity, right = -Infinity, bottom = -Infinity;
  for (const shape of chosen) {
    const leaves = shape.kind === 'symbol' ? expandSymbols(project, [shape], frame - key.frame) : [shape];
    for (const leaf of leaves.length ? leaves : [shape]) {
      const bounds = objectBounds(leaf);
      x = Math.min(x, bounds.left);
      y = Math.min(y, bounds.top);
      right = Math.max(right, bounds.right);
      bottom = Math.max(bottom, bounds.bottom);
    }
  }
  const definition: SymbolDefinition = {
    id: id(),
    name: label,
    width: right - x,
    height: bottom - y,
    shapes: clone(chosen),
  };
  if (registration) {
    const offset = { x: definition.width * (registration % 3) / 2, y: definition.height * Math.floor(registration / 3) / 2 };
    definition.registrationOffset = offset;
    x += offset.x;
    y += offset.y;
  }
  definition.shapes.forEach((s) => {
    s.x -= x;
    s.y -= y;
  });
  const library = project.symbols ?? [];
  const symbols = [...library, definition];
  const children = chosen.filter((shape) => shape.kind === 'symbol');
  if (children.length) {
    const definitions = new Map(library.map((symbol) => [symbol.id, symbol]));
    let longestGraphic = 1;
    for (const child of children) {
      const referenced = definitions.get(child.symbolId!);
      if (!referenced) throw new Error('Missing symbol definition.');
      if (!referenced.buttonStates && child.symbolPlayback?.mode !== 'single' && child.symbolPlayback?.mode !== 'movie')
        longestGraphic = Math.max(longestGraphic, referenced.timeline?.duration ?? 1);
    }
    // A static definition sends age zero to graphic children. Keep the original
    // hold on the new timeline so their authored playback advances as before.
    if (longestGraphic > 1) {
      const end = layer.keys.find((candidate) => candidate.frame > key.frame)?.frame ?? project.duration;
      definition.timeline = { duration: Math.min(10000, Math.max(longestGraphic, end - key.frame)), keys: [] };
    }
    // Check the extra dependency boundary before changing the caller's artwork.
    validateProject({ ...project, symbols });
  }
  const instance = symbolInstance(definition, x, y);
  instance.symbolPlayback = { mode: 'loop', firstFrame: 0 };
  project.symbols = symbols;
  shapes.splice(first, chosen.length, instance);
  return instance;
}
export function symbolUsed(project: Project, symbolId: string): boolean {
  return (
    Array.from(projectSceneData(project)).some(scene => scene.layers.some(l =>
      l.keys.some(k => k.shapes.some(s => s.symbolId === symbolId)))) ||
    (project.symbols ?? []).some((d) =>
      symbolArtworks(d).some((art) => art.some((s) => s.symbolId === symbolId)),
    )
  );
}
export function duplicateSymbol(project: Project, symbolId: string): SymbolDefinition {
  const source = project.symbols?.find((s) => s.id === symbolId);
  if (!source) throw new Error('Missing symbol definition.');
  const definition = clone(source);
  definition.id = id();
  delete definition.scriptClass;
  definition.name = source.name.slice(0, 195) + ' copy';
  const symbols = [...(project.symbols ?? []), definition];
  validateProject({ ...project, symbols });
  project.symbols = symbols;
  return definition;
}
export function makeSymbolUnique(
  project: Project,
  layerId: string,
  frame: number,
  instanceId: string,
): void {
  const layer = project.layers.find((l) => l.id === layerId);
  if (!layer || layer.locked || !layer.visible || layer.drawingMode === 'merge')
    throw new Error('Choose a visible unlocked object layer.');
  const instance = keyAt(layer, frame).shapes.find((s) => s.id === instanceId);
  if (instance?.kind !== 'symbol') throw new Error('Select a symbol instance.');
  const definition = duplicateSymbol(project, instance.symbolId!);
  instance.symbolId = definition.id;
}
// Replacement retains each instance's placement and box; its new artwork fits that box.
export function replaceSymbolArtwork(
  project: Project,
  symbolId: string,
  layerId: string,
  frame: number,
  selected: string[],
): void {
  const source = project.symbols?.find((s) => s.id === symbolId);
  if (!source) throw new Error('Missing symbol definition.');
  if (source.timeline) throw new Error('Edit animated artwork through the symbol timeline.');
  const draft = clone(project);
  const layer = draft.layers.find((candidate) => candidate.id === layerId);
  if (layer && !layer.locked && layer.visible && layer.drawingMode !== 'merge') {
    const ids = new Set(selected);
    if (keyAt(layer, frame).shapes.some((shape) => ids.has(shape.id) && shape.kind === 'symbol'))
      throw new Error('Open the containing symbol in the main editor to replace nested symbols.');
  }
  // Reuse selection/group/stack checks on a detached project, without consuming a library slot.
  draft.symbols = [];
  const instance = convertToSymbol(draft, layerId, frame, selected, source.name);
  const replacement = draft.symbols!.find((s) => s.id === instance.symbolId)!;
  if (!replacement.width || !replacement.height || !source.width || !source.height)
    throw new Error('Replacement artwork and symbol must have nonzero width and height.');
  replacement.id = source.id;
  if (source.scriptClass) replacement.scriptClass = source.scriptClass;
  if (source.registrationOffset) {
    const x = source.registrationOffset.x * replacement.width / source.width;
    const y = source.registrationOffset.y * replacement.height / source.height;
    replacement.registrationOffset = { x, y };
    for (const shape of replacement.shapes) {
      shape.x -= x;
      shape.y -= y;
    }
  }
  if (source.buttonStates) replacement.buttonStates = clone(source.buttonStates);
  if (source.buttonSounds) replacement.buttonSounds = clone(source.buttonSounds);
  if (source.multiFramePivot) replacement.multiFramePivot = clone(source.multiFramePivot);
  if (source.baseLayer) replacement.baseLayer = clone(source.baseLayer);
  if (source.openMotionTween) replacement.openMotionTween = clone(source.openMotionTween);
  const symbols = project.symbols!.map((s) => (s.id === source.id ? replacement : s));
  validateProject({ ...project, symbols });
  project.symbols = symbols;
}
export function breakSymbol(
  project: Project,
  instance: Vector,
  frame = 0,
  movieFrame?: Parameters<typeof expandSymbols>[3],
): Vector[] {
  if (instance.kind !== 'symbol') throw new Error('Select a symbol instance.');
  const definitions = new Map(project.symbols?.map(definition => [definition.id, definition]));
  const ages = new Map<string, number>();
  // Resolve the parent's pose and transform without compositing its instance effects.
  const placement = { ...instance, opacity: 1 };
  const parts = expandSymbols(project, [placement], frame, movieFrame, undefined, (shape, age) => {
    if (shape === placement) return false;
    ages.set(shape.id, age);
    return true;
  }, undefined, (shape) => definitions.get(shape.symbolId!)?.buttonStates?.up, {
    omitDefaultOpacity: true, preserveAuthoredEffects: true,
  });
  for (const part of parts) {
    if (part.kind !== 'symbol') continue;
    const definition = definitions.get(part.symbolId!);
    if (!definition?.timeline || definition.buttonStates) continue;
    const playback = part.symbolPlayback;
    const age = playback?.mode === 'movie' ? movieFrame?.(part) ?? 0 : ages.get(part.id) ?? 0;
    if (age)
      part.symbolPlayback = { ...playback, mode: playback?.mode ?? 'loop',
        firstFrame: symbolLocalFrame(definition.timeline.duration, age, playback) };
  }
  const scope = instance.groups ?? [];
  return copyVectors(parts, scope.length, scope, { x: 0, y: 0 });
}

/** Edit in definition coordinates; retain registration and every instance's mapping. */
export function updateSymbolArtwork(project: Project, symbolId: string, artwork: Vector[]): void {
  const definition = project.symbols?.find((s) => s.id === symbolId);
  if (!definition) throw new Error('Missing symbol definition.');
  const replacement = { ...definition, shapes: clone(artwork) };
  const symbols = project.symbols!.map((s) => (s.id === symbolId ? replacement : s));
  validateProject({ ...project, symbols });
  project.symbols = symbols;
}
export function updateSymbolTimeline(
  project: Project,
  symbolId: string,
  definition: SymbolDefinition,
): void {
  updateSymbolTimelines(project, [[symbolId, definition]]);
}

export function updateSymbolTimelines(project: Project, edits: readonly (readonly [string, SymbolDefinition])[]): void {
  if (!edits.length) return;
  const replacements = new Map<string, SymbolDefinition>();
  const previousDurations = new Map<string, number>();
  for (const [id, definition] of edits) {
    const existing = project.symbols?.find(symbol => symbol.id === id);
    if (!existing) throw new Error('Missing symbol definition.');
    if (replacements.has(id)) throw new Error('Duplicate symbol definition edit.');
    const replacement = {
      ...existing,
      shapes: clone(definition.shapes),
      ...(definition.baseLayer ? { baseLayer: clone(definition.baseLayer) } : {}),
      multiFramePivot: definition.multiFramePivot ? clone(definition.multiFramePivot) : undefined,
      buttonStates: definition.buttonStates ? clone(definition.buttonStates) : undefined,
      timeline: definition.timeline ? clone(definition.timeline) : undefined,
    };
    if (definition.buttonSounds !== undefined) replacement.buttonSounds = clone(definition.buttonSounds);
    else delete replacement.buttonSounds;
    if (definition.openMotionTween) replacement.openMotionTween = clone(definition.openMotionTween);
    else delete replacement.openMotionTween;
    const previous = existing.timeline?.duration ?? 1;
    if (previous !== (replacement.timeline?.duration ?? 1)) previousDurations.set(id, previous);
    replacements.set(id, replacement);
  }
  const symbols = (project.symbols ?? []).map(symbol => replacements.get(symbol.id) ?? symbol);
  const candidate = { ...project, symbols };
  validateProject(candidate);
  const repaired = preserveGraphicTweenBoundaries(candidate, previousDurations);
  if (repaired.layers !== project.layers) project.layers = repaired.layers;
  if (repaired.scenes !== project.scenes) project.scenes = repaired.scenes;
  project.symbols = symbols;
}
