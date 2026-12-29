import * as monaco from 'monaco-editor/editor/editor.api';
import { conf, language as syntax } from 'monaco-editor/languages/definitions/typescript/typescript';

import 'monaco-editor/features/suggest/register';
import 'monaco-editor/editor/contrib/suggest/browser/suggestController';
import 'monaco-editor/features/hover/register';
import 'monaco-editor/features/find/register';
import 'monaco-editor/features/bracketMatching/register';
import 'monaco-editor/features/toggleTabFocusMode/register';
import 'monaco-editor/features/parameterHints/register';
import 'monaco-editor/features/snippet/register';
import 'monaco-editor/features/comment/register';
import 'monaco-editor/features/contextmenu/register';
import 'monaco-editor/features/clipboard/register';
import 'monaco-editor/features/folding/register';
import 'monaco-editor/features/linesOperations/register';
import 'monaco-editor/features/multicursor/register';
import 'monaco-editor/features/wordHighlighter/register';
import { language } from '../../../packages/player/src/language/client';
import type { LanguageProblem } from '../../../packages/player/src/language/service';
import type { ScriptContext } from './script-context';
import { breakpointsOf, observeBreakpoints, setBreakpoints } from './script-breakpoints';
import { sourceSelection } from './source-selection';
import { applyCodeEditorPreferences } from './code-editor-preferences';
import { followMonacoTheme, monacoTheme } from './monaco-theme';
import './source-code-editor.css';

// Scripts have their own language worker, which knows the project and the Splash API.
const scriptLanguage = 'splash-script';
monaco.languages.register({ id: scriptLanguage });
monaco.languages.setLanguageConfiguration(scriptLanguage, conf);
monaco.languages.setMonarchTokensProvider(scriptLanguage, syntax);
let serial = 0;

export interface SourceEditorOptions {
  label?: string;
  /** Path of the script in the script editor. */
  path: () => string;
  scripts?: ScriptContext;
}
const itemKinds: Record<string, keyof typeof monaco.languages.CompletionItemKind> = {
  method: 'Method', function: 'Function', 'local function': 'Function', class: 'Class', interface: 'Interface', type: 'Interface', enum: 'Enum', 'enum member': 'EnumMember',
  var: 'Variable', let: 'Variable', const: 'Variable', 'local var': 'Variable', parameter: 'Variable', keyword: 'Keyword', string: 'Value', module: 'Module', alias: 'Reference', getter: 'Property', setter: 'Property', property: 'Property',
};

