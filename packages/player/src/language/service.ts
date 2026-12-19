import type TS from 'typescript';
import type { PlayerTypes } from '../../player-plugin';
import type { Compiler } from '../compile/scope';
import { globalReferences } from '../compile/scope';
import { frameImports, moduleExports, moduleKey, type ScriptPlace, type ScriptProblem } from '../compile/scripts';
import { timelinePlace, type ScriptInfo, type TimelineInfo } from './info';

/** The script being edited: a class file, or a frame (from 0) of a timeline. */
export type ScriptTarget = { kind: 'file'; path: string } | { kind: 'frame'; timeline: string; frame: number } | { kind: 'scratch' };
type At = { target: ScriptTarget; source: string; offset: number };
export type LanguageRequest =
  | { kind: 'project'; info: ScriptInfo }
  | ({ kind: 'complete' } & At) | ({ kind: 'hover' } & At) | ({ kind: 'signature' } & At) | ({ kind: 'definition' } & At)
  | ({ kind: 'details'; name: string } & At)
  | { kind: 'diagnostics'; target: ScriptTarget; source: string }
  | { kind: 'check' };
/** `from` is where the text it replaces starts, when that is not the start of the word. */
export interface Completion { name: string; kind: string; sort: string; from?: number }
export interface LanguageProblem { start: number; end: number; message: string; code: number; severity: 'error' | 'warning' }
export type LanguageReply =
  | { kind: 'project' }
  | { kind: 'complete'; items: Completion[] }
  | { kind: 'hover'; code: string; text: string }
  | { kind: 'details'; code: string; text: string }
  | { kind: 'signature'; signatures: { label: string; text: string; parameters: { label: string; text: string }[] }[]; active: number; parameter: number }
  | { kind: 'definition'; place?: ScriptPlace; line?: number; column?: number }
  | { kind: 'diagnostics'; problems: LanguageProblem[] }
  | { kind: 'check'; problems: ScriptProblem[] };

const TIMELINE = '/timeline.ts';
const identifier = /^[A-Za-z_$][\w$]*$/;
/** Problems that only come from showing all frames of a timeline as one program. */
const FRAME_NOISE = new Set([2451, 2393, 2403, 2300, 2448, 2454, 7027, 1108]);

/**
 * Completion, help and type checking for scripts. Works on the project's scripts in memory:
 * nothing is read from disk and nothing runs.
 */
