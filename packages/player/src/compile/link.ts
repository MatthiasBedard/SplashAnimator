import type { PlayerParts } from '../../player-plugin';

/** Player parts that content or scripts can need, beyond the modules scripts name directly. */
const CONTENT: Record<string, string[]> = {
  button: ['button', 'pointer', 'keyboard', 'focus'], sound: ['sound'], text: ['text'], textinput: ['textinput', 'pointer', 'keyboard', 'focus'],
  filters: ['filters'], camera: ['scene_camera'], actions: ['actions', 'pointer', 'keyboard', 'focus'], blend: ['gl_blend'], richtext: ['richtext'],
};
/** Members whose use brings a part along. */
const MEMBERS: Record<string, string[]> = {
  blendMode: ['gl_blend'], filters: ['filters'], graphics: ['graphics'], hitTestObject: ['hit'], getArmature: ['armature'],
  type: ['textinput', 'focus'], setTextFormat: ['richtext'], buttonMode: ['focus'], tabEnabled: ['focus'], tabIndex: ['focus'],
};

export interface LinkOptions {
  /** Names scripts use from 'splash'. '*' is all of them. */
  uses?: Iterable<string>;
  members?: ReadonlySet<string>;
  /** What the movie's content needs: see `contentFeatures`. */
  features?: Iterable<string>;
  /** Further modules by name. */
  modules?: Iterable<string>;
  /** Are there scripts at all? Without any, a movie can't react to the mouse or keyboard. */
  scripted?: boolean;
}
export interface LinkedPlayer {
  /** A script that declares `$player` (the player module) and `$splash` (what scripts import). */
  code: string;
  modules: string[];
}

/** Join only the parts of the player that a movie needs. */
export function linkPlayer(parts: PlayerParts, options: LinkOptions = {}): LinkedPlayer {
  const byName = new Map(parts.modules.map((m) => [m.name, m])), wanted = new Set(['player', 'canvas_view']);
  let uses = new Set(options.uses ?? []);
  if (uses.has('*')) uses = new Set(Object.keys(parts.exports));
  for (const name of uses) if (parts.exports[name]) wanted.add(parts.exports[name]);
  for (const feature of options.features ?? []) for (const m of CONTENT[feature] ?? []) wanted.add(m);
  if (options.scripted) {
    for (const m of ['pointer', 'keyboard']) wanted.add(m);
    for (const [member, modules] of Object.entries(MEMBERS)) if (options.members?.has(member)) for (const m of modules) wanted.add(m);
    // A text field that is typed into, or styled by scripts.
    if (!wanted.has('text')) for (const m of ['textinput', 'richtext']) if (![...(options.features ?? [])].includes(m)) wanted.delete(m);
  }
  for (const m of options.modules ?? []) wanted.add(m);
  const all = new Set<string>(), add = (name: string) => {
    if (all.has(name)) return;
    const module = byName.get(name);
    if (!module) throw Error(`The player has no part named ${name}.`);
    all.add(name);
    module.deps.forEach(add);
  };
  wanted.forEach(add);
  const modules = parts.modules.filter((m) => all.has(m.name));
  const api = [...uses].filter((name) => parts.exports[name]).sort().map((name) => `${name}:$${parts.exports[name]}.${name}`);
  return {
    code: [...modules.map((m) => m.code), `$player.renderers.push((c,s)=>new $canvas_view.CanvasRenderer(c,s));`, `const $splash={${api.join()}};`].join('\n'),
    modules: modules.map((m) => m.name),
  };
}
