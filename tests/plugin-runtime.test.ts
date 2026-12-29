import ts from 'typescript';
import { afterEach, expect, test } from 'vitest';
import { newProject, validateProject, type Layer } from '../packages/document/src';
import { closePlugins, startPlugin, type Message } from './plugin-harness';
import { rectangle, symbol } from './player/build';

afterEach(closePlugins);

test('runs a plugin, its commands and exporters, and forwards its calls and its output', async () => {
  const plugin = startPlugin(`
    console.log('starting', { size: 2 }, [1, 2]);
    splash.commands.register('go', async () => (await splash.document.info()).name + '!');
    splash.commands.register('who', () => splash.plugin);
    splash.exporters.register('notes', ({ options, range }) => ({ files: [{ path: 'notes.txt', data: options.text + ' ' + range.end }] }));
  `);
  expect(await plugin.next('ready')).toEqual({ kind: 'ready', commands: ['go', 'who'], exporters: ['notes'] });
  expect(await plugin.next('log')).toEqual({ kind: 'log', level: 'log', text: 'starting {"size":2} [1,2]' });
  const calls: Message[] = [];
  const reply = await plugin.invoke('command', 'go', null, call => {
    calls.push(call);
    return { value: { name: 'Movie' } };
  });
  expect(calls).toEqual([{ kind: 'call', id: 1, method: 'document.info', args: [] }]);
  expect(reply).toMatchObject({ kind: 'reply', value: 'Movie!' });
  expect((await plugin.invoke('command', 'who', null)).value).toEqual({ id: 'example.test', name: 'Test', version: '1.2.3' });
  expect((await plugin.invoke('exporter', 'notes', { options: { text: 'hi' }, range: { start: 0, end: 4 } })).value)
    .toEqual({ files: [{ path: 'notes.txt', data: 'hi 4' }] });
  const missing = await plugin.invoke('command', 'missing', null);
  expect(missing).toMatchObject({ kind: 'fail', message: expect.stringContaining('did not register the command "missing"') });
  const twice = startPlugin(`splash.commands.register('a', () => 1); splash.commands.register('a', () => 2);`);
  expect((await twice.next('ready')).problem).toContain('registered twice');
});

test('what the editor refuses fails in the plugin, and a failing command reports its error', async () => {
  const plugin = startPlugin(`
    splash.commands.register('change', async () => {
      try { await splash.document.update({}, 'Change'); } catch (error) { return 'refused: ' + error.message; }
    });
    splash.commands.register('broken', async () => { throw new TypeError('No grid here.'); });
  `);
  await plugin.next('ready');
  expect((await plugin.invoke('command', 'change', null, () => ({ error: 'No permission.' }))).value).toBe('refused: No permission.');
  const broken = await plugin.invoke('command', 'broken', null);
  expect(broken).toMatchObject({ kind: 'fail', message: expect.stringContaining('TypeError: No grid here.') });
});

test('code that cannot load is reported, and the plugin still answers', async () => {
  const syntax = startPlugin('this is not javascript');
  expect((await syntax.next('ready')).problem).toContain('SyntaxError');
  const thrown = startPlugin(`splash.commands.register('early', () => 1);\nthrow new Error('Cannot start.');`);
  expect(await thrown.next('ready')).toMatchObject({ commands: ['early'], problem: expect.stringContaining('Cannot start.') });
});

test('splash cannot be replaced or changed by the plugin', async () => {
  const plugin = startPlugin(`
    splash.commands.register('check', () => {
      const all = [splash, splash.document, splash.create, splash.ui, splash.util, splash.plugin];
      const place = Object.getOwnPropertyDescriptor(self, 'splash');
      try { splash = null; } catch {}
      try { splash.document.update = () => {}; } catch {}
      return [all.every(Object.isFrozen), place.writable, place.configurable, typeof splash.document.update];
    });
  `);
  await plugin.next('ready');
  const reply = await plugin.invoke('command', 'check', null, () => ({ value: null }));
  expect(reply.value).toEqual([true, false, false, 'function']);
});

test('events reach the listeners a plugin registered, until it stops listening', async () => {
  const plugin = startPlugin(`
    const seen = [];
    const listener = data => seen.push(data.revision);
    splash.on('documentchange', listener);
    splash.commands.register('seen', () => seen);
    splash.commands.register('quiet', () => splash.off('documentchange', listener));
    splash.commands.register('unknown', () => splash.on('save', () => {}));
  `);
  expect(await plugin.next('subscribe')).toEqual({ kind: 'subscribe', event: 'documentchange' });
  await plugin.next('ready');
  plugin.send({ kind: 'event', name: 'documentchange', data: { revision: 7 } });
  plugin.send({ kind: 'event', name: 'selectionchange', data: { frame: 1 } });
  expect((await plugin.invoke('command', 'seen', null)).value).toEqual([7]);
  await plugin.invoke('command', 'quiet', null);
  expect(await plugin.next('unsubscribe')).toEqual({ kind: 'unsubscribe', event: 'documentchange' });
  expect((await plugin.invoke('command', 'unknown', null)).message).toContain('Unknown event save');
});

