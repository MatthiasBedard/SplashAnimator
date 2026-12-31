import { describe, expect, it } from 'vitest';
import { newProject, type Project } from '../packages/document/src/index';
import { ClientCore } from '../apps/editor/src/remote-client-core';
import { HostCore } from '../apps/editor/src/remote-host-core';
import { prepareTimelineRowInsertions } from '../apps/editor/src/timeline-keyframe';
import { applyShared, applyOps, ClientDocument, diffProjects, HostDocument, packOps, ResendNeeded, resolveOps, sameJson, StaleDelta, unpackOps, type HostMessage, type SyncOp } from '../apps/editor/src/remote-sync';

const shape = (id: string, x = 0) => ({ id, kind: 'rect', x, y: 0, width: 10, height: 10 });
function project(): Project {
  return {
    schemaVersion: 82, id: 'p', name: 'Test', width: 100, height: 100, fps: 24, background: '#fff', duration: 10,
    assets: [],
    layers: [
      { id: 'a', name: 'A', visible: true, locked: false, keys: [{ frame: 0, shapes: [shape('s1')] }] },
      { id: 'b', name: 'B', visible: true, locked: false, keys: [{ frame: 0, shapes: [] }, { frame: 5, shapes: [] }] },
    ],
  } as unknown as Project;
}
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v));
const noCheck = () => {};

describe('remote sync change messages', () => {
  it('describes an edit as keyframe-sized changes and replays it exactly', () => {
    const before = project(), after = clone(before);
    (after.layers[1].keys[1].shapes as unknown[]).push(shape('s2'));
    after.layers[0].name = 'Ink';
    const ops = diffProjects(before, after);
    expect(ops).toEqual([
      { p: ['layers', { k: 'a' }, 'name'], v: 'Ink' },
      { p: ['layers', { k: 'b' }, 'keys', { k: 5 }], v: after.layers[1].keys[1] },
    ]);
    expect(applyOps(before, ops)).toEqual(after);
    expect(diffProjects(before, clone(before))).toEqual([]);
  });

  it('replays inserts, deletes and reordering of layers', () => {
    const before = project(), after = clone(before);
    after.layers.reverse();
    after.layers.splice(1, 0, { id: 'c', name: 'C', visible: true, locked: false, keys: [{ frame: 0, shapes: [] }] } as never);
    after.layers = after.layers.filter(layer => layer.id !== 'a');
    after.guides = [{ id: 'g', axis: 'x', position: 4 }];
    expect(applyOps(before, diffProjects(before, after))).toEqual(after);
  });

  it('keeps edits from two devices on different keyframes', () => {
    const start = project();
    const host = new HostDocument('doc', start), client = new ClientDocument('doc', start, host.rev);
    // The tablet draws on layer B while the PC renames layer A.
    const tablet = clone(start);
    (tablet.layers[1].keys[0].shapes as unknown[]).push(shape('t1'));
    const edit = client.nextEdit(tablet)!;
    const pc = clone(start);
    pc.layers[0].name = 'Renamed';
    const local = host.publishLocal(pc)!;
    // The PC's own change reaches the tablet before its edit is answered.
    const shown = client.receive(tablet, { t: 'update', doc: 'doc', rev: host.rev, ops: local, origin: 'host' }, 'me');
    expect(shown.layers[0].name).toBe('Renamed');
    expect(shown.layers[1].keys[0].shapes).toHaveLength(1);
    const merged = host.merge(pc, edit.ops, noCheck);
    expect(merged.project.layers[0].name).toBe('Renamed');
    expect(merged.project.layers[1].keys[0].shapes).toHaveLength(1);
    const final = client.receive(shown, { t: 'update', doc: 'doc', rev: merged.rev, ops: merged.ops, origin: 'me', seq: edit.seq }, 'me');
    expect(final).toEqual(merged.project);
    expect(client.waiting).toBe(false);
    expect(client.nextEdit(final)).toBeUndefined();
  });

  it('sends edits made while one is in flight after the answer', () => {
    const start = project();
    const host = new HostDocument('doc', start), client = new ClientDocument('doc', start, 0);
    const first = clone(start);
    first.layers[0].name = 'One';
    const edit = client.nextEdit(first)!;
    const second = clone(first);
    second.layers[1].name = 'Two';
    expect(client.nextEdit(second)).toBeUndefined();
    const merged = host.merge(start, edit.ops, noCheck);
    const shown = client.receive(second, { t: 'update', doc: 'doc', rev: merged.rev, ops: merged.ops, origin: 'me', seq: edit.seq }, 'me');
    expect(shown.layers.map(layer => layer.name)).toEqual(['One', 'Two']);
    const next = client.nextEdit(shown)!;
    expect(next.ops).toEqual([{ p: ['layers', { k: 'b' }, 'name'], v: 'Two' }]);
  });

  it('lets a deletion win over an edit inside what it deleted', () => {
    const start = project(), deleted = clone(start);
    deleted.layers = deleted.layers.filter(layer => layer.id !== 'b');
    const edited = clone(start);
    edited.layers[1].name = 'Late';
    const after = applyOps(deleted, diffProjects(start, edited));
    expect(after.layers.map(layer => layer.id)).toEqual(['a']);
  });

  it('rejects a merge that fails validation without changing the shared state', () => {
    const start = project(), host = new HostDocument('doc', start), bad = clone(start);
    bad.width = -1;
    expect(() => host.merge(start, diffProjects(start, bad), p => { if (p.width < 0) throw Error('width'); })).toThrow('width');
    expect(host.rev).toBe(0);
    expect(host.shared).toEqual(start);
  });
});

