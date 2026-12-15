import { afterEach, describe, expect, it } from 'vitest';
import { newLayer, newProject, type Project, type Vector } from '../packages/document/src';
import {
  RemoteClient, RemoteHost,
  type ClientEditor, type HostEditor, type HostTransport, type RemoteSocket, type SharedDocument, type SocketEvents,
} from '../apps/editor/src/remote-session';
import type { ClientMessage, HostMessage } from '../apps/editor/src/remote-sync';

// The PC and tablets as the editor runs them (RemoteHost, RemoteClient and their background
// cores), joined by a network that delivers every message in order a moment later.

const shape = (id: string, x = 0): Vector => ({
  id, kind: 'polygon', x, y: 0, width: 3, height: 5, rotation: 0, fill: '#123456', stroke: '#000000', strokeWidth: 0,
  points: [], contours: [[{ x: 1, y: 2 }, { x: 2, y: 3 }, { x: 3, y: 1 }]],
});

/** Two layers; the first has keyframes at 0, 4 and 8 with `perKey` shapes each. */
function animation(perKey = 3): Project {
  const project = newProject('Test');
  project.id = 'doc';
  const ink = project.layers[0];
  ink.id = 'ink';
  ink.keys = [0, 4, 8].map(frame => ({ frame, shapes: Array.from({ length: perKey }, (_, i) => shape(`k${frame}-${i}`, i)) }));
  const back = newLayer('Back');
  back.id = 'back';
  back.keys[0].shapes.push(shape('back-0'));
  project.layers.push(back);
  return project;
}
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** Timers and messages still on their way. `quiet` waits until there are none. */
const pending = { count: 0 };
const timers = new Set<ReturnType<typeof setTimeout>>();
function later(run: () => void, delay = 0) {
  pending.count++;
  const timer = setTimeout(() => { timers.delete(timer); pending.count--; run(); }, delay);
  timers.add(timer);
}
async function quiet() {
  for (let calm = 0; calm < 5;) {
    await new Promise(resolve => setTimeout(resolve, 1));
    calm = pending.count ? 0 : calm + 1;
  }
}
afterEach(() => { for (const timer of timers) clearTimeout(timer); timers.clear(); pending.count = 0; });

/** Records which of an editor's project objects were read, to show what a sync left alone. */
function watched() {
  const read = new Set<object>(), views = new WeakMap<object, object>(), targets = new WeakMap<object, object>();
  let watching = true;
  const view = <T>(value: T): T => {
    if (typeof value !== 'object' || value === null || targets.has(value)) return value;
    let made = views.get(value);
    if (!made) {
      made = new Proxy(value, {
        get(target, key, receiver) {
          if (watching) read.add(target);
          return view(Reflect.get(target, key, receiver));
        },
      });
      views.set(value, made);
      targets.set(made, value);
    }
    return made as T;
  };
  return {
    view, read,
    /** The editor's own work on its project is not what is measured. */
    unwatched<T>(run: () => T): T { watching = false; try { return run(); } finally { watching = true; } },
    raw: <T extends object>(value: T) => (targets.get(value) ?? value) as T,
  };
}

/** What an editor gives live sync: its project, its JSON text, and a place for the other device's edits. */
function editor(start: Project | undefined) {
  const watch = watched();
  const texts = new WeakMap<object, string>();
  const state = {
    project: start && watch.view(start), adopted: [] as string[], busy: false, settled: true,
    sync: undefined as (() => boolean) | undefined, retries: 0,
  };
  let waiting = false;
  const resync = () => {
    if (waiting) return;
    waiting = true;
    later(() => { waiting = false; if (state.sync && !state.sync()) { state.retries++; resync(); } }, 2);
  };
  const documents = (): SharedDocument[] | undefined => {
    const project = state.project;
    if (!project || !state.settled) return;
    // The editor keeps its project's text (App.svelte: projectRenderSignature).
    let json = texts.get(project);
    if (json === undefined) texts.set(project, json = watch.unwatched(() => JSON.stringify(project)));
    return [{ id: 'doc', name: watch.unwatched(() => project.name), project, json }];
  };
  const shared = {
    retry: resync,
    documents,
    canAdopt: () => !state.busy,
    adopt(_doc: string, project: Project, label: string) {
      state.project = project;
      state.adopted.push(label);
      later(() => state.sync?.());
    },
  };
  return {
    state, watch, shared,
    /** The project as plain data. */
    plain: () => watch.unwatched(() => copy(state.project!)),
    /** An edit on this device: a changed copy of its project, shared at once. */
    edit(change: (project: Project) => void) {
      const next = watch.unwatched(() => copy(state.project!));
      change(next);
      state.project = watch.view(next);
      state.sync?.();
    },
  };
}

