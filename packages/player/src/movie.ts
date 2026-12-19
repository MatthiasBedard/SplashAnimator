import type { KernelBone, KernelPose } from '../../geometry/src/armature-kernel';

/**
 * The published movie: what the editor compiles a project to and what the player loads.
 * Plain JSON with short keys, independent of the editor's document and of any renderer, so the
 * same file can drive the web player today and other players (native exporters) later.
 */
export const MOVIE_FORMAT = 1;

/** Affine matrix `[a, b, c, d, tx, ty]`: x' = a*x + c*y + tx, y' = b*x + d*y + ty. */
export type Mat = [number, number, number, number, number, number];
/** Left, top, right, bottom. */
export type Box = [number, number, number, number];

export interface MovieData {
  format: typeof MOVIE_FORMAT;
  name: string;
  width: number;
  height: number;
  fps: number;
  background: string;
  /** Deduplicated drawings. */
  art: ArtData[];
  symbols: SymbolData[];
  /** Scenes in playing order: [name, index of the symbol holding its timeline]. */
  scenes: [string, number][];
  bitmaps: BitmapData_[];
  sounds: SoundData[];
  fonts: { family: string; src: string }[];
  /** Library link names: what `library.create('Hero')` finds. */
  links: Record<string, ['symbol' | 'bitmap' | 'sound', number]>;
  /** Scenes with a camera or layer depth, by scene index. */
  cameras?: Record<number, SceneCamera>;
}
export interface SceneCamera {
  /** The camera's settings and keyframes, and the depth of layers and instances. Layers are named by their number, instances `layer/id`. */
  rig: unknown;
  /** Width, height and pivot of the symbols the rig names. */
  size: Record<string, [number, number, number, number]>;
}
type BitmapData_ = { name: string; w: number; h: number; src: string };
export type BitmapEntry = BitmapData_;

export type SoundData = { name: string; src: string; /** Seconds. */ length: number };

/** One drawing: painted shapes bottom to top, with the area they cover. */
export type ArtData = { b: Box; s: PaintShape[] };
/**
 * One painted shape: the document's vector without its defaults. `d` is the outline in SVG path
 * syntax; `bitmap.i` is the index of the bitmap that fills it.
 */
export type PaintShape = Record<string, unknown> & { kind: string; d?: string };

export interface SymbolData {
  name: string;
  w: number;
  h: number;
  frames: number;
  layers: LayerData[];
  /** Zero-based frame and name. */
  labels?: [number, string][];
  /** Up, over, down and hit frames: the symbol is a button. */
  button?: [number, number, number, number];
  /** Sound index played on entering up, over and down. */
  bsounds?: [number | null, number | null, number | null];
  clips?: ClipData[];
  /** Name of the class that runs this symbol's instances. */
  cls?: string;
  /** Number of the symbol's timeline scripts. */
  code?: number;
  /** Outlines of the collision layer: [frame, polygons of rings of x, y pairs]. */
  hit?: [number, number[][][]][];
}
export interface LayerData {
  /** Index of the layer that masks this one. */
  mask?: number;
  /** Document layer id, only kept for cameras. */
  id?: string;
  /** The bones behind the layer's frames, when scripts pose them. */
  rig?: RigData;
  /** Exposures: the first frame of each and what it shows, bottom to top. */
  k: [number, ItemData[]][];
}
/** An armature: its bones at rest, its poses, and the artwork they move. */
export interface RigData {
  name: string;
  /** First frame it shows on, and the first one after it. */
  start: number;
  end: number;
  bones: (KernelBone & { name: string })[];
  poses: KernelPose[];
  /** Artwork at rest and the bones it follows. With several bones it bends. */
  items: [PlacedItem, number[]][];
}
/** A drawing at its authored place is just its number. */
export type ItemData = number | PlacedItem;
export interface PlacedItem {
  /** Drawing, symbol or text field. */
  a?: number;
  s?: number;
  t?: TextData;
  /** Identity on this layer: the same number on the next exposure is the same instance. */
  i: number;
  n?: string;
  m?: Mat;
  o?: number;
  /** Tint: color and amount 0–1. */
  tint?: [string, number];
  blend?: string;
  fx?: FilterData[];
  /** How a graphic follows its parent: mode and first frame. Absent: a movie clip. */
  g?: ['loop' | 'once' | 'single', number];
  /** First frame of a movie clip when it isn't the first. */
  f?: number;
  /** What a click does without a script: the action, its frame, label or address, and a scene. */
  act?: [kind: string, target?: number | string, scene?: string];
  /** Authored instance id, only kept for cameras. */
  id?: string;
}
export interface TextData {
  text: string;
  w: number;
  h: number;
  color: string;
  bind?: string;
  input?: true;
  /** The document's text settings without content. */
  f: Record<string, unknown>;
}
export interface ClipData {
  s: number;
  frame: number;
  /** event: plays to its end. start: the same, unless the sound is already playing.
   * stream: tied to the timeline. */
  sync: 'event' | 'start' | 'stream';
  /** Seconds into the sound. */
  from: number;
  to?: number;
  gain: number;
  pan?: number;
  loops?: number;
  /** Repeats for as long as the timeline plays. */
  endless?: true;
  /** Frames until it stops. */
  stop?: number;
  /** Volume points: seconds from the start of the clip and gain. */
  env?: [number, number][];
  envL?: [number, number][];
  envR?: [number, number][];
}
type Rgba = [number, number, number, number];
type Place = 'inner' | 'outer' | 'full';
type Cast = { blurX: number; blurY: number; passes: number; strength: number; angle: number; distance: number; knockout: boolean };
/** The editor's filters in plain numbers; colors are 0–255 with a 0–1 alpha. */
export type FilterData =
  | { kind: 'blur'; blurX: number; blurY: number; passes: number }
  | (Cast & { kind: 'shadow'; color: Rgba; inner: boolean; hide: boolean })
  | (Cast & { kind: 'bevel'; highlight: Rgba; shadow: Rgba; type: Place })
  | (Cast & { kind: 'gradient'; bevel: boolean; stops: [number, number, number, number, number][]; type: Place })
  | { kind: 'color'; matrix: number[] };
