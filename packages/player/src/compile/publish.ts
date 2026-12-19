import type { Project } from '../../../document/src';
import { projectSceneData } from '../../../document/src/scenes';
import type { PlayerParts } from '../../player-plugin';
import type { MovieData } from '../movie';
import { linkPlayer } from './link';
import { compileMovie, contentFeatures, type CompiledMovie } from './movie';
import type { TestMovie } from '../test/window';
import type { Compiler } from './scope';
import { compileScripts, scriptMentions, type CompiledScripts } from './scripts';

export interface BuildInput {
  project: Project;
  /** Files below the project's scripts folder by path, such as 'Hero.ts'. */
  files?: Readonly<Record<string, string>>;
  parts: PlayerParts;
  /** Only needed when there are scripts. */
  typescript?: Compiler;
  /** Bytes of a sound asset. `type` is its media type. */
  readSound?: (assetId: string) => Promise<{ bytes: Uint8Array; type: string }>;
  /** Build for the test window: loop guards, error places and the whole library. */
  test?: boolean;
  /** Lines to stop at while testing. */
  breakpoints?: CompiledScripts['breakpoints'];
}
/** A movie ready to be written as a page, a folder or an app. */
export interface MovieBuild {
  title: string;
  movie: MovieData;
  /** The player: declares `$player` and `$splash`. */
  player: string;
  /** Parts of the player that were needed. */
  modules: string[];
  /** The scripts as a function body over `$s`. Empty without scripts. */
  code: string;
  scripts: CompiledScripts;
  compiled: CompiledMovie;
  sounds: { bytes: Uint8Array; type: string }[];
}