describe('compact keyframe changes', () => {
  const busy = () => {
    const start = project();
    start.layers[0].keys[0].shapes = Array.from({ length: 200 }, (_, i) => shape(`s${i}`, i)) as never;
    return start;
  };

  it('sends one new shape instead of the whole keyframe and rebuilds it exactly', () => {
    const start = busy(), after = clone(start);
    (after.layers[0].keys[0].shapes as unknown[]).push(shape('new', 7));
    const ops = diffProjects(start, after, true);
    expect(ops).toEqual([{ p: ['layers', { k: 'a' }, 'keys', { k: 0 }], x: [{ p: ['shapes', { k: 'new' }], v: shape('new', 7) }] }]);
    expect(JSON.stringify(ops).length).toBeLessThan(JSON.stringify(diffProjects(start, after)).length / 20);
    expect(applyOps(start, ops)).toEqual(after);
    expect(resolveOps(ops, start)).toEqual(diffProjects(start, after));
  });

  it('round-trips a browser stroke through the host with compact messages', () => {
    const start = busy(), host = new HostDocument('d', start), client = new ClientDocument('d', start, host.rev);
    const drawn = clone(start);
    (drawn.layers[0].keys[0].shapes as unknown[]).push(shape('t1'));
    const edit = client.nextEdit(drawn)!;
    expect(edit.ops[0]).toHaveProperty('x');
    const merged = host.merge(start, edit.ops, noCheck, edit.base);
    expect(merged.project).toEqual(drawn);
    expect(merged.ops[0]).toHaveProperty('x');
    const shown = client.receive(drawn, { t: 'update', doc: 'd', rev: merged.rev, ops: merged.ops, origin: 'me', seq: edit.seq }, 'me');
    expect(shown).toEqual(drawn);
    expect(client.nextEdit(shown)).toBeUndefined();
  });

  it('asks for the whole keyframe when the PC changed it in the meantime, and keeps the later edit whole', () => {
    const start = busy(), host = new HostDocument('d', start), client = new ClientDocument('d', start, host.rev);
    const drawn = clone(start);
    (drawn.layers[0].keys[0].shapes as unknown[]).push(shape('tablet'));
    const edit = client.nextEdit(drawn)!;
    const pc = clone(start);
    (pc.layers[0].keys[0].shapes as unknown[]).push(shape('pc'));
    host.publishLocal(pc);
    expect(() => host.merge(pc, edit.ops, noCheck, edit.base)).toThrow(ResendNeeded);
    const again = client.resend(edit.seq)!;
    expect(again.full).toBe(true);
    const merged = host.merge(pc, again.ops, noCheck, again.base);
    // A keyframe is replaced as a whole: the later edit's artwork wins.
    expect(merged.project.layers[0].keys[0].shapes.map(item => item.id)).toContain('tablet');
    expect(merged.project.layers[0].keys[0].shapes.map(item => item.id)).not.toContain('pc');
  });

  it('takes a short confirmation for an edit that landed as sent', () => {
    const start = busy(), host = new HostDocument('d', start), client = new ClientDocument('d', start, host.rev);
    const drawn = clone(start);
    (drawn.layers[0].keys[0].shapes as unknown[]).push(shape('t1'));
    const edit = client.nextEdit(drawn)!;
    const merged = host.merge(start, edit.ops, noCheck, edit.base);
    expect(merged.ops).toEqual(edit.ops);
    const shown = client.receive(drawn, { t: 'update', doc: 'd', rev: merged.rev, ops: [], origin: 'me', seq: edit.seq, same: 1 }, 'me');
    expect(shown).toBe(drawn);
    expect(client.waiting).toBe(false);
    // The client's version now matches the PC's: the next edit builds on it.
    const more = clone(drawn);
    more.layers[1].name = 'Next';
    const next = client.nextEdit(more)!;
    expect(next.ops).toEqual([{ p: ['layers', { k: 'b' }, 'name'], v: 'Next' }]);
    expect(host.merge(merged.project, next.ops, noCheck, next.base).project).toEqual(more);
  });

  it('compares JSON values like JSON.stringify does', () => {
    expect(sameJson({ a: 1, b: undefined }, { a: 1 })).toBe(true);
    expect(sameJson([1, { x: [2] }], [1, { x: [2] }])).toBe(true);
    expect(sameJson({ a: 1 }, { a: 1, b: 2 })).toBe(false);
    expect(sameJson([1], { 0: 1 })).toBe(false);
  });
});

