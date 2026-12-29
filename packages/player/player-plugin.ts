import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, parseAst, transformWithEsbuild, type Plugin } from 'vite';
import type TS from 'typescript';

/** One part of the player, ready to be joined with others into a page. */
export interface PlayerModule {
  name: string;
  deps: string[];
  code: string;
}
export interface PlayerParts {
  /** In the order they run. */
  modules: PlayerModule[];
  /** Which module each export of 'splash' comes from. */
  exports: Record<string, string>;
  /** Public names every movie clip has. */
  members: string[];
  /** The test window as a script that declares `openTestWindow`. */
  testWindow: string;
}
/** Declarations for the script editor, by path. 'splash' is /splash/index.d.ts. */
export type PlayerTypes = Record<string, string>;

const runtime = fileURLToPath(new URL('./src/runtime/', import.meta.url));
const repository = resolve(runtime, '../../../..');
const slashes = (path: string) => path.replace(/\\/g, '/');
const load = createRequire(import.meta.url);
const ts = load('typescript') as typeof TS;
const sources = () => readdirSync(runtime).filter((f) => f.endsWith('.ts')).map((f) => f.slice(0, -3));

/** Build every runtime module on its own, minified, with its private names shortened. */
export async function bundlePlayerParts(): Promise<PlayerParts> {
  const output = await build({
    configFile: false, logLevel: 'error', root: repository,
    plugins: [{
      name: 'player-without-editor-blur',
      enforce: 'pre',
      // Blur runs on the GPU here; the painter's own blur is never reached.
      resolveId: (source) => (/\/box-blur$/.test(source) ? '\0no-blur' : undefined),
      load: (id) => (id === '\0no-blur' ? 'export const paintBoxBlur = () => {};' : undefined),
    }],
    build: {
      write: false, minify: false, target: 'es2022', modulePreload: false,
      rollupOptions: {
        input: Object.fromEntries(sources().filter((f) => f !== 'index').map((f) => [f, join(runtime, f + '.ts')])),
        preserveEntrySignatures: 'strict',
        output: { format: 'es', preserveModules: true, entryFileNames: '[name].js', chunkFileNames: '[name].js' },
      },
    },
  });
  const result = Array.isArray(output) ? output[0] : output;
  if (!('output' in result)) throw Error('Could not build the player.');
  const chunks = new Map(result.output.flatMap((c) => (c.type === 'chunk' ? [[c.fileName, c] as const] : [])));
  const names = new Map<string, string>(), taken = new Set<string>();
  for (const [file, chunk] of chunks) {
    let name = basename(file, '.js').replace(/[^\w]/g, '_');
    if (chunk.facadeModuleId && !slashes(chunk.facadeModuleId).startsWith(slashes(runtime))) name = 'shared_' + name;
    while (taken.has(name)) name += '_';
    taken.add(name);
    names.set(file, name);
  }
  // Private names get the same short form everywhere. `$` keeps them apart from names in scripts.
  const found = new Map<string, number>();
  for (const chunk of chunks.values()) for (const [name] of chunk.code.matchAll(/(?<![\w$])_[a-zA-Z]\w*/g)) found.set(name, (found.get(name) ?? 0) + 1);
  const mangleCache = Object.fromEntries([...found].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([name], i) => [name, '$' + i.toString(36)]));
  const modules: PlayerModule[] = [], done = new Set<string>(), open = new Set<string>();
  const visit = async (file: string): Promise<void> => {
    if (done.has(file)) return;
    if (open.has(file)) throw Error(`The player modules ${[...open].map((f) => names.get(f)).join(', ')} import each other.`);
    open.add(file);
    const chunk = chunks.get(file)!, name = names.get(file)!;
    for (const dep of chunk.imports) await visit(dep);
    open.delete(file);
    done.add(file);
    const wrapped = wrap(chunk.code, (from) => names.get(slashes(join(dirname(file), from)))!, name);
    const { code } = await transformWithEsbuild(wrapped, name + '.js', {
      minify: true, target: 'es2022', legalComments: 'none', format: undefined, mangleProps: /^_[a-zA-Z]/, mangleQuoted: true, mangleCache, sourcemap: false, charset: 'utf8',
    });
    if (/<\/script|<!--/i.test(code)) throw Error('The player cannot be embedded in a page.');
    modules.push({ name, deps: chunk.imports.map((f) => names.get(f)!), code: code.trim() });
  };
  for (const file of [...chunks.keys()].sort()) await visit(file);
  return { modules, ...playerSurface(), testWindow: await bundleTestWindow() };
}
async function bundleTestWindow(): Promise<string> {
  const output = await build({
    configFile: false, logLevel: 'error', root: repository,
    build: { write: false, minify: 'esbuild', target: 'es2022', modulePreload: false, lib: { entry: join(runtime, '../test/window.ts'), formats: ['iife'], name: 'splashTest' } },
  });
  const [result] = Array.isArray(output) ? output : [output];
  if (!('output' in result)) throw Error('Could not build the test window.');
  const code = `${result.output[0].code.trim()}\nconst { openTestWindow } = splashTest;`;
  if (/<\/script|<!--/i.test(code)) throw Error('The test window cannot be embedded in a page.');
  return code;
}
/** An ES module as `const $name=(()=>{…return{exports}})();`. */
function wrap(code: string, moduleName: (from: string) => string, name: string): string {
  type Node = { type: string; start: number; end: number; source?: { value: string } | null; declaration?: unknown;
    specifiers: { type: string; imported?: { name: string }; local: { name: string }; exported?: { name: string } }[] };
  let out = '', at = 0, exported = '';
  const pair = (outer: string, local: string) => (outer === local ? local : `${outer}: ${local}`);
  for (const node of parseAst(code).body as unknown as Node[]) {
    if (node.type === 'ImportDeclaration') {
      const from = '$' + moduleName(node.source!.value);
      const names = node.specifiers.filter((s) => s.type !== 'ImportNamespaceSpecifier').map((s) => pair(s.imported?.name ?? 'default', s.local.name));
      const whole = node.specifiers.find((s) => s.type === 'ImportNamespaceSpecifier');
      out += code.slice(at, node.start) + (whole ? `const ${whole.local.name} = ${from};` : names.length ? `const { ${names.join(', ')} } = ${from};` : '');
      at = node.end;
    } else if (node.type === 'ExportNamedDeclaration' && !node.source && !node.declaration) {
      exported += node.specifiers.map((s) => pair(s.exported!.name, s.local.name)).join(', ');
      out += code.slice(at, node.start);
      at = node.end;
    } else if (node.type.startsWith('Export')) throw Error('Unexpected export in a player module.');
  }
  return `const $${name} = (() => {\n${out + code.slice(at)}\nreturn { ${exported} };\n})();`;
}

