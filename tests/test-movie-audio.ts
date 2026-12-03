import { expect, type Page } from '@playwright/test';
import { newLayer, newProject, setAudioClips, type Project, type Vector } from '../packages/document/src';
import { createBasicMotionSpan } from '../packages/animation/src/motion-spans';
import { pcm16WavFixture } from './wav-fixture';

export function testMovieAudioFixture(name?: string, highRate = false) {
  const project = newProject(name);
  project.fps = 10;
  project.duration = 8;
  const rate = highRate ? 96000 : 8000;
  const frames = rate * .4 + (highRate ? 2 : 0);
  project.assets = [{ id: 'tone', path: 'assets/audio/tone.wav', audio: {
    name: 'Tone', format: 'pcm16-wav', sampleRate: rate, channels: 1, frames,
  } }];
  project.audioClips = [{ id: 'cue', assetId: 'tone', startFrame: 2, offsetSamples: 0, gain: .5 }];
  if (highRate) {
    project.schemaVersion = 67;
    Object.assign(project.audioClips[0], { offsetSamples: 1, endSamples: frames - 1,
      volumeEnvelope: [{ sample: 0, gain: .25 }, { sample: 1, gain: 1 }] });
  }
  const bytes = pcm16WavFixture([Array<number>(frames).fill(16384)], rate);
  return { project, bytes };
}

export function testMovieEventFixture(name?: string, loop = false, stream = false) {
  const { project } = testMovieAudioFixture(name);
  project.layers[0].keys.push({ frame: 6, shapes: [] });
  project.audioClips![0].startFrame = 6;
  const frames = loop ? 7617 : 3217;
  project.assets[0].audio!.frames = frames;
  const event = { id: 'event', assetId: 'tone', layerId: project.layers[0].id, startFrame: 6,
    offsetSamples: 0, gain: loop ? .5 : 1, startMode: 'event' } as const satisfies NonNullable<Project['audioClips']>[number];
  if (stream) {
    const layer = newLayer('Stream');
    layer.keys = [0, 6, 7].map(frame => ({ frame, shapes: [] }));
    project.layers.push(layer);
    setAudioClips(project, [{ ...project.audioClips![0], layerId: layer.id, startMode: 'stream' }]);
  }
  return { project, event, bytes: pcm16WavFixture([Array<number>(frames).fill(16384)], 8000) };
}

export function testMovieStartFixture(name?: string) {
  const { project, bytes } = testMovieAudioFixture(name);
  const { assetId } = project.audioClips![0];
  setAudioClips(project, [
    { id: 'event', assetId, startFrame: 1, offsetSamples: 0, gain: .5, startMode: 'event' },
    { id: 'start', assetId, startFrame: 3, offsetSamples: 0, gain: 1, startMode: 'if-idle' },
  ]);
  return { project, bytes };
}

export function testMovieAuthoredStopFixture(name?: string, sampleRate = 8000) {
  const { project } = testMovieAudioFixture(name);
  const frames = sampleRate * .4, { assetId } = project.audioClips![0];
  Object.assign(project.assets[0].audio!, { sampleRate, frames });
  setAudioClips(project, [{ id: 'event', assetId, startFrame: 1, offsetSamples: 0,
    gain: .5, startMode: 'event', playbackFrames: 2 }]);
  return { project, bytes: pcm16WavFixture([Array(frames).fill(16384)], sampleRate) };
}

export function addRememberedEventArtwork(project: Project) {
  project.width = 72;
  project.height = 32;
  const artwork: Vector = { id: 'remembered-art', kind: 'rectangle', x: 4, y: 8, width: 8, height: 8,
    rotation: 0, fill: '#ff0000', stroke: '#000000', strokeWidth: 0, points: [] };
  const layer = project.layers[0];
  layer.keys = [{ frame: 0, shapes: [artwork] }, { frame: 7, shapes: [{ ...artwork, x: 32 }] }];
  createBasicMotionSpan(project, [layer.id], 0, 7, 'linear');
  layer.keys.find(key => key.frame === 7)!.shapes[0].x = 60;
  project.frameScripts = [{ frame: 6, source: 'globalThis.unexpectedRememberedEventScript = true' }];
}