function network() {
  const sockets = new Map<number, SocketEvents>();
  const wire: ({ to: number | null; except: number | null } & HostMessage | { from: number } & ClientMessage)[] = [];
  let deliver: Parameters<HostTransport['listen']>[0] | undefined, next = 0;
  /** Runs just after the PC took a message from a tablet, while it works on it in the background. */
  const hooks: { received?: () => void } = {};
  const status = { running: false, port: 1, urls: [], qrSvg: null, clients: 0 };
  const transport: HostTransport = {
    invoke<T>(command: string, args: Record<string, unknown> = {}) {
      if (command === 'web_server_start') status.running = true;
      if (command === 'web_server_stop') status.running = false;
      if (command === 'web_server_send') {
        const { client, except, message } = args as { client: number | null; except: number | null; message: string };
        wire.push({ to: client, except, ...(JSON.parse(message) as HostMessage) });
        for (const [id, events] of sockets) if ((client === null || client === id) && except !== id) later(() => events.message(message));
        return Promise.resolve(undefined as T);
      }
      return Promise.resolve({ ...status } as T);
    },
    listen(handler) {
      deliver = handler;
      return Promise.resolve(() => { deliver = undefined; });
    },
  };
  /** `older`: a browser of a build from before packed operations; it neither offers nor hears of them. */
  const socket = (events: SocketEvents, older = false): RemoteSocket => {
    const id = ++next;
    let open = false;
    const without = (text: string) => {
      const message = JSON.parse(text) as { t: string; delta?: 1 };
      if (message.t !== 'hello' && message.t !== 'welcome') return text;
      delete message.delta;
      return JSON.stringify(message);
    };
    const heard: SocketEvents = older ? { ...events, message: text => events.message(without(text)) } : events;
    later(() => { sockets.set(id, heard); open = true; deliver?.({ kind: 'connect', client: id }); events.open(); });
    return {
      get open() { return open; },
      send(sent) {
        const text = older ? without(sent) : sent;
        wire.push({ from: id, ...(JSON.parse(text) as ClientMessage) });
        later(() => { deliver?.({ kind: 'message', client: id, message: text }); hooks.received?.(); });
      },
      close() { open = false; sockets.delete(id); },
    };
  };
  return { transport, socket, wire, hooks };
}

/** The PC sharing `start`, and `tablets` browsers that opened it; the last `older` of them run an older build. */
async function session(start: Project, tablets = 1, older = 0) {
  const net = network();
  const pc = editor(start);
  const hostEditor: HostEditor = {
    ...pc.shared, save: () => Promise.resolve(undefined), readAudio: () => Promise.reject(Error('none')), changed() {},
  };
  const host = new RemoteHost(hostEditor, net.transport);
  pc.state.sync = () => host.sync();
  await host.start(1);
  host.sync();
  const devices = Array.from({ length: tablets }, (_, at) => {
    const tablet = editor(undefined);
    const clientEditor: ClientEditor = {
      ...tablet.shared,
      open(doc) { tablet.state.project = tablet.watch.view(doc.project); },
      close() { tablet.state.project = undefined; },
      connection() {}, saved() {},
    };
    const client = new RemoteClient(clientEditor, { socket: events => net.socket(events, at >= tablets - older) });
    tablet.state.sync = () => client.sync();
    client.connect();
    return tablet;
  });
  await quiet();
  return { net, pc, host, tablets: devices, tablet: devices[0] };
}
const key = (project: Project, frame: number, layer = 'ink') => project.layers.find(row => row.id === layer)!.keys.find(k => k.frame === frame)!;
const ids = (project: Project, frame: number, layer = 'ink') => key(project, frame, layer).shapes.map(item => item.id);