const settings: TS.CompilerOptions = {
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
  strict: true, skipLibCheck: true, declaration: true, emitDeclarationOnly: true, stripInternal: true, types: [],
  lib: ['lib.es2022.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'], removeComments: false, newLine: ts.NewLineKind.LineFeed,
};
function indexProgram() {
  const index = join(runtime, 'index.ts'), program = ts.createProgram([index], settings), checker = program.getTypeChecker();
  const file = program.getSourceFile(index)!;
  return { program, checker, exports: checker.getExportsOfModule(checker.getSymbolAtLocation(file)!) };
}
const hidden = (symbol: TS.Symbol) => symbol.name.startsWith('_') || symbol.getJsDocTags().some((t) => t.name === 'internal') ||
  !!symbol.declarations?.some((d) => ts.getCombinedModifierFlags(d) & (ts.ModifierFlags.Private | ts.ModifierFlags.Protected));
function playerSurface(): Pick<PlayerParts, 'exports' | 'members'> {
  const { checker, exports } = indexProgram(), from: Record<string, string> = {};
  let members: string[] = [];
  for (const symbol of exports) {
    const target = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
    if (!(target.flags & ts.SymbolFlags.Value)) continue;
    from[symbol.name] = basename(target.declarations![0].getSourceFile().fileName, '.ts');
    if (symbol.name === 'MovieClip') members = checker.getDeclaredTypeOfSymbol(target).getProperties().filter((p) => !hidden(p)).map((p) => p.name);
  }
  return { exports: from, members };
}

