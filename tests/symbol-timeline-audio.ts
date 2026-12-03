import { showAudioClipSection } from './audio-clip-section';
import { expect, type Page } from '@playwright/test';
import { expectAudioImportComplete } from './audio-file-drop';
import { buttonSoundFixture, openButtonSoundTools } from './button-sound';
import { installMovieAudioClock } from './test-movie-audio';
import { pcm16WavFixture } from './wav-fixture';
import { symbolInstance } from '../packages/geometry/src/symbols';
import { clone, keyAt, type Project, type Vector } from '../packages/document/src';

function graphicMix(samplesPerFrame: number, wave: (sample: number) => number = () => 1) {
  return [0, 0, -.25, .375, 0, .125, -.125, .125, .375, 0, 0, 0]
    .flatMap(level => Array.from({ length: samplesPerFrame }, (_, i) => level * wave(i)));
}

export function sceneGraphicAudioFixture(name?: string, sampleRate = 8000) {
  const { project, path } = symbolTimelineAudioFixture(name);
  project.schemaVersion = 77;
  project.duration = 12;
  const step = sampleRate / project.fps;
  Object.assign(project.assets[0].audio!, { frames: step * 6, sampleRate });
  const symbol = project.symbols![0];
  symbol.timeline!.audioClips = [{ id: 'cue', assetId: 'beep', layerId: '@base',
    startFrame: 1, offsetSamples: step, endSamples: step * 5, gain: .5 }];
  const loop = symbolInstance(symbol, 100, 100);
  loop.symbolPlayback = { mode: 'loop', firstFrame: 2 };
  const once = symbolInstance(symbol, 280, 100);
  once.symbolPlayback = { mode: 'once', firstFrame: 1 };
  const frozen = symbolInstance(symbol, 440, 100);
  frozen.symbolPlayback = { mode: 'single', firstFrame: 2 };
  project.layers[0].keys = [{ frame: 0, shapes: [frozen] }, { frame: 2, shapes: [loop] }, { frame: 8, shapes: [] }];
  project.layers.push({ id: 'once', name: 'Play once', visible: true, locked: false,
    keys: [{ frame: 0, shapes: [] }, { frame: 6, shapes: [once] }] });
  // The 48 kHz export fixture uses a tone that can be verified after lossy encoding.
  const wave = (i: number) => sampleRate === 48000 ? Math.round(Math.sin(2 * Math.PI * (i % 48) / 48) * 64) / 64 : 1;
  const samples = [28672, 8192, -16384, 24576, 4096, 28672]
    .flatMap(level => Array.from({ length: step }, (_, i) => level * wave(i)));
  return { project, path, bytes: pcm16WavFixture([samples], sampleRate), mix: graphicMix(step, wave) };
}

export function sceneMovieSoundtrackFixture(name?: string, tone = true) {
  const fixture = sceneGraphicAudioFixture(name, 48000);
  const { project } = fixture;
  const source = project.symbols![0];
  const instance = symbolInstance(source, 100, 100);
  instance.symbolPlayback = { mode: 'movie', firstFrame: 2 };
  project.layers = [project.layers[0]];
  project.layers[0].keys = [
    { frame: 0, shapes: [] }, { frame: 2, shapes: [instance] },
    { frame: 4, shapes: [{ ...instance, x: 120 }] }, { frame: 7, shapes: [] },
    { frame: 9, shapes: [{ ...instance, symbolPlayback: { mode: 'movie', firstFrame: 1 } }] },
  ];
  const levels = [0, 0, -.25, .375, 0, .125, -.25, 0, 0, .125, -.25, .375];
  const wave = (i: number) => tone ? Math.round(Math.sin(2 * Math.PI * (i % 48) / 48) * 64) / 64 : 1;
  const samples = [28672, 8192, -16384, 24576, 4096, 28672].flatMap(level => Array<number>(2400).fill(level));
  return { ...fixture, bytes: tone ? fixture.bytes : pcm16WavFixture([samples], 48000), levels,
    mix: levels.flatMap(level => Array.from({ length: 2400 }, (_, i) => level * wave(i))) };
}

export function sceneMovieWaveformFixture(name?: string) {
  const fixture = sceneMovieSoundtrackFixture(name, false), project = fixture.project;
  const distant = clone(project.symbols![0]), distantPath = 'assets/audio/movie-distant.wav';
  distant.id = 'distant-movie';
  distant.name = 'Distant movie';
  distant.timeline!.audioClips![0].assetId = 'distant-audio';
  project.symbols!.push(distant);
  project.assets.push({ ...clone(project.assets[0]), id: 'distant-audio', path: distantPath });
  project.duration = 140;
  project.layers[0].keys.push({ frame: 12, shapes: [] }, { frame: 118, shapes: [
    { ...symbolInstance(distant, 100, 100), symbolPlayback: { mode: 'movie', firstFrame: 2 } },
  ] }, { frame: 122, shapes: [] });
  return { ...fixture, distantPath };
}

export function sceneMovieLayerWaveformFixture(name?: string) {
  const fixture = sceneMovieWaveformFixture(name), project = fixture.project;
  const owner = project.layers[0], distant = project.symbols![1];
  owner.keys = owner.keys.filter(key => key.frame <= 12);
  const nested = symbolInstance(distant, 0, 0);
  nested.symbolPlayback = { mode: 'movie', firstFrame: 2 };
  const wrapper = { id: 'movie-wrapper', name: 'Movie wrapper', width: 80, height: 80,
    shapes: [nested], timeline: { duration: 3, keys: [] } };
  project.symbols!.push(wrapper);
  const placement = symbolInstance(wrapper, 120, 120);
  placement.symbolPlayback = { mode: 'movie', firstFrame: 0 };
  project.layers.push({ id: 'movie-row', name: 'Nested movie placement', visible: true, locked: false, keys: [
    { frame: 0, shapes: [] }, { frame: 6, shapes: [placement] }, { frame: 9, shapes: [] },
    { frame: 118, shapes: [{ ...placement, id: 'distant-wrapper' }] }, { frame: 122, shapes: [] },
  ] });
  return { ...fixture, ownerId: owner.id };
}

export async function verifyMovieClipLayerWaveforms(page: Page, ownerId: string, levels: number[], initiallyMissing = false) {
  const timeline = page.getByRole('region', { name: 'Timeline', exact: true });
  const overlay = timeline.getByRole('img', { name: 'Timeline layer audio waveforms', exact: true });
  const direct = overlay.locator(`[data-layer-audio="${ownerId}"]`), nested = overlay.locator('[data-layer-audio="movie-row"]');
  const directSamples = direct.locator('[data-layer-audio-samples]'), nestedSamples = nested.locator('[data-layer-audio-samples]');
  const refresh = timeline.getByRole('button', { name: 'Refresh audio waveform', exact: true });
  if (initiallyMissing) {
    await expect(overlay).toHaveAttribute('data-layer-audio-state', 'partial', { timeout: 4500 });
    await expect(directSamples).toHaveAttribute('d', graphicWavePath(levels, 18));
    await expect(nestedSamples).toHaveAttribute('d', '');
    await expect(nested).toHaveAttribute('aria-label', /Audio unavailable/);
    await page.evaluate(() => Reflect.set(window, 'distantMovieAudioMissing', false));
    await refresh.click();
  }
  await expect(overlay).toHaveAttribute('data-layer-audio-state', 'ready', { timeout: 4500 });
  await expect(directSamples).toHaveAttribute('d', graphicWavePath(levels, 18));
  await expect(nestedSamples).toHaveAttribute('d', graphicWavePath([-.25, .375, 0], 18, 6));
  await expect(nested).toHaveAttribute('aria-label', /Beep \(Distant movie · Movie Clip\)/);

  const grid = (await timeline.getByLabel('Timeline frames', { exact: true }).boundingBox())!;
  await page.mouse.click(grid.x + 6 * 18 + 1, grid.y + 10);
  await expect(direct.locator('[data-layer-audio-active]')).toHaveAttribute('d', 'M90,2H126V26H90Z');
  await expect(nested.locator('[data-layer-audio-active]')).toHaveAttribute('d', 'M108,2H144V26H108Z');
  await page.mouse.move(grid.x + 1, grid.y + 10);
  await page.mouse.wheel(0, -100);
  await expect(nestedSamples).toHaveAttribute('d', graphicWavePath([-.25, .375, 0], 24, 6));
  await timeline.getByRole('scrollbar', { name: 'Timeline scroll', exact: true }).evaluate(element => { element.scrollLeft = 110 * 24; });
  await expect(overlay).toHaveAttribute('data-start-frame', '110');
  await expect(direct).toHaveCount(0);
  await expect(nestedSamples).toHaveAttribute('d', graphicWavePath([-.25, .375, 0, .125], 24, 8));
}

export async function verifyMovieClipWaveform(page: Page, levels: number[], initiallyMissing = false) {
  const timeline = page.getByRole('region', { name: 'Timeline', exact: true });
  const lane = timeline.locator('[data-waveform-state]');
  const samples = lane.locator('[data-waveform-samples]');
  const slider = lane.getByRole('slider', { name: 'Audio waveform timeline position', exact: true });
  await expect(lane).toHaveAttribute('data-waveform-state', 'ready', { timeout: 4500 });
  await expect(samples).toHaveAttribute('d', graphicWavePath(levels, 18));
  await slider.press('Home');
  const clock = await installMovieAudioClock(page, 48000);
  const audition = lane.getByRole('button', { name: 'Audition timeline seeking', exact: true });
  await audition.click();
  await expect(audition).toHaveAttribute('data-audition-ready', 'true');
  const area = (await slider.boundingBox())!;
  await page.mouse.click(area.x + 3 * 18 + 1, area.y + 10);
  await expect(slider).toHaveAttribute('aria-valuenow', '4');
  await expect(lane.locator('[data-current-enabled-audio-spans]')).toHaveAttribute('d', 'M36,2H72V44H36Z');
  await expect(lane.getByLabel('Visible audio clips at current frame')).toHaveAttribute('title', /Beep \(Sound button · Movie Clip\).*first scene pass/);
  await expect.poll(async () => (await clock()).records.length).toBe(1);
  expect((await clock()).records[0].samples).toEqual(Array<number>(2400).fill(.375));
  await audition.click();

  const track = (await timeline.getByLabel('Timeline frames', { exact: true }).boundingBox())!;
  await page.mouse.move(track.x + 1, track.y + 10);
  await page.mouse.wheel(0, -100);
  await expect(samples).toHaveAttribute('d', graphicWavePath(levels, 24));
  const rail = timeline.getByRole('scrollbar', { name: 'Timeline scroll', exact: true });
  await rail.evaluate(element => { element.scrollLeft = 110 * 24; });
  await expect(lane).toHaveAttribute('data-start-frame', '110');
  if (initiallyMissing) {
    await expect(lane).toHaveAttribute('data-waveform-state', 'error');
    await expect(lane).toHaveAttribute('title', /Distant Movie Clip audio unavailable/);
    await page.evaluate(() => Reflect.set(window, 'distantMovieAudioMissing', false));
    await lane.getByRole('button', { name: 'Refresh audio waveform', exact: true }).click();
  }
  await expect(samples).toHaveAttribute('d', graphicWavePath([-.25, .375, 0, .125], 24, 8));
}

export function nestedGraphicAudioFixture(name?: string, sampleRate = 48000, tone = false) {
  const fixture = sceneGraphicAudioFixture(name, sampleRate);
  const { project } = fixture;
  const sound = project.symbols![0];
  const artwork = { ...sound.shapes[0], id: 'wrapper-art' };
  const child = symbolInstance(sound, 0, 0);
  child.symbolPlayback = { mode: 'loop', firstFrame: 1 };
  project.symbols!.push({
    id: 'wrapper', name: 'Graphic wrapper', width: 80, height: 80, shapes: [artwork],
    timeline: { duration: 5, keys: [], layers: [
      { id: 'inner-track', name: 'Inner graphic', visible: true, locked: false,
        keys: [{ frame: 0, shapes: [] }, { frame: 1, shapes: [child] }, { frame: 4, shapes: [] }] },
    ] },
  });
  for (const layer of project.layers)
    for (const key of layer.keys)
      for (const instance of key.shapes) instance.symbolId = 'wrapper';
  project.layers[0].keys[2].frame = 10;
  project.layers[1].keys[1].shapes[0].symbolPlayback = { mode: 'once', firstFrame: 2 };

  const step = sampleRate / project.fps;
  const levels = [0, 0, -.25, .375, 0, 0, -.125, .125, .375, 0, 0, 0];
  const source = [28672, 8192, -16384, 24576, 4096, 28672].flatMap(level => Array<number>(step).fill(level));
  const wave = (i: number) => tone && sampleRate === 48000 ? Math.round(Math.sin(2 * Math.PI * (i % 48) / 48) * 64) / 64 : 1;
  return { ...fixture, bytes: tone ? fixture.bytes : pcm16WavFixture([source], sampleRate),
    mix: levels.flatMap(level => Array.from({ length: step }, (_, i) => level * wave(i))), levels };
}

export async function verifyNestedGraphicWaveforms(page: Page, layerId: string, levels: number[]) {
  const timeline = page.getByRole('region', { name: 'Timeline', exact: true });
  const lane = timeline.locator('[data-waveform-state]');
  await expect(lane).toHaveAttribute('data-waveform-state', 'ready', { timeout: 4500 });
  await expect(lane.locator('[data-waveform-samples]')).toHaveAttribute('d', graphicWavePath(levels, 18));
  const overlay = timeline.getByRole('img', { name: 'Timeline layer audio waveforms', exact: true });
  const row = overlay.locator(`[data-layer-audio="${layerId}"]`);
  await expect(row.locator('[data-layer-audio-samples]')).toHaveAttribute(
    'd', graphicWavePath([-.25, .375, 0, 0, .125, -.25, .375], 18, 2));
  await expect(row).toHaveAttribute('aria-label', /Beep \(Sound button\)/);
}

export function graphicVideoAudioFixture(name?: string, source: 'placed' | 'nested' | 'movie' = 'placed') {
  const fixture = source === 'movie' ? sceneMovieSoundtrackFixture(name)
    : source === 'nested' ? nestedGraphicAudioFixture(name, 48000, true) : sceneGraphicAudioFixture(name, 48000);
  const { project } = fixture;
  project.width = project.height = 32;
  const picture: Vector = { id: 'picture', kind: 'rectangle', x: 0, y: 0, width: 32, height: 32,
    fill: '#ff0000', stroke: '#000000', strokeWidth: 0, rotation: 0, points: [] };
  project.layers.unshift({ id: 'picture-layer', name: 'Picture timing', visible: true, locked: false,
    keys: [{ frame: 0, shapes: [picture] }, { frame: 2, shapes: [{ ...picture, fill: '#00ff00' }] },
      { frame: 5, shapes: [{ ...picture, fill: '#0000ff' }] }, { frame: 8, shapes: [{ ...picture, fill: '#00ff00' }] },
      { frame: 9, shapes: [picture] }] });
  if (source === 'movie') {
    const movie = project.symbols![0];
    const marker = { ...movie.shapes[0], x: 0, y: 0, width: 8, height: 8, fill: '#ffffff' };
    movie.width = movie.height = 8;
    movie.shapes = [marker];
    movie.timeline!.keys = ['#bbbbbb', '#424242', '#000000'].map((fill, index) =>
      ({ frame: index + 1, shapes: [{ ...marker, fill }] }));
    const [background, placement] = project.layers;
    background.keys = Array.from({ length: project.duration }, (_, frame) => ({
      frame,
      shapes: [
        ...keyAt(background, frame).shapes,
        ...keyAt(placement, frame).shapes.map(instance =>
          ({ ...instance, x: 0, y: 0, width: 8, height: 8 })),
      ],
    }));
    project.layers = [background];
  }
  return fixture;
}