describe('live sync between the PC and tablets', () => {
  it('opens the PC\'s project on a tablet and carries strokes both ways', async () => {
    const { pc, tablet } = await session(animation());
    expect(tablet.plain()).toEqual(pc.plain());
    tablet.edit(project => { key(project, 4).shapes.push(shape('from-tablet')); });
    await quiet();
    expect(ids(pc.plain(), 4)).toContain('from-tablet');
    expect(pc.state.adopted).toEqual(['Edit from tablet']);
    pc.edit(project => { key(project, 8).shapes.push(shape('from-pc')); });
    await quiet();
    expect(ids(tablet.plain(), 8)).toContain('from-pc');
    expect(tablet.plain()).toEqual(pc.plain());
  });

  it('answers a tablet\'s own stroke with a short note, and the tablet does not take its project again', async () => {
    const { net, pc, tablet } = await session(animation());
    const before = tablet.state.project;
    tablet.edit(project => { key(project, 0).shapes.push(shape('mine')); });
    const drawn = tablet.state.project;
    await quiet();
    // The device that drew keeps the very project it has: nothing is adopted or rebuilt.
    expect(tablet.state.adopted).toEqual([]);
    expect(tablet.state.project).toBe(drawn);
    expect(drawn).not.toBe(before);
    const answer = net.wire.find(message => 'to' in message && message.t === 'update' && message.to !== null);
    expect(answer).toMatchObject({ t: 'update', ops: [], same: 1, seq: 1 });
    expect(JSON.stringify(answer).length).toBeLessThan(200);
    // The PC's own stroke is not sent back to it either.
    pc.state.adopted.length = 0;
    const shown = (pc.edit(project => { key(project, 0).shapes.push(shape('pc-own')); }), pc.state.project);
    await quiet();
    expect(pc.state.adopted).toEqual([]);
    expect(pc.state.project).toBe(shown);
    expect(tablet.plain()).toEqual(pc.plain());
  });

  it('sends one stroke as the change inside its keyframe', async () => {
    const { net, tablet, pc } = await session(animation(200));
    net.wire.length = 0;
    tablet.edit(project => { key(project, 4).shapes.push(shape('small')); });
    await quiet();
    pc.edit(project => { key(project, 8).shapes.push(shape('small-too')); });
    await quiet();
    const sizes = net.wire.map(message => JSON.stringify(message).length);
    expect(Math.max(...sizes)).toBeLessThan(JSON.stringify(key(pc.plain(), 4)).length / 20);
  });

  it('keeps edits two devices made at the same time on different keyframes', async () => {
    const { pc, tablet } = await session(animation());
    tablet.edit(project => { key(project, 0).shapes.push(shape('tablet-0')); });
    pc.edit(project => { key(project, 8).shapes.push(shape('pc-8')); project.layers[1].name = 'Renamed'; });
    await quiet();
    const end = pc.plain();
    expect(ids(end, 0)).toContain('tablet-0');
    expect(ids(end, 8)).toContain('pc-8');
    expect(end.layers[1].name).toBe('Renamed');
    expect(tablet.plain()).toEqual(end);
  });

  it('asks for the whole keyframe when both devices changed it, and the later edit replaces it whole', async () => {
    const { net, pc, tablet } = await session(animation());
    tablet.edit(project => { key(project, 4).shapes.push(shape('tablet')); });
    pc.edit(project => { key(project, 4).shapes.push(shape('pc')); });
    await quiet();
    expect(net.wire.some(message => 'to' in message && message.t === 'resend')).toBe(true);
    expect(net.wire.some(message => 'from' in message && message.t === 'edit' && message.full)).toBe(true);
    // A keyframe is never a mix of two devices' artwork.
    const end = pc.plain();
    expect(ids(end, 4)).toContain('tablet');
    expect(ids(end, 4)).not.toContain('pc');
    expect(tablet.plain()).toEqual(end);
    expect(pc.state.adopted).toEqual(['Edit from tablet']);
  });

  it('merges a tablet edit again when the PC\'s project changed while the edit was worked out', async () => {
    const { net, pc, tablet } = await session(animation());
    let strokes = 0;
    net.hooks.received = () => {
      // A PC stroke lands right after the tablet's edit arrived, before its merge comes back.
      if (strokes++ === 0) pc.edit(project => { key(project, 8).shapes.push(shape('pc-late')); });
    };
    tablet.edit(project => { key(project, 0).shapes.push(shape('tablet')); });
    await quiet();
    const end = pc.plain();
    expect(ids(end, 0)).toContain('tablet');
    expect(ids(end, 8)).toContain('pc-late');
    expect(pc.state.adopted).toEqual(['Edit from tablet']);
    expect(tablet.plain()).toEqual(end);
  });

  it('holds a tablet edit while the PC is busy and applies it afterwards', async () => {
    const { pc, tablet } = await session(animation());
    pc.state.busy = true;
    tablet.edit(project => { key(project, 0).shapes.push(shape('waits')); });
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(ids(pc.plain(), 0)).not.toContain('waits');
    expect(pc.state.retries).toBeGreaterThan(0);
    pc.state.busy = false;
    await quiet();
    expect(ids(pc.plain(), 0)).toContain('waits');
    expect(tablet.state.adopted).toEqual([]);
    expect(tablet.plain()).toEqual(pc.plain());
  });

  it('shares nothing mid-stroke and catches up when the stroke ends', async () => {
    const { pc, tablet } = await session(animation());
    tablet.state.settled = false;
    pc.edit(project => { key(project, 8).shapes.push(shape('while-drawing')); });
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(tablet.state.adopted).toEqual([]);
    tablet.state.settled = true;
    tablet.edit(project => { key(project, 0).shapes.push(shape('stroke')); });
    await quiet();
    expect(ids(pc.plain(), 0)).toContain('stroke');
    expect(ids(tablet.plain(), 8)).toContain('while-drawing');
    expect(tablet.plain()).toEqual(pc.plain());
  });

  it('carries edits between two tablets through the PC', async () => {
    const { pc, tablets: [first, second] } = await session(animation(), 2);
    first.edit(project => { key(project, 0).shapes.push(shape('first')); });
    second.edit(project => { key(project, 8).shapes.push(shape('second')); });
    await quiet();
    const end = pc.plain();
    expect(ids(end, 0)).toContain('first');
    expect(ids(end, 8)).toContain('second');
    expect(first.plain()).toEqual(end);
    expect(second.plain()).toEqual(end);
  });

  it('rejects an edit that would leave the project invalid and puts the tablet back on the PC\'s version', async () => {
    const { net, pc, tablet } = await session(animation());
    const before = pc.plain();
    tablet.edit(project => { project.width = -5; });
    await quiet();
    expect(pc.plain()).toEqual(before);
    expect(pc.state.adopted).toEqual([]);
    expect(net.wire.some(message => 'to' in message && message.t === 'snapshot' && !!message.reason)).toBe(true);
    expect(tablet.plain()).toEqual(before);
  });
});