type MovieAudioRecord = { samples: number[]; offset: number; loop: boolean; loopStart?: number; loopEnd?: number; rate: number; when: number; gain: number; stopped: boolean; scheduledStop?: number };
type MovieAudioClock = {
  records: MovieAudioRecord[];
  paused: number; resumed: number; stopped: number; closed: number;
};

export async function installMovieAudioClock(page: Page, rate: number) {
  await page.evaluate(deviceRate => {
    const clock = { time: 0, records: [] as MovieAudioRecord[],
      paused: 0, resumed: 0, stopped: 0, closed: 0 };
    Reflect.set(window, 'movieAudioClock', clock);
    window.AudioContext = class {
      sampleRate = deviceRate;
      state = 'running';
      destination = {};
      get currentTime() { return clock.time; }
      async suspend() { this.state = 'suspended'; clock.paused++; }
      async resume() { if (this.state === 'suspended') clock.resumed++; this.state = 'running'; }
      async close() { this.state = 'closed'; clock.closed++; }
      decodeAudioData(bytes: ArrayBuffer) { return new OfflineAudioContext(1, 1, this.sampleRate).decodeAudioData(bytes); }
      createGain() { return { gain: { value: 1 }, connect() {}, disconnect() {} }; }
      createBuffer(channels: number, length: number, sampleRate: number) {
        return new AudioBuffer({ numberOfChannels: channels, length, sampleRate });
      }
      createBufferSource() {
        let gain = 1, record: MovieAudioRecord | undefined;
        return {
          buffer: null as AudioBuffer | null, loop: false, loopStart: 0, loopEnd: 0,
          connect(target: {gain?: {value: number}}) { gain = target.gain?.value ?? 1; },
          disconnect() {},
          stop(when?: number) {
            if (record && when !== undefined && when > clock.time) { record.scheduledStop = when; return; }
            if (record) record.stopped = true;
            clock.stopped++;
          },
          start(when: number, offset: number) {
            record = { samples: Array.from(this.buffer!.getChannelData(0)), offset, loop: this.loop,
              ...(this.loopEnd ? { loopStart: this.loopStart, loopEnd: this.loopEnd } : {}),
              rate: this.buffer!.sampleRate, when, gain, stopped: false };
            clock.records.push(record);
          },
        };
      }
    } as unknown as typeof AudioContext;
  }, rate);
  return () => page.evaluate(() => Reflect.get(window, 'movieAudioClock') as MovieAudioClock);
}

export async function holdInitialWaveformRead(page: Page) {
  await page.evaluate(() => {
    const internals = Reflect.get(window, '__TAURI_INTERNALS__');
    const invoke = internals.invoke;
    const transfer = { active: 0, attempts: 0, overlap: 0, release: undefined as (() => void) | undefined };
    Reflect.set(window, 'initialWaveformTransfer', transfer);
    Reflect.set(internals, 'invoke', async (command: string, ...args: unknown[]) => {
      if (command !== 'project_audio_read') return Reflect.apply(invoke, internals, [command, ...args]);
      transfer.attempts++;
      transfer.active++;
      try {
        if (transfer.active > 1) {
          transfer.overlap++;
          throw Error('Another audio transfer is in progress.');
        }
        if (transfer.attempts === 1) await new Promise<void>(resolve => { transfer.release = resolve; });
        return await Reflect.apply(invoke, internals, [command, ...args]);
      } finally { transfer.active--; }
    });
  });
}