export function moveMovieSoundToGraphic(project: Project) {
  const movie = project.symbols![0], timeline = movie.timeline!;
  const graphic = {
    ...clone(movie), id: 'movie-sound-graphic', name: 'Movie soundtrack Graphic',
  };
  delete timeline.audioClips;
  const placement = symbolInstance(graphic, movie.width + 2, 0);
  placement.symbolPlayback = { mode: 'loop', firstFrame: 0 };
  timeline.layers = [...(timeline.layers ?? []), { id: 'movie-graphic-layer', name: 'Graphic sound',
    visible: true, locked: false, keys: [{ frame: 0, shapes: [placement] }] }];
  project.symbols!.push(graphic);
}

export async function verifyMovieClipAudioPreview(page: Page, mix: number[], graphicLayer?: string) {
  if (graphicLayer) {
    const timeline = page.getByRole('region', { name: 'Timeline', exact: true });
    await expect(timeline.locator('[data-waveform-samples]')).toHaveAttribute('d', /^M/);
    const overlay = timeline.getByRole('img', { name: 'Timeline layer audio waveforms', exact: true });
    await expect(overlay.locator(`[data-layer-audio="${graphicLayer}"] [data-layer-audio-samples]`)).toHaveAttribute('d', /^M/);
  }
  const samples = mix.map(sample => sample === 0 ? 0 : sample);
  const clock = await installMovieAudioClock(page, 48000);
  await page.evaluate(() => {
    const context = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...options: unknown[]) {
      if (type !== '2d') return null;
      return Reflect.apply(context, this, [type, ...options]);
    } as typeof context;
  });
  const control = page.getByRole('button', { name: 'Control', exact: true });
  await control.click();
  await page.getByRole('button', { name: /^Test movie\b/i }).click();
  const movie = page.getByRole('dialog', { name: 'Test movie', exact: true });
  const play = movie.getByRole('button', { name: 'Play once with Movie Clip audio', exact: true });
  const pause = movie.getByRole('button', { name: 'Pause movie', exact: true });
  const resume = movie.getByRole('button', { name: 'Resume movie', exact: true });
  await expect(play).toBeEnabled({ timeout: 5000 });
  const at = (seconds: number) => page.evaluate(time => { Reflect.get(window, 'movieAudioClock').time = time; }, seconds);
  const pixel = () => movie.locator('canvas').evaluate(canvas =>
    Array.from((canvas as HTMLCanvasElement).getContext('2d')!.getImageData(4, 4, 1, 1).data));
  await play.click();
  await expect(pause).toBeEnabled();
  expect((await clock()).records[0]).toMatchObject({ samples, rate: 48000, offset: 0, loop: false });
  await expect.poll(pixel).toEqual([255, 0, 0, 255]);
  await at(.105);
  await expect.poll(pixel).toEqual([66, 66, 66, 255]);
  await pause.click();
  await expect(resume).toBeEnabled();
  await expect.poll(pixel).toEqual([66, 66, 66, 255]);
  await resume.click();
  await expect(pause).toBeEnabled();
  await at(.205);
  await expect.poll(pixel).toEqual([255, 255, 255, 255]);
  await at(.46);
  await expect.poll(pixel).toEqual([187, 187, 187, 255]);
  await at(.602);
  await expect(play).toBeEnabled();
  expect(await clock()).toMatchObject({ stopped: 1, closed: 1, paused: 1, resumed: 1 });
  await play.click();
  await expect(pause).toBeEnabled();
  await expect.poll(pixel).toEqual([255, 0, 0, 255]);
  expect((await clock()).records[1]).toMatchObject({ samples, when: .602, offset: 0 });
  await movie.getByRole('button', { name: 'Close ×', exact: true }).click();
  await expect.poll(async () => (await clock()).closed).toBe(2);
  await expect(control).toBeFocused();
}

export function loopMovieClipFixture(name?: string, independent = false) {
  const fixture = graphicVideoAudioFixture(name, 'movie');
  const { project } = fixture;
  const sound = project.symbols![0];
  sound.timeline!.duration = 2;
  sound.timeline!.keys = [{ frame: 1, shapes: [{ ...sound.shapes[0], fill: '#00ff00' }] }];
  sound.shapes[0].fill = '#ff0000';
  project.duration = 3;
  const survivor = { ...symbolInstance(sound, 0, 0), symbolPlayback: { mode: 'movie' as const, firstFrame: 0 } };
  const returning = { ...symbolInstance(sound, 16, 0), symbolPlayback: { mode: 'movie' as const, firstFrame: 1 } };
  project.layers[0].keys = [{ frame: 0, shapes: [survivor, returning] }, { frame: 1, shapes: [survivor] },
    { frame: 2, shapes: [survivor, returning] }];
  if (independent) project.audioClips = [
    { id: 'event', assetId: 'beep', startFrame: 2, offsetSamples: 0, endSamples: 9600, gain: .25, startMode: 'event' },
    { id: 'start', assetId: 'beep', startFrame: 1, offsetSamples: 0, endSamples: 4800, gain: .25, startMode: 'if-idle' },
  ];
  const source = [28672, 8192, -16384, 24576, 4096, 28672].flatMap(level => Array<number>(2400).fill(level));
  const samples = [.125, .125, .125, .125, 0, .25, 0, .125, .125].flatMap(level => Array<number>(2400).fill(level));
  return { ...fixture, bytes: pcm16WavFixture([source], 48000), samples };
}

export function movieTimelineEventFixture(name?: string, authored = true) {
  const fixture = loopMovieClipFixture(name);
  const clip = fixture.project.symbols![0].timeline!.audioClips![0];
  Object.assign(clip, { startFrame: 0, offsetSamples: 2400, endSamples: 12000, gain: .5 });
  if (authored) clip.startMode = 'event';
  return fixture;
}

export function publishedMovieTimelineEventFixture(name?: string) {
  const fixture = movieTimelineEventFixture(name);
  const { project } = fixture;
  const timeline = project.symbols![0].timeline!;
  timeline.duration = 4;
  const event = timeline.audioClips![0];
  event.playbackFrames = 2;
  timeline.audioClips!.push({ ...event, id: 'start', startFrame: 1, endSamples: 7200,
    gain: .25, startMode: 'if-idle', playbackFrames: 1 });
  const artwork = project.layers[0].keys[0].shapes[0];
  project.layers[0].keys = [{ frame: 0, shapes: [{ ...artwork, symbolPlayback: { mode: 'movie', firstFrame: 1 } }] }];
  return { ...fixture, samples: Array<number>(28800).fill(0) };
}

export function movieLocalOnePassFixture(name?: string) {
  const fixture = publishedMovieTimelineEventFixture(name);
  const { project } = fixture;
  delete project.symbols![0].timeline!.audioClips![0].playbackFrames;
  project.layers[0].keys[0].shapes[0].symbolPlayback = { mode: 'movie', firstFrame: 0 };
  return fixture;
}

export async function verifyPublishedMovieLocalOnePass(page: Page) {
  const clock = await installMovieAudioClock(page, 48000);
  const canvas = page.locator('canvas');
  const at = (seconds: number) => page.evaluate(value => { Reflect.get(window, 'movieAudioClock').time = value; }, seconds);
  await page.getByRole('button', { name: 'Play animation', exact: true }).click();
  await expect(canvas).toHaveAttribute('data-audio', 'playing');
  await at(.153);
  await expect(canvas).toHaveAttribute('data-frame', '2');
  await expect(canvas).toHaveAttribute('data-audio', 'tail');
  const { records } = await clock();
  expect(records.map(record => record.samples.length)).toEqual([7200, 9600]);
  expect(records[0].samples.every(sample => sample === 0)).toBe(true);
  await at(.21);
  await expect(page.getByRole('button', { name: 'Replay animation', exact: true })).toBeEnabled();
  expect(await clock()).toMatchObject({ closed: 1 });
}

export async function verifyPublishedMovieTimelineEvents(page: Page) {
  const clock = await installMovieAudioClock(page, 48000);
  const canvas = page.locator('canvas');
  const play = page.getByRole('button', { name: 'Play animation', exact: true });
  const pause = page.getByRole('button', { name: 'Pause animation', exact: true });
  const stop = page.getByRole('button', { name: 'Stop animation', exact: true });
  const at = (seconds: number) => page.evaluate(time => { Reflect.get(window, 'movieAudioClock').time = time; }, seconds);
  await expect(play).toBeEnabled();
  await play.click();
  await expect(pause).toBeEnabled();
  const [main, ...first] = (await clock()).records;
  expect(main).toMatchObject({ loop: true, loopStart: 0, loopEnd: .6 });
  expect(main.samples).toHaveLength(28800);
  expect(main.samples.every(sample => sample === 0)).toBe(true);
  const event = first.find(record => record.samples.length === 9600)!;
  const firstStart = first.find(record => record.samples.length === 4800)!;
  expect(event).toMatchObject({ when: .15, scheduledStop: .25 });
  expect(firstStart).toMatchObject({ when: 0, scheduledStop: .05 });
  const verifySamples = (record: typeof event, levels: number[]) => {
    expect(record.samples).toHaveLength(levels.length * 2400);
    const error = record.samples.reduce((peak, sample, index) =>
      Math.max(peak, Math.abs(sample * record.gain - levels[Math.floor(index / 2400)])), 0);
    expect(error).toBeLessThanOrEqual(record.gain / 32768 + 1e-7);
  };
  verifySamples(event, [8192, -16384, 24576, 4096].map(sample => sample / 65536));
  verifySamples(firstStart, [8192, -16384].map(sample => sample / 131072));
  await at(.21);
  await expect(canvas).toHaveAttribute('data-frame', '1');
  expect((await clock()).records.filter(record => record.samples.length === 4800)).toHaveLength(1);
  await at(.37);
  await expect.poll(async () => (await clock()).records.some(record => Math.abs(record.when - .35) < 1e-8)).toBe(true);
  await pause.click();
  await expect(play).toBeEnabled();
  await at(.6);
  await play.click();
  await expect(pause).toBeEnabled();
  await at(.633);
  await expect.poll(async () => (await clock()).records.filter(record => record.samples.length === 4800).length).toBe(2);
  const resumedStart = (await clock()).records.at(-1)!;
  expect(resumedStart.when).toBeCloseTo(.633, 8);
  expect(resumedStart.scheduledStop).toBeCloseTo(.68, 8);
  verifySamples(resumedStart, [8192, -16384].map(sample => sample / 131072));
  const acrossSeam = (await clock()).records.find(record => Math.abs(record.when - .78) < 1e-8)!;
  expect(acrossSeam.scheduledStop).toBeCloseTo(.88, 8);
  await at(.834);
  await expect(canvas).toHaveAttribute('data-frame', '0');
  expect((await clock()).records.find(record => Math.abs(record.when - .78) < 1e-8)?.stopped).toBe(false);
  await stop.click();
  await expect(play).toBeFocused();
  await expect(stop).toBeDisabled();
  await expect(canvas).toHaveAttribute('data-frame', '0');
  expect((await clock()).closed).toBe(1);
  await play.click();
  await expect(pause).toBeEnabled();
}

export function movieTimelineStartStopFixture(name?: string) {
  const fixture = movieTimelineEventFixture(name);
  const { project } = fixture;
  const timeline = project.symbols![0].timeline!;
  timeline.duration = 4;
  const event = timeline.audioClips![0];
  event.gain = .25;
  event.startMode = 'event';
  event.playbackFrames = 2;
  timeline.audioClips!.push({ ...event, id: 'start', startFrame: 1, endSamples: 7200, startMode: 'if-idle', playbackFrames: 1 });
  project.duration = 4;
  project.layers[0].keys = [{ frame: 0, shapes: [project.layers[0].keys[0].shapes[0]] }];
  return fixture;
}

export async function verifyMovieTimelineStartStop(page: Page) {
  const clock = await installMovieAudioClock(page, 48000);
  const open = async () => {
    await page.getByRole('button', { name: 'Control', exact: true }).click();
    await page.getByRole('button', { name: /^Test movie\b/i }).click();
  };
  await open();
  const movie = page.getByRole('dialog', { name: 'Test movie', exact: true });
  const play = movie.getByRole('button', { name: 'Play once with Movie Clip audio', exact: true });
  const pause = movie.getByRole('button', { name: 'Pause movie', exact: true });
  const resume = movie.getByRole('button', { name: 'Resume movie', exact: true });
  const close = movie.getByRole('button', { name: 'Close ×', exact: true });
  const at = (seconds: number) => page.evaluate(time => { Reflect.get(window, 'movieAudioClock').time = time; }, seconds);

  await play.click();
  await expect(pause).toBeEnabled();
  expect((await clock()).records[1]).toMatchObject({ when: 0, scheduledStop: .1 });
  await at(.055);
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  expect((await clock()).records.filter(record => record.samples.length === 4800)).toHaveLength(0);
  await close.click();

  await open();
  await play.click();
  await expect(pause).toBeEnabled();
  await at(.075);
  await pause.click();
  await expect(resume).toBeEnabled();
  await at(.27);
  await resume.click();
  await expect(pause).toBeEnabled();
  await at(.301);
  await expect.poll(async () => (await clock()).records.filter(record => record.samples.length === 4800).length).toBe(1);
  const idleStart = (await clock()).records.at(-1)!;
  expect(idleStart.when).toBeCloseTo(.301, 8);
  expect(idleStart.scheduledStop).toBeCloseTo(.35, 8);
  const expected = [8192, -16384].flatMap(level => Array<number>(2400).fill(level / 131072));
  expect(idleStart.samples.map(sample => sample * idleStart.gain)).toEqual(expected);
  await close.click();
  await expect.poll(async () => (await clock()).closed).toBe(2);
}

export async function authorMovieTimelineEvent(page: Page) {
  const workspace = await openButtonSoundTools(page);
  const timeline = workspace.getByLabel('Timeline frames', { exact: true });
  await timeline.click({ position: { x: 9, y: 38 } });
  const sync = workspace.getByRole('region', { name: 'Keyframe sound', exact: true }).getByLabel('Sound sync for Beep', { exact: true });
  await expect(sync).toHaveValue('overlap');
  await sync.selectOption('event');
  await timeline.press('Control+z');
  await expect(sync).toHaveValue('overlap');
  await timeline.press('Control+Shift+z');
  await expect(sync).toHaveValue('event');
  await page.getByRole('button', { name: 'Save and return to scene', exact: true }).click();
}