describe('a stroke into a large paint shape', () => {
  const outline = (count: number, seed = 1) => Array.from({ length: count }, (_, i) => ({
    x: Math.round(Math.sin(i * 0.37 + seed) * 4000) / 10 + i, y: Math.round(Math.cos(i * 0.21 + seed) * 4000) / 10 - i,
  }));
  const paint = (id: string, points: { x: number; y: number }[]): Vector => ({ ...shape(id), contours: [points] });
  /** The keyframe at frame 4 holds one large merged paint shape, as after many strokes. */
  const painted = () => {
    const project = animation();
    key(project, 4).shapes.push(paint('m0', outline(3000)));
    return project;
  };
  /** A stroke merges into the paint: the shape comes back under a new id with a little more outline. */
  const stroke = (project: Project, to: string, seed: number) => {
    const shapes = key(project, 4).shapes, old = shapes.find(item => item.id.startsWith('m'))!, points = old.contours![0];
    shapes[shapes.indexOf(old)] = paint(to, [...points.slice(0, 1200), ...outline(40, seed), ...points.slice(1230)]);
  };
  const sizes = (wire: Awaited<ReturnType<typeof session>>['net']['wire']) => wire.map(message => JSON.stringify(message).length);

  it('travels as what the stroke added, from a tablet and from the PC, and every device ends up the same', async () => {
    const { net, pc, tablets } = await session(painted(), 2);
    const whole = JSON.stringify(key(pc.plain(), 4)).length;
    expect(whole).toBeGreaterThan(40_000);
    net.wire.length = 0;
    for (let i = 1; i <= 4; i++) {
      tablets[0].edit(project => stroke(project, `m${i}`, i));
      await quiet();
    }
    pc.edit(project => stroke(project, 'm5', 5));
    await quiet();
    tablets[1].edit(project => stroke(project, 'm6', 6));
    await quiet();
    // Six strokes: no message came near the size of the shape they went into.
    expect(net.wire.filter(message => message.t === 'edit').length).toBe(5);
    expect(net.wire.some(message => message.t === 'resend' || message.t === 'snapshot' || message.t === 'resync')).toBe(false);
    expect(Math.max(...sizes(net.wire))).toBeLessThan(whole / 8);
    const end = pc.plain();
    expect(ids(end, 4)).toContain('m6');
    expect(key(end, 4).shapes.at(-1)!.contours![0].length).toBe(3000 + 6 * 10);
    expect(tablets[0].plain()).toEqual(end);
    expect(tablets[1].plain()).toEqual(end);
  });

  it('is sent whole by the PC while a browser of an older build is connected, and by that browser', async () => {
    const { net, pc, tablets } = await session(painted(), 2, 1);
    const whole = JSON.stringify(key(pc.plain(), 4)).length;
    net.wire.length = 0;
    // The newer tablet packs what it sends; what the PC passes on must be readable by the older one.
    tablets[0].edit(project => stroke(project, 'm1', 1));
    await quiet();
    pc.edit(project => stroke(project, 'm2', 2));
    await quiet();
    // The older tablet sends whole values, as it always did.
    tablets[1].edit(project => stroke(project, 'm3', 3));
    await quiet();
    const fromPc = net.wire.filter(message => 'to' in message && message.t === 'update' && !('same' in message && message.same));
    expect(fromPc.length).toBe(3);
    for (const message of fromPc) {
      expect(JSON.stringify(message)).not.toContain('"c":');
      expect(JSON.stringify(message).length).toBeGreaterThan(whole / 2);
    }
    const edits = net.wire.filter(message => message.t === 'edit').map(message => JSON.stringify(message));
    expect(edits[0]).toContain('"c":');
    expect(edits[1]).not.toContain('"c":');
    expect(tablets[0].plain()).toEqual(pc.plain());
    expect(tablets[1].plain()).toEqual(pc.plain());
    expect(ids(pc.plain(), 4)).toContain('m3');
  });
});

