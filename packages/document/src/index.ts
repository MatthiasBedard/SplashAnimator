import { MAX_AUDIO_ENVELOPE_POINTS, MAX_AUDIO_FILE_BYTES, MAX_AUDIO_PCM_BYTES } from './audio-limits';
import { appendHistory, HISTORY_BYTE_LIMIT, HISTORY_STEP_LIMIT, HistoryCapture, HistoryEntry, historyBytes, moveHistory } from './history-storage';
import {validateSavedLayerMasks} from './layer-masks';
import { validateBoneAttachment, validateBoneBinding, type BoneAttachment, type BoneBinding } from './bone-binding';
import { validateArmature, type Armature } from './armature';
import { clickActionProblem, type ClickAction } from './click-action';
export type { ClickAction, ClickActionKind } from './click-action';
export type { Armature, ArmatureBone, ArmatureBinding, ArmatureSkin, ArmaturePose } from './armature';
import { EMBEDDED_FONT_PROJECT_BYTES, validateEmbeddedFont, type EmbeddedFont } from './embedded-font';
import { MAX_BITMAP_DATA_URL_LENGTH, MAX_BITMAP_FILE_BYTES, MAX_BITMAP_PIXELS, MAX_BITMAP_SIDE, MAX_PROJECT_BITMAP_DATA_URL_LENGTH } from './bitmap-limits';
import { MAX_LAYER_FOLDERS, MAX_SYMBOLS, MAX_TIMELINE_LAYERS } from './limits';
import { bitmapDataUrlFormat, bitmapFileExtension, bitmapHeaderSize, storedBitmap } from './bitmap-format';
import { resolveGuideArtwork, type LiveColorKey, type LiveNumericKey, validateLiveMotionData, validateLiveMotionLayer, preflightLiveGraphicSource, type LiveMotionSpan } from './live-motion';
export type { LiveMotionSpan } from './live-motion';
import { isPaintColor } from './paint-color';
export * from './paint-color';
export * from './sealed-geometry';
import type { MotionContourCorrespondence } from './motion-contour';
import { validateMotionGradientStops, type MotionGradientStops } from './motion-gradient';
import { validateMotionEase, type MotionEase } from './motion-ease';
import type { MotionRotation } from './motion-rotation';
import type { MotionPath } from './motion-path';
import { validateLibraryOrganization, type LibraryFolder, type LibraryLocation, type LibraryLink } from './library';
import { validateLinkedProjects, type LinkedAsset, type LinkedProject } from './linked-projects';
import { canonicalTextRuns, type TextRun } from '../../geometry/src/rich-text';
import { validateDynamicTextBinding } from './dynamic-text';
import { TEXT_ALIGNS, validParagraphFormat, type TextAlign } from './text-format';
import { readFrameLabels, validateFrameLabels, type FrameLabel } from './frame-labels';
export type { FrameLabel } from './frame-labels';
import { readFrameComments, validateFrameComments, type FrameComment } from './frame-comments';
import { projectWithSceneData, validateSceneCatalog, type SceneCatalog } from './scenes';
import { isBlendMode, type BlendMode } from './blend-modes';
import { validBlur, type Blur } from './blur';
import { validSymbolEffectIds, type SymbolEffectId } from './symbol-effects';
import { validStrokeStyle, type StrokeStyle } from './stroke-style';
import { FILTER_FIELDS, validInstanceFilter, type InstanceFilters } from './filters';
export type { InstanceFilters } from './filters';
export type { StrokeStyle } from './stroke-style';
export type { FrameComment } from './frame-comments';
/** Existing per-vector point bound shared with gesture producers. */
export const MAX_VECTOR_POINTS = 100000;
export const MAX_PROJECT_DURATION = 100000;
/** Existing aggregate stored artwork budget across symbol definitions. */
export const MAX_SYMBOL_ARTWORK = 100000;
export type Point = {
  x: number;
  y: number;
  pressure?: number;
  tiltX?: number;
  tiltY?: number;
  twist?: number;
};
export type BezierNode = Point & { in?: Point; out?: Point };
export type Brush = {
  pressure: boolean;
  minimum: number;
  response?: number;
  opacityProfile?: { minimum: number; response: number };
  tilt: boolean;
  twist?: boolean;
  aspect: number;
  angle: number;
};
export type Gradient = {
  kind: 'linear' | 'radial';
  from: Point;
  to: Point;
  transform?: [number, number, number, number];
  stops: { offset: number; color: string; opacity?: number }[];
  /** Flash overflow beyond the ends: Extend (absent), Reflect or Repeat. */
  spread?: 'reflect' | 'repeat';
  /** Interpolate stop colors in linear light (Flash "Linear RGB"). */
  linearRGB?: true;
  /** Radial focal point along the gradient axis, -1 to 1 (exclusive); 0 is centered. */
  focal?: number;
};
export type Tint = { color: string; amount: number };
import { hasSpatialTiming, splitSpatial, validateCameraTiming, validateCameraTweens, validateSpatial, type CameraTweens, type Camera, type Depth, type SpatialKey } from './camera';
export type Vector = InstanceFilters & {
  depth?: Depth;
  id: string;
  bone?: BoneBinding;
  boneAttachment?: BoneAttachment;
  symbolId?: string;
  symbolPlayback?: { mode: 'loop' | 'once' | 'single' | 'movie'; firstFrame: number; keyframeCut?: true };
  instanceName?: string;
  /** What a click on this symbol instance does while the movie plays, without a script. */
  clickAction?: ClickAction;
  /** Outer-to-inner group ancestry; geometry remains in layer coordinates. */
  groups?: string[];
  kind:
    'rectangle' | 'ellipse' | 'line' | 'path' | 'brush' | 'bezier' | 'polygon' | 'text' | 'symbol';
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  /** Additional local affine basis after rotation; preserves original editable geometry. */
  transform?: [number, number, number, number];
  pivot?: Point;
  /** Derive the authoring box from explicit path controls in their saved basis. */
  controlBounds?: true;
  fill: string;
  stroke: string;
  strokeWidth: number;
  points: Point[];
  nodes?: BezierNode[];
  closed?: boolean;
  cornerRadius?: number;
  brush?: Brush;
  fillEnabled?: boolean;
  strokeCap?: 'round' | 'butt' | 'square';
  strokeJoin?: 'round' | 'bevel' | 'miter';
  /** Dashed, dotted, ragged, stipple or hatched line. Absent means a solid line. */
  strokeStyle?: StrokeStyle;
  opacity?: number;
  /** Signed blend of authored RGB paint toward black or white. */
  paintBrightness?: number;
  blurRadius?: Blur;
  instanceBlur?: Blur;
  instanceEffectOrder?: SymbolEffectId[];
  instanceHiddenEffects?: SymbolEffectId[];
  tint?: Tint;
  instanceTint?: Tint;
  instanceBlend?: BlendMode;
  groupBlur?: { group: string; radius: Blur; tint?: Tint; blendMode?: BlendMode };
  blendMode?: BlendMode;
  text?: {
    content: string;
    dynamicBinding?: string;
    input?: true;
    runs?: TextRun[];
    font: string;
    size: number;
    bold: boolean;
    italic: boolean;
    align: TextAlign;
    /** Paragraph formatting in pixels: first-line indent, side margins, and space added after each line. */
    indent?: number;
    marginLeft?: number;
    marginRight?: number;
    leading?: number;
    scaleX?: number;
    scaleY?: number;
    wrapWidth?: number;
    lineHeight?: number;
    letterSpacing?: number;
    wordSpacing?: number;
    direction?: 'ltr' | 'rtl';
    kerning?: 'auto' | 'normal' | 'none';
    /** Solid color behind the text box. Absent means no background. */
    background?: string;
    /** Outline of the text box. Absent means no border. */
    border?: { color: string; width: number };
  };
  contours?: BezierNode[][];
  drawingMode?: 'object' | 'merge';
  fillRule?: 'nonzero' | 'evenodd';
  gradient?: Gradient;
  /** Gradient stroke paint; `stroke` remains the solid fallback color. */
  strokeGradient?: Gradient;
  bitmap?: {
    assetId: string;
    x: number;
    y: number;
    width: number;
    height: number;
    repeat?: boolean;
    transform?: [number, number, number, number];
  };
};
export type OpenMotionTween = { affine: boolean; ease: MotionEase };
export type Keyframe = { spatial?: SpatialKey; frame: number; shapes: Vector[]; openMotionTween?: OpenMotionTween; endOfLayer?: true };
export type LayerFolder = { id: string; name: string; parentId?: string; afterLayerId?: string };
export const MOTION_SPAN_OPTIONS = [
  'affine',
  'paint',
  'nodes',
  'primitives',
  'strokeWidth',
  'gradientGeometry',
  'gradientBasis',
  'contourAreas',
  'contourEdges',
  'contourContacts',
  'curveTangents',
  'curveSelfContacts',
  'gradientStops',
  'gradientPremultiplied',
  'pivots',
  'defaultPivots',
  'strokeColor',
] as const;
export type MotionSpanOptions = Partial<
  Record<Exclude<(typeof MOTION_SPAN_OPTIONS)[number], 'gradientStops'>, boolean>
