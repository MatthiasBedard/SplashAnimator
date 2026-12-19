import { getContext, setContext } from 'svelte';
import type { ScriptPlace } from '../../../packages/player/src/compile/scripts';
import { language } from '../../../packages/player/src/language/client';
import type { ScriptInfo } from '../../../packages/player/src/language/info';
import type { ScriptTarget } from '../../../packages/player/src/language/service';
import { frameScriptPath, sceneFrameScriptPath, type FileOperation, type ScriptTab } from './script-workspace';

/** What the editor window tells its script editors. `current` is the timeline that is open. */
export interface ProjectScriptInfo extends ScriptInfo {
  project: string;
  current: string;
  /** The scene that is open, or behind the open symbol. */
  scene: string;
}
/** A script's name for breakpoints: the same from every timeline. */
export type ScriptKey = string;
export const frameKey = (timeline: string, frame: number): ScriptKey => `frame:${timeline}:${frame}`;
export function placeKey(place: ScriptPlace): ScriptKey {
  return place.kind === 'file' ? 'file:' + place.path : frameKey(place.symbol, place.frame - 1);
}
/** Where the script editor shows a script. Frames of the open timeline have no folder. */
export function placePath(place: ScriptPlace, current: string): string {
  if (place.kind === 'file') return 'scripts/' + place.path;
  if (place.symbol === current) return frameScriptPath(place.frame - 1);
  return place.scene ? sceneFrameScriptPath(place.frame - 1) : frameScriptPath(place.frame - 1, place.symbol);
}
/** The script behind a path of the script editor. */
export function scriptTarget(path: string, info: Pick<ProjectScriptInfo, 'current' | 'scene'> | undefined): ScriptTarget {
  if (path.startsWith('scripts/')) return { kind: 'file', path: path.slice('scripts/'.length) };
  const match = /^Frames\/(?:(?<owner>[^/]+)\/)?Frame (?<frame>[1-9]\d*)$/.exec(path)?.groups;
  if (!match) return { kind: 'scratch' };
  const { owner } = match;
  const timeline = owner === undefined ? info?.current : owner === 'Scene' ? info?.scene : (JSON.parse(decodeURIComponent(owner)) as string);
  return timeline === undefined ? { kind: 'scratch' } : { kind: 'frame', timeline, frame: Number(match.frame) - 1 };
}

export interface ScriptContext {
  readonly info: ProjectScriptInfo | undefined;
  /** Ask the editor window for the project as it is now. */
  refresh(): Promise<void>;
  target(path: string): ScriptTarget;
  key(path: string): ScriptKey | undefined;
  open(place: ScriptPlace, location: { line: number; column: number }): void;
  /** Test Movie, with what is typed. */
  test(): void;
}
const key = Symbol('scripts');
export function provideScripts(operate: FileOperation, tabs: () => readonly ScriptTab[], open: (path: string, location: { line: number; column: number }) => void, flush: () => unknown): ScriptContext {
  let info: ProjectScriptInfo | undefined, running: Promise<void> | undefined;
  const context: ScriptContext = {
    get info() { return info; },
    refresh: () => (running ??= (async () => {
      try {
        const reply = await operate({ op: 'info' });
        if (typeof reply !== 'string') return;
        info = JSON.parse(reply) as ProjectScriptInfo;
        // Other scripts see what is typed here before it is saved.
        for (const tab of tabs()) if (tab.path.startsWith('scripts/')) info.files[tab.path.slice('scripts/'.length)] = tab.text;
        language.project(info);
      } catch {
        // The project changed or its window closed. Editing goes on with what is known.
      } finally {
        running = undefined;
      }
    })()),
    target: (path) => scriptTarget(path, info),
    key(path) {
      const target = scriptTarget(path, info);
      return target.kind === 'file' ? 'file:' + target.path : target.kind === 'frame' ? frameKey(target.timeline, target.frame) : undefined;
    },
    test: () => void Promise.resolve(flush()).then(() => operate({ op: 'test' })).catch(() => {}),
    open: (place, location) => open(placePath(place, info?.current ?? ''), location),
  };
  setContext(key, context);
  return context;
}
export const useScripts = (): ScriptContext | undefined => getContext<ScriptContext | undefined>(key);
