import { expect, it } from 'vitest';
import { htmlPayload } from './html-payload';
import { exportHTML, exportWebFolder } from '../packages/export-web/src';
import { htmlEventAudio, type HTMLSoundtrack } from '../packages/export-web/src/html-soundtrack';
import { compileMovieClockPlan } from '../packages/animation/src/movie-clock-plan';
import { prepareCreateLiveMotionSpans } from '../packages/animation/src/live-motion';
import { newProject } from '../packages/document/src';
import { symbolInstance } from '../packages/geometry/src/symbols';
import { livePresentationFixture } from './live-motion-presentation-fixture';
import { liveMovieTreesFixture } from './live-movie-trees-fixture';
import { pcm16WavFixture } from './wav-fixture';

function compiled(html: string) {
  return htmlPayload(html);
}

it('reuses matching WAV files across Stream and Event playback while retaining each cue', () => {
  const project = newProject();
  project.duration = 1;
  project.fps = 10;
  const main = pcm16WavFixture([Array(800).fill(0)], 8000);
  const effect = pcm16WavFixture([[120, 240]], 8000);
  const cues = [main, effect, effect.slice(), pcm16WavFixture([[240, 120]], 8000)].map((bytes, i) =>
    ({startSample: i * 100, frames: (bytes.length - 44) / 2, bytes}));
  const files = exportWebFolder(project, {format:'wav', bytes:main, events:{gain:1, cues}});
  expect([...files.keys()].filter(path => path.endsWith('.wav'))).toEqual([
    'assets/audio/soundtrack.wav', 'assets/audio/event-2.wav', 'assets/audio/event-4.wav',
  ]);
  const player = String(files.get('index.html')) + String(files.get('scripts/player.js'));
  for (const [i, path] of ['soundtrack','event-2','event-2','event-4'].entries())
    expect(player).toContain(JSON.stringify({startSample:i*100,frames:cues[i].frames,path:`assets/audio/${path}.wav`}));
});

it('retains event source groups and requires a valid group for Start cues', () => {
  const bytes = pcm16WavFixture([Array(800).fill(0)], 8000);
  const waveform = { startSample: 100, frames: 800, bytes };
  const soundtrack: HTMLSoundtrack = { format: 'wav', bytes, events: { gain: 1, cues: [
    { ...waveform, assetGroup: 0 }, { ...waveform, assetGroup: 0, ifIdle: true },
  ] } };
  const event = htmlEventAudio(soundtrack, 1, 10, path => path);
  expect(event.cues).toMatchObject([
    { assetGroup: 0, path: 'assets/audio/event-1.wav' },
    { assetGroup: 0, ifIdle: true, path: 'assets/audio/event-2.wav' },
  ]);
  const cue = soundtrack.events!.cues[1];
  delete cue.assetGroup;
  expect(() => htmlEventAudio(soundtrack, 1, 10, path => path)).toThrow('Invalid HTML Start cue identity.');
  cue.assetGroup = 2;
  expect(() => htmlEventAudio(soundtrack, 1, 10, path => path)).toThrow('Invalid HTML Start cue identity.');
});

it('validates separate scene cue timing and multi-pass WAV boundaries for published Movie Clip loops', () => {
  const bytes = pcm16WavFixture([Array(1600).fill(0)], 8000);
  const soundtrack: HTMLSoundtrack = { format: 'wav', bytes, movieLoop: { startFrame: 3, endFrame: 6 } };
  const manifest = () => htmlEventAudio(soundtrack, 1, 30, path => path);
  expect(manifest()).toMatchObject({ main: { frames: 1600 }, cues: [], movieLoop: soundtrack.movieLoop });
  soundtrack.movieLoop!.startFrame = 4;
  expect(manifest).toThrow(/sample grid/);
  soundtrack.movieLoop!.startFrame = 3;
  soundtrack.events = { gain: 1, cues: [{
    startFrame: 0, stopFrame: 1, startSample: 0, stopSample: 267, bytes, frames: 1600,
  }] };
  expect(manifest().cues[0]).toMatchObject({ startFrame: 0, stopFrame: 1 });
  soundtrack.events.cues[0].stopSample = 266;
  expect(manifest).toThrow(/event timing/);
});