> & { gradientStops?: MotionGradientStops };
export function validateMotionSpanOptions(
  options: unknown,
  topology = true,
  gradientMatching = true,
  advancedGradientMatching = true,
): asserts options is MotionSpanOptions | undefined {
  assert(
    options === undefined ||
      (options !== null &&
        typeof options === 'object' &&
        !Array.isArray(options) &&
        Object.entries(options).every(
          ([key, value]) =>
            (MOTION_SPAN_OPTIONS as readonly string[]).includes(key) &&
            (topology || (MOTION_SPAN_OPTIONS as readonly string[]).indexOf(key) < 7) &&
            (gradientMatching || (MOTION_SPAN_OPTIONS as readonly string[]).indexOf(key) < 12) &&
            (typeof value === 'boolean' ||
              (advancedGradientMatching && key === 'gradientStops' && value !== undefined)),
        )),
    'motion span options',
  );
  const matching = (options as MotionSpanOptions | undefined)?.gradientStops;
  if (matching !== undefined) validateMotionGradientStops(matching);
}
export type BasicMotionSpan = {
  gradientColorTracks?: readonly {stop:number; keys:readonly LiveColorKey[]; eases?:readonly MotionEase[]}[];
  fillColorKeys?: readonly LiveColorKey[];
  strokeColorKeys?: readonly LiveColorKey[];
  shearKeys?: readonly LiveNumericKey[];
  rotationKeys?: readonly LiveNumericKey[];
  scaleXKeys?: readonly LiveNumericKey[];
  scaleYKeys?: readonly LiveNumericKey[];
  fillKeyEases?: readonly MotionEase[];
  strokeKeyEases?: readonly MotionEase[];
  opacityKeyEases?: readonly MotionEase[];
  sxKeyEases?: readonly MotionEase[];
  syKeyEases?: readonly MotionEase[];
  shearKeyEases?: readonly MotionEase[];
  rotationKeyEases?: readonly MotionEase[];
  xKeyEases?: readonly MotionEase[];
  yKeyEases?: readonly MotionEase[];
  xKeys?: readonly LiveNumericKey[];
  yKeys?: readonly LiveNumericKey[];
  opacityKeys?: readonly LiveNumericKey[];
  correspondence?: MotionContourCorrespondence;
  path?: MotionPath;
  rotation?: MotionRotation;
  options?: MotionSpanOptions;
  id: string;
  start: number;
  end: number;
  ease: MotionEase;
  opacityEase?: MotionEase;
  paintEase?: MotionEase;
};
export type Layer = {
  cameraLayer?: true;
  detached?: boolean;
  liveMotionSpans?: LiveMotionSpan[];
  folderId?: string;
  id: string;
  name: string;
  visible: boolean;
  locked: boolean;
  keys: Keyframe[];
  drawingMode?: 'object' | 'merge';
  /** Authoring-view preferences; published artwork and exports ignore these. */
  guideLayer?: true;
  /** Geometry used for Movie Clip collision queries while this layer is exposed. */
  collisionLayer?: true;
  outline?: boolean;
  outlineColor?: string;
  /** IK armature (pose layer). Its keys are generated from this record; see armature.ts. */
  armature?: Armature;
};
export type BitmapAsset = { name: string; width: number; height: number; dataUrl?: string };
export type AudioAsset = {name:string;format:'pcm16-wav';sampleRate:number;channels:1|2;frames:number};
export type AudioGainPoint = { sample: number; gain: number };
export const audioChannelEnvelopeFields = ['leftVolumeEnvelope', 'rightVolumeEnvelope'] as const;
export type AudioClip = {id:string;assetId:string;layerId?:string;startFrame:number;offsetSamples:number;endSamples?:number;gain:number;muted?:boolean;solo?:boolean;repeatCount?:number;loopToEnd?:boolean;playbackFrames?:number;playbackOffsetFrames?:number;playbackWindowFrames?:number;startMode?:'if-idle'|'event'|'stream';balance?:number;balanceEnvelope?:{sample:number;balance:number}[];volumeEnvelope?:AudioGainPoint[];leftVolumeEnvelope?:AudioGainPoint[];rightVolumeEnvelope?:AudioGainPoint[];fadeInSamples?:number;fadeOutSamples?:number};
export type SymbolAudioClip = AudioClip & { layerId: string };
export type Asset = { id: string; path: string; bitmap?: BitmapAsset; audio?:AudioAsset; font?:EmbeddedFont };
export type ButtonStates = { up: number; over: number; down: number; hit: number };
export const buttonSoundStates = ['up', 'over', 'down'] as const;
export type ButtonSoundState = typeof buttonSoundStates[number];
export type ButtonSounds = Partial<Record<ButtonSoundState, string>>;
export function validateButtonSounds(sounds: ButtonSounds | undefined, states: ButtonStates | undefined, audioIds: ReadonlySet<string>) {
  if (sounds === undefined) return;
  assert(states && sounds && typeof sounds === 'object' && !Array.isArray(sounds), 'button sounds require mapped states');
  const entries = Object.entries(sounds);
  assert(entries.length > 0 && entries.every(([state, assetId]) =>
    buttonSoundStates.includes(state as ButtonSoundState) && typeof assetId === 'string' && audioIds.has(assetId)), 'button sound must reference a Library audio asset and a playable state');
}
export type SymbolDefinition = {
  scriptClass?: string;
  registrationOffset?: Point;
  /** Persisted authoring metadata for the reserved bottom track. */
  baseLayer?: Pick<Layer, 'name' | 'visible' | 'locked' | 'outline' | 'outlineColor' | 'folderId'> & { endOfLayer?: true };
  openMotionTween?: OpenMotionTween;
  /** Library insertion preference; existing instance playback remains explicit. */
  defaultPlayback?: 'loop' | 'movie';
  multiFramePivot?: { x: number; y: number };
  buttonStates?: ButtonStates;
  buttonSounds?: ButtonSounds;
  timeline?: {
    duration: number;
    layerMasks?: Project['layerMasks'];
    /** Inactive TypeScript bodies owned by zero-based local frames, not button handlers. */
    frameScripts?: FrameScript[];
    frameLabels?: FrameLabel[];
    frameComments?: FrameComment[];
    audioClips?: SymbolAudioClip[];
    keys: Keyframe[];
    layers?: Layer[];
    /** Live tweens on the base layer. Every in-between frame is also saved in `keys`. */
    liveMotionSpans?: LiveMotionSpan[];
    /** Timeline layer folders, as on the main timeline (schema 81). */
    folders?: LayerFolder[];
  };
  id: string;
  name: string;
  width: number;
  height: number;
  shapes: Vector[];
};
/** Base artwork is the bottom track; additional tracks retain independent keys and metadata. */
export function symbolLayers(definition: SymbolDefinition): Layer[] {
  return [
    {
      id: '@base',
      name: definition.baseLayer?.name ?? 'Artwork',
      visible: definition.baseLayer?.visible ?? true,
      locked: definition.baseLayer?.locked ?? false,
      ...(definition.baseLayer?.outline !== undefined ? {outline:definition.baseLayer.outline}:{}),
      ...(definition.baseLayer?.outlineColor !== undefined ? {outlineColor:definition.baseLayer.outlineColor}:{}),
      ...(definition.baseLayer?.folderId !== undefined ? {folderId:definition.baseLayer.folderId}:{}),
      keys: [{ frame: 0, shapes: definition.shapes,
        ...(definition.baseLayer?.endOfLayer !== undefined ? { endOfLayer: definition.baseLayer.endOfLayer } : {}),
        ...(definition.openMotionTween ? { openMotionTween: definition.openMotionTween } : {}) },
      ...(definition.timeline?.keys ?? [])],
    },
    ...(definition.timeline?.layers ?? []).map(renderedSymbolLayer),
  ];
}
/** Playback reads a live tween's saved in-between frames, so its recipe is left out. */
function renderedSymbolLayer(layer: Layer): Layer {
  if (layer.liveMotionSpans === undefined) return layer;
  const rendered = { ...layer };
  delete rendered.liveMotionSpans;
  return rendered;
}
/** True when a symbol timeline uses live tweens, guide layers or layer folders (schema 81). */
export function symbolUsesSceneTimelineFeatures(definition: SymbolDefinition): boolean {
  return symbolHasLiveMotion(definition) || !!definition.timeline?.folders || definition.baseLayer?.folderId !== undefined ||
    (definition.timeline?.layers ?? []).some(layer => layer.guideLayer || layer.folderId !== undefined);
}
/** True when a symbol timeline stores live tweens (schema 81). */
export function symbolHasLiveMotion(definition: SymbolDefinition): boolean {
  return !!definition.timeline && (definition.timeline.liveMotionSpans !== undefined ||
    (definition.timeline.layers ?? []).some(layer => layer.liveMotionSpans !== undefined));
}
/** Frames a live tween owns between its endpoint keys. */
export function withoutLiveTweenFrames(keys: Keyframe[], spans: readonly LiveMotionSpan[] | undefined): Keyframe[] {
  return spans?.length ? keys.filter(key => !spans.some(span => span.start < key.frame && key.frame < span.end)) : keys;
}
/** A symbol's timeline as it is edited: live tweens own their in-between frames,
 * exactly like layers on the main timeline. */
export function symbolAuthoredLayers(definition: SymbolDefinition): Layer[] {
  const [base, ...rendered] = symbolLayers(definition);
  const spans = definition.timeline?.liveMotionSpans;
  return [
    spans ? { ...base, liveMotionSpans: spans, keys: withoutLiveTweenFrames(base.keys, spans) } : base,
    ...(definition.timeline?.layers ?? []).map((layer, index) => layer.liveMotionSpans === undefined ? rendered[index]
      : { ...layer, keys: withoutLiveTweenFrames(layer.keys, layer.liveMotionSpans) }),
  ];
}
export function symbolArtworks(definition: SymbolDefinition): Vector[][] {
  return symbolLayers(definition).flatMap((l) => l.keys.map((k) => k.shapes));
}
export function hasAudioPlaybackWindow(clip: AudioClip) {
  return clip.playbackOffsetFrames !== undefined || clip.playbackWindowFrames !== undefined;
}
export function hasAudioChannelEnvelopes(clip: Pick<AudioClip, typeof audioChannelEnvelopeFields[number]>) {
  return clip.leftVolumeEnvelope !== undefined || clip.rightVolumeEnvelope !== undefined;
}
export function assertSymbolHasArtwork(layers: readonly Layer[]): void {
  if (!layers.some(layer => layer.keys.some(key => key.shapes.length > 0)))
    throw Error('Keep artwork on at least one frame of the symbol.');
}
export interface FrameScript { frame: number; source: string; layerId?: string }
export type Project = {
  camera?: Camera;
  cameraTweenDefaults?: CameraTweens;
  layerMasks?: {maskLayerId:string;layerIds:string[]}[];
  /** Optional non-rendering organization, independent of timeline layer folders. */
  libraryFolders?: LibraryFolder[];
  libraryLinks?: LibraryLink[];
  libraryItems?: LibraryLocation[];
  /** Other projects whose Library this project uses, stored as references, never copies. */
  linkedProjects?: LinkedProject[];
  /** Local Library items that mirror an item of a linked project (see linked-projects.ts). */
  linkedAssets?: LinkedAsset[];
  /** TypeScript bodies owned by absolute main-timeline frames, independent of artwork keys. */
  frameScripts?: FrameScript[];
  frameLabels?: FrameLabel[];
  frameComments?: FrameComment[];
  /** Root-timeline audio references. File bytes are external assets; no automatic playback. */
  audioClips?: AudioClip[];
  /** Scene mix attenuation before clipping. Omitted means unity; library/script audio is independent. */
  audioMasterGain?: number;
  multiFramePivot?: { x: number; y: number };
  symbols?: SymbolDefinition[];
  folders?: LayerFolder[];
  schemaVersion: 82;
  scenes?: SceneCatalog;
  id: string;
  name: string;
  width: number;
  height: number;
  fps: number;
  background: string;
  duration: number;
  layers: Layer[];
  assets: Asset[];
  guides?: { id: string; axis: 'x' | 'y'; position: number }[];
};
export const id = () => crypto.randomUUID();
export const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
export const DEFAULT_LAYER_OUTLINE = '#00a6b8';
const layerOutlinePalette = [
  DEFAULT_LAYER_OUTLINE, '#e67834', '#9771d1', '#4da461', '#db608e', '#4c85d2', '#bd921e', '#b35a52',
];