export async function verifyMovieTimelineEvents(page: Page) {
  const clock = await installMovieAudioClock(page, 48000);
  await page.getByRole('button', { name: 'Control', exact: true }).click();
  await page.getByRole('button', { name: /^Test movie\b/i }).click();
  const movie = page.getByRole('dialog', { name: 'Test movie', exact: true });
  const play = movie.getByRole('button', { name: 'Play once with Movie Clip audio', exact: true });
  const pause = movie.getByRole('button', { name: 'Pause movie', exact: true });
  const resume = movie.getByRole('button', { name: 'Resume movie', exact: true });
  const at = (seconds: number) => page.evaluate(time => { Reflect.get(window, 'movieAudioClock').time = time; }, seconds);
  await play.click();
  await expect(pause).toBeEnabled();
  const [main, ...events] = (await clock()).records;
  expect(main.samples).toHaveLength(7200);
  expect(main.samples.every(sample => sample === 0)).toBe(true);
  expect(events.map(event => [event.when, event.samples.length])).toEqual([[0, 9600], [.1, 9600]]);
  const expected = [8192, -16384, 24576, 4096].flatMap(level => Array<number>(2400).fill(level / 65536));
  for (const event of events) {
    expect(event.samples.map(sample => sample * event.gain)).toEqual(expected);
  }
  const overlap = await page.evaluate(async () => {
    const records = Reflect.get(window, 'movieAudioClock').records.slice(1);
    const audio = new OfflineAudioContext(1, 14400, 48000);
    for (const record of records) {
      const source = audio.createBufferSource();
      const buffer = audio.createBuffer(1, record.samples.length, record.rate);
      buffer.copyToChannel(Float32Array.from(record.samples), 0);
      source.buffer = buffer;
      const gain = audio.createGain();
      gain.gain.value = record.gain;
      source.connect(gain).connect(audio.destination);
      source.start(record.when, record.offset);
    }
    return Array.from((await audio.startRendering()).getChannelData(0));
  });
  expect(overlap).toEqual(Array.from({ length: 14400 }, (_, sample) =>
    (expected[sample] ?? 0) + (expected[sample - 4800] ?? 0)));

  await at(.075);
  await pause.click();
  await expect(resume).toBeEnabled();
  const paused = (await clock()).records;
  expect(paused[1].stopped).toBe(false);
  expect(paused[2].stopped).toBe(true);
  await at(.09);
  await resume.click();
  await expect(pause).toBeEnabled();
  const resumed = (await clock()).records.at(-1)!;
  expect(resumed.when).toBeCloseTo(.115, 8);
  expect(resumed.samples).toHaveLength(9600);
  await at(.17);
  await expect(movie.getByRole('button', { name: 'Stop audio tail', exact: true })).toBeEnabled();
  await movie.getByRole('button', { name: 'Stop audio tail', exact: true }).click();
  await expect.poll(async () => (await clock()).closed).toBe(1);
  await movie.getByRole('button', { name: 'Close ×', exact: true }).click();
}

async function openLoopMovieAudio(page: Page) {
  const clock = await installMovieAudioClock(page, 48000);
  await page.evaluate(() => {
    const context = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...options: unknown[]) {
      return type === '2d' ? Reflect.apply(context, this, [type, ...options]) : null;
    } as typeof context;
  });
  const control = page.getByRole('button', { name: 'Control', exact: true });
  await control.click();
  await page.getByRole('button', { name: /^Test movie\b/i }).click();
  const movie = page.getByRole('dialog', { name: 'Test movie', exact: true });
  const loop = movie.getByRole('button', { name: 'Loop with Movie Clip audio', exact: true });
  const pause = movie.getByRole('button', { name: 'Pause movie', exact: true });
  const resume = movie.getByRole('button', { name: 'Resume movie', exact: true });
  const stop = movie.getByRole('button', { name: 'Stop movie audio', exact: true });
  const at = (seconds: number) => page.evaluate(time => { Reflect.get(window, 'movieAudioClock').time = time; }, seconds);
  const pixels = () => movie.locator('canvas').evaluate(canvas => {
    const context = (canvas as HTMLCanvasElement).getContext('2d')!;
    return [4, 20].map(x => Array.from(context.getImageData(x, 4, 1, 1).data).slice(0, 3));
  });
  await loop.click();
  await expect(pause).toBeEnabled();
  return { at, pixels, control, movie, loop, pause, resume, stop, clock };
}

export async function verifyLoopMovieClipLocalEvents(page: Page) {
  const { at, pixels, movie, pause, resume, stop, clock } = await openLoopMovieAudio(page);
  const [main, ...firstCues] = (await clock()).records;
  expect(main).toMatchObject({ loop: true, loopStart: .15, loopEnd: .45 });
  expect(main.samples.every(sample => sample === 0)).toBe(true);
  const expected = [8192, -16384, 24576, 4096].flatMap(level => Array<number>(2400).fill(level / 65536));
  expect(firstCues.map(cue => Math.round(cue.when * 48000)).sort((a,b) => a-b))
    .toEqual([0, 4800, 7200, 9600]);
  for (const cue of firstCues) expect(cue.samples.map(sample => sample * cue.gain)).toEqual(expected);
  await at(.105);
  await pause.click();
  await expect(resume).toBeEnabled();
  const paused = await clock();
  expect(paused.records.find(cue => cue.when === 0 && !cue.loop)?.stopped).toBe(false);
  expect(paused.records.find(cue => cue.when === .15 && !cue.loop)?.stopped).toBe(true);
  await at(.2);
  await resume.click();
  await expect(pause).toBeEnabled();
  await at(.548);
  // The returning instance reaches local frame 1 at the repeat seam,
  // while the first intro-only trigger never restarts.
  await expect.poll(async () => (await clock()).records.some(cue =>
    !cue.loop && Math.abs(cue.when - .548) < .001 && Math.abs(cue.offset - .003) < .001)).toBe(true);
  await expect.poll(pixels).toEqual([[0, 255, 0], [255, 0, 0]]);
  expect((await clock()).records.filter(cue => !cue.loop && cue.when === 0)).toHaveLength(1);
  await stop.click();
  await expect.poll(async () => (await clock()).closed).toBe(1);
  await movie.getByRole('button', { name: 'Close ×', exact: true }).click();
}

export async function verifyLoopMovieClipAudio(page: Page, samples: number[]) {
  const { at, pixels, control, movie, loop, pause, resume, stop, clock } = await openLoopMovieAudio(page);
  const red = [255, 0, 0], green = [0, 255, 0];
  expect((await clock()).records[0]).toMatchObject({ samples, loop: true, loopStart: .15, loopEnd: .45, offset: 0, rate: 48000 });
  const rendered = await page.evaluate(async () => {
    const record = Reflect.get(window, 'movieAudioClock').records[0];
    const offline = new OfflineAudioContext(1, 36000, record.rate);
    const node = offline.createBufferSource();
    node.buffer = offline.createBuffer(1, record.samples.length, record.rate);
    node.buffer.copyToChannel(Float32Array.from(record.samples), 0);
    node.loop = record.loop;
    node.loopStart = record.loopStart;
    node.loopEnd = record.loopEnd;
    node.connect(offline.destination);
    node.start(0);
    return Array.from((await offline.startRendering()).getChannelData(0));
  });
  expect(rendered).toEqual([...samples, ...samples.slice(7200)]);
  await expect.poll(pixels).toEqual([red, green]);
  await at(.153);
  await expect.poll(pixels).toEqual([green, red]);
  await pause.click();
  await expect(resume).toBeEnabled();
  await expect.poll(pixels).toEqual([green, red]);
  expect(await clock()).toMatchObject({ paused: 1, stopped: 0 });
  await resume.click();
  await expect(pause).toBeEnabled();
  await at(.253);
  await expect.poll(pixels).toEqual([green, green]);
  await at(.453);
  await expect.poll(pixels).toEqual([green, red]);
  await at(.553);
  await expect.poll(pixels).toEqual([green, green]);
  expect((await clock()).records).toHaveLength(1);
  await stop.click();
  await expect(loop).toBeEnabled();
  expect(await clock()).toMatchObject({ resumed: 1, stopped: 1, closed: 1 });
  await loop.click();
  await expect(pause).toBeEnabled();
  await expect.poll(pixels).toEqual([red, green]);
  await movie.getByRole('button', { name: 'Close ×', exact: true }).click();
  await expect.poll(async () => (await clock()).closed).toBe(2);
  await expect(control).toBeFocused();
}

export async function verifyLoopMovieClipEvents(page: Page, samples: number[]) {
  const { at, pixels, movie, loop, pause, resume, stop, clock } = await openLoopMovieAudio(page);
  const recording = (await clock()).records[0];
  expect(recording).toMatchObject({ loop: true, loopStart: .15, loopEnd: .45 });
  expect(recording.samples.map(sample => sample * recording.gain)).toEqual(samples);
  const starts = async () => (await clock()).records.filter(record => record.samples.length === 4800);
  const events = async () => (await clock()).records.filter(record => record.samples.length === 9600);
  expect((await events()).map(event => event.when)).toEqual([.1, .25]);
  await at(.052);
  await expect.poll(async () => (await starts()).length).toBe(1);
  await at(.153);
  await expect.poll(pixels).toEqual([[0, 255, 0], [255, 0, 0]]);
  await at(.203);
  await expect.poll(async () => (await events()).some(event => Math.abs(event.when - .4) < 1e-8)).toBe(true);
  expect(await starts()).toHaveLength(1);

  // Pause releases future cues and leaves the Event that began at .1 playing.
  await pause.click();
  await expect(resume).toBeEnabled();
  expect((await events())[0].stopped).toBe(false);
  expect((await events())[1].stopped).toBe(true);
  const held = await pixels();
  await at(.60);
  await expect.poll(pixels).toEqual(held);
  await resume.click();
  await expect(pause).toBeEnabled();
  await at(.72);
  await expect.poll(async () => (await events()).some(event => !event.stopped && event.when > .6 && event.when < .72)).toBe(true);
  await pause.click();
  await expect(resume).toBeEnabled();
  await at(1);
  await resume.click();
  await expect(pause).toBeEnabled();
  await at(1.032);
  await expect.poll(async () => (await starts()).length).toBe(2);
  expect((await starts())[1].stopped).toBe(false);
  await stop.click();
  await expect(loop).toBeEnabled();
  expect((await starts())[1].stopped).toBe(true);
  expect(await clock()).toMatchObject({ closed: 1 });
  await movie.getByRole('button', { name: 'Close ×', exact: true }).click();
}

export async function verifyPublishedMovieLoop(page: Page, samples: number[], independent = true) {
  const clock = await installMovieAudioClock(page, 48000);
  const canvas = page.locator('canvas');
  const play = page.getByRole('button', { name: 'Play animation', exact: true });
  const pause = page.getByRole('button', { name: 'Pause animation', exact: true });
  const stop = page.getByRole('button', { name: 'Stop animation', exact: true });
  const at = (seconds: number) => page.evaluate(time => { Reflect.get(window, 'movieAudioClock').time = time; }, seconds);
  const pixels = () => canvas.evaluate(element => {
    const context = (element as HTMLCanvasElement).getContext('2d')!;
    return [4, 20].map(x => Array.from(context.getImageData(x, 4, 1, 1).data).slice(0, 3));
  });
  await expect(play).toBeEnabled();
  await expect(stop).toBeDisabled();
  const red = [255, 0, 0], green = [0, 255, 0];
  await expect.poll(pixels).toEqual([red, green]);
  await play.click();
  await expect(pause).toBeEnabled();
  const initial = (await clock()).records[0];
  expect(initial).toMatchObject({ loop: true, loopStart: .15, loopEnd: .45, offset: 0, rate: 48000 });
  const expectWave = (actual: number[], expected: number[]) => {
    expect(actual).toHaveLength(expected.length);
    const peakError = actual.reduce((peak, sample, index) => Math.max(peak, Math.abs(sample - expected[index])), 0);
    expect(peakError).toBeLessThanOrEqual(initial.gain / 32768 + 1e-7);
  };
  expectWave(initial.samples.map(sample => sample * initial.gain), samples);
  const rendered = await page.evaluate(async () => {
    const track = Reflect.get(window, 'movieAudioClock').records[0];
    const context = new OfflineAudioContext(1, 36000, track.rate);
    const source = context.createBufferSource();
    source.buffer = context.createBuffer(1, track.samples.length, track.rate);
    source.buffer.copyToChannel(Float32Array.from(track.samples), 0);
    source.loop = true;
    source.loopStart = track.loopStart;
    source.loopEnd = track.loopEnd;
    const gain = context.createGain();
    gain.gain.value = track.gain;
    source.connect(gain).connect(context.destination);
    source.start(0);
    return Array.from((await context.startRendering()).getChannelData(0));
  });
  expectWave(rendered, [...samples, ...samples.slice(7200)]);

  await at(.053);
  if (independent) await expect.poll(async () => (await clock()).records.filter(record => record.samples.length === 4800).length).toBe(1);
  await at(.153);
  await expect.poll(pixels).toEqual([green, red]);
  await at(.203);
  await expect(canvas).toHaveAttribute('data-frame', '1');
  if (independent) {
    const { records } = await clock();
    expect(records.filter(record => record.samples.length === 4800)).toHaveLength(1);
    expect(records.filter(record => record.samples.length === 9600).slice(0, 2).map(record => record.when)).toEqual([.1, .25]);
  }
  await at(.453);
  await expect.poll(pixels).toEqual([green, red]);
  await pause.click();
  await expect(play).toBeEnabled();
  await at(.8);
  await expect.poll(pixels).toEqual([green, red]);
  await play.click();
  await expect(pause).toBeEnabled();
  await at(.9);
  await expect.poll(pixels).toEqual([green, green]);
  await stop.click();
  await expect(play).toBeFocused();
  await expect.poll(pixels).toEqual([red, green]);
  await expect(stop).toBeDisabled();
  expect(await clock()).toMatchObject({ closed: 1 });
  await play.click();
  await expect(pause).toBeEnabled();
  expect((await clock()).records.filter(record => record.loop).at(-1)).toMatchObject({ when: .9, offset: 0 });
}

export async function verifyPublishedMovieOnePass(page: Page, samples: number[]) {
  const clock = await installMovieAudioClock(page, 48000);
  const canvas = page.locator('canvas');
  const play = page.getByRole('button', { name: 'Play animation', exact: true });
  const replay = page.getByRole('button', { name: 'Replay animation', exact: true });
  const at = (seconds: number) => page.evaluate(time => { Reflect.get(window, 'movieAudioClock').time = time; }, seconds);
  await play.click();
  await expect(canvas).toHaveAttribute('data-audio', 'playing');
  const main = (await clock()).records[0];
  expect(main).toMatchObject({ loop: false, rate: 48000, offset: 0 });
  expect(main.samples).toHaveLength(7200);
  expect(main.samples.reduce((peak, sample, index) =>
    Math.max(peak, Math.abs(sample * main.gain - samples[index])), 0)).toBeLessThanOrEqual(main.gain / 32768);
  await at(.053);
  await expect.poll(async () => (await clock()).records.filter(record => record.samples.length === 4800).length).toBe(1);
  await at(.153);
  await expect(canvas).toHaveAttribute('data-frame', '2');
  await expect(canvas).toHaveAttribute('data-audio', 'tail');
  const stopEvent = page.getByRole('button', { name: 'Stop Event sounds', exact: true });
  await expect(stopEvent).toBeEnabled();
  expect((await clock()).records.filter(record => record.samples.length === 9600).map(record => record.when)).toEqual([.1]);
  await at(.31);
  await expect(replay).toBeEnabled();
  await expect(canvas).toHaveAttribute('data-frame', '2');
  expect(await clock()).toMatchObject({ closed: 1 });
  await replay.click();
  await expect(canvas).toHaveAttribute('data-frame', '0');
  await at(.463);
  await expect(canvas).toHaveAttribute('data-audio', 'tail');
  await stopEvent.press('Enter');
  await expect(replay).toBeFocused();
}

