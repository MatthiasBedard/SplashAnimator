import { locateSource, placeName } from '../compile/locate';
import type { Breakpoint, ScriptPlace, ScriptProblem, SourceMapping } from '../compile/scripts';
import type { InspectedNode, InspectedValue, TestCommand, TestMessage } from '../runtime/debug';

/** Everything the test window needs to play a movie and to explain what it does. Plain data. */
export interface TestMovie {
  title: string;
  /** The movie's page, with a place for the settings of each start. */
  page: string;
  settingsMark: string;
  problems: ScriptProblem[];
  mappings: SourceMapping[];
  breakpoints: Breakpoint[];
}
export interface TestWindowOptions {
  /** Data that earlier tests saved, as a player would find it on the next visit. */
  saved?: Record<string, string>;
  onSave?: (saved: Record<string, string>) => void;
  /** Show a script in the editor. Places are plain text without it. */
  go?: (place: ScriptPlace, line: number, column: number) => void;
  /** Adds a close button. */
  close?: () => void;
}

const STYLE = `
:host{display:block;height:100%}
*{box-sizing:border-box}
.window{display:grid;grid-template:auto minmax(0,1fr) auto/minmax(0,1fr) auto;height:100%;background:#1e2028;color:#e4e6ee;font:13px/1.45 system-ui,"Segoe UI",sans-serif}
.bar{grid-column:1/-1;display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:6px 10px;background:#2a2d38;border-bottom:1px solid #3a3e4c}
button,select,input{font:inherit;color:inherit;background:#383c4a;border:1px solid #4a4f61;border-radius:4px;padding:3px 10px}
button:hover{background:#454a5b}button[aria-pressed=true]{background:#2f6fd6;border-color:#2f6fd6}
button:focus-visible,select:focus-visible,input:focus-visible{outline:2px solid #7fb2ff;outline-offset:1px}
.stats{margin-left:auto;color:#a9afc3;font-variant-numeric:tabular-nums;white-space:nowrap}
.movie{position:relative;min-height:0;background:#14151b}
iframe{width:100%;height:100%;border:0;display:block}
.side{width:300px;min-height:0;overflow:auto;border-left:1px solid #3a3e4c;background:#23252f}
.side[hidden]{display:none}
h3{margin:0;padding:8px 10px 4px;font-size:12px;color:#a9afc3;font-weight:600}
.tree{max-height:45%;overflow:auto;border-bottom:1px solid #3a3e4c;padding-bottom:6px}
.tree button{display:block;width:100%;text-align:left;background:none;border:0;border-radius:0;padding:2px 10px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.tree button:hover{background:#313542}.tree button[aria-pressed=true]{background:#2f6fd6}.tree i{color:#8f96ad;font-style:normal}.tree .off{opacity:.5}
dl{margin:0;padding:0 10px 10px;display:grid;grid-template-columns:auto minmax(0,1fr);gap:3px 8px;align-items:center}
dt{color:#a9afc3;overflow-wrap:anywhere}dd{margin:0;font-family:ui-monospace,Consolas,monospace;font-size:12px;overflow-wrap:anywhere}
dd input[type=text],dd input[type=number]{width:100%;padding:1px 5px;font-family:inherit}
.output{grid-column:1/-1;height:190px;display:flex;flex-direction:column;border-top:1px solid #3a3e4c;min-height:0}
.grip{height:6px;margin-top:-3px;cursor:ns-resize;flex:none}
.lines{flex:1;min-height:0;overflow:auto;padding:2px 0;font:12px/1.5 ui-monospace,Consolas,monospace}
.lines>div{padding:0 10px;white-space:pre-wrap;overflow-wrap:anywhere}
.lines .error{color:#ff9d9d;background:#3b2229}.lines .warn{color:#ffd98a}.lines .note{color:#8f96ad}.lines .typed{color:#8fc1ff}
.place{background:none;border:0;padding:0;margin-left:8px;color:#8fc1ff;text-decoration:underline;cursor:pointer}
.count{display:inline-block;min-width:18px;margin-right:6px;padding:0 5px;border-radius:9px;background:#4a4f61;color:#fff;text-align:center;font-size:11px}
form{display:flex;border-top:1px solid #3a3e4c}form span{padding:4px 0 4px 10px;color:#8fc1ff;font-family:ui-monospace,Consolas,monospace}
form input{flex:1;border:0;border-radius:0;background:none;font-family:ui-monospace,Consolas,monospace;font-size:12px}form input:focus-visible{outline:none}
.stopped{position:absolute;left:0;right:0;top:0;padding:6px 12px;background:#7a5a12;color:#fff}.stopped[hidden]{display:none}.stopped .place{color:#ffe7a8}
`;