export function nextLayerOutlineColor(layers: readonly Layer[]): string {
  const used = new Set(layers.map(layer => (layer.outlineColor ?? DEFAULT_LAYER_OUTLINE).toLowerCase()));
  for (const color of layerOutlinePalette) if (!used.has(color)) return color;

  // Walk the RGB space in large steps, keeping the channels in a midrange
  // that stays visible on both the timeline and the stage.
  for (let index = 1; ; index++) {
    const rgb = ((index * 0x9e3779) & 0x7f7f7f) + 0x404040;
    const color = '#' + rgb.toString(16).padStart(6, '0');
    if (!used.has(color)) return color;
  }
}

export function newLayer(name: string, siblings: readonly Layer[] = []): Layer {
  return {
    id: id(), name, visible: true, locked: false, keys: [{ frame: 0, shapes: [] }],
    ...(siblings.length ? { outlineColor: nextLayerOutlineColor(siblings) } : {}),
  };
}
export function newProject(name = 'Untitled'): Project {
  return {
    schemaVersion: 82,
    id: id(),
    name,
    width: 960,
    height: 540,
    fps: 24,
    background: '#ffffff',
    duration: 48,
    layers: [newLayer('Layer 1')],
    assets: [],
  };
}
/** Keep guide geometry available to followers while suppressing its own movie paint and hits. */
export function movieLayerView(project: Project): Project {
  const hidden=(layer:Layer)=>layer.visible&&(layer.guideLayer||layer.collisionLayer);
  const hide=(layer:Layer)=>hidden(layer)?{...layer,visible:false}:layer;
  const layers=project.layers.some(hidden)?project.layers.map(hide):project.layers;
  const symbols=project.symbols?.some(def=>def.timeline?.layers?.some(hidden))
    ? project.symbols.map(def=>def.timeline?.layers?.some(hidden)
      ? {...def,timeline:{...def.timeline,layers:def.timeline.layers.map(hide)}} : def) : project.symbols;
  return layers===project.layers && symbols===project.symbols ? project : {...project,layers,symbols};
}
export function keyAt(layer: Layer, frame: number): Keyframe {
  return [...layer.keys].reverse().find((k) => k.frame <= frame) ?? layer.keys[0];
}
/** A blank terminal boundary ends this layer without extending its exposure to the scene end. */
export function layerFrameCount(layer: Layer, duration: number): number {
  const last = layer.keys.at(-1);
  return last?.endOfLayer ? last.frame : duration;
}
export function setLayerFrameCount(layer: Layer, count: number, duration: number): void {
  const last = layer.keys.at(-1);
  layer.keys = layer.keys.filter(key => key.frame < count && !(key === last && key.endOfLayer));
  if (count < duration) layer.keys.push({ frame: count, shapes: [], endOfLayer: true });
  if (!layer.keys.length) layer.keys.push({ frame: 0, shapes: [] });
}
export function insertKey(layer: Layer, frame: number, blank = false): void {
  const existing = layer.keys.find((k) => k.frame === frame);
  if (existing) {
    delete existing.endOfLayer;
    if (blank) {
      existing.shapes = [];
      delete existing.openMotionTween;
      delete existing.spatial;
    }
    return;
  }
  const added = { frame, shapes: blank ? [] : clone(keyAt(layer, frame).shapes) };
  if (!blank && hasSpatialTiming(keyAt(layer,frame))) splitSpatial(layer,added,true);
  layer.keys.push(added);
  layer.keys.sort((a, b) => a.frame - b.frame);
}
export function safePath(path: string): string {
  if (
    !/^[a-zA-Z0-9_.\-/]+$/.test(path) ||
    path.startsWith('/') ||
    path.split('/').some((s) => !s || s === '.' || s === '..') ||
    path.includes(':')
  )
    throw new Error('Unsafe project-relative path');
  return path;
}
function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`Invalid project: ${message}`);
}
const validTint = (t: Tint) => t && typeof t.color === 'string' && /^#[0-9a-f]{6}$/i.test(t.color) &&
  Number.isFinite(t.amount) && t.amount >= 0 && t.amount <= 1;