describe('packed operations: a grown shape travels as what was added', () => {
  const outline = (count: number, seed = 1) => Array.from({ length: count }, (_, i) => ({
    x: Math.round(Math.sin(i * 0.37 + seed) * 4000) / 10 + i, y: Math.round(Math.cos(i * 0.21 + seed) * 4000) / 10 - i,
  }));
  const paint = (id: string, points: unknown[]) => ({
    id, kind: 'polygon', x: 0, y: 0, width: 3, height: 5, rotation: 0, fill: '#123456', stroke: '#000000', strokeWidth: 0, points: [], contours: [points],
  });
  /** A project the PC's check accepts, with one large paint shape. */
  const painted = () => {
    const start = newProject('Test');
    start.layers[0].id = 'a';
    start.layers[0].keys[0].shapes = [paint('s1', outline(3)), paint('m1', outline(3000))] as never;
    return start;
  };
  /** A stroke merges into the paint: one new shape with a new id, mostly the old outline. */
  const stroke = (before: Project, from: string, to: string, seed: number) => {
    const after = clone(before), shapes = after.layers[0].keys[0].shapes as unknown as ReturnType<typeof paint>[];
    const old = shapes.find(item => item.id === from)!, points = old.contours[0];
    shapes[shapes.indexOf(old)] = paint(to, [...points.slice(0, 1200), ...outline(40, seed), ...points.slice(1230)]);
    return after;
  };
  const size = (value: unknown) => JSON.stringify(value).length;

  it('packs the new outline as pieces of the keyframe both sides hold and rebuilds it exactly', () => {
    const start = painted(), after = stroke(start, 'm1', 'm2', 9);
    const ops = diffProjects(start, after, true), packed = packOps(ops, start);
    expect(size(ops)).toBeGreaterThan(40_000);
    expect(size(packed)).toBeLessThan(size(ops) / 20);
    expect(unpackOps(clone(packed), clone(start))).toEqual(ops);
    expect(applyOps(start, unpackOps(packed, start))).toEqual(after);
    // Neither the operations nor the project were changed by packing.
    expect(ops).toEqual(diffProjects(start, after, true));
  });

  it('leaves small and unrelated values as they are', () => {
    const start = painted(), after = clone(start);
    (after.layers[0].keys[0].shapes as unknown[]).push(shape('new'), paint('other', outline(900, 5)));
    after.name = 'Renamed';
    const ops = diffProjects(start, after, true);
    expect(packOps(ops, start)).toBe(ops);
    expect(unpackOps(ops, start)).toEqual(ops);
  });

  it('refuses packed operations that were made against another version of the keyframe', () => {
    const start = painted(), packed = packOps(diffProjects(start, stroke(start, 'm1', 'm2', 9), true), start);
    const moved = clone(start);
    moved.layers[0].keys[0].shapes[0].x = 1;
    expect(() => unpackOps(packed, moved)).toThrow(StaleDelta);
    const gone = clone(start);
    gone.layers[0].id = 'other';
    expect(() => unpackOps(packed, gone)).toThrow(StaleDelta);
    const forged = clone(packed) as { x: { c?: unknown[] }[] }[];
    forged[0].x.find(change => change.c)!.c = [0, 10_000_000];
    expect(() => unpackOps(forged as never, start)).toThrow(StaleDelta);
  });

  /** A tablet's worker and the PC's worker, with the editor of each as plain projects. */
  const pair = (delta: boolean) => {
    const start = painted(), host = new HostCore(), tablet = new ClientCore();
    host.handle({ t: 'local', doc: 'd', name: 'T', json: JSON.stringify(start) });
    const welcome = JSON.parse(host.handle({ t: 'welcome', you: '7', documents: [{ id: 'd', name: 'T' }], active: 'd' }).message!) as HostMessage;
    expect(welcome).toMatchObject({ t: 'welcome', delta: 1 });
    // An older PC does not say it reads packed operations.
    tablet.handle({ t: 'host', text: JSON.stringify(delta ? welcome : { ...welcome, delta: undefined }) });
    return { start, host, tablet };
  };
  const draw = (host: HostCore, tablet: ClientCore, pcProject: Project, drawn: Project, pack = true) => {
    const text = tablet.handle({ t: 'local', doc: 'd', json: JSON.stringify(drawn) }).edit!;
    const reply = host.handle({ t: 'edit', client: 7, doc: 'd', name: 'T', text, confirm: 'note', pack });
    const shown = applyShared(pcProject, JSON.parse(reply.ops!) as SyncOp[]);
    const done = host.handle({ t: 'commit', doc: 'd' });
    const answer = tablet.handle({ t: 'update', update: JSON.parse(done.origin!), mode: 'receive' });
    return { text, shown, done, answer };
  };

  it('carries stroke after stroke between the two workers, each at the size of the stroke', () => {
    const { start, host, tablet } = pair(true);
    let pc = start, drawn = start;
    for (let i = 2; i < 8; i++) {
      drawn = stroke(drawn, `m${i - 1}`, `m${i}`, i);
      const step = draw(host, tablet, pc, drawn);
      pc = step.shown;
      expect(step.text.length).toBeLessThan(6000);
      expect(pc).toEqual(drawn);
      // The tablet's own stroke: a short note. The other tablets: the stroke, packed.
      expect(JSON.parse(step.done.origin!)).toMatchObject({ ops: [], same: 1 });
      expect(step.done.others!.length).toBeLessThan(6000);
      expect(step.answer).toEqual({ ops: undefined, edit: undefined });
    }
    // Another tablet that heard every packed update holds the same project.
    expect(size(drawn)).toBeGreaterThan(40_000);
  });

  it('sends whole values to a PC that does not read packed operations, and to browsers that do not', () => {
    const { start, host, tablet } = pair(false);
    const drawn = stroke(start, 'm1', 'm2', 3);
    const step = draw(host, tablet, start, drawn, false);
    expect(step.text.length).toBeGreaterThan(40_000);
    expect(step.text).not.toContain('"c":');
    expect(step.done.others!.length).toBeGreaterThan(40_000);
    expect(step.done.others).not.toContain('"c":');
    expect(step.shown).toEqual(drawn);
    // The PC's own stroke, for browsers of an older build.
    const more = stroke(drawn, 'm2', 'm3', 4);
    const update = host.handle({ t: 'local', doc: 'd', name: 'T', json: JSON.stringify(more) }).update!;
    expect(update).not.toContain('"c":');
    expect(host.handle({ t: 'local', doc: 'd', name: 'T', json: JSON.stringify(stroke(more, 'm3', 'm4', 5)), pack: true }).update!.length).toBeLessThan(6000);
  });

  it('a PC stroke reaches the tablet packed and is shown as the plain change', () => {
    const { start, host, tablet } = pair(true);
    const pc = stroke(start, 'm1', 'm2', 3);
    const update = host.handle({ t: 'local', doc: 'd', name: 'T', json: JSON.stringify(pc), pack: true }).update!;
    expect(update.length).toBeLessThan(6000);
    const reply = tablet.handle({ t: 'update', update: JSON.parse(update), json: JSON.stringify(start), mode: 'receive' });
    expect(applyShared(start, JSON.parse(reply.ops!) as SyncOp[])).toEqual(pc);
  });

  it('asks for the edit in full when the PC changed the keyframe the packed values came from', () => {
    const { start, host, tablet } = pair(true);
    const text = tablet.handle({ t: 'local', doc: 'd', json: JSON.stringify(stroke(start, 'm1', 'm2', 3)) }).edit!;
    const pc = clone(start);
    pc.layers[0].keys[0].shapes[0].x = 77;
    const reply = host.handle({ t: 'edit', client: 7, doc: 'd', name: 'T', text, json: JSON.stringify(pc), confirm: 'note', pack: true });
    expect(JSON.parse(reply.resend!)).toMatchObject({ t: 'resend', seq: 1 });
    const again = tablet.handle({ t: 'resend', doc: 'd', seq: 1 }).edit!;
    expect(again).not.toContain('"c":');
    const taken = host.handle({ t: 'edit', client: 7, doc: 'd', name: 'T', text: again, confirm: 'note', pack: true });
    expect((applyShared(pc, JSON.parse(taken.ops!) as SyncOp[]).layers[0].keys[0].shapes as { id: string }[]).map(item => item.id)).toEqual(['s1', 'm2']);
  });

  it('a tablet that cannot rebuild an update asks for the document again and waits for it', () => {
    const { start, host, tablet } = pair(true);
    const pc = stroke(start, 'm1', 'm2', 3);
    const update = JSON.parse(host.handle({ t: 'local', doc: 'd', name: 'T', json: JSON.stringify(pc), pack: true }).update!) as Extract<HostMessage, { t: 'update' }>;
    const wrong = clone(update) as typeof update & { ops: { h?: number }[] };
    wrong.ops[0].h = 1;
    expect(tablet.handle({ t: 'update', update: wrong, mode: 'receive' })).toEqual({ settled: true, resync: true });
    // Until the snapshot arrives nothing is taken or sent.
    expect(tablet.handle({ t: 'update', update, mode: 'receive' })).toEqual({ settled: true });
    expect(tablet.handle({ t: 'local', doc: 'd', json: JSON.stringify(stroke(start, 'm1', 'mine', 8)) }).edit).toBeUndefined();
    tablet.handle({ t: 'host', text: host.handle({ t: 'snapshot', doc: 'd', name: 'T' }).message! });
    const next = stroke(pc, 'm2', 'm3', 4);
    const edit = tablet.handle({ t: 'local', doc: 'd', json: JSON.stringify(next) }).edit!;
    expect(edit.length).toBeLessThan(6000);
    const reply = host.handle({ t: 'edit', client: 7, doc: 'd', name: 'T', text: edit, confirm: 'note', pack: true });
    expect(applyShared(pc, JSON.parse(reply.ops!) as SyncOp[])).toEqual(next);
  });
});