/** Elements in one line: tag, properties, children. */
function make<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (name.includes('-')) element.setAttribute(name, String(value));
    else (element as unknown as Record<string, unknown>)[name] = value;
  }
  element.append(...children);
  return element;
}

/**
 * The window a movie is tested in: the movie, its Output, what is on the stage, and breakpoints.
 * It is plain DOM without other code around it, so that it also runs as a page of its own.
 */
export function openTestWindow(host: HTMLElement, movie: TestMovie, options: TestWindowOptions = {}): { destroy(): void; focus(): void } {
  const root = host.shadowRoot ?? host.attachShadow({ mode: 'open' }), stop = new AbortController(), { signal } = stop;
  const saved: Record<string, string> = { ...options.saved };
  let frame: HTMLIFrameElement | undefined, paused = false, stopOnError = false, inspecting = false, selected = 0, off: number[] = [];
  const send = (command: TestCommand): void => frame?.contentWindow?.postMessage({ splash: command }, '*');

  // ---- Parts
  const pause = make('button', { type: 'button', textContent: 'Pause', title: 'Pause or go on (F8)', onclick: () => send({ type: paused ? 'resume' : 'pause' }) });
  const step = make('button', { type: 'button', textContent: 'Next frame', title: 'Play one frame and pause (F10)', onclick: () => send({ type: 'step' }) });
  const speed = make('select', { title: 'Speed', 'aria-label': 'Speed', onchange: () => send({ type: 'speed', value: +speed.value }) },
    ...[['0.1', '10% speed'], ['0.25', '25% speed'], ['0.5', '50% speed'], ['1', 'Normal speed'], ['2', '200% speed']].map(([value, text]) => make('option', { value, textContent: text })));
  speed.value = '1';
  const errors = make('button', { type: 'button', textContent: 'Pause on errors', 'aria-pressed': 'false', onclick: () => {
    stopOnError = !stopOnError;
    errors.setAttribute('aria-pressed', String(stopOnError));
    start();
  } });
  const look = make('button', { type: 'button', textContent: 'Inspect', title: 'See and change what is on the stage', 'aria-pressed': 'false', onclick: () => inspect(!inspecting) });
  const stats = make('span', { className: 'stats', title: 'Frames per second · time the player needs for a frame · drawing calls · objects drawn' });
  const bar = make('div', { className: 'bar' }, make('button', { type: 'button', textContent: 'Restart', title: 'Play from the beginning (Ctrl+Enter)', onclick: () => start() }), pause, step, speed, errors, look, stats);
  if (options.close) bar.append(make('button', { type: 'button', textContent: 'Close', onclick: options.close }));
  const stopped = make('div', { className: 'stopped', hidden: true, role: 'status' }), stage = make('div', { className: 'movie' }, stopped);
  const tree = make('div', { className: 'tree' }), values = make('dl'), heading = make('h3', { textContent: 'Properties' });
  const side = make('div', { className: 'side', hidden: true }, make('h3', { textContent: 'On the stage' }), tree, heading, values);
  const lines = make('div', { className: 'lines', role: 'log', 'aria-label': 'Output', tabIndex: 0 });
  const input = make('input', { type: 'text', 'aria-label': 'Run a line of code', placeholder: 'Run code on the main timeline, such as hero.x = 100', autocomplete: 'off', spellcheck: false });
  const form = make('form', { onsubmit: run }, make('span', { textContent: '›' }), input, make('button', { type: 'button', textContent: 'Clear output', onclick: () => lines.replaceChildren() }));
  const grip = make('div', { className: 'grip' }), output = make('div', { className: 'output' }, grip, lines, form);
  root.replaceChildren(make('style', { textContent: STYLE }), make('div', { className: 'window' }, bar, stage, side, output));

  // ---- Output
  let last: { text: string; element: HTMLElement; count: number } | undefined;
  function write(kind: 'log' | 'warn' | 'error' | 'note' | 'typed', text: string, ...more: Node[]): void {
    const end = lines.scrollTop + lines.clientHeight > lines.scrollHeight - 30;
    // The same line again is counted instead of filling the panel.
    const key = kind + text + more.map((m) => m.textContent).join();
    if (last?.text === key && last.element.isConnected && kind !== 'typed') {
      let badge = last.element.querySelector('.count');
      if (!badge) last.element.prepend((badge = make('span', { className: 'count' })));
      badge.textContent = String(++last.count);
      return;
    }
    const element = make('div', { className: kind }, text, ...more);
    last = { text: key, element, count: 1 };
    lines.append(element);
    while (lines.childElementCount > 2000) lines.firstChild!.remove();
    if (end) lines.scrollTop = lines.scrollHeight;
  }
  function link(place: ScriptPlace, line: number, column: number): HTMLElement {
    const text = `${placeName(place)}, line ${line}`;
    return options.go ? make('button', { type: 'button', className: 'place', textContent: text, onclick: () => options.go!(place, line, column) }) : make('span', { className: 'place', textContent: text });
  }
  const links = (frames: { line: number; column: number }[], most = 3): HTMLElement[] =>
    frames.slice(0, most).flatMap((f) => {
      const at = locateSource(movie.mappings, f.line, f.column);
      return at ? [link(at.place, at.line, at.column)] : [];
    });
  const history: string[] = [];
  let recall = 0;
  function run(event: Event): void {
    event.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    if (history.at(-1) !== text) history.push(text);
    recall = history.length;
    input.value = '';
    write('typed', '› ' + text);
    send({ type: 'run', text });
  }
  input.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    recall = Math.max(0, Math.min(history.length, recall + (e.key === 'ArrowUp' ? -1 : 1)));
    input.value = history[recall] ?? '';
  });
  grip.addEventListener('pointerdown', (e) => {
    grip.setPointerCapture(e.pointerId);
    const from = e.clientY + output.offsetHeight;
    grip.onpointermove = (m) => (output.style.height = Math.max(60, Math.min(host.clientHeight - 120, from - m.clientY)) + 'px');
    grip.onpointerup = grip.onpointercancel = () => (grip.onpointermove = null);
  });

  // ---- Inspector
  function inspect(on: boolean, select?: number): void {
    inspecting = on;
    if (select !== undefined) selected = select;
    look.setAttribute('aria-pressed', String(on));
    side.hidden = !on;
    send({ type: 'inspect', on, select: selected });
  }
  function showTree(nodes: InspectedNode[]): void {
    // Keep the rows that stay, so that a row can be clicked while the list changes.
    while (tree.childElementCount > nodes.length) tree.lastChild!.remove();
    nodes.forEach((n, i) => {
      const row = (tree.children[i] as HTMLButtonElement | undefined) ?? tree.appendChild(make('button', { type: 'button', onclick: () => inspect(true, +row.dataset.id!) }));
      row.dataset.id = String(n.id);
      row.style.paddingLeft = 10 + n.depth * 12 + 'px';
      row.className = n.visible ? '' : 'off';
      row.setAttribute('aria-pressed', String(n.id === selected));
      const text = (n.name || '(no name)') + '\n' + n.kind;
      if (row.title !== text) {
        row.title = text;
        row.replaceChildren((n.name || '') + (n.name ? ' ' : ''), make('i', { textContent: n.kind }));
      }
    });
  }
  let shown = '';
  function showValues(list: InspectedValue[], title: string, id?: number): void {
    const focused = root.activeElement as HTMLElement | null;
    // Not while someone types a new value.
    if (focused && values.contains(focused)) return;
    const key = title + JSON.stringify(list);
    if (key === shown) return;
    shown = key;
    heading.textContent = title;
    values.replaceChildren(...list.flatMap((v) => [make('dt', { textContent: v.name }), make('dd', {}, id === undefined || !v.edit ? v.value : editor(v, id))]));
  }
  function editor(v: InspectedValue, id: number): HTMLElement {
    const box = make('input', { type: v.edit === 'boolean' ? 'checkbox' : v.edit === 'number' ? 'number' : 'text', 'aria-label': v.name });
    if (v.edit === 'boolean') box.checked = v.value === 'true';
    else box.value = v.value;
    if (v.edit === 'number') box.step = 'any';
    const set = () => send({ type: 'set', id, name: v.name, value: v.edit === 'boolean' ? box.checked : v.edit === 'number' ? +box.value : box.value });
    box.onchange = set;
    if (v.edit === 'number') box.oninput = () => box.value !== '' && set();
    return box;
  }

  // ---- The movie
  function setPaused(now: boolean): void {
    paused = now;
    pause.textContent = now ? 'Continue' : 'Pause';
    if (!now && !stopped.hidden) {
      stopped.hidden = true;
      shown = '';
      values.replaceChildren();
      inspect(inspecting);
    }
  }
  function start(): void {
    frame?.remove();
    stopped.hidden = true;
    paused = false;
    pause.textContent = 'Pause';
    selected = 0;
    tree.replaceChildren();
    values.replaceChildren();
    frame = make('iframe', { title: movie.title, sandbox: 'allow-scripts allow-pointer-lock', allow: 'autoplay *; gamepad *; fullscreen *' });
    const settings = JSON.stringify({ saved, stopOnError }).replace(/</g, '\\u003c');
    frame.srcdoc = movie.page.replace(movie.settingsMark, () => settings);
    stage.prepend(frame);
    if (lines.childElementCount) write('note', '— Started —');
    for (const p of movie.problems) write(p.severity === 'error' ? 'error' : 'warn', p.message, ...(p.line ? [link(p.place, p.line, p.column)] : []));
  }
  addEventListener('message', (event) => {
    if (!frame || event.source !== frame.contentWindow || !event.data?.splash) return;
    const m = event.data.splash as TestMessage;
    if (m.type === 'ready') {
      if (speed.value !== '1') send({ type: 'speed', value: +speed.value });
      if (off.length) send({ type: 'breaks', off });
      if (inspecting) inspect(true);
      focus();
    } else if (m.type === 'log') write(m.level, m.text);
    else if (m.type === 'error') write('error', m.message, ...links(m.frames));
    else if (m.type === 'answer') write(m.failed ? 'error' : 'log', m.text);
    else if (m.type === 'restart') start();
    else if (m.type === 'open') write('note', `Opens ${m.url}`);
    else if (m.type === 'save') {
      if (m.text === null) delete saved[m.key];
      else saved[m.key] = m.text;
      options.onSave?.({ ...saved });
    } else if (m.type === 'tree') showTree(m.nodes);
    else if (m.type === 'details') {
      if (stopped.hidden && m.id === selected) showValues(m.values, 'Properties', m.id);
    }
    else if (m.type === 'break') {
      const at = movie.breakpoints[m.id], callers = links(m.frames.slice(1), 5);
      const skip = make('button', { type: 'button', textContent: 'Skip this breakpoint', onclick: () => {
        off = [...off, m.id];
        send({ type: 'breaks', off });
        send({ type: 'resume' });
      } });
      stopped.replaceChildren('Paused after reaching ', link(at.place, at.line, 1), ...(callers.length ? [' called from ', ...callers] : []), ' ', skip);
      stopped.hidden = false;
      side.hidden = false;
      const self = m.self.map((v) => ({ name: 'this.' + v.name, value: v.value }));
      showValues([...m.variables.map(({ name, value }) => ({ name, value })), ...self], 'Values at this line');
    } else if (m.type === 'state') {
      if (m.paused !== paused) setPaused(m.paused);
      const scene = m.frames > 1 ? `${m.scene ? m.scene + ' ' : ''}frame ${m.frame} of ${m.frames}  ·  ` : '';
      stats.textContent = `${scene}${Math.round(m.fps)} fps  ·  ${m.work.toFixed(1)} ms  ·  ${m.draws} draws  ·  ${m.objects} objects`;
    }
  }, { signal });
  const focus = (): void => frame?.focus();
  root.addEventListener('keydown', (e) => {
    const key = e as KeyboardEvent;
    if (key.key === 'F8') pause.click();
    else if (key.key === 'F10') step.click();
    else if (key.key === 'Enter' && (key.ctrlKey || key.metaKey)) start();
    else return;
    key.preventDefault();
    key.stopPropagation();
  }, { signal });
  start();
  return {
    destroy() {
      stop.abort();
      frame?.remove();
      root.replaceChildren();
    },
    focus,
  };
}