const finite = (x: unknown) => typeof x === 'number' && Number.isFinite(x) && Math.abs(x) <= 1e7;
const color = (x: unknown) => typeof x === 'string' && /^#[\da-f]{6}$/i.test(x);
/** Artwork paint: #RRGGBB or #RRGGBBAA. Stage, layer and tint colors stay RGB. */
const paint = isPaintColor;
function validateOpenMotionTween(owner: Keyframe | SymbolDefinition) {
  const field = Object.getOwnPropertyDescriptor(owner, 'openMotionTween');
  if (!field && !('openMotionTween' in owner)) return;
  assert(field?.enumerable && 'value' in field, 'open motion tween');
  const settings = field.value;
  assert(settings && typeof settings === 'object' && Reflect.ownKeys(settings).length === 2,
    'open motion tween settings');
  const affine = Object.getOwnPropertyDescriptor(settings, 'affine');
  const ease = Object.getOwnPropertyDescriptor(settings, 'ease');
  assert(affine?.enumerable && 'value' in affine && typeof affine.value === 'boolean' &&
    ease?.enumerable && 'value' in ease, 'open motion tween settings');
  validateLiveMotionData(settings);
  validateMotionEase(ease.value);
}
function validateMultiFramePivot(pivot: Project['multiFramePivot']) {
  assert(
    pivot === undefined || (!!pivot && finite(pivot.x) && finite(pivot.y)),
    'multi-frame pivot',
  );
}
export function validateProject(input: unknown): Project {
  assertProject(input);
  return clone(input);
}
/** validateProject without the copy, for callers that only need to know the project is valid. */
export function assertProject(input: unknown): asserts input is Project {
  assert(input && typeof input === 'object', 'expected an object');
  const project = input as Project;
  validateSceneCatalog(project);
  validateDocument(project);
  if (project.scenes) {
    const activeOnly = { ...project };
    delete activeOnly.scenes;
    for (const entry of project.scenes.entries) {
      if (entry.data) validateDocument(projectWithSceneData(activeOnly, entry.data));
    }
  }
}
function validateDocument(input: unknown, references?: Set<string>): void {
  assert(input && typeof input === 'object', 'expected an object');
  const p = input as Project;
  validateLibraryOrganization(p);
  validateLinkedProjects(p);
  preflightLiveGraphicSource(p);
  assert(p.schemaVersion === 82, 'unsupported schema version');
  validateSavedLayerMasks(p);
  assert(!('restrictedArc' in p), 'restricted arc timing belongs to independent group bindings');
  assert(!('liveMotionSpans' in p), 'live motion spans belong to root layers');
  assert(
    typeof p.id === 'string' && typeof p.name === 'string' && p.name.length <= 200,
    'identity',
  );
  assert(
    Number.isInteger(p.width) &&
      p.width > 0 &&
      p.width <= 8192 &&
      Number.isInteger(p.height) &&
      p.height > 0 &&
      p.height <= 8192,
    'stage dimensions',
  );
  assert(
    finite(p.fps) &&
      p.fps >= 1 &&
      p.fps <= 120 &&
      Number.isInteger(p.duration) &&
      p.duration >= 1 &&
      p.duration <= MAX_PROJECT_DURATION,
    'timing',
  );
  validateProjectFrameScripts(p);
  validateFrameLabels(readFrameLabels(p), p.duration);
  validateFrameComments(readFrameComments(p), p.duration);
  assert(color(p.background), 'background');
  validateMultiFramePivot(p.multiFramePivot);
  assert(
    p.symbols === undefined || (Array.isArray(p.symbols) && p.symbols.length <= MAX_SYMBOLS),
    'symbol library',
  );
  const symbolIds = references ?? new Set<string>();
  const scriptClasses = new Set<string>();
  let symbolShapes = 0, symbolAudioClips = 0;
  for (const symbol of p.symbols ?? []) {
    assert(
      symbol && typeof symbol.id === 'string' && !!symbol.id && !symbolIds.has(symbol.id),
      'symbol identity',
    );
    symbolIds.add(symbol.id);
  }
  for (const symbol of p.symbols ?? []) {
    assert(!('restrictedArc' in symbol) && (!symbol.timeline || !('restrictedArc' in symbol.timeline)), 'restricted arc timing belongs to root group bindings');
    if (symbol.scriptClass !== undefined) {
      assert(typeof symbol.scriptClass === 'string' && /^[A-Za-z_$][A-Za-z0-9_$]{0,199}$/.test(symbol.scriptClass) && !scriptClasses.has(symbol.scriptClass), 'unique TypeScript class name');
      scriptClasses.add(symbol.scriptClass);
    }
    if (symbol.registrationOffset !== undefined) assert(symbol.registrationOffset && finite(symbol.registrationOffset.x) && finite(symbol.registrationOffset.y), 'symbol registration offset');
    const playback=Object.getOwnPropertyDescriptor(symbol,'defaultPlayback');
    assert((playback!==undefined||!('defaultPlayback'in symbol))&&(!playback||(playback.enumerable&&'value'in playback&&[undefined,'loop','movie'].includes(playback.value))), 'symbol default playback');
    assert(playback?.value!=='movie'||symbol.buttonStates===undefined,'button insertion cannot use movie playback');
    assert(
      typeof symbol.name === 'string' && !!symbol.name.trim() && symbol.name.length <= 200,
      'symbol name',
    );
    assert(
      finite(symbol.width) && finite(symbol.height) && symbol.width >= 0 && symbol.height >= 0,
      'symbol bounds',
    );
    validateOpenMotionTween(symbol);
    const baseMetadata=Object.getOwnPropertyDescriptor(symbol,'baseLayer');
    assert((baseMetadata!==undefined||!('baseLayer'in symbol))&&(!baseMetadata||(baseMetadata.enumerable&&'value'in baseMetadata)),'symbol base layer');
    if(baseMetadata?.value!==undefined){
      const b=baseMetadata.value;
      assert(b&&typeof b==='object'&&!Array.isArray(b)&&[Object.prototype,null].includes(Object.getPrototypeOf(b)),'symbol base layer');
      assert(Reflect.ownKeys(b).every(k=>typeof k==='string'&&['name','visible','locked','outline','outlineColor','endOfLayer','folderId'].includes(k)&&Object.getOwnPropertyDescriptor(b,k)?.enumerable&&'value'in Object.getOwnPropertyDescriptor(b,k)!),'symbol base layer');
      assert(['name','visible','locked'].every(k=>Object.prototype.hasOwnProperty.call(b,k))&&typeof b.name==='string'&&!!b.name.trim()&&b.name.length<=80&&typeof b.visible==='boolean'&&typeof b.locked==='boolean','symbol base layer');
      assert(b.folderId===undefined||typeof b.folderId==='string','symbol base layer folder');
    }
    validateMultiFramePivot(symbol.multiFramePivot);
    assert(Array.isArray(symbol.shapes), 'symbol artwork');
    if (symbol.timeline !== undefined) {
      assert(symbol.timeline && typeof symbol.timeline === 'object', 'symbol timeline');
      assert(
        Number.isInteger(symbol.timeline.duration) &&
          symbol.timeline.duration >= 1 &&
          symbol.timeline.duration <= 10000,
        'symbol duration',
      );
      assert(
        Array.isArray(symbol.timeline.keys) &&
          symbol.timeline.keys.length <= 10000 &&
          symbol.timeline.keys.every((k) => k.frame > 0 && Array.isArray(k.shapes)),
        'symbol timeline keys',
      );
      assert(
        symbol.timeline.layers === undefined ||
          (Array.isArray(symbol.timeline.layers) && symbol.timeline.layers.length <= MAX_TIMELINE_LAYERS - 1),
        'symbol layers',
      );
      assert((symbol.timeline.layers??[]).filter(layer=>layer?.collisionLayer).length<=1,'one collision layer per symbol');
      for (const layer of symbol.timeline.layers ?? []) {
        assert(layer?.collisionLayer===undefined||layer.collisionLayer===true,'collision layer flag');
        assert(
          layer &&
            typeof layer.id === 'string' &&
            !!layer.id &&
            layer.id !== '@base' &&
            typeof layer.name === 'string' &&
            !!layer.name.trim() &&
            layer.name.length <= 80 &&
            Array.isArray(layer.keys) &&
            layer.keys.every((k) => Array.isArray(k.shapes)),
          'symbol layer',
        );
        const mode = Object.getOwnPropertyDescriptor(layer, 'drawingMode');
        assert(mode ? mode.enumerable && 'value' in mode &&
          (mode.value === undefined || mode.value === 'merge' || mode.value === 'object') : !('drawingMode' in layer),
        'symbol layer drawing mode');
        // Armatures built inside a symbol keep their rig on the symbol's timeline layer.
        if (layer.armature !== undefined) {
          validateArmature(layer.armature, symbol.timeline.duration);
          assert(!layer.liveMotionSpans?.length, 'armature layers use object drawing without tweens');
        }
      }
    }
    if (symbol.buttonStates !== undefined) {
      const states = symbol.buttonStates;
      assert(
        states && typeof states === 'object' && !Array.isArray(states),
        'button state mapping',
      );
      assert(
        Object.keys(states).length === 4 &&
          ['up', 'over', 'down', 'hit'].every(
            (name) =>
              Object.prototype.hasOwnProperty.call(states, name) &&
              Number.isInteger(states[name as keyof ButtonStates]) &&
              states[name as keyof ButtonStates] >= 0 &&
              states[name as keyof ButtonStates] < (symbol.timeline?.duration ?? 1),
          ),
        'button state frame',
      );
    }
    assert(!('liveMotionSpans' in symbol), 'symbol live tweens belong to its timeline layers');
    if (symbol.timeline && ('liveMotionSpans' in symbol.timeline ||
        (symbol.timeline.layers ?? []).some(layer => layer && 'liveMotionSpans' in layer))) {
      const rendered = symbolLayers(symbol), duration = symbol.timeline.duration;
      const authored = symbolAuthoredLayers(symbol);
      authored.forEach((layer, index) => {
        if (!('liveMotionSpans' in layer)) return;
        assert(Array.isArray(layer.liveMotionSpans), 'symbol live tweens');
        validateLiveMotionLayer(layer, duration);
        const frames = new Set(rendered[index].keys.map(key => key.frame));
        for (const span of layer.liveMotionSpans!) {
          if (span.guide) resolveGuideArtwork(authored, layer.id, span.guide);
          for (let frame = span.start + 1; frame < span.end; frame++)
            assert(frames.has(frame), 'symbol live tweens keep their in-between frames');
        }
      });
    }
    assert(!('frameLabels' in symbol), 'symbol frame labels belong to its timeline');
    assert(!('frameComments' in symbol), 'symbol frame comments belong to its timeline');
    assert(!('audioClips' in symbol), 'symbol sounds belong to its timeline');
    const audioClips = symbol.timeline?.audioClips;
    if (audioClips !== undefined) {
      assert(Array.isArray(audioClips) && audioClips.length <= 10000, 'symbol audio requires a bounded clip list');
      symbolAudioClips += audioClips.length;
      assert(symbolAudioClips <= 10000, 'project symbol audio clip budget');
      assert(audioClips.every(clip => clip && typeof clip.layerId === 'string'), 'symbol audio must belong to a layer');
    }
    const tracks = symbolLayers(symbol);
    if (symbol.timeline && 'layerMasks' in symbol.timeline) {
      validateSavedLayerMasks(symbol.timeline, tracks);
    }
    assertSymbolHasArtwork(tracks);
    symbolShapes += symbolArtworks(symbol).reduce((n, shapes) => n + shapes.length, 0);
    assert(symbolShapes <= MAX_SYMBOL_ARTWORK, 'symbol artwork budget');
    validateDocument(
      {
        ...p,
        layerMasks: undefined,
        frameScripts: undefined,
        frameLabels: readFrameLabels(symbol.timeline),
        frameComments: readFrameComments(symbol.timeline),
        audioClips,
        scenes: undefined,
        symbols: [],
        folders: symbol.timeline?.folders ?? [],
        libraryItems: undefined,
        duration: symbol.timeline?.duration ?? p.duration,
        layers: tracks,
      },
      symbolIds,
    );
  }
  // Validate the complete dependency graph, including hidden keys and unused definitions.
  const definitions = new Map((p.symbols ?? []).map((d) => [d.id, d]));
  const visiting = new Set<string>();
  const budgets = new Map<string, { depth: number; shapes: number; groups: number }>();
  function budget(id: string): { depth: number; shapes: number; groups: number } {
    assert(!visiting.has(id), 'nested symbol cycle');
    const cached = budgets.get(id);
    if (cached) return cached;
    const definition = definitions.get(id)!;
    visiting.add(id);
    let depth = 1,
      shapes = 0,
      groups = 0;
    for (const layer of symbolLayers(definition)) {
      let layerShapes = 0;
      for (const artwork of layer.keys.map((k) => k.shapes)) {
        let count = 0;
        for (const child of artwork) {
          const nested = child.kind === 'symbol' ? budget(child.symbolId!) : undefined;
          depth = Math.max(depth, 1 + (nested?.depth ?? 0));
          groups = Math.max(groups, (child.groups?.length ?? 0) + (nested?.groups ?? 0));
          count += nested?.shapes ?? 1;
          assert(count <= 100000 && depth <= 8 && groups <= 32, 'nested symbol expansion budget');
        }
        layerShapes = Math.max(layerShapes, count);
      }
      shapes += layerShapes;
      assert(shapes <= 100000, 'nested symbol expansion budget');
    }
    visiting.delete(id);
    const result = { depth, shapes, groups };
    budgets.set(id, result);
    return result;
  }
  for (const definition of p.symbols ?? []) budget(definition.id);
  assert(Array.isArray(p.layers) && p.layers.length > 0 && p.layers.length <= MAX_TIMELINE_LAYERS, 'layers');
  assert(
    p.folders === undefined || (Array.isArray(p.folders) && p.folders.length <= MAX_LAYER_FOLDERS),
    'layer folders',
  );
  const folders = new Map<string, LayerFolder>();
  for (const f of p.folders ?? []) {
    assert(
      typeof f.id === 'string' &&
        !!f.id &&
        !folders.has(f.id) &&
        typeof f.name === 'string' &&
        f.name.length > 0 &&
        f.name.length <= 80 &&
        (f.parentId === undefined || typeof f.parentId === 'string') &&
        (f.afterLayerId === undefined || typeof f.afterLayerId === 'string'),
      'folder metadata',
    );
    folders.set(f.id, f);
  }
  for (const f of folders.values()) {
    const seen = new Set<string>();
    let current: LayerFolder | undefined = f;
    while (current) {
      assert(!seen.has(current.id) && seen.size < 8, 'folder cycle or depth');
      seen.add(current.id);
      if (current.parentId === undefined) break;
      assert(folders.has(current.parentId), 'folder parent');
      current = folders.get(current.parentId);
    }
  }
  if (p.camera !== undefined) validateSpatial(p.camera,true);
  if (p.cameraTweenDefaults !== undefined) validateCameraTweens(p.cameraTweenDefaults);
  const layerIds = new Set<string>();
  for (const l of p.layers) {
    assert(l.cameraLayer === undefined || l.cameraLayer === true, 'camera layer');
    assert(l.detached === undefined || typeof l.detached === 'boolean','camera attachment');
    assert(!('restrictedArc' in l), 'restricted arc timing belongs to independent group bindings');
    assert(
      typeof l.id === 'string' &&
        !layerIds.has(l.id) &&
        typeof l.name === 'string' &&
        typeof l.visible === 'boolean' &&
        typeof l.locked === 'boolean',
      'layer metadata',
    );
    assert(l.outline === undefined || typeof l.outline === 'boolean', 'layer outline');
    assert(l.outlineColor === undefined || color(l.outlineColor), 'layer outline color');
    layerIds.add(l.id);
    if ('guideLayer' in l) {
      const role = Object.getOwnPropertyDescriptor(l, 'guideLayer');
      assert((!references || l.id !== '@base') && role?.enumerable && 'value' in role && role.value === true, 'guide layer role');
      assert(!p.layerMasks?.some(mask => mask.maskLayerId === l.id || mask.layerIds.includes(l.id)), 'guide layers cannot participate in masks');
    }
    assert(!references || !('liveMotionSpans' in l), 'live motion is root-only');
    validateLiveMotionLayer(l, p.duration);
    for (const span of l.liveMotionSpans ?? [])
      if (span.guide) resolveGuideArtwork(p.layers, l.id, span.guide);
    assert(
      l.folderId === undefined || (typeof l.folderId === 'string' && folders.has(l.folderId)),
      'layer folder reference',
    );
    assert(
      l.drawingMode === undefined || ['object', 'merge'].includes(l.drawingMode),
      'drawing mode',
    );
    assert(Array.isArray(l.keys) && l.keys.length > 0 && l.keys[0].frame === 0, 'initial keyframe');
    let previous = -1;
    // An armature's rest artwork is checked like a key, after the real keys.
    let restArtwork: Keyframe | undefined;
    if (l.armature !== undefined) {
      validateArmature(l.armature, p.duration);
      assert(l.drawingMode !== 'merge' && !l.liveMotionSpans?.length, 'armature layers use object drawing without tweens');
      restArtwork = { frame: -1, shapes: l.armature.artwork };
    }
    for (const k of restArtwork ? [...l.keys, restArtwork] : l.keys) {
      if (k.spatial !== undefined) {
        assert(k.spatial && typeof k.spatial === 'object' && !Array.isArray(k.spatial), 'spatial key');
        validateCameraTiming(k.spatial);
        const { camera, depth, interpolate } = k.spatial;
        assert(interpolate === undefined || typeof interpolate === 'boolean', 'spatial interpolation');
        if (camera !== undefined) {
          assert(l.cameraLayer, 'camera key on artwork layer');
          validateSpatial(camera, true);
        }
        if (depth !== undefined) validateSpatial(depth, false);
      }
      validateOpenMotionTween(k);
      assert(!('restrictedArc' in k), 'restricted arc timing belongs to independent group bindings');
      if (k !== restArtwork) assert(
        Number.isInteger(k.frame) && k.frame > previous && k.frame < p.duration,
        'keyframe ordering',
      );
      if (k !== restArtwork) previous = k.frame;
      assert(Array.isArray(k.shapes) && k.shapes.length <= 100000, 'shapes');
      assert(!l.cameraLayer || !k.shapes.length, 'Select an artwork layer to draw');
      if (k.endOfLayer !== undefined) assert(k.endOfLayer === true &&
        k.shapes.length === 0 && k.openMotionTween === undefined, 'layer end boundary');
      const ids = new Set<string>();
      const groupParents = new Map<string, string>();
      for (const s of k.shapes) {
        if (s.depth!==undefined) validateSpatial(s.depth,false);
        assert(!('restrictedArc' in s), 'restricted arc timing belongs to independent group bindings');
        assert(typeof s.id === 'string' && !ids.has(s.id), 'shape identity');
        ids.add(s.id);
        if (s.transform !== undefined) {
          assert(
            Array.isArray(s.transform) &&
              s.transform.length === 4 &&
              s.transform.every((n) => finite(n) && Math.abs(n) <= 100000) &&
              Math.abs(s.transform[0] * s.transform[3] - s.transform[1] * s.transform[2]) >= 1e-10,
            'affine transform',
          );
        }
        if (s.pivot !== undefined)
          assert(
            finite(s.pivot.x) &&
              finite(s.pivot.y) &&
              Math.abs(s.pivot.x) <= 1e8 &&
              Math.abs(s.pivot.y) <= 1e8,
            'transform pivot',
          );
        if (s.groups !== undefined) {
          assert(
            Array.isArray(s.groups) &&
              s.groups.length <= 32 &&
              new Set(s.groups).size === s.groups.length,
            'group ancestry',
          );
          s.groups.forEach((group, index) => {
            assert(
              typeof group === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(group),
              'group identity',
            );
            const parent = JSON.stringify(s.groups!.slice(0, index));
            assert(!groupParents.has(group) || groupParents.get(group) === parent, 'group parent');
            groupParents.set(group, parent);
          });
          assert(l.drawingMode !== 'merge' || !s.groups.length, 'groups require object drawing');
        }
        assert(
          [
            'rectangle',
            'ellipse',
            'line',
            'path',
            'brush',
            'bezier',
            'polygon',
            'text',
            'symbol',
          ].includes(s.kind),
          'shape kind',
        );
        assert(
          [s.x, s.y, s.width, s.height, s.rotation, s.strokeWidth].every(finite) &&
            s.width >= 0 &&
            s.height >= 0 &&
            s.strokeWidth >= 0 &&
            s.strokeWidth <= 200,
          'shape geometry',
        );
        if ('controlBounds' in s) {
          const marker = Object.getOwnPropertyDescriptor(s, 'controlBounds');
          assert(marker?.enumerable && 'value' in marker && marker.value === true &&
            (s.kind === 'polygon' && Array.isArray(s.contours) && s.contours.length > 0 ||
              s.kind === 'bezier' && Array.isArray(s.nodes) && s.nodes.length > 0 ||
              s.kind === 'path' && Array.isArray(s.points) && s.points.length >= 2),
            'control bounds require explicit path geometry');
        }
        assert(paint(s.fill) && paint(s.stroke), 'paint');
        validateBoneBinding(s);
        validateBoneAttachment(s);
        assert(!s.bone || !s.boneAttachment, 'a bone cannot also be attached artwork');
        assert(
          s.kind === 'symbol'
            ? typeof s.symbolId === 'string' &&
                symbolIds.has(s.symbolId) &&
                l.drawingMode !== 'merge'
            : s.symbolId === undefined,
          'symbol reference',
        );
        if (!references && s.kind === 'symbol')
          assert(
            (s.groups?.length ?? 0) + budgets.get(s.symbolId!)!.groups <= 32,
            'nested symbol group budget',
          );
        if (s.instanceName !== undefined)
          assert(
            s.kind === 'symbol' &&
              typeof s.instanceName === 'string' &&
              s.instanceName.trim().length > 0 &&
              s.instanceName.length <= 200,
            'symbol instance name',
          );
        if (s.clickAction !== undefined)
          assert(s.kind === 'symbol' && !clickActionProblem(s.clickAction), 'symbol click action');
        if (s.symbolPlayback !== undefined)
          assert(
            s.kind === 'symbol' &&
              s.symbolPlayback &&
              ['loop', 'once', 'single', 'movie'].includes(s.symbolPlayback.mode) &&
              Number.isInteger(s.symbolPlayback.firstFrame) &&
              s.symbolPlayback.firstFrame >= 0 &&
              s.symbolPlayback.firstFrame < 10000,
            'symbol playback',
          );
        if (s.symbolPlayback && 'keyframeCut' in s.symbolPlayback) {
          const cut = Object.getOwnPropertyDescriptor(s.symbolPlayback, 'keyframeCut');
          assert(cut?.enumerable && 'value' in cut && cut.value === true &&
            s.symbolPlayback.mode !== 'movie', 'graphic playback keyframe cut');
        }

        for (const g of [s.gradient, s.strokeGradient]) if (g) {
          assert(
            ['linear', 'radial'].includes(g.kind) &&
              (g.spread === undefined || g.spread === 'reflect' || g.spread === 'repeat') &&
              (g.linearRGB === undefined || g.linearRGB === true) &&
              (g.focal === undefined || (g.kind === 'radial' && finite(g.focal) && Math.abs(g.focal) < 1)) &&
              [g.from, g.to].every((p) => p && finite(p.x) && finite(p.y)) &&
              (g.transform === undefined ||
                (Array.isArray(g.transform) &&
                  g.transform.length === 4 &&
                  g.transform.every((v) => finite(v) && Math.abs(v) <= 100) &&
                  Math.abs(g.transform[0] * g.transform[3] - g.transform[1] * g.transform[2]) >=
                    0.000001)) &&
              Array.isArray(g.stops) &&
              g.stops.length >= 2 &&
              g.stops.length <= 32 &&
              g.stops.every(
                (stop, i) =>
                  finite(stop.offset) &&
                  stop.offset >= 0 &&
                  stop.offset <= 1 &&
                  color(stop.color) &&
                  (stop.opacity === undefined ||
                    (finite(stop.opacity) && stop.opacity >= 0 && stop.opacity <= 1)) &&
                  (i === 0 || stop.offset >= g.stops[i - 1].offset),
              ),
            'gradient',
          );
        }
        assert(
          s.drawingMode === undefined || ['object', 'merge'].includes(s.drawingMode),
          'shape mode',
        );
        assert(
          s.fillRule === undefined || ['nonzero', 'evenodd'].includes(s.fillRule),
          'fill rule',
        );
        assert(
          s.contours === undefined ||
            (Array.isArray(s.contours) &&
              s.contours.length <= 10000 &&
              s.contours.every(
                (r) =>
                  Array.isArray(r) &&
                  r.length >= 3 &&
                  r.length <= 100000 &&
                  r.every(
                    (p) =>
                      finite(p.x) &&
                      finite(p.y) &&
                      [p.in, p.out].every(
                        (h) => h === undefined || (h !== null && finite(h.x) && finite(h.y)),
                      ),
                  ),
              )),
          'polygon contours',
        );
        if (s.contours?.some((r) => r.some((n) => n.in || n.out)))
          assert(s.kind === 'polygon' && s.fillRule === 'evenodd', 'curved compound fill rule');
        assert(s.fillEnabled === undefined || typeof s.fillEnabled === 'boolean', 'fill enabled');
        assert(s.groupBlur === undefined || (s.groupBlur && typeof s.groupBlur.group === 'string' &&
          /^[a-zA-Z0-9_-]{1,100}$/.test(s.groupBlur.group) &&
          (s.groupBlur.blendMode === undefined || isBlendMode(s.groupBlur.blendMode)) &&
          (s.groupBlur.tint === undefined || validTint(s.groupBlur.tint)) &&
          validBlur(s.groupBlur.radius, !!(s.groupBlur.blendMode || s.groupBlur.tint)) && s.kind !== 'symbol' && s.kind !== 'text'), 'group blur');
        assert(s.instanceTint === undefined || (s.kind === 'symbol' && validTint(s.instanceTint)), 'symbol tint');
        assert(s.tint === undefined || (s.kind !== 'symbol' && s.kind !== 'text' && !s.brush?.opacityProfile && validTint(s.tint)), 'drawing tint');
        assert(s.instanceBlend === undefined || (s.kind === 'symbol' &&
          isBlendMode(s.instanceBlend)), 'symbol blend mode');
        assert(s.instanceBlur === undefined || (s.kind === 'symbol' && validBlur(s.instanceBlur)), 'symbol blur radius');
        for (const field of FILTER_FIELDS)
          assert(s[field] === undefined || (s.kind === 'symbol' && validInstanceFilter(field, s[field])), 'symbol filter');
        assert(s.instanceEffectOrder === undefined ||
          (s.kind === 'symbol' && validSymbolEffectIds(s.instanceEffectOrder)), 'symbol effect order');
        assert(s.instanceHiddenEffects === undefined ||
          (s.kind === 'symbol' && validSymbolEffectIds(s.instanceHiddenEffects)), 'hidden symbol effects');
        assert(s.blendMode === undefined || (isBlendMode(s.blendMode) && s.kind !== 'text' &&
          s.kind !== 'symbol' && !s.brush?.opacityProfile), 'drawing blend mode');
        assert(s.blurRadius === undefined || (validBlur(s.blurRadius) &&
          s.kind !== 'text' && s.kind !== 'symbol' && !s.brush?.opacityProfile), 'drawing blur radius');
        assert(s.paintBrightness === undefined || (s.kind !== 'symbol' && finite(s.paintBrightness) &&
          Math.abs(s.paintBrightness) <= 1), 'paint brightness');
        assert(s.closed === undefined || typeof s.closed === 'boolean', 'closed path');
        assert(
          s.opacity === undefined || (finite(s.opacity) && s.opacity >= 0 && s.opacity <= 1),
          'opacity',
        );
        assert(
          s.cornerRadius === undefined || (finite(s.cornerRadius) && s.cornerRadius >= 0),
          'corner radius',
        );
        assert(
          s.strokeCap === undefined || ['butt', 'round', 'square'].includes(s.strokeCap),
          'stroke cap',
        );
        assert(
          s.strokeJoin === undefined || ['round', 'bevel', 'miter'].includes(s.strokeJoin),
          'stroke join',
        );
        // Text, brush marks and symbol instances have no line style.
        assert(
          s.strokeStyle === undefined ||
            (s.kind !== 'text' && s.kind !== 'brush' && s.kind !== 'symbol' && validStrokeStyle(s.strokeStyle)),
          'stroke style',
        );
        if (s.kind === 'brush') {
          const b = s.brush;
          assert(
            b &&
              (b.response === undefined ||
                (finite(b.response) && b.response >= 0.25 && b.response <= 4)) &&
              (b.opacityProfile === undefined ||
                (b.opacityProfile &&
                  finite(b.opacityProfile.minimum) &&
                  b.opacityProfile.minimum >= 0 &&
                  b.opacityProfile.minimum <= 1 &&
                  finite(b.opacityProfile.response) &&
                  b.opacityProfile.response >= 0.25 &&
                  b.opacityProfile.response <= 4)) &&
              typeof b.pressure === 'boolean' &&
              (b.twist === undefined || typeof b.twist === 'boolean') &&
              typeof b.tilt === 'boolean' &&
              finite(b.minimum) &&
              b.minimum >= 0.01 &&
              b.minimum <= 1 &&
              finite(b.aspect) &&
              b.aspect >= 0.1 &&
              b.aspect <= 1 &&
              finite(b.angle),
            'brush settings',
          );
        }
        if (s.kind === 'bezier') {
          assert(
            Array.isArray(s.nodes) &&
              s.nodes.length > 0 &&
              s.nodes.length <= 100000 &&
              s.nodes.every((n) =>
                [n, ...(n.in ? [n.in] : []), ...(n.out ? [n.out] : [])].every(
                  (p) => finite(p.x) && finite(p.y),
                ),
              ),
            'Bezier nodes',
          );
        }
        validateDynamicTextBinding(s.kind, s.text);
        // Like Flash, text has no gradient strokes; brushes have no strokes at all.
        assert(!s.strokeGradient || (s.kind !== 'text' && s.kind !== 'brush'), 'stroke gradient');
        if (s.kind === 'text') {
          const t = s.text;
          assert(
            t &&
              typeof t.content === 'string' &&
              t.content.length <= 10000 &&
              typeof t.font === 'string' &&
              /^[a-zA-Z0-9 ,_-]{1,100}$/.test(t.font) &&
              finite(t.size) &&
              t.size >= 1 &&
              t.size <= 1000 &&
              typeof t.bold === 'boolean' &&
              typeof t.italic === 'boolean' &&
              [t.scaleX, t.scaleY].every(
                (n) => n === undefined || (finite(n) && n >= 0 && n <= 100000),
              ) &&
              (t.lineHeight === undefined ||
                (finite(t.lineHeight) && t.lineHeight >= 0.5 && t.lineHeight <= 5)) &&
              (t.direction === undefined || ['ltr', 'rtl'].includes(t.direction)) &&
              (t.kerning === undefined || ['auto', 'normal', 'none'].includes(t.kerning)) &&
              (t.wordSpacing === undefined ||
                (finite(t.wordSpacing) && t.wordSpacing >= -20 && t.wordSpacing <= 200)) &&
              (t.letterSpacing === undefined ||
                (finite(t.letterSpacing) && t.letterSpacing >= -20 && t.letterSpacing <= 200)) &&
              (t.wrapWidth === undefined ||
                (finite(t.wrapWidth) && t.wrapWidth >= 0 && t.wrapWidth <= 100000)) &&
              TEXT_ALIGNS.includes(t.align) &&
              validParagraphFormat(t) &&
              (t.background === undefined || paint(t.background)) &&
              (t.border === undefined || (t.border !== null && typeof t.border === 'object' &&
                paint(t.border.color) && finite(t.border.width) && t.border.width > 0 && t.border.width <= 100)),
            'text',
          );
          if (t.runs !== undefined) {
            assert(Array.isArray(t.runs), 'text runs');
            canonicalTextRuns(t.content, t.runs);
          }
        }
        assert(
          Array.isArray(s.points) &&
            s.points.length <= MAX_VECTOR_POINTS &&
            s.points.every(
              (pt) =>
                finite(pt.x) &&
                finite(pt.y) &&
                (pt.pressure === undefined ||
                  (finite(pt.pressure) && pt.pressure >= 0 && pt.pressure <= 1)) &&
                (pt.tiltX === undefined || (finite(pt.tiltX) && Math.abs(pt.tiltX) <= 90)) &&
                (pt.tiltY === undefined || (finite(pt.tiltY) && Math.abs(pt.tiltY) <= 90)) &&
                (pt.twist === undefined || (finite(pt.twist) && pt.twist >= 0 && pt.twist <= 359)),
            ),
          'path points',
        );
      }
      const closedGroups = new Set<string>();
      let ancestry: string[] = [];
      for (const shape of k.shapes) {
        const next = shape.groups ?? [];
        let shared = 0;
        while (shared < ancestry.length && ancestry[shared] === next[shared]) shared++;
        ancestry.slice(shared).forEach((group) => closedGroups.add(group));
        next
          .slice(shared)
          .forEach((group) =>
            assert(!closedGroups.has(group) && !ids.has(group), 'group stacking'),
          );
        ancestry = next;
      }
    }
  }
  assert(
    Array.isArray(p.assets) &&
      p.assets.every((a) => typeof a.id === 'string' && typeof a.path === 'string'),
    'assets',
  );
  const assetIds = new Set<string>(),
    assetPaths = new Set<string>(),
    fontFamilies = new Set<string>();
  let bitmapBytes = 0, audioPcmBytes=0, fontBytes=0;
  assert(p.assets.length <= 10000, 'asset count');
  // Each symbol is checked as a document of its own that shares the project's assets. They are
  // checked once, with the project, so a large library does not check every image per symbol.
  if (!references) p.assets.forEach((a) => {
    assert(!assetIds.has(a.id) && !assetPaths.has(a.path), 'duplicate asset');
    assetIds.add(a.id);
    assetPaths.add(a.path);
    safePath(a.path);
    assert(a.path.startsWith('assets/'), 'asset location');
    assert([a.audio,a.bitmap,a.font].filter(value=>value!==undefined).length<=1,'ambiguous asset type');
    if (a.font !== undefined) {
      assert(a.path.startsWith('assets/fonts/') && a.path.endsWith('.json'), 'font location');
      validateEmbeddedFont(a.font);
      const family = a.font.family.toLowerCase();
      assert(!fontFamilies.has(family), 'duplicate embedded font family');
      fontFamilies.add(family);
      fontBytes += a.font.bytes;
      assert(fontBytes <= EMBEDDED_FONT_PROJECT_BYTES, 'embedded font project budget');
    }
    if(a.audio!==undefined){
      const audio=a.audio;
      assert(audio&&typeof audio==='object'&&!Array.isArray(audio)&&typeof audio.name==='string'&&audio.name.length>0&&audio.name.length<=200&&audio.format==='pcm16-wav','audio identity/format');
      assert(a.path.startsWith('assets/audio/')&&a.path.endsWith('.wav'),'audio location');
      assert(Number.isInteger(audio.sampleRate)&&audio.sampleRate>=8000&&audio.sampleRate<=192000&&(audio.channels===1||audio.channels===2)&&Number.isSafeInteger(audio.frames)&&audio.frames>0,'audio metadata');
      assert(audio.frames*audio.channels*2+44<=MAX_AUDIO_FILE_BYTES,'audio asset WAV byte limit');
      audioPcmBytes+=audio.frames*audio.channels*4;
      assert(Number.isSafeInteger(audioPcmBytes)&&audioPcmBytes<=MAX_AUDIO_PCM_BYTES,'audio project PCM budget');
    }
    if (a.bitmap !== undefined) {
      const b = a.bitmap;
      assert(
        b && typeof b.name === 'string' && b.name.length > 0 && b.name.length <= 200,
        'bitmap name',
      );
      assert(
        Number.isInteger(b.width) &&
          Number.isInteger(b.height) &&
          b.width > 0 &&
          b.height > 0 &&
          b.width <= MAX_BITMAP_SIDE &&
          b.height <= MAX_BITMAP_SIDE &&
          b.width * b.height <= MAX_BITMAP_PIXELS,
        'bitmap dimensions',
      );
      // An image is saved as its own file, named for the format it was imported in.
      const extension = /^assets\/bitmaps\/[^/]+\.(png|jpg|webp)$/.exec(a.path)?.[1];
      const known = typeof b.dataUrl === 'string' ? bitmapDataUrlFormat(b.dataUrl) : undefined;
      assert(!!extension && (!known || bitmapFileExtension(known) === extension), 'bitmap location');
      if (b.dataUrl !== undefined) {
        assert(typeof b.dataUrl === 'string', 'bitmap image payload');
        const stored = storedBitmap(b.dataUrl);
        if (stored || b.dataUrl.startsWith('blob:')) {
          // Bytes stored for this session were checked when they were stored. A worker sees
          // only the name of bytes that the editor holds.
          assert(b.dataUrl.length <= 512, 'bitmap image payload');
          if (stored) {
            const header = bitmapHeaderSize(stored.bytes.subarray(0, 30));
            assert(
              stored.bytes.length <= MAX_BITMAP_FILE_BYTES &&
                (stored.format === 'jpeg' || (header?.width === b.width && header.height === b.height)),
              'bitmap image dimensions',
            );
            bitmapBytes += Math.ceil(stored.bytes.length / 3) * 4;
          }
        } else {
          const format = bitmapDataUrlFormat(b.dataUrl);
          assert(
            !!format &&
              b.dataUrl.length <= MAX_BITMAP_DATA_URL_LENGTH &&
              /^[A-Za-z0-9+/]*={0,2}$/.test(b.dataUrl.slice(b.dataUrl.indexOf(',') + 1)),
            'bitmap image payload',
          );
          // PNG and WebP declare their size up front; a JPEG's frame header can follow its
          // metadata, so its size is checked when it is imported.
          const start = b.dataUrl.indexOf(',') + 1;
          const head = atob(b.dataUrl.slice(start, start + 40));
          const header = bitmapHeaderSize(Uint8Array.from(head, (c) => c.charCodeAt(0)));
          assert(
            format === 'jpeg'
              ? head.charCodeAt(0) === 255 && head.charCodeAt(1) === 216
              : header?.format === format && header.width === b.width && header.height === b.height,
            'bitmap image dimensions',
          );
          bitmapBytes += b.dataUrl.length;
        }
      }
    }
  });
  assert(bitmapBytes <= MAX_PROJECT_BITMAP_DATA_URL_LENGTH, 'bitmap project budget');
  const audioIds = new Set(p.assets.filter(asset => asset.audio).map(asset => asset.id));
  for (const symbol of p.symbols ?? [])
    validateButtonSounds(symbol.buttonSounds, symbol.buttonStates, audioIds);
  validateAudioClips(p.audioClips,p.duration,p.assets,p.layers);
  if(p.audioMasterGain!==undefined){
    assert(typeof p.audioMasterGain==='number'&&Number.isFinite(p.audioMasterGain)&&p.audioMasterGain>=0&&p.audioMasterGain<=1,'audio master volume must be from 0 to 1');
  }
  const bitmapReferences = new Set<string>();
  for (const s of [
    ...p.layers.flatMap((l) => l.keys.flatMap((k) => k.shapes)),
    ...(p.symbols ?? []).flatMap((s) => symbolArtworks(s).flat()),
  ])
    if (s.bitmap) {
      const b = s.bitmap;
      bitmapReferences.add(b.assetId);
      assert(
        !s.gradient &&
          typeof b.assetId === 'string' &&
          p.assets.some((a) => a.id === b.assetId && a.bitmap),
        'bitmap fill reference',
      );
      assert(
        [b.x, b.y, b.width, b.height].every(finite) &&
          Math.abs(b.x) <= 100000 &&
          Math.abs(b.y) <= 100000 &&
          b.width > 0 &&
          b.height > 0 &&
          b.width <= 100000 &&
          b.height <= 100000 &&
          (b.repeat === undefined || typeof b.repeat === 'boolean'),
        'bitmap fill mapping',
      );
      if (b.transform !== undefined) {
        assert(
          Array.isArray(b.transform) &&
            b.transform.length === 4 &&
            b.transform.every((n) => finite(n) && Math.abs(n) <= 100),
          'bitmap fill transform',
        );
        const [a, c, d, e] = b.transform;
        assert(Math.abs(a * e - c * d) >= 1e-6, 'singular bitmap fill transform');
      }
    }
  assert(
    p.assets
      .filter((a) => bitmapReferences.has(a.id))
      .reduce((sum, a) => sum + (a.bitmap?.width ?? 0) * (a.bitmap?.height ?? 0), 0) <= 32000000,
    'referenced bitmap pixel budget',
  );
  if (p.guides !== undefined) {
    assert(Array.isArray(p.guides) && p.guides.length <= 1000, 'guides');
    const guideIds = new Set<string>();
    p.guides.forEach((g) => {
      assert(
        typeof g.id === 'string' &&
          !guideIds.has(g.id) &&
          ['x', 'y'].includes(g.axis) &&
          finite(g.position) &&
          Math.abs(g.position) <= 100000,
        'guide',
      );
      guideIds.add(g.id);
    });
  }
}
export class History {
  private revision = 0;
  private past: HistoryEntry<Project>[] = [];
  private future: HistoryEntry<Project>[] = [];
  private notice = '';

