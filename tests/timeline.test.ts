import { it, expect } from 'vitest';
import {
  newProject,
  clone,
  keyAt,
  newLayer,
  type Vector,
  validateProject,
} from '../packages/document/src';
import { editFrameRange, editLayerFrameRanges, retimeLayerFrameRanges, copyLayerFrames, pasteLayerFrames, moveLayerFrames, transferLayerFrames, transferFrameTracks, transferFrameBlock, adjacentKey, copyFrames, clearFrames, pasteFrames, moveFrames } from '../packages/animation/src/timeline';
const shape = (name: string): Vector => ({
  id: name,
  kind: 'rectangle',
  x: 0,
  y: 0,
  width: 10,
  height: 10,
  rotation: 0,
  fill: '#ff0000',
  stroke: '#000000',
  strokeWidth: 0,
  points: [],
});
const setup = () => {
  const p = newProject();
  p.duration = 10;
  p.layers[0].keys = [
    { frame: 0, shapes: [shape('a')] },
    { frame: 3, shapes: [] },
    { frame: 5, shapes: [shape('b')] },
  ];
  p.layers.push(newLayer('other'));
  return p;
};
it('duplicates a held exposure range with internal blank keys and restores the following hold', () => {
  const p = setup(),
    other = clone(p.layers[1]);
  editFrameRange(p, p.layers[0].id, 1, 4, 'duplicate');
  expect(p.duration).toBe(14);
  expect(p.layers[1]).toEqual(other);
  expect(Array.from({ length: 14 }, (_, f) => keyAt(p.layers[0], f).shapes[0]?.id ?? '-')).toEqual([
    'a',
    'a',
    'a',
    '-',
    '-',
    'a',
    'a',
    '-',
    '-',
    'b',
    'b',
    'b',
    'b',
    'b',
  ]);
  validateProject(p);
});
it('removes an active layer range preserving the following exposure and blanking the tail', () => {
  const p = setup(),
    other = clone(p.layers[1]);
  editFrameRange(p, p.layers[0].id, 1, 3, 'remove');
  expect(p.duration).toBe(10);
  expect(p.layers[1]).toEqual(other);
  expect(Array.from({ length: 10 }, (_, f) => keyAt(p.layers[0], f).shapes[0]?.id ?? '-')).toEqual([
    'a',
    '-',
    'b',
    'b',
    'b',
    'b',
    'b',
    '-',
    '-',
    '-',
  ]);
  validateProject(p);
  editFrameRange(p, p.layers[0].id, 0, 9, 'remove');
  expect(p.layers[0].keys).toEqual([{ frame: 0, shapes: [], endOfLayer: true }]);
  validateProject(p);
});
it('removes the selected timeline tail without adding a replacement blank key', () => {
  const project = newProject();
  project.duration = 8;
  const layer = project.layers[0];
  layer.keys = [{ frame: 0, shapes: [shape('art')] }, { frame: 4, shapes: [] }];

  editLayerFrameRanges(project, [layer.id], 4, 7, 'remove');

  expect(project.duration).toBe(4);
  expect(layer.keys).toEqual([{ frame: 0, shapes: [shape('art')] }]);
  validateProject(project);
});
it('trims only as far as unaffected keys, absolute cues and audio allow', () => {
  const project = newProject();
  project.duration = 16;
  const [layer] = project.layers;
  const other = newLayer('Keep these keys');
  other.keys.push({ frame: 7, shapes: [shape('keep')] });
  project.layers.push(other);
  project.frameScripts = [{ frame: 8, source: 'state.cue = true;' }];
  project.frameComments = [{ frame: 9, text: 'Keep this cue' }];
  project.assets = [{ id: 'sound', path: 'assets/audio/sound.wav', audio: {
    name: 'Sound', format: 'pcm16-wav', sampleRate: 48000, channels: 1, frames: 12000,
  } }];
  project.audioClips = [{ id: 'clip', assetId: 'sound', startFrame: 6, offsetSamples: 0, gain: 1 }];
  const before = clone(project);

  editLayerFrameRanges(project, [layer.id], 4, 15, 'remove');

  expect(project.duration).toBe(16);
  expect(project.layers[1]).toEqual(before.layers[1]);
  expect(project.frameScripts).toEqual(before.frameScripts);
  expect(project.frameComments).toEqual(before.frameComments);
  expect(project.audioClips).toEqual(before.audioClips);
  project.audioClips![0].endSamples=4000;
  editLayerFrameRanges(project, [layer.id], 4, 11, 'remove');
  expect(project.duration).toBe(16);
  validateProject(project);
});
it('keeps repeated and looping audio when removing the artwork tail',()=>{
  const project=newProject();project.duration=24;project.fps=24;
  project.assets=[{id:'sound',path:'assets/audio/sound.wav',audio:{name:'Sound',format:'pcm16-wav',sampleRate:8000,channels:1,frames:4000}}];
  project.audioClips=[{id:'clip',assetId:'sound',startFrame:3,offsetSamples:400,endSamples:2400,gain:1,repeatCount:3}];
  const before=clone(project);
  editLayerFrameRanges(project,[project.layers[0].id],6,23,'remove');
  expect(project.duration).toBe(21);expect(project.audioClips).toEqual(before.audioClips);validateProject(project);
  const loop=clone(before);loop.audioClips![0].loopToEnd=true;
  editLayerFrameRanges(loop,[loop.layers[0].id],6,23,'remove');expect(loop.duration).toBe(24);validateProject(loop);
  const removed=clone(loop);removed.audioClips![0].layerId=removed.layers[0].id;removed.audioClips![0].startFrame=7;
  editLayerFrameRanges(removed,[removed.layers[0].id],6,23,'remove');expect(removed.duration).toBe(6);expect(removed.audioClips??[]).toHaveLength(0);validateProject(removed);
});
it('rejects locked, invalid and excessive edits without changing the project and navigates keys', () => {
  const p = setup();
  expect(adjacentKey(p.layers[0], 4, -1)).toBe(3);
  expect(adjacentKey(p.layers[0], 4, 1)).toBe(5);
  expect(adjacentKey(p.layers[0], 9, 1)).toBe(9);
  p.layers[0].locked = true;
  const before = clone(p);
  expect(() => editFrameRange(p, p.layers[0].id, 0, 1, 'remove')).toThrow();
  expect(p).toEqual(before);
  p.layers[0].locked = false;
  expect(() => editFrameRange(p, p.layers[0].id, -1, 1, 'remove')).toThrow();
  p.duration = 100000;
  const large = clone(p);
  expect(() => editFrameRange(p, p.layers[0].id, 0, 1, 'duplicate')).toThrow();
  expect(p).toEqual(large);
});