describe('renumbered keyframes: a frame shift travels as frame numbers', () => {
  const outline = (count: number, seed: number) => Array.from({ length: count }, (_, i) => ({
    x: Math.round(Math.sin(i * 0.37 + seed) * 4000) / 10 + i, y: Math.round(Math.cos(i * 0.21 + seed) * 4000) / 10 - i,
  }));
  const paint = (id: string, points: unknown[]) => ({
    id, kind: 'polygon', x: 0, y: 0, width: 3, height: 5, rotation: 0, fill: '#123456', stroke: '#000000', strokeWidth: 0, points: [], contours: [points],
  });
  /** Eight keyframes of about 23 KB each, on frames 0, 2, 4... */
  const animated = () => {
    const start = newProject('Test');
    start.layers[0].id = 'a';
    start.duration = 40;
    start.layers[0].keys = Array.from({ length: 8 }, (_, i) => ({ frame: i * 2, shapes: [paint(`s${i}`, outline(900, i + 1))] })) as never;
    return start;
  };
  const keys = (value: Project) => value.layers[0].keys;
  /** Insert Frame at `at`: every later keyframe moves one frame on. */
  const insertFrame = (before: Project, at: number) => {
    const after = clone(before);
    for (const key of keys(after)) if (key.frame > at) key.frame++;
    return after;
  };
  const size = (value: unknown) => JSON.stringify(value).length;

  it('describes Insert Frame as one renumbering and keeps the artwork objects', () => {
    const start = animated(), after = insertFrame(start, 5);
    expect(size(diffProjects(start, after, true))).toBeGreaterThan(100_000);
    const ops = diffProjects(start, after, true, true);
    expect(ops).toEqual([{ p: ['layers', { k: 'a' }, 'keys'], m: [[6, 7], [8, 9], [10, 11], [12, 13], [14, 15]] }]);
    const shown = applyShared(start, ops);
    expect(shown).toEqual(after);
    // The receiver keeps every keyframe's shapes: nothing is parsed, rendered or cached again.
    keys(shown).forEach((key, i) => expect(key.shapes).toBe(keys(start)[i].shapes));
    expect(keys(shown)[0]).toBe(keys(start)[0]);
    expect(keys(start).map(key => key.frame)).toEqual([0, 2, 4, 6, 8, 10, 12, 14]);
  });

  it('describes the editor\'s own Insert Frame and Insert Keyframe commands in a few bytes', () => {
    const start = animated();
    // Insert Frame on frame 5, as the timeline command does it.
    const framed = prepareTimelineRowInsertions(start, ['a'], 5, 'frame', () => {});
    expect(keys(framed).map(key => key.frame)).toEqual([0, 2, 4, 7, 9, 11, 13, 15]);
    const ops = diffProjects(start, clone(framed), true, true);
    expect(size(ops)).toBeLessThan(400);
    expect(applyOps(start, ops)).toEqual(clone(framed));
    // Insert Keyframe on frame 5: a copy of the artwork shown there.
    const keyed = clone(prepareTimelineRowInsertions(start, ['a'], 5, 'key', () => {}));
    expect(keys(keyed).map(key => key.frame)).toEqual([0, 2, 4, 5, 6, 8, 10, 12, 14]);
    const made = diffProjects(start, keyed, true, true), packed = packOps(made, start);
    expect(size(made)).toBeGreaterThan(20_000);
    expect(size(packed)).toBeLessThan(1500);
    expect(applyOps(start, unpackOps(clone(packed), clone(start)))).toEqual(keyed);
  });

  it('describes Remove Frame, a removed keyframe and a dragged keyframe', () => {
    const start = animated();
    // Removing frame 4 with its keyframe: the later ones move back onto it.
    const removed = clone(start);
    keys(removed).splice(2, 1);
    for (const key of keys(removed)) if (key.frame > 4) key.frame -= 2;
    const ops = diffProjects(start, removed, true, true);
    expect(size(ops)).toBeLessThan(300);
    expect(applyShared(start, ops)).toEqual(removed);
    // A keyframe dragged in front of the others: renumbered and put in its new place.
    const dragged = clone(start);
    keys(dragged)[7].frame = 1;
    keys(dragged).sort((a, b) => a.frame - b.frame);
    const drag = diffProjects(start, dragged, true, true);
    expect(size(drag)).toBeLessThan(300);
    expect(applyShared(start, drag)).toEqual(dragged);
    // A keyframe dragged onto another replaces it.
    const dropped = clone(start);
    keys(dropped).splice(3, 1);
    keys(dropped)[6].frame = 6;
    keys(dropped).sort((a, b) => a.frame - b.frame);
    const drop = diffProjects(start, dropped, true, true);
    expect(size(drop)).toBeLessThan(300);
    expect(applyShared(start, drop)).toEqual(dropped);
  });

  it('keeps equal keyframes apart and describes an edit made with the shift', () => {
    const start = animated();
    // Frames 6 and 8 hold the same artwork, as after Insert Keyframe.
    keys(start)[4].shapes = clone(keys(start)[3].shapes);
    const after = insertFrame(start, 5);
    const ops = diffProjects(start, after, true, true);
    expect(size(ops)).toBeLessThan(300);
    expect(applyShared(start, ops)).toEqual(after);
    // A shape drawn into a shifted keyframe afterwards: its changes name the new frame.
    const drawn = clone(after);
    (keys(drawn)[5].shapes as unknown[]).push(shape('new'));
    const both = [...ops, ...diffProjects(after, drawn, true, true)];
    expect(both.map(op => Object.keys(op).sort().join())).toEqual(['m,p', 'p,x']);
    expect(both[1].p).toEqual(['layers', { k: 'a' }, 'keys', { k: 11 }]);
    expect(applyShared(start, both)).toEqual(drawn);
    expect(applyOps(start, resolveOps(both, start)!)).toEqual(drawn);
    expect(applyOps(start, unpackOps(clone(packOps(both, start)), clone(start)))).toEqual(drawn);
    // Shifted and drawn into within one step: that keyframe goes whole, the others as numbers.
    const once = diffProjects(start, drawn, true, true);
    expect(applyShared(start, once)).toEqual(drawn);
    expect(size(once)).toBeLessThan(40_000);
  });

  it('packs a change to a large shape of a shifted keyframe against the keyframe where it was', () => {
    const start = animated(), shifted = insertFrame(start, 5), after = clone(shifted);
    const points = (keys(after)[5].shapes[0] as unknown as { contours: unknown[][] }).contours[0];
    points.splice(400, 0, ...outline(20, 77));
    const ops = [...diffProjects(start, shifted, true, true), ...diffProjects(shifted, after, true, true)];
    const packed = packOps(ops, start);
    expect(size(ops)).toBeGreaterThan(20_000);
    expect(size(packed)).toBeLessThan(3000);
    expect(unpackOps(clone(packed), clone(start))).toEqual(ops);
    expect(applyOps(start, unpackOps(packed, start))).toEqual(after);
    // Against a version where that keyframe differs, the packed value is refused.
    const other = clone(start);
    keys(other)[5].shapes[0].x = 3;
    expect(() => unpackOps(packed, other)).toThrow(StaleDelta);
  });

  it('leaves the lists alone when no keyframe changed its frame, or without the option', () => {
    const start = animated(), drawn = clone(start);
    (keys(drawn)[2].shapes as unknown[]).push(shape('new'));
    expect(diffProjects(start, drawn, true, true)).toEqual(diffProjects(start, drawn, true));
    const shifted = insertFrame(start, 5);
    expect(diffProjects(start, shifted, true).some(op => 'm' in op)).toBe(false);
    expect(diffProjects(start, shifted).some(op => 'm' in op)).toBe(false);
  });

  it('sends a new keyframe that copies its neighbour as pieces of the neighbour', () => {
    const start = animated(), after = clone(start);
    // Insert Keyframe on frame 5: the artwork of frame 4 under new ids.
    const copyOf = clone(keys(after)[2]);
    copyOf.frame = 5;
    copyOf.shapes[0].id = 'copy';
    keys(after).splice(3, 0, copyOf);
    const ops = diffProjects(start, after, true, true), packed = packOps(ops, start);
    expect(size(ops)).toBeGreaterThan(20_000);
    expect(size(packed)).toBeLessThan(600);
    expect(packed[0]).toMatchObject({ s: 4 });
    expect(unpackOps(clone(packed), clone(start))).toEqual(ops);
    expect(applyOps(start, unpackOps(packed, start))).toEqual(after);
    const other = clone(start);
    keys(other)[2].shapes[0].x = 3;
    expect(() => unpackOps(packed, other)).toThrow(StaleDelta);
  });

  const connect = (delta: boolean) => {
    const start = animated(), host = new HostCore(), tablet = new ClientCore();
    host.handle({ t: 'local', doc: 'd', name: 'T', json: JSON.stringify(start) });
    const welcome = JSON.parse(host.handle({ t: 'welcome', you: '7', documents: [{ id: 'd', name: 'T' }], active: 'd' }).message!) as HostMessage;
    tablet.handle({ t: 'host', text: JSON.stringify(delta ? welcome : { ...welcome, delta: undefined }) });
    return { start, host, tablet };
  };

  it('carries Insert Frame from the tablet to the PC and the other browsers in a few bytes', () => {
    const { start, host, tablet } = connect(true);
    const shifted = insertFrame(start, 5);
    const text = tablet.handle({ t: 'local', doc: 'd', json: JSON.stringify(shifted) }).edit!;
    expect(text.length).toBeLessThan(400);
    const reply = host.handle({ t: 'edit', client: 7, doc: 'd', name: 'T', text, confirm: 'note', pack: true });
    expect(reply.ops!.length).toBeLessThan(300);
    const pc = applyShared(start, JSON.parse(reply.ops!) as SyncOp[]);
    expect(pc).toEqual(shifted);
    keys(pc).forEach((key, i) => expect(key.shapes).toBe(keys(start)[i].shapes));
    const done = host.handle({ t: 'commit', doc: 'd' });
    expect(JSON.parse(done.origin!)).toMatchObject({ ops: [], same: 1 });
    expect(done.others!.length).toBeLessThan(400);
    expect(tablet.handle({ t: 'update', update: JSON.parse(done.origin!), mode: 'receive' })).toEqual({ ops: undefined, edit: undefined });
    // The PC's own Remove Frame reaches the tablet's editor as a renumbering too.
    const back = host.handle({ t: 'local', doc: 'd', name: 'T', json: JSON.stringify(start), pack: true }).update!;
    expect(back.length).toBeLessThan(400);
    const shown = tablet.handle({ t: 'update', update: JSON.parse(back), json: JSON.stringify(shifted), mode: 'receive' });
    expect(shown.ops!.length).toBeLessThan(300);
    expect(applyShared(shifted, JSON.parse(shown.ops!) as SyncOp[])).toEqual(start);
  });

  it('sends whole keyframes to and from builds that do not know the renumbering', () => {
    // An older PC: the tablet sends the shifted keyframes as before.
    const older = connect(false), shifted = insertFrame(older.start, 5);
    const text = older.tablet.handle({ t: 'local', doc: 'd', json: JSON.stringify(shifted) }).edit!;
    expect(text).not.toContain('"m":');
    expect(text.length).toBeGreaterThan(100_000);
    const reply = older.host.handle({ t: 'edit', client: 7, doc: 'd', name: 'T', text, confirm: 'note' });
    // The PC's own editor still gets the renumbering: it is the same build as its worker.
    expect(reply.ops!.length).toBeLessThan(300);
    expect(applyShared(older.start, JSON.parse(reply.ops!) as SyncOp[])).toEqual(shifted);
    const done = older.host.handle({ t: 'commit', doc: 'd' });
    expect(done.others).not.toContain('"m":');
    // An older browser is connected: the PC's own shift goes out as whole keyframes.
    const update = older.host.handle({ t: 'local', doc: 'd', name: 'T', json: JSON.stringify(older.start) }).update!;
    expect(update).not.toContain('"m":');
    expect(update.length).toBeGreaterThan(100_000);
  });
});