  constructor(private byteLimit = HISTORY_BYTE_LIMIT, private stepLimit = HISTORY_STEP_LIMIT) {
    if (!Number.isSafeInteger(byteLimit) || byteLimit < 1) throw Error('Invalid Undo history byte budget.');
    if (!Number.isSafeInteger(stepLimit) || stepLimit < 1) throw Error('Invalid Undo history step limit.');
  }

  /** The Undo memory budget, from the preferences; older steps are trimmed on the next edit. */
  setByteLimit(byteLimit: number) {
    if (!Number.isSafeInteger(byteLimit) || byteLimit < 1) throw Error('Invalid Undo history byte budget.');
    this.byteLimit = byteLimit;
  }

  /** The most Undo steps (and, separately, Redo steps) to keep, from the preferences; applied on the next edit. */
  setStepLimit(stepLimit: number) {
    if (!Number.isSafeInteger(stepLimit) || stepLimit < 1) throw Error('Invalid Undo history step limit.');
    this.stepLimit = stepLimit;
  }

  get undoLabel() { return this.past.at(-1)?.label; }
  get redoLabel() { return this.future.at(-1)?.label; }
  get undoCount() { return this.past.length; }
  get redoCount() { return this.future.length; }
  get retainedBytes() { return historyBytes(this.past) + historyBytes(this.future); }
  get retentionNotice() { return this.notice; }