export async function verifyTestMovieDuringWaveformRead(page: Page) {
  const transfer = () => page.evaluate(() => {
    const { active, attempts, overlap } = Reflect.get(window, 'initialWaveformTransfer');
    return { active, attempts, overlap };
  });
  await expect.poll(transfer).toEqual({ active: 1, attempts: 1, overlap: 0 });
  await installMovieAudioClock(page, 8000);
  const control = page.getByRole('button', { name: 'Control', exact: true });
  await control.click();
  await page.getByRole('button', { name: /^Test movie\b/i }).click();
  const movie = page.getByRole('dialog', { name: 'Test movie', exact: true });
  await movie.getByRole('button', { name: 'Play with audio', exact: true }).click();
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  expect(await transfer()).toEqual({ active: 1, attempts: 1, overlap: 0 });
  await page.evaluate(() => Reflect.get(window, 'initialWaveformTransfer').release());
  await expect(movie.getByRole('button', { name: 'Pause movie', exact: true })).toBeEnabled();
  await expect(movie.getByRole('alert')).toHaveCount(0);
  await expect(page.locator('[data-waveform-state]')).toHaveAttribute('data-waveform-state', 'ready');
  expect(await transfer()).toEqual({ active: 0, attempts: 2, overlap: 0 });
  await movie.getByRole('button', { name: 'Close ×', exact: true }).click();
}

export async function verifyMovieAuthoredStop(page: Page, published = false) {
  const rate = published ? 48000 : 8000, clock = await installMovieAudioClock(page, rate);
  const time = (time: number) => page.evaluate(value => { Reflect.get(window, 'movieAudioClock').time = value; }, time);
  const scope = published ? page : page.getByRole('dialog', { name: 'Test movie', exact: true });
  if (!published) {
    await page.getByRole('button', { name: 'Control', exact: true }).click();
    await page.getByRole('button', { name: /^Test movie\b/i }).click();
  }
  const play = scope.getByRole('button', { name: published ? 'Play animation' : 'Play with audio', exact: true });
  const pause = scope.getByRole('button', { name: published ? 'Pause animation' : 'Pause movie', exact: true });
  const resume = scope.getByRole('button', { name: published ? 'Play animation' : 'Resume movie', exact: true });
  const position = published ? page.locator('canvas') : page.locator('[aria-label="Audio waveform timeline position"]');
  const frameAttr = published ? 'data-frame' : 'aria-valuenow';
  const voice = async () => (await clock()).records.find(record => !record.loop)!;
  await play.click();
  await expect(pause).toBeEnabled();
  expect((await voice()).samples).toHaveLength(rate * .4);
  expect((await voice()).scheduledStop).toBeCloseTo(.3, 8);
  await time(.2);
  await expect(position).toHaveAttribute(frameAttr, published ? '2' : '3');
  await pause.click();
  expect((await voice()).scheduledStop).toBeCloseTo(.5, 8);
  await time(.36);
  await expect(position).toHaveAttribute(frameAttr, published ? '2' : '3');
  expect((await voice()).stopped).toBe(false);
  await resume.click();
  await expect(pause).toBeEnabled();
  expect((await voice()).scheduledStop).toBeCloseTo(.46, 8);
  await time(.47);
  await expect(position).toHaveAttribute(frameAttr, published ? '3' : '4');
  await expect.poll(async () => (await voice()).stopped).toBe(true);
  const resumed = (await clock()).records.filter(record => record.loop).at(-1)!;
  expect(resumed.stopped).toBe(false);
  if (!published) await scope.getByRole('button', { name: 'Close ×', exact: true }).click();
}

export async function verifyPublishedDynamicStart(page: Page) {
  const clock = await installMovieAudioClock(page, 48000);
  const time = (time: number) => page.evaluate(value => { Reflect.get(window, 'movieAudioClock').time = value; }, time);
  const canvas = page.locator('canvas');
  const play = page.getByRole('button', { name: 'Play animation', exact: true });
  const pause = page.getByRole('button', { name: 'Pause animation', exact: true });
  const starts = async () => (await clock()).records.filter(record =>
    !record.loop && Math.abs(record.samples[0] * record.gain - .5) < .00004);
  await expect(play).toBeEnabled();
  expect((await clock()).records).toEqual([]);
  await play.click();
  await expect(canvas).toHaveAttribute('data-audio', 'playing');
  await time(.31);
  await expect(canvas).toHaveAttribute('data-frame', '3');
  expect(await starts()).toEqual([]);
  await time(1.01);
  await expect(canvas).toHaveAttribute('data-frame', '2');
  await pause.click();
  await time(1.8);
  await expect(canvas).toHaveAttribute('data-frame', '2');
  expect(await starts()).toEqual([]);
  await play.click();
  await expect(canvas).toHaveAttribute('data-audio', 'playing');
  await time(1.9);
  await expect(canvas).toHaveAttribute('data-frame', '3');
  await expect.poll(async () => (await starts()).length, { timeout: 4000 }).toBe(1);
  const [started] = await starts();
  expect(started).toMatchObject({ when: 1.9, rate: 48000 });
  expect(started.offset).toBeCloseTo(.01, 8);
  await page.getByRole('button', { name: 'Stop Event sounds', exact: true }).click();
  expect((await starts())[0].stopped).toBe(true);
  await expect(canvas).toHaveAttribute('data-audio', 'playing');
}