export function createSourceCodeEditor(
  container: HTMLElement,
  source: string,
  changed: (source: string) => void,
  status: (message: string) => void,
  compositionChanged: (composing: boolean) => void,
  { label = 'Frame source code editor', path, scripts }: SourceEditorOptions = { path: () => 'Scratchpad' },
) {
  const model = monaco.editor.createModel(source, scriptLanguage, monaco.Uri.parse(`inmemory://splash/script-${++serial}.ts`));
  const disposers = [() => model.dispose()];
  let alive = true;
  const dispose = () => {
    if (!alive) return;
    alive = false;
    while (disposers.length) disposers.pop()!();
  };
  const keep = (item: monaco.IDisposable) => void disposers.push(() => item.dispose());
  try {
    model.setEOL(source.includes('\r\n') ? monaco.editor.EndOfLineSequence.CRLF : monaco.editor.EndOfLineSequence.LF);
    const editor = monaco.editor.create(container, {
      model,
      editContext: false,
      theme: monacoTheme(),
      ariaLabel: label,
      automaticLayout: true,
      glyphMargin: true,
      folding: true,
      lineNumbersMinChars: 3,
      minimap: { enabled: false },
      scrollBeyondLastLine: false,
      wordBasedSuggestions: 'off',
      unusualLineTerminators: 'off',
      unicodeHighlight: { ambiguousCharacters: false, invisibleCharacters: false, nonBasicASCII: false },
      links: false,
      quickSuggestions: { other: 'on', comments: 'off', strings: 'on' },
      quickSuggestionsDelay: 120,
      acceptSuggestionOnEnter: 'off',
      accessibilitySupport: 'auto',
      fixedOverflowWidgets: true,
    });
    keep(editor);
    disposers.push(followMonacoTheme(monaco.editor.setTheme));
    disposers.push(applyCodeEditorPreferences(editor, model));
    // Monaco stores a leading BOM outside the editable buffer. Keep it in saved
    // source and move positions between the two.
    const text = () => model.getValue(monaco.editor.EndOfLinePreference.TextDefined, true);
    const bom = () =>
      model.getValueLength(monaco.editor.EndOfLinePreference.TextDefined, true) >
      model.getValueLength(monaco.editor.EndOfLinePreference.TextDefined, false) ? 1 : 0;
    const offset = (position: monaco.IPosition) => model.getOffsetAt(position) + bom();
    const range = (start: number, end: number) =>
      monaco.Range.fromPositions(model.getPositionAt(Math.max(0, start - bom())), model.getPositionAt(Math.max(0, end - bom())));
    const target = () => scripts?.target(path()) ?? { kind: 'scratch' as const };

    disposers.push(language.use());
    let composing = false, visible = container.getClientRects().length > 0, timer: ReturnType<typeof setTimeout> | undefined;
    disposers.push(() => clearTimeout(timer));
    const available = () => alive && visible && !composing;
    const current = (version: number) => available() && !model.isDisposed() && model.getVersionId() === version;

    // ---- Problems
    async function diagnostics(): Promise<LanguageProblem[] | undefined> {
      const version = model.getVersionId();
      try {
        if (scripts && !scripts.info) await scripts.refresh();
        const { problems } = await language.request({ kind: 'diagnostics', target: target(), source: text() });
        if (!current(version)) return undefined;
        monaco.editor.setModelMarkers(model, scriptLanguage, problems.map((p) => ({
          ...range(p.start, Math.max(p.end, p.start + 1)),
          severity: p.severity === 'error' ? monaco.MarkerSeverity.Error : monaco.MarkerSeverity.Warning,
          message: p.message, code: String(p.code),
        })));
        status(problems.length ? `${problems.length} source diagnostic${problems.length === 1 ? '' : 's'}.` : 'Code editor ready. Source was not executed.');
        return problems;
      } catch (error) {
        if (current(version)) status(String(error));
        throw error;
      }
    }
    const schedule = () => {
      clearTimeout(timer);
      if (available()) timer = setTimeout(() => void diagnostics().catch(() => {}), 300);
    };
    /** The stage or another script may have changed since this editor was used. */
    const renew = () => {
      if (scripts) void scripts.refresh().then(() => { if (alive) { showBreakpoints(); schedule(); } });
      else schedule();
    };

    // ---- Breakpoints
    const decorations = editor.createDecorationsCollection();
    let moving = false;
    const breakpointLines = () => decorations.getRanges().map((r) => r.startLineNumber);
    function showBreakpoints(): void {
      const key = scripts?.key(path()), project = scripts?.info?.project;
      const lines = key && project ? (breakpointsOf(project)[key] ?? []).filter((line) => line <= model.getLineCount()) : [];
      if (String(lines) === String(breakpointLines())) return;
      moving = true;
      decorations.set(lines.map((line) => ({ range: new monaco.Range(line, 1, line, 1), options: {
        isWholeLine: true, glyphMarginClassName: 'script-breakpoint', className: 'script-breakpoint-line', glyphMarginHoverMessage: { value: 'Breakpoint. Click to remove.' },
        stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
      } })));
      moving = false;
    }
    function storeBreakpoints(lines: readonly number[]): void {
      const key = scripts?.key(path()), project = scripts?.info?.project;
      if (key && project && !moving) setBreakpoints(project, key, lines);
    }
    function toggleBreakpoint(line: number): void {
      const lines = breakpointLines();
      storeBreakpoints(lines.includes(line) ? lines.filter((l) => l !== line) : [...lines, line]);
    }
    disposers.push(observeBreakpoints(showBreakpoints));
    keep(editor.onMouseDown((event) => {
      if (event.target.type === monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN && event.event.leftButton && event.target.position) toggleBreakpoint(event.target.position.lineNumber);
    }));
    if (scripts) {
      keep(editor.addAction({ id: 'splash.breakpoint', label: 'Toggle Breakpoint', keybindings: [monaco.KeyCode.F9], contextMenuGroupId: 'navigation', contextMenuOrder: 2,
        run: () => { const position = editor.getPosition(); if (position) toggleBreakpoint(position.lineNumber); } }));
      keep(editor.addAction({ id: 'splash.test', label: 'Test Movie', keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter], contextMenuGroupId: 'navigation', contextMenuOrder: 3, run: () => scripts.test() }));
      keep(editor.addAction({ id: 'splash.definition', label: 'Go to Definition', keybindings: [monaco.KeyCode.F12], contextMenuGroupId: 'navigation', contextMenuOrder: 1,
        async run() {
          const position = editor.getPosition();
          if (!position) return;
          const found = await language.request({ kind: 'definition', target: target(), source: text(), offset: offset(position) });
          if (alive && found.place) scripts.open(found.place, { line: found.line!, column: found.column! });
        } }));
    }

    // Hidden docks and inactive tab panels keep the Monaco buffer and undo stack.
    const visibility = new ResizeObserver(() => {
      if (!alive) return;
      const next = container.getClientRects().length > 0;
      if (visible === next) return;
      visible = next;
      if (visible) renew();
      else clearTimeout(timer);
    });
    disposers.push(() => visibility.disconnect());
    visibility.observe(container);
    keep(editor.onDidFocusEditorWidget(renew));
    keep(editor.onDidCompositionStart(() => {
      composing = true;
      clearTimeout(timer);
      compositionChanged(true);
    }));
    keep(editor.onDidCompositionEnd(() => {
      composing = false;
      compositionChanged(false);
      schedule();
    }));
    keep(editor.onDidChangeModelContent(() => {
      monaco.editor.setModelMarkers(model, scriptLanguage, []);
      changed(text());
      // Breakpoints move with their lines.
      storeBreakpoints(breakpointLines());
      schedule();
    }));

    // ---- Suggestions and help
    const help = (code: string, words: string) => [
      ...(code ? [{ value: '```typescript\n' + code.replace(/```/g, '` ` `') + '\n```', isTrusted: false, supportHtml: false }] : []),
      ...(words ? [{ value: words, isTrusted: false, supportHtml: false }] : []),
    ];
    type Item = monaco.languages.CompletionItem & { at?: { source: string; offset: number } };
    keep(monaco.languages.registerCompletionItemProvider(scriptLanguage, {
      triggerCharacters: ['.', '"', "'", '`'],
      async provideCompletionItems(candidate, position, _context, token) {
        if (candidate !== model || !available()) return undefined;
        const word = model.getWordUntilPosition(position), at = { source: text(), offset: offset(position) };
        try {
          const { items } = await language.request({ kind: 'complete', target: target(), ...at });
          // Typing may have gone on: the editor narrows the list down by itself.
          if (!alive || token.isCancellationRequested) return undefined;
          const place = new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, position.column);
          return {
            incomplete: true,
            suggestions: items.map((item): Item => ({
              label: item.name, insertText: item.name, sortText: item.sort, at,
              kind: monaco.languages.CompletionItemKind[itemKinds[item.kind] ?? 'Property'],
              range: item.from === undefined ? place : monaco.Range.fromPositions(model.getPositionAt(Math.max(0, item.from - bom())), position),
            })),
          };
        } catch {
          return undefined;
        }
      },
      async resolveCompletionItem(item: Item) {
        if (!item.at || !alive) return item;
        try {
          const found = await language.request({ kind: 'details', target: target(), ...item.at, name: item.label as string });
          return { ...item, detail: found.code, documentation: { value: found.text } };
        } catch {
          return item;
        }
      },
    }));
    keep(monaco.languages.registerHoverProvider(scriptLanguage, {
      async provideHover(candidate, position, token) {
        if (candidate !== model || !available()) return undefined;
        const version = model.getVersionId();
        try {
          const found = await language.request({ kind: 'hover', target: target(), source: text(), offset: offset(position) });
          if (!current(version) || token.isCancellationRequested || !found.code) return undefined;
          return { contents: help(found.code, found.text) };
        } catch {
          return undefined;
        }
      },
    }));
    keep(monaco.languages.registerSignatureHelpProvider(scriptLanguage, {
      signatureHelpTriggerCharacters: ['(', ','],
      async provideSignatureHelp(candidate, position) {
        if (candidate !== model || !available()) return undefined;
        try {
          const found = await language.request({ kind: 'signature', target: target(), source: text(), offset: offset(position) });
          if (!alive || !found.signatures.length) return undefined;
          return { dispose() {}, value: { activeSignature: found.active, activeParameter: found.parameter, signatures: found.signatures.map((s) => ({
            label: s.label, documentation: { value: s.text }, parameters: s.parameters.map((p) => ({ label: p.label, documentation: { value: p.text } })),
          })) } };
        } catch {
          return undefined;
        }
      },
    }));
    renew();
    return Object.freeze({
      /** Put a code snippet at the cursor. Its `${1:names}` become fields to fill in. */
      insertSnippet(snippet: string) {
        if (!available()) return;
        const line = editor.getPosition()?.lineNumber ?? 1, empty = !model.getLineContent(line).trim();
        editor.focus();
        if (!empty) editor.setPosition({ lineNumber: line, column: model.getLineMaxColumn(line) });
        editor.pushUndoStop();
        editor.getContribution<monaco.editor.IEditorContribution & { insert(template: string): void }>('snippetController2')?.insert((empty ? '' : '\n') + snippet);
        editor.pushUndoStop();
      },
      /** Check now. Problems with their lines. */
      async check() {
        await scripts?.refresh();
        const found = (await diagnostics()) ?? [];
        return found.map((p) => {
          const { lineNumber, column } = model.getPositionAt(Math.max(0, p.start - bom()));
          return { line: lineNumber, column: column + (lineNumber === 1 ? bom() : 0), message: p.message };
        });
      },
      locate(location: { line: number; column: number }) {
        if (!available()) return;
        const found = sourceSelection(text(), location);
        if (!found) return;
        const selection = range(found.start, found.end);
        editor.setSelection(selection);
        editor.revealRangeInCenter(selection);
        editor.focus();
      },
      focus() {
        if (alive) editor.focus();
      },
      dispose,
    });
  } catch (error) {
    dispose();
    throw error;
  }
}