  /** Encode the detached before-image before final admission. Publication only updates history. */
  prepareRecord(before: Project | HistoryCapture<Project>, label: string) {
    const revision = this.revision;
    const snapshot = new HistoryEntry(before, label);
    const past = appendHistory(this.past, snapshot, this.byteLimit, this.stepLimit);
    const notice = snapshot.bytes > this.byteLimit ? 'An edit was too large to undo.' :
      historyBytes(this.past) + snapshot.bytes > this.byteLimit
        ? 'Older Undo history was trimmed.' : this.notice;
    if (this.revision !== revision) throw Error('History changed while preparing its before-image.');
    let used = false;
    return () => {
      if (used || this.revision !== revision) throw Error('Prepared history is stale.');
      used = true;
      this.revision++;
      this.past = past;
      this.future = [];
      this.notice = notice;
    };
  }

  record(before: Project | HistoryCapture<Project>, label: string) { this.prepareRecord(before, label)(); }
  undo(current: Project) { return this.restore(current, false)?.project; }
  redo(current: Project) { return this.restore(current, true)?.project; }

  /** Return the detached project and its existing recovery JSON from the same history entry. */
  restore(current: Project, redo: boolean) {
    const from = redo ? this.future : this.past;
    const to = redo ? this.past : this.future;
    const entry = from.at(-1);
    if (!entry) return;
    const revision = this.revision;
    const json = entry.readJson();
    const project = JSON.parse(json) as Project;
    const inverse = new HistoryEntry(current, entry.label);
    const next = moveHistory(from, to, inverse, this.byteLimit, this.stepLimit);
    if (revision !== this.revision) throw Error('History changed while preparing this step.');
    this.revision++;
    this.past = redo ? next.destination : next.source;
    this.future = redo ? next.source : next.destination;
    if (inverse.bytes > this.byteLimit)
      this.notice = redo ? 'This step is too large to undo again.' : 'This step is too large to redo.';
    else if (this.past.length + this.future.length < from.length + to.length)
      this.notice = 'Older Undo or Redo history was trimmed.';
    return { project, json };
  }

