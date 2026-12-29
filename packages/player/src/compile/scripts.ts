import type TS from 'typescript';
import type { SymbolInfo, TimelineScript } from './movie';
import { globalReferences, isTopLevelAwait, type Compiler } from './scope';

/** Where a piece of code was written. Frames count from 1, as on the timeline. */
export type ScriptPlace =
  | { kind: 'file'; path: string }
  | { kind: 'frame'; symbol: string; symbolName: string; scene: boolean; frame: number; layerId?: string };
export interface ScriptProblem {
  place: ScriptPlace;
  line: number;
  column: number;
  message: string;
  severity: 'error' | 'warning';
}
/** One generated piece of the program and how to get back to the source. */
export interface SourceMapping {
  /** First line of the piece in the program, from 0. */
  line: number;
  lines: number;
  /** The "mappings" text of a source map. */
  mappings: string;
  /** Source lines of the piece: from each line on, the code of one script. */
  parts: { line: number; place: ScriptPlace }[];
}
export interface ScriptInput {
  symbols: readonly SymbolInfo[];
  /** Symbol number of each scene. */
  scenes: readonly number[];
  /** Class files by path below scripts/, such as 'Hero.ts'. */
  files: Readonly<Record<string, string>>;
  /** Names that 'splash' exports. */
  exports: readonly string[];
  /** Names every movie clip has. */
  members: readonly string[];
  /** For the test window: stop endless loops. */
  test?: boolean;
  breakpoints?: readonly Breakpoint[];
}
/** A line to stop at. Lines count from 1. */
export interface Breakpoint {
  place: ScriptPlace;
  line: number;
}
export interface CompiledScripts {
  /**
   * A function body that gets `$s` (everything from 'splash'), and in a test `$l` (called in every
   * loop) and `$b` (called at breakpoints). It returns the movie's code for the player.
   */
  code: string;
  /** Names used from 'splash', and every property name used: what must be published. */
  uses: Set<string>;
  members: Set<string>;
  problems: ScriptProblem[];
  mappings: SourceMapping[];
  /** Breakpoints by the number `$b` is called with, on the lines where they really stop. */
  breakpoints: Breakpoint[];
}

type Export = { file: string; name: string };
/** `scripts/a/Hero.ts` and `./Hero` as the same key. */
export const moduleKey = (path: string) => path.replace(/\\/g, '/').replace(/^scripts\//, '').replace(/\.(ts|js)$/, '');
export function resolveModule(from: string, target: string): string {
  const parts = from.split('/').slice(0, -1);
  for (const part of target.split('/')) {
    if (part === '..') parts.pop();
    else if (part && part !== '.') parts.push(part);
  }
  return moduleKey(parts.join('/'));
}
const hasExport = (ts: Compiler, node: TS.Node) => ts.canHaveModifiers(node) && !!ts.getModifiers(node)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
const isDefault = (ts: Compiler, node: TS.Node) => ts.canHaveModifiers(node) && !!ts.getModifiers(node)?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword);