describe('what one stroke costs the editor\'s thread', () => {
  // Every object of the editor's project that live sync reads is recorded. Work on the whole
  // project (comparing, copying, checking) would read all of them.
  const untouched = (device: ReturnType<typeof editor>, objects: object[]) =>
    objects.filter(object => device.watch.read.has(device.watch.raw(object))).length;
  /** The artwork outside one keyframe. (Finding the keyframe looks at its layer's other keyframes, not inside them.) */
  const others = (project: Project, frame: number) => project.layers.flatMap(layer =>
    layer.keys.flatMap(k => layer.id === 'ink' && k.frame === frame ? [] : [k.shapes, ...k.shapes]));

  it('reads none of the project for a device\'s own stroke', async () => {
    const { pc, tablet } = await session(animation(400));
    for (const device of [tablet, pc]) {
      device.edit(project => { key(project, 4).shapes.push(shape('own-' + (device === pc ? 'pc' : 'tablet'))); });
      device.watch.read.clear();
      await quiet();
      expect(device.watch.read.size).toBe(0);
    }
    expect(tablet.plain()).toEqual(pc.plain());
  });

  it('takes the other device\'s stroke by replacing only what it changed', async () => {
    const { pc, tablet } = await session(animation(400));
    for (const [from, to] of [[tablet, pc], [pc, tablet]] as const) {
      const before = to.state.project!;
      const kept = to.watch.unwatched(() => ({
        layer: before.layers[1], keys: [key(before, 0), key(before, 8)], shapes: [...key(before, 4).shapes],
        rest: others(before, 4),
      }));
      to.watch.read.clear();
      from.edit(project => { key(project, 4).shapes.push(shape('stroke-' + (from === pc ? 'pc' : 'tablet'))); });
      await quiet();
      const after = to.state.project!;
      expect(to.state.adopted.length).toBe(1);
      to.state.adopted.length = 0;
      // No artwork outside the changed keyframe was read at all...
      expect(untouched(to, kept.rest)).toBe(0);
      to.watch.unwatched(() => {
        // ...and everything the stroke left alone is the same object as before.
        expect(after).not.toBe(before);
        expect(after.layers[1]).toBe(kept.layer);
        expect([key(after, 0), key(after, 8)]).toEqual(kept.keys);
        expect(key(after, 0)).toBe(kept.keys[0]);
        expect(key(after, 8)).toBe(kept.keys[1]);
        const shapes = key(after, 4).shapes;
        expect(shapes.length).toBe(kept.shapes.length + 1);
        expect(kept.shapes.every((item, i) => shapes[i] === item)).toBe(true);
      });
    }
    expect(tablet.plain()).toEqual(pc.plain());
  });

  it('reads the same few objects however large the rest of the project is', async () => {
    const reads = async (perKey: number) => {
      const { pc, tablet } = await session(animation(perKey));
      pc.watch.read.clear();
      // The stroke goes on the small second layer; the big keyframes are elsewhere.
      tablet.edit(project => { key(project, 0, 'back').shapes.push(shape('stroke')); });
      await quiet();
      expect(ids(pc.plain(), 0, 'back')).toContain('stroke');
      return pc.watch.read.size;
    };
    expect(await reads(500)).toBe(await reads(5));
  });
});