it('frame clipboard is immutable and insertion preserves surrounding exposures', () => {
  const p = setup(),
    l = p.layers[0],
    clip = copyFrames(l, 1, 4);
  clearFrames(l, 1, 4, p.duration);
  expect(keyAt(l, 0).shapes[0].id).toBe('a');
  expect(keyAt(l, 1).shapes).toEqual([]);
  expect(keyAt(l, 5).shapes[0].id).toBe('b');
  pasteFrames(p, l.id, 2, clip);
  expect(p.duration).toBe(14);
  expect(keyAt(l, 2).shapes[0].id).toBe('a');
  expect(keyAt(l, 4).shapes).toEqual([]);
  expect(keyAt(l, 9).shapes[0].id).toBe('b');
  l.keys.find((k) => k.frame === 2)!.shapes[0].fill = '#000000';
  expect(clip.keys[0].shapes[0].fill).toBe('#ff0000');
  validateProject(p);
});
it('range moves reject occupied destinations atomically and preserve overlapping source exposures', () => {
  const p = setup(),
    l = p.layers[0],
    before = clone(p);
  expect(() => moveFrames(p, l.id, 0, 1, 5)).toThrow('artwork');
  expect(p).toEqual(before);
  moveFrames(p, l.id, 0, 2, 1);
  expect(keyAt(l, 0).shapes).toEqual([]);
  expect(keyAt(l, 3).shapes[0].id).toBe('a');
  expect(keyAt(l, 4).shapes).toEqual([]);
  expect(keyAt(l, 5).shapes[0].id).toBe('b');
  validateProject(p);
  moveFrames(p, l.id, 1, 3, 12);
  expect(p.duration).toBe(15);
  expect(keyAt(l, 10).shapes).toEqual([]);
  expect(keyAt(l, 12).shapes[0].id).toBe('a');
  validateProject(p);
});