  clear() {
    this.revision++;
    this.past = [];
    this.future = [];
    this.notice = '';
  }
}

/** Validate original source data before cloning or mutating document state. */
export function validateFrameScripts(scripts:unknown,duration:number):asserts scripts is FrameScript[]|undefined {
  if(scripts===undefined)return;
  assert(Array.isArray(scripts)&&scripts.length<=10000,'frame script table');
  let previous=-1,total=0;
  for(const entry of scripts){
    assert(entry&&typeof entry==='object'&&!Array.isArray(entry)&&Number.isSafeInteger(entry.frame)&&entry.frame>previous&&entry.frame<duration,'frame script position/order');
    assert(typeof entry.source==='string'&&entry.source.length<=256*1024,'frame script source');
    assert(entry.layerId===undefined || typeof entry.layerId==='string'&&entry.layerId.length>0&&entry.layerId.length<=200,'frame script layer');
    total+=new TextEncoder().encode(entry.source).byteLength;
    assert(total<=256*1024,'frame script source budget');
    previous=entry.frame;
  }
}

/** Shared stored-source limits across root and all symbol-local tables. No execution. */
export function validateProjectFrameScripts(project:Pick<Project,'duration'|'frameScripts'|'symbols'|'scenes'>):void {
  validateFrameScripts(project.frameScripts,project.duration);
  let count=project.frameScripts?.length??0;
  let bytes=(project.frameScripts??[]).reduce((sum,entry)=>sum+new TextEncoder().encode(entry.source).byteLength,0);
  for (const scene of project.scenes?.entries ?? []) {
    if (!scene.data) continue;
    const { frameScripts, duration } = scene.data;
    validateFrameScripts(frameScripts, duration);
    count += frameScripts?.length ?? 0;
    bytes += (frameScripts ?? []).reduce((sum,entry)=>sum+new TextEncoder().encode(entry.source).byteLength,0);
  }
  assert(project.symbols===undefined||Array.isArray(project.symbols),'symbol library');
  for(const definition of project.symbols??[]){
    assert(definition&&typeof definition==='object','symbol identity');
    assert(!('frameScripts' in definition),'symbol frame scripts belong to an existing timeline');
    const timeline=definition.timeline;
    if(timeline?.frameScripts!==undefined){
      assert(Number.isSafeInteger(timeline.duration)&&timeline.duration>=1&&timeline.duration<=10000,'symbol duration');
      validateFrameScripts(timeline.frameScripts,timeline.duration);
      count+=timeline.frameScripts.length;
      bytes+=timeline.frameScripts.reduce((sum,entry)=>sum+new TextEncoder().encode(entry.source).byteLength,0);
    }
  }
  assert(count<=10000,'frame script count budget');
  assert(bytes<=256*1024,'frame script source budget');
}