/** Values a class file offers: exported ones, and a class named like the file. */
export function moduleExports(ts: Compiler, path: string, file: TS.SourceFile): { names: Map<string, string>; classes: Set<string>; implicit?: string } {
  const names = new Map<string, string>(), classes = new Set<string>(), own = moduleKey(path).split('/').at(-1)!;
  let implicit: string | undefined;
  for (const s of file.statements) {
    if (ts.isClassDeclaration(s) || ts.isFunctionDeclaration(s) || ts.isEnumDeclaration(s)) {
      const name = s.name?.text ?? own;
      if (hasExport(ts, s)) names.set(name, isDefault(ts, s) ? 'default' : name);
      else if (ts.isClassDeclaration(s) && name === own) {
        names.set(name, name);
        implicit = name;
      }
      if (ts.isClassDeclaration(s) && names.has(name)) classes.add(name);
    } else if (ts.isVariableStatement(s) && hasExport(ts, s)) {
      for (const d of s.declarationList.declarations) if (ts.isIdentifier(d.name)) names.set(d.name.text, d.name.text);
    } else if (ts.isExportDeclaration(s) && s.exportClause && ts.isNamedExports(s.exportClause) && !s.isTypeOnly)
      for (const e of s.exportClause.elements) names.set(e.name.text, e.name.text);
    else if (ts.isExportAssignment(s) && ts.isIdentifier(s.expression)) names.set(s.expression.text, 'default');
  }
  // `class Hero {} export { Hero }` and `export default Hero` offer classes too.
  for (const s of file.statements) if (ts.isClassDeclaration(s) && s.name && names.has(s.name.text)) classes.add(s.name.text);
  return { names, classes, implicit };
}
/** Blank out import lines of a frame script, keeping every position, and say what they bring in. */
export function frameImports(ts: Compiler, source: string): { source: string; imports: { local: string; from: string; name: string }[] } {
  if (!/\bimport\b/.test(source)) return { source, imports: [] };
  const file = ts.createSourceFile('frame.ts', source, ts.ScriptTarget.ES2022, true), imports: { local: string; from: string; name: string }[] = [];
  let text = source;
  for (const s of file.statements) {
    if (!ts.isImportDeclaration(s) || !ts.isStringLiteral(s.moduleSpecifier)) continue;
    const from = s.moduleSpecifier.text, clause = s.importClause;
    if (clause?.name) imports.push({ local: clause.name.text, from, name: 'default' });
    if (clause?.namedBindings) {
      if (ts.isNamespaceImport(clause.namedBindings)) imports.push({ local: clause.namedBindings.name.text, from, name: '*' });
      else for (const e of clause.namedBindings.elements) imports.push({ local: e.name.text, from, name: (e.propertyName ?? e.name).text });
    }
    const start = s.getStart(file);
    text = text.slice(0, start) + text.slice(start, s.end).replace(/[^\r\n]/g, ' ') + text.slice(s.end);
  }
  return { source: text, imports };
}
const lineCount = (text: string) => text.split('\n').length;

/** Every string and name in the scripts, to find library items they mention. */
export function scriptMentions(ts: Compiler, scripts: Iterable<string>): Set<string> {
  const found = new Set<string>();
  for (const source of scripts) {
    const file = ts.createSourceFile('script.ts', source, ts.ScriptTarget.ES2022);
    const visit = (node: TS.Node): void => {
      if (ts.isStringLiteralLike(node) || ts.isIdentifier(node)) found.add(node.text);
      ts.forEachChild(node, visit);
    };
    visit(file);
  }
  return found;
}

