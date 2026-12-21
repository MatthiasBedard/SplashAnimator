import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import ts from 'typescript';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { newProject, validateProject, type Project, type Vector } from '../packages/document/src';
import { buildPlayerTypes } from '../packages/player/player-plugin';
import { scriptInfo } from '../packages/player/src/language/info';
import { createLanguageService, type LanguageReply } from '../packages/player/src/language/service';
import type { PluginEditor, PluginSelection, PluginSession } from '../apps/editor/src/plugins/api';
import { packageFiles, parseManifest } from '../apps/editor/src/plugins/manifest';
import { answerWith, closePlugins, startPlugin } from './plugin-harness';
import { layer, project as movie, rectangle } from './player/build';

const root = 'packages/plugin-api/examples';
const examples = readdirSync(root);
const read = (path: string) => readFileSync(`${root}/${path}`, 'utf8');
const manifestOf = (name: string) => parseManifest(JSON.parse(read(`${name}/plugin.json`)));

beforeEach(() => {
  const values = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  });
});
afterEach(closePlugins);

test('every example is a package the editor accepts', () => {
  expect(examples.sort()).toEqual(['document-stats', 'game-kit', 'layout-tools', 'sprite-sheet']);
  for (const name of examples) {
    const manifest = manifestOf(name);
    expect(manifest.id).toBe(`example.${name}`);
    for (const { path, limit } of packageFiles(manifest)) {
      expect([name, path, existsSync(`${root}/${name}/${path}`)]).toEqual([name, path, true]);
      expect(statSync(`${root}/${name}/${path}`).size).toBeLessThanOrEqual(limit);
    }
  }
});

test('the example plugins type-check against the types for plugin authors', () => {
  const config = ts.getParsedCommandLineOfConfigFile('packages/plugin-api/tsconfig.json', {}, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} })!;
  expect(config.fileNames.filter(file => file.endsWith('.js')).length).toBe(3);
  const program = ts.createProgram(config.fileNames, config.options);
  expect(ts.getPreEmitDiagnostics(program).map(item => `${item.file?.fileName}: ${ts.flattenDiagnosticMessageText(item.messageText, '\n')}`)).toEqual([]);
});

test('the game kit compiles in a project and works with the player API', () => {
  const library = manifestOf('game-kit').contributes.scriptLibraries[0];
  const files: Record<string, string> = Object.fromEntries(library.files.map(file => [file.to, read(`game-kit/${file.from}`)]));
  files['Guard.ts'] = `type Mode = 'patrol' | 'rest';
export class Guard extends MovieClip {
  shot = new Cooldown(0.5);
  brain: StateMachine<Guard, Mode> = new StateMachine<Guard, Mode>(this, {
    patrol: { update: (guard, delta) => { guard.x += 40 * delta; if (guard.x > 300) guard.brain.go('rest'); } },
    rest: { enter: (guard) => guard.stop(), update: (guard) => { if (guard.brain.elapsed > 2) guard.brain.go('patrol'); } },
  }, 'patrol');
  onAdded() {
    this.on('update', (e) => {
      this.brain.update(e.delta);
      if (Input.isDown('fire') && this.shot.use()) trace('fire', this.shot.remaining);
    });
  }
}`;
  const p = movie({ duration: 2, layers: [layer('a', [0, []])], frameScripts: [{ frame: 0, source: `const talk = new Typewriter(new TextField(), 30);\nawait talk.say('Welcome to the island.');\nstop();` }] });
  const service = createLanguageService(ts, buildPlayerTypes());
  service.request({ kind: 'project', info: scriptInfo(p, files) });
  const reply = service.request({ kind: 'check' }) as Extract<LanguageReply, { kind: 'check' }>;
  expect(reply.problems).toEqual([]);
});

/** An editor with a document, a selection and a form that answers with fixed values. */
function editorWith(project: Project, selection: PluginSelection, answers: Record<string, string | number | boolean> | null = null) {
  let revision = 1;
  const steps: string[] = [];
  const editor: PluginEditor = {
    document: () => ({ project: structuredClone(project), revision, editingSymbol: false, hasFolder: false }),
    applyDocument(_plugin, candidate, label, at) {
      if (at !== revision) throw Error('The document changed since the plugin read it.');
      project = validateProject(candidate);
      revision++;
      steps.push(label);
    },
    selection: () => selection,
    select: next => { selection = { ...selection, ...next }; },
    notify: vi.fn(),
    form: async () => answers,
    renderFrame: async () => new Uint8Array(),
    exportPlayer: async () => [],
    openPanel: vi.fn(),
    postToPanel: () => true,
    scripts: { list: async () => [], read: async () => null, write: async () => {} },
  };
  return { editor, steps, project: () => project, selection: () => selection };
}
const shapesOf = (project: Project) => project.layers.at(-1)!.keys[0].shapes;
async function runCommand(name: string, command: string, project: Project, selection: PluginSelection, answers?: Record<string, string | number | boolean>) {
  const manifest = manifestOf(name), session: PluginSession = { manifest };
  const state = editorWith(project, selection, answers);
  const plugin = startPlugin(read(`${name}/${manifest.main}`), manifest);
  expect((await plugin.next('ready')).problem).toBeUndefined();
  const reply = await plugin.invoke('command', command, null, answerWith(state.editor, session));
  expect(reply.message).toBeUndefined();
  return state;
}
function layoutProject(): [Project, PluginSelection] {
  const project = newProject('Layout');
  const shapes: Vector[] = [rectangle(10, 10, 100, 50), rectangle(200, 100, 50, 50), rectangle(10, 200, 30, 30)];
  project.layers[0].keys[0].shapes = shapes;
  return [project, { layerId: project.layers[0].id, frame: 0, shapeIds: shapes.map(shape => shape.id) }];
}