export function createLanguageService(ts: Compiler, types: PlayerTypes) {
  const fixed = new Map(Object.entries(types).map(([path, text]) => [path, ts.ScriptSnapshot.fromString(text)]));
  const files = new Map<string, { text: string; version: number; snapshot: TS.IScriptSnapshot }>();
  let serial = 0, info: ScriptInfo = { timelines: [], files: {}, library: [] };
  const put = (path: string, text: string): void => {
    if (files.get(path)?.text !== text) files.set(path, { text, version: ++serial, snapshot: ts.ScriptSnapshot.fromString(text) });
  };
  const options: TS.CompilerOptions = {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    noLib: true, types: [], skipLibCheck: true, noEmit: true, allowUnreachableCode: true, allowUnusedLabels: true,
    // Forgiving, as ActionScript was: types help where they are written.
    strict: false, noImplicitAny: false, strictNullChecks: false, strictBindCallApply: true, useDefineForClassFields: false, experimentalDecorators: true,
  };
  const exists = (path: string) => files.has(path) || fixed.has(path);
  const service = ts.createLanguageService({
    getCompilationSettings: () => options,
    getScriptFileNames: () => ['/lib.d.ts', '/globals.d.ts', ...files.keys()],
    getScriptVersion: (path) => String(files.get(path)?.version ?? 0),
    getScriptSnapshot: (path) => files.get(path)?.snapshot ?? fixed.get(path),
    getCurrentDirectory: () => '/',
    getDefaultLibFileName: () => '/lib.d.ts',
    fileExists: exists,
    readFile: (path) => files.get(path)?.text ?? types[path],
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => '\n',
    resolveModuleNames: (names, from) => names.map((name) => {
      const at = name === 'splash' ? '/splash/index.d.ts' : name.startsWith('.') ? normal(from.slice(0, from.lastIndexOf('/')) + '/' + name) : name.startsWith('/') ? name : '/scripts/' + name;
      for (const path of [at, at + '.ts', at + '.d.ts', at.replace(/\.js$/, '.ts')]) if (exists(path)) return { resolvedFileName: path, extension: path.endsWith('.d.ts') ? ts.Extension.Dts : ts.Extension.Ts };
      return undefined;
    }),
  });

  // ---- The project as files

  /** Names the API offers, and what every movie clip has. */
  const api = new Set([...types['/globals.d.ts'].matchAll(/^ {2}const ([\w$]+):/gm)].map((m) => m[1]));
  const members = (() => {
    const checker = service.getProgram()!.getTypeChecker(), module = checker.getSymbolAtLocation(service.getProgram()!.getSourceFile('/splash/index.d.ts')!)!;
    const clip = checker.getExportsOfModule(module).find((s) => s.name === 'MovieClip')!;
    const target = clip.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(clip) : clip;
    return checker.getDeclaredTypeOfSymbol(target).getProperties().map((p) => ({ name: p.name, method: !!(p.flags & ts.SymbolFlags.Method) })).filter((p) => identifier.test(p.name));
  })();
  const parse = (path: string, text: string) => ts.createSourceFile(path, text, ts.ScriptTarget.ES2022, true);
  type Module = { key: string; path: string; names: Map<string, string>; classes: Set<string>; implicit?: string; source: TS.SourceFile };
  let modules: Module[] = [], clipTypes = new Map<string, string>();
  /** What project files offer by name, without an import. Names offered twice need one. */
  let offered = new Map<string, Module | null>();

  /** A class file as the checker sees it: names that work without an import get one at the end, so positions stay. */
  function fileText(path: string, text: string): string {
    const source = parse(path, text), own = moduleExports(ts, path, source), key = moduleKey(path), add: string[] = [];
    if (own.implicit) add.push(`export { ${own.implicit} };`);
    const free = new Set([...globalReferences(ts, source)].map((n) => (n as TS.Identifier).text));
    // Types count too: `target: Hero`.
    const visit = (node: TS.Node): void => {
      if (ts.isTypeReferenceNode(node) && ts.isIdentifier(node.typeName)) free.add(node.typeName.text);
      ts.forEachChild(node, visit);
    };
    visit(source);
    const declared = declaredNames(source.statements);
    for (const name of free) {
      const from = offered.get(name);
      if (from && from.key !== key && !api.has(name) && !declared.has(name)) add.push(importOf(name, from));
    }
    if (!add.length && !source.statements.some((s) => ts.isImportDeclaration(s) || ts.isExportDeclaration(s) || ts.isExportAssignment(s) || (ts.canHaveModifiers(s) && ts.getModifiers(s)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)))) add.push('export {};');
    return add.length ? text + '\n;' + add.join('') : text;
  }
  const importOf = (name: string, from: Module) => {
    const as = from.names.get(name)!;
    return as === 'default' ? `import ${name} from '/scripts/${from.key}';` : `import { ${as === name ? name : `${as} as ${name}`} } from '/scripts/${from.key}';`;
  };
  function declaredNames(statements: readonly TS.Statement[]): Map<string, string> {
    const found = new Map<string, string>();
    const bind = (name: TS.BindingName, type = 'any'): void => {
      if (ts.isIdentifier(name)) found.set(name.text, type);
      else for (const e of name.elements) if (ts.isBindingElement(e)) bind(e.name);
    };
    for (const s of statements) {
      if (ts.isVariableStatement(s)) for (const d of s.declarationList.declarations) bind(d.name, plainType(d.initializer));
      else if (ts.isFunctionDeclaration(s) && s.name) found.set(s.name.text, '(...args: any[]) => any');
      else if ((ts.isClassDeclaration(s) || ts.isEnumDeclaration(s) || ts.isInterfaceDeclaration(s) || ts.isTypeAliasDeclaration(s)) && s.name) found.set(s.name.text, 'any');
      else if (ts.isImportDeclaration(s) && s.importClause) {
        if (s.importClause.name) found.set(s.importClause.name.text, 'any');
        const b = s.importClause.namedBindings;
        if (b && ts.isNamespaceImport(b)) found.set(b.name.text, 'any');
        else if (b) for (const e of (b as TS.NamedImports).elements) found.set(e.name.text, 'any');
      }
    }
    return found;
  }
  /** The type of a simple starting value, for use from other timelines. */
  function plainType(value: TS.Expression | undefined): string {
    if (!value) return 'any';
    if (ts.isNumericLiteral(value) || (ts.isPrefixUnaryExpression(value) && ts.isNumericLiteral(value.operand))) return 'number';
    if (ts.isStringLiteralLike(value) || ts.isTemplateExpression(value)) return 'string';
    if (value.kind === ts.SyntaxKind.TrueKeyword || value.kind === ts.SyntaxKind.FalseKeyword) return 'boolean';
    return 'any';
  }

  function setProject(next: ScriptInfo): void {
    info = next;
    modules = Object.entries(info.files).map(([path, text]) => {
      const source = parse(path, text);
      const offers = moduleExports(ts, path, source);
      for (const s of source.statements) if ((ts.isInterfaceDeclaration(s) || ts.isTypeAliasDeclaration(s)) && ts.getModifiers(s)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) offers.names.set(s.name.text, s.name.text);
      return { key: moduleKey(path), path, source, ...offers };
    });
    offered = new Map();
    for (const m of modules) for (const name of m.names.keys()) if (name !== 'default') offered.set(name, offered.has(name) ? null : m);
    const keep = new Set(['/symbols.d.ts']);
    for (const m of modules) {
      const path = '/scripts/' + m.key + '.ts';
      keep.add(path);
      put(path, fileText(m.path, m.source.text));
    }
    for (const path of [...files.keys()]) if (!keep.has(path)) files.delete(path);
    // Every timeline is a type of its own, with its named instances and the variables of its scripts.
    clipTypes = new Map();
    const lines = [`import type { TextField, MovieClip, Button, Bitmap, BitmapData } from 'splash';`], augment: string[] = [];
    const type = (shows: string) => (shows === 'text' ? 'TextField' : clipTypes.get(shows) ?? 'MovieClip');
    info.timelines.forEach((t, i) => {
      const linked = classModule(t.cls);
      if (linked) lines.push(linked[1] === 'default' ? `import T${i} from '/scripts/${linked[0].key}';` : `import { ${linked[1]} as T${i} } from '/scripts/${linked[0].key}';`);
      clipTypes.set(t.id, linked ? `T${i}` : `Timeline${i}`);
    });
    info.timelines.forEach((t, i) => {
      const own = new Map(t.instances.filter(([name]) => identifier.test(name)).map(([name, shows]) => [name, type(shows)]));
      for (const s of t.scripts) for (const [name, kind] of declaredNames(parse('frame.ts', s.source).statements)) if (!own.has(name)) own.set(name, kind);
      for (const m of members) own.delete(m.name);
      const linked = classModule(t.cls);
      if (!linked) {
        lines.push(`export interface Timeline${i} extends ${t.button ? 'Button' : 'MovieClip'} {`, ...[...own].map(([n, k]) => `  ${n}: ${k};`), '  [name: string]: any;', '}');
        return;
      }
      // Instances of a linked symbol belong to its class, unless the class declares them itself.
      const [module, name] = linked, node = module.source.statements.find((s): s is TS.ClassDeclaration => ts.isClassDeclaration(s) && s.name?.text === name);
      for (const member of node?.members ?? []) if (member.name && 'text' in member.name) own.delete(member.name.text as string);
      if (node && own.size) augment.push(`declare module '/scripts/${module.key}' {`, `  interface ${name} {`, ...[...own].map(([n, k]) => `    ${n}: ${k};`), '  }', '}');
    });
    lines.push('declare global {', '  interface LibraryItems {',
      ...info.library.map(([name, kind, id]) => `    ${JSON.stringify(name)}: ${kind === 'symbol' ? type(id) : kind === 'bitmap' ? 'Bitmap' : 'never'};`), '  }', '}');
    put('/symbols.d.ts', [...lines, ...augment, ''].join('\n'));
  }
  function classModule(cls: string | undefined): [Module, string] | undefined {
    if (!cls) return undefined;
    const key = moduleKey(cls.replace(/\./g, '/')), last = key.split('/').at(-1)!;
    const m = modules.find((x) => x.key === key && x.classes.has(last)) ?? modules.find((x) => x.classes.has(last));
    return m && [m, m.names.get(last)!];
  }

  // ---- One timeline as a program

  type View = { path: string; start: number; end: number; parts: { start: number; end: number; script: number }[]; head: number; /** What the project itself named: suggested first. */ own: Set<string> };
  /**
   * Frames are functions inside each other, so that later frames see the variables of earlier ones
   * as they are at any time, not as the line before left them.
   */
  function timelineView(t: TimelineInfo | undefined, frame: number, source: string): View {
    const scripts = (t?.scripts ?? []).filter((s) => s.frame !== frame).concat({ frame, source }).sort((a, b) => a.frame - b.frame);
    const imports: string[] = [], imported = new Set<string>();
    const cut = scripts.map((s) => {
      const { source: text, imports: found } = frameImports(ts, s.source);
      for (const { local, from, name } of found) {
        if (imported.has(local)) continue;
        imported.add(local);
        const path = from === 'splash' ? from : '/scripts/' + moduleKey(normal('/' + from).slice(1));
        imports.push(name === '*' ? `import * as ${local} from '${path}';` : name === 'default' ? `import ${local} from '${path}';` : `import { ${name} as ${local} } from '${path}';`);
      }
      return text;
    });
    const parsed = cut.map((text, i) => parse('frame.ts', scripts[i].frame === frame ? '' : text) as TS.SourceFile & { parseDiagnostics?: unknown[] });
    const own = cut.map((text) => declaredNames(parse('frame.ts', text).statements));
    const taken = new Set([...imported, ...own.flatMap((m) => [...m.keys()])]);
    const clip = (t && clipTypes.get(t.id)) ?? 'MovieClip';
    let text = `import type { MovieClip } from 'splash';\n` + (clip !== 'MovieClip' && t ? `import type * as $symbols from '/symbols';\n` : '');
    const linked = classModule(t?.cls);
    const self = linked ? `$Class` : clip === 'MovieClip' ? clip : `$symbols.${clip}`;
    if (linked) text += (linked[1] === 'default' ? `import type $Class from '/scripts/${linked[0].key}';` : `import type { ${linked[1]} as $Class } from '/scripts/${linked[0].key}';`) + '\n';
    const instances = new Set((t?.instances ?? []).map(([name]) => name).filter((n) => identifier.test(n) && !taken.has(n)));
    for (const [name, from] of offered) if (from && !api.has(name) && !taken.has(name) && !instances.has(name)) text += importOf(name, from) + '\n';
    text += imports.join('\n') + '\nfunction $timeline(this: $Clip) {\n';
    text = text.replace('function $timeline', `type $Clip = ${self};\nfunction $timeline`);
    for (const { name, method } of members)
      if (!api.has(name) && !taken.has(name) && !instances.has(name) && !offered.get(name) && name !== 'constructor') text += `${method ? 'const' : 'let'} ${name}: $Clip["${name}"]${method ? ' = null!' : ''};\n`;
    for (const name of instances) text += `let ${name}: $Clip["${name}"];\n`;
    // Earlier frames can use what later ones declare.
    const late = new Set(own.slice(1).flatMap((m) => [...m.keys()]));
    for (const name of late) text += `let ${name}: any;\n`;
    const head = text.length, parts: View['parts'] = [];
    let at = { start: 0, end: 0 }, depth = 0;
    cut.forEach((body, i) => {
      const mine = scripts[i].frame === frame;
      // A frame that can't be read would spoil the ones after it.
      if (!mine && parsed[i].parseDiagnostics?.length) body = '';
      text += `async function $frame${i}(this: $Clip) {\n`;
      depth++;
      const part = { start: text.length, end: text.length + body.length };
      parts.push({ ...part, script: scripts[i].frame });
      if (mine) at = part;
      text += body + '\n;';
    });
    text += '}\n'.repeat(depth + 1) + 'export {};\n';
    put(TIMELINE, text);
    return { path: TIMELINE, ...at, parts, head, own: new Set([...instances, ...taken]) };
  }
  let draft = '';
  function view(target: ScriptTarget, source: string): View {
    const path = target.kind === 'file' ? '/scripts/' + moduleKey(target.path) + '.ts' : '';
    if (draft && draft !== path) {
      // What was typed in another file only counts there, until the project says otherwise.
      const saved = modules.find((m) => '/scripts/' + m.key + '.ts' === draft);
      if (saved) put(draft, fileText(saved.path, saved.source.text));
      else files.delete(draft);
    }
    draft = path;
    if (target.kind === 'file') {
      put(path, fileText(target.path, source));
      return { path, start: 0, end: source.length, parts: [], head: 0, own: new Set(declaredNames(parse(path, source).statements).keys()) };
    }
    return target.kind === 'scratch' ? timelineView(info.timelines[0], -1, source) : timelineView(info.timelines.find((t) => t.id === target.timeline), target.frame, source);
  }
  const flat = (text: string | TS.DiagnosticMessageChain): string => ts.flattenDiagnosticMessageText(text, '\n').replace(/"?\/?timeline"?\)?\./g, '').replace(/\$symbols\./g, '').replace(/import\("\/(?:scripts|splash)\/[^"]*"\)\./g, '').replace(/\$?Timeline\d+|\$Clip/g, (name) => {
    const t = info.timelines[+name.replace(/\D/g, '')];
    return name.endsWith('Clip') || !t ? 'MovieClip' : t.name;
  });
  /** Scripts for the previous script preview used other names. */
  const older = (d: TS.Diagnostic): string => {
    const name = [2304, 2552].includes(d.code) && d.file?.text.slice(d.start!, d.start! + d.length!);
    return name === 'timeline' ? '\nCall stop(), play() and gotoAndPlay(2) directly. Frame numbers start at 1.'
      : name === 'state' ? '\nUse variables, such as "let score = 0;". Later frames can use them too.'
      : name === 'input' ? '\nUse Input, Keyboard, Mouse or Gamepads.' : '';
  };
  function problems(v: View): LanguageProblem[] {
    const found = [...service.getSyntacticDiagnostics(v.path), ...service.getSemanticDiagnostics(v.path)];
    return found.filter((d) => d.start !== undefined && d.start >= v.start && d.start <= v.end && !(v.path === TIMELINE && FRAME_NOISE.has(d.code)))
      .slice(0, 100).map((d) => ({ start: d.start! - v.start, end: Math.min(d.start! + (d.length ?? 1), v.end) - v.start, message: flat(d.messageText) + older(d), code: d.code,
        severity: d.category === ts.DiagnosticCategory.Error ? 'error' as const : 'warning' as const }));
  }
  const words = (parts: TS.SymbolDisplayPart[] | undefined) => ts.displayPartsToString(parts);
  const linesOf = (text: string, offset: number) => {
    const at = ts.getLineAndCharacterOfPosition(ts.createSourceFile('text.ts', text, ts.ScriptTarget.ES2022), offset);
    return { line: at.line + 1, column: at.character + 1 };
  };
  /** Text of the documentation, with its tags. */
  const manual = (parts: TS.SymbolDisplayPart[] | undefined, tags?: TS.JSDocTagInfo[]) =>
    [words(parts), ...(tags ?? []).map((t) => `*@${t.name}* ${words(t.text)}`)].filter(Boolean).join('\n\n');

  setProject(info);
  return {
    request(input: LanguageRequest): LanguageReply {
      if (input.kind === 'project') {
        setProject(input.info);
        return { kind: 'project' };
      }
      if (input.kind === 'check') {
        const out: ScriptProblem[] = [];
        const take = (v: View, source: string, place: ScriptPlace) => {
          for (const p of problems(v)) out.push({ place, ...linesOf(source, p.start), message: p.message, severity: p.severity });
        };
        for (const t of info.timelines) for (const s of t.scripts) if (s.source.trim()) take(view({ kind: 'frame', timeline: t.id, frame: s.frame }, s.source), s.source, timelinePlace(t, s));
        for (const m of modules) take(view({ kind: 'file', path: m.path }, m.source.text), m.source.text, { kind: 'file', path: m.path });
        return { kind: 'check', problems: out };
      }
      const v = view(input.target, input.source);
      if (input.kind === 'diagnostics') return { kind: 'diagnostics', problems: problems(v) };
      const at = v.start + Math.max(0, Math.min(input.offset, input.source.length));
      if (input.kind === 'complete') {
        const result = service.getCompletionsAtPosition(v.path, at, { includeCompletionsForModuleExports: false });
        const typed = /[\w$]*$/.exec(input.source.slice(0, input.offset))![0], word = typed.toLowerCase();
        const items = (result?.entries ?? []).filter((e) => !/^(\$|__)/.test(e.name) && !e.name.startsWith('_') && (!word || like(e.name, word)));
        const rank = (e: TS.CompletionEntry) => (e.name.startsWith(typed) ? (v.own.has(e.name) ? '00' : '01') : e.name.toLowerCase().startsWith(word) ? '1' : '2') + e.sortText;
        return { kind: 'complete', items: items.map((e) => ({ name: e.name, kind: e.kind, sort: rank(e), ...(e.replacementSpan ? { from: e.replacementSpan.start - v.start } : {}) }))
          .sort((a, b) => (a.sort < b.sort ? -1 : a.sort > b.sort ? 1 : a.name < b.name ? -1 : 1)).slice(0, 400) };
      }
      if (input.kind === 'details') {
        const d = service.getCompletionEntryDetails(v.path, at, input.name, undefined, undefined, undefined, undefined);
        const help = origin(v, d?.name ?? '');
        return { kind: 'details', code: flat(help?.code ?? words(d?.displayParts)).slice(0, 3000), text: (help?.text || manual(d?.documentation, d?.tags)).slice(0, 4000) };
      }
      if (input.kind === 'hover') {
        const q = service.getQuickInfoAtPosition(v.path, at);
        const defined = service.getDefinitionAtPosition(v.path, at)?.[0];
        const help = defined && inHead(v, defined) ? origin(v, defined.name) : undefined;
        return { kind: 'hover', code: flat(help?.code ?? words(q?.displayParts)).slice(0, 3000), text: (help?.text || manual(q?.documentation, q?.tags)).slice(0, 4000) };
      }
      if (input.kind === 'signature') {
        const s = service.getSignatureHelpItems(v.path, at, undefined);
        return { kind: 'signature', active: s?.selectedItemIndex ?? 0, parameter: s?.argumentIndex ?? 0, signatures: (s?.items ?? []).slice(0, 10).map((i) => ({
          label: flat(words(i.prefixDisplayParts) + i.parameters.map((p) => words(p.displayParts)).join(words(i.separatorDisplayParts)) + words(i.suffixDisplayParts)),
          text: manual(i.documentation, i.tags.filter((t) => t.name !== 'param')), parameters: i.parameters.map((p) => ({ label: words(p.displayParts), text: words(p.documentation) })),
        })) };
      }
      const found = service.getDefinitionAtPosition(v.path, at)?.[0];
      return { kind: 'definition', ...(found ? placeOf(v, input.target, found) : {}) };
    },
    dispose: () => service.dispose(),
  };

  function inHead(v: View, d: TS.DefinitionInfo): boolean {
    return v.path === TIMELINE && d.fileName === TIMELINE && d.textSpan.start < v.head;
  }
  /** Help for a name every timeline has: from the movie clip member it stands for. */
  function origin(v: View, name: string): { code: string; text: string } | undefined {
    if (v.path !== TIMELINE || !identifier.test(name)) return undefined;
    const at = files.get(TIMELINE)!.text.indexOf(`$Clip["${name}"]`);
    if (at < 0 || at > v.head) return undefined;
    const q = service.getQuickInfoAtPosition(TIMELINE, at + 7);
    return q && { code: words(q.displayParts), text: manual(q.documentation, q.tags) };
  }
  function placeOf(v: View, target: ScriptTarget, d: TS.DefinitionInfo): { place?: ScriptPlace; line?: number; column?: number } {
    const file = files.get(d.fileName);
    if (!file) return {};
    if (d.fileName !== TIMELINE) {
      const m = modules.find((x) => '/scripts/' + x.key + '.ts' === d.fileName);
      return m ? { place: { kind: 'file', path: m.path }, ...linesOf(file.text, d.textSpan.start) } : {};
    }
    const part = v.parts.find((p) => d.textSpan.start >= p.start && d.textSpan.start <= p.end);
    const t = target.kind === 'frame' ? info.timelines.find((x) => x.id === target.timeline) : undefined;
    return part && t ? { place: timelinePlace(t, { frame: part.script }), ...linesOf(file.text.slice(part.start), d.textSpan.start - part.start) } : {};
  }
}
/** Letters in order, as in 'gap' for gotoAndPlay. */
function like(name: string, word: string): boolean {
  const low = name.toLowerCase();
  if (low.includes(word)) return true;
  if (low[0] !== word[0]) return false;
  let i = 0;
  for (const c of low) if (c === word[i]) i++;
  return i === word.length;
}
function normal(path: string): string {
  const out: string[] = [];
  for (const part of path.split('/')) {
    if (part === '..') out.pop();
    else if (part && part !== '.') out.push(part);
  }
  return '/' + out.join('/');
}