it('edits multiple layer exposures against one time base with independent artwork', () => {
  for (const action of ['duplicate', 'remove', 'clear'] as const) {
    const p = setup();
    p.layers[1].keys = [
      { frame: 0, shapes: [shape('other')] },
      { frame: 6, shapes: [] },
    ];
    p.layers.push(newLayer('untouched'));
    const original = clone(p),
      expected = clone(p);
    for (const layer of expected.layers.slice(0, 2)) {
      const one = clone(original);
      if (action === 'clear')
        clearFrames(
          one.layers.find((l) => l.id === layer.id)!,
          1,
          4,
          one.duration,
        );
      else editFrameRange(one, layer.id, 1, 4, action);
      layer.keys = one.layers.find((l) => l.id === layer.id)!.keys;
    }
    expected.duration = action === 'duplicate' ? 14 : 10;
    editLayerFrameRanges(p, [p.layers[0].id, p.layers[1].id, p.layers[0].id], 1, 4, action);
    expect(p).toEqual(expected);
    validateProject(p);
    p.layers[0].keys[0].shapes[0].fill = '#ffffff';
    expect(original.layers[0].keys[0].shapes[0].fill).toBe('#ff0000');
  }
});
it('rejects a whole layer batch for locked/missing layers, invalid ranges and duration limits', () => {
  const p = setup();
  p.layers[1].locked = true;
  const before = clone(p);
  for (const action of ['duplicate', 'remove', 'clear'] as const) {
    expect(() =>
      editLayerFrameRanges(
        p,
        p.layers.map((l) => l.id),
        1,
        4,
        action,
      ),
    ).toThrow();
    expect(p).toEqual(before);
    expect(() => editLayerFrameRanges(p, [p.layers[0].id, 'missing'], 1, 4, action)).toThrow();
    expect(() => editLayerFrameRanges(p, [p.layers[0].id], -1, 4, action)).toThrow();
    expect(p).toEqual(before);
  }
  p.duration = 100000;
  const full = clone(p);
  expect(() => editLayerFrameRanges(p, [p.layers[0].id], 1, 4, 'duplicate')).toThrow();
  expect(p).toEqual(full);
});

it('multi-layer clipboard is immutable, restores original layer identities and inserts time once', () => {
  const p = setup();
  p.layers[1].keys = clone(p.layers[0].keys);
  const original = clone(p),
    ids = p.layers.map((l) => l.id);
  const clip = copyLayerFrames(p, ids, 1, 4),
    saved = clone(clip);
  editLayerFrameRanges(p, ids, 1, 4, 'clear');
  p.layers.reverse();
  pasteLayerFrames(p, 2, clip);
  expect(p.duration).toBe(14);
  for (const layer of p.layers) {
    const expected = clone(original);
    clearFrames(
      expected.layers.find((l) => l.id === layer.id)!,
      1,
      4,
      10,
    );
    pasteFrames(expected, layer.id, 2, clip.tracks.find((t) => t.layerId === layer.id)!.clip);
    expect(layer.keys).toEqual(expected.layers.find((l) => l.id === layer.id)!.keys);
  }
  expect(clip).toEqual(saved);
  validateProject(p);
  const before = clone(p);
  expect(() => pasteLayerFrames(p, 0, { ...clip, projectId: 'other' })).toThrow();
  expect(() =>
    pasteLayerFrames(p, 0, { ...clip, tracks: [...clip.tracks, clip.tracks[0]] }),
  ).toThrow();
  p.layers[0].locked = true;
  const locked = clone(p);
  expect(() => pasteLayerFrames(p, 0, clip)).toThrow();
  expect(p).toEqual(locked);
  p.layers[0].locked = false;
  expect(p).toEqual(before);
});
it('multi-layer moves reject later occupied tracks atomically and preserve holds when extending', () => {
  const p = setup(),
    ids = p.layers.map((l) => l.id);
  p.layers[0].keys = [
    { frame: 0, shapes: [shape('first')] },
    { frame: 2, shapes: [] },
  ];
  p.layers[1].keys = [{ frame: 0, shapes: [shape('second')] }];
  const original = clone(p);
  expect(() => moveLayerFrames(p, ids, 0, 1, 5)).toThrow('Destination contains artwork');
  expect(p).toEqual(original);
  moveLayerFrames(p, ids, 0, 1, 12);
  expect(p.duration).toBe(14);
  for (const layer of p.layers) {
    expect(keyAt(layer, 0).shapes).toEqual([]);
    expect(keyAt(layer, 11).shapes).toEqual([]);
    expect(keyAt(layer, 12).shapes[0].id).toBe(layer.id === ids[0] ? 'first' : 'second');
  }
  validateProject(p);
});