it('preserves Movie Clip-local cues and a Stop beyond the published repeat seam', () => {
  const bytes = pcm16WavFixture([Array(1600).fill(0)], 8000);
  const soundtrack: HTMLSoundtrack = { format: 'wav', bytes, movieLoop: { startFrame: 3, endFrame: 6 },
    events: { gain: 1, cues: [{
      movieCue: true, startFrame: 5, stopFrame: 7, startSample: 1333, stopSample: 1867, bytes, frames: 1600,
    }] } };
  const manifest = () => htmlEventAudio(soundtrack, 1, 30, path => path);
  expect(manifest().cues[0]).toMatchObject({
    movieCue: true, startFrame: 5, stopFrame: 7, startSample: 1333, stopSample: 1867,
  });
  soundtrack.events!.cues[0].stopSample = 1866;
  expect(manifest).toThrow(/event timing/);
  soundtrack.events!.cues[0].stopSample = 1867;
  delete soundtrack.events!.cues[0].movieCue;
  expect(manifest).toThrow(/cue range/);
  soundtrack.events!.cues[0].movieCue = true;
  delete soundtrack.movieLoop;
  soundtrack.bytes = pcm16WavFixture([Array(267).fill(0)], 8000);
  expect(manifest).toThrow(/cue clock/);
});

it('exports one graphic definition and separate affine placements for a live tween', () => {
  const project = newProject();
  project.duration = 5;
  const definition = {
    id: 'graphic', name: 'Graphic', width: 20, height: 20,
    shapes: [{
      id: 'artwork', kind: 'rectangle' as const, x: 0, y: 0, width: 20, height: 20,
      rotation: 0, fill: '#ff0000', stroke: '#000000', strokeWidth: 0, points: [],
    }],
  };
  project.symbols = [definition];
  const layer = project.layers[0];
  const instance = symbolInstance(definition, 0, 0);
  layer.keys = [{ frame: 0, shapes: [instance] }, { frame: 4, shapes: [{ ...instance, x: 80 }] }];
  const tween = prepareCreateLiveMotionSpans(project, [{
    layerId: layer.id, span: { id: 'tween', start: 0, end: 4, ease: 'linear', symbolContinuity: 'graphics' },
  }]);
  const data = compiled(exportHTML(tween));
  expect(data.sharedArtwork).toHaveLength(1);
  expect(data.sharedArtwork[0].poses[0]).toMatchObject([{ id: 'artwork', x: 0 }]);
  expect(data.layers[0].keys.map((key: { shapes: unknown[] }) => key.shapes)).toEqual(
    [0, 20, 40, 60, 80].map(x => [{ sharedSymbol: 0, placement: [1, 0, 0, 1, x, 0], opacity: 1, localFrame: 0 }]),
  );
});

it('compiles live interior keys at exact frame times without editing the source or moving held keys', () => {
  const project = livePresentationFixture();
  project.layers[0].locked = true;
  const original = structuredClone(project);
  const data = compiled(exportHTML(project));
  expect(data.layers[0].liveMotionSpans).toBeUndefined();
  expect(data.layers[0].keys.map((key: {frame: number}) => key.frame)).toEqual([0, 1, 2, 3, 4, 8]);
  expect(data.layers[0].keys[2].shapes[0].x).toBe(40);
  expect(data.layers[0].keys.at(-1).shapes).toEqual([]);
  expect(project).toEqual(original);
  expect(() => exportHTML(project, 'sequence')).toThrow('Live ranges');
});

it('preserves the nested movie clock plan across generated HTML keys', () => {
  const project = liveMovieTreesFixture('plain', 'loop');
  const data = compiled(exportHTML(project));
  expect(data.clockPlan).toEqual(compileMovieClockPlan(project));
  expect(data.layers[0].keys.map((key: {frame: number}) => key.frame)).toContain(6);
});