test('Layout Tools centers and arranges the selected shapes, each as one Undo step', async () => {
  const [project, selection] = layoutProject();
  const centered = await runCommand('layout-tools', 'center-on-stage', project, selection);
  expect(centered.steps).toEqual(['Center on stage']);
  // The three shapes span 10 to 250 across and 10 to 230 down; the stage is 960 by 540.
  expect(shapesOf(centered.project()).map(shape => [shape.x, shape.y])).toEqual([[360, 160], [550, 250], [360, 350]]);

  const arranged = await runCommand('layout-tools', 'arrange-grid', project, selection, { columns: 2, gap: 10, align: 'corner' });
  expect(arranged.steps).toEqual(['Arrange in grid']);
  expect(shapesOf(arranged.project()).map(shape => [shape.x, shape.y])).toEqual([[10, 10], [120, 10], [10, 70]]);
});

test('Layout Tools adds a stage border on a new top layer, and refuses what it cannot do', async () => {
  const [project, selection] = layoutProject();
  const bordered = await runCommand('layout-tools', 'stage-border', project, selection, { color: '#112233', width: 4 });
  const top = bordered.project().layers[0];
  expect(top).toMatchObject({ name: 'Border', keys: [{ frame: 0, shapes: [{ kind: 'rectangle', x: 2, y: 2, width: 956, height: 536, stroke: '#112233', strokeWidth: 4, fillEnabled: false }] }] });

  const manifest = manifestOf('layout-tools'), plugin = startPlugin(read('layout-tools/main.js'), manifest);
  await plugin.next('ready');
  const empty = editorWith(project, { ...selection, shapeIds: [] });
  expect((await plugin.invoke('command', 'center-on-stage', null, answerWith(empty.editor, { manifest }))).message).toContain('Select some shapes first.');
  const merged = structuredClone(project);
  merged.layers[0].drawingMode = 'merge';
  expect((await plugin.invoke('command', 'center-on-stage', null, answerWith(editorWith(merged, selection).editor, { manifest }))).message).toContain('Object drawing mode');
  // Cancelling the form changes nothing.
  const cancelled = editorWith(project, selection, null);
  expect((await plugin.invoke('command', 'arrange-grid', null, answerWith(cancelled.editor, { manifest }))).kind).toBe('reply');
  expect(cancelled.steps).toEqual([]);
});

test('Document Stats counts for its panel while the panel is open', async () => {
  const [project, selection] = layoutProject();
  const manifest = manifestOf('document-stats'), state = editorWith(project, { ...selection, shapeIds: selection.shapeIds.slice(0, 1) });
  const plugin = startPlugin(read('document-stats/main.js'), manifest);
  await plugin.next('ready');
  // It hears about its panel from the start, and about the document only while the panel is open.
  expect([(await plugin.next('subscribe')).event, (await plugin.next('subscribe')).event].sort()).toEqual(['panelclose', 'panelmessage']);
  plugin.send({ kind: 'event', name: 'panelmessage', data: { panel: 'stats', data: { type: 'ready' } } });
  const posted = await plugin.answerUntil(answerWith(state.editor, { manifest }), call => call.method === 'ui.postMessage');
  expect(posted.args).toEqual(['stats', {
    name: 'Layout', stage: '960 × 540 at 24 fps', frames: project.duration, layers: 1, keyframes: 1, shapes: 3, symbols: 0, assets: 0,
    frame: 1, layer: project.layers[0].name, onFrame: 3, selected: 1,
  }]);
  expect([(await plugin.next('subscribe')).event, (await plugin.next('subscribe')).event].sort()).toEqual(['documentchange', 'selectionchange']);

  plugin.send({ kind: 'event', name: 'panelmessage', data: { panel: 'stats', data: { type: 'select-all' } } });
  await plugin.answerUntil(answerWith(state.editor, { manifest }), call => call.method === 'selection.set');
  expect(state.selection().shapeIds).toEqual(selection.shapeIds);

  plugin.send({ kind: 'event', name: 'panelclose', data: { panel: 'stats' } });
  expect([(await plugin.next('unsubscribe')).event, (await plugin.next('unsubscribe')).event].sort()).toEqual(['documentchange', 'selectionchange']);
});
