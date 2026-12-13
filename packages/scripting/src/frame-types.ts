import {blendModes} from '../../document/src/blend-modes';
import {movieClipEvents} from './movie-clip';
/** Shared trusted declarations; source checking and editor intelligence use the same API. */
export const frameTypes = `interface SplashTimeline {
  readonly currentFrame: number; readonly totalFrames: number;
  readonly fps: number; readonly playing: boolean;
  play(): void; stop(): void; gotoAndPlay(frame: number | string): void;
  gotoAndStop(frame: number | string): void;
}
interface ScriptRuntime {
  /** Return a reproducible number from 0 inclusive to 1 exclusive. */
  random(): number;
}
declare const runtime: ScriptRuntime;
type SplashValue = null | boolean | number | string | SplashValue[] | { [key: string]: SplashValue };
interface SplashState { [key: string]: SplashValue }
type SplashInputValue = null | boolean | number | string | ReadonlyArray<SplashInputValue> | { readonly [key: string]: SplashInputValue };
type SplashTextInput = {
  readonly binding: string;
  readonly value: string;
  readonly selectionStart: number;
  readonly selectionEnd: number;
  readonly selectionDirection: "forward" | "backward" | "none";
};
interface SplashInput {
  readonly [key: string]: SplashInputValue | undefined;
  readonly textInput?: SplashTextInput;
}
interface SplashDynamicText {
  set(binding: string, content: string): void;
  setForInstance(instanceName: string, binding: string, content: string): void;
}
interface SplashArmaturePoint { x: number; y: number }
interface SplashArmature {
  readonly name: string; readonly layerId: string;
  /** Bone names, parents before children. */
  readonly bones: readonly string[];
  /** True while a script pose overrides the timeline pose. */
  readonly scripted: boolean;
  /** A joint's own angle in degrees, relative to its parent (or the stage for the root). */
  angle(bone: string): number;
  /** A bone's direction on the stage in degrees, clockwise from +x. */
  worldAngle(bone: string): number;
  head(bone: string): SplashArmaturePoint;
  tail(bone: string): SplashArmaturePoint;
  /** The root joint's position. */
  position(): SplashArmaturePoint;
  /** How far a joint has slid along its parent's axes (joint translation). */
  offset(bone: string): SplashArmaturePoint;
  /** Set a joint's own angle; its rotation limits still apply. */
  setAngle(bone: string, degrees: number): SplashArmature;
  rotate(bone: string, degrees: number): SplashArmature;
  /** Move the whole armature by its root joint. */
  moveTo(x: number, y: number): SplashArmature;
  /** Slide a joint with translation on, within its limits. */
  slide(bone: string, x: number, y: number): SplashArmature;
  /** Inverse kinematics: bend the chain so the bone's tail (or grip, in bone space) reaches the target. Pins hold unless ignorePins. */
  reach(bone: string, target: SplashArmaturePoint, options?: { grip?: SplashArmaturePoint; chainLength?: number; iterations?: number; ignorePins?: boolean }): SplashArmature;
  /** Point one bone at a target without moving its parents. */
  aim(bone: string, target: SplashArmaturePoint): SplashArmature;
  pose(): { readonly x: number; readonly y: number; readonly angles: readonly number[]; readonly shifts?: readonly number[] };
  /** Drop the script pose and follow the timeline again. */
  reset(): SplashArmature;
}
interface SplashPlacement { readonly id: string; readonly name: string; readonly layerId: string; readonly symbolId: string; readonly visible: boolean; readonly parentId?: string }
type SplashMovieEventName = ${movieClipEvents.map(name=>JSON.stringify(name)).join(' | ')};
interface SplashMovieEvent {
  readonly type: SplashMovieEventName; readonly target: SplashMovieClip; readonly currentTarget: SplashMovieClip;
  stopPropagation():void; stopImmediatePropagation():void;
  readonly ctrlKey:boolean; readonly altKey:boolean; readonly shiftKey:boolean; readonly pointerId:number; readonly pointerType:string;
  readonly stageX:number; readonly stageY:number; readonly key:string; readonly button:number; readonly delta:number;
}
interface SplashMovieEffects {
    blur: { x:number; y:number };
    tint: { color:string; amount:number };
    opacity: { value:number };
    blend: { mode:'normal' | ${blendModes.map(([name])=>JSON.stringify(name)).join(' | ')} };
}
interface SplashMovieClip extends SplashPlacement {
  /** Stage-coordinate bounding rectangle of the current collision geometry. */
  getBounds(): {x:number;y:number;width:number;height:number};
  /** Check a stage-coordinate point against the current collision geometry. */
  hitTestPoint(x:number,y:number):boolean;
  /** Check another Movie Clip, or any other active Movie Clip when omitted. */
  hitTestObject(other?:SplashMovieClip):boolean;
  name:string; buttonMode:boolean; useHandCursor:boolean; mouseChildren:boolean;
  x:number; y:number; width:number; height:number; rotation:number; scaleX:number; scaleY:number;
  readonly effects: Readonly<Partial<SplashMovieEffects>> & {
    /** Return the applied effect, creating it with the editor defaults if needed. */
    add<K extends keyof SplashMovieEffects>(kind:K):SplashMovieEffects[K];
    /** Remove this effect for the lifetime of the placement. */
    remove(kind:keyof SplashMovieEffects):boolean;
  };
  pivotX:number; pivotY:number; visible:boolean; mouseEnabled:boolean;
  readonly currentFrame:number; readonly currentLabel:string|undefined; readonly totalFrames:number; readonly playing:boolean;
  play():void; stop():void; gotoAndPlay(frame:number|string):void; gotoAndStop(frame:number|string):void; nextFrame():void; prevFrame():void;
  addEventListener(type:SplashMovieEventName,handler:(event:SplashMovieEvent)=>void):void;
  removeEventListener(type:SplashMovieEventName,handler:(event:SplashMovieEvent)=>void):void;
  getChildMovieClip(name:string):SplashMovieClip | undefined;
  dispatchEvent(type:SplashMovieEventName):void;
  hasEventListener(type:SplashMovieEventName):boolean;
}
interface SplashPlacementTransform { readonly x: number; readonly y: number; readonly rotation: number }
type SplashPlacementBasis = readonly [a: number, b: number, c: number, d: number];
type SplashLibraryItem = { readonly link: string; readonly id: string; readonly name: string } & (
  { readonly kind: "symbol"; readonly width: number; readonly height: number; readonly defaultPlayback: "loop" | "movie"; readonly canSpawn: boolean; readonly timed?: true } |
  { readonly kind: "bitmap"; readonly width: number; readonly height: number; readonly canSpawn: boolean } |
  { readonly kind: "audio"; readonly format: "pcm16-wav"; readonly sampleRate: number; readonly channels: 1 | 2; readonly frames: number }
);
interface SplashLibrary {
  /** Construct the linked class for a named instance already on stage. */
  bindClass<T>(type: new (name: string) => T, name: string, layerId?: string): T;
  /** Place the linked symbol and construct its TypeScript class with the instance name. */
  spawnClass<T>(type: new (name: string) => T, name: string, position: SplashPlacementTransform): T;
  /** Read metadata for an authored library link. Missing links return undefined. */
  get(link: string): SplashLibraryItem | undefined;
  /** Place an eligible linked symbol with its authored playback default under a script-owned preview name. */
  spawnGraphic(link: string, name: string, position: SplashPlacementTransform): void;
  /** Place a linked bitmap with captured image data at its natural size. */
  spawnBitmap(link: string, name: string, position: SplashPlacementTransform): void;
}
interface SplashStage {
  readonly library: SplashLibrary;
  /** Available only when sound is enabled for the explicit preview. */
  readonly sound?: {
    /** Control a named voice independently. Up to eight selected voices, including the default voice. */
    channel(name: string): Omit<NonNullable<SplashStage["sound"]>, "channel" | "stopAll" | "pauseAll" | "resumeAll" | "stopLink" | "startLink" | "playEvent" | "setMasterVolume" | "masterVolume">;
    /** Scale all voices by 0..1 without changing their individual gains or clocks. Persists after stopAll. */
    setMasterVolume(gain: number): void;
    masterVolume(): number;
    /** Stop and release every default and named voice. */
    stopAll(): void;
    /** Pause all playing voices atomically; return the number changed. Ended selections stay ended. */
    pauseAll(): number;
    /** Resume all paused, non-ended voices; return the number changed. Includes previously paused voices.
     * Retains individual positions, gains, loops/repeats and master volume. */
    resumeAll(): number;
    /** Stop/release this linked asset on every channel, including paused/ended voices.
     * Returns the number released; unrelated voices and master volume are retained. */
    stopLink(link: string): number;
    /** Start a one-shot event voice only if no channel holds this link playing or paused.
     * Returns false without changing any voice; validates arguments even when skipped.
     * Ended selections may be reused; shares the eight-channel limit and master volume. */
    startLink(link: string, offsetSamples?: number, gain?: number): boolean;
    /** Start an independent voice and return its event1..event8 channel name.
     * Offset applies to the first pass. Total plays defaults to 1 and accepts 1–10000.
     * Releases ended selections first; preserves active/paused voices and master volume.
     * Rejects atomically when all eight channels remain occupied. */
    playEvent(link: string, offsetSamples?: number, gain?: number, totalPlays?: number): string;
    /** Logical tick-clock status. Ended includes seeking to the playback endpoint, even while paused.
     * Read each tick to detect completion; this is not an audio-device callback. Muting still plays. */
    status(): "stopped" | "playing" | "paused" | "ended";
    /** Replace the current voice with a linked WAV, starting at a zero-based sample. */
    play(link: string, offsetSamples?: number, gain?: number): void;
    /** Start unless this channel already holds the same playing or paused sound.
     * Returns false without changing its clock/volume/repeats. Ended/stopped or
     * different sounds start a new single play; arguments are always validated. */
    start(link: string, offsetSamples?: number, gain?: number): boolean;
    /** Play the entire linked WAV 1..10000 times. Position and seeks count across all repetitions. */
    playRepeated(link: string, totalPlays: number, gain?: number): void;
    /** Loop the linked WAV until explicitly stopped/replaced or the player closes.
     * Positions/seeks count across repetitions; recorded output ends at its captured duration. */
    playLooped(link: string, gain?: number): void;
    stop(): void;
    /** Change the current voice volume from 0 (silent) to 1 without seeking or resuming. */
    setVolume(gain: number): void;
    /** Freeze the current logical sample position until resumed. */
    pause(): void;
    resume(): void;
    /** Seek to a zero-based playback sample or the endpoint, preserving pause. Repeats use cumulative samples. */
    seekSamples(offsetSamples: number): void;
    /** Seek in cumulative playback seconds, rounded to the nearest sample, preserving paused state. */
    seekSeconds(seconds: number): void;
    /** Logical playback position in seconds across repetitions, or undefined when no sound is selected. */
    positionSeconds(): number | undefined;
    /** Logical sample position on the preview tick clock. */
    positionSamples(): number | undefined;
    /** Finite playback endpoint in source samples, including repeats. Stopped and looping voices return undefined. */
    durationSamples(): number | undefined;
    /** Finite playback endpoint in seconds, including repeats. Stopped and looping voices return undefined. */
    durationSeconds(): number | undefined;
  };
  /** Place a captured static library graphic in the preview under a script-owned name. */
  spawnGraphic(name: string, symbolId: string, position: SplashPlacementTransform): void;
  /** Read a graphic previously spawned by the preview. */
  getSpawned(name: string): (SplashPlacementTransform & { readonly name: string } & (
    { readonly symbolId: string; readonly kind?: never; readonly assetId?: never } |
    { readonly kind: "bitmap"; readonly assetId: string; readonly symbolId?: never }
  )) | undefined;
  /** Remove a script-owned graphic by its preview name. */
  removeSpawned(name: string): void;
  /** Read the current preview position and rotation of an owned named root graphic. */
  getTransform(name: string, layerId?: string): SplashPlacementTransform | undefined;
  /** Change absolute position and rotation in degrees for this authored exposure in the preview. */
  setTransform(name: string, transform: SplashPlacementTransform, layerId?: string): void;
  /** Read the local linear basis before placement rotation. Identity is [1, 0, 0, 1]. */
  getBasis(name: string, layerId?: string): SplashPlacementBasis | undefined;
  /** Set local scale, shear or reflection. Maps (x, y) to (a*x+c*y, b*x+d*y) before rotation. */
  setBasis(name: string, basis: SplashPlacementBasis, layerId?: string): void;
  /** Change preview visibility of a named graphic or eligible direct button exposure without changing its playback. */
  setVisible(name: string, visible: boolean, layerId?: string): void;
  /** Find an armature (a Bone tool rig) by name on the current frame. Its pose changes show in the preview and hold until reset(). */
  getArmature(name: string, layerId?: string): SplashArmature | undefined;
  /** Find a named Movie Clip in the current scene to handle input or change playback properties. */
  getMovieClip(name:string, layerId?:string):SplashMovieClip | undefined;
  /** Find an authored symbol on the current frame of this timeline. Missing names return undefined. Supply a layer ID to disambiguate names across layers. */
  getInstance(name: string, layerId?: string): SplashPlacement | undefined;
  /** Find an exposed named graphic or button child inside an eligible graphic parent. */
  getChildInstance(parentName: string, name: string, layerId?: string): SplashPlacement | undefined;
  setChildVisible(parentName: string, name: string, visible: boolean, layerId?: string): void;
  readonly width: number; readonly height: number; readonly layerCount: number }
declare const stage: SplashStage | undefined;
declare const splashText: SplashDynamicText;
/** Set a camera target variable to a named stage instance. An empty name restores manual aim. */
declare const splashCamera: { setTarget(variable: string, instanceName: string): void };
`;