export function sceneGraphicWaveformFixture(name?: string) {
  const fixture = sceneGraphicAudioFixture(name, 48000);
  const { project } = fixture;
  project.duration = 140;
  const layer = project.layers[0], original = layer.keys[1].shapes[0];
  layer.keys.push({ frame: 118, shapes: [{ ...original, id: 'distant-graphic' }] }, { frame: 122, shapes: [] });
  const mono = [28672, 8192, -16384, 24576, 4096, 28672].flatMap(level => Array<number>(2400).fill(level));
  return { ...fixture, bytes: pcm16WavFixture([mono], 48000) };
}

export function sceneLayerGraphicWaveformFixture(name?: string) {
  const fixture = sceneGraphicWaveformFixture(name);
  const { project } = fixture, otherPath = 'assets/audio/other.wav';
  project.assets.push({ ...clone(project.assets[0]), id: 'other', path: otherPath });
  const once = clone(project.symbols![0]);
  once.id = 'once-definition';
  once.name = 'Once graphic';
  once.shapes[0].id = 'once-artwork';
  once.timeline!.audioClips![0].assetId = 'other';
  project.symbols!.push(once);
  project.layers[1].keys[1].shapes[0].symbolId = once.id;
  return { ...fixture, otherPath, layerId: project.layers[0].id };
}

function graphicWavePath(values: number[], cell: number, start = 0) {
  return values.flatMap((value, frame) => value === 0 ? [] : Array.from({ length: cell }, (_, x) =>
    `M${(start + frame) * cell + x + .5},${(23 - Math.max(0, value) * 20).toFixed(2)}V${(23 - Math.min(0, value) * 20).toFixed(2)}`)).join('');
}

export async function verifySceneLayerGraphicWaveform(page: Page, layerId: string, initiallyMissing = false) {
  const timeline = page.getByRole('region', { name: 'Timeline', exact: true });
  const overlay = timeline.getByRole('img', { name: 'Timeline layer audio waveforms', exact: true });
  const loop = overlay.locator(`[data-layer-audio="${layerId}"]`), once = overlay.locator('[data-layer-audio="once"]');
  const loopSamples = loop.locator('[data-layer-audio-samples]'), onceSamples = once.locator('[data-layer-audio-samples]');
  const activeLoop = loop.locator('[data-layer-audio-active]'), activeOnce = once.locator('[data-layer-audio-active]');
  const loopLevels = [-.25, .375, 0, .125, -.25, .375], onceLevels = [.125, -.25, .375];
  const refresh = timeline.getByRole('button', { name: 'Refresh audio waveform', exact: true });
  if (initiallyMissing) {
    await expect(overlay).toHaveAttribute('data-layer-audio-state', 'partial', { timeout: 4500 });
    await expect(loopSamples).toHaveAttribute('d', graphicWavePath(loopLevels, 18, 2));
    await expect(onceSamples).toHaveAttribute('d', '');
    await expect(once).toHaveAttribute('aria-label', /Audio unavailable/);
    await page.evaluate(() => Reflect.set(window, 'missingGraphicLayerAudio', false));
    await refresh.click();
  }
  await expect(overlay).toHaveAttribute('data-layer-audio-state', 'ready', { timeout: 4500 });
  await expect(loopSamples).toHaveAttribute('d', graphicWavePath(loopLevels, 18, 2));
  await expect(onceSamples).toHaveAttribute('d', graphicWavePath(onceLevels, 18, 6));
  await expect(once).toHaveAttribute('aria-label', /Beep \(Once graphic\)/);

  const grid = timeline.getByLabel('Timeline frames', { exact: true });
  const box = (await grid.boundingBox())!;
  await page.mouse.click(box.x + 6 * 18 + 1, box.y + 10);
  await expect(activeLoop).toHaveAttribute('d', 'M90,2H144V26H90Z');
  await expect(activeOnce).toHaveAttribute('d', 'M108,2H162V26H108Z');
  await page.mouse.move(box.x + 1, box.y + 10);
  await page.mouse.wheel(0, -100);
  await expect(loopSamples).toHaveAttribute('d', graphicWavePath(loopLevels, 24, 2));
  await expect(onceSamples).toHaveAttribute('d', graphicWavePath(onceLevels, 24, 6));
  const rail = timeline.getByRole('scrollbar', { name: 'Timeline scroll', exact: true });
  await rail.evaluate(element => { element.scrollLeft = 110 * 24; });
  await expect(overlay).toHaveAttribute('data-start-frame', '110');
  await expect(loopSamples).toHaveAttribute('d', graphicWavePath([-.25, .375, 0, .125], 24, 8));
  await expect(once).toHaveCount(0);
}

export async function verifySceneGraphicWaveform(page: Page) {
  const timeline = page.getByRole('region', { name: 'Timeline', exact: true });
  const lane = timeline.locator('[data-waveform-state]');
  const samples = lane.locator('[data-waveform-samples]');
  const active = lane.locator('[data-current-enabled-audio-spans]');
  const slider = lane.getByRole('slider', { name: 'Audio waveform timeline position', exact: true });
  const initial = [0, 0, -.25, .375, 0, .125, -.125, .125, .375];
  await expect(lane).toHaveAttribute('data-waveform-state', 'ready', { timeout: 4500 });
  await expect(samples).toHaveAttribute('d', graphicWavePath(initial, 18));
  await expect(active).toHaveAttribute('d', '');

  const box = (await slider.boundingBox())!;
  await page.mouse.click(box.x + 2 * 18 + 1, box.y + 10);
  await expect(slider).toHaveAttribute('aria-valuenow', '3');
  await expect(active).toHaveAttribute('d', 'M36,2H72V44H36Z');
  await expect(lane.getByLabel('Visible audio clips at current frame')).toHaveAttribute('title', /Beep \(Sound button\)/);

  const clock = await installMovieAudioClock(page, 48000);
  const audition = lane.getByRole('button', { name: 'Audition timeline seeking', exact: true });
  await audition.click();
  await expect(audition).toHaveAttribute('data-audition-ready', 'true');
  await slider.press('ArrowRight');
  await expect.poll(async () => (await clock()).records.length).toBe(1);
  expect((await clock()).records[0].samples).toEqual(Array<number>(2400).fill(.375));
  await audition.click();

  const track = timeline.getByLabel('Timeline frames', { exact: true });
  const trackBox = (await track.boundingBox())!;
  await page.mouse.move(trackBox.x + 1, trackBox.y + 10);
  await page.mouse.wheel(0, -100);
  await expect(samples).toHaveAttribute('d', graphicWavePath(initial, 24));
  const rail = timeline.getByRole('scrollbar', { name: 'Timeline scroll', exact: true });
  await rail.evaluate((element) => { element.scrollLeft = 110 * 24; });
  await expect(lane).toHaveAttribute('data-start-frame', '110');
  await expect(samples).toHaveAttribute('d', graphicWavePath([-.25, .375, 0, .125], 24, 8));
  await expect(active).toHaveAttribute('d', '');
  await lane.getByRole('button', { name: 'Refresh audio waveform', exact: true }).click();
  await expect(samples).toHaveAttribute('d', graphicWavePath([-.25, .375, 0, .125], 24, 8));
}

export function verifyGraphicSoundtrackWav(wav: Buffer, mix: number[], channels = 1) {
  expect([wav.toString('ascii', 0, 4), wav.readUInt16LE(22), wav.readUInt32LE(24), wav.readUInt16LE(34)])
    .toEqual(['RIFF', channels, 48000, 16]);
  const expected = Buffer.alloc(mix.length * channels * 2);
  mix.forEach((value, i) => {
    for (let channel = 0; channel < channels; channel++)
      expected.writeInt16LE(value * 32768, (i * channels + channel) * 2);
  });
  expect(wav.subarray(44)).toEqual(expected);
}

export async function verifyPublishedMovieSoundtrack(page: Page) {
  const audio = page.locator('audio'), canvas = page.locator('canvas');
  const play = page.getByRole('button', { name: 'Play animation', exact: true });
  const pause = page.getByRole('button', { name: 'Pause animation', exact: true });
  const replay = page.getByRole('button', { name: 'Replay animation', exact: true });
  const pixel = () => canvas.evaluate(element =>
    Array.from((element as HTMLCanvasElement).getContext('2d')!.getImageData(4, 4, 1, 1).data));
  await expect(audio).toHaveJSProperty('loop', false);
  await audio.evaluate((media: HTMLAudioElement) => { media.playbackRate = .5; });
  await expect(canvas).toHaveAttribute('data-frame', '0');
  await expect.poll(pixel).toEqual([255, 0, 0, 255]);

  await canvas.evaluate(element => {
    const stage = element as HTMLCanvasElement, context = stage.getContext('2d')!;
    const poses: Record<string, number[]> = {};
    Reflect.set(window, 'moviePlaybackPoses', poses);
    function sample() {
      const frame = stage.dataset.frame!;
      poses[frame] ??= [...context.getImageData(4, 4, 1, 1).data];
      if (stage.dataset.audio !== 'ended') requestAnimationFrame(sample);
    }
    requestAnimationFrame(sample);
  });
  await play.click();
  await expect(pause).toBeEnabled();
  await expect.poll(async () => Number(await canvas.getAttribute('data-frame'))).toBeGreaterThanOrEqual(2);
  await pause.click();
  await expect(canvas).toHaveAttribute('data-audio', 'paused');
  const paused = await audio.evaluate((media: HTMLAudioElement) => media.currentTime);
  expect(await audio.evaluate((media: HTMLAudioElement) =>
    new Promise<number>(resolve => setTimeout(() => resolve(media.currentTime), 120)))).toBe(paused);
  await play.click();
  await expect(replay).toBeEnabled({ timeout: 3000 });
  await expect(canvas).toHaveAttribute('data-frame', '11');
  await expect.poll(pixel).toEqual([0, 0, 0, 255]);
  const poses = await page.evaluate(() => Reflect.get(window, 'moviePlaybackPoses'));
  expect(poses['2']).toEqual([66, 66, 66, 255]);
  expect(poses['4']).toEqual([255, 255, 255, 255]);
  expect(poses['9']).toEqual([187, 187, 187, 255]);
  await audio.evaluate(media => media.addEventListener('play', () => {
    const stage = document.querySelector('canvas')!;
    Reflect.set(window, 'movieReplayPose', [...stage.getContext('2d')!.getImageData(4, 4, 1, 1).data]);
  }, { once: true }));
  await replay.click();
  await expect.poll(() => page.evaluate(() => Reflect.get(window, 'movieReplayPose'))).toEqual([255, 0, 0, 255]);
}

export async function verifyPublishedGraphicSoundtrack(page: Page, durationTolerance = .001) {
  const audio = page.locator('audio'), canvas = page.locator('canvas');
  await expect.poll(async () => Math.abs(await audio.evaluate((media: HTMLAudioElement) => media.duration) - .6))
    .toBeLessThanOrEqual(durationTolerance);
  await page.getByRole('button', { name: 'Play animation', exact: true }).click();
  await expect.poll(async () => Number(await canvas.getAttribute('data-frame'))).toBeGreaterThanOrEqual(3);
  await page.getByRole('button', { name: 'Pause animation', exact: true }).click();
  await expect(canvas).toHaveAttribute('data-audio', 'paused');
  const timing = await audio.evaluate((media: HTMLAudioElement) => ({
    frame: Number(document.querySelector('canvas')!.dataset.frame), time: media.currentTime,
  }));
  expect(Math.abs(timing.frame - Math.floor(timing.time * 20))).toBeLessThanOrEqual(1);
}

export async function verifySceneGraphicAudio(page: Page, expected = graphicMix(400), sampleRate = 8000) {
  const clock = await installMovieAudioClock(page, sampleRate);
  const control = page.getByRole('button', { name: 'Control', exact: true });
  await control.click();
  await page.getByRole('button', { name: /^Test movie\b/i }).click();
  const movie = page.getByRole('dialog', { name: 'Test movie', exact: true });
  await expect(movie.getByRole('button', { name: 'Play with audio', exact: true })).toBeEnabled({ timeout: 5000 });
  await movie.getByRole('button', { name: 'Play with audio', exact: true }).click();
  await expect(movie.getByRole('button', { name: 'Pause movie', exact: true })).toBeEnabled();
  expect((await clock()).records.map(record => record.samples)).toEqual([expected]);
  await movie.getByRole('button', { name: 'Close ×', exact: true }).click();
  await expect.poll(async () => (await clock()).records[0].stopped).toBe(true);
  await control.click();
  await page.getByRole('button', { name: /^Play(?:$|\s)/ }).first().click();
  await expect.poll(async () => (await clock()).records.length).toBe(2);
  expect((await clock()).records[1].samples).toEqual(expected);
  await control.click();
  await page.getByRole('button', { name: /^Stop(?:$|\s)/ }).first().click();
  await expect.poll(async () => (await clock()).records[1].stopped).toBe(true);
}

export function symbolTimelineAudioFixture(name?: string) {
  const fixture = buttonSoundFixture(name);
  fixture.project.fps = 20;
  delete fixture.project.symbols![0].buttonStates;
  return fixture;
}

export function symbolLibraryDropFixture(name?: string) {
  const fixture = symbolTimelineAudioFixture(name);
  const symbol = fixture.project.symbols![0];
  symbol.timeline!.keys = [1, 2].map(frame => ({ frame, shapes: structuredClone(symbol.shapes) }));
  fixture.project.symbols![0].timeline!.layers = [{
    id: 'locked-sound', name: 'Locked sound', visible: true, locked: true, keys: [{ frame: 0, shapes: [] }],
  }];
  fixture.project.assets[0].audio!.frames = 600;
  const instance = symbolInstance(fixture.project.symbols![0], 100, 100);
  instance.symbolPlayback = { mode: 'once', firstFrame: 0 };
  fixture.project.layers[0].keys[0].shapes = [instance];
  return { ...fixture, bytes: pcm16WavFixture([Array<number>(600).fill(4096)]) };
}

export function symbolLibraryLayersFixture(name?: string) {
  const fixture = symbolLibraryDropFixture(name);
  const { audio } = fixture.project.assets[0];
  const secondPath = 'assets/audio/harmony.wav';
  fixture.project.assets.push({ id: 'harmony', path: secondPath, audio: { ...audio!, name: 'Harmony' } });
  return { ...fixture, secondPath, secondBytes: pcm16WavFixture([Array<number>(600).fill(8192)]) };
}