it('cross-layer copy and move preserve exposure timing, groups and unrelated artwork', () => {
  for (const action of ['copy', 'move'] as const) {
    const p = setup(),
      source = p.layers[0],
      target = p.layers[1];
    source.keys[0].shapes[0].groups = ['group'];
    target.keys = [
      { frame: 0, shapes: [] },
      { frame: 8, shapes: [shape('existing')] },
    ];
    const original = clone(source);
    transferLayerFrames(p, source.id, target.id, 1, 4, 3, action);
    expect(p.duration).toBe(10);
    expect(keyAt(target, 3).shapes[0].id).not.toBe('a');
    expect(keyAt(target, 3).shapes[0].groups).not.toEqual(['group']);
    expect(keyAt(target, 5).shapes).toEqual([]);
    expect(keyAt(target, 7).shapes).toEqual([]);
    expect(keyAt(target, 8).shapes[0].id).toBe('existing');
    if (action === 'copy') expect(source).toEqual(original);
    else {
      expect(keyAt(source, 1).shapes).toEqual([]);
      expect(keyAt(source, 5).shapes[0].id).toBe('b');
    }
    validateProject(p);
  }
});
it('cross-layer transfers reject occupied spans and incompatible/locked targets atomically', () => {
  const p = setup(),
    [source, target] = p.layers;
  target.keys = [
    { frame: 0, shapes: [] },
    { frame: 5, shapes: [shape('obstacle')] },
  ];
  let before = clone(p);
  expect(() => transferLayerFrames(p, source.id, target.id, 0, 2, 4, 'move')).toThrow(
    'Destination contains artwork',
  );
  expect(p).toEqual(before);
  target.locked = true;
  before = clone(p);
  expect(() => transferLayerFrames(p, source.id, target.id, 0, 2, 0, 'move')).toThrow();
  expect(p).toEqual(before);
  target.locked = false;
  target.drawingMode = 'merge';
  before = clone(p);
  expect(() => transferLayerFrames(p, source.id, target.id, 0, 2, 0, 'copy')).toThrow(
    'same drawing mode',
  );
  expect(p).toEqual(before);
  target.drawingMode = 'object';
  transferLayerFrames(p, source.id, target.id, 0, 1, 12, 'copy');
  expect(p.duration).toBe(14);
  expect(keyAt(target, 11).shapes).toEqual([]);
  expect(keyAt(target, 12).shapes).toHaveLength(1);
  validateProject(p);
});

it('frame dragging rejects grouped artwork on a Merge Drawing destination atomically', () => {
  const p = setup();
  const [source, target] = p.layers;
  source.keys[0].shapes[0].groups = ['original-group'];
  target.drawingMode = 'merge';
  const before = clone(p);
  expect(() => transferFrameBlock(p, [{ sourceId: source.id, targetId: target.id }], 0, 0, 1))
    .toThrow('Move it to an Object Drawing layer');
  expect(p).toEqual(before);
});