describe('tablet sync worker', () => {
  it('sends an edit from the editor text, takes the answer without changes, and applies the PC\'s edits as small operations', () => {
    const start = project(), host = new HostDocument('d', start), core = new ClientCore();
    core.handle({ t: 'host', text: JSON.stringify({ t: 'welcome', you: '7', documents: [{ id: 'd', name: 'Test', rev: host.rev, project: start }], active: 'd' }) });
    const drawn = clone(start);
    (drawn.layers[0].keys[0].shapes as unknown[]).push(shape('t1'));
    const edit = JSON.parse(core.handle({ t: 'local', doc: 'd', json: JSON.stringify(drawn) }).edit!);
    expect(edit).toMatchObject({ t: 'edit', doc: 'd', seq: 1 });
    // While the edit is in flight, the same text sends nothing more.
    expect(core.handle({ t: 'local', doc: 'd', json: JSON.stringify(drawn) }).edit).toBeUndefined();
    const merged = host.merge(start, edit.ops, noCheck, edit.base);
    const echo = core.handle({ t: 'update', update: { t: 'update', doc: 'd', rev: merged.rev, ops: merged.ops, origin: '7', seq: 1 }, mode: 'receive' });
    expect(echo.ops).toBeUndefined();
    // The PC renames a layer: the editor gets one small operation.
    const pc = clone(merged.project);
    pc.layers[1].name = 'From PC';
    const ops = host.publishLocal(pc)!;
    const reply = core.handle({ t: 'update', update: { t: 'update', doc: 'd', rev: host.rev, ops, origin: 'host' }, mode: 'receive' });
    const shown = applyShared(drawn, JSON.parse(reply.ops!));
    expect(shown).toEqual(pc);
    expect(drawn.layers[1].name).toBe('B');
  });

  it('reads the editor\'s blob: bitmap names as the data: URLs the PC knows', () => {
    const start = project();
    (start.assets as unknown[]).push({ id: 'b', bitmap: { dataUrl: 'data:image/png;base64,AAAA' } });
    const core = new ClientCore();
    core.handle({ t: 'host', text: JSON.stringify({ t: 'welcome', you: '1', documents: [{ id: 'd', name: 'T', rev: 0, project: start }], active: 'd' }) });
    core.handle({ t: 'bitmaps', entries: [['blob:x/1', 'data:image/png;base64,AAAA']] });
    const local = clone(start) as unknown as { assets: { bitmap: { dataUrl: string } }[] };
    local.assets[0].bitmap.dataUrl = 'blob:x/1';
    expect(core.handle({ t: 'local', doc: 'd', json: JSON.stringify(local) }).edit).toBeUndefined();
  });
});

