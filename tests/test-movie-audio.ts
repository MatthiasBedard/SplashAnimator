import { expect, type Page } from '@playwright/test';
import { newProject } from '../packages/document/src';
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

export async function verifyTestMovieAudio(page: Page, highRate = false) {
  await page.evaluate(deviceRate => {
    const clock = { time: 0, records: [] as { samples: number[]; offset: number; loop: boolean; rate: number }[],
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
      createBuffer(channels: number, length: number, sampleRate: number) {
        return new AudioBuffer({ numberOfChannels: channels, length, sampleRate });
      }
      createBufferSource() {
        return {
          buffer: null as AudioBuffer | null, loop: false,
          connect() {}, disconnect() {}, stop() { clock.stopped++; },
          start(_when: number, offset: number) {
            clock.records.push({ samples: Array.from(this.buffer!.getChannelData(0)), offset, loop: this.loop,
              rate: this.buffer!.sampleRate });
          },
        };
      }
    } as unknown as typeof AudioContext;
  }, highRate ? 48000 : 8000);
  const control = page.getByRole('button', { name: 'Control', exact: true });
  await control.click();
  await page.getByRole('button', { name: /^Test movie\b/i }).click();
  const movie = page.getByRole('dialog', { name: 'Test movie', exact: true });
  const play = movie.getByRole('button', { name: 'Play with audio', exact: true });
  const pause = movie.getByRole('button', { name: 'Pause movie', exact: true });
  const resume = movie.getByRole('button', { name: 'Resume movie', exact: true });
  const clock = () => page.evaluate(() => Reflect.get(window, 'movieAudioClock') as {
    records: { samples: number[]; offset: number; loop: boolean; rate: number }[]; paused: number; resumed: number; stopped: number; closed: number;
  });
  const position = page.locator('[aria-label="Audio waveform timeline position"]');
  await expect(play).toBeEnabled();
  expect((await clock()).records).toEqual([]);
  await play.click();
  await expect(pause).toBeEnabled();
  const record = (await clock()).records[0];
  const rate = highRate ? 96000 : 8000;
  expect(record).toMatchObject({ loop: true, rate });
  expect(record.samples).toHaveLength(rate * .8);
  expect(record.samples.every((sample, i) => sample ===
    (highRate && i === rate * .2 ? .0625 : i >= rate * .2 && i < rate * .6 ? .25 : 0))).toBe(true);
  const first = Math.round(record.offset * 10);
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
  await movie.getByRole('button', { name: 'Close ×', exact: true }).click();
  await expect(movie).toHaveCount(0);
  await expect.poll(async () => {
    const { stopped, closed } = await clock();
    return { stopped, closed };
  }).toEqual({ stopped: 1, closed: 1 });
  await expect(control).toBeFocused();
}