it('mapped frame tracks commit together with a shared duration and reject conflicting mappings', () => {
  const p = setup();
  p.layers[1].keys = clone(p.layers[0].keys);
  p.layers.push(newLayer('dest1'), newLayer('dest2'));
  const mappings = [
    { sourceId: p.layers[0].id, targetId: p.layers[2].id },
    { sourceId: p.layers[1].id, targetId: p.layers[3].id },
  ];
  p.layers[3].keys = [{ frame: 0, shapes: [shape('occupied')] }];
  let before = clone(p);
  expect(() => transferFrameTracks(p, mappings, 0, 1, 4, 'move')).toThrow(
    'Destination contains artwork',
  );
  expect(p).toEqual(before);
  p.layers[3].keys = [{ frame: 0, shapes: [] }];
  before = clone(p);
  expect(() =>
    transferFrameTracks(
      p,
      [mappings[0], { ...mappings[1], targetId: mappings[0].targetId }],
      0,
      1,
      4,
      'copy',
    ),
  ).toThrow('unique destination');
  expect(() =>
    transferFrameTracks(
      p,
      [{ ...mappings[0], targetId: mappings[1].sourceId }, mappings[1]],
      0,
      1,
      4,
      'move',
    ),
  ).toThrow('separate');
  expect(p).toEqual(before);
  // Restore fixture for the independent batch; no aliasing with the snapshot.
  const next = clone(before);
  transferFrameTracks(next, mappings, 0, 1, 12, 'move');
  expect(next.duration).toBe(14);
  for (const layer of next.layers.slice(0, 2)) expect(keyAt(layer, 0).shapes).toEqual([]);
  for (const layer of next.layers.slice(2)) {
    expect(keyAt(layer, 11).shapes).toEqual([]);
    expect(keyAt(layer, 12).shapes).toHaveLength(1);
  }
  expect(before.layers[0].keys[0].shapes).toHaveLength(1);
  validateProject(next);
});

it('swaps occupied track ranges from original snapshots and rejects locked cycles atomically', () => {
  const p = setup();
  p.layers[1].keys = [{ frame: 0, shapes: [shape('second')] }];
  const before = clone(p),
    mappings = [
      { sourceId: p.layers[0].id, targetId: p.layers[1].id },
      { sourceId: p.layers[1].id, targetId: p.layers[0].id },
    ];
  p.layers[1].locked = true;
  const locked = clone(p);
  expect(() => transferFrameTracks(p, mappings, 0, 1, 0, 'swap')).toThrow('locked');
  expect(p).toEqual(locked);
  p.layers[1].locked = false;
  expect(() => transferFrameTracks(p, mappings, 0, 1, 3, 'swap')).toThrow('source frame');
  expect(p).toEqual(before);
  transferFrameTracks(p, mappings, 0, 1, 0, 'swap');
  expect(keyAt(p.layers[0], 0).shapes.map((s) => ({ ...s, id: '' }))).toEqual(
    keyAt(before.layers[1], 0).shapes.map((s) => ({ ...s, id: '' })),
  );
  expect(keyAt(p.layers[1], 0).shapes.map((s) => ({ ...s, id: '' }))).toEqual(
    keyAt(before.layers[0], 0).shapes.map((s) => ({ ...s, id: '' })),
  );
  expect(keyAt(p.layers[0], 2).shapes).toEqual(keyAt(before.layers[0], 2).shapes);
  expect(keyAt(p.layers[1], 2).shapes).toEqual(keyAt(before.layers[1], 2).shapes);
  expect(p.duration).toBe(before.duration);
  validateProject(p);
});

it('rotates three occupied tracks without cascading the first source into every target', () => {
  const p = setup();
  p.layers.push(newLayer('third'));
  p.layers.forEach((layer, i) => {
    layer.keys = [{ frame: 0, shapes: [{ ...shape('shape' + i), x: i * 20 }] }];
  });
  const before = clone(p);
  const mappings = p.layers.map((layer, i) => ({
    sourceId: layer.id,
    targetId: p.layers[(i + 1) % 3].id,
  }));
  transferFrameTracks(p, mappings, 2, 4, 2, 'swap');
  expect(p.layers.map((layer) => keyAt(layer, 2).shapes[0].x)).toEqual([40, 0, 20]);
  expect(p.layers.map((layer) => keyAt(layer, 1).shapes[0].x)).toEqual([0, 20, 40]);
  expect(p.layers.map((layer) => keyAt(layer, 5).shapes[0].x)).toEqual([0, 20, 40]);
  expect(before.layers.map((layer) => keyAt(layer, 2).shapes[0].x)).toEqual([0, 20, 40]);
  validateProject(p);
});