/** Atomic source-only update. Null removes a body; empty source remains an authored body. */
export function setFrameScript(project:Project,frame:number,source:string|null,layerId?:string):void {
  assert(Number.isSafeInteger(frame)&&frame>=0&&frame<project.duration,'frame script position');
  validateProjectFrameScripts(project);
  const next=(project.frameScripts??[]).filter(entry=>entry.frame!==frame).map(entry=>({...entry}));
  if(source!==null){
    const owner=layerId??project.frameScripts?.find(entry=>entry.frame===frame)?.layerId;
    next.push({frame,source,...(owner===undefined?{}:{layerId:owner})});
  }
  next.sort((a,b)=>a.frame-b.frame);
  validateProjectFrameScripts({...project,frameScripts:next});
  if(next.length)project.frameScripts=next;else delete project.frameScripts;
}

function validateAudioClips(clips:unknown,duration:number,assets:Asset[],layers:Layer[]):asserts clips is AudioClip[]|undefined {
  if(clips===undefined)return;
  assert(Array.isArray(clips)&&clips.length<=10000,'audio clip count');
  const ids=new Set<string>(),audio=new Map(assets.filter(a=>a.audio).map(a=>[a.id,a.audio!]));
  for(const clip of clips){
    assert(clip&&typeof clip==='object'&&!Array.isArray(clip)&&typeof clip.id==='string'&&clip.id.length>0&&clip.id.length<=200&&!ids.has(clip.id),'audio clip identity');
    const asset=audio.get(clip.assetId);assert(asset,'audio clip asset reference');ids.add(clip.id);
    if(clip.layerId!==undefined){
      assert(typeof clip.layerId==='string'&&layers.some(layer=>layer.id===clip.layerId),'audio clip layer reference');
    }
    assert(Number.isSafeInteger(clip.startFrame)&&clip.startFrame>=0&&clip.startFrame<duration&&Number.isSafeInteger(clip.offsetSamples)&&clip.offsetSamples>=0&&clip.offsetSamples<=asset.frames,'audio clip timing');
    assert(typeof clip.gain==='number'&&Number.isFinite(clip.gain)&&Math.abs(clip.gain)<=16,'audio clip gain');
    if(clip.muted!==undefined){assert(typeof clip.muted==='boolean','audio clip mute');}
    if(clip.solo!==undefined){assert(typeof clip.solo==='boolean','audio clip solo');}
    if(clip.repeatCount!==undefined){assert(Number.isSafeInteger(clip.repeatCount)&&clip.repeatCount>=1&&clip.repeatCount<=10000,'audio clip repeat count');}
    if(clip.balance!==undefined){assert(typeof clip.balance==='number'&&Number.isFinite(clip.balance)&&Math.abs(clip.balance)<=1,'audio clip balance');}
    if(clip.loopToEnd!==undefined){assert(typeof clip.loopToEnd==='boolean','audio clip loop flag');}
    if(clip.playbackFrames!==undefined){assert(Number.isSafeInteger(clip.playbackFrames)&&clip.playbackFrames>=1&&clip.playbackFrames<=100000,'audio clip playback length');}
    if (hasAudioPlaybackWindow(clip)) {
      assert(clip.startMode === undefined || clip.startMode === 'stream', 'audio playback windows require timeline synchronization');
      for (const frames of [clip.playbackOffsetFrames, clip.playbackWindowFrames])
        assert(frames === undefined || (Number.isSafeInteger(frames) && frames >= 1 && frames <= 100000), 'audio playback window frame count');
    }
    if(clip.startMode!==undefined){assert(clip.startMode==='if-idle'||clip.startMode==='event'||clip.startMode==='stream','audio clip start mode');}
    const end=clip.endSamples===undefined?asset.frames:clip.endSamples;
    assert(Number.isSafeInteger(end)&&end>=clip.offsetSamples&&end<=asset.frames,'audio clip source out point');
    if(clip.loopToEnd)assert(end>clip.offsetSamples,'audio looping requires a nonempty source span');
    if(clip.balanceEnvelope!==undefined){
      assert(Array.isArray(clip.balanceEnvelope)&&clip.balanceEnvelope.length>=1&&clip.balanceEnvelope.length<=8,'audio balance envelope point count');
      let previous=-1;
      for(const point of clip.balanceEnvelope){
        assert(point&&typeof point==='object'&&!Array.isArray(point)&&Number.isSafeInteger(point.sample)&&point.sample>previous&&point.sample>=0&&point.sample<end-clip.offsetSamples&&typeof point.balance==='number'&&Number.isFinite(point.balance)&&Math.abs(point.balance)<=1,'audio balance envelope points must be ordered within the trimmed source, with balance from -100% to 100%');
        previous=point.sample;
      }
    }
    for(const field of ['volumeEnvelope', ...audioChannelEnvelopeFields] as const){
      const points=clip[field];
      if(points===undefined)continue;
      assert(Array.isArray(points)&&points.length>=1&&points.length<=MAX_AUDIO_ENVELOPE_POINTS,'audio volume envelope point count');
      let previous=-1;
      for(const point of points){
        assert(point&&typeof point==='object'&&!Array.isArray(point)&&Number.isSafeInteger(point.sample)&&point.sample>previous&&point.sample>=0&&point.sample<end-clip.offsetSamples&&typeof point.gain==='number'&&Number.isFinite(point.gain)&&point.gain>=0&&point.gain<=1,'audio volume envelope points must be ordered within the trimmed source, with volume from 0% to 100%');
        previous=point.sample;
      }
    }
    for(const fade of [clip.fadeInSamples,clip.fadeOutSamples])assert(fade===undefined||(Number.isSafeInteger(fade)&&fade>=0&&fade<=end-clip.offsetSamples),'audio clip fade');
  }
}
/** Existing overlaps stay readable until the user changes their assignments. */
export function assertSingleKeyframeSound(previous: readonly AudioClip[], next: readonly AudioClip[]): void {
  const original = new Map(previous.map(clip => [clip.id, clip]));
  const occupied = new Map<string, AudioClip>();
  for (const clip of next) {
    if (clip.layerId === undefined) continue;
    const slot = `${clip.startFrame}:${clip.layerId}`;
    const first = occupied.get(slot);
    if (!first) {
      occupied.set(slot, clip);
      continue;
    }
    const stayed = (item: AudioClip) => {
      const prior = original.get(item.id);
      return prior?.layerId === clip.layerId && prior?.startFrame === clip.startFrame && prior?.assetId === item.assetId;
    };
    if (!stayed(first) || !stayed(clip))
      throw Error('A keyframe can hold only one sound. Choose another keyframe or layer, or replace the sound in Keyframe Properties.');
  }
}
/** Validates the original project and proposed references before the only write. */
export function setAudioClips(project:Project,clips:readonly AudioClip[]):void {
  validateProject(project);
  assertSingleKeyframeSound(project.audioClips ?? [], clips);
  const next=validateProject({...project,audioClips:clips});
  if(next.audioClips!.length)project.audioClips=next.audioClips;else delete project.audioClips;
}
/** Commit detached clip edits and scene attenuation together, only after full validation. */
export function setAudioMix(project:Project,clips:readonly AudioClip[],masterGain:number):void {
  const candidate=validateProject(project);
  assert(typeof masterGain==='number'&&Number.isFinite(masterGain)&&masterGain>=0&&masterGain<=1,'audio master volume must be from 0 to 1');
  if(masterGain===1)delete candidate.audioMasterGain;
  else candidate.audioMasterGain=masterGain;
  setAudioClips(candidate,clips);
  if(candidate.audioClips)project.audioClips=candidate.audioClips;else delete project.audioClips;
  if(candidate.audioMasterGain===undefined)delete project.audioMasterGain;else project.audioMasterGain=candidate.audioMasterGain;
}