test('new shapes and layers are parts the document accepts', async () => {
  const plugin = startPlugin(`
    splash.commands.register('make', hero => splash.create.layer('Made', [
      splash.create.rectangle({ x: 10, y: 20, width: 100, height: 50, fill: '#ff8800', cornerRadius: 6 }),
      splash.create.ellipse({ width: 30, height: -30, stroke: '#00000080', strokeWidth: 2, fillEnabled: false }),
      splash.create.line({ x1: 100, y1: 10, x2: 20, y2: 60, strokeWidth: 3 }),
      splash.create.instance(hero, { x: 5, y: 5, instanceName: 'hero' }),
    ]));
    splash.commands.register('wrong', input => {
      const problems = [];
      for (const make of [() => splash.create.rectangle({ width: 'big', height: 1 }), () => splash.create.ellipse({ width: 1, height: 1, fill: 'red' }),
        () => splash.create.line({ x1: 0, y1: 0, x2: 1 }), () => splash.create.instance({}), () => splash.create.layer('')])
        try { make(); } catch (error) { problems.push(error.message); }
      return problems;
    });
  `);
  await plugin.next('ready');
  const hero = symbol('Hero', [rectangle(0, 0, 40, 40)]);
  const layer = (await plugin.invoke('command', 'make', hero)).value as Layer;
  expect(layer).toMatchObject({ name: 'Made', visible: true, locked: false, keys: [{ frame: 0 }] });
  const [box, ring, line, instance] = layer.keys[0].shapes;
  expect(box).toMatchObject({ kind: 'rectangle', x: 10, y: 20, width: 100, height: 50, rotation: 0, fill: '#ff8800', stroke: '#000000', strokeWidth: 0, cornerRadius: 6 });
  expect(ring).toMatchObject({ kind: 'ellipse', width: 30, height: 30, fillEnabled: false });
  expect(line).toMatchObject({ kind: 'line', x: 20, y: 10, width: 80, height: 50, strokeWidth: 3, points: [{ x: 80, y: 0 }, { x: 0, y: 50 }] });
  expect(instance).toMatchObject({ kind: 'symbol', symbolId: hero.id, width: 40, height: 40, instanceName: 'hero' });
  expect(new Set(layer.keys[0].shapes.map(shape => shape.id)).size).toBe(4);
  const project = newProject('Parts');
  project.symbols = [hero];
  project.layers.unshift(layer);
  expect(() => validateProject(project)).not.toThrow();
  expect((await plugin.invoke('command', 'wrong', null)).value).toEqual([
    'width must be a number.', 'fill must be a color such as #ff8800 or #ff880080.', 'y2 must be a number.', 'Pass a symbol from document.symbols.', 'Name the layer.',
  ]);
});

/** What each name of an object is: 'function', 'string', 'number', or the same for the object's own names. */
type Shape = string | { [name: string]: Shape };
test('the types for plugin authors describe the runtime exactly', async () => {
  const plugin = startPlugin(`
    const describe = value => Object.fromEntries(Object.entries(value).map(([name, item]) =>
      [name, item && typeof item === 'object' ? describe(item) : typeof item]));
    splash.commands.register('describe', () => describe(splash));
  `);
  await plugin.next('ready');
  const runtime = (await plugin.invoke('command', 'describe', null)).value as Shape;

  const probe = 'probe.ts', options: ts.CompilerOptions = { strict: true, noEmit: true, lib: ['lib.es2022.d.ts', 'lib.webworker.d.ts'], types: [] };
  const host = ts.createCompilerHost(options), read = host.getSourceFile.bind(host);
  host.getSourceFile = (name, version, ...rest) =>
    name === probe ? ts.createSourceFile(name, 'export declare const api: SplashPlugin.Api;', version) : read(name, version, ...rest);
  const program = ts.createProgram(['packages/plugin-api/splash-plugin.d.ts', probe], options, host);
  expect(ts.getPreEmitDiagnostics(program).map(item => ts.flattenDiagnosticMessageText(item.messageText, '\n'))).toEqual([]);
  const checker = program.getTypeChecker(), file = program.getSourceFile(probe)!;
  const declaration = (file.statements[0] as ts.VariableStatement).declarationList.declarations[0];
  const describe = (type: ts.Type): Shape => {
    if (type.getCallSignatures().length) return 'function';
    if (type.flags & ts.TypeFlags.NumberLike) return 'number';
    if (type.flags & ts.TypeFlags.StringLike) return 'string';
    return Object.fromEntries(type.getProperties().map(property => [property.name, describe(checker.getTypeOfSymbolAtLocation(property, declaration))]));
  };
  expect(describe(checker.getTypeAtLocation(declaration.name))).toEqual(runtime);
});