it('rejects an invalid visible live pose while skipping hidden live artwork', () => {
  const project = livePresentationFixture();
  project.layers[0].keys[1].shapes[0].height += 1;
  expect(() => exportHTML(project)).toThrow('same ordered artwork');
  project.layers[0].visible = false;
  const data = compiled(exportHTML(project));
  expect(data.layers[0].visible).toBe(false);
  expect(data.layers[0].keys.map((key: {frame: number}) => key.frame)).toEqual([0, 4, 8]);
});

it('samples live shape dimensions with the same export route', () => {
  const project = livePresentationFixture();
  project.layers[0].liveMotionSpans![0].options = { primitives: true };
  project.layers[0].keys[1].shapes[0].width = 40;
  const middle = compiled(exportHTML(project)).layers[0].keys[2];
  expect(middle.shapes[0]).toMatchObject({ x: 40, width: 30 });
});

it('checks the generated shape budget before allocating the frame range', () => {
  const project = livePresentationFixture();
  project.duration = 100000;
  project.layers = [project.layers[0]];
  const layer = project.layers[0];
  layer.keys = layer.keys.slice(0, 2);
  layer.keys[1].frame = project.duration - 1;
  for (const key of layer.keys)
    key.shapes = Array.from({ length: 11 }, (_, index) => ({ ...key.shapes[0], id: `shape-${index}` }));
  layer.liveMotionSpans![0].end = project.duration - 1;
  expect(() => exportHTML(project)).toThrow('one million compiled shapes');
  expect(layer.keys).toHaveLength(2);
});

it('applies the web folder coordinate precision and artwork sharing options', () => {
  const project = newProject();
  project.duration = 3;
  const shape = { id: 's', kind: 'polygon' as const, x: 0.123456, y: 0, width: 10, height: 10, rotation: 0, fill: '#ff0000',
    stroke: '#000000', strokeWidth: 0, points: [], closed: true,
    contours: [[{ x: 0.123456, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10.987654 }]] };
  project.layers[0].keys = [0, 1, 2].map(frame => ({ frame, shapes: [{ ...shape, x: frame + 0.123456 }] }));
  const data = (options?: Parameters<typeof exportWebFolder>[5]) =>
    String(exportWebFolder(project, undefined, 'fit', undefined, undefined, options).get('data/animation.js'));
  expect(data()).toContain('"$ref"');
  expect(data()).toContain('"x":1.123');
  expect(data({ shareArtwork: false })).not.toContain('"$ref"');
  expect(data({ shareArtwork: false })).toContain('"x":1.123456');
  expect(data({ decimals: 2, shareArtwork: true })).toMatch(/"x":1.12[,}]/);
});

it('leaves out the from-disk media copy when the export is only for a website', () => {
  const project = newProject();
  project.assets = [{ id: 'image', path: 'assets/bitmaps/image.png', bitmap: { name: 'Image', width: 1, height: 1,
    dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==' } }];
  project.layers[0].keys[0].shapes = [{ id: 'art', kind: 'rectangle', x: 0, y: 0, width: 20, height: 20, rotation: 0,
    fill: '#ff0000', stroke: '#000000', strokeWidth: 0, points: [],
    bitmap: { assetId: 'image', x: 0, y: 0, width: 20, height: 20, repeat: false } }];
  // A page opened from disk can draw and mask its own image files, so they need no copy.
  expect(exportWebFolder(project).has('data/local-media.js')).toBe(false);
  // Blur reads the image's pixels back, which a page opened from disk may not do.
  project.layers[0].keys[0].shapes[0].blurRadius = 4;
  const local = exportWebFolder(project);
  expect(local.has('data/local-media.js')).toBe(true);
  const website = exportWebFolder(project, undefined, 'fit', undefined, undefined,
    { decimals: 3, shareArtwork: true, playFromDisk: false });
  expect(website.has('data/local-media.js')).toBe(false);
  expect([...website.keys()].some(path => path.startsWith('assets/images/'))).toBe(true);
  expect(String(website.get('scripts/player.js'))).toContain('exported for a website');
});
