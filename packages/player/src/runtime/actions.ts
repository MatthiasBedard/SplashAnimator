import type { PlacedItem } from '../movie';
import { core } from './core';
import type { DisplayObject } from './display';
import type { MovieClip } from './movieclip';
import { navigateToURL } from './open';
import type { Sprite } from './sprite';

type Act = NonNullable<PlacedItem['act']>;
/** What a click does to instances that have an "On click" action in the editor, and on which timeline. */
const acts = new WeakMap<DisplayObject, { act: Act; clip: MovieClip }>();

function run(clip: MovieClip, [kind, target, scene]: Act): void {
  const { stage } = core;
  switch (kind) {
    case 'gotoAndPlay':
    case 'gotoAndStop':
      // Another scene is always reached through the main timeline.
      if (scene !== undefined) (stage.scene as MovieClip)[kind](target ?? 1, scene);
      else clip[kind](target ?? 1);
      break;
    case 'nextFrame': case 'prevFrame': case 'play': case 'stop': clip[kind](); break;
    case 'nextScene': stage.nextScene(); break;
    case 'prevScene': stage.prevScene(); break;
    case 'url': navigateToURL(String(target)); break;
    case 'fullscreen': stage.fullscreen = !stage.fullscreen; break;
  }
}
core.act = (node: DisplayObject, clip: MovieClip, act: Act | undefined): void => {
  const known = acts.has(node);
  if (!act) {
    if (known) {
      acts.delete(node);
      (node as Sprite).buttonMode = !!(node as { _symbol?: { button?: unknown } })._symbol?.button;
    }
    return;
  }
  acts.set(node, { act, clip });
  (node as Sprite).buttonMode = true;
  if (known) return;
  node.addEventListener('click', () => {
    const now = acts.get(node);
    if (now) run(now.clip, now.act);
  });
};