export async function placeLibrarySoundsOnSeparateSymbolLayers(page: Page) {
  await page.getByRole('option', { name: 'Library item Sound button', exact: true }).dblclick();
  const workspace = page.getByRole('main', { name: 'Symbol editing workspace', exact: true });
  const timeline = workspace.getByLabel('Timeline frames', { exact: true });
  const beep = workspace.getByRole('option', { name: 'Library item Beep', exact: true });
  const harmony = workspace.getByRole('option', { name: 'Library item Harmony', exact: true });
  const overlay = workspace.getByRole('img', { name: 'Symbol timeline layer audio waveforms', exact: true });
  const place = page.getByRole('menuitem', { name: 'Place selected audio on separate layers', exact: true });
  const before = await page.evaluate(() => localStorage.getItem('splash-recovery-v1'));

  await timeline.click({ position: { x: 26, y: 37 } });
  await beep.click();
  await harmony.click({ modifiers: ['Control'] });
  await harmony.press('Shift+F10');
  await expect(place).toHaveCount(0);

  await timeline.click({ position: { x: 26, y: 65 } });
  await beep.click();
  await harmony.click({ modifiers: ['Control'] });
  await harmony.press('Shift+F10');
  await expect(place).toBeEnabled({ timeout: 4000 });
  await place.press('Enter');
  await expect(harmony).toBeFocused();
  await expect(overlay).toHaveAttribute('data-layer-audio-state', 'ready');
  for (const name of ['Beep', 'Harmony'])
    await expect(overlay.locator(`[data-layer-audio][aria-label^="${name}:"] [data-layer-audio-samples]`))
      .toHaveAttribute('d', /^M18\.5,/);
  await timeline.press('Control+z');
  await expect(overlay).toHaveCount(0);
  await timeline.press('Control+Shift+z');
  await expect(overlay.locator('[data-layer-audio-samples]')).toHaveCount(2);
  expect(await page.evaluate(() => localStorage.getItem('splash-recovery-v1'))).toBe(before);
  await page.getByRole('button', { name: 'Save and return to scene', exact: true }).click();
}

export function expectLibrarySoundsOnSeparateSymbolLayers(saved: Project, original: Project) {
  expect(saved.assets).toEqual(original.assets);
  expect(saved.audioClips).toBeUndefined();
  expect(saved.symbols![0].shapes).toEqual(original.symbols![0].shapes);
  const savedTimeline = saved.symbols![0].timeline!, originalTimeline = original.symbols![0].timeline!;
  expect(savedTimeline.keys).toEqual(originalTimeline.keys);
  expect(savedTimeline.layers!.slice(0, originalTimeline.layers!.length)).toEqual(originalTimeline.layers);
  const newLayers = savedTimeline.layers!.slice(originalTimeline.layers!.length).reverse();
  expect(newLayers.map(layer => layer.name)).toEqual(['Beep', 'Harmony']);
  expect(savedTimeline.audioClips).toEqual(original.assets.map((asset, index) => ({
    id: expect.any(String), assetId: asset.id, layerId: newLayers[index].id, startFrame: 1, offsetSamples: 0, gain: 1,
  })));
}

export function librarySymbolPlaybackFixture(name?: string) {
  const fixture = symbolLibraryDropFixture(name);
  fixture.project.schemaVersion = 77;
  fixture.project.symbols![0].timeline!.audioClips = [
    { id: 'local-clip', assetId: 'beep', layerId: '@base', startFrame: 1, offsetSamples: 100, endSamples: 500, gain: .5 },
  ];
  return fixture;
}

export async function playSymbolAudioFromLibraryTimeline(page: Page) {
  const clock = await installMovieAudioClock(page, 8000);
  const item = page.getByRole('option', { name: 'Library item Sound button', exact: true });
  await item.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Edit timeline', exact: true }).click();
  const panel = page.getByRole('main', { name: 'Symbol editing workspace', exact: true });
  const timeline = panel.getByLabel('Timeline frames', { exact: true });
  const play = panel.getByRole('button', { name: 'Play animation', exact: true });
  const frame = panel.locator('.frame-readout');
  const before = await page.evaluate(() => localStorage.getItem('splash-recovery-v1'));
  await timeline.click({ position: { x: 26, y: 65 } });
  await play.click();
  await expect.poll(async () => (await clock()).records.length, { timeout: 4000 }).toBe(1);
  const expected = Array.from({ length: 1600 }, (_, i) => i >= 400 && i < 800 ? .0625 : 0);
  expect((await clock()).records[0]).toMatchObject({ samples: expected, rate: 8000, loop: true, offset: .05 });
  await expect(frame).toHaveText('Frame 2 / 4');
  await page.evaluate(() => { Reflect.get(window, 'movieAudioClock').time = .051; });
  await expect(frame).toHaveText('Frame 3 / 4');
  await page.evaluate(() => { Reflect.get(window, 'movieAudioClock').time = .151; });
  await expect(frame).toHaveText('Frame 1 / 4');
  await panel.getByRole('button', { name: 'Stop playback', exact: true }).click();
  await expect(play).toBeVisible();
  expect(await clock()).toMatchObject({ stopped: 1, closed: 1 });

  await play.click();
  await expect.poll(async () => (await clock()).records.length).toBe(2);
  await page.getByRole('button', { name: 'Cancel symbol editing', exact: true }).click();
  await expect(panel).toHaveCount(0);
  expect(await clock()).toMatchObject({ stopped: 2, closed: 2 });
  expect(await page.evaluate(() => localStorage.getItem('splash-recovery-v1'))).toBe(before);
}

export async function playSharedSymbolAudio(page: Page) {
  const clock = await installMovieAudioClock(page, 8000);
  await page.getByRole('option', { name: 'Library item Sound button', exact: true }).dblclick();
  const workspace = page.getByRole('main', { name: 'Symbol editing workspace', exact: true });
  const panel = workspace.getByRole('region', { name: 'Timeline', exact: true });
  const timeline = panel.getByLabel('Timeline frames', { exact: true });
  const sound = workspace.getByRole('option', { name: 'Library item Beep', exact: true });
  const play = panel.getByRole('button', { name: 'Play animation', exact: true });
  const stop = panel.getByRole('button', { name: 'Stop playback', exact: true });
  const frame = panel.locator('.frame-readout');
  const before = await page.evaluate(() => localStorage.getItem('splash-recovery-v1'));
  const setTime = (time: number) => page.evaluate(value => { Reflect.get(window, 'movieAudioClock').time = value; }, time);

  await sound.dragTo(timeline, { targetPosition: { x: 26, y: 65 } });
  await timeline.click({ position: { x: 26, y: 65 } });
  await play.click();
  await expect.poll(async () => (await clock()).records.length, { timeout: 4000 }).toBe(1);
  const expected = Array.from({ length: 1600 }, (_, i) => i >= 400 && i < 1000 ? .125 : 0);
  expect((await clock()).records[0]).toMatchObject({ samples: expected, rate: 8000, loop: true, offset: .05 });
  await expect(frame).toHaveText('Frame 2 / 4');
  await setTime(.051);
  await expect(frame).toHaveText('Frame 3 / 4');
  await setTime(.151);
  await expect(frame).toHaveText('Frame 1 / 4');
  await stop.click();
  expect(await clock()).toMatchObject({ stopped: 1, closed: 1 });

  await timeline.click({ position: { x: 26, y: 65 } });
  await timeline.click({ position: { x: 44, y: 65 }, modifiers: ['Shift'] });
  const control = page.getByRole('button', { name: 'Control', exact: true });
  await control.click();
  await page.getByRole('button', { name: 'Loop selected frames with audio', exact: true }).click();
  await expect.poll(async () => (await clock()).records.length).toBe(2);
  expect((await clock()).records[1]).toMatchObject({ samples: expected.slice(400, 1200), loop: true, offset: 0 });
  await setTime(.202);
  await expect(frame).toHaveText('Frame 3 / 4');
  await control.click();
  await page.getByRole('button', { name: 'Pause timeline playback', exact: true }).click();
  await expect.poll(async () => (await clock()).paused).toBe(1);
  await control.click();
  await page.getByRole('button', { name: 'Resume timeline playback', exact: true }).click();
  await expect.poll(async () => (await clock()).resumed).toBe(1);
  await setTime(.252);
  await expect(frame).toHaveText('Frame 2 / 4');
  await stop.click();
  await expect(frame).toHaveText('Frame 3 / 4');

  await control.click();
  await page.getByRole('button', { name: 'Play timeline audio in reverse', exact: true }).click();
  await expect.poll(async () => (await clock()).records.length).toBe(3);
  expect((await clock()).records[2]).toMatchObject({ samples: expected.slice(0, 1200).reverse(), loop: false, offset: 0 });
  await setTime(.303);
  await expect(frame).toHaveText('Frame 2 / 4');
  await setTime(.403);
  await expect(frame).toHaveText('Frame 1 / 4');
  await expect.poll(async () => (await clock()).closed).toBe(3);

  await play.click();
  await expect.poll(async () => (await clock()).records.length).toBe(4);
  await workspace.getByRole('button', { name: 'Cancel symbol editing', exact: true }).click();
  await expect(workspace).toHaveCount(0);
  expect(await clock()).toMatchObject({ stopped: 4, closed: 4 });
  expect(await page.evaluate(() => localStorage.getItem('splash-recovery-v1'))).toBe(before);
}

export async function verifySymbolLibraryDrop(page: Page) {
  await page.getByRole('option', { name: 'Library item Sound button', exact: true }).dblclick();
  const workspace = page.getByRole('main', { name: 'Symbol editing workspace', exact: true });
  await expect(workspace).toBeVisible();
  const timeline = workspace.getByLabel('Timeline frames', { exact: true });
  const sound = workspace.getByRole('option', { name: 'Library item Beep', exact: true });
  const overlay = workspace.getByRole('img', { name: 'Symbol timeline layer audio waveforms', exact: true });
  const waveform = overlay.locator('[data-layer-audio="@base"] [data-layer-audio-samples]');
  await sound.dragTo(timeline, { targetPosition: { x: 26, y: 37 } });
  await expect(overlay).toHaveCount(0);
  await sound.dragTo(timeline, { targetPosition: { x: 26, y: 65 } });
  await expect(overlay).toHaveAttribute('data-layer-audio-state', 'ready', { timeout: 4000 });
  await expect(waveform).toHaveAttribute('d', /^M18\.5,/);
  const stereo = workspace.getByRole('button', { name: 'Separate left and right waveforms', exact: true });
  await stereo.press('Enter');
  for (const channel of ['left', 'right'])
    await expect(overlay.locator(`[data-layer-audio-channel="${channel}"]`)).toHaveAttribute('d', /^M18\.5,/);
  await stereo.press('Space');
  await expect(waveform).toHaveAttribute('d', /^M18\.5,/);
  await expect(overlay.locator('[data-layer-audio="locked-sound"]')).toHaveCount(0);
  await timeline.press('Control+z');
  await expect(overlay).toHaveCount(0);
  await timeline.press('Control+Shift+z');
  await expect(waveform).toHaveAttribute('d', /^M18\.5,/);

  await timeline.click({ position: { x: 44, y: 65 } });
  await sound.press('Shift+F10');
  const place = page.getByRole('menuitem', { name: 'Place audio on timeline', exact: true });
  await expect(place).toBeEnabled();
  await place.press('Enter');
  await expect(overlay).toHaveAttribute('data-layer-audio-state', 'ready');
  await page.getByRole('button', { name: 'Save and return to scene', exact: true }).click();
}

export function librarySoundTestFixture(name?: string) {
  const fixture = symbolLibraryDropFixture(name);
  const samples = Array.from({ length: 8800 }, (_, sample) => sample < 4000 ? 4096 : -8192);
  fixture.project.assets[0].audio!.frames = samples.length;
  return { ...fixture, bytes: pcm16WavFixture([samples]), samples };
}

export async function openSymbolLibrarySoundTest(page: Page) {
  await page.getByRole('option', { name: 'Library item Sound button', exact: true }).dblclick();
  const workspace = page.getByRole('main', { name: 'Symbol editing workspace', exact: true });
  await workspace.getByLabel('Timeline frames', { exact: true }).click({ position: { x: 9, y: 37 } });
  const item = workspace.getByRole('option', { name: 'Library item Beep', exact: true });
  await item.click();
  const start = workspace.getByRole('button', { name: 'Test sound', exact: true });
  const stop = workspace.getByRole('button', { name: 'Stop sound test', exact: true });
  const volume = workspace.getByRole('slider', { name: 'Sound test volume', exact: true });
  const pause = workspace.getByRole('button', { name: 'Pause sound test', exact: true });
  const resume = workspace.getByRole('button', { name: 'Resume sound test', exact: true });
  const position = workspace.getByRole('slider', { name: 'Sound test position', exact: true });
  await expect(start).toBeEnabled({ timeout: 4500 });
  const playback = await page.evaluateHandle(() => {
    const Base = window.AudioContext;
    const contexts: AudioContext[] = [], sources: AudioBufferSourceNode[] = [];
    const gains: GainNode[] = [], targets: number[] = [], offsets: number[] = [];
    const routes: { from: AudioNode; to: AudioNode | AudioParam }[] = [];
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = (function (this: AudioNode, ...args: [AudioNode | AudioParam, ...number[]]) {
      routes.push({ from: this, to: args[0] });
      return Reflect.apply(connect, this, args);
    }) as typeof connect;
    window.AudioContext = class extends Base {
      constructor(options?: AudioContextOptions) { super(options); contexts.push(this); }
      override createBufferSource() {
        const source = super.createBufferSource();
        sources.push(source);
        const start = source.start.bind(source);
        source.start = (...args) => {
          offsets.push(args[1] ?? 0);
          start(...args);
        };
        return source;
      }
      override createGain() {
        const gain = super.createGain();
        gains.push(gain);
        const setTarget = gain.gain.setTargetAtTime.bind(gain.gain);
        gain.gain.setTargetAtTime = (value, start, constant) => {
          targets.push(value);
          return setTarget(value, start, constant);
        };
        return gain;
      }
    };
    return { contexts, sources, gains, targets, routes, offsets };
  });
  return { workspace, start, stop, volume, pause, resume, position, playback };
}

