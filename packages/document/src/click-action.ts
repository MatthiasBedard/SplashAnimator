/**
 * What a click on a symbol instance does while the movie plays, without a script.
 * Frame actions work on the timeline that holds the instance, as a button's actions do in Flash.
 */
export type ClickAction = {
  kind: ClickActionKind;
  /** For the two "go to" actions a frame number from 1 or a frame label; for 'url' the address. */
  target?: string;
  /** For the two "go to" actions: the scene to go to. Absent means the instance's own timeline. */
  scene?: string;
};
export const clickActionKinds = ['gotoAndPlay', 'gotoAndStop', 'nextFrame', 'prevFrame', 'nextScene', 'prevScene', 'play', 'stop', 'url', 'fullscreen'] as const;
export type ClickActionKind = (typeof clickActionKinds)[number];

const goes = (kind: ClickActionKind) => kind === 'gotoAndPlay' || kind === 'gotoAndStop';
/** Only web pages and mail: an address can't run code. */
const address = /^(https?:\/\/|mailto:)\S+$/i;

/** Why an action can't be used, or nothing when it is fine. */
export function clickActionProblem(action: unknown): string | undefined {
  if (!action || typeof action !== 'object' || Array.isArray(action)) return 'A click action is an object.';
  const { kind, target, scene, ...rest } = action as Record<string, unknown>;
  if (Object.keys(rest).length || !clickActionKinds.includes(kind as ClickActionKind)) return 'Unknown click action.';
  const k = kind as ClickActionKind;
  if (goes(k)) {
    if (typeof target !== 'string' || !target.trim() || target !== target.trim() || target.length > 200) return 'Type a frame number or a frame label.';
    if (/^\d+$/.test(target) && !(+target >= 1 && +target <= 10000)) return 'Frame numbers start at 1.';
    if (scene !== undefined && (typeof scene !== 'string' || !scene || scene.length > 200)) return 'Choose a scene.';
    return undefined;
  }
  if (scene !== undefined) return 'Only "go to" actions name a scene.';
  if (k === 'url') return typeof target === 'string' && target.length <= 2000 && address.test(target) ? undefined : 'A web address starts with https://, http:// or mailto:.';
  return target === undefined ? undefined : 'This click action has no target.';
}

/** An action after a change in Properties: fields the new kind doesn't use are dropped, and missing ones filled in. */
export function changedClickAction(now: ClickAction | undefined, change: Partial<ClickAction>): ClickAction {
  const kind = change.kind ?? now?.kind ?? 'gotoAndPlay', same = now && goes(now.kind) === goes(kind) && (now.kind === 'url') === (kind === 'url') ? now : undefined;
  if (goes(kind)) {
    const target = (change.target ?? same?.target ?? '1').trim(), scene = 'scene' in change ? change.scene : same?.scene;
    return { kind, target, ...(scene ? { scene } : {}) };
  }
  if (kind === 'url') return { kind, target: (change.target ?? same?.target ?? 'https://example.com').trim() };
  return { kind };
}

/** An action in words, as in "A click on Play will go to frame 2 and stop". */
export function clickActionText({ kind, target, scene }: ClickAction): string {
  if (goes(kind)) return `go to frame ${/^\d+$/.test(target ?? '') ? target : `"${target}"`}${scene ? ` of scene "${scene}"` : ''} and ${kind === 'gotoAndPlay' ? 'play' : 'stop'}`;
  return { nextFrame: 'go to the next frame', prevFrame: 'go to the previous frame', nextScene: 'go to the next scene', prevScene: 'go to the previous scene',
    play: 'play the timeline', stop: 'stop the timeline', url: `open ${target}`, fullscreen: 'switch full screen on or off' }[kind as Exclude<ClickActionKind, 'gotoAndPlay' | 'gotoAndStop'>];
}