it('reverses clipped main timeline exposures atomically across checked layers', () => {
  const p = newProject();
  p.duration = 8;
  p.layers[0].keys = [
    { frame: 0, shapes: [shape('a')] },
    { frame: 2, shapes: [shape('b')] },
    { frame: 5, shapes: [] },
  ];
  const other = newLayer('Other');
  other.keys = [
    { frame: 0, shapes: [shape('c')] },
    { frame: 3, shapes: [] },
  ];
  const protectedLayer = newLayer('Protected');
  protectedLayer.locked = true;
  p.layers.push(other, protectedLayer);
  const before = clone(p);
  expect(() =>
    editLayerFrameRanges(p, [p.layers[0].id, protectedLayer.id], 1, 6, 'reverse'),
  ).toThrow('unlocked');
  expect(p).toEqual(before);
  editLayerFrameRanges(p, [p.layers[0].id, other.id], 1, 6, 'reverse');
  expect(p.duration).toBe(8);
  expect(p.layers[0].keys.map((k) => k.frame)).toEqual([0, 1, 3, 6, 7]);
  expect(p.layers[0].keys.map((k) => k.shapes[0]?.id ?? null)).toEqual(['a', null, 'b', 'a', null]);
  expect(p.layers[1].keys.map((k) => k.frame)).toEqual([0, 1, 5, 7]);
  expect(p.layers[2]).toEqual(before.layers[2]);
  const reversed = clone(p);
  editFrameRange(p, p.layers[0].id, 2, 2, 'reverse');
  expect(p).toEqual(reversed);
  expect(() => editFrameRange(p, p.layers[0].id, 1, 8, 'reverse')).toThrow('Invalid');
  validateProject(p);
});

it('retimes clipped holds and blank keys while preserving identities and following artwork', () => {
  const p = setup(),
    original = clone(p);
  retimeLayerFrameRanges(p, [p.layers[0].id], 1, 6, 12);
  expect(p.duration).toBe(16);
  expect(p.layers[0].keys.map((k) => k.frame)).toEqual([0, 1, 5, 9, 13]);
  expect(p.layers[0].keys[1].shapes).toEqual(original.layers[0].keys[0].shapes);
  expect(keyAt(p.layers[0], 8).shapes).toEqual([]);
  expect(keyAt(p.layers[0], 13).shapes[0].id).toBe('b');
  expect(p.layers[1]).toEqual(original.layers[1]);
  retimeLayerFrameRanges(p, [p.layers[0].id], 1, 12, 6);
  expect(p.duration).toBe(16);
  for (let frame = 0; frame < 10; frame++)
    expect(keyAt(p.layers[0], frame).shapes).toEqual(keyAt(original.layers[0], frame).shapes);
  expect(keyAt(p.layers[0], 10).shapes).toEqual([]);
  validateProject(p);
});
it('rejects collapsed keys and protected or invalid retiming batches atomically', () => {
  const p = setup();
  p.layers[1].keys = [
    { frame: 0, shapes: [] },
    { frame: 1, shapes: [shape('c')] },
  ];
  const original = clone(p),
    ids = p.layers.map((l) => l.id);
  expect(() => retimeLayerFrameRanges(p, ids, 0, 5, 3)).toThrow('collapse');
  expect(p).toEqual(original);
  p.layers[1].locked = true;
  const locked = clone(p);
  expect(() => retimeLayerFrameRanges(p, ids, 0, 5, 12)).toThrow('unlocked');
  expect(p).toEqual(locked);
  for (const length of [0, -1, NaN, Infinity, 2.5, 100001])
    expect(() => retimeLayerFrameRanges(p, [ids[0]], 0, 5, length)).toThrow();
  expect(p).toEqual(locked);
});
it('retimes checked tracks on one time base including the final exposure', () => {
  const p = setup(),
    ids = p.layers.map((l) => l.id);
  p.layers[1].keys = clone(p.layers[0].keys);
  retimeLayerFrameRanges(p, [...ids, ids[0]], 0, 9, 20);
  expect(p.duration).toBe(20);
  expect(p.layers.map((l) => l.keys.map((k) => k.frame))).toEqual([
    [0, 6, 10],
    [0, 6, 10],
  ]);
  retimeLayerFrameRanges(p, ids, 0, 19, 10);
  expect(p.duration).toBe(20);
  expect(p.layers.map((l) => l.keys.map((k) => k.frame))).toEqual([
    [0, 3, 5, 10],
    [0, 3, 5, 10],
  ]);
  validateProject(p);
});