export async function verifyMovieDynamicStart(page: Page) {
  const clock = await installMovieAudioClock(page, 8000);
  const time = (time: number) => page.evaluate(value => { Reflect.get(window, 'movieAudioClock').time = value; }, time);
  const control = page.getByRole('button', { name: 'Control', exact: true });
  await control.click();
  await page.getByRole('button', { name: /^Test movie\b/i }).click();
  const movie = page.getByRole('dialog', { name: 'Test movie', exact: true });
  const pause = movie.getByRole('button', { name: 'Pause movie', exact: true });
  const resume = movie.getByRole('button', { name: 'Resume movie', exact: true });
  const position = page.locator('[aria-label="Audio waveform timeline position"]');
  const starts = async () => (await clock()).records.filter(record => !record.loop && record.samples[0] * record.gain === .5);
  await movie.getByRole('button', { name: 'Play with audio', exact: true }).click();
  await expect(pause).toBeEnabled();
  const main = (await clock()).records[0];
  expect(main.offset).toBe(0);
  await time(.31);
  await expect(position).toHaveAttribute('aria-valuenow', '4');
  expect(await starts()).toEqual([]);
  await time(1.01);
  await expect(position).toHaveAttribute('aria-valuenow', '3');
  await pause.click();
  await time(1.8);
  await expect(position).toHaveAttribute('aria-valuenow', '3');
  expect(await starts()).toEqual([]);
  await resume.click();
  await expect(pause).toBeEnabled();
  await time(1.90);
  await expect.poll(async () => (await starts()).length, { timeout: 4000 }).toBe(1);
  const [started] = await starts();
  expect(started).toMatchObject({ when: 1.9, rate: 8000 });
  expect(started.offset).toBeCloseTo(.01, 8);
  await movie.getByRole('button', { name: 'Close ×', exact: true }).click();
  await expect(control).toBeFocused();
  expect((await clock()).closed).toBe(1);
  return started;
}

export async function verifyMovieLoopEvent(page: Page) {
  const clock = await installMovieAudioClock(page, 8000);
  const setTime = (time: number) => page.evaluate(value => { Reflect.get(window, 'movieAudioClock').time = value; }, time);
  const control = page.getByRole('button', { name: 'Control', exact: true });
  await control.click();
  await page.getByRole('button', { name: /^Test movie\b/i }).click();
  const movie = page.getByRole('dialog', { name: 'Test movie', exact: true });
  const pause = movie.getByRole('button', { name: 'Pause movie', exact: true });
  const resume = movie.getByRole('button', { name: 'Resume movie', exact: true });
  const position = page.locator('[aria-label="Audio waveform timeline position"]');
  await expect(movie.getByRole('checkbox', { name: 'Loop movie with audio', exact: true })).toBeChecked();
  await movie.getByRole('button', { name: 'Play with audio', exact: true }).click();
  await expect(pause).toBeEnabled();
  const main = (await clock()).records[0];
  expect(main).toMatchObject({ loop: true, gain: 1, rate: 8000 });
  const first = .6 - main.offset + (main.offset > .6 ? .8 : 0);
  await setTime(Math.max(0, first - .1));
  await expect.poll(async () => (await clock()).records.length).toBe(2);
  const firstEvent = (await clock()).records[1];
  expect(firstEvent.when).toBeCloseTo(first, 10);
  expect(firstEvent).toMatchObject({ loop: false, offset: 0, gain: 1, rate: 8000 });
  expect(firstEvent.samples).toEqual(Array<number>(7617).fill(.25));
  await setTime(first + .62);
  await expect.poll(async () => (await clock()).records.length).toBe(3);
  const secondEvent = (await clock()).records[2];
  expect(secondEvent.when - firstEvent.when).toBeCloseTo(.8, 10);
  expect(secondEvent.samples).toEqual(firstEvent.samples);
  await setTime(first + .82);
  await expect(position).toHaveAttribute('aria-valuenow', '7');
  await pause.click();
  await expect(resume).toBeEnabled();
  await setTime(first + .92);
  await expect(position).toHaveAttribute('aria-valuenow', '7');
  expect((await clock()).records.map(record => record.stopped)).toEqual([true, false, false]);
  await resume.click();
  await expect(pause).toBeEnabled();
  const resumed = (await clock()).records[3];
  expect(resumed).toMatchObject({ loop: true });
  expect(resumed.offset).toBeCloseTo(.62, 10);
  await setTime(first + 1.5);
  await expect.poll(async () => (await clock()).records.length).toBe(5);
  expect((await clock()).records[4].when).toBeCloseTo(first + 1.7, 10);
  await movie.getByRole('button', { name: 'Close ×', exact: true }).click();
  await expect(control).toBeFocused();
  expect((await clock()).closed).toBe(1);
  expect((await clock()).records.every(record => record.stopped)).toBe(true);
  return { main, firstEvent, secondEvent };
}

