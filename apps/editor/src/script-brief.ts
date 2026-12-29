import type { ScriptInfo, TimelineInfo } from '../../../packages/player/src/language/info';

/** How scripting works, for someone who knows TypeScript and games but not Splash. */
const guide = `You are writing TypeScript for a Splash Animator movie. Splash works like Adobe Flash with ActionScript 3: a stage,
timelines with frames, library symbols, named instances and a display list. Use only the API below.

Rules
- Code goes into frame scripts (on a frame of the main timeline or of a symbol) or into class files (scripts/*.ts).
- A frame script runs each time the playhead enters its frame. Frames count from 1. \`stop()\` keeps the playhead there.
- Inside a frame script, \`this\` is the timeline. Its members and named instances work by their bare names: \`gotoAndPlay('menu')\`,
  \`addChild(x)\`, \`hero.x = 10\`. Variables, functions and classes of earlier frames of the same timeline can be used in later frames.
- In a class method, write \`this.\` as usual. A class linked to a symbol extends MovieClip (or Button), is exported from a file with
  the same name, and takes no constructor arguments. \`library.create('Enemy')\` makes one.
- Everything in the API is global. \`import { x } from './file'\` works between class files. npm packages and browser APIs are not available.
- \`root\` is the main timeline, \`stage\` the stage, \`parent\` the container. Instances on other timelines: \`root.scoreText\`.
- For games use \`on('update', (e) => ...)\` with \`e.delta\` in seconds, so speed doesn't depend on the screen. \`enterFrame\` runs once
  for each timeline frame, as in Flash.
- Listeners on \`this\` end when the clip leaves the stage. Listeners on \`stage\` stay until removed: \`const off = stage.on(...); off();\`
- Controls: prefer \`Input\` actions (left, right, up, down, jump, fire, pause are ready) over single keys. They cover the keyboard,
  controllers and touch buttons together. Use \`Input.pressed('jump')\` for one press and \`Input.axis('left', 'right')\` to move.
- Timers and tweens take milliseconds, \`delta\` and physics speeds are in seconds, angles are in degrees.
- \`await delay(500)\` and \`await Tween.to(...)\` work at the top of a frame script.
- Text fields: \`scoreText.text = String(score)\`. Saved data: \`SharedObject.getLocal('name').data\`.
- Make many objects with \`new Pool(() => library.create('Bullet'))\`. Use \`random\` instead of Math.random.
- Simple navigation needs no code: an instance's "On click" setting in Properties goes to a frame, label or scene, plays, stops,
  opens a web page or switches full screen, and "Stop movie here" in a frame's right-click menu adds \`stop();\`. Don't repeat in
  code what an "On click" action listed below already does.
- Say where each script goes, for example "Main timeline, frame 1" or "scripts/Enemy.ts". List symbols and instance names that the
  person has to make in the editor.`;

/** The player's declarations as one text, without what only its own files need. */
export function apiText(types: Readonly<Record<string, string>>): string {
  return Object.entries(types)
    .filter(([path]) => path.startsWith('/splash/') && !/\/(index|movie)\.d\.ts$/.test(path))
    .map(([, text]) => text.replace(/^(import .*|export \{.*\};?|declare const IDENTITY.*)\r?\n/gm, '').replace(/^export (declare )?/gm, '').trim())
    .filter(Boolean).join('\n\n');
}
function timelineText(t: TimelineInfo, names: ReadonlyMap<string, string>): string {
  const lines = [`### ${t.scene ? 'Scene' : t.button ? 'Button' : 'Symbol'} "${t.name}"${t.cls ? `, class ${t.cls}` : ''}`];
  if (t.labels.length && !t.button) lines.push('Frame labels: ' + t.labels.join(', '));
  if (t.instances.length) lines.push('Named instances: ' + t.instances.map(([name, shows]) => `${name} (${shows === 'text' ? 'TextField' : names.get(shows) ?? 'symbol'})`).join(', '));
  if (t.clicks?.length) lines.push('"On click" actions set in the editor, without code: ' + t.clicks.map(([who, does]) => `${names.get(who) ?? who}: ${does}`).join('; '));
  for (const { frame, source } of [...t.scripts].sort((a, b) => a.frame - b.frame))
    if (source.trim()) lines.push(`Frame ${frame + 1}:`, '```ts', source.trim(), '```');
  return lines.join('\n');
}
/** Everything an AI assistant needs to write scripts for this project, to paste into a chat. */
export function scriptBrief(types: Readonly<Record<string, string>>, info: ScriptInfo | undefined, open?: { name: string; source: string }): string {
  const parts = [guide];
  if (info) {
    const names = new Map(info.timelines.map((t) => [t.id, t.name]));
    const told = info.timelines.filter((t) => t.scene || t.cls || (!t.button && t.labels.length) || t.instances.length || t.clicks?.length || t.scripts.some((s) => s.source.trim()));
    parts.push('## This project', ...told.map((t) => timelineText(t, names)));
    if (info.library.length) parts.push('Library names for `library.create`, `library.bitmap` and `new Sound`: ' + info.library.map(([name, kind]) => `${name} (${kind})`).join(', '));
    for (const [path, source] of Object.entries(info.files)) parts.push(`### scripts/${path}\n\`\`\`ts\n${source.trim()}\n\`\`\``);
  }
  parts.push('## The API\n```ts\n' + apiText(types) + '\n```');
  if (open) parts.push(`## The script that is open now: ${open.name}\n\`\`\`ts\n${open.source.trim()}\n\`\`\``);
  parts.push('## What I want\n');
  return parts.join('\n\n');
}