/** Every script of the project: on timelines and in files. */
export function projectScripts(project: Project, files: Readonly<Record<string, string>> = {}): string[] {
  return [
    ...[...projectSceneData(project)].flatMap((s) => (s.frameScripts ?? []).map((f) => f.source)),
    ...(project.symbols ?? []).flatMap((s) => (s.timeline?.frameScripts ?? []).map((f) => f.source)),
    ...Object.values(files),
  ].filter((s) => s.trim());
}
export async function buildMovie(input: BuildInput): Promise<MovieBuild> {
  const { project, files = {}, parts, typescript: ts } = input, sources = projectScripts(project, files);
  if (sources.length && !ts) throw Error('The script compiler is not loaded.');
  const compiled = compileMovie(project, { name: project.name, mentions: sources.length ? scriptMentions(ts!, sources) : undefined });
  const { movie } = compiled;
  const scripts: CompiledScripts = sources.length || compiled.symbols.some((s) => s.cls)
    ? compileScripts(ts!, { symbols: compiled.symbols, scenes: movie.scenes.map(([, index]) => index), files, exports: Object.keys(parts.exports), members: parts.members, test: input.test, breakpoints: input.breakpoints })
    : { code: '', uses: new Set(), members: new Set(), problems: [], mappings: [], breakpoints: [] };
  const features = contentFeatures(movie);
  // A test has everything, so that the console can use it.
  const player = linkPlayer(parts, { uses: input.test ? ['*'] : scripts.uses, members: scripts.members, features, scripted: input.test || !!scripts.code, modules: input.test ? parts.modules.map((m) => m.name) : [] });
  const sounds = await Promise.all(compiled.soundAssets.map((id) => {
    if (!input.readSound) throw Error('This movie has sound, but its sound files are not available.');
    return input.readSound(id);
  }));
  const title = Array.from(project.name.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').trim()).slice(0, 100).join('') || 'Splash movie';
  return { title, movie, player: player.code, modules: player.modules, code: scripts.code, scripts, compiled, sounds };
}

export interface PageOptions {
  scaleMode?: 'showAll' | 'noBorder' | 'exactFit' | 'noScale';
  quality?: 'low' | 'medium' | 'high' | 'best';
  /** Color around the movie. The movie's own background when left out. */
  surround?: string;
  /** Let scripts load from these places, such as 'https:' or 'https://scores.example.com'. */
  network?: readonly string[];
}
export type PublishedFiles = Map<string, string | Uint8Array>;
/** A way to publish. Add one to `publishTargets` to export to another format. */
export interface PublishTarget {
  id: string;
  name: string;
  publish(build: MovieBuild, options: PageOptions): PublishedFiles | Promise<PublishedFiles>;
}

const escape = (text: string) => text.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
export function base64(bytes: Uint8Array): string {
  let text = '';
  for (let at = 0; at < bytes.length; at += 24_576) text += btoa(String.fromCharCode(...bytes.subarray(at, at + 24_576)));
  return text;
}
function policy(scripts: string, options: PageOptions, files: string): string {
  const net = (options.network ?? []).filter((n) => /^(https?:(\/\/[\w.*:/-]+)?|wss?:(\/\/[\w.*:/-]+)?)$/.test(n)).join(' ');
  const from = [files, 'data: blob:', net].filter(Boolean).join(' ');
  return [`default-src 'none'`, `script-src ${scripts}`, `style-src 'unsafe-inline'`, `img-src ${from}`, `font-src ${files ? files + ' ' : ''}data: blob:`, `media-src ${from}`,
    `connect-src ${[files, net].filter(Boolean).join(' ') || `'none'`}`, `base-uri 'none'`, `form-action 'none'`].join('; ');
}
function page(build: MovieBuild, options: PageOptions, csp: string, body: string): string {
  const around = /^#[0-9a-f]{6}$/i.test(options.surround ?? '') ? options.surround! : build.movie.background;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<title>${escape(build.title)}</title>
<style>html,body{margin:0;height:100%;overflow:hidden;background:${around}}#movie{position:fixed;inset:0;display:flex;align-items:center;justify-content:center;overflow:hidden;touch-action:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none}#bar{position:fixed;left:0;top:0;height:3px;background:#4a90d9}#problem{font:16px sans-serif;background:#fff;color:#222;padding:1em;max-width:30em}</style>
</head>
<body>
<div id="movie"></div>
${body}
</body>
</html>
`;
}
/** The script that starts a movie. Scripts run as they were compiled. */
function starter(build: MovieBuild, options: PageOptions, movie: string, app = false): string {
  const settings = JSON.stringify({ ...(options.scaleMode && options.scaleMode !== 'showAll' ? { scaleMode: options.scaleMode } : {}), ...(options.quality && options.quality !== 'high' ? { quality: options.quality } : {}) });
  const code = build.code ? `(($s)=>{${safe(build.code)}})($splash)` : '({})';
  return `"use strict";
(()=>{
${build.player}
const box=document.getElementById('movie');let bar;
$player.play(${movie},()=>${code},{...${settings},container:box,
onProgress(n,all){if(!bar&&n<all)document.body.append(bar=document.createElement('div')),bar.id='bar';if(bar)bar.style.width=100*n/all+'%'},
onReady(){bar&&bar.remove()}})${app ? IN_APP : ''}.catch(e=>{console.error(e);const p=document.createElement('div');p.id='problem';p.textContent='This movie could not start. '+(e&&e.message||e);box.append(p)});
})();`;
}
/** The app around the movie says when it goes to the background and comes back. */
const IN_APP = `.then(({stage:s})=>{let was,away;addEventListener('splash-app-pause',()=>{if(away)return;away=true;was=s.paused;s.pause()});addEventListener('splash-app-resume',()=>{if(away&&!was)s.resume();away=false})})`;
/** Text in a script element must not close it. */
const safe = (code: string) => code.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--');
const json = (value: unknown) => JSON.stringify(value).replace(/</g, '\\u003c');

/** Everything in one file that runs anywhere, also by double-clicking it. */
export function singlePage(build: MovieBuild, options: PageOptions = {}, app = false): string {
  const movie = withSounds(build);
  return page(build, options, policy(`'unsafe-inline'`, options, ''),
    `<script type="application/json" id="data">${json(movie)}</script>\n<script>${starter(build, options, `JSON.parse(document.getElementById('data').textContent)`, app)}</script>`);
}
function withSounds(build: MovieBuild): MovieData {
  return { ...build.movie, sounds: build.movie.sounds.map((s, i) => ({ ...s, src: `data:${build.sounds[i].type};base64,${base64(build.sounds[i].bytes)}` })) };
}
/** A page and its script for an app that carries both. */
export function appPage(build: MovieBuild, options: PageOptions = {}): { index: string; script: string; policy: string } {
  const csp = policy(`'self'`, options, '');
  return { policy: csp, index: page(build, options, csp, '<script src="./player.js"></script>'), script: starter(build, options, `JSON.parse(${JSON.stringify(JSON.stringify(withSounds(build)))})`, true) };
}
const EXTENSION: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/svg+xml': 'svg', 'audio/wav': 'wav', 'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'font/ttf': 'ttf', 'font/otf': 'otf', 'font/woff2': 'woff2', 'font/woff': 'woff' };
/** A folder for a web server: pictures and sounds are files of their own and load side by side. */
export function webFolder(build: MovieBuild, options: PageOptions = {}): PublishedFiles {
  const files: PublishedFiles = new Map(), taken = new Set<string>();
  const put = (name: string, type: string, bytes: Uint8Array): string => {
    const stem = name.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[^A-Za-z0-9_-]+/g, '-').slice(0, 40) || 'file', end = '.' + (EXTENSION[type] ?? 'bin');
    let path = stem + end;
    for (let i = 2; taken.has(path.toLowerCase()); i++) path = `${stem}-${i}${end}`;
    taken.add(path.toLowerCase());
    files.set('assets/' + path, bytes);
    return 'assets/' + path;
  };
  const embedded = (name: string, src: string): string => {
    const match = /^data:([^;,]+);base64,/.exec(src);
    return match ? put(name, match[1], Uint8Array.from(atob(src.slice(match[0].length)), (c) => c.charCodeAt(0))) : src;
  };
  const movie: MovieData = {
    ...build.movie,
    bitmaps: build.movie.bitmaps.map((b) => ({ ...b, src: embedded(b.name, b.src) })),
    fonts: build.movie.fonts.map((f) => ({ ...f, src: embedded(f.family, f.src) })),
    sounds: build.movie.sounds.map((s, i) => ({ ...s, src: put(s.name, build.sounds[i].type, build.sounds[i].bytes) })),
  };
  files.set('movie.js', starter(build, options, `JSON.parse(${JSON.stringify(JSON.stringify(movie))})`));
  files.set('index.html', page(build, options, policy(`'self'`, options, `'self'`), '<script src="movie.js"></script>'));
  return files;
}
export const publishTargets: PublishTarget[] = [
  { id: 'html', name: 'HTML file', publish: (build, options) => new Map([['index.html', singlePage(build, options)]]) },
  { id: 'web-folder', name: 'Web folder', publish: webFolder },
];

const TEST_SETTINGS = '"@test-settings@"';
/** A movie for the test window. The build must have been made with `test`. */
export function testMovie(build: MovieBuild, options: PageOptions = {}): TestMovie {
  const { problems, mappings, breakpoints } = build.scripts;
  return { title: build.title, page: testPage(build, options), settingsMark: TEST_SETTINGS, problems, mappings, breakpoints };
}
/**
 * The test window as a page of its own, for a window outside the editor. In a frame it talks to the page
 * around it: `{ready}` asks for `{saved}`, what earlier tests saved under `key`; `{save, saved}` keeps it;
 * `{go: {place, line, column}}` asks the editor to show a script.
 */
export function testWindowPage(movie: TestMovie, parts: PlayerParts, key = ''): string {
  return `<!doctype html><html lang="en"><meta charset="utf-8"><title>${escape(movie.title)}</title><style>html,body{margin:0;height:100%;overflow:hidden}</style><body><script type="application/json" id="movie">${json(movie)}</script><script>${parts.testWindow}
(()=>{const movie=JSON.parse(document.getElementById('movie').textContent),key=${json(key)},tell=m=>parent.postMessage(m,'*');
if(parent===window){openTestWindow(document.body,movie).focus();return}
addEventListener('message',function start(e){if(e.source!==parent||!e.data||!e.data.saved)return;removeEventListener('message',start);
openTestWindow(document.body,movie,{saved:e.data.saved,onSave:saved=>tell({save:key,saved}),go:(place,line,column)=>tell({go:{place,line,column}})}).focus()});
tell({ready:key})})();</script></body></html>`;
}
/** The page of a movie being tested. It reports to the window that holds it, which first replaces the mark with the settings of each start. */
function testPage(build: MovieBuild, options: PageOptions = {}): string {
  const movie = withSounds(build);
  // Scripts are a script of their own, so lines in errors are lines of the program.
  const code = `window.$at=Error().stack;window.$code=($s,$l,$b)=>{\n${build.code || 'return {}'}\n};\n//# sourceURL=splash-scripts.js`;
  const settings = json({ scaleMode: options.scaleMode, quality: options.quality });
  return page(build, options, policy(`'unsafe-inline'`, { ...options, network: options.network ?? ['https:', 'http:', 'wss:', 'ws:'] }, ''),
    `<script type="application/json" id="data">${json(movie)}</script>\n<script type="application/json" id="code">${json(code)}</script>\n<script type="application/json" id="settings">${TEST_SETTINGS}</script>\n<script>"use strict";(()=>{\n${build.player}\n$debug.test($player,$splash,JSON.parse(document.getElementById('data').textContent),JSON.parse(document.getElementById('code').textContent),{...${settings},...JSON.parse(document.getElementById('settings').textContent)});\n})();</script>`);
}