export async function verifyMovieEventTail(page: Page, trackEnd = 6400) {
  const clock = await installMovieAudioClock(page, 8000);
  const control = page.getByRole('button', { name: 'Control', exact: true });
  await control.click();
  await page.getByRole('button', { name: /^Test movie\b/i }).click();
  const movie = page.getByRole('dialog', { name: 'Test movie', exact: true });
  const play = movie.getByRole('button', { name: 'Play with audio', exact: true });
  const pause = movie.getByRole('button', { name: 'Pause movie', exact: true });
  const stop = movie.getByRole('button', { name: 'Stop audio tail', exact: true });
  const resume = movie.getByRole('button', { name: 'Resume movie', exact: true });
  const position = page.locator('[aria-label="Audio waveform timeline position"]');
  const advance = (seconds: number) => page.evaluate(value => { Reflect.get(window, 'movieAudioClock').time += value; }, seconds);
  await movie.getByRole('checkbox', { name: 'Loop movie with audio', exact: true }).uncheck();
  for (const finish of ['natural', 'stop', 'close'] as const) {
    const firstSource = (await clock()).records.length;
    await play.click();
    await expect(pause).toBeEnabled();
    expect((await clock()).records.length).toBe(firstSource + 2);
    const [track, sound] = (await clock()).records.slice(firstSource);
    expect(track).toMatchObject({ loop: false, offset: 0, rate: 8000, gain: 2 });
    expect(sound).toMatchObject({ loop: false, offset: 0, rate: 8000, gain: 2 });
    expect(sound.when - track.when).toBeCloseTo(.6, 10);
    expect(track.samples).toHaveLength(6400);
    expect(sound.samples).toHaveLength(3217);
    expect(track.samples.every((sample, index) => sample * track.gain === (index >= 4800 && index < trackEnd ? .25 : 0))).toBe(true);
    expect(sound.samples.every(sample => sample * sound.gain === .5)).toBe(true);
    if (finish === 'natural') {
      await advance(.65);
      await expect(position).toHaveAttribute('aria-valuenow', '7');
      await pause.click();
      await expect(resume).toBeEnabled();
      await advance(.02);
      const paused = await clock();
      expect(paused.paused).toBe(0);
      expect(paused.records[firstSource].stopped).toBe(true);
      expect(paused.records[firstSource + 1].stopped).toBe(false);
      await expect(position).toHaveAttribute('aria-valuenow', '7');
      await resume.click();
      await expect(pause).toBeEnabled();
      const resumed = (await clock()).records.slice(firstSource);
      expect(resumed).toHaveLength(3);
      expect(resumed[2].offset).toBeCloseTo(.65, 10);
      expect(resumed[1].stopped).toBe(false);
      await advance(.17);
    } else await advance(.82);
    const before = (await clock()).closed;
    await expect(stop).toBeEnabled();
    await expect(position).toHaveAttribute('aria-valuenow', '8');
    expect((await clock()).closed).toBe(before);
    if (finish === 'natural') await advance(.19);
    else if (finish === 'stop') await stop.click();
    else await movie.getByRole('button', { name: 'Close ×', exact: true }).click();
    if (finish !== 'close') await expect(play).toBeEnabled();
    expect((await clock()).closed).toBe(before + 1);
    expect((await clock()).records.slice(firstSource).every(record => record.stopped)).toBe(true);
  }
  await expect(control).toBeFocused();
}