export function compileScripts(ts: Compiler, input: ScriptInput): CompiledScripts {
  const f = ts.factory, exported = new Set(input.exports), members = new Set(input.members);
  const uses = new Set<string>(), used = new Set<string>(), problems: ScriptProblem[] = [], mappings: SourceMapping[] = [];
  const breakpoints: Breakpoint[] = [];
  const files = new Map(Object.entries(input.files).map(([path, source]) => [moduleKey(path), { path, source }]));
  const parsed = new Map([...files].map(([key, { path, source }]) => {
    const file = ts.createSourceFile(path, source, ts.ScriptTarget.ES2022, true);
    return [key, { file, ...moduleExports(ts, path, file) }] as const;
  }));
  /** What project files offer by name. Names offered twice need an import. */
  const offered = new Map<string, Export | null>();
  for (const [key, module] of parsed) for (const [name, as] of module.names) offered.set(name, offered.has(name) ? null : { file: key, name: as });
  const needed = new Set<string>(), loaded = new Set<string>();
  const need = (key: string) => {
    if (!loaded.has(key)) needed.add(key);
  };

  const lines: string[] = [];
  let at = 0;
  const write = (text: string) => {
    lines.push(text);
    at += lineCount(text);
  };
  const problem = (place: ScriptPlace, line: number, column: number, message: string, severity: ScriptProblem['severity'] = 'error') =>
    problems.push({ place, line, column, message, severity });

  const access = (object: string, name: string) => f.createPropertyAccessExpression(f.createIdentifier(object), name);
  const load = (key: string) => {
    need(key);
    return f.createCallExpression(f.createIdentifier('$r'), undefined, [f.createStringLiteral(key)]);
  };
  const fromModule = ({ file, name }: Export) => (name === '*' ? load(file) : f.createPropertyAccessExpression(load(file), name));
  /** What a name that isn't declared in the script means, outside of timelines. */
  function shared(name: string, own?: string): TS.Expression | undefined {
    if (exported.has(name)) {
      uses.add(name);
      return access('$s', name);
    }
    const found = offered.get(name);
    if (found && found.file !== own) return fromModule(found);
    return undefined;
  }
  /** Replace names, guard loops and note what is used. */
  function rewrite(context: TS.TransformationContext, free: Set<TS.Node>, resolve: (name: string) => TS.Expression | undefined, replaceThis: boolean, stops?: Map<TS.Node, number>) {
    const loop = (body: TS.Statement): TS.Statement => {
      const call = f.createExpressionStatement(f.createCallExpression(f.createIdentifier('$l'), undefined, []));
      return ts.isBlock(body) ? f.updateBlock(body, [call, ...body.statements]) : f.createBlock([call, body]);
    };
    const visit = (node: TS.Node): TS.Node => visitWith(node, replaceThis);
    function visitWith(node: TS.Node, self: boolean): TS.Node {
      if (ts.isTypeNode(node) && !ts.isExpressionWithTypeArguments(node)) return node;
      if (ts.isPropertyAccessExpression(node)) used.add(node.name.text);
      else if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)) used.add(node.argumentExpression.text);
      else if (ts.isBindingElement(node)) used.add(((node.propertyName ?? node.name) as TS.Identifier).text ?? '');
      else if (ts.isPropertyAssignment(node) || ts.isMethodDeclaration(node) || ts.isPropertyDeclaration(node)) used.add((node.name as TS.Identifier).text ?? '');
      if (self && node.kind === ts.SyntaxKind.ThisKeyword) return ts.setTextRange(f.createIdentifier('$c'), node);
      // `this` belongs to the class or object inside their methods.
      const inner = self && !ts.isClassLike(node) && !ts.isMethodDeclaration(node) && !ts.isGetAccessor(node) && !ts.isSetAccessor(node);
      if (ts.isShorthandPropertyAssignment(node) && free.has(node.name)) {
        const value = resolve(node.name.text);
        return value ? ts.setTextRange(f.createPropertyAssignment(node.name.text, value), node) : node;
      }
      if (ts.isIdentifier(node) && free.has(node)) {
        const value = resolve(node.text);
        return value ? ts.setTextRange(value, node) : node;
      }
      const next = ts.visitEachChild(node, (child) => visitWith(child, inner), context);
      if (stops?.size && ts.isBlock(node) && node.statements.some((s) => stops.has(s)))
        return f.updateBlock(next as TS.Block, (next as TS.Block).statements.flatMap((s, i) => (stops.has(node.statements[i]) ? [stopAt(stops.get(node.statements[i])!, node.statements[i], inner), s] : [s])));
      if (input.test) {
        if (ts.isWhileStatement(next)) return f.updateWhileStatement(next, next.expression, loop(next.statement));
        if (ts.isDoStatement(next)) return f.updateDoStatement(next, loop(next.statement), next.expression);
        if (ts.isForStatement(next)) return f.updateForStatement(next, next.initializer, next.condition, next.incrementor, loop(next.statement));
      }
      return next;
    }
    return visit;
  }
  /** The call that stops a test at a statement, with a way to read the variables there. */
  function stopAt(id: number, statement: TS.Node, clip: boolean): TS.Statement {
    const names = new Set<string>(), lambda = (value: TS.Expression) => f.createArrowFunction(undefined, undefined, [], undefined, undefined, value);
    const collect = (name: TS.BindingName): void => {
      if (ts.isIdentifier(name)) names.add(name.text);
      else for (const e of name.elements) if (ts.isBindingElement(e)) collect(e.name);
    };
    for (let node = statement; node.parent; node = node.parent) {
      const p = node.parent;
      if (ts.isBlock(p) || ts.isSourceFile(p) || ts.isCaseClause(p)) {
        for (const s of p.statements) if (s.pos < node.pos && ts.isVariableStatement(s)) for (const d of s.declarationList.declarations) collect(d.name);
      } else if (ts.isFunctionLike(p)) for (const a of p.parameters) collect(a.name);
      else if ((ts.isForStatement(p) || ts.isForOfStatement(p) || ts.isForInStatement(p)) && p.initializer && ts.isVariableDeclarationList(p.initializer) && node !== p.initializer)
        for (const d of p.initializer.declarations) collect(d.name);
      else if (ts.isCatchClause(p) && p.variableDeclaration) collect(p.variableDeclaration.name);
    }
    names.delete('this');
    return f.createExpressionStatement(f.createCallExpression(f.createIdentifier('$b'), undefined, [f.createNumericLiteral(id), lambda(clip ? f.createIdentifier('$c') : f.createThis()),
      f.createObjectLiteralExpression([...names].map((n) => f.createPropertyAssignment(n, lambda(f.createIdentifier(n)))))]));
  }
  /** Find the statement each breakpoint stops at: the first one on its line or after it. */
  function findStops(file: TS.SourceFile, parts: SourceMapping['parts'], into: Map<TS.Node, number>): void {
    if (!input.breakpoints?.length) return;
    const starts: { node: TS.Node; line: number }[] = [];
    const visit = (node: TS.Node): void => {
      if (ts.isBlock(node) || ts.isSourceFile(node))
        for (const s of node.statements)
          if (!ts.isFunctionDeclaration(s) && !ts.isClassDeclaration(s) && !ts.isInterfaceDeclaration(s) && !ts.isTypeAliasDeclaration(s) && !ts.isImportDeclaration(s) && !ts.isExportDeclaration(s) && !ts.isSourceFile(node))
            starts.push({ node: s, line: file.getLineAndCharacterOfPosition(s.getStart(file)).line });
      ts.forEachChild(node, visit);
    };
    visit(file);
    parts.forEach((part, i) => {
      const end = parts[i + 1]?.line ?? Infinity;
      for (const b of input.breakpoints!) {
        if (!samePlace(b.place, part.place)) continue;
        const want = part.line + b.line - 1;
        const hit = starts.filter((s) => s.line >= want && s.line < end).sort((x, y) => x.line - y.line || x.node.pos - y.node.pos)[0];
        if (!hit || into.has(hit.node)) continue;
        into.set(hit.node, breakpoints.length);
        breakpoints.push({ place: part.place, line: hit.line - part.line + 1 });
      }
    });
  }
  function transpile(name: string, text: string, module: TS.ModuleKind, before: TS.TransformerFactory<TS.SourceFile>): { code: string; mappings: string; diagnostics: readonly TS.Diagnostic[] } {
    const out = ts.transpileModule(text, {
      fileName: name, reportDiagnostics: true, transformers: { before: [before] },
      compilerOptions: { target: ts.ScriptTarget.ES2022, module, useDefineForClassFields: false, experimentalDecorators: true, sourceMap: true, importHelpers: false, newLine: ts.NewLineKind.LineFeed },
    });
    return {
      code: out.outputText.replace(/\n?\/\/# sourceMappingURL=.*\s*$/, '').replace(/^"use strict";\n/, ''),
      mappings: (/^"use strict";\n/.test(out.outputText) ? '\u0000' : '') + (JSON.parse(out.sourceMapText!) as { mappings: string }).mappings,
      diagnostics: (out.diagnostics ?? []).filter((d) => d.category === ts.DiagnosticCategory.Error),
    };
  }

  for (const symbol of input.symbols) for (const [name, shows] of symbol.instances)
    if (members.has(name)) problems.push({ place: { kind: 'frame', symbol: symbol.id, symbolName: symbol.name, scene: symbol.scene, frame: 1 }, line: 1, column: 1, severity: 'warning',
      message: `The instance "${name}" has the name of something every movie clip has. Scripts can only find it with getChildByName('${name}'). Rename the ${shows === 'text' ? 'text' : 'instance'} to use it directly.` });

  // ---- Timelines

  const timelines: string[] = [];
  input.symbols.forEach((symbol, index) => {
    const scripts = symbol.scripts.filter((s) => s.source.trim()).sort((a, b) => a.frame - b.frame);
    if (!scripts.length) return;
    const places = scripts.map((s) => framePlace(symbol, s));
    const imports = new Map<string, Export | 'splash'>();
    let text = '';
    const parts: SourceMapping['parts'] = [];
    scripts.forEach((script, i) => {
      const cut = frameImports(ts, script.source);
      for (const { local, from, name } of cut.imports) {
        if (from === 'splash') {
          if (!exported.has(name)) problem(places[i], 1, 1, `'splash' has no export named '${name}'.`);
          imports.set(local, 'splash');
        } else {
          const file = resolveModule('', from);
          if (!files.has(file)) problem(places[i], 1, 1, `Cannot find the script '${from}'.`);
          imports.set(local, { file, name });
        }
      }
      text += `async function $f${i}() {\n`;
      parts.push({ line: lineCount(text) - 1, place: places[i] });
      text += cut.source.replace(/\r\n?/g, '\n') + '\n}\n';
    });
    const names = new Set<string>(), functions = new Set<string>();
    const result = transpile('timeline.ts', text, ts.ModuleKind.ESNext, (context) => (file) => {
      const free = globalReferences(ts, file), stops = new Map<TS.Node, number>();
      findStops(file, parts, stops);
      const bodies = file.statements.filter((s): s is TS.FunctionDeclaration => ts.isFunctionDeclaration(s) && !!s.name?.text.startsWith('$f'));
      const collect = (name: TS.BindingName): void => {
        if (ts.isIdentifier(name)) names.add(name.text);
        else for (const e of name.elements) if (ts.isBindingElement(e)) collect(e.name);
      };
      for (const body of bodies) for (const s of body.body?.statements ?? []) {
        if (ts.isVariableStatement(s)) for (const d of s.declarationList.declarations) collect(d.name);
        else if (ts.isFunctionDeclaration(s) && s.name) functions.add(s.name.text);
        else if ((ts.isClassDeclaration(s) || ts.isEnumDeclaration(s)) && s.name) names.add(s.name.text);
      }
      const visit = rewrite(context, free, (name) => {
        // Declared on another frame of this timeline.
        if (names.has(name) || functions.has(name)) return undefined;
        const brought = imports.get(name);
        if (brought === 'splash') return shared(name);
        if (brought) return fromModule(brought);
        if (symbol.instances.has(name)) return access('$c', name);
        const found = shared(name);
        if (found) return found;
        if (members.has(name)) {
          used.add(name);
          return access('$c', name);
        }
        return undefined;
      }, true, stops);
      const hoisted: TS.Statement[] = [], frames: TS.Statement[] = [];
      for (const body of bodies) {
        const kept: TS.Statement[] = [];
        for (const s of body.body?.statements ?? []) {
          if (stops.has(s)) kept.push(stopAt(stops.get(s)!, s, true));
          if (ts.isFunctionDeclaration(s)) hoisted.push(visit(s) as TS.Statement);
          else if (ts.isVariableStatement(s)) {
            for (const d of s.declarationList.declarations) {
              if (!d.initializer) continue;
              const target = bindingTarget(ts, d.name), value = visit(d.initializer) as TS.Expression;
              const assign = f.createAssignment(target, value);
              kept.push(ts.setTextRange(f.createExpressionStatement(ts.isIdentifier(d.name) ? assign : f.createParenthesizedExpression(assign)), d));
            }
          } else if (ts.isClassDeclaration(s) && s.name) {
            const c = visit(s) as TS.ClassDeclaration;
            kept.push(ts.setTextRange(f.createExpressionStatement(f.createAssignment(f.createIdentifier(s.name.text),
              f.createClassExpression(c.modifiers?.filter((m) => !ts.isDecorator(m)), c.name, undefined, c.heritageClauses, c.members))), s));
          } else if (ts.isInterfaceDeclaration(s) || ts.isTypeAliasDeclaration(s)) continue;
          else kept.push(visit(s) as TS.Statement);
        }
        const waits = isTopLevelAwait(ts, body);
        frames.push(f.updateFunctionDeclaration(body, waits ? body.modifiers : undefined, undefined, body.name, undefined, [], undefined, f.updateBlock(body.body!, kept)));
      }
      return f.updateSourceFile(file, [...hoisted, ...frames]);
    });
    for (const d of result.diagnostics) report(d, text, parts, problem);
    for (const name of names) functions.delete(name);
    const open = `${index}($c){${names.size ? `let ${[...names].join(',')};` : ''}`;
    const start = at + 1 + (result.mappings.startsWith('\u0000') ? -1 : 0);
    mappings.push({ line: start, lines: lineCount(result.code), mappings: result.mappings.replace('\u0000', ''), parts });
    const expose = [...[...names].map((n) => `${n}:[()=>${n},v=>{${n}=v}]`), ...[...functions].map((n) => `${n}:[()=>${n}]`)];
    const byFrame = new Map<number, number[]>();
    scripts.forEach((s, i) => byFrame.set(s.frame, [...(byFrame.get(s.frame) ?? []), i]));
    // A frame's scripts on several layers run one after the other.
    const table = [...byFrame].map(([frame, list]) => `${frame}:${list.length === 1 ? `$f${list[0]}` : `()=>$all([${list.map((i) => `$f${i}`).join()}])`}`);
    write(open);
    write(result.code);
    write(`${expose.length ? `$x($c,{${expose.join()}});` : ''}return{${table.join()}}},`);
    timelines.push(String(index));
  });
  const timelineLines = lines.splice(0), timelineMaps = mappings.splice(0);
  at = 0;

  // ---- Class files

  const classes: string[] = [];
  const classOf = (name: string): Export | undefined => {
    const path = moduleKey(name.replace(/\./g, '/')), last = path.split('/').at(-1)!;
    const direct = parsed.get(path);
    if (direct?.classes.has(last)) return { file: path, name: direct.names.get(last)! };
    for (const [file, module] of parsed) if (module.classes.has(last)) return { file, name: module.names.get(last)! };
    return undefined;
  };
  input.symbols.forEach((symbol, index) => {
    if (!symbol.cls) return;
    const found = classOf(symbol.cls);
    if (!found) {
      problems.push({ place: { kind: 'file', path: `${symbol.cls.replace(/\./g, '/')}.ts` }, line: 1, column: 1, severity: 'error',
        message: `The symbol "${symbol.name}" uses the class ${symbol.cls}, but no script has it.` });
      return;
    }
    need(found.file);
    classes.push(`${index}:$r(${JSON.stringify(found.file)})[${JSON.stringify(found.name)}]`);
  });
  // Main.ts starts the movie: its class is the main timeline, or its code simply runs.
  const main = parsed.has('Main') ? 'Main' : undefined;
  if (main) {
    need(main);
    const name = parsed.get(main)!.names.get('Main');
    if (name && parsed.get(main)!.classes.has('Main') && input.scenes.length) classes.push(`${input.scenes[0]}:$r("Main")[${JSON.stringify(name)}]`);
  }
  for (const key of needed) {
    if (loaded.has(key)) continue;
    loaded.add(key);
    const module = parsed.get(key), place: ScriptPlace = { kind: 'file', path: files.get(key)?.path ?? key };
    if (!module) continue;
    const { file, implicit } = module;
    const result = transpile(file.fileName, file.text, ts.ModuleKind.CommonJS, (context) => (source) => {
      const free = globalReferences(ts, source), stops = new Map<TS.Node, number>();
      findStops(source, [{ line: 0, place }], stops);
      const visit = rewrite(context, free, (name) => shared(name, key), false, stops);
      const statements = source.statements.flatMap((s): TS.Statement[] => {
        if ((ts.isImportDeclaration(s) || ts.isExportDeclaration(s)) && s.moduleSpecifier && ts.isStringLiteral(s.moduleSpecifier)) {
          const from = s.moduleSpecifier.text;
          if (from === 'splash') {
            const bindings = ts.isImportDeclaration(s) ? s.importClause?.namedBindings : undefined;
            if (bindings && ts.isNamedImports(bindings)) {
              for (const e of bindings.elements) {
                const name = (e.propertyName ?? e.name).text;
                if (exported.has(name)) uses.add(name);
              }
            } else uses.add('*');
            return [s];
          }
          const target = resolveModule(key, from);
          if (!files.has(target)) {
            const at = file.getLineAndCharacterOfPosition(s.moduleSpecifier.getStart(file));
            problem(place, at.line + 1, at.character + 1, /^[./]/.test(from) ? `Cannot find the script '${from}'.` : `Cannot use '${from}': only 'splash' and the project's own scripts can be imported.`);
            return [s];
          }
          const typeOnly = ts.isImportDeclaration(s) ? s.importClause?.isTypeOnly : s.isTypeOnly;
          if (!typeOnly) need(target);
          const specifier = f.createStringLiteral(target);
          return [ts.isImportDeclaration(s) ? f.updateImportDeclaration(s, s.modifiers, s.importClause, specifier, s.attributes)
            : f.updateExportDeclaration(s, s.modifiers, s.isTypeOnly, s.exportClause, specifier, s.attributes)];
        }
        return [visit(s) as TS.Statement];
      });
      return f.updateSourceFile(source, statements);
    });
    for (const d of result.diagnostics) report(d, file.text, [{ line: 0, place }], problem);
    const start = at + 1 + (result.mappings.startsWith('\u0000') ? -1 : 0);
    write(`${JSON.stringify(key)}(exports,require){`);
    mappings.push({ line: start, lines: lineCount(result.code), mappings: result.mappings.replace('\u0000', ''), parts: [{ line: 0, place }] });
    write(result.code);
    write(`${implicit ? `exports.${implicit}=${implicit};` : ''}},`);
  }

  // ---- Together

  const head = [
    '"use strict";',
    'const $m={},$r=k=>{if(k==="splash")return $s;if(!$m[k]){$m[k]={};$d[k]($m[k],$r)}return $m[k]},',
    '$x=(c,v)=>{for(const k in v)if(!(k in c)||c[k]==null)Object.defineProperty(c,k,{get:v[k][0],set:v[k][1],enumerable:true,configurable:true})},',
    '$all=l=>{let p;for(const f of l)p=p?p.then(f):(r=>r&&r.then?r:0)(f());return p},',
    '$d={',
  ];
  const after = head.length;
  for (const m of mappings) m.line += after;
  for (const m of timelineMaps) m.line += after + at + 1;
  const code = [...head, ...lines, '};return{timelines:{', ...timelineLines, `},classes:{${classes.join()}}${main ? ',main(){$r("Main")}' : ''}}`].join('\n');
  mappings.push(...timelineMaps);
  return { code, uses, members: used, problems, mappings, breakpoints };
}
export const samePlace = (a: ScriptPlace, b: ScriptPlace): boolean =>
  a.kind === 'file' ? b.kind === 'file' && moduleKey(a.path) === moduleKey(b.path) : b.kind === 'frame' && a.symbol === b.symbol && a.frame === b.frame;