export async function placeLibrarySoundFromSymbolStageAndFrameMenu(page: Page) {
  await page.getByRole('option', { name: 'Library item Sound button', exact: true }).dblclick();
  const workspace = page.getByRole('main', { name: 'Symbol editing workspace', exact: true });
  const timeline = workspace.getByLabel('Timeline frames', { exact: true });
  const stage = workspace.getByLabel('Drawing stage', { exact: true });
  const sound = workspace.getByRole('option', { name: 'Library item Beep', exact: true });
  const overlay = workspace.getByRole('img', { name: 'Symbol timeline layer audio waveforms', exact: true });
  const waveform = overlay.locator('[data-layer-audio="@base"] [data-layer-audio-samples]');
  const before = await page.evaluate(() => localStorage.getItem('splash-recovery-v1'));
  await timeline.click({ position: { x: 9, y: 65 } });
  await sound.dragTo(stage);
  await expect(overlay).toHaveAttribute('data-layer-audio-state', 'ready', { timeout: 4500 });
  await expect(waveform).toHaveAttribute('d', /^M0\.5,/);
  await timeline.press('Control+z');
  await expect(overlay).toHaveCount(0);
  await timeline.press('Control+Shift+z');
  await expect(waveform).toHaveAttribute('d', /^M0\.5,/);

  const menuItem = page.getByRole('menuitem', { name: 'Place Library sound here…', exact: true });
  await timeline.click({ position: { x: 45, y: 37 }, button: 'right' });
  await expect(menuItem).toBeDisabled();
  await page.keyboard.press('Escape');
  await timeline.click({ position: { x: 45, y: 65 }, button: 'right' });
  await menuItem.click();
  const picker = page.getByRole('dialog', { name: 'Place Library sound', exact: true });
  await expect(picker.getByText('Artwork · Frame 3', { exact: true })).toBeVisible();
  await picker.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await expect(timeline).toBeFocused();
  await timeline.click({ position: { x: 45, y: 65 }, button: 'right' });
  await menuItem.click();
  await picker.getByRole('combobox', { name: 'Library sound', exact: true }).selectOption('beep');
  await picker.getByRole('button', { name: 'Place sound', exact: true }).click();
  await expect(picker).toHaveCount(0);
  await expect(timeline).toBeFocused();
  await expect(waveform).toHaveAttribute('d', /M36\.5,/);
  await expect(overlay.locator('[data-layer-audio="locked-sound"]')).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('splash-recovery-v1'))).toBe(before);
  await page.getByRole('button', { name: 'Save and return to scene', exact: true }).click();
}

export async function importAudioIntoSymbol(page: Page, bytes: Uint8Array, mode: 'drop' | 'picker', second?: Uint8Array, separateLayers = false) {
  await page.getByRole('option', { name: 'Library item Sound button', exact: true }).dblclick();
  const workspace = page.getByRole('main', { name: 'Symbol editing workspace', exact: true });
  const timeline = workspace.getByLabel('Timeline frames', { exact: true });
  const dialog = page.getByRole('dialog', { name: 'Import audio', exact: true });
  const name = 'External tone.wav', secondName = 'External harmony.wav';
  const files = [{ name, bytes: [...bytes] }, ...(second ? [{ name: secondName, bytes: [...second] }] : [])];
  const before = await page.evaluate(() => localStorage.getItem('splash-recovery-v1'));
  const drop = (y: number, selection = files) => timeline.evaluate((element, { selection, y }) => {
    const box = element.getBoundingClientRect();
    const dataTransfer = new DataTransfer();
    for (const { bytes, name } of selection) dataTransfer.items.add(new File([Uint8Array.from(bytes)], name, { type: 'audio/wav' }));
    element.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer,
      clientX: box.x + 26, clientY: box.y + y }));
  }, { selection, y });
  await drop(37);
  await expect(dialog).toHaveCount(0);
  const checkTarget = async () => {
    await expect(dialog.getByLabel('Place on timeline at frame 2', { exact: true })).toBeChecked({ timeout: 4500 });
    await expect(dialog.getByText(/^Timeline layer: Artwork\. The clips? will follow this layer during frame edits\.$/)).toBeVisible();
  };
  const chooseSeparateLayers = async () => {
    if (!separateLayers) return;
    const separate = dialog.getByLabel('Place each sound on a separate layer', { exact: true });
    await expect(separate).not.toBeChecked();
    await separate.check();
  };
  await drop(65);
  await checkTarget();
  await chooseSeparateLayers();
  await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await expect(timeline).toBeFocused();
  if (second) {
    const beforeWrites = () => page.evaluate(() => (Reflect.get(window, 'symbolAudioWrites') as Map<string, Uint8Array> | undefined)?.size);
    const originalWriteCount = await beforeWrites();
    await drop(65, [files[0], { name: secondName, bytes: Array(44).fill(0) }]);
    await chooseSeparateLayers();
    await dialog.getByRole('button', { name: 'Import audio assets', exact: true }).click();
    await expect(dialog.getByRole('alert')).toContainText(secondName);
    expect(await beforeWrites()).toBe(originalWriteCount);
    await expect(workspace.getByRole('option', { name: /^Library item External/ })).toHaveCount(0);
    await expect(workspace.getByRole('group', { name: /^Layer row External/ })).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
  }
  await timeline.click({ position: { x: 26, y: 65 } });
  const stage = workspace.getByLabel('Drawing stage', { exact: true });
  await stage.evaluate((element, files) => {
    const box = element.getBoundingClientRect();
    const dataTransfer = new DataTransfer();
    for (const { bytes, name } of files) dataTransfer.items.add(new File([Uint8Array.from(bytes)], name, { type: 'audio/wav' }));
    element.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer,
      clientX: box.x + box.width / 2, clientY: box.y + box.height / 2 }));
  }, files);
  await checkTarget();
  await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await expect(stage).toBeFocused();
  if (mode === 'drop') await drop(65);
  else {
    await timeline.click({ position: { x: 26, y: 65 }, button: 'right' });
    await page.getByRole('menuitem', { name: 'Import audio here…', exact: true }).click();
    await dialog.getByLabel('Audio file', { exact: true }).setInputFiles(files.map(file => ({
      name: file.name, mimeType: 'audio/wav', buffer: Buffer.from(file.bytes),
    })));
  }
  await checkTarget();
  await chooseSeparateLayers();
  await dialog.getByRole('button', { name: second ? 'Import audio assets' : 'Import audio asset', exact: true }).click();
  const where = separateLayers ? 'on separate layers' : 'on the timeline';
  await expectAudioImportComplete(page, `${second ? '2 audio assets imported.' : 'Audio asset imported.'} Placed ${where} at frame 2.`);
  const libraryItems = workspace.getByRole('option', { name: /^Library item External (?:tone|harmony)/ });
  const overlay = workspace.getByRole('img', { name: 'Symbol timeline layer audio waveforms', exact: true });
  const waveforms = separateLayers ? files.map(({ name }) => overlay.locator(`[data-layer-audio][aria-label^="${name}:"] [data-layer-audio-samples]`))
    : [overlay.locator('[data-layer-audio="@base"] [data-layer-audio-samples]')];
  await expect(libraryItems).toHaveCount(files.length);
  for (const waveform of waveforms) await expect(waveform).toHaveAttribute('d', /^M18\.5,/);
  await timeline.press('Control+z');
  await expect(libraryItems).toHaveCount(0);
  await expect(overlay).toHaveCount(0);
  await timeline.press('Control+Shift+z');
  await expect(libraryItems).toHaveCount(files.length);
  for (const waveform of waveforms) await expect(waveform).toHaveAttribute('d', /^M18\.5,/);
  expect(await page.evaluate(() => localStorage.getItem('splash-recovery-v1'))).toBe(before);
  await page.getByRole('button', { name: 'Save and return to scene', exact: true }).click();
}

export function symbolKeyframeSoundFixture(name?: string) {
  const fixture = symbolLibraryDropFixture(name);
  fixture.project.symbols![0].timeline!.keys = [{ frame: 1, shapes: [] }];
  Object.assign(fixture.project.assets[0].audio!, { sampleRate: 48000, frames: 3600 });
  return { ...fixture, bytes: pcm16WavFixture([Array<number>(3600).fill(4096)], 48000) };
}