export async function verifyTestMovieAudio(page: Page, mode: 'standard' | 'high-rate' | 'one-pass') {
  const highRate = mode === 'high-rate', onePass = mode === 'one-pass';
  const clock = await installMovieAudioClock(page, highRate ? 48000 : 8000);
  const control = page.getByRole('button', { name: 'Control', exact: true });
  await control.click();
  await page.getByRole('button', { name: /^Test movie\b/i }).click();
  const movie = page.getByRole('dialog', { name: 'Test movie', exact: true });
  const repeat = movie.getByRole('checkbox', { name: 'Loop movie with audio', exact: true });
  const play = movie.getByRole('button', { name: 'Play with audio', exact: true });
  const pause = movie.getByRole('button', { name: 'Pause movie', exact: true });
  const resume = movie.getByRole('button', { name: 'Resume movie', exact: true });
  const position = page.locator('[aria-label="Audio waveform timeline position"]');
  await expect(play).toBeEnabled();
  expect((await clock()).records).toEqual([]);
  if (onePass) {
    await expect(repeat).toBeChecked();
    await repeat.uncheck();
  }
  await play.click();
  await expect(pause).toBeEnabled();
  const record = (await clock()).records[0];
  const rate = highRate ? 96000 : 8000;
  expect(record).toMatchObject({ loop: !onePass, rate });
  expect(record.samples).toHaveLength(rate * .8);
  expect(record.samples.every((sample, i) => sample ===
    (highRate && i === rate * .2 ? .0625 : i >= rate * .2 && i < rate * .6 ? .25 : 0))).toBe(true);
  const first = Math.round(record.offset * 10);
  if (onePass) expect(record.offset).toBe(0);
  await expect(position).toHaveAttribute('aria-valuenow', String(first + 1));
  await page.evaluate(() => { Reflect.get(window, 'movieAudioClock').time = .21; });
  await expect(position).toHaveAttribute('aria-valuenow', String((first + 2) % 8 + 1));
  await pause.click();
  await expect(resume).toBeEnabled();
  expect((await clock()).paused).toBe(1);
  await resume.click();
  await expect(pause).toBeEnabled();
  expect((await clock()).resumed).toBe(1);
  expect((await clock()).records).toHaveLength(1);
  if (onePass) {
    await expect(repeat).toBeDisabled();
    await page.evaluate(() => { Reflect.get(window, 'movieAudioClock').time = .799; });
    await expect(position).toHaveAttribute('aria-valuenow', '8');
    await expect(pause).toBeEnabled();
    await page.evaluate(() => { Reflect.get(window, 'movieAudioClock').time = .81; });
    await expect(play).toBeEnabled();
    await expect(repeat).toBeEnabled();
    await expect(position).toHaveAttribute('aria-valuenow', '8');
    expect(await clock()).toMatchObject({ stopped: 1, closed: 1 });
    await play.click();
    await expect(pause).toBeEnabled();
    await expect(position).toHaveAttribute('aria-valuenow', '1');
    expect((await clock()).records[1]).toEqual({ ...record, when: .81 });
  }
  await movie.getByRole('button', { name: 'Close ×', exact: true }).click();
  await expect(movie).toHaveCount(0);
  await expect.poll(async () => {
    const { stopped, closed } = await clock();
    return { stopped, closed };
  }).toEqual({ stopped: onePass ? 2 : 1, closed: onePass ? 2 : 1 });
  await expect(control).toBeFocused();
}