export function framePlace(symbol: SymbolInfo, script: TimelineScript): ScriptPlace {
  return { kind: 'frame', symbol: symbol.id, symbolName: symbol.name, scene: symbol.scene, frame: script.frame + 1, ...(script.layerId !== undefined ? { layerId: script.layerId } : {}) };
}
/** `{ a, b: [c] }` of a declaration as the left side of an assignment. */
function bindingTarget(ts: Compiler, name: TS.BindingName): TS.Expression {
  const f = ts.factory;
  if (ts.isIdentifier(name)) return f.createIdentifier(name.text);
  const value = (e: TS.BindingElement): TS.Expression => {
    const target = bindingTarget(ts, e.name);
    return e.initializer ? f.createAssignment(target, e.initializer) : target;
  };
  if (ts.isArrayBindingPattern(name))
    return f.createArrayLiteralExpression(name.elements.map((e) => (!ts.isBindingElement(e) ? f.createOmittedExpression() : e.dotDotDotToken ? f.createSpreadElement(value(e)) : value(e))));
  return f.createObjectLiteralExpression(name.elements.map((e) => {
    if (e.dotDotDotToken) return f.createSpreadAssignment(value(e));
    return f.createPropertyAssignment(e.propertyName ?? (e.name as TS.Identifier).text, value(e));
  }));
}
function report(d: TS.Diagnostic, text: string, parts: SourceMapping['parts'], add: (place: ScriptPlace, line: number, column: number, message: string) => void): void {
  const before = text.slice(0, d.start ?? 0), line = lineCount(before) - 1, column = before.length - before.lastIndexOf('\n');
  let part = parts[0];
  for (const p of parts) if (p.line <= line) part = p;
  const message = typeof d.messageText === 'string' ? d.messageText : d.messageText.messageText;
  add(part.place, line - part.line + 1, column, message);
}
