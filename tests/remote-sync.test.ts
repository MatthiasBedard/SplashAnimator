import { describe, expect, it } from 'vitest';
import type { Project } from '../packages/document/src/index';
import { ClientCore } from '../apps/editor/src/remote-client-core';
import { applyShared, applyOps, ClientDocument, diffProjects, HostDocument, ResendNeeded, resolveOps, sameJson } from '../apps/editor/src/remote-sync';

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