export async function editSoundInSymbolKeyframe(page: Page, verifyPreview: (dialog: ReturnType<Page['getByRole']>) => Promise<void>) {
  await page.getByRole('option', { name: 'Library item Sound button', exact: true }).dblclick();
  const workspace = page.getByRole('main', { name: 'Symbol editing workspace', exact: true });
  const timeline = workspace.getByLabel('Timeline frames', { exact: true });
  const sound = workspace.getByRole('region', { name: 'Keyframe sound', exact: true });
  await timeline.click({ position: { x: 9, y: 65 } });
  await expect(sound).toBeVisible({ timeout: 4500 });
  await timeline.click({ position: { x: 9, y: 37 } });
  await expect(sound.getByLabel('Library sound', { exact: true })).toBeDisabled();
  await timeline.click({ position: { x: 9, y: 65 } });
  await sound.getByLabel('Library sound', { exact: true }).selectOption('beep');
  await sound.getByLabel('Sound sync mode', { exact: true }).selectOption('event');
  await sound.getByRole('button', { name: 'Add sound', exact: true }).click();
  const sync = sound.getByLabel('Sound sync for Beep', { exact: true });
  await expect(sync).toHaveValue('event');
  await sync.selectOption('if-idle');
  const volume = sound.getByLabel('Volume (%) for Beep', { exact: true });
  await volume.fill('50');
  await volume.press('Enter');
  await expect(volume).toHaveValue('50');

  await sound.getByRole('button', { name: 'Edit audio clip: Beep', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Edit audio clips', exact: true });
  await expect(editor.getByText('New placements and moves need an unlocked keyframe.')).toBeVisible();
  await showAudioClipSection(page, 'Trim & fades');
  await editor.getByLabel('Clip 1 out point samples', { exact: true }).fill('3000');
  await editor.getByRole('button', { name: 'Apply audio clips', exact: true }).click();
  await expect(editor.getByText('Audio clips applied.', { exact: true })).toBeVisible();
  await editor.getByRole('button', { name: 'Close dialog', exact: true }).click();

  const preview = sound.getByRole('button', { name: 'Preview audio clip: Beep', exact: true });
  await preview.click();
  const dialog = page.getByRole('dialog', { name: 'Preview audio', exact: true });
  await dialog.getByLabel('Use project folder WAV files', { exact: true }).check();
  await dialog.getByRole('button', { name: 'Prepare audio', exact: true }).click();
  await expect(dialog.getByText(/Audio prepared. Playback starts/)).toBeVisible();
  await verifyPreview(dialog);
  await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await expect(preview).toBeFocused();

  await sound.getByRole('button', { name: 'Remove audio clip: Beep', exact: true }).click();
  await expect(preview).toHaveCount(0);
  await timeline.press('Control+z');
  await expect(preview).toBeVisible();
  await timeline.click({ position: { x: 27, y: 65 } });
  await expect(sound).toBeVisible();
  await sound.getByLabel('Sound sync mode', { exact: true }).selectOption('stop');
  await sound.getByLabel('Library sound', { exact: true }).selectOption('beep');
  await sound.getByRole('button', { name: 'Stop sound', exact: true }).click();
  await page.getByRole('button', { name: 'Save and return to scene', exact: true }).click();
}

export async function verifyNestedSymbolAudio(page: Page, fps: number) {
  await page.getByRole('option', { name: 'Library item Graphic wrapper', exact: true }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Edit timeline', exact: true }).click();
  const panel = page.getByRole('main', { name: 'Symbol editing workspace', exact: true });
  const rows = panel.getByRole('img', { name: 'Symbol timeline layer audio waveforms', exact: true });
  const track = '[data-layer-audio="inner-track"] [data-layer-audio-samples]';
  await expect.poll(async () => ({
    state: await rows.getAttribute('data-layer-audio-state'),
    errors: await rows.locator('g > title').allTextContents(),
  })).toEqual({ state: 'ready', errors: [] });
  await expect(rows.locator(track)).toHaveAttribute('d', graphicWavePath([.125, -.25, .375], 18, 1));
  await expect(rows.locator('[data-layer-audio="@base"]')).toHaveCount(0);

  const clock = await installMovieAudioClock(page, 48000);
  await panel.getByRole('button', { name: 'Play animation', exact: true }).click();
  await expect.poll(async () => (await clock()).records.length).toBe(1);
  const [{ samples, rate }] = (await clock()).records;
  expect(rate).toBe(48000);
  expect(samples).toEqual([0, .125, -.25, .375, 0].flatMap(level => Array<number>(rate / fps).fill(level)));
  await panel.getByRole('button', { name: 'Stop playback', exact: true }).click();
  expect(await clock()).toMatchObject({ stopped: 1, closed: 1 });
  await panel.getByRole('button', { name: 'Cancel symbol editing', exact: true }).click();
}

export function symbolWaveformFixture(name?: string) {
  const { project, path } = symbolTimelineAudioFixture(name);
  project.schemaVersion = 77;
  Object.assign(project.assets[0].audio!, { frames: 19200, sampleRate: 48000 });
  const source = Array.from({ length: 19200 }, (_, i) => i < 4800 || i >= 14400 ? 28672 : i < 9600 ? 8192 : -16384);
  const clip = { id: 'near', assetId: 'beep', layerId: '@base', startFrame: 5, offsetSamples: 4800, endSamples: 14400, gain: .5 };
  const timeline = project.symbols![0].timeline!;
  timeline.duration = 140;
  timeline.audioClips = [clip, { ...clip, id: 'far', startFrame: 118 }];
  return { project, path, bytes: pcm16WavFixture([source], 48000) };
}

function waveformFor(start: number, first: number, cell: number) {
  return Array.from({ length: 4 * cell }, (_, i) => `M${(start - first) * cell + i + .5},${i < 2 * cell ? '20.50V23.00' : '23.00V28.00'}`).join('');
}

export async function verifySymbolWaveforms(page: Page) {
  await page.getByRole('option', { name: 'Library item Sound button', exact: true }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Edit timeline', exact: true }).click();
  const panel = page.getByRole('main', { name: 'Symbol editing workspace', exact: true });
  const combined = panel.getByRole('img', { name: 'Symbol audio waveform', exact: true });
  await expect(combined).toBeVisible();
  await expect(combined.locator('[data-waveform-samples]')).not.toHaveAttribute('d', '');
  const rows = panel.getByRole('img', { name: 'Symbol timeline layer audio waveforms', exact: true });
  const wave = rows.locator('[data-layer-audio="@base"] [data-layer-audio-samples]');
  const active = rows.locator('[data-layer-audio="@base"] [data-layer-audio-active]');
  const track = panel.getByLabel('Timeline frames', { exact: true });
  const rail = panel.getByRole('scrollbar', { name: 'Timeline scroll', exact: true });
  await expect(rows).toHaveAttribute('data-layer-audio-state', 'ready', { timeout: 4500 });
  await expect(wave).toHaveAttribute('d', waveformFor(5, 0, 18));
  const stereo = panel.getByRole('button', { name: 'Separate left and right waveforms', exact: true });
  await stereo.press('Enter');
  await expect(stereo).toHaveAttribute('aria-pressed', 'true');
  for (const channel of ['left', 'right'])
    await expect(rows.locator(`[data-layer-audio-channel="${channel}"]`)).toHaveAttribute('d', waveformFor(5, 0, 18));
  await stereo.press('Space');
  await expect(wave).toHaveAttribute('d', waveformFor(5, 0, 18));
  await expect(active).toHaveAttribute('d', '');

  const clock = await installMovieAudioClock(page, 48000);
  const seek = panel.getByRole('slider', { name: 'Audio waveform timeline position', exact: true });
  const audition = panel.getByRole('button', { name: 'Audition timeline seeking', exact: true });
  await audition.click();
  await expect(audition).toHaveAttribute('data-audition-ready', 'true');
  await seek.click({ position: { x: 5 * 18 + 9, y: 12 } });
  await expect(seek).toHaveAttribute('aria-valuenow', '6');
  await expect.poll(async () => (await clock()).records.length).toBe(1);
  expect((await clock()).records[0].samples).toEqual(Array<number>(2400).fill(.125));
  await audition.click();
  await expect.poll(async () => (await clock()).closed).toBe(1);
  await seek.press('Shift+F10');
  await expect(page.getByRole('menuitem', { name: 'Preview audio clip: Beep…', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  const bounds = (await track.boundingBox())!;
  await page.mouse.click(bounds.x + 5 * 18 + 1, bounds.y + 34);
  await expect(active).toHaveAttribute('d', 'M90,2H162V26H90Z');
  await page.mouse.move(bounds.x + 1, bounds.y + 10);
  await page.mouse.wheel(0, -100);
  await expect(wave).toHaveAttribute('d', waveformFor(5, 0, 24));
  await expect(active).toHaveAttribute('d', 'M120,2H216V26H120Z');
  const offset = 110;
  await rail.evaluate((element, left) => { element.scrollLeft = left; }, offset * 24);
  await expect(rows).toHaveAttribute('data-start-frame', String(offset));
  await expect(wave).toHaveAttribute('d', waveformFor(118, offset, 24));
  await expect(seek).toHaveAttribute('aria-valuenow', '6');
  await expect(panel.locator('[data-waveform-state]')).toHaveAttribute('data-start-frame', String(offset));
  await expect(active).toHaveAttribute('d', '');
  await rail.press('Home');

  await expect(rows).toHaveAttribute('data-start-frame', '0');
  await expect(wave).toHaveAttribute('d', waveformFor(5, 0, 24));
  await panel.getByRole('button', { name: 'Cancel symbol editing', exact: true }).click();
}

export function symbolClipEffectsFixture(name?: string) {
  const fixture = sceneGraphicAudioFixture(name, 48000);
  const timeline = fixture.project.symbols![0].timeline!;
  timeline.layers = [{ id: 'locked-sound', name: 'Locked sound', locked: true, visible: true,
    keys: [{ frame: 0, shapes: [] }] }];
  timeline.audioClips!.push({ ...timeline.audioClips![0], id: 'locked-cue', layerId: 'locked-sound', muted: true });
  return fixture;
}

export type SymbolAudioCut = 'split' | 'start' | 'end' | 'window' | 'stream';

export const symbolAudioCutBounds = {
  split: 'M18,2H54V26H18ZM54,2H90V26H54Z',
  window: 'M18,2H54V26H18ZM54,2H180V26H54Z',
  stream: 'M18,2H54V26H18ZM54,2H126V26H54Z',
  start: 'M54,2H90V26H54Z',
  end: 'M18,2H54V26H18Z',
};

export function symbolAudioCutFixture(name?: string, action: SymbolAudioCut = 'split') {
  const fixture = symbolClipEffectsFixture(name);
  const timeline = fixture.project.symbols![0].timeline!;
  const window = action === 'window' || action === 'stream';
  timeline.duration = window ? 10 : 6;
  Object.assign(timeline.audioClips![0], window ?
    { repeatCount: 3, fadeInSamples: 5600, fadeOutSamples: 5600 } : { fadeInSamples: 3, fadeOutSamples: 3 });
  if (action === 'stream') {
    fixture.project.schemaVersion = 79;
    timeline.audioClips![0].startMode = 'stream';
    timeline.keys = [{ frame: 7, shapes: [] }];
  }
  if (action !== 'split') {
    const instance = symbolInstance(fixture.project.symbols![0], 100, 100);
    instance.symbolPlayback = { mode: 'once', firstFrame: 0 };
    fixture.project.layers[0].keys = [{ frame: 0, shapes: [instance] }];
    fixture.project.layers = fixture.project.layers.slice(0, 1);
  }
  return fixture;
}

export function expectSymbolAudioCut(project: Project, original: Project, action: SymbolAudioCut) {
  const [cue, locked] = original.symbols![0].timeline!.audioClips!;
  if (action !== 'end') expect(project.symbols![0].timeline!.keys.some(key => key.frame === 3 && !key.endOfLayer)).toBe(true);
  if (action === 'window' || action === 'stream') {
    expect(project.schemaVersion).toBe(action === 'stream' ? 79 : 78);
    expect(project.symbols![0].timeline!.audioClips).toEqual([
      { ...cue, playbackWindowFrames: 2 },
      { ...cue, id: expect.any(String), startFrame: 3, playbackOffsetFrames: 2 },
      locked,
    ]);
    expect(project.assets).toEqual(original.assets);
    expect(project.layers).toEqual(original.layers);
    expect(project.audioClips).toEqual(original.audioClips);
    return;
  }
  const left = { ...cue }, right = { ...cue };
  delete left.fadeOutSamples;
  delete right.fadeInSamples;
  left.endSamples = 7200;
  right.startFrame = 3;
  right.offsetSamples = 7200;
  const clips = action === 'split' ? [left, { ...right, id: expect.any(String) }] :
    action === 'start' ? [right] : [left];
  expect(project.symbols![0].timeline!.audioClips).toEqual([...clips, locked]);
  expect(project.assets).toEqual(original.assets);
  expect(project.layers).toEqual(original.layers);
  expect(project.audioClips).toEqual(original.audioClips);
}

export async function cutSymbolAudio(page: Page, cut: SymbolAudioCut) {
  const recovery = () => page.evaluate(() => localStorage.getItem('splash-recovery-v1'));
  const before = await recovery();
  await page.getByRole('option', { name: 'Library item Sound button', exact: true }).dblclick();
  const workspace = page.getByRole('main', { name: 'Symbol editing workspace', exact: true });
  const timeline = workspace.getByLabel('Timeline frames', { exact: true });
  const row = workspace.locator('[data-layer-audio="@base"]');
  const waveform = row.locator('[data-layer-audio-samples]');
  await expect(waveform).toHaveAttribute('d', /^M/);
  const samples = await waveform.getAttribute('d');
  const bounds = row.locator('.bounds');
  const initial = cut === 'stream' ? 'M18,2H126V26H18Z' :
    cut === 'window' ? 'M18,2H180V26H18Z' : 'M18,2H90V26H18Z';
  const expected = symbolAudioCutBounds[cut];
  await expect(bounds).toHaveAttribute('d', initial);
  const action = page.getByRole('menuitem', { name: cut === 'split' || cut === 'window' || cut === 'stream' ? 'Split audio' : `Trim audio ${cut} here`, exact: true });
  await timeline.click({ button: 'right', position: { x: 62, y: 37 } });
  await expect(page.getByRole('menu', { name: 'Editing actions', exact: true })).toBeVisible();
  await expect(action).toHaveCount(0);
  await page.keyboard.press('Escape');
  const position = workspace.locator('.timeline-accessible-text[role=status]');
  if (cut === 'stream') {
    await expect(position).toContainText('Layer Locked sound.');
    const waveformSeek = workspace.getByRole('slider', { name: 'Audio waveform timeline position', exact: true });
    await waveformSeek.click({ button: 'right', position: { x: 135, y: 20 } });
    await expect(page.getByRole('menu', { name: 'Editing actions', exact: true })).toBeVisible();
    await expect(action).toHaveCount(0);
    await page.keyboard.press('Escape');
    await waveformSeek.click({ button: 'right', position: { x: 62, y: 20 } });
  } else await timeline.click({ button: 'right', position: { x: 62, y: 65 } });
  await expect(action).toBeEnabled();
  await action.press('Enter');
  if (cut === 'stream') await expect(position).toContainText('Layer Locked sound.');
  await expect(bounds).toHaveAttribute('d', expected);
  await expect(waveform).toHaveAttribute('d', cut === 'split' || cut === 'window' || cut === 'stream' ? samples! : /^M/);
  await timeline.press('Control+z');
  await expect(bounds).toHaveAttribute('d', initial);
  await timeline.press('Control+Shift+z');
  await expect(bounds).toHaveAttribute('d', expected);
  expect(await recovery()).toBe(before);
  await page.getByRole('button', { name: 'Save and return to scene', exact: true }).click();
  await expect(workspace).toHaveCount(0);
}

export function symbolAudioMixFixture(name?: string) {
  const fixture = symbolAudioCutFixture(name, 'start');
  const [cue, locked] = fixture.project.symbols![0].timeline!.audioClips!;
  delete cue.fadeInSamples;
  delete cue.fadeOutSamples;
  delete locked.muted;
  locked.gain = .25;
  return fixture;
}

export function overlappingSymbolAudioFixture(name?: string) {
  const fixture = symbolAudioMixFixture(name);
  const clips = fixture.project.symbols![0].timeline!.audioClips!;
  clips.push({ ...clips[0], id: 'overlapping-cue', startFrame: 2, gain: .125 });
  return fixture;
}

export function expectEditedSymbolAudioClip(saved: Project, original: Project) {
  const [first, locked, target] = original.symbols![0].timeline!.audioClips!;
  expect(saved.symbols![0].timeline!.audioClips).toEqual([first, locked, { ...target, gain: .25 }]);
  expect(saved.assets).toEqual(original.assets);
  expect(saved.layers).toEqual(original.layers);
  expect(saved.audioClips).toEqual(original.audioClips);
}

export async function editOverlappingSymbolAudioClip(page: Page) {
  const recovery = () => page.evaluate(() => localStorage.getItem('splash-recovery-v1'));
  const before = await recovery();
  await page.getByRole('option', { name: 'Library item Sound button', exact: true }).dblclick();
  const workspace = page.getByRole('main', { name: 'Symbol editing workspace', exact: true });
  const timeline = workspace.getByLabel('Timeline frames', { exact: true });
  const menu = (y: number) => timeline.click({ button: 'right', position: { x: 62, y } });
  const editor = page.getByRole('dialog', { name: 'Edit audio clips', exact: true });
  const volume = editor.getByLabel('Clip 3 volume (%)', { exact: true });
  const close = editor.getByRole('button', { name: 'Close dialog', exact: true });
  const open = async (value: string) => {
    await menu(65);
    const action = page.getByRole('menuitem', { name: 'Edit audio clip: Beep (clip 3)', exact: true });
    await expect(action).toBeEnabled();
    await action.press('Enter');
    await expect(editor.getByRole('combobox', { name: 'Clip 3 asset', exact: true })).toBeFocused();
    await showAudioClipSection(page, 'Clip settings', 2);
    await expect(editor.getByLabel('Clip 2 volume (%)', { exact: true })).toBeDisabled();
    await showAudioClipSection(page, 'Clip settings', 3);
    await expect(volume).toHaveValue(value);
  };

  await menu(37);
  await expect(page.getByRole('menu', { name: 'Editing actions', exact: true })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: /^Edit audio clip:/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await open('12.5');
  await volume.fill('25');
  await close.click();
  await expect(timeline).toBeFocused();
  await open('12.5');
  await volume.fill('25');
  await editor.getByRole('button', { name: 'Apply audio clips', exact: true }).click();
  await expect(editor.getByText('Audio clips applied.', { exact: true })).toBeVisible();
  await close.click();
  await expect(timeline).toBeFocused();
  await timeline.press('Control+z');
  await open('12.5');
  await close.click();
  await timeline.press('Control+Shift+z');
  await open('25');
  await close.click();
  expect(await recovery()).toBe(before);
  await page.getByRole('button', { name: 'Save and return to scene', exact: true }).click();
  await expect(workspace).toHaveCount(0);
}

export function expectSymbolAudioRemoval(saved: Project, original: Project) {
  expect(saved.symbols![0].timeline!.audioClips).toEqual(original.symbols![0].timeline!.audioClips!.slice(1));
  expect(saved.assets).toEqual(original.assets);
  expect(saved.layers).toEqual(original.layers);
  expect(saved.audioClips).toEqual(original.audioClips);
}

export async function removeSymbolAudioClip(page: Page) {
  const recovery = () => page.evaluate(() => localStorage.getItem('splash-recovery-v1'));
  const before = await recovery();
  await page.getByRole('option', { name: 'Library item Sound button', exact: true }).dblclick();
  const workspace = page.getByRole('main', { name: 'Symbol editing workspace', exact: true });
  const timeline = workspace.getByLabel('Timeline frames', { exact: true });
  const bounds = workspace.locator('[data-layer-audio="@base"] .bounds');
  const waveform = workspace.locator('[data-layer-audio="@base"] [data-layer-audio-samples]');
  await expect(waveform).toHaveAttribute('d', /^M/);
  const initial = 'M18,2H90V26H18ZM36,2H108V26H36Z';
  const remaining = 'M36,2H108V26H36Z';
  await expect(bounds).toHaveAttribute('d', initial);
  const menu = (y: number) => timeline.click({ button: 'right', position: { x: 62, y } });
  await menu(37);
  await expect(page.getByRole('menu', { name: 'Editing actions', exact: true })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: /^Remove audio clip/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await menu(65);
  const remove = page.getByRole('menuitem', { name: 'Remove audio clip: Beep (clip 1)', exact: true });
  await expect(remove).toBeEnabled();
  await expect(page.getByRole('menuitem', { name: 'Remove audio clip: Beep (clip 3)', exact: true })).toBeEnabled();
  await remove.press('Enter');
  await expect(bounds).toHaveAttribute('d', remaining);
  await expect(timeline).toBeFocused();
  await timeline.press('Control+z');
  await expect(bounds).toHaveAttribute('d', initial);
  await timeline.press('Control+Shift+z');
  await expect(bounds).toHaveAttribute('d', remaining);
  expect(await recovery()).toBe(before);
  await page.getByRole('button', { name: 'Save and return to scene', exact: true }).click();
  await expect(workspace).toHaveCount(0);
}

export async function previewSymbolAudioClip(page: Page, bytes: Uint8Array) {
  const recovery = () => page.evaluate(() => localStorage.getItem('splash-recovery-v1'));
  const before = await recovery();
  await page.getByRole('option', { name: 'Library item Sound button', exact: true }).dblclick();
  const workspace = page.getByRole('main', { name: 'Symbol editing workspace', exact: true });
  const timeline = workspace.getByLabel('Timeline frames', { exact: true });
  await expect(workspace.locator('[data-layer-audio="locked-sound"] [data-layer-audio-samples]')).toHaveAttribute('d', /^M/);
  const clock = await installMovieAudioClock(page, 48000);
  await timeline.click({ button: 'right', position: { x: 62, y: 65 } });
  const action = page.getByRole('menuitem', { name: 'Preview audio clip: Beep…', exact: true });
  await expect(action).toBeEnabled();
  await action.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Preview audio', exact: true });
  await expect(dialog.getByRole('heading', { name: 'Preview audio clip: Beep', exact: true })).toBeVisible();
  await expect(dialog.getByLabel('Audio range first frame')).toHaveValue('2');
  await expect(dialog.getByLabel('Audio range last frame')).toHaveValue('5');
  await expect(dialog.getByLabel('Use project folder WAV files')).toBeChecked();
  await dialog.getByRole('button', { name: 'Prepare audio', exact: true }).click();
  await expect(dialog.getByText(/Audio prepared. Playback starts/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Play audio', exact: true }).click();
  const wav = Buffer.from(bytes);
  const expected = Array.from({ length: 9600 }, (_, i) => wav.readInt16LE(44 + (2400 + i) * 2) / 65536);
  await expect.poll(async () => (await clock()).records.map(record => ({
    rate: record.rate, samples: record.samples,
  }))).toEqual([{ rate: 48000, samples: expected }]);
  await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(timeline).toBeFocused();
  expect(await recovery()).toBe(before);
}

export async function soloSymbolAudioClip(page: Page) {
  const recovery = () => page.evaluate(() => localStorage.getItem('splash-recovery-v1'));
  const before = await recovery();
  await page.getByRole('option', { name: 'Library item Sound button', exact: true }).dblclick();
  const workspace = page.getByRole('main', { name: 'Symbol editing workspace', exact: true });
  const timeline = workspace.getByLabel('Timeline frames', { exact: true });
  const editable = workspace.locator('[data-layer-audio="@base"]');
  const locked = workspace.locator('[data-layer-audio="locked-sound"]');
  const samples = (row: ReturnType<Page['locator']>) => row.locator('[data-layer-audio-samples]');
  await expect(samples(editable)).toHaveAttribute('d', /^M/);
  await expect(samples(locked)).toHaveAttribute('d', /^M/);
  const menu = (y: number) => timeline.click({ button: 'right', position: { x: 62, y } });
  const action = (name: string) => page.getByRole('menuitem', { name: name + ' audio clip: Beep', exact: true });
  const choose = async (name: string) => {
    await menu(65);
    await expect(action(name)).toBeEnabled();
    await action(name).press('Enter');
  };

  await menu(37);
  await expect(page.getByRole('menu', { name: 'Editing actions', exact: true })).toBeVisible();
  await expect(action('Mute')).toHaveCount(0);
  await expect(action('Solo')).toHaveCount(0);
  await page.keyboard.press('Escape');

  await choose('Mute');
  await expect(editable).toHaveAttribute('aria-label', /\[muted\]/);
  await expect(samples(editable)).toHaveAttribute('d', '');
  await expect(samples(locked)).toHaveAttribute('d', /^M/);
  await timeline.press('Control+z');
  await expect(samples(editable)).toHaveAttribute('d', /^M/);
  await timeline.press('Control+Shift+z');
  await expect(samples(editable)).toHaveAttribute('d', '');
  await choose('Unmute');
  await expect(samples(editable)).toHaveAttribute('d', /^M/);

  await choose('Solo');
  await expect(locked).toHaveAttribute('aria-label', /\[excluded by Solo\]/);
  await expect(samples(locked)).toHaveAttribute('d', '');
  await expect(samples(editable)).toHaveAttribute('d', /^M/);
  await choose('Mute');
  await expect(editable).toHaveAttribute('aria-label', /\[muted\]/);
  await expect(samples(editable)).toHaveAttribute('d', '');
  await expect(samples(locked)).toHaveAttribute('d', '');
  await choose('Unmute');
  await expect(samples(editable)).toHaveAttribute('d', /^M/);
  await choose('Clear solo for');
  await expect(samples(locked)).toHaveAttribute('d', /^M/);
  await timeline.press('Control+z');
  await expect(locked).toHaveAttribute('aria-label', /\[excluded by Solo\]/);
  expect(await recovery()).toBe(before);
  await page.getByRole('button', { name: 'Save and return to scene', exact: true }).click();
  await expect(workspace).toHaveCount(0);
}

export function expectSymbolAudioSolo(project: Project, original: Project) {
  const [cue, locked] = original.symbols![0].timeline!.audioClips!;
  expect(project.symbols![0].timeline!.audioClips).toEqual([{ ...cue, solo: true }, locked]);
  expect(project.assets).toEqual(original.assets);
  expect(project.layers).toEqual(original.layers);
  expect(project.audioClips).toEqual(original.audioClips);
}

export function symbolAudioPlacementFixture(name?: string) {
  const fixture = symbolAudioCutFixture(name, 'start');
  const symbol = fixture.project.symbols![0], timeline = symbol.timeline!;
  timeline.duration = 12;
  timeline.keys = [{ frame: 1, shapes: structuredClone(symbol.shapes) }];
  timeline.layers!.push({ id: 'destination-sound', name: 'Destination sound', visible: true, locked: false,
    keys: [{ frame: 0, shapes: [] }, { frame: 6, shapes: [] }] });
  return fixture;
}

export async function moveAndDuplicateSymbolAudio(page: Page) {
  const recovery = () => page.evaluate(() => localStorage.getItem('splash-recovery-v1'));
  const before = await recovery();
  await page.getByRole('option', { name: 'Library item Sound button', exact: true }).dblclick();
  const workspace = page.getByRole('main', { name: 'Symbol editing workspace', exact: true });
  const timeline = workspace.getByLabel('Timeline frames', { exact: true });
  const row = (layer: string) => workspace.locator(`[data-layer-audio="${layer}"]`);
  const original = row('@base'), destination = row('destination-sound');
  const bounds = (layer: ReturnType<Page['locator']>) => layer.locator('.bounds');
  const action = (name: string) => page.getByRole('menuitem', { name: name + ' audio clip: Beep…', exact: true });
  const menu = async (layer: ReturnType<Page['locator']>, x: number) => {
    const transform = (await layer.getAttribute('transform'))!;
    const y = Number(transform.match(/translate\(0,(\d+)\)/)![1]) + 10;
    await timeline.click({ button: 'right', position: { x, y } });
  };
  const initial = 'M18,2H90V26H18Z', moved = 'M108,2H180V26H108Z';
  await expect(bounds(original)).toHaveAttribute('d', initial);
  await menu(row('locked-sound'), 44);
  await expect(page.getByRole('menu', { name: 'Editing actions', exact: true })).toBeVisible();
  await expect(action('Move')).toHaveCount(0);
  await expect(action('Duplicate')).toHaveCount(0);
  await page.keyboard.press('Escape');

  async function placement(name: 'Move' | 'Duplicate', layer: ReturnType<Page['locator']>, x: number) {
    await menu(layer, x);
    await expect(action(name)).toBeEnabled();
    await action(name).press('Enter');
    const dialog = page.getByRole('dialog', { name: name + ' audio clip', exact: true });
    const frame = dialog.getByLabel('Destination frame', { exact: true });
    const select = dialog.getByRole('combobox', { name: 'Destination layer', exact: true });
    await expect(frame).toBeFocused();
    await expect(select.getByRole('option', { name: 'Scene audio (fixed frame)', exact: true })).toHaveCount(0);
    await expect(select.getByRole('option', { name: 'Locked sound (locked)', exact: true })).toHaveJSProperty('disabled', true);
    return { dialog, frame, select, commit: dialog.getByRole('button', { name: name + ' clip', exact: true }) };
  }
  const invalid = await placement('Move', original, 44);
  await invalid.frame.fill('13');
  await invalid.commit.click();
  await expect(invalid.dialog.getByRole('alert')).toContainText('Choose a whole frame from 1 to 12.');
  await invalid.dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(bounds(original)).toHaveAttribute('d', initial);

  const move = await placement('Move', original, 44);
  await move.frame.fill('7');
  await move.select.selectOption({ label: 'Destination sound' });
  await move.commit.click();
  await expect(move.dialog).toHaveCount(0);
  await expect(original).toHaveCount(0);
  await expect(bounds(destination)).toHaveAttribute('d', moved);
  await timeline.press('Control+z');
  await expect(bounds(original)).toHaveAttribute('d', initial);
  await timeline.press('Control+Shift+z');
  await expect(bounds(destination)).toHaveAttribute('d', moved);

  const duplicate = await placement('Duplicate', destination, 116);
  await duplicate.frame.fill('2');
  await duplicate.select.selectOption({ label: 'Artwork' });
  await duplicate.commit.click();
  await expect(duplicate.dialog).toHaveCount(0);
  await expect(bounds(original)).toHaveAttribute('d', initial);
  await expect(bounds(destination)).toHaveAttribute('d', moved);
  await timeline.press('Control+z');
  await expect(original).toHaveCount(0);
  await timeline.press('Control+Shift+z');
  await expect(bounds(original)).toHaveAttribute('d', initial);
  expect(await recovery()).toBe(before);
  await page.getByRole('button', { name: 'Save and return to scene', exact: true }).click();
  await expect(workspace).toHaveCount(0);
}

export function expectSymbolAudioPlacement(project: Project, original: Project) {
  const [cue, locked] = original.symbols![0].timeline!.audioClips!;
  expect(project.symbols![0].timeline!.audioClips).toEqual([
    { ...cue, startFrame: 6, layerId: 'destination-sound' }, locked, { ...cue, id: expect.any(String) },
  ]);
  expect(project.symbols![0].timeline!.layers).toEqual(original.symbols![0].timeline!.layers);
  expect(project.assets).toEqual(original.assets);
  expect(project.layers).toEqual(original.layers);
  expect(project.audioClips).toEqual(original.audioClips);
}

export async function authorSymbolClipEffects(page: Page, verifyPreview: (editor: ReturnType<Page['getByRole']>) => Promise<void>, channelCurves = false) {
  const workspace = await openButtonSoundTools(page);
  const timeline = workspace.getByLabel('Timeline frames', { exact: true });
  const open = async () => {
    await page.getByRole('button', { name: 'Control', exact: true }).click();
    await page.getByRole('button', { name: 'Edit audio clips...', exact: true }).click();
  };
  const editor = page.getByRole('dialog', { name: 'Edit audio clips', exact: true });
  const close = editor.getByRole('button', { name: 'Close dialog', exact: true });
  const trim = editor.getByLabel('Clip 1 offset samples', { exact: true });
  await open();
  await expect(editor.getByLabel('Clip 1 timeline layer', { exact: true }).locator('option[value=""]')).toHaveCount(0);
  await expect(editor.getByLabel('Scene master volume (%)', { exact: true })).toHaveCount(0);
  await showAudioClipSection(page, 'Trim & fades', 2);
  await expect(editor.getByLabel('Clip 2 offset samples', { exact: true })).toBeDisabled();
  await showAudioClipSection(page, 'Trim & fades', 1);
  await trim.fill('3000');
  await close.click();
  await open();
  await showAudioClipSection(page, 'Trim & fades');
  await expect(trim).toHaveValue('2400');
  await trim.fill('4800');
  await editor.getByLabel('Clip 1 out point samples', { exact: true }).fill('9600');
  await showAudioClipSection(page, 'Clip settings');
  await editor.getByLabel('Clip 1 total plays', { exact: true }).fill('2');
  await showAudioClipSection(page, 'Trim & fades');
  await editor.getByLabel('Clip 1 fade in samples', { exact: true }).fill('3');
  await showAudioClipSection(page, 'Mix & curves');
  await editor.getByLabel('Clip 1 stereo balance', { exact: true }).fill('50');
  if (channelCurves) {
    const curves = editor.getByText('Left and right volume curves', { exact: true });
    await showAudioClipSection(page, 'Mix & curves', 2);
    await curves.click();
    for (const side of ['left', 'right']) {
      await expect(editor.getByRole('button', { name: `Add clip 2 ${side} volume point`, exact: true })).toBeDisabled();
    }
    await showAudioClipSection(page, 'Mix & curves', 1);
    await curves.click();
    for (const [side, first, last] of [['left', '0', '100'], ['right', '100', '0']] as const) {
      const add = editor.getByRole('button', { name: `Add clip 1 ${side} volume point`, exact: true });
      await add.click();
      await editor.getByLabel(`Clip 1 ${side} volume point 1 (%)`, { exact: true }).fill(first);
      await add.click();
      await editor.getByLabel(`Clip 1 ${side} volume point 2 sample`, { exact: true }).fill('4799');
      await editor.getByLabel(`Clip 1 ${side} volume point 2 (%)`, { exact: true }).fill(last);
    }
    await editor.getByRole('button', { name: 'Add clip 1 left volume point', exact: true }).click();
    await expect(editor.getByLabel('Clip 1 left volume point 2 sample', { exact: true })).toHaveValue('2399');
    await expect(editor.getByLabel('Clip 1 left volume point 3 sample', { exact: true })).toHaveValue('4799');
    const rightGraph = editor.getByRole('group', { name: 'Clip 1 right volume envelope graph', exact: true });
    const plot = rightGraph.locator('.plot');
    await plot.scrollIntoViewIfNeeded();
    const box = (await plot.boundingBox())!;
    // Put the pointer halfway through the curve's sample domain, rounded by the pointer coordinate.
    await plot.click({ position: { x: box.width / 2, y: box.height / 2 } });
    const added = rightGraph.getByRole('button', { name: /point 2 graph handle/ });
    await expect(added).toBeFocused();
    await editor.getByLabel('Clip 1 right volume point 2 sample', { exact: true }).fill('2399');
    await editor.getByLabel('Clip 1 right volume point 2 (%)', { exact: true }).fill(String((1 - 2399 / 4799) * 100));
  }
  await editor.getByRole('button', { name: 'Preview draft audio', exact: true }).click();
  await verifyPreview(editor);
  await editor.getByRole('button', { name: 'Return to audio edits', exact: true }).click();
  await editor.getByRole('button', { name: 'Apply audio clips', exact: true }).click();
  await expect(editor.getByText('Audio clips applied.', { exact: true })).toBeVisible();
  await close.click();
  await timeline.press('Control+z');
  await open();
  await showAudioClipSection(page, 'Trim & fades');
  await expect(trim).toHaveValue('2400');
  if (channelCurves) {
    await showAudioClipSection(page, 'Mix & curves');
    await editor.getByText('Left and right volume curves', { exact: true }).click();
    await expect(editor.getByLabel('Clip 1 left volume point 1 (%)', { exact: true })).toHaveCount(0);
  }
  await close.click();
  await timeline.press('Control+Shift+z');
  await open();
  await showAudioClipSection(page, 'Trim & fades');
  await expect(trim).toHaveValue('4800');
  if (channelCurves) {
    await showAudioClipSection(page, 'Mix & curves');
    await editor.getByText('Left and right volume curves', { exact: true }).first().click();
    await expect(editor.getByLabel('Clip 1 left volume point 1 (%)', { exact: true })).toHaveValue('0');
    await expect(editor.getByLabel('Clip 1 left volume point 2 sample', { exact: true })).toHaveValue('2399');
    await expect(editor.getByLabel('Clip 1 right volume point 2 sample', { exact: true })).toHaveValue('2399');
    await expect(editor.getByLabel('Clip 1 right volume point 3 (%)', { exact: true })).toHaveValue('0');
  }
  await close.click();
  await page.getByRole('button', { name: 'Save and return to scene', exact: true }).click();
}

export function expectedSymbolClipEffectsSample(frame: number) {
  if (frame < 2400) return [0, 0];
  const age = (frame - 2400) % 4800;
  const pcm = age < 2400 ? -16384 : 24576;
  const tone = Math.round(Math.sin(2 * Math.PI * (age % 48) / 48) * 64) / 64;
  const right = pcm * tone * Math.min(1, age / 2) / 2;
  return right === 0 ? [0, 0] : [right / 2, right];
}