it('keys every frame across holds and blanks without moving following keys or sharing artwork', () => {
  const p = newProject();
  p.duration = 10;
  p.layers[0].keys = [
    { frame: 0, shapes: [shape('a')] },
    { frame: 3, shapes: [] },
    { frame: 6, shapes: [shape('b')] },
  ];
  const before = clone(p);
  editLayerFrameRanges(p, [p.layers[0].id], 1, 4, 'keys');
  expect(p.layers[0].keys.map((k) => k.frame)).toEqual([0, 1, 2, 3, 4, 6]);
  expect(p.layers[0].keys[1].shapes).toEqual(before.layers[0].keys[0].shapes);
  expect(p.layers[0].keys[4].shapes).toEqual([]);
  p.layers[0].keys[1].shapes[0].x = 123;
  expect(p.layers[0].keys[0].shapes).toEqual(before.layers[0].keys[0].shapes);
  expect(p.duration).toBe(10);
  const protectedLayer = newLayer('Protected');
  protectedLayer.locked = true;
  p.layers.push(protectedLayer);
  const snapshot = clone(p);
  expect(() =>
    editLayerFrameRanges(p, [p.layers[0].id, protectedLayer.id], 0, 7, 'keys'),
  ).toThrow();
  expect(p).toEqual(snapshot);
});

it('restores the graphic exposure age on the first frame outside a reversal', () => {
  const p = setup(), layer = p.layers[0];
  const graphic = {...shape('instance'), kind:'symbol' as const, symbolId:'child'};
  p.symbols = [{id:'child',name:'Child',width:10,height:10,shapes:[shape('first')],
    timeline:{duration:3,keys:[{frame:2,shapes:[shape('third')]}]}}];
  layer.keys = [{frame:0,shapes:[shape('root')]},{frame:2,shapes:[graphic]}];
  editFrameRange(p,layer.id,0,5,'reverse');
  expect(keyAt(layer,6).shapes[0]).toEqual({...graphic,symbolPlayback:{mode:'loop',firstFrame:1}});
  expect(graphic).not.toHaveProperty('symbolPlayback');
});

it('restores graphic playback age beyond newly blank frames', () => {
  const p = setup(), layer = p.layers[0];
  p.symbols = [{id:'child',name:'Child',width:10,height:10,shapes:[shape('first')],
    timeline:{duration:3,keys:[{frame:2,shapes:[shape('last')]}]}}];
  layer.keys = [{frame:0,shapes:[{...shape('instance'),kind:'symbol',symbolId:'child'}]}];
  editLayerFrameRanges(p,[layer.id],1,3,'clear');
  expect(keyAt(layer,3).shapes).toEqual([]);
  expect(keyAt(layer,4).shapes[0].symbolPlayback).toEqual({mode:'loop',firstFrame:1});
  expect(keyAt(layer,0).shapes[0].symbolPlayback).toBeUndefined();
});

it('preserves a held graphic clock at both the move destination and the source restoration', () => {
  const p = setup(), layer = p.layers[0];
  p.symbols = [{id:'graphic',name:'Graphic',width:10,height:10,shapes:[shape('first')],
    timeline:{duration:4,keys:[{frame:2,shapes:[shape('third')]}]}}];
  layer.keys = [{frame:0,shapes:[{...shape('instance'),kind:'symbol',symbolId:'graphic'}]},{frame:6,shapes:[]}];
  moveFrames(p,layer.id,1,2,7);
  expect(keyAt(layer,0).shapes[0].symbolPlayback).toBeUndefined();
  expect(keyAt(layer,3).shapes[0].symbolPlayback).toEqual({mode:'loop',firstFrame:3});
  expect(keyAt(layer,7).shapes[0].symbolPlayback).toEqual({mode:'loop',firstFrame:1});
  expect(keyAt(layer,9).shapes).toEqual([]);
});