describe('Insert Frame and Remove Frame', () => {
  const sizes = (wire: Awaited<ReturnType<typeof session>>['net']['wire']) => wire.map(message => JSON.stringify(message).length);
  /** Insert Frame at frame 2: the keyframes at 4 and 8 move one frame on. */
  const shift = (by: number) => (project: Project) => {
    for (const item of project.layers[0].keys) if (item.frame > 2) item.frame += by;
  };

  it('travel as frame numbers, and the other device keeps the artwork it has', async () => {
    const { net, pc, tablets } = await session(animation(400), 2);
    const whole = JSON.stringify(key(pc.plain(), 4)).length;
    expect(whole).toBeGreaterThan(60_000);
    net.wire.length = 0;
    const kept = pc.watch.unwatched(() => pc.state.project!.layers[0].keys.map(item => item.shapes));
    tablets[0].edit(shift(1));
    await quiet();
    expect(Math.max(...sizes(net.wire))).toBeLessThan(500);
    expect(pc.plain().layers[0].keys.map(item => item.frame)).toEqual([0, 5, 9]);
    // The PC shows the shifted keyframes with the shapes it already held.
    pc.watch.unwatched(() => pc.state.project!.layers[0].keys.forEach((item, i) => expect(item.shapes).toBe(kept[i])));
    expect(tablets[1].plain()).toEqual(pc.plain());
    // Remove Frame on the PC brings them back, on both tablets.
    pc.edit(shift(-1));
    await quiet();
    expect(Math.max(...sizes(net.wire))).toBeLessThan(500);
    expect(net.wire.some(message => message.t === 'resend' || message.t === 'snapshot' || message.t === 'resync')).toBe(false);
    expect(tablets[0].plain().layers[0].keys.map(item => item.frame)).toEqual([0, 4, 8]);
    expect(tablets[0].plain()).toEqual(pc.plain());
    expect(tablets[1].plain()).toEqual(pc.plain());
  });

  it('are sent as whole keyframes while a browser of an older build is connected', async () => {
    const { net, pc, tablets } = await session(animation(400), 2, 1);
    const whole = JSON.stringify(key(pc.plain(), 4)).length;
    net.wire.length = 0;
    pc.edit(shift(1));
    await quiet();
    tablets[1].edit(shift(1));
    await quiet();
    expect(net.wire.every(message => !JSON.stringify(message).includes('"m":'))).toBe(true);
    expect(Math.max(...sizes(net.wire))).toBeGreaterThan(whole);
    expect(pc.plain().layers[0].keys.map(item => item.frame)).toEqual([0, 6, 10]);
    expect(tablets[0].plain()).toEqual(pc.plain());
    expect(tablets[1].plain()).toEqual(pc.plain());
  });
});