/** The player's API as declarations, with every export also available without an import. */
export function buildPlayerTypes(): PlayerTypes {
  const { program, checker, exports } = indexProgram(), emitted = new Map<string, string>();
  program.emit(undefined, (path, text) => emitted.set(slashes(path), text), undefined, true);
  const types: PlayerTypes = {}, queue = [slashes(join(runtime, 'index.d.ts'))];
  for (const file of queue) {
    const text = emitted.get(file), name = '/splash/' + basename(file);
    if (text === undefined || types[name]) continue;
    types[name] = text.replace(/(from |import\()(['"])(\.[^'"]+)\2/g, (_all, before: string, quote: string, target: string) => {
      queue.push(slashes(resolve(dirname(file), target)) + '.d.ts');
      return before + quote + './' + basename(target) + quote;
    }).replace(/^\s*(private|protected) .*;\n/gm, '');
  }
  const lines: string[] = [];
  for (const symbol of exports) {
    const target = symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol, { name } = symbol;
    if (target.flags & ts.SymbolFlags.Value) lines.push(`  const ${name}: typeof S.${name};`);
    if (target.flags & ts.SymbolFlags.Type) {
      const params = (target.declarations ?? []).flatMap((d) => ('typeParameters' in d && d.typeParameters ? [...(d.typeParameters as TS.NodeArray<TS.TypeParameterDeclaration>)] : []));
      const own = [...new Map(params.map((p) => [p.name.text, p])).values()];
      // Constraints name things of the module: they are global here too.
      const left = own.length ? `<${own.map((p) => p.getText()).join(', ')}>` : '', right = own.length ? `<${own.map((p) => p.name.text).join(', ')}>` : '';
      lines.push(`  type ${name}${left} = S.${name}${right};`);
    }
  }
  types['/globals.d.ts'] = ["import * as S from 'splash';", 'declare global {', ...lines,
    '  const console: { log(...values: unknown[]): void; warn(...values: unknown[]): void; error(...values: unknown[]): void };', '}', ''].join('\n');
  types['/lib.d.ts'] = standardLibrary();
  return types;
}
/** The language without browser APIs, in one file. */
function standardLibrary(): string {
  const folder = dirname(load.resolve('typescript')), seen = new Set<string>(), out: string[] = [];
  const add = (name: string) => {
    if (seen.has(name)) return;
    seen.add(name);
    const text = readFileSync(join(folder, `lib.${name}.d.ts`), 'utf8').replace(/\r\n/g, '\n');
    for (const [, lib] of text.matchAll(/^\/\/\/ <reference lib="([^"]+)" \/>/gm)) add(lib);
    out.push(text.replace(/^\/\/\/ <reference .*$/gm, '').replace(/^\/\*![\s\S]*?\*\/\n/, ''));
  };
  add('es2022');
  return out.join('\n');
}

const ids = ['virtual:splash-player', 'virtual:splash-player-types'];
/** Offers the player to the editor: its parts for publishing, and its declarations for the script editor. */
export function splashPlayer(): Plugin {
  const made = new Map<string, Promise<unknown>>();
  return {
    name: 'splash-player',
    resolveId: (source) => (ids.includes(source) ? '\0' + source : undefined),
    async load(id) {
      const name = id.slice(1);
      if (id[0] !== '\0' || !ids.includes(name)) return;
      let value = made.get(name);
      if (!value) {
        value = name === ids[0] ? bundlePlayerParts() : Promise.resolve().then(buildPlayerTypes);
        made.set(name, value);
        value.catch(() => made.delete(name));
      }
      return `export default JSON.parse(${JSON.stringify(JSON.stringify(await value))});`;
    },
    configureServer(server) {
      const changed = (file: string) => {
        if (!/\/packages\/(player|stage|geometry)\//.test(slashes(file))) return;
        made.clear();
        for (const id of ids) {
          const module = server.moduleGraph.getModuleById('\0' + id);
          if (module) server.moduleGraph.invalidateModule(module);
        }
      };
      for (const event of ['change', 'add', 'unlink'] as const) server.watcher.on(event, changed);
    },
  };
}