describe('plain-http fallbacks', async () => {
  const { sha256, installInsecureContextFallbacks } = await import('../packages/document/src/insecure-context');
  const hex = (bytes: Uint8Array) => [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
  it('computes SHA-256 like WebCrypto', async () => {
    for (const text of ['', 'abc', 'x'.repeat(1000)]) {
      const data = new TextEncoder().encode(text);
      expect(hex(sha256(data))).toBe(hex(new Uint8Array(await crypto.subtle.digest('SHA-256', data))));
    }
  });
  it('adds random ids and digests where the browser leaves them out', async () => {
    const bare = { getRandomValues: (a: Uint8Array) => crypto.getRandomValues(a) } as unknown as Crypto;
    installInsecureContextFallbacks(bare);
    expect(bare.randomUUID()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    const digest = await bare.subtle.digest('SHA-256', new TextEncoder().encode('abc'));
    expect(hex(new Uint8Array(digest))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
  it('takes the host confirming its own edit while busy, but holds back other changes', () => {
    const host = new HostDocument('d', project()), client = new ClientDocument('d', project(), 0);
    const moved = clone(project());
    moved.layers[0].keys[0].shapes[0].x = 40;
    const edit = client.nextEdit(moved)!;
    const merged = host.merge(project(), edit.ops, noCheck);
    const echo = { t: 'update' as const, doc: 'd', rev: merged.rev, ops: merged.ops, origin: 'me', seq: edit.seq };
    expect(client.settle(moved, echo, 'me')).toBe(true);
    expect(client.waiting).toBe(false);
    const renamed = clone(moved);
    renamed.layers[0].name = 'Ink';
    const other = host.merge(merged.project, diffProjects(merged.project, renamed), noCheck);
    expect(client.settle(moved, { t: 'update', doc: 'd', rev: other.rev, ops: other.ops, origin: 'host' }, 'me')).toBe(false);
    expect(client.receive(moved, { t: 'update', doc: 'd', rev: other.rev, ops: other.ops, origin: 'host' }, 'me')).toEqual(renamed);
  });
});
