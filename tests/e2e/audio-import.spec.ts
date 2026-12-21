import { useSceneAudioWorkspace } from '../scene-audio-workspace';
import { openTimelineAudioMenu } from '../timeline-audio-menu';
import {audioTailFixture,removeArtworkTail,removeFramesBeforeAudio,shiftedAudioTailFixture} from '../audio-tail-removal';
import {audioClippingFixture,reduceDraftClipping,rejectClippedAudioExport} from '../audio-reduce-clipping';
import {dropAudioOnStage,dropFlacOnTimeline,expectAudioImportComplete,importAudioIntoLibraryFolder,openLibraryAudioBatch,dropLibraryAudioBatch,dropAudioBatch} from '../audio-file-drop';
import {duplicateAudioClipFromTimeline,moveAudioClipFromTimeline,moveAudioClipToPlayhead} from '../audio-clip-position';
import {audioFadeFixture,applyAudioFadePreset,trimAudioWaveform} from '../audio-fade-preset';
import {showAudioClipSection} from '../audio-clip-section';
import {dragCurveWithAnotherContact,dragCurveWithPen} from '../audio-envelope-pointer';
import {largeDistinctAudioFixture,stereoTimelineWaveformFixture,verifyStereoTimelineWaveform,timelineAudioStateFixture,timelineMixControlFixture,toggleTimelineClipMix,unavailableLayerAudioFixture,prepareRangeBeforeMissingAudio,prepareRangeWithManualWav,verifyPartialLayerWaveforms,verifyTimelineAudioState} from '../timeline-audio-state';
import {denseEnvelopeWaveformFixture,mixedRateEnvelopeWaveformFixture,repeatWaveformFixture,selectedHighRateOpusFixture,streamExportFixture,verifyStreamOpus,verifyStreamWav,verifyDenseEnvelopeWaveforms,verifyDenseEnvelopeWav,verifyRepeatWaveform} from '../timeline-audio-repeats';
import {prepareHalfRateAudio,verifyHighPrecisionWav,verifyPcm24Export,verifyPcm24Selection,verifyPcm8Export,verifyQuarterRateAudio} from '../audio-preview-rate';
import {test,expect,type Locator,type Page} from '@playwright/test';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {newLayer,newProject,setAudioClips,type Project} from '../../packages/document/src';
import {createDirectory,NodeDirectoryStore} from '../../packages/document/src/node-store';
import {loadProject,saveProject} from '../../packages/document/src/storage';
import {decodePcm16Wav} from '../../packages/audio/src/wav';
import { setLibraryLink } from '../../packages/document/src/library';
import {pcm32WavFixture,float32WavFixture,float64WavFixture,pcm8WavFixture,pcm16WavFixture,pcm24WavFixture,extensibleWavFixture,g711WavFixture,rifxWavFixture,rf64WavFixture,bw64WavFixture,surroundPcm16WavFixture} from '../wav-fixture';
import {auFixture} from '../au-fixture';
import {appleDoubleSoundDesignerFixture,macBinarySoundDesignerFixture,soundDesignerFixture,splitSoundDesignerFixture} from '../sound-designer-fixture';
import {withOggSerial} from '../ogg-link-fixture';
import {flacWithoutSampleTotal} from '../flac-fixture';
import {appleSurroundLayouts,g711AifcFixture,float32AifcFixture,float64AifcFixture,pcm32AiffFixture,pcmAifcFixture,pcm8AiffFixture,leftAlignedAiffFixture,pcm16AiffFixture,pcm24AiffFixture,taggedPcmAifcFixture,twosPcmAifcFixture,unsignedPcmAifcFixture,dpcmAifcFixture,withAiffChannelTag,blockAlignedAiffFixture,adp4AifcFixture} from '../aiff-fixture';
import {applyChannelPreset,stereoChannelPresetFixture,timelinePanFixture,verifyTimelinePanPlayback} from '../timeline-pan-playback';
import { openExportSettings, prepareSelectedAudioExport, previousHtmlPlayer } from './export-settings';
import { readWebDownload } from './web-export-files';
import { highRateClipAuditionFixture, playHighRateClipAudition, prepareHighRateClipAudition, timelineClipAuditionFixture, verifyTimelineClipAudition } from '../timeline-clip-audition';
import { audioAssetStopFixture, audioClipStopFixture, savedAudioStopFixture, stopClipDuringRepeat, stopSoundAcrossLayers, verifyStoppedWaveform } from '../audio-clip-stop';
import { enableTimelineStarts, timelineStartFixture } from '../audio-timeline-start';
import { findLibrarySoundUses, librarySoundUsesFixture, libraryAudioPlacementFixture, placeLibraryAudioAtCell, placeLibraryAudioSelection, verifyLibraryAudioMix } from '../library-audio-placement';
import { installMovieAudioClock, holdInitialWaveformRead, testMovieAudioFixture, testMovieAuthoredStopFixture, testMovieEventFixture, testMovieStartFixture, verifyMovieAuthoredStop, verifyMovieDynamicStart, verifyMovieEventTail, verifyMovieLoopEvent, verifyTestMovieAudio, verifyTestMovieDuringWaveformRead } from '../test-movie-audio';

test.beforeEach(async ({ context }) => { await useSceneAudioWorkspace(context); });

test('layer visibility mutes keyframe audio in timeline playback and Test Movie', async ({ page }) => {
  const { project, bytes } = testMovieAudioFixture();
  const hidden = newLayer('Effects');
  hidden.visible = false;
  project.layers.push(hidden);
  const tone = { ...project.audioClips![0], startFrame: 0 };
  setAudioClips(project, [
    { ...tone, layerId: project.layers[0].id, gain: .25 },
    { ...tone, id: 'effect', layerId: hidden.id, startMode: 'event', gain: 1 },
  ]);
  const folder = 'C:/SplashTests/LayerVisibility.spl';
  await page.addInitScript(({ project, folder, bytes }) => {
    if (window !== window.top) return;
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder, manifest: null }));
    Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
      invoke: async (command: string, args?: unknown) => {
        if (command === 'project_audio_read') return Uint8Array.from(bytes).buffer;
        if (command === 'project_operation') return (args as { request: { op: string } }).request.op === 'select' ? folder : false;
        return null;
      } });
  }, { project, folder, bytes: [...bytes] });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const clock = await installMovieAudioClock(page, 8000);
  const levels = async () => (await clock()).records.map(record => record.samples[0]);
  const play = page.getByRole('button', { name: 'Play animation', exact: true });
  const stop = page.getByRole('button', { name: 'Stop playback', exact: true });
  await play.click();
  await expect.poll(levels).toEqual([.125]);
  await stop.click();
  await page.getByRole('button', { name: 'Control', exact: true }).click();
  await page.getByRole('button', { name: /^Test movie\b/i }).click();
  const movie = page.getByRole('dialog', { name: 'Test movie', exact: true });
  await movie.getByRole('button', { name: 'Play with audio', exact: true }).click();
  await expect(movie.getByRole('button', { name: 'Pause movie', exact: true })).toBeEnabled();
  expect(await levels()).toEqual([.125, .125]);
  await movie.getByRole('button', { name: 'Close ×', exact: true }).click();
  await page.getByRole('button', { name: 'Toggle visibility Effects', exact: true }).click();
  await play.click();
  // Once visible, the Event has its own voice. The output gain restores headroom for both voices.
  await expect.poll(async () => (await clock()).records.slice(2).map(record => record.samples[0] * record.gain))
    .toEqual([.125, .5]);
  await stop.click();
});

test('Test Movie starts while the initial waveform read is in progress', async ({ page }) => {
  const { project, bytes } = testMovieAudioFixture();
  const folder = 'C:/SplashTests/AudioTransfer.spl';
  await page.addInitScript(({ project, folder, bytes }) => {
    if (window !== window.top) return;
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder, manifest: null }));
    Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
      invoke: async (command: string, args?: unknown) => {
        if (command === 'project_audio_read') return Uint8Array.from(bytes).buffer;
        if (command === 'project_operation') return (args as { request: { op: string } }).request.op === 'select' ? folder : false;
        return null;
      } });
  }, { project, folder, bytes: [...bytes] });
  await page.goto('/');
  await holdInitialWaveformRead(page);
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await verifyTestMovieDuringWaveformRead(page);
  expect(await recovery(page)).toEqual(project);
});

test('Test Movie applies authored Stop when the paused playhead reaches its frame', async ({ page }) => {
  const { project, bytes } = testMovieAuthoredStopFixture();
  const folder = 'C:/SplashTests/AuthoredEventStop.spl';
  await page.addInitScript(({ project, folder, bytes }) => {
    if (window !== window.top) return;
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder, manifest: null }));
    Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
      invoke: async (command: string, args?: unknown) => {
        if (command === 'project_audio_read') return Uint8Array.from(bytes).buffer;
        if (command === 'project_operation') return (args as { request: { op: string } }).request.op === 'select' ? folder : false;
        return null;
      } });
  }, { project, folder, bytes: [...bytes] });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await verifyMovieAuthoredStop(page);
  expect(await recovery(page)).toEqual(project);
});

test('looping Test Movie starts a quiet asset after an Event finishes during Pause', async ({ page }) => {
  const { project, bytes } = testMovieStartFixture();
  const folder = 'C:/SplashTests/DynamicStart.spl';
  await page.addInitScript(({ project, folder, bytes }) => {
    if (window !== window.top) return;
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder, manifest: null }));
    Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
      invoke: async (command: string, args?: unknown) => {
        if (command === 'project_audio_read') return Uint8Array.from(bytes).buffer;
        if (command === 'project_operation') return (args as { request: { op: string } }).request.op === 'select' ? folder : false;
        return null;
      } });
  }, { project, folder, bytes: [...bytes] });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const started = await verifyMovieDynamicStart(page);
  const rendered = await page.evaluate(async sound => {
    const context = new OfflineAudioContext(1, 18800, sound.rate);
    const buffer = context.createBuffer(1, sound.samples.length, sound.rate);
    buffer.copyToChannel(Float32Array.from(sound.samples), 0);
    const source = context.createBufferSource(), gain = context.createGain();
    source.buffer = buffer;
    gain.gain.value = sound.gain;
    source.connect(gain);gain.connect(context.destination);
    source.start(sound.when, sound.offset);
    const samples = (await context.startRendering()).getChannelData(0);
    return [15199, 15200, 18319, 18320].map(index => samples[index]);
  }, started);
  expect(rendered).toEqual([0, .5, .5, 0]);
  expect(await recovery(page)).toEqual(project);
});

test('looping Test Movie retriggers a still-playing Event sound', async ({ page }) => {
  const { project, event, bytes } = testMovieEventFixture(undefined, true);
  setAudioClips(project, [...project.audioClips!, event]);
  const folder = 'C:/SplashTests/LoopedEvent.spl';
  await page.addInitScript(({ project, folder, bytes }) => {
    if (window !== window.top) return;
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder, manifest: null }));
    Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
      invoke: async (command: string, args?: unknown) => {
        if (command === 'project_audio_read') return Uint8Array.from(bytes).buffer;
        if (command === 'project_operation') return (args as { request: { op: string } }).request.op === 'select' ? folder : false;
        return null;
      } });
  }, { project, folder, bytes: [...bytes] });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const capture = await verifyMovieLoopEvent(page);
  const levels = await page.evaluate(async ({ main, firstEvent, secondEvent }) => {
    const context = new OfflineAudioContext(1, Math.ceil((secondEvent.when + .25) * 8000), 8000);
    for (const record of [main, firstEvent, secondEvent]) {
      const source = context.createBufferSource();
      source.buffer = context.createBuffer(1, record.samples.length, record.rate);
      source.buffer.getChannelData(0).set(record.samples);
      source.loop = record.loop;
      source.connect(context.destination);
      source.start(record.when, record.offset);
    }
    const result = (await context.startRendering()).getChannelData(0);
    return [.05, .25, .82, .97].map(offset => result[Math.round((firstEvent.when + offset) * 8000)]);
  }, capture);
  expect(levels).toEqual([.5, .25, .75, .5]);
  expect(await recovery(page)).toEqual(project);
});

const speakerPixel = [222, 237, 255, 255];

function audioMarkerPixel(page: Page, frame: number, row: number) {
  return page.getByLabel('Timeline frames', { exact: true }).evaluate((canvas: HTMLCanvasElement, { frame, row }) => {
    const x = Math.floor((frame * 18 + 4) * canvas.width / canvas.clientWidth);
    const y = Math.floor((31 + row * 28) * canvas.height / canvas.clientHeight);
    return Array.from(canvas.getContext('2d')!.getImageData(x, y, 1, 1).data);
  }, { frame, row });
}

test('Stream synchronization follows the next authored keyframe in the waveform and exports', async ({ page }, testInfo) => {
  const license = process.env.SPLASH_TEST_LICENSE;
  test.skip(!license, 'Run with the isolated licensing fixture.');
  const project = newProject(), folder = 'C:/SplashTests/StreamSync.spl';
  project.duration = 12;
  project.fps = 20;
  project.layers[0].keys = [0, 1, 5].map(frame => ({ frame, shapes: [] }));
  project.assets = [{ id: 'tone', path: 'assets/audio/tone.wav', audio: {
    name: 'Tone', format: 'pcm16-wav', sampleRate: 48000, channels: 1, frames: 26400,
  } }];
  project.audioClips = [{ id: 'cue', assetId: 'tone', layerId: project.layers[0].id, startFrame: 1, offsetSamples: 0, gain: 1 }];
  const bytes = [...pcm16WavFixture([Array<number>(26400).fill(8192)], 48000)];
  await page.addInitScript(({ project, folder, bytes, license }) => {
    if (window !== window.top) return;
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder, manifest: null }));
    Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
      invoke: async (command: string, args?: unknown) => {
        if (command === 'read_license') return license;
        if (command === 'project_audio_read') return Uint8Array.from(bytes).buffer;
        if (command === 'project_operation') return (args as { request: { op: string } }).request.op === 'select' ? folder : false;
        return null;
      },
    });
  }, { project, folder, bytes, license });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const timeline = page.getByLabel('Timeline frames', { exact: true });
  await expect(timeline).toHaveAccessibleDescription(/Frame 1 of 12/);
  await timeline.click({ position: { x: 26, y: 40 } });
  const sync = page.getByLabel('Sound sync for Tone', { exact: true });
  await sync.selectOption('stream');
  await expect.poll(async () => (await recovery(page) as Project).audioClips?.[0].startMode).toBe('stream');
  const wave = page.locator('[data-waveform-samples]');
  const lastColumn = async () => {
    const path = await wave.getAttribute('d');
    const columns = [...(path ?? '').matchAll(/M([\d.]+),/g)].map(match => Number(match[1]));
    return columns.at(-1);
  };
  await expect.poll(lastColumn).toBe(89.5);
  await timeline.click({ position: { x: 3 * 18 + 8, y: 40 } });
  await timeline.press('F7');
  await expect.poll(lastColumn).toBe(53.5);
  await timeline.press('Control+z');
  await expect.poll(lastColumn).toBe(89.5);
  await timeline.press('Control+Shift+z');
  await expect.poll(lastColumn).toBe(53.5);

  await page.getByRole('button', { name: 'Control', exact: true }).click();
  await page.getByRole('button', { name: 'Preview saved audio...', exact: true }).click();
  const preview = page.getByRole('dialog', { name: 'Preview audio', exact: true });
  await preview.getByLabel('Use project folder WAV files').check();
  await preview.getByRole('button', { name: 'Prepare audio', exact: true }).click();
  await expect(preview.getByText(/Audio prepared./)).toBeVisible();
  const [download] = await Promise.all([
    page.waitForEvent('download'), preview.getByRole('button', { name: 'Download prepared WAV', exact: true }).click(),
  ]);
  const saved = await readFile((await download.path())!);
  await writeFile(testInfo.outputPath('stream-sync.wav'), saved);
  const wav = decodePcm16Wav(saved);
  expect(wav.sampleRate).toBe(48000);
  expect(Array.from(wav.channels[0])).toEqual([
    ...Array(2400).fill(0), ...Array(4800).fill(.25), ...Array(21600).fill(0),
  ]);

  await preview.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await timeline.click({ position: { x: 3 * 18 + 8, y: 40 } });
  await page.getByRole('button', { name: 'Control', exact: true }).click();
  await page.getByRole('button', { name: 'Edit audio clips...', exact: true }).click();
  const clips = page.getByRole('dialog', { name: 'Edit audio clips', exact: true });
  await showAudioClipSection(page,'Trim & fades');
  await clips.getByRole('button', { name: 'Split clip 1 at frame 4', exact: true }).click();
  await expect(clips.getByText(/Choose a frame inside the clip/)).toBeVisible();
  await clips.getByRole('button', { name: 'Close dialog', exact: true }).click();
  const beforeCut = await recovery(page) as Project;
  const waveformSeek = page.getByRole('slider', { name: 'Audio waveform timeline position', exact: true });
  const split = page.getByRole('menuitem', { name: 'Split audio', exact: true });
  await openTimelineAudioMenu(waveformSeek, { x: 3 * 18 + 8, y: 16 });
  await expect(page.getByRole('menu', { name: 'Editing actions', exact: true })).toBeVisible();
  await expect(split).toHaveCount(0);
  await page.keyboard.press('Escape');
  await openTimelineAudioMenu(waveformSeek, { x: 2 * 18 + 8, y: 16 });
  await expect(split).toBeEnabled();
  await split.click();
  const edited = await recovery(page) as Project;
  const [head, continuation] = edited.audioClips!;
  expect(head).toMatchObject({ startMode: 'stream', startFrame: 1, playbackWindowFrames: 1 });
  expect(continuation).toMatchObject({ startMode: 'stream', startFrame: 2, offsetSamples: 0, playbackOffsetFrames: 1 });
  expect(continuation.playbackFrames).toBeUndefined();
  await timeline.press('Control+z');
  await expect.poll(() => recovery(page)).toEqual(beforeCut);
  await timeline.press('Control+Shift+z');
  await expect.poll(() => recovery(page)).toEqual(edited);
  const web = await page.context().newPage();
  await web.addInitScript(({ project, license }) => {
    if (window !== window.top || !license) return;
    localStorage.setItem('splash-license-v1', license);
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
  }, { project: edited, license });
  await web.goto('/');
  await web.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const settings = await openExportSettings(web);
  await settings.getByLabel('Export format').selectOption('html');
  await previousHtmlPlayer(web);
  await settings.getByLabel('HTML audio format', { exact: true }).selectOption('wav');
  await settings.getByLabel('WAV for assets/audio/tone.wav', { exact: true }).setInputFiles({
    name: 'tone.wav', mimeType: 'audio/wav', buffer: Buffer.from(bytes),
  });
  const [webDownload] = await Promise.all([
    web.waitForEvent('download'), settings.getByRole('button', { name: 'Export HTML animation…', exact: true }).click(),
  ]);
  const files = await readWebDownload(webDownload);
  expect(files.get('assets/audio/soundtrack.wav')).toEqual(saved);
});

test('Stream outside its layer stays silent and returns when the layer is extended', async ({ page }, testInfo) => {
  const license = process.env.SPLASH_TEST_LICENSE;
  test.skip(!license, 'Run with the isolated licensing fixture.');
  const project = newProject(), folder = 'C:/SplashTests/StreamLayerEnd.spl';
  Object.assign(project, { schemaVersion: 82, duration: 8, fps: 20 });
  const layer = project.layers[0];
  layer.keys.push({ frame: 2, shapes: [], endOfLayer: true });
  project.assets = [{ id: 'tone', path: 'assets/audio/tone.wav', audio: {
    name: 'Tone', format: 'pcm16-wav', sampleRate: 8000, channels: 1, frames: 1600,
  } }];
  project.audioClips = [{ id: 'cue', assetId: 'tone', layerId: layer.id, startFrame: 3, offsetSamples: 0, gain: 1 }];
  const bytes = [...pcm16WavFixture([Array<number>(1600).fill(8192)], 8000)];
  await page.addInitScript(({ project, folder, bytes, license }) => {
    if (window !== window.top) return;
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder, manifest: null }));
    Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
      invoke: async (command: string, args?: unknown) => {
        if (command === 'read_license') return license;
        if (command === 'project_audio_read') return Uint8Array.from(bytes).buffer;
        if (command === 'project_operation') return (args as { request: { op: string } }).request.op === 'select' ? folder : false;
        return null;
      },
    });
  }, { project, folder, bytes, license });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const waveform = page.locator('[data-waveform-samples]');
  await expect(waveform).toHaveAttribute('d', /^M/);
  const control = page.getByRole('button', { name: 'Control', exact: true });
  await control.click();
  await page.getByRole('button', { name: 'Edit audio clips...', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Edit audio clips', exact: true });
  await editor.getByLabel('Clip 1 sync mode', { exact: true }).selectOption('stream');
  await editor.getByRole('button', { name: 'Apply audio clips', exact: true }).click();
  await editor.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await expect(waveform).toHaveAttribute('d', '');
  const shortened = await recovery(page) as Project;
  expect(shortened.audioClips).toEqual([{ ...project.audioClips[0], startMode: 'stream' }]);
  const saveMix = async (name: string) => {
    await control.click();
    await page.getByRole('button', { name: 'Preview saved audio...', exact: true }).click();
    const preview = page.getByRole('dialog', { name: 'Preview audio', exact: true });
    await preview.getByLabel('Use project folder WAV files').check();
    await preview.getByRole('button', { name: 'Prepare audio', exact: true }).click();
    await expect(preview.getByText(/Audio prepared./)).toBeVisible();
    const [download] = await Promise.all([
      page.waitForEvent('download'), preview.getByRole('button', { name: 'Download prepared WAV', exact: true }).click(),
    ]);
    const wav = await readFile((await download.path())!);
    await writeFile(testInfo.outputPath(name), wav);
    await preview.getByRole('button', { name: 'Close dialog', exact: true }).click();
    return decodePcm16Wav(wav);
  };
  const silent = await saveMix('stream-outside-layer.wav');
  expect(silent.sampleRate).toBe(8000);
  expect(silent.channels).toEqual([new Float32Array(3200)]);
  const timeline = page.getByLabel('Timeline frames', { exact: true });
  await timeline.click({ position: { x: 3 * 18 + 8, y: 40 } });
  await timeline.press('F5');
  await expect.poll(async () => (await recovery(page) as Project).layers[0].keys.at(-1)?.frame).toBe(4);
  await expect(waveform).toHaveAttribute('d', /^M54\.5/);
  expect((await saveMix('stream-extended-layer.wav')).channels).toEqual([new Float32Array(3200).fill(.25, 1200, 1600)]);
  expect((await recovery(page) as Project).audioClips).toEqual(shortened.audioClips);
  await timeline.press('Control+z');
  await expect.poll(() => recovery(page)).toEqual(shortened);
  await expect(waveform).toHaveAttribute('d', '');
});

for (const wrapper of ['AppleSingle v1', 'AppleSingle v2', 'MacBinary I', 'MacBinary III', 'AppleDouble', 'AppleDouble drop', 'transferred AppleDouble', 'swapped AppleDouble', 'raw resource'] as const)
test(`imports Sound Designer II with both ${wrapper} forks onto the timeline`, async ({ page }, testInfo) => {
  const license = process.env.SPLASH_TEST_LICENSE;
  test.skip(!license, 'Run with the isolated licensing fixture.');
  const project = newProject(), folder = 'C:/SplashTests/LegacySound.spl';
  await page.addInitScript(({ project, folder, license }) => {
    if (window !== window.top) return;
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder, manifest: null }));
    const stored = new Map<string, Uint8Array>();
    Reflect.set(window, 'legacySoundAssets', stored);
    Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
      invoke: async (command: string, args?: unknown) => {
        if (command === 'read_license') return license;
        if (command === 'project_operation') return (args as { request: { op: string } }).request.op === 'select' ? folder : false;
        if (command === 'project_audio_write') {
          const payload = args as ArrayBuffer, length = new DataView(payload).getUint32(0, true);
          const { path } = JSON.parse(new TextDecoder().decode(new Uint8Array(payload, 4, length)));
          stored.set(path, new Uint8Array(payload.slice(4 + length)));
        }
        if (command === 'project_audio_read') {
          const { path } = (args as { owner: { path: string } }).owner;
          return stored.get(path)?.slice().buffer;
        }
        return null;
      },
    });
  }, { project, folder, license });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await page.getByRole('button', { name: 'Control', exact: true }).click();
  await page.getByRole('button', { name: 'Import audio...', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Import audio', exact: true });
  const input = dialog.getByLabel('Audio file'), submit = dialog.getByRole('button', { name: 'Import audio asset', exact: true });
  const macBinary = wrapper === 'MacBinary I' || wrapper === 'MacBinary III';
  const extension = macBinary ? '.SD2.BIN' : '.SD2';
  await expect(input).toHaveAttribute('accept', new RegExp(extension.toLowerCase().replaceAll('.', '\\.')));
  await dialog.getByLabel('Place on timeline at frame 1', { exact: true }).check();
  const levels = [[-16384, -2048, 8192, 30000], [16000, 4096, 0, -30000]];
  const swapped = wrapper === 'swapped AppleDouble';
  const source = soundDesignerFixture(levels.map(channel =>
    Array.from({ length: 2400 }, (_, frame) => channel[frame % channel.length] * 256)),
  24, 48000, wrapper === 'AppleSingle v1' ? 1 : 2, swapped ? 'swapped' : 'standard');
  const dataStart = new DataView(source.buffer).getUint32(42);
  await input.setInputFiles({ name: 'MissingFork.SD2', mimeType: 'application/octet-stream', buffer: Buffer.from(source.subarray(dataStart)) });
  await submit.click();
  await expect(dialog.getByRole('alert')).toContainText('both Macintosh forks');
  expect((await recovery(page) as Project).assets).toEqual([]);
  expect(await page.evaluate(() => Reflect.get(window, 'legacySoundAssets').size)).toBe(0);
  const wrapped = macBinary
    ? macBinarySoundDesignerFixture(source, wrapper === 'MacBinary I' ? 0 : 130, wrapper === 'MacBinary III')
    : source;
  const name = (wrapper === 'transferred AppleDouble' ? 'Café' : 'Legacy') + extension;
  if (wrapper === 'MacBinary III') {
    const corrupt = wrapped.slice();
    corrupt[124] ^= 1;
    await input.setInputFiles({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(corrupt) });
    await submit.click();
    await expect(dialog.getByRole('alert')).toContainText('checksum');
    expect(await page.evaluate(() => Reflect.get(window, 'legacySoundAssets').size)).toBe(0);
  } else if (wrapper === 'MacBinary I') {
    const header = new DataView(wrapped.buffer);
    const resourceEnd = 128 + Math.ceil(header.getUint32(83) / 128) * 128 + header.getUint32(87);
    await input.setInputFiles({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(wrapped.subarray(0, resourceEnd - 1)) });
    await submit.click();
    await expect(dialog.getByRole('alert')).toContainText('MacBinary fork or comment bounds');
    expect(await page.evaluate(() => Reflect.get(window, 'legacySoundAssets').size)).toBe(0);
  } else if (wrapper === 'AppleSingle v1') {
    await input.setInputFiles({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(wrapped.subarray(0, -1)) });
    await submit.click();
    await expect(dialog.getByRole('alert')).toContainText('AppleSingle entry bounds');
    expect(await page.evaluate(() => Reflect.get(window, 'legacySoundAssets').size)).toBe(0);
  }
  const dropPair = wrapper === 'AppleDouble drop' || wrapper === 'transferred AppleDouble';
  const appleDouble = wrapper === 'AppleDouble' || dropPair || swapped;
  const split = appleDouble || wrapper === 'raw resource';
  if (split) {
    const { data, resource: fork } = splitSoundDesignerFixture(source);
    const companion = appleDouble ? appleDoubleSoundDesignerFixture(source).companion : fork;
    const companionName = wrapper === 'transferred AppleDouble' ? '._cafe\u0301.sd2' : appleDouble ? '._' + name : 'Legacy.rsrc';
    const file = (filename: string, bytes: Uint8Array) =>
      ({ name: filename, mimeType: 'application/octet-stream', buffer: Buffer.from(bytes) });
    const resource = dialog.getByLabel('Resource fork companion (optional)', { exact: true });
    const selectCompanion = (bytes: Uint8Array) => resource.setInputFiles(file(companionName, bytes));
    if (dropPair) {
      await input.setInputFiles([file(companionName, companion.subarray(0, -1)), file(name, data)]);
      await expect(resource).toHaveCount(0);
      await expect(dialog.getByRole('checkbox', { name: 'Place each sound on a separate layer' })).toHaveCount(0);
    } else {
      await input.setInputFiles(file(name, data));
      await selectCompanion(companion.subarray(0, -1));
    }
    await submit.click();
    await expect(dialog.getByRole('alert')).toContainText(appleDouble ? 'AppleDouble entry bounds' : 'resource map');
    expect(await page.evaluate(() => Reflect.get(window, 'legacySoundAssets').size)).toBe(0);
    expect((await recovery(page) as Project).assets).toEqual([]);
    if (dropPair) {
      await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
      await page.getByLabel('Timeline frames', { exact: true }).evaluate((element, files) => {
        const transfer = new DataTransfer();
        for (const { name, bytes } of files) transfer.items.add(new File([Uint8Array.from(bytes)], name));
        const box = element.getBoundingClientRect();
        element.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer,
          clientX: box.x + 9, clientY: box.y + 37 }));
      }, [{ name: companionName, bytes: [...companion] }, { name, bytes: [...data] }]);
      await expect(dialog.getByText(`Selected: ${name}`, { exact: true })).toBeVisible();
      await expect(dialog.getByLabel('Place on timeline at frame 1', { exact: true })).toBeChecked();
    } else await selectCompanion(companion);
    await writeFile(testInfo.outputPath('sd2-data.bin'), data);
    await writeFile(testInfo.outputPath(appleDouble ? 'sd2-resource.ad' : 'sd2-resource.rsrc'), companion);
  } else await input.setInputFiles({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(wrapped) });
  await submit.click();
  await expectAudioImportComplete(page);
  const authored = await recovery(page) as Project, [asset] = authored.assets;
  expect(asset.audio).toEqual({ name, format: 'pcm16-wav', sampleRate: 48000, channels: 2, frames: 2400 });
  expect(authored.audioClips?.[0]).toMatchObject({ assetId: asset.id, layerId: project.layers[0].id, startFrame: 0 });
  const wav = Uint8Array.from(await page.evaluate(path => Array.from(Reflect.get(window, 'legacySoundAssets').get(path) as Uint8Array), asset.path));
  expect(decodePcm16Wav(wav).channels.map(channel => Array.from(channel, value => value * 32768))).toEqual(
    levels.map(channel => Array.from({ length: 2400 }, (_, frame) => channel[frame % channel.length])),
  );
  if (!split)
    await writeFile(testInfo.outputPath(macBinary ? 'sd2-source.bin' : 'sd2-source.as'), wrapped);
  await writeFile(testInfo.outputPath('sd2-import.wav'), wav);
  await expect(page.locator('[data-waveform-state]')).toHaveAttribute('data-waveform-state', 'ready');
  await page.getByLabel('Timeline frames', { exact: true }).press('Control+z');
  await expect.poll(async () => (await recovery(page) as Project).assets.length).toBe(0);
  await page.getByLabel('Timeline frames', { exact: true }).press('Control+Shift+z');
  await expect.poll(() => recovery(page)).toEqual(authored);
});

test('edits independent left and right volume curves and exports the authored stereo mix', async ({ page }, testInfo) => {
  const license = process.env.SPLASH_TEST_LICENSE;
  test.skip(!license, 'Run with the isolated licensing fixture.');
  const project = newProject(), folder = 'C:/SplashTests/ChannelCurves.spl';
  project.fps = 100;
  project.duration = 2;
  project.assets = [{ id: 'tone', path: 'assets/audio/tone.wav', audio: {
    name: 'Tone', format: 'pcm16-wav', sampleRate: 8000, channels: 1, frames: 120,
  } }];
  setAudioClips(project, [{ id: 'cue', assetId: 'tone', layerId: project.layers[0].id, startFrame: 0,
    offsetSamples: 20, endSamples: 100, gain: 1, repeatCount: 2 }]);
  const bytes = [...pcm16WavFixture([Array<number>(120).fill(16384)])];
  await page.addInitScript(({ project, folder, bytes, license }) => {
    if (window !== window.top) return;
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder, manifest: null }));
    Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
      invoke: async (command: string, args?: unknown) => {
        if (command === 'read_license') return license;
        if (command === 'project_audio_read') return Uint8Array.from(bytes).buffer;
        if (command === 'project_operation') return (args as { request: { op: string } }).request.op === 'select' ? folder : false;
        return null;
      },
    });
  }, { project, folder, bytes, license });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await page.getByRole('button', { name: 'Control', exact: true }).click();
  await page.getByRole('button', { name: 'Edit audio clips...', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Edit audio clips', exact: true });
  await showAudioClipSection(page,'Mix & curves');
  await editor.getByText('Left and right volume curves', { exact: true }).click();
  for (const [side, first, last] of [['left', '0', '100'], ['right', '100', '50']] as const) {
    const add = editor.getByRole('button', { name: `Add clip 1 ${side} volume point`, exact: true });
    await add.click();
    await editor.getByLabel(`Clip 1 ${side} volume point 1 (%)`, { exact: true }).fill(first);
    await add.click();
    await editor.getByLabel(`Clip 1 ${side} volume point 2 sample`, { exact: true }).fill('79');
    await editor.getByLabel(`Clip 1 ${side} volume point 2 (%)`, { exact: true }).fill(last);
  }
  await editor.getByRole('button', { name: /Clip 1 right volume envelope point 2 graph handle/ }).press('ArrowDown');
  await expect(editor.getByLabel('Clip 1 right volume point 2 (%)', { exact: true })).toHaveValue('49');
  await editor.getByRole('button', { name: /Clip 1 right volume envelope point 2 graph handle/ }).press('ArrowUp');
  await editor.getByRole('button', { name: 'Add clip 1 left volume point', exact: true }).click();
  await expect(editor.getByLabel('Clip 1 left volume point 2 sample', { exact: true })).toHaveValue('39');
  await expect(editor.getByLabel('Clip 1 left volume point 3 sample', { exact: true })).toHaveValue('79');
  await expect(editor.getByLabel('Clip 1 right volume point 3 sample', { exact: true })).toHaveCount(0);
  const leftGraph = editor.getByRole('group', { name: 'Clip 1 left volume envelope graph', exact: true });
  const middle = leftGraph.getByRole('button', { name: /point 2 graph handle/ });
  await middle.scrollIntoViewIfNeeded();
  const handle = (await middle.boundingBox())!, leftPlot = (await leftGraph.locator('.plot').boundingBox())!;
  // Grab off-center. Moving vertically keeps the sample, and returning to the original
  // height while retiming restores the exact interpolated gain.
  const grabX = handle.x + handle.width / 2 + 5, grabY = handle.y + handle.height / 2 + 5;
  await page.mouse.move(grabX, grabY);
  await page.mouse.down();
  await page.mouse.move(grabX, grabY - leftPlot.height / 8);
  await expect(editor.getByLabel('Clip 1 left volume point 2 sample', { exact: true })).toHaveValue('39');
  await expect(editor.getByLabel('Clip 1 left volume point 2 (%)', { exact: true })).toHaveValue('62');
  await page.mouse.move(grabX + 6 * leftPlot.width / 79, grabY, { steps: 4 });
  await page.mouse.up();
  await expect(editor.getByLabel('Clip 1 left volume point 2 sample', { exact: true })).toHaveValue('45');
  expect(Number(await editor.getByLabel('Clip 1 left volume point 2 (%)', { exact: true }).inputValue())).toBe(39 / 79 * 100);
  const rightGraph = editor.getByRole('group', { name: 'Clip 1 right volume envelope graph', exact: true });
  const plot = rightGraph.locator('.plot');
  const plotBox = (await plot.boundingBox())!;
  await plot.click({ position: { x: plotBox.width * 40 / 79, y: plotBox.height * 20 / 79 } });
  await expect(editor.getByLabel('Clip 1 right volume point 2 sample', { exact: true })).toHaveValue('40');
  await expect(rightGraph.getByRole('button', { name: /point 2 graph handle/ })).toBeFocused();
  await dragCurveWithAnotherContact(page, rightGraph, 85);
  await dragCurveWithPen(page, rightGraph, 65);
  await editor.getByRole('button', { name: 'Apply audio clips', exact: true }).click();
  // One schema version since the project format cleanup.
  await expect.poll(async () => (await recovery(page) as Project).schemaVersion).toBe(82);
  const saved = await recovery(page) as Project;
  expect(saved.audioClips?.[0]).toEqual({ ...project.audioClips![0],
    leftVolumeEnvelope: [{ sample: 0, gain: 0 }, { sample: 45, gain: 39 / 79 }, { sample: 79, gain: 1 }],
    rightVolumeEnvelope: [{ sample: 0, gain: 1 }, { sample: 40, gain: .65 }, { sample: 79, gain: .5 }],
  });
  await editor.getByRole('button', { name: 'Close dialog', exact: true }).click();
  const timeline = page.getByLabel('Timeline frames', { exact: true });
  await timeline.press('Control+z');
  await expect.poll(() => recovery(page)).toEqual(project);
  await timeline.press('Control+Shift+z');
  await expect.poll(() => recovery(page)).toEqual(saved);
  await page.getByRole('button', { name: 'Control', exact: true }).click();
  await page.getByRole('button', { name: 'Preview saved audio...', exact: true }).click();
  const preview = page.getByRole('dialog', { name: 'Preview audio', exact: true });
  await preview.getByLabel('Audio output sample rate').selectOption('8000');
  await preview.getByLabel('Use project folder WAV files').check();
  await preview.getByRole('button', { name: 'Prepare audio', exact: true }).click();
  await expect(preview.getByText(/Audio prepared./)).toBeVisible();
  const [download] = await Promise.all([
    page.waitForEvent('download'), preview.getByRole('button', { name: 'Download prepared WAV', exact: true }).click(),
  ]);
  const wav = await readFile((await download.path())!);
  await writeFile(testInfo.outputPath('channel-curves.wav'), wav);
  const decoded = decodePcm16Wav(wav);
  expect(decoded.channels).toHaveLength(2);
  expect(decoded.frames).toBe(160);
  for (let index = 0; index < 160; index++) {
    const sourceSample = index % 80;
    const middleGain = 39 / 79;
    const leftLevel = sourceSample <= 45 ? middleGain * sourceSample / 45 : middleGain + (1 - middleGain) * (sourceSample - 45) / 34;
    expect(Math.abs(decoded.channels[0][index] * 32768 - leftLevel * 16384)).toBeLessThanOrEqual(1);
    const rightLevel = sourceSample <= 40 ? 1 - .35 * sourceSample / 40 : .65 - .15 * (sourceSample - 40) / 39;
    expect(Math.abs(decoded.channels[1][index] * 32768 - rightLevel * 16384)).toBeLessThanOrEqual(1);
  }
});

for (const stream of [false, true]) test(stream
  ? 'one-pass Test Movie pauses and cuts off Stream while the Event sound continues'
  : 'keyframe Event sound finishes after one-pass Test Movie', async ({ page }, testInfo) => {
  const { project, event, bytes } = testMovieEventFixture(undefined, false, stream);
  const folder = 'C:/SplashTests/EventTail.spl', license = process.env.SPLASH_TEST_LICENSE;
  test.skip(!license, 'Run with the isolated licensing fixture.');
  await page.addInitScript(({ project, folder, bytes, license }) => {
    if (window !== window.top) return;
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder, manifest: null }));
    Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
      invoke: async (command: string, args?: unknown) => {
        if (command === 'read_license') return license;
        if (command === 'project_audio_read') return Uint8Array.from(bytes).buffer;
        if (command === 'project_operation') return (args as { request: { op: string } }).request.op === 'select' ? folder : false;
        return null;
      } });
  }, { project, folder, bytes: [...bytes], license });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await expect.poll(() => recovery(page)).toEqual(project);
  const timeline = page.getByLabel('Timeline frames', { exact: true });
  const eventRow = stream ? 1 : 0;
  await timeline.click({ position: { x: 6 * 18 + 8, y: 40 + 28 * eventRow } });
  const sound = page.locator('[data-keyframe-properties]').getByRole('region', { name: 'Keyframe sound', exact: true });
  await sound.getByLabel('Library sound', { exact: true }).selectOption('tone');
  await sound.getByLabel('Sound sync for Tone', { exact: true }).selectOption({ label: 'Event' });
  const expected = { ...project, schemaVersion: Math.max(project.schemaVersion ?? 0, 75),
    audioClips: [...project.audioClips!, { ...event, id: expect.any(String) }] };
  await expect.poll(() => recovery(page)).toEqual(expected);
  await expect.poll(() => audioMarkerPixel(page, 6, eventRow)).toEqual(speakerPixel);
  await timeline.press('Control+z');
  await timeline.press('Control+z');
  await expect.poll(() => recovery(page)).toEqual(project);
  await expect.poll(() => audioMarkerPixel(page, 6, eventRow)).not.toEqual(speakerPixel);
  await timeline.press('Control+Shift+z');
  await timeline.press('Control+Shift+z');
  await expect.poll(() => recovery(page)).toEqual(expected);
  const trackEnd = stream ? 5600 : 6400;
  await verifyMovieEventTail(page, trackEnd);
  const rendered = await page.evaluate(async end => {
    const [track, event, resumed] = Reflect.get(window, 'movieAudioClock').records;
    const context = new OfflineAudioContext(1, 8800, 8000);
    for (const record of [track, event, resumed]) {
      const source = context.createBufferSource(), gain = context.createGain();
      source.buffer = context.createBuffer(1, record.samples.length, record.rate);
      source.buffer.getChannelData(0).set(record.samples);
      gain.gain.value = record.gain;
      source.connect(gain).connect(context.destination);
      source.start(record.when, record.offset);
      if (record === track) source.stop(.65);
    }
    const output = (await context.startRendering()).getChannelData(0);
    return {
      lead: output.slice(0, 4800).every(value => value === 0),
      beforePause: output.slice(4800, 5200).every(value => value === .75),
      paused: output.slice(5200, 5360).every(value => value === .5),
      resumed: output.slice(5360, end + 160).every(value => value === .75),
      tail: output.slice(end + 160, 8017).every(value => value === .5),
      ended: output.slice(8017).every(value => value === 0),
    };
  }, trackEnd);
  expect(rendered).toEqual({ lead: true, beforePause: true, paused: true, resumed: true, tail: true, ended: true });
  await page.getByRole('button', { name: 'Control', exact: true }).click();
  await page.getByRole('button', { name: 'Preview saved audio...', exact: true }).click();
  const preview = page.getByRole('dialog', { name: 'Preview audio', exact: true });
  await preview.getByLabel('Use project folder WAV files').check();
  await preview.getByRole('button', { name: 'Prepare audio', exact: true }).click();
  await expect(preview.getByText(/Audio prepared. Playback starts/)).toBeVisible();
  const pending = page.waitForEvent('download');
  await preview.getByRole('button', { name: 'Download prepared WAV', exact: true }).click();
  const wav = await readFile((await (await pending).path())!);
  const pcm = decodePcm16Wav(wav);
  expect(pcm.sampleRate).toBe(8000);
  expect(pcm.channels).toEqual([new Float32Array(6400).fill(.75, 4800, trackEnd).fill(.5, trackEnd)]);
  await writeFile(testInfo.outputPath('event-in-scene.wav'), wav);
  expect(await recovery(page)).toEqual(expected);
});

for (const mode of ['standard', 'high-rate', 'one-pass'] as const) test(mode === 'one-pass'
  ? 'Test Movie plays once with audio and holds the final frame'
  : mode === 'high-rate'
  ? 'Test Movie preserves adjacent high-rate envelope points on a 48 kHz device clock'
  : 'Test Movie plays saved audio on the same clock as the animation', async ({ page }) => {
  const highRate = mode === 'high-rate';
  const { project, bytes } = testMovieAudioFixture(undefined, highRate);
  const folder = 'C:/SplashTests/TestMovieAudio.spl';
  await page.addInitScript(({ project, folder, bytes }) => {
    if (window !== window.top) return;
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder, manifest: null }));
    const source = { holdNext: false, release: undefined as (() => void) | undefined };
    Reflect.set(window, 'testMovieWav', source);
    Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
      invoke: async (command: string, args?: unknown) => {
        if (command === 'project_operation') return (args as { request: { op: string } }).request.op === 'select' ? folder : false;
        if (command === 'project_audio_read') {
          if (source.holdNext) {
            source.holdNext = false;
            await new Promise<void>(resolve => { source.release = resolve; });
          }
          return Uint8Array.from(bytes).buffer;
        }
        return null;
      },
    });
  }, { project, folder, bytes: [...bytes] });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await verifyTestMovieAudio(page, mode);
  if (mode === 'one-pass') {
    const rendered = await page.evaluate(async () => {
      const { samples, rate, loop, offset } = Reflect.get(window, 'movieAudioClock').records[0];
      const context = new OfflineAudioContext(1, samples.length * 2, rate);
      const source = context.createBufferSource();
      source.buffer = context.createBuffer(1, samples.length, rate);
      source.buffer.getChannelData(0).set(samples);
      source.loop = loop;
      source.connect(context.destination);
      source.start(0, offset);
      const output = (await context.startRendering()).getChannelData(0);
      return {
        firstPass: output.subarray(0, samples.length).every((sample, index) => sample === samples[index]),
        afterEnd: output.subarray(samples.length).every(sample => sample === 0),
      };
    });
    expect(rendered).toEqual({ firstPass: true, afterEnd: true });
    expect(await recovery(page)).toEqual(project);
    return;
  }
  await expect(page.locator('[data-waveform-state]')).toHaveAttribute('data-waveform-state', 'ready');
  await page.getByRole('button', { name: 'Control', exact: true }).click();
  await page.getByRole('button', { name: /^Test movie\b/i }).click();
  const movie = page.getByRole('dialog', { name: 'Test movie', exact: true });
  await page.evaluate(() => { Reflect.get(window, 'testMovieWav').holdNext = true; });
  await movie.getByRole('button', { name: 'Play with audio', exact: true }).click();
  await expect.poll(() => page.evaluate(() => typeof Reflect.get(window, 'testMovieWav').release)).toBe('function');
  await movie.getByRole('button', { name: 'Close ×', exact: true }).click();
  await page.evaluate(() => Reflect.get(window, 'testMovieWav').release());
  expect(await page.evaluate(() => {
    const { records, closed } = Reflect.get(window, 'movieAudioClock');
    return { starts: records.length, closed };
  })).toEqual({ starts: 1, closed: 2 });
  if (highRate) {
    await page.getByRole('button', { name: 'Play animation', exact: true }).click();
    const stop = page.getByRole('button', { name: 'Stop playback', exact: true });
    await expect(stop).toBeVisible();
    await expect.poll(() => page.evaluate(() => Reflect.get(window, 'movieAudioClock').records.length)).toBe(2);
    const rendered = await page.evaluate(async () => {
      const { samples, rate } = Reflect.get(window, 'movieAudioClock').records[1];
      const context = new OfflineAudioContext(1, 38400, 48000);
      const buffer = context.createBuffer(1, samples.length, rate);
      buffer.getChannelData(0).set(samples);
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(context.destination);
      source.start();
      const output = (await context.startRendering()).getChannelData(0);
      return { rate, length: output.length, before: output[4000], middle: output[16000], after: output[34000] };
    });
    expect(rendered).toMatchObject({ rate: 96000, length: 38400 });
    expect(Math.abs(rendered.before)).toBeLessThan(1e-7);
    expect(Math.abs(rendered.middle - .25)).toBeLessThan(1e-5);
    expect(Math.abs(rendered.after)).toBeLessThan(1e-7);
    await stop.click();
  }
  expect(await recovery(page)).toEqual(project);
});

test('finds each Library sound use on the timeline without editing it', async ({ page }) => {
  const { project, files } = librarySoundUsesFixture();
  const folder = 'C:/SplashTests/LibrarySoundUses.spl';
  await page.addInitScript(({ project, files, folder }) => {
    if (window !== window.top) return;
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder, manifest: null }));
    Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
      invoke: async (command: string, args?: unknown) => {
        if (command === 'project_operation') return (args as { request: { op: string } }).request.op === 'select' ? folder : false;
        if (command === 'project_audio_read') {
          const path = (args as { owner: { path: string } }).owner.path;
          return Uint8Array.from(files[project.assets.findIndex(asset => asset.path === path)]).buffer;
        }
        if (command === 'project_audio_write') throw Error('Navigation must not write audio.');
        return null;
      },
    });
  }, { project, files: files.map(file => [...file]), folder });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await findLibrarySoundUses(page, project);
});

test('replaces a Library sound while preserving its timeline edits', async ({ page }, testInfo) => {
  const license = process.env.SPLASH_TEST_LICENSE;
  test.skip(!license, 'Run with the isolated licensing fixture.');
  const { project, files } = libraryAudioPlacementFixture('Replace Sound', 48000);
  const source = project.assets[1];
  const folder = 'C:/SplashTests/ReplaceSound.spl';
  setLibraryLink(project, 'audio', source.id, 'drumLoop');
  setAudioClips(project, [{
    id: 'clip', assetId: source.id, layerId: project.layers[0].id, startFrame: 0,
    offsetSamples: 300, endSamples: 4000, gain: 0.8, fadeInSamples: 200, balance: -0.25,
    volumeEnvelope: [{ sample: 0, gain: 0.7 }, { sample: 3000, gain: 0.2 }],
  }, {
    id: 'full-clip', assetId: source.id, layerId: project.layers[0].id, startFrame: 6,
    offsetSamples: 0, gain: 1,
  }]);
  await page.addInitScript(({ project, files, folder, license }) => {
    if (window !== window.top) return;
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder, manifest: null }));
    const audio = new Map(project.assets.map((asset, i) => [asset.path, Uint8Array.from(files[i])]));
    Reflect.set(window, 'replacementFiles', audio);
    Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
      invoke: async (command: string, args?: unknown) => {
        if (command === 'read_license') return license;
        if (command === 'project_operation') return (args as { request: { op: string } }).request.op === 'select' ? folder : false;
        if (command === 'project_audio_read') {
          const owner = (args as { owner: { project: string; path: string } }).owner;
          if (owner.project !== folder) throw Error('Unexpected project.');
          return audio.get(owner.path)!.slice().buffer;
        }
        if (command === 'project_audio_write') {
          const bytes = new Uint8Array(args as ArrayBuffer);
          const end = 4 + new DataView(bytes.buffer).getUint32(0, true);
          const owner = JSON.parse(new TextDecoder().decode(bytes.subarray(4, end)));
          if (owner.project !== folder || audio.has(owner.path)) throw Error('Unsafe replacement write.');
          audio.set(owner.path, bytes.slice(end));
        }
        return null;
      },
    });
  }, { project, folder, files: files.map(file => [...file]), license });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const timeline = page.getByLabel('Timeline frames', { exact: true });
  const wave = page.locator(`[data-layer-audio="${project.layers[0].id}"] [data-layer-audio-samples]`);
  await expect(wave).toHaveAttribute('d', /^M/);
  const oldShape = await wave.getAttribute('d');
  const bounds = page.locator(`[data-layer-audio="${project.layers[0].id}"] .bounds`);
  const rightEdges = async () => Array.from((await bounds.getAttribute('d'))!.matchAll(/H([\d.]+)V26/g), match => Number(match[1]));
  const [trimmedEnd, fullEnd] = await rightEdges();
  expect(trimmedEnd).toBeCloseTo(33.3);
  expect(fullEnd).toBeCloseTo(151.2);
  const row = page.getByRole('option', { name: 'Library item Drum', exact: true });
  await row.press('Shift+F10');
  const menu = page.getByRole('menuitem', { name: 'Replace Library sound…', exact: true });
  await menu.press('Enter', { timeout: 5000 });
  const dialog = page.getByRole('dialog', { name: 'Replace Library sound', exact: true });
  const input = dialog.getByLabel('Audio file');
  const replace = dialog.getByRole('button', { name: 'Replace sound', exact: true });
  await expect(input).toBeFocused();
  const loadFile = (bytes: Uint8Array) => input.setInputFiles({ name: 'edited-drum.wav', mimeType: 'audio/wav', buffer: Buffer.from(bytes) });
  await loadFile(pcm16WavFixture([Array(3000).fill(123), Array(3000).fill(-123)], 48000));
  await replace.press('Enter');
  await expect(dialog.getByRole('alert')).toContainText('too short for an existing timeline trim or effect');
  expect(await recovery(page)).toEqual(project);
  expect(await page.evaluate(() => (Reflect.get(window, 'replacementFiles') as Map<string, Uint8Array>).size)).toBe(2);
  const replacement = pcm16WavFixture([
    Array.from({ length: 3000 }, (_, i) => i < 1100 ? -16384 : 4096),
  ], 24000);
  await loadFile(replacement);
  await replace.press('Enter');
  await expect(dialog.getByRole('status')).toHaveText('Library sound replaced.');
  const after = await recovery(page) as Project;
  const replacementPath = after.assets[1].path;
  expect(replacementPath).not.toBe(source.path);
  const expected = structuredClone(project);
  expected.assets[1].path = replacementPath;
  expected.assets[1].audio!.frames = 6000;
  expect(after).toEqual(expected);
  const stored = await page.evaluate(([oldPath, newPath]) => {
    const audio = Reflect.get(window, 'replacementFiles') as Map<string, Uint8Array>;
    return [Array.from(audio.get(oldPath)!), Array.from(audio.get(newPath)!)];
  }, [source.path, replacementPath]);
  expect(stored[0]).toEqual([...files[1]]);
  const normalized = Uint8Array.from(stored[1]);
  const resampled = decodePcm16Wav(normalized);
  expect(resampled).toMatchObject({ sampleRate: 48000, frames: 6000 });
  expect(resampled.channels).toHaveLength(2);
  expect(resampled.channels[0][500]).toBeCloseTo(-0.5, 3);
  expect(resampled.channels[0][3000]).toBeCloseTo(4096 / 32768, 3);
  expect(resampled.channels[1]).toEqual(resampled.channels[0]);
  await writeFile(testInfo.outputPath('replacement.wav'), normalized);
  await page.keyboard.press('Escape');
  await expect(row).toBeFocused();
  await expect(wave).toHaveAttribute('d', /^M/);
  await expect(wave).not.toHaveAttribute('d', oldShape!);
  const newShape = await wave.getAttribute('d');
  const [newTrimmedEnd, newFullEnd] = await rightEdges();
  expect(newTrimmedEnd).toBe(trimmedEnd);
  expect(newFullEnd).toBeCloseTo(162);
  await timeline.press('Control+z');
  await expect.poll(() => recovery(page)).toEqual(project);
  await expect(wave).toHaveAttribute('d', oldShape!);
  expect(await rightEdges()).toEqual([trimmedEnd, fullEnd]);
  await timeline.press('Control+Shift+z');
  await expect.poll(() => recovery(page)).toEqual(after);
  await expect(wave).toHaveAttribute('d', newShape!);
  expect(await rightEdges()).toEqual([newTrimmedEnd, newFullEnd]);
  await page.getByRole('button', { name: 'Control', exact: true }).click();
  await page.getByRole('button', { name: 'Preview saved audio...', exact: true }).click();
  const preview = page.getByRole('dialog', { name: 'Preview audio', exact: true });
  await preview.getByLabel('Use project folder WAV files').check();
  await preview.getByRole('button', { name: 'Prepare audio', exact: true }).click();
  await expect(preview.getByText(/Audio prepared. Playback starts/)).toBeVisible();
  const [download] = await Promise.all([
    page.waitForEvent('download'), preview.getByRole('button', { name: 'Download prepared WAV', exact: true }).click(),
  ]);
  const exported = await readFile((await download.path())!);
  await writeFile(testInfo.outputPath('replacement-scene.wav'), exported);
  const mix = decodePcm16Wav(exported);
  expect(mix.sampleRate).toBe(48000);
  expect(mix.channels.map(channel => Array.from(channel.slice(16799, 18001)))).toEqual(
    resampled.channels.map(channel => [...channel.slice(4799), 0]),
  );
});

test('reversing held frames keeps audio on its owning keyframe', async ({ page }) => {
  const project = newProject();
  const layer = project.layers[0];
  project.duration = 16;
  layer.keys = [0, 2, 5, 8].map(frame => ({ frame, shapes: [] }));
  project.assets = [{ id: 'tone', path: 'assets/audio/tone.wav', audio: {
    name: 'Tone', format: 'pcm16-wav', sampleRate: 8000, channels: 1, frames: 800,
  } }];
  const clip = { id: 'cue', assetId: 'tone', layerId: layer.id, startFrame: 2, offsetSamples: 0, gain: 1 };
  setAudioClips(project, [clip]);
  await page.addInitScript(project => {
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
  }, project);
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await expect.poll(() => audioMarkerPixel(page, 2, 0)).toEqual(speakerPixel);

  const timeline = page.getByLabel('Timeline frames', { exact: true });
  await timeline.click({ position: { x: 2 * 18 + 9, y: 40 } });
  await timeline.click({ position: { x: 9 * 18 + 9, y: 40 }, modifiers: ['Shift'] });
  await page.getByRole('button', { name: 'Reverse frame range', exact: true }).click();
  const reversed = await recovery(page) as Project;
  expect(reversed.layers[0].keys.map(key => key.frame)).toEqual([0, 2, 4, 7, 10]);
  expect(reversed.audioClips).toEqual([{ ...clip, startFrame: 7 }]);
  await expect.poll(() => audioMarkerPixel(page, 7, 0)).toEqual(speakerPixel);
  expect(await audioMarkerPixel(page, 9, 0)).not.toEqual(speakerPixel);

  await page.getByLabel('Drawing stage').focus();
  await page.keyboard.press('Control+z');
  await expect.poll(() => recovery(page)).toEqual(project);
  await expect.poll(() => audioMarkerPixel(page, 2, 0)).toEqual(speakerPixel);
  await page.keyboard.press('Control+Shift+z');
  await expect.poll(() => recovery(page)).toEqual(reversed);
  await expect.poll(() => audioMarkerPixel(page, 7, 0)).toEqual(speakerPixel);
});

test('places a Library sound on a blank keyframe', async ({ page }) => {
  const { project, files } = libraryAudioPlacementFixture();
  const folder = 'C:/SplashTests/LibrarySoundAtCell.spl';
  await page.addInitScript(({ project, files, folder }) => {
    if (window !== window.top) return;
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder, manifest: null }));
    Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
      invoke: async (command: string, args?: unknown) => {
        if (command === 'project_operation') return (args as { request: { op: string } }).request.op === 'select' ? folder : false;
        if (command === 'project_audio_read') {
          const path = (args as { owner: { path: string } }).owner.path;
          return Uint8Array.from(files[project.assets.findIndex(asset => asset.path === path)]).buffer;
        }
        if (command === 'project_audio_write') Reflect.set(window, 'unexpectedAudioWrite', true);
        return null;
      },
    });
  }, { project, files: files.map(file => [...file]), folder });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await page.getByLabel('Layers to select from', { exact: true }).selectOption('visible');
  await expect.poll(() => audioMarkerPixel(page, 6, 1)).not.toEqual(speakerPixel);
  await placeLibraryAudioAtCell(page, project);
  await expect.poll(() => audioMarkerPixel(page, 6, 1)).toEqual(speakerPixel);
  expect(await audioMarkerPixel(page, 7, 1)).not.toEqual(speakerPixel);
  expect(await page.evaluate(() => Reflect.get(window, 'unexpectedAudioWrite'))).toBeUndefined();
});

for (const [mixedRates, separateLayers] of [[false, false], [true, false], [false, true]]) test(separateLayers
  ? 'places selected Library sounds on separate layers in one edit'
  : `places selected Library sounds on the timeline in one edit${mixedRates ? ' with mixed sample rates' : ''}`, async ({ page }, testInfo) => {
  const license = process.env.SPLASH_TEST_LICENSE;
  test.skip(!license, 'Run with the isolated licensing test fixture.');
  const sampleRate = mixedRates ? 48000 : 8000;
  const { project, files } = libraryAudioPlacementFixture(undefined, sampleRate);
  const folder = 'C:/SplashTests/LibraryPlacement.spl';
  await page.addInitScript(({ project, files, license, folder }) => {
    if (window !== window.top) return;
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder, manifest: null }));
    Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
      invoke: async (command: string, args?: unknown) => {
        if (command === 'read_license') return license;
        if (command === 'project_operation') return (args as { request: { op: string } }).request.op === 'select' ? folder : false;
        if (command === 'project_audio_read') {
          const path = (args as { owner: { path: string } }).owner.path;
          return Uint8Array.from(files[project.assets.findIndex(asset => asset.path === path)]).buffer;
        }
        if (command === 'project_audio_write') Reflect.set(window, 'unexpectedAudioWrite', true);
        return null;
      },
    });
  }, { project, files: files.map(file => [...file]), license, folder });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const placed = await placeLibraryAudioSelection(page, project, separateLayers);
  const waves = page.getByRole('img', { name: 'Timeline layer audio waveforms', exact: true });
  for (const owner of new Set(placed.audioClips!.map(clip => clip.layerId)))
    await expect(waves.locator(`[data-layer-audio="${owner}"] [data-layer-audio-samples]`)).toHaveAttribute('d', /^M108\.5,/);
  await page.getByRole('button', { name: 'Control', exact: true }).click();
  await page.getByRole('button', { name: 'Preview saved audio...', exact: true }).click();
  const preview = page.getByRole('dialog', { name: 'Preview audio', exact: true });
  await preview.getByLabel('Use project folder WAV files').check();
  await expect(preview.getByLabel('Audio output channels')).toHaveValue('source');
  await expect(preview.getByLabel('Audio output sample rate')).toHaveValue('source');
  let full: ReturnType<typeof decodePcm16Wav> | undefined;
  for (const selected of [false, true]) {
    if (selected) {
      await preview.getByLabel('Audio range first frame').fill('6');
      await preview.getByLabel('Audio range last frame').fill('9');
    }
    await preview.getByRole('button', { name: 'Prepare audio', exact: true }).click();
    await expect(preview.getByText(/Audio prepared. Playback starts/)).toBeVisible();
    if (mixedRates) await expect(preview.getByText(/Resampled 1 saved asset to 48000 Hz/)).toBeVisible();
    const [download] = await Promise.all([page.waitForEvent('download'), preview.getByRole('button', { name: 'Download prepared WAV', exact: true }).click()]);
    const output = await readFile((await download.path())!);
    await writeFile(testInfo.outputPath(selected ? 'authored-mix-selected.wav' : 'authored-mix-full.wav'), output);
    const mix = verifyLibraryAudioMix(output, sampleRate, selected);
    if (full) {
      const offset = Math.round(5 * sampleRate / 24);
      expect(mix.channels).toEqual(full.channels.map(channel => channel.slice(offset, offset + mix.frames)));
    } else full = mix;
  }
  expect(await recovery(page)).toEqual(placed);
  expect(await page.evaluate(() => Reflect.get(window, 'unexpectedAudioWrite'))).toBeUndefined();
});

for (const [destination, separateLayers] of [['timeline', false], ['Stage', false], ['timeline', true]] as const) test(separateLayers
  ? 'imports a timeline drop onto separate named layers'
  : `drops multiple external sounds on distinct layers at one frame from the ${destination}`, async ({ page }, testInfo) => {
  const license = process.env.SPLASH_TEST_LICENSE;
  test.skip(!license, 'Run with the isolated licensing fixture.');
  const project = newProject(), target = newLayer('Audio target');
  target.keys.push({ frame: 6, shapes: [] });
  project.layers.push(target);
  const folder = 'C:/SplashTests/TimelineAudioBatch.spl';
  await page.addInitScript(({ project, folder, license }) => {
    if (window !== window.top) return;
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder, manifest: null }));
    const audio = new Map<string, Uint8Array>();
    Reflect.set(window, 'timelineBatch', audio);
    Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
      invoke: async (command: string, args?: unknown) => {
        if (command === 'read_license') return license;
        if (command === 'project_operation') return (args as { request: { op: string } }).request.op === 'select' ? folder : false;
        if (command === 'project_audio_write') {
          const bytes = new Uint8Array(args as ArrayBuffer);
          const end = 4 + new DataView(bytes.buffer).getUint32(0, true);
          const owner = JSON.parse(new TextDecoder().decode(bytes.subarray(4, end)));
          if (owner.project !== folder || audio.has(owner.path)) throw Error('Unexpected audio asset write.');
          audio.set(owner.path, bytes.slice(end));
        }
        if (command === 'project_audio_read') return audio.get((args as { owner: { path: string } }).owner.path)!.slice().buffer;
        return null;
      },
    });
  }, { project, folder, license });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const timeline = page.getByLabel('Timeline frames', { exact: true });
  const dialog = page.getByRole('dialog', { name: 'Import audio', exact: true });
  const action = dialog.getByRole('button', { name: 'Import audio assets', exact: true });
  const writes = () => page.evaluate(() => (Reflect.get(window, 'timelineBatch') as Map<string, Uint8Array>).size);
  const first = pcm16WavFixture([Array(2400).fill(4096)], 48000);
  const second = pcm16WavFixture([Array(2400).fill(8192), Array(2400).fill(-4096)], 48000);
  const isStage = destination === 'Stage';
  const origin = isStage ? page.getByLabel('Drawing stage', { exact: true }) : timeline;
  if (isStage) await timeline.click({ position: { x: 117, y: 37 } });
  const drop = async (file: Uint8Array) => {
    await dropAudioBatch(origin, first, file, isStage ? undefined : 6);
    if (separateLayers) {
      const separate = dialog.getByLabel('Place each sound on a separate layer', { exact: true });
      await expect(separate).not.toBeChecked();
      await separate.check();
    }
  };
  await drop(second);
  if (!separateLayers) await expect(action).toBeFocused({ timeout: 3500 });
  await expect(dialog.getByLabel('Place on timeline at frame 7', { exact: true })).toBeChecked();
  await expect(dialog.getByText(/Timeline layer: Audio target/)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(origin).toBeFocused();
  expect(await writes()).toBe(0);
  await drop(new Uint8Array(44));
  await action.press('Enter');
  await expect(dialog.getByRole('alert')).toContainText('drop-second.wav');
  expect(await writes()).toBe(0);
  expect(await recovery(page)).toEqual(project);
  await page.keyboard.press('Escape');
  await drop(second);
  await action.press('Enter');
  const where = separateLayers ? 'on separate layers' : 'on the timeline';
  await expectAudioImportComplete(page, `2 audio assets imported. Placed ${where} at frame 7.`);
  const after = await recovery(page) as Project;
  const names = ['drop-first.wav', 'drop-second.wav'];
  expect(after.assets.map(asset => asset.audio?.name)).toEqual(names);
  expect(after.layers.slice(0, project.layers.length)).toEqual(project.layers);
  const newLayers = after.layers.slice(project.layers.length).reverse();
  expect(newLayers.map(layer => layer.name)).toEqual(names.slice(separateLayers ? 0 : 1));
  expect(newLayers.every(layer => layer.keys.some(key => key.frame === 6 && !key.endOfLayer))).toBe(true);
  expect(after.audioClips).toEqual(after.assets.map((asset, i) => ({
    id: expect.any(String), assetId: asset.id, startFrame: 6, layerId: newLayers[separateLayers ? i : i - 1]?.id ?? target.id, offsetSamples: 0, gain: 1,
  })));
  await expect(origin).toBeFocused();
  const verifyWaveforms = async () => {
    for (const layer of newLayers.length ? newLayers : [target])
      await expect(page.locator(`[data-layer-audio="${layer.id}"] [data-layer-audio-samples]`)).toHaveAttribute('d', /^M108\.5,/);
  };
  await verifyWaveforms();
  await timeline.press('Control+z');
  await expect.poll(() => recovery(page)).toEqual(project);
  await timeline.press('Control+Shift+z');
  await expect.poll(() => recovery(page)).toEqual(after);
  await verifyWaveforms();
  await page.getByRole('button', { name: 'Control', exact: true }).click();
  await page.getByRole('button', { name: 'Preview saved audio...', exact: true }).click();
  const preview = page.getByRole('dialog', { name: 'Preview audio', exact: true });
  await preview.getByLabel('Use project folder WAV files').check();
  await preview.getByRole('button', { name: 'Prepare audio', exact: true }).click();
  await expect(preview.getByText(/Audio prepared. Playback starts/)).toBeVisible();
  const [download] = await Promise.all([
    page.waitForEvent('download'), preview.getByRole('button', { name: 'Download prepared WAV', exact: true }).click(),
  ]);
  const exported = await readFile((await download.path())!);
  await writeFile(testInfo.outputPath('timeline-batch.wav'), exported);
  const { channels, sampleRate } = decodePcm16Wav(exported);
  expect(sampleRate).toBe(48000);
  expect(channels.map(channel => Array.from(channel.slice(11999, 14401)))).toEqual([
    [0, ...Array(2400).fill(0.375), 0], Array(2402).fill(0),
  ]);
});

test('imports audio onto a keyframe and rejects a regular timeline cell', async ({ page }, testInfo) => {
  const license = process.env.SPLASH_TEST_LICENSE;
  test.skip(!license, 'Run with the isolated licensing test fixture.');
  const originalViewport = page.viewportSize()!;
  const project = newProject();
  project.layers[0].name = 'Audio';
  project.layers[0].keys.push({ frame: 6, shapes: [] });
  project.layers.push({ ...newLayer('Locked'), locked: true });
  project.libraryFolders = [{ id: 'sounds', name: 'Sounds' }, { id: 'percussion', name: 'Percussion', parentId: 'sounds' }];
  const folder = 'C:/SplashTests/TimelineImport.spl';
  await page.addInitScript(({ project, folder, license }) => {
    if (window !== window.top) return;
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder, manifest: null }));
    const stored = new Map<string, Uint8Array>();
    Reflect.set(window, 'timelineImportFiles', stored);
    Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
      invoke: async (command: string, args?: unknown) => {
        if (command === 'read_license') return license;
        if (command === 'project_operation') return (args as { request: { op: string } }).request.op === 'select' ? folder : false;
        if (command === 'project_audio_write') {
          const bytes = new Uint8Array(args as ArrayBuffer);
          const end = 4 + new DataView(bytes.buffer).getUint32(0, true);
          const owner = JSON.parse(new TextDecoder().decode(bytes.subarray(4, end)));
          if (owner.project !== folder || stored.has(owner.path)) throw Error('Invalid audio asset write.');
          stored.set(owner.path, bytes.slice(end));
        }
        if (command === 'project_audio_read') return stored.get((args as { owner: { path: string } }).owner.path)!.slice().buffer;
        return null;
      },
    });
  }, { project, folder, license });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const timeline = page.getByLabel('Timeline frames', { exact: true });
  const item = page.getByRole('menuitem', { name: 'Import audio here…', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Import audio', exact: true });
  const file = dialog.getByLabel('Audio file');
  const clickCell = (y: number) => openTimelineAudioMenu(timeline, { x: 6 * 18 + 8, y });
  await openTimelineAudioMenu(timeline, { x: 5 * 18 + 8, y: 68 });
  await expect(item).toBeDisabled();
  await page.keyboard.press('Escape');
  await dropAudioBatch(timeline, new Uint8Array(44), new Uint8Array(44), 5);
  await expect(dialog).toHaveCount(0);
  await clickCell(40);
  await expect(item).toBeDisabled();
  await page.keyboard.press('Escape');
  const fileMenu = page.getByRole('button', { name: 'File', exact: true });
  const libraryCommand = page.getByRole('button', { name: 'Import audio to Library…', exact: true });
  const timelineCommand = page.getByRole('button', { name: 'Import audio to timeline…', exact: true });
  await fileMenu.click();
  await expect(timelineCommand).toBeDisabled({ timeout: 3000 });
  await libraryCommand.press('Enter');
  await expect(file).toBeFocused();
  await expect(dialog.getByRole('checkbox', { name: /Place on timeline/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(fileMenu).toBeFocused();
  expect(await recovery(page)).toEqual(project);
  const open = async () => {
    await clickCell(68);
    await item.click();
    await expect(file).toBeFocused();
    await expect(dialog.getByLabel('Place on timeline at frame 7', { exact: true })).toBeChecked();
    await expect(dialog.getByText('Timeline layer: Audio. The clip will follow this layer during frame edits.')).toBeVisible();
  };
  await open();
  // The dialog is checked in a small window. Shrink it only now: at that size the timeline shows
  // one layer row, too few for the cells right-clicked above.
  await page.setViewportSize({ width: 1024, height: 560 });
  const header = dialog.locator('.popup-header');
  await expect(dialog).toHaveCSS('padding', '0px');
  await expect.poll(() => header.evaluate(node => {
    const modal = node.closest('dialog')!;
    const content = modal.querySelector('.popup-body')!;
    const headerBox = node.getBoundingClientRect();
    const modalBox = modal.getBoundingClientRect();
    const labelBox = content.querySelector('input[type=file]')!.closest('label')!.getBoundingClientRect();
    return {
      top: Math.round(headerBox.top - modalBox.top - modal.clientTop),
      left: Math.round(headerBox.left - modalBox.left - modal.clientLeft),
      labelInset: Math.round(labelBox.left - headerBox.left),
    };
  })).toEqual({ top: 0, left: 0, labelInset: 20 });
  await expect.poll(() => dialog.evaluate(node => node.scrollHeight > node.clientHeight)).toBe(false);
  await expect(file).toBeInViewport({ ratio: 1 });
  const importAction = dialog.getByRole('button', { name: 'Import audio asset', exact: true });
  await expect(importAction).toBeInViewport({ ratio: 1 });
  await expect(importAction).toBeDisabled();
  await expect(importAction).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(dialog.getByRole('button', { name: 'Close dialog', exact: true }))
    .not.toHaveCSS('border-top-color', 'rgba(0, 0, 0, 0)');
  const fileButton = await file.evaluate(input => {
    const style = getComputedStyle(input, '::file-selector-button');
    return { border: style.borderTopStyle, background: style.backgroundColor };
  });
  expect(fileButton.border).toBe('solid');
  expect(fileButton.background).not.toBe('rgba(0, 0, 0, 0)');
  await page.screenshot({ path: testInfo.outputPath('import-audio.png') });
  const help = dialog.locator('details');
  const summary = help.locator('summary');
  await expect(help).toHaveJSProperty('open', false);
  await summary.press('Enter');
  await expect(help).toHaveJSProperty('open', true);
  await expect(help.getByText('Sun AU', { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 1024, height: 400 });
  const body = dialog.locator('.popup-body');
  await body.evaluate(node => { node.scrollTop = node.scrollHeight; });
  expect(await body.evaluate(node => node.scrollTop)).toBeGreaterThan(0);
  await expect(dialog).toHaveJSProperty('scrollTop', 0);
  await expect(dialog.getByRole('button', { name: 'Close dialog', exact: true })).toBeInViewport({ ratio: 1 });
  await expect(header.getByRole('heading', { name: 'Import audio', exact: true })).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: testInfo.outputPath('import-audio-scrolled.png') });
  await page.setViewportSize({ width: 1024, height: 560 });
  await summary.press('Enter');
  await expect(help).toHaveJSProperty('open', false);
  await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await expect(timeline).toBeFocused();
  expect(await recovery(page)).toEqual(project);
  await fileMenu.click();
  await timelineCommand.press('Enter');
  await expect(file).toBeFocused();
  await expect(dialog.getByLabel('Place on timeline at frame 7', { exact: true })).toBeChecked();
  await expect(dialog.getByText('Timeline layer: Audio. The clip will follow this layer during frame edits.')).toBeVisible();
  const samples = [Array.from({ length: 1200 }, (_, i) => i % 2 ? -16384 : 8192)];
  const bytes = pcm16WavFixture(samples);
  await file.setInputFiles({ name: 'cell.wav', mimeType: 'audio/wav', buffer: Buffer.from(bytes) });
  await expect(importAction).toBeEnabled();
  await expect(importAction).toHaveCSS('opacity', '1');
  await dialog.screenshot({ path: testInfo.outputPath('import-audio-ready.png') });
  await importAction.press('Enter');
  await expectAudioImportComplete(page, 'Placed on the timeline at frame 7.');
  const imported = await recovery(page) as Project;
  expect(imported.layers).toEqual(project.layers);
  expect(imported.assets).toHaveLength(1);
  expect(imported.audioClips).toEqual([{
    id: expect.any(String), assetId: imported.assets[0].id, layerId: project.layers[0].id,
    startFrame: 6, offsetSamples: 0, gain: 1,
  }]);
  const stored = await page.evaluate(path => {
    const files = Reflect.get(window, 'timelineImportFiles') as Map<string, Uint8Array>;
    return Array.from(files.get(path)!);
  }, imported.assets[0].path);
  expect(stored).toEqual([...bytes]);
  await writeFile(testInfo.outputPath('timeline-cell.wav'), Uint8Array.from(stored));
  await expect(fileMenu).toBeFocused();
  await page.setViewportSize(originalViewport);
  const waves = page.getByRole('img', { name: 'Timeline layer audio waveforms', exact: true });
  const wave = waves.locator(`[data-layer-audio="${project.layers[0].id}"] [data-layer-audio-samples]`);
  await expect(wave).toHaveAttribute('d', /^M108\.5,/);
  await timeline.press('Control+z');
  await expect.poll(() => recovery(page)).toEqual(project);
  await timeline.press('Control+Shift+z');
  await expect.poll(() => recovery(page)).toEqual(imported);
  await expect(wave).toHaveAttribute('d', /^M108\.5,/);
  await open();
  await file.setInputFiles({ name: 'second.wav', mimeType: 'audio/wav', buffer: Buffer.from(bytes) });
  await importAction.click();
  await expect(dialog.getByRole('alert')).toContainText('A keyframe can hold only one sound');
  expect(await recovery(page)).toEqual(imported);
  expect(await page.evaluate(() => Reflect.get(window, 'timelineImportFiles').size)).toBe(1);
  await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await clickCell(68);
  await page.getByRole('menuitem', { name: 'Remove keyframes', exact: true }).click();
  await expect.poll(async () => (await recovery(page) as Project).audioClips).toBeUndefined();
  expect((await recovery(page) as Project).assets).toEqual(imported.assets);
  await timeline.press('Control+z');
  await expect.poll(() => recovery(page)).toEqual(imported);
  const libraryFolder = page.getByLabel('Library folder', { exact: true });
  await libraryFolder.selectOption('sounds');
  await importAudioIntoLibraryFolder(page, bytes);
  const withFolderAudio = await recovery(page) as Project;
  const asset = withFolderAudio.assets.at(-1)!;
  expect(asset.audio?.name).toBe('folder.wav');
  expect(withFolderAudio.audioClips).toEqual(imported.audioClips);
  expect(withFolderAudio.libraryItems).toContainEqual({ kind: 'audio', id: asset.id, folderId: 'percussion' });
  const folderBytes = await page.evaluate(path => {
    const files = Reflect.get(window, 'timelineImportFiles') as Map<string, Uint8Array>;
    return Array.from(files.get(path)!);
  }, asset.path);
  expect(folderBytes).toEqual([...bytes]);
  await writeFile(testInfo.outputPath('library-folder.wav'), Uint8Array.from(folderBytes));
  await expect(libraryFolder).toHaveValue('sounds');
  await libraryFolder.selectOption('percussion');
  await expect(page.getByRole('option', { name: 'Library item folder.wav', exact: true })).toBeVisible();
  await timeline.press('Control+z');
  await expect.poll(() => recovery(page)).toEqual(imported);
  await timeline.press('Control+Shift+z');
  await expect.poll(() => recovery(page)).toEqual(withFolderAudio);
  const batch = await openLibraryAudioBatch(page);
  const countWrites = () => page.evaluate(() => (Reflect.get(window, 'timelineImportFiles') as Map<string, Uint8Array>).size);
  const beforeBatch = await countWrites();
  await batch.importFiles(bytes, new Uint8Array(44));
  await expect(batch.dialog.getByRole('alert')).toContainText('second.wav');
  expect(await countWrites()).toBe(beforeBatch);
  expect(await recovery(page)).toEqual(withFolderAudio);
  const second = pcm16WavFixture([[-10000, 12000, 0], [4096, -8192, 1024]], 48000);
  await batch.importFiles(bytes, second);
  await expectAudioImportComplete(page, '2 audio assets imported.');
  await expect(page.getByRole('button', { name: 'File', exact: true })).toBeFocused();
  const afterBatch = await recovery(page) as Project;
  const assets = afterBatch.assets.slice(-2);
  expect(afterBatch.audioClips).toEqual(withFolderAudio.audioClips);
  expect(assets.map(item => item.audio?.name)).toEqual(['first.wav', 'second.wav']);
  expect(afterBatch.libraryItems?.slice(-2)).toEqual(assets.map(item => ({ kind: 'audio', id: item.id, folderId: 'percussion' })));
  for (const [index, item] of assets.entries()) {
    const stored = await page.evaluate(path => [...(Reflect.get(window, 'timelineImportFiles') as Map<string, Uint8Array>).get(path)!], item.path);
    expect(stored).toEqual([...[bytes, second][index]]);
    await writeFile(testInfo.outputPath(`batch-${item.audio!.name}`), Uint8Array.from(stored));
  }
  await timeline.press('Control+z');
  await expect.poll(() => recovery(page)).toEqual(withFolderAudio);
  await timeline.press('Control+Shift+z');
  await expect.poll(() => recovery(page)).toEqual(afterBatch);
  await libraryFolder.selectOption('sounds');
  const target = page.getByRole('button', { name: 'Open library folder Percussion', exact: true });
  const storedCount = await countWrites();
  await dropLibraryAudioBatch(target, bytes, second, true);
  await expect(page.getByRole('alert')).toContainText('Import audio and images separately.');
  await expect(dialog).toHaveCount(0);
  expect(await countWrites()).toBe(storedCount);
  await dropLibraryAudioBatch(target, bytes, second);
  await expect(dialog.getByText('Library folder: Sounds / Percussion', { exact: true })).toBeVisible({ timeout: 3000 });
  await expect(dialog.getByText('2 audio files selected', { exact: true })).toBeVisible();
  const batchAction = dialog.getByRole('button', { name: 'Import audio assets', exact: true });
  await expect(batchAction).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(target).toBeFocused();
  expect(await countWrites()).toBe(storedCount);
  await dropLibraryAudioBatch(target, bytes, second);
  await batchAction.press('Enter');
  await expectAudioImportComplete(page, '2 audio assets imported.');
  await expect(target).toBeFocused();
  const afterDrop = await recovery(page) as Project;
  expect(afterDrop.audioClips).toEqual(afterBatch.audioClips);
  const dropped = afterDrop.assets.slice(-2);
  expect(dropped.map(item => item.audio?.name)).toEqual(['drop-first.wav', 'drop-second.wav']);
  expect(afterDrop.libraryItems?.slice(-2)).toEqual(dropped.map(item => ({ kind: 'audio', id: item.id, folderId: 'percussion' })));
  for (const item of dropped) {
    const stored = await page.evaluate(path => [...(Reflect.get(window, 'timelineImportFiles') as Map<string, Uint8Array>).get(path)!], item.path);
    await writeFile(testInfo.outputPath(item.audio!.name), Uint8Array.from(stored));
  }
  await timeline.press('Control+z');
  await expect.poll(() => recovery(page)).toEqual(afterBatch);
  await timeline.press('Control+Shift+z');
  await expect.poll(() => recovery(page)).toEqual(afterDrop);
  const library = page.getByRole('group', { name: 'Library browser', exact: true });
  await dropLibraryAudioBatch(library, bytes, second);
  await expect(dialog.getByText('2 audio files selected', { exact: true })).toBeVisible();
  await expect(dialog.getByRole('checkbox', { name: /Place on timeline/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  expect(await recovery(page)).toEqual(afterDrop);
});

for (const highRate of [false, true]) test(highRate
  ? 'timeline Start skips a same-frame cue after a one-sample 96 kHz clip'
  : 'timeline Start skips an overlapping sound and plays a cue at the exact Stop frame', async ({ page }, testInfo) => {
  const { project, bytes } = timelineStartFixture(highRate);
  const license = process.env.SPLASH_TEST_LICENSE;
  test.skip(!license, 'Run with the isolated licensing test fixture.');
  const folder = 'C:/SplashTests/TimelineStart.spl';
  await page.addInitScript(({ project, bytes, license, folder }) => {
    if (window !== window.top) return;
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder, manifest: null }));
    Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
      invoke: async (command: string, args?: unknown) => {
        if (command === 'read_license') return license;
        if (command === 'project_audio_read') return Uint8Array.from(bytes).buffer;
        if (command === 'project_operation') return (args as { request: { op: string } }).request.op === 'select' ? folder : false;
        return null;
      },
    });
  }, { project, bytes: [...bytes], license, folder });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const expected = await enableTimelineStarts(page, project);
  const waveform = page.getByRole('img', { name: 'Timeline layer audio waveforms', exact: true });
  const layer = waveform.locator(`[data-layer-audio="${project.layers[1].id}"]`);
  await expect(waveform).toHaveAttribute('data-layer-audio-state', 'ready');
  await expect(layer.locator('[data-layer-audio-samples]')).toHaveAttribute('d', /^M198\.5,/);
  await page.getByRole('button', { name: 'Control', exact: true }).click();
  await page.getByRole('button', { name: 'Preview saved audio...', exact: true }).click();
  const preview = page.getByRole('dialog', { name: 'Preview audio', exact: true });
  await preview.getByLabel('Use project folder WAV files').check();
  for (const first of [1, highRate ? 6 : 7]) {
    await preview.getByLabel('Audio range first frame').fill(String(first));
    await preview.getByRole('button', { name: 'Prepare audio', exact: true }).click();
    await expect(preview.getByText(/Audio prepared. Playback starts/)).toBeVisible();
    const [download] = await Promise.all([page.waitForEvent('download'), preview.getByRole('button', { name: 'Download prepared WAV', exact: true }).click()]);
    const exported = await readFile((await download.path())!);
    if (first === 1) await writeFile(testInfo.outputPath('timeline-start.wav'), exported);
    const output = decodePcm16Wav(exported);
    if (highRate) {
      const offset = first === 1 ? 0 : 20000;
      const expectedSamples = new Float32Array(96000);
      expectedSamples[20000] = .0625;
      expectedSamples.fill(.125, 44000, 48000);
      expectedSamples[44001] = .0625;
      expect(output.sampleRate).toBe(96000);
      expect(output.channels).toEqual([expectedSamples.slice(offset)]);
      continue;
    }
    const offset = first === 1 ? 0 : 2000;
    expect(output.frames).toBe(8000 - offset);
    const expectedSamples = Float32Array.from({ length: output.frames }, (_, sample) =>
      sample + offset >= 1000 && sample + offset < 7667 ? .125 : 0);
    expect(output.channels).toEqual([expectedSamples]);
  }
  expect(await recovery(page)).toEqual(expected);
});

test('shows editable waveform Stop markers on the exact frame through scroll and zoom', async ({ page }) => {
  const { project, bytes } = savedAudioStopFixture();
  const folder = 'C:/SplashTests/StopMarker.spl';
  await page.addInitScript(({ project, bytes, folder }) => {
    if (window !== window.top) return;
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder, manifest: null }));
    Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
      invoke: async (command: string, args?: unknown) => {
        if (command === 'project_audio_read') return Uint8Array.from(bytes).buffer;
        if (command === 'project_operation') return (args as { request: { op: string } }).request.op === 'select' ? folder : false;
        return null;
      },
    });
  }, { project, bytes: [...bytes], folder });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await verifyStoppedWaveform(page, project, 198);
  const timeline = page.getByLabel('Timeline frames', { exact: true });
  const lane = page.locator('[data-waveform-state]');
  const rail = page.getByLabel('Timeline scroll', { exact: true });
  await rail.evaluate(element => { element.scrollLeft = 5 * 18; });
  await expect(lane).toHaveAttribute('data-start-frame', '5');
  await verifyStoppedWaveform(page, project, 108);
  const box = (await timeline.boundingBox())!;
  // The layer list divider covers the first pixels of the frames (Dec 3), so point a little further in.
  await page.mouse.move(box.x + 12, box.y + 10);
  await page.mouse.wheel(0, -100);
  await verifyStoppedWaveform(page, project, 144);
  await rail.evaluate(element => { element.scrollLeft = 11 * 24; });
  await expect(lane).toHaveAttribute('data-start-frame', '11');
  await verifyStoppedWaveform(page, project, 0);

  const expected = structuredClone(project);
  delete expected.audioClips![0].playbackFrames;
  const clear = page.getByRole('menuitem', { name: 'Clear audio stop: Tone', exact: true });
  await openTimelineAudioMenu(timeline, { x: 8, y: 40 });
  await clear.click();
  await expect(page.locator('[data-waveform-stop-frame]')).toHaveCount(0);
  await expect(page.locator('[data-layer-audio-stop-frame]')).toHaveCount(0);
  expect(await recovery(page)).toEqual(expected);
  await timeline.press('Control+z');
  await verifyStoppedWaveform(page, project, 0);
  const mix = page.getByRole('slider', { name: 'Audio waveform timeline position' });
  await openTimelineAudioMenu(mix, { x: 8, y: 16 });
  await clear.click();
  expect(await recovery(page)).toEqual(expected);
  await timeline.press('Control+z');
  expect(await recovery(page)).toEqual(project);
  await verifyStoppedWaveform(page, project, 0);
});

for (const { locked, keyframe } of [
  { locked: false, keyframe: false }, { locked: false, keyframe: true }, { locked: true, keyframe: true },
]) test(`stops earlier instances of one Library sound across layers${keyframe ? ' from Keyframe Properties' : ''}${locked ? ' with atomic locked-layer rejection' : ''}`, async ({ page }, testInfo) => {
  const { project, bytes } = audioAssetStopFixture(locked, keyframe);
  const license = process.env.SPLASH_TEST_LICENSE;
  test.skip(!license, 'Run with the isolated licensing test fixture.');
  const folder = 'C:/SplashTests/AssetStop.spl';
  await page.addInitScript(({ project, bytes, license, folder }) => {
    if (window !== window.top) return;
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder, manifest: null }));
    Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
      invoke: async (command: string, args?: unknown) => {
        if (command === 'read_license') return license;
        if (command === 'project_audio_read') return Uint8Array.from(bytes).buffer;
        if (command === 'project_operation') return (args as { request: { op: string } }).request.op === 'select' ? folder : false;
        return null;
      },
    });
  }, { project, bytes: [...bytes], license, folder });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const expected = await stopSoundAcrossLayers(page, project, locked, keyframe);
  if (locked) return;
  const waveform = page.getByRole('img', { name: 'Timeline layer audio waveforms', exact: true });
  await expect(waveform).toHaveAttribute('data-layer-audio-state', 'ready');
  await expect(waveform.locator(`[data-layer-audio="${project.layers[0].id}"] .bounds`)).toHaveAttribute('d', 'M54,2H198V26H54Z');
  await page.getByRole('button', { name: 'Control', exact: true }).click();
  await page.getByRole('button', { name: 'Preview saved audio...', exact: true }).click();
  const preview = page.getByRole('dialog', { name: 'Preview audio', exact: true });
  await preview.getByLabel('Use project folder WAV files').check();
  await preview.getByRole('button', { name: 'Prepare audio', exact: true }).click();
  await expect(preview.getByText(/Audio prepared. Playback starts/)).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent('download'), preview.getByRole('button', { name: 'Download prepared WAV', exact: true }).click()]);
  const exported = await readFile((await download.path())!);
  await writeFile(testInfo.outputPath('stopped-asset.wav'), exported);
  const output = decodePcm16Wav(exported);
  expect(output.frames).toBe(8000);
  expect(output.channels).toHaveLength(1);
  let error = 0;
  for (let i = 0; i < output.frames; i++) {
    const age = (i - 1000) % 2000;
    const first = i >= 1000 && i < 3667 ? .125 * Math.min(1, age / 799) * Math.min(1, (1999 - age) / 199) : 0;
    const second = i >= 1667 && i < 3667 ? .0625 : 0;
    const scene = i >= 2000 && i < 3667 ? .0625 : 0;
    const restart = i >= 3667 && i < 7667 ? .125 : 0;
    const distinct = i >= 3000 && i < 7000 ? .03125 : 0;
    error = Math.max(error, Math.abs(output.channels[0][i] - (first + second + scene + restart + distinct)));
  }
  expect(error).toBeLessThan(1 / 32768);
  expect(await recovery(page)).toEqual(expected);
});

test('stops a layered audio clip during a repeat without changing retained faded samples', async ({ page }, testInfo) => {
  const { project, bytes } = audioClipStopFixture();
  const license = process.env.SPLASH_TEST_LICENSE;
  test.skip(!license, 'Run with the isolated licensing test fixture.');
  const folder = 'C:/SplashTests/AudioStop.spl';
  await page.addInitScript(({ project, bytes, license, folder }) => {
    if (window !== window.top) return;
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder, manifest: null }));
    Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
      invoke: async (command: string, args?: unknown) => {
        if (command === 'read_license') return license;
        if (command === 'project_audio_read') return Uint8Array.from(bytes).buffer;
        if (command === 'project_operation') return (args as { request: { op: string } }).request.op === 'select' ? folder : false;
        return null;
      },
    });
  }, { project, bytes: [...bytes], license, folder });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const expected = await stopClipDuringRepeat(page, project);
  const wave = page.getByRole('img', { name: 'Timeline layer audio waveforms', exact: true });
  await expect(wave).toHaveAttribute('data-layer-audio-state', 'ready');
  await expect(wave.locator('.bounds')).toHaveAttribute('d', 'M54,2H198V26H54Z');
  await page.getByRole('button', { name: 'Control', exact: true }).click();
  await page.getByRole('button', { name: 'Preview saved audio...', exact: true }).click();
  const preview = page.getByRole('dialog', { name: 'Preview audio', exact: true });
  await preview.getByLabel('Use project folder WAV files').check();
  await preview.getByRole('button', { name: 'Prepare audio', exact: true }).click();
  await expect(preview.getByText(/Audio prepared. Playback starts/)).toBeVisible();
  const [download] = await Promise.all([
    page.waitForEvent('download'), preview.getByRole('button', { name: 'Download prepared WAV', exact: true }).click(),
  ]);
  const exported = await readFile((await download.path())!);
  await writeFile(testInfo.outputPath('stopped-clip.wav'), exported);
  const output = decodePcm16Wav(exported);
  expect(output.frames).toBe(8000);
  const source = output.channels[0];
  let maxError = 0;
  for (let sample = 0; sample < source.length; sample++) {
    const age = (sample - 1000) % 2000;
    const value = sample < 1000 || sample >= 3667 ? 0 : .125 * Math.min(1, age / 799) * Math.min(1, (1999 - age) / 199);
    maxError = Math.max(maxError, Math.abs(source[sample] - value));
  }
  expect(maxError).toBeLessThan(1 / 32768);
  expect(await recovery(page)).toEqual(expected);
  await preview.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await page.getByRole('button', { name: 'Control', exact: true }).click();
  await page.getByRole('button', { name: 'Edit audio clips...', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Edit audio clips', exact: true });
  await expect(editor.getByText('Playback stops before frame 12.', { exact: true })).toBeVisible();
  await editor.getByRole('button', { name: 'Clear clip 1 playback limit', exact: true }).click();
  expect(await recovery(page)).toEqual(expected);
  await editor.getByRole('button', { name: 'Apply audio clips', exact: true }).click();
  expect(await recovery(page)).toEqual({ ...project, schemaVersion: 82 });
});

for (const mode of ['timeline', 'keyframe', 'high-rate'] as const) test(mode === 'keyframe'
  ? 'previews a single saved audio clip from Keyframe Properties on a locked layer'
  : mode === 'high-rate' ? 'previews a one-sample 96 kHz clip from its timeline context'
  : 'previews a single saved audio clip from its timeline context', async ({ page }, testInfo) => {
  const { project, bytes, source } = mode === 'high-rate' ? highRateClipAuditionFixture() : timelineClipAuditionFixture(mode === 'keyframe');
  const license = process.env.SPLASH_TEST_LICENSE;
  const folder = 'C:/SplashTests/ClipAudition.spl';
  await page.addInitScript(({ project, bytes, folder, license }) => {
    if (window !== window.top) return;
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder, manifest: null }));
    Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
      invoke: async (command: string, args?: unknown) => {
        if (command === 'project_audio_read') return Uint8Array.from(bytes).buffer;
        if (command === 'read_license') return license;
        if (command === 'project_operation') return (args as {request:{op:string}}).request.op === 'select' ? folder : false;
        return null;
      },
    });
  }, { project, bytes: [...bytes], folder, license });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  if (mode === 'high-rate') {
    const { timeline, preview } = await prepareHighRateClipAudition(page, project);
    const download = page.waitForEvent('download');
    await preview.getByRole('button', { name: 'Download prepared WAV', exact: true }).click();
    const exported = await readFile((await (await download).path())!);
    const pcm = decodePcm16Wav(exported);
    expect(pcm).toMatchObject({ frames: 4000, sampleRate: 96000 });
    expect(pcm.channels[0].every((sample, index) => sample === (index === 0 ? .25 : 0))).toBe(true);
    await writeFile(testInfo.outputPath('impulse.wav'), exported);
    await playHighRateClipAudition(page, preview);
    await expect(timeline).toBeFocused();
    expect(await recovery(page)).toEqual(project);
  } else await verifyTimelineClipAudition(page, project, source, mode === 'keyframe');
});

test('saves and downloads an audio-only Opus soundtrack for the full timeline and a selected range', async ({ page }, testInfo) => {
  const license = process.env.SPLASH_TEST_LICENSE;
  test.skip(!license, 'Run with the isolated licensing fixture.');
  const project = newProject();
  Object.assign(project, { schemaVersion: 82, duration: 8, fps: 20 });
  const source = [440, 670].map(frequency => Array.from({ length: 6000 }, (_, i) =>
    Math.round(14000 * Math.sin(2 * Math.PI * frequency * i / 48000)),
  ));
  const wav = pcm16WavFixture(source, 48000), path = 'assets/audio/tone.wav';
  const mono = pcm16WavFixture([source[0]], 48000), monoPath = 'assets/audio/mono.wav';
  project.assets = [{ id: 'tone', path, audio: { name: 'Tone', format: 'pcm16-wav',
    frames: source[0].length, channels: 2, sampleRate: 48000 } },
    { id: 'mono', path: monoPath, audio: { name: 'Mono', format: 'pcm16-wav',
      frames: source[0].length, channels: 1, sampleRate: 48000 } }];
  const cue = { id: 'repeat', assetId: 'tone', startFrame: 1, offsetSamples: 400, endSamples: 5200, gain: .4 };
  project.audioClips = [{ ...cue, repeatCount: 2 }, { ...cue, id: 'overlap', assetId: 'mono', startFrame: 2, gain: .2 }];
  const folder = 'C:/SplashTests/OpusAudio.spl';
  const files: Record<string, number[]> = { [path]: [...wav], [monoPath]: [...mono] };
  await page.addInitScript(({ project, files, license, folder }) => {
    if (window !== window.top) return;
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder, manifest: null }));
    const Native = AudioEncoder;
    const opuses: AudioEncoderConfig[] = [];
    Reflect.set(window, 'audioOnlyOpusConfigs', opuses);
    globalThis.AudioEncoder = class extends Native {
      override configure(config: AudioEncoderConfig) {
        if (config.codec === 'opus') opuses.push(config);
        super.configure(config);
      }
    };
    const save = { handle: undefined as FileSystemFileHandle | undefined,
      opens: 0, closes: 0, aborts: 0, hold: false, release: undefined as (() => void) | undefined,
      name: '', types: undefined as unknown, activated: false };
    Reflect.set(window, 'opusSave', save);
    Reflect.set(window, 'showSaveFilePicker', async (options: { suggestedName: string; types: unknown }) => {
      save.name = options.suggestedName;
      save.types = options.types;
      save.activated = navigator.userActivation.isActive;
      save.handle ??= await (await navigator.storage.getDirectory()).getFileHandle('soundtrack.opus', { create: true });
      return { async createWritable() {
        save.opens++;
        const file = await save.handle!.createWritable();
        return new WritableStream({
          async write(bytes: Uint8Array<ArrayBuffer>) {
            await file.write(bytes);
            if (save.hold) await new Promise<void>(resolve => { save.release = resolve; });
          },
          async abort(reason) { save.aborts++; await file.abort(reason); },
          async close() { await file.close(); save.closes++; },
        });
      } };
    });
    Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
      invoke: async (command: string, args?: unknown) => {
        if (command === 'read_license') return license;
        if (command === 'project_audio_read') return Uint8Array.from(files[(args as { owner: {path:string} }).owner.path]).buffer;
        if (command === 'project_operation') return (args as {request:{op:string}}).request.op === 'select' ? folder : false;
        return null;
      },
    });
  }, { project, files, license, folder });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const original = await recovery(page);
  await page.getByLabel('Layers to select from', { exact: true }).selectOption('visible');
  const timeline = page.getByLabel('Timeline frames', { exact: true });
  await timeline.click({ position: { x: 2 * 18 + 9, y: 40 } });
  await timeline.click({ position: { x: 5 * 18 + 9, y: 40 }, modifiers: ['Shift'] });
  const settings = await openExportSettings(page);
  await settings.getByLabel('Export format').selectOption('opus', { timeout: 4000 });
  await settings.getByRole('button', { name: 'Prepare Opus audio…', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Preview audio', exact: true });
  await expect(dialog.getByLabel('Audio output sample rate')).toHaveValue('48000');
  await dialog.getByLabel('Use project folder WAV files').check();
  const prepare = async () => {
    await dialog.getByRole('button', { name: 'Prepare audio', exact: true }).click();
    await expect(dialog.getByText(/Audio prepared. Playback starts/)).toBeVisible();
  };
  const download = dialog.getByRole('button', { name: 'Download prepared Opus', exact: true });
  const save = dialog.getByRole('button', { name: 'Save prepared Opus to file...', exact: true });
  const bitrate = dialog.getByLabel('Opus target bitrate', { exact: true });
  await expect(bitrate).toHaveValue('128000', { timeout: 4000 });
  const savedFile = () => page.evaluate(async () => {
    const state = Reflect.get(window, 'opusSave');
    return {
      data: [...new Uint8Array(await (await state.handle.getFile()).arrayBuffer())],
      opens: state.opens, closes: state.closes, aborts: state.aborts, name: state.name,
      types: state.types, activated: state.activated,
    } as { data: number[]; opens: number; closes: number; aborts: number; name: string; types: unknown; activated: boolean };
  });
  let downloads = 0;
  page.on('download', () => { downloads++; });
  for (const selected of [false, true]) {
    if (selected) {
      await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
      await openExportSettings(page);
      await settings.getByLabel('Export format').selectOption('opus');
      await settings.getByRole('button', { name: 'Prepare selected Opus audio…', exact: true }).click();
      await expect(dialog.getByLabel('Audio range first frame')).toHaveValue('3');
      await expect(dialog.getByLabel('Audio range last frame')).toHaveValue('6');
      await dialog.getByLabel('Use project folder WAV files').check();
    }
    await prepare();
    let defaultBytes: number | undefined;
    if (!selected) {
      const pending = page.waitForEvent('download');
      await download.click();
      defaultBytes = (await readFile((await (await pending).path())!)).length;
      await expect(dialog.getByRole('status')).toContainText('128 kbps');
    }
    const target = selected ? 64000 : 256000;
    await bitrate.selectOption(String(target));
    await expect(save).toBeEnabled({ timeout: 4000 });
    const downloadsBeforeSave = downloads;
    if (selected) {
      const previous = await savedFile();
      await page.evaluate(() => {
        const original = AudioEncoder.isConfigSupported;
        Reflect.set(window, 'restoreOpusEncoder', () => { AudioEncoder.isConfigSupported = original; });
        AudioEncoder.isConfigSupported = config => config.codec === 'opus'
          ? Promise.resolve({ supported: true, config: { ...config, bitrate: 128000 } })
          : original.call(AudioEncoder, config);
      });
      await save.click();
      await expect(dialog.getByRole('alert')).toContainText('Opus configuration is unsupported');
      expect(await savedFile()).toEqual(previous);
      await page.evaluate(() => Reflect.get(window, 'restoreOpusEncoder')());
      await page.evaluate(() => { Reflect.get(window, 'opusSave').hold = true; });
      await save.click();
      await expect.poll(() => page.evaluate(() => typeof Reflect.get(window, 'opusSave').release)).toBe('function');
      await dialog.getByRole('button', { name: 'Cancel Opus export', exact: true }).click();
      await page.evaluate(() => {
        const state = Reflect.get(window, 'opusSave');
        state.hold = false;
        state.release();
      });
      await expect(dialog.getByRole('alert')).toContainText('Audio export cancelled.');
      const cancelled = await savedFile();
      expect(cancelled).toEqual({ ...previous, opens: 2, aborts: 1 });
    }
    await save.click();
    await expect(dialog.getByRole('status')).toContainText('Opus file saved');
    await expect(dialog.getByRole('status')).toContainText(`${target / 1000} kbps`);
    const saved = await savedFile();
    expect(saved).toMatchObject({
      opens: selected ? 3 : 1, closes: selected ? 2 : 1, aborts: selected ? 1 : 0,
      activated: true, name: 'splash-audio.opus',
      types: [{ description: 'Ogg Opus audio', accept: { 'audio/ogg': ['.opus'] } }],
    });
    expect(downloads).toBe(downloadsBeforeSave);
    await writeFile(testInfo.outputPath(selected ? 'saved-selected.opus' : 'saved-full.opus'), Buffer.from(saved.data));
    const ready = page.waitForEvent('download');
    await download.click();
    const received = await ready;
    expect(received.suggestedFilename()).toBe('splash-audio.opus');
    const file = testInfo.outputPath(selected ? 'selected.opus' : 'full.opus');
    await received.saveAs(file);
    const audioBytes = await readFile(file);
    expect(audioBytes.equals(Buffer.from(saved.data))).toBe(true);
    if (defaultBytes !== undefined) expect(audioBytes.length).toBeGreaterThan(defaultBytes);
    expect(await page.evaluate(() => Reflect.get(window, 'audioOnlyOpusConfigs').at(-1))).toMatchObject({
      codec: 'opus', numberOfChannels: 2, sampleRate: 48000, bitrate: target,
    });
    const bytes = audioBytes.toString('base64');
    const decoded = await page.evaluate(async ({ bytes, source, selected }) => {
      const raw = Uint8Array.from(atob(bytes), value => value.charCodeAt(0));
      const audio = await new OfflineAudioContext(2, 1, 48000).decodeAudioData(raw.buffer);
      const begin = selected ? 4800 : 0;
      let silence = 0, tail = 0;
      const errors = source.map((plane, channel) => {
        const pcm = audio.getChannelData(channel);
        let error = 0, energy = 0;
        for (let index = 0; index < pcm.length; index++) {
          const at = begin + index;
          if (at < 1600) silence = Math.max(silence, Math.abs(pcm[index]));
          if (at > 12700) tail = Math.max(tail, Math.abs(pcm[index]));
          if (index < 400 || [2400,4800,7200,9600,12000].some(boundary => Math.abs(boundary - at) < 320)) continue;
          let expected = 0;
          if (at >= 2400 && at < 12000) expected += plane[400 + (at - 2400) % 4800] / 32768 * .4;
          if (at >= 4800 && at < 9600) expected += source[0][400 + at - 4800] / 32768 * .2;
          error += (pcm[index] - expected) ** 2;
          energy += expected ** 2;
        }
        return Math.sqrt(error / energy);
      });
      return { frames: audio.length, channels: audio.numberOfChannels, rate: audio.sampleRate, errors, silence, tail };
    }, { bytes, source, selected });
    expect(decoded).toMatchObject({ frames: selected ? 9600 : 19200, channels: 2, rate: 48000 });
    for (const error of decoded.errors) expect(error).toBeLessThan(.16);
    expect(decoded.silence).toBeLessThan(.008);
    expect(decoded.tail).toBeLessThan(.008);
  }
  expect(await recovery(page)).toEqual(original);
});

for (const loopToEnd of [false, true]) {
 test(`cuts ${loopToEnd ? 'scene-end loops' : 'finite repeats'} at a frame-aligned repeat restart`, async ({ page }) => {
  const license = process.env.SPLASH_TEST_LICENSE;
  test.skip(!license, 'Run with the isolated licensing fixture.');
  const { project, bytes } = audioFadeFixture();
  project.fps = 20;
  const clip = project.audioClips![0];
  Object.assign(clip, {
   startFrame: 1, endSamples: 2000, repeatCount: 3, loopToEnd,
   ...(loopToEnd ? {} : { layerId: project.layers[0].id }),
   fadeInSamples: 80, fadeOutSamples: 100,
   volumeEnvelope: [{ sample: 0, gain: .5 }, { sample: 1200, gain: 1 }],
   balanceEnvelope: [{ sample: 0, balance: -1 }, { sample: 1300, balance: 1 }],
  });
  const folder = 'C:/SplashTests/RepeatCut.spl';
  await page.addInitScript(({ project, bytes, folder, license }) => {
   if (window !== window.top) return;
   localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder, manifest: null }));
   Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
    invoke: async (command: string, args?: unknown) => {
     if (command === 'read_license') return license;
     if (command === 'project_audio_read') return Uint8Array.from(bytes).buffer;
     if (command === 'project_operation') return (args as { request: { op: string } }).request.op === 'select' ? folder : false;
     return null;
    } });
  }, { project, bytes: [...bytes], folder, license });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const timeline = page.getByLabel('Timeline frames', { exact: true });
  const surface = loopToEnd ? page.getByRole('slider', { name: 'Audio waveform timeline position' }) : timeline;
  const menuAt = (frame: number) => openTimelineAudioMenu(surface, { x: frame * 18 + 8, y: loopToEnd ? 16 : 40 });
  const wave = async (rate: number) => {
   await page.getByRole('button', { name: 'Control', exact: true }).click();
   await page.getByRole('button', { name: 'Preview saved audio...', exact: true }).click();
   const dialog = page.getByRole('dialog');
   await dialog.getByLabel('Audio output sample rate').selectOption(String(rate), { timeout: 5000 });
   await dialog.getByLabel('Use project folder WAV files').check();
   await dialog.getByRole('button', { name: 'Prepare audio', exact: true }).click();
   await expect(dialog.getByText(/Audio prepared. Playback starts/)).toBeVisible();
   const ready = page.waitForEvent('download');
   await dialog.getByRole('button', { name: 'Download prepared WAV', exact: true }).click();
   const output = await readFile((await (await ready).path())!);
   await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
   return output;
  };
  const original = await recovery(page);
  const before = [await wave(8000), await wave(48000)];
  await menuAt(4);
  await page.getByRole('menuitem', { name: 'Split audio', exact: true }).click();
  const splitInside = await recovery(page) as Project;
  const [head, continuation] = splitInside.audioClips!;
  expect(head).toEqual({ ...clip, playbackWindowFrames: 3 });
  expect(continuation).toEqual({ ...clip, id: continuation.id, startFrame: 4, playbackOffsetFrames: 3 });
  expect(await wave(8000)).toEqual(before[0]);
  expect(await wave(48000)).toEqual(before[1]);
  await timeline.press('Control+z');
  await expect.poll(() => recovery(page)).toEqual(original);
  const expectedLeft = { ...clip, repeatCount: 1 };
  delete expectedLeft.loopToEnd;
  const edge = loopToEnd ? 'start' : 'end';
  await menuAt(5);
  await page.getByRole('menuitem', { name: `Trim audio ${edge} here`, exact: true }).click();
  expect((await recovery(page) as Project).audioClips).toEqual([
   loopToEnd ? { ...clip, startFrame: 5 } : expectedLeft,
  ]);
  await timeline.press('Control+z');
  await expect.poll(() => recovery(page)).toEqual(original);
  await menuAt(5);
  await page.getByRole('menuitem', { name: 'Split audio', exact: true }).click({ timeout: 3500 });
  const after = await recovery(page) as Project;
  const [left, right] = after.audioClips!;
  expect(left).toEqual(expectedLeft);
  expect(right.id).not.toBe(clip.id);
  expect(right).toEqual({ ...clip, id: right.id, startFrame: 5, repeatCount: loopToEnd ? 3 : 2 });
  const result = [await wave(8000), await wave(48000)];
  for (const [index, file] of result.entries()) {
   expect(file.equals(before[index])).toBe(true);
   const decoded = await page.evaluate(async data => {
    const audio = await new OfflineAudioContext(2, 1, data.rate).decodeAudioData(Uint8Array.from(data.bytes).buffer);
    return { frames: audio.length, channels: audio.numberOfChannels, peak: Math.max(...audio.getChannelData(0).slice(0, data.rate / 2)) };
   }, { bytes: [...file], rate: index === 0 ? 8000 : 48000 });
   expect(decoded.frames).toBe(project.duration * (index === 0 ? 8000 : 48000) / project.fps);
   expect(decoded.channels).toBe(2);
   expect(decoded.peak).toBeGreaterThan(.03);
  }
  await timeline.press('Control+z');
  await expect.poll(() => recovery(page)).toEqual(original);
  await timeline.press('Control+Shift+z');
  await expect.poll(() => recovery(page)).toEqual(after);
 });
}

test('mutes and solos an audio clip directly from the timeline and exports the chosen mix', async ({ page }) => {
 const { project, bytes } = timelineMixControlFixture(), folder = 'C:/SplashTests/TimelineMix.spl';
 const license = process.env.SPLASH_TEST_LICENSE;
 test.skip(!license, 'Run with the isolated licensing fixture.');
 await page.addInitScript(({ project, bytes, folder, license }) => {
  if (window !== window.top) return;
  localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder, manifest: null }));
  Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
   invoke: async (command: string, args?: unknown) => command === 'project_operation' ?
    ((args as { request: { op: string } }).request.op === 'select' ? folder : false) :
    command === 'read_license' ? license : command === 'project_audio_read' ? Uint8Array.from(bytes).buffer : null });
 }, { project, bytes: [...bytes], folder, license });
 await page.goto('/');
 await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
 await toggleTimelineClipMix(page, project, async (first, second) => {
  await page.getByRole('button', { name: 'Control', exact: true }).click();
  await page.getByRole('button', { name: 'Preview saved audio...', exact: true }).click();
  await page.getByLabel('Use project folder WAV files').check();
  await page.getByRole('button', { name: 'Prepare audio', exact: true }).click();
  await expect(page.getByText(/Audio prepared. Playback starts/)).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download prepared WAV', exact: true }).click();
  const wav = [...await readFile((await (await download).path())!)];
  const decoded = await page.evaluate(async ({ wav, first, second }) => {
   const audio = await new OfflineAudioContext(1, 1, 8000).decodeAudioData(Uint8Array.from(wav).buffer);
   const samples = audio.getChannelData(0);
   let error = 0, silence = 0;
   for (let sample = 0; sample < samples.length; sample++) {
    const expected = (first && sample >= 1000 && sample < 5000 ? .125 : 0) +
     (second && sample >= 2000 && sample < 4000 ? .25 : 0);
    error = Math.max(error, Math.abs(samples[sample] - expected));
    if (expected === 0) silence = Math.max(silence, Math.abs(samples[sample]));
   }
   return { rate: audio.sampleRate, frames: audio.length, channels: audio.numberOfChannels, error, silence };
  }, { wav, first, second });
  expect(decoded).toMatchObject({ rate: 8000, frames: 8000, channels: 1, silence: 0 });
  expect(decoded.error).toBeLessThan(1 / 32768);
  await page.getByRole('dialog').getByRole('button', { name: 'Close dialog', exact: true }).click();
 });
});

test('duplicates audio to another layer with one shared asset and exact overlap', async ({ page }) => {
 const { project, bytes } = audioFadeFixture(), folder = 'C:/SplashTests/DuplicateClip.spl';
 const license = process.env.SPLASH_TEST_LICENSE;
 test.skip(!license, 'Run with the isolated licensing fixture.');
 Object.assign(project.audioClips![0], {
  layerId: project.layers[0].id, fadeInSamples: 100, fadeOutSamples: 101,
  volumeEnvelope: [{ sample: 0, gain: .5 }, { sample: 1000, gain: 1 }],
 });
 const destination = newLayer('Destination audio'), locked = newLayer('Locked audio');
 destination.keys.push({ frame: 6, shapes: [] });
 locked.locked = true;
 project.layers.unshift(destination, locked);
 await page.addInitScript(({ project, bytes, folder, license }) => {
  if (window !== window.top) return;
  localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder, manifest: null }));
  Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
   invoke: async (command: string, args?: unknown) => command === 'project_operation' ?
    ((args as { request: { op: string } }).request.op === 'select' ? folder : false) :
    command === 'read_license' ? license :
    command === 'project_audio_read' ? Uint8Array.from(bytes).buffer : null });
 }, { project, bytes: [...bytes], folder, license });
 await page.goto('/');
 await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
 const expected = await duplicateAudioClipFromTimeline(page, project, false, destination.id);
 await page.getByRole('button', { name: 'Control', exact: true }).click();
 await page.getByRole('button', { name: 'Preview saved audio...', exact: true }).click();
 await page.getByLabel('Use project folder WAV files').check();
 await page.getByRole('button', { name: 'Prepare audio', exact: true }).click();
 await expect(page.getByText(/Audio prepared. Playback starts/)).toBeVisible();
 const download = page.waitForEvent('download');
 await page.getByRole('button', { name: 'Download prepared WAV', exact: true }).click();
 const exported = [...await readFile((await (await download).path())!)];
 const decoded = await page.evaluate(async bytes => {
  const audio = await new OfflineAudioContext(1, 1, 8000).decodeAudioData(Uint8Array.from(bytes).buffer);
  const samples = audio.getChannelData(0);
  let error = 0;
  for (let i = 0; i < samples.length; i++) {
   let value = 0;
   for (const start of [1000, 2000]) {
    if (i < start || i >= start + 4000) continue;
    const phase = (i - start) % 2000;
    const fade = Math.min(phase / 99, (1999 - phase) / 100, 1);
    const envelope = Math.min(.5 + phase / 2000, 1);
    value += .125 * fade * envelope;
   }
   error = Math.max(error, Math.abs(samples[i] - value));
  }
  return { frames: audio.length, channels: audio.numberOfChannels, rate: audio.sampleRate, error };
 }, exported);
 expect(decoded).toMatchObject({ frames: 8000, channels: 1, rate: 8000 });
 expect(decoded.error).toBeLessThanOrEqual(1 / 32768);
 expect(await recovery(page)).toEqual(expected);
});

test('moves an audio clip to the playhead with retained trim and export timing',async({page})=>{
 const {project,bytes}=audioFadeFixture(),folder='C:/SplashTests/ClipPosition.spl',license=process.env.SPLASH_TEST_LICENSE;
 project.layers[0].keys.push({frame:3,shapes:[]},{frame:6,shapes:[]});
 project.audioClips![0].layerId=project.layers[0].id;
 await page.addInitScript(({project,bytes,folder,license})=>{
  if(window!==window.top)return;localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder,manifest:null}));
  Reflect.set(window,'__TAURI_INTERNALS__',{metadata:{currentWindow:{label:'main'}},invoke:async(command:string,args?:unknown)=>command==='project_operation'?((args as {request:{op:string}}).request.op==='select'?folder:false):command==='read_license'?license:command==='project_audio_read'?Uint8Array.from(bytes).buffer:null});
 },{project,bytes:[...bytes],folder,license});
 await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
 const moved=await moveAudioClipFromTimeline(page,project),timeline=page.getByLabel('Timeline frames',{exact:true});
 const verifyOutput = async (gain: number) => {
  await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Preview saved audio...',exact:true}).click();
  await page.getByLabel('Use project folder WAV files').check();await page.getByRole('button',{name:'Prepare audio',exact:true}).click();await expect(page.getByText(/Audio prepared. Playback starts/)).toBeVisible();
  const pending=page.waitForEvent('download');await page.getByRole('button',{name:'Download prepared WAV',exact:true}).click();const bytesOut=await readFile((await (await pending).path())!);
  const actual=await page.evaluate(async ({bytes,gain})=>{const context=new OfflineAudioContext(1,1,8000),buffer=await context.decodeAudioData(Uint8Array.from(bytes).buffer);let error=0;buffer.getChannelData(0).forEach((value,i)=>{error=Math.max(error,Math.abs(value-(i>=2000&&i<6000?gain:0)));});return {frames:buffer.length,rate:buffer.sampleRate,error};},{bytes:[...bytesOut],gain});
  expect(actual).toMatchObject({frames:8000,rate:8000});expect(actual.error).toBeLessThan(1/32768);
  await page.getByRole('dialog').getByRole('button',{name:'Close dialog',exact:true}).click();
 };
 await verifyOutput(.125);
 await timeline.press('Control+z');await timeline.press('Home');
 const expected=await moveAudioClipToPlayhead(page);expect(expected).toEqual(moved);
 // The moved clip plays alone: a keyframe holds one sound since Dec 3.
 await verifyOutput(.125);expect(await recovery(page)).toEqual(expected);
});

test('protects audio-only exports from clipping and exports the corrected draft mix',async({page})=>{
 const {project,bytes}=audioClippingFixture(),folder='C:/SplashTests/Clipping.spl',license=process.env.SPLASH_TEST_LICENSE;
 await page.addInitScript(({project,bytes,folder,license})=>{
  if(window!==window.top)return;localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder,manifest:null}));
  Reflect.set(window,'__TAURI_INTERNALS__',{metadata:{currentWindow:{label:'main'}},invoke:async(command:string,args?:unknown)=>command==='project_operation'?((args as {request:{op:string}}).request.op==='select'?folder:false):command==='read_license'?license:command==='project_audio_read'?Uint8Array.from(bytes).buffer:null});
 },{project,bytes:[...bytes],folder,license});
 await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
 await rejectClippedAudioExport(page);
 const expected=await reduceDraftClipping(page);
 await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Preview saved audio...',exact:true}).click();
 await page.getByLabel('Use project folder WAV files').check();await page.getByRole('button',{name:'Prepare audio',exact:true}).click();await expect(page.getByText(/Audio prepared. Playback starts/)).toBeVisible();
 const guard=page.getByRole('checkbox',{name:'Stop export if the mix clips',exact:true});
 await expect(guard).not.toBeChecked();await guard.check();
 const pending=page.waitForEvent('download');await page.getByRole('button',{name:'Download prepared WAV',exact:true}).click();const exported=await readFile((await (await pending).path())!),output=decodePcm16Wav(exported);
 expect(output.frames).toBe(8000);expect(output.channels).toHaveLength(1);
 for(let i=0;i<8000;i++){const value=i<1000||i>=5000?0:.99;expect(Math.abs(output.channels[0][i]-value)).toBeLessThanOrEqual(1/32768);}
 const decoded=await page.evaluate(async bytes=>{
  const context=new OfflineAudioContext(1,1,8000),buffer=await context.decodeAudioData(Uint8Array.from(bytes).buffer),samples=buffer.getChannelData(0);let error=0;
  for(let i=0;i<samples.length;i++){const value=i<1000||i>=5000?0:.99;error=Math.max(error,Math.abs(samples[i]-value));}
  return {frames:buffer.length,channels:buffer.numberOfChannels,rate:buffer.sampleRate,error};
 },[...exported]);expect(decoded).toMatchObject({frames:8000,channels:1,rate:8000});expect(decoded.error).toBeLessThan(1/32768);
 expect(await recovery(page)).toEqual(expected);
});

for (const shifted of [false, true]) test(shifted
 ? 'deleting frames before owned audio removes the extra silent export tail'
 : 'removing artwork tail retains repeated audio and exported duration',async({page},testInfo)=>{
 const {project,bytes}=shifted ? shiftedAudioTailFixture() : audioTailFixture();
 const folder='C:/SplashTests/AudioTail.spl',license=process.env.SPLASH_TEST_LICENSE;
 await page.addInitScript(({project,bytes,folder,license})=>{
  if(window!==window.top)return;localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder,manifest:null}));
  Reflect.set(window,'__TAURI_INTERNALS__',{metadata:{currentWindow:{label:'main'}},invoke:async(command:string,args?:unknown)=>command==='project_operation'?((args as {request:{op:string}}).request.op==='select'?folder:false):command==='read_license'?license:command==='project_audio_read'?Uint8Array.from(bytes).buffer:null});
 },{project,bytes:[...bytes],folder,license});
 await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
 const expected=shifted ? await removeFramesBeforeAudio(page,project) : await removeArtworkTail(page);
 await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Preview saved audio...',exact:true}).click();
 await page.getByLabel('Use project folder WAV files').check();await page.getByRole('button',{name:'Prepare audio',exact:true}).click();await expect(page.getByText(/Audio prepared. Playback starts/)).toBeVisible();
 const pending=page.waitForEvent('download');await page.getByRole('button',{name:'Download prepared WAV',exact:true}).click();const exported=await readFile((await (await pending).path())!),output=decodePcm16Wav(exported);
 expect(output.frames).toBe(7000);expect(output.channels).toHaveLength(1);
 const startSample=shifted?3000:1000;
 for(let i=0;i<7000;i++){const value=i<startSample?0:.125;expect(Math.abs(output.channels[0][i]-value)).toBeLessThanOrEqual(1/32768);}
 const decoded=await page.evaluate(async ({bytes,startSample})=>{
  const context=new OfflineAudioContext(1,1,8000),buffer=await context.decodeAudioData(Uint8Array.from(bytes).buffer),samples=buffer.getChannelData(0);let error=0;
  for(let i=0;i<samples.length;i++){const value=i<startSample?0:.125;error=Math.max(error,Math.abs(samples[i]-value));}
  return {frames:buffer.length,channels:buffer.numberOfChannels,rate:buffer.sampleRate,error};
 },{bytes:[...exported],startSample});expect(decoded).toMatchObject({frames:7000,channels:1,rate:8000});expect(decoded.error).toBeLessThan(1/32768);
 if (shifted) await writeFile(testInfo.outputPath('shifted-audio.wav'),exported);
 expect(await recovery(page)).toEqual(expected);
});

test('full-clip fade presets preserve trims repeats and decoded export levels',async({page})=>{
 const {project,bytes}=audioFadeFixture(),folder='C:/SplashTests/FadePreset.spl',license=process.env.SPLASH_TEST_LICENSE;
 await page.addInitScript(({project,bytes,folder,license})=>{
  if(window!==window.top)return;localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder,manifest:null}));
  Reflect.set(window,'__TAURI_INTERNALS__',{metadata:{currentWindow:{label:'main'}},invoke:async(command:string,args?:unknown)=>command==='project_operation'?((args as {request:{op:string}}).request.op==='select'?folder:false):command==='read_license'?license:command==='project_audio_read'?Uint8Array.from(bytes).buffer:null});
 },{project,bytes:[...bytes],folder,license});
 await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();const expected=await applyAudioFadePreset(page);
 await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Preview saved audio...',exact:true}).click();
 await page.getByLabel('Use project folder WAV files').check();await page.getByRole('button',{name:'Prepare audio',exact:true}).click();await expect(page.getByText(/Audio prepared. Playback starts/)).toBeVisible();
 const pending=page.waitForEvent('download');await page.getByRole('button',{name:'Download prepared WAV',exact:true}).click();const exported=await readFile((await (await pending).path())!),output=decodePcm16Wav(exported);
 expect(output.frames).toBe(8000);expect(output.channels).toHaveLength(1);
 for(let i=0;i<8000;i++){const phase=(i-1000)%2000,value=i<1000||i>=5000?0:.125*phase/1999*(phase<1900?1:(1999-phase)/99);expect(Math.abs(output.channels[0][i]-value)).toBeLessThanOrEqual(1/32768);}
 const decoded=await page.evaluate(async bytes=>{
  const context=new OfflineAudioContext(1,1,8000),buffer=await context.decodeAudioData(Uint8Array.from(bytes).buffer),samples=buffer.getChannelData(0);let error=0;
  for(let i=0;i<samples.length;i++){const phase=(i-1000)%2000,value=i<1000||i>=5000?0:.125*phase/1999*(phase<1900?1:(1999-phase)/99);error=Math.max(error,Math.abs(samples[i]-value));}
  return {frames:buffer.length,channels:buffer.numberOfChannels,rate:buffer.sampleRate,error};
 },[...exported]);expect(decoded).toMatchObject({frames:8000,channels:1,rate:8000});expect(decoded.error).toBeLessThan(1/32768);
 expect(await recovery(page)).toEqual(expected);
});

for (const stereo of [false, true]) test(stereo
 ? 'trims separate stereo source waveforms and exports both exact channels'
 : 'trims a source waveform with pointer and keyboard and exports the exact draft cut', async ({ page }, testInfo) => {
 const { project } = audioFadeFixture(stereo), folder = 'C:/SplashTests/GraphTrim.spl';
 project.fps = 29.97;
 const sourceEnd = Array.from({ length: 11 }, (_, index) => (index - 5) * 2048);
 const source = [Array(3989).fill(16384).concat(sourceEnd)];
 if (stereo) source.push(Array(3989).fill(-8192).concat(sourceEnd.map(sample => sample === 0 ? 0 : -2 * sample)));
 const bytes = pcm16WavFixture(source);
 const license = process.env.SPLASH_TEST_LICENSE;
 test.skip(!license, 'Run with the isolated licensing fixture.');
 await page.addInitScript(({ project, bytes, folder, license }) => {
  if (window !== window.top) return;
  localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder, manifest: null }));
  Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
   invoke: async (command: string, args?: unknown) => command === 'project_operation' ?
    ((args as { request: { op: string } }).request.op === 'select' ? folder : false) :
    command === 'read_license' ? license : command === 'project_audio_read' ? Uint8Array.from(bytes).buffer : null });
 }, { project, bytes: [...bytes], folder, license });
 await page.goto('/');
 await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
 const expected = await trimAudioWaveform(page, project);
 await page.getByRole('button', { name: 'Control', exact: true }).click();
 await page.getByRole('button', { name: 'Preview saved audio...', exact: true }).click();
 await page.getByLabel('Use project folder WAV files').check();
 await page.getByRole('button', { name: 'Prepare audio', exact: true }).click();
 await expect(page.getByText(/Audio prepared. Playback starts/)).toBeVisible();
 const pending = page.waitForEvent('download');
 await page.getByRole('button', { name: 'Download prepared WAV', exact: true }).click();
 const download = await pending;
 const outputPath = testInfo.outputPath('trimmed-source.wav');
 await download.saveAs(outputPath);
 const output = await readFile(outputPath);
 const expectedSamples = source.map(channel => {
  const end = channel.slice(-11);
  return [...end, ...end].map(value => value / 131072);
 });
 const pcm = decodePcm16Wav(output);
 expect(pcm.channels.map(channel => [...channel.slice(801, 823)])).toEqual(expectedSamples);
 const decoded = await page.evaluate(async ({ bytes, samples }) => {
  const context = new OfflineAudioContext(samples.length, 1, 8000);
  const wav = await context.decodeAudioData(Uint8Array.from(bytes).buffer);
  return { frames: wav.length, rate: wav.sampleRate,
   channels: Array.from({ length: wav.numberOfChannels }, (_, index) => {
    const channel = wav.getChannelData(index);
    return channel.slice(0, 801).every(sample => sample === 0) &&
      channel.slice(801, 823).every((sample, i) => Math.abs(sample - samples[index][i]) <= 1 / 32768) &&
      channel.slice(823).every(sample => sample === 0);
   }) };
 }, { bytes: [...output], samples: expectedSamples });
 expect(decoded).toEqual({ frames: 6406, rate: 8000, channels: expectedSamples.map(() => true) });
 expect(await recovery(page)).toEqual(expected);
});

test('separates the left and right scene and layer waveforms without rereading audio', async ({ page }, testInfo) => {
 const { project, bytes } = stereoTimelineWaveformFixture();
 const folder = 'C:/SplashTests/StereoTimelineWaveform.spl', license = process.env.SPLASH_TEST_LICENSE;
 test.skip(!license, 'Run with the isolated licensing fixture.');
 await page.addInitScript(({ project, bytes, folder, license }) => {
  if (window !== window.top) return;
  localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder, manifest: null }));
  let reads = 0;
  Reflect.set(window, 'stereoWaveformReads', () => reads);
  Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
   invoke: async (command: string, args?: unknown) => {
    if (command === 'project_operation') return (args as { request: { op: string } }).request.op === 'select' ? folder : false;
    if (command === 'read_license') return license;
    if (command === 'project_audio_read') { reads++; return Uint8Array.from(bytes).buffer; }
    return null;
   },
  });
 }, { project, bytes: [...bytes], folder, license });
 await page.goto('/');
 await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
 const timeline = await verifyStereoTimelineWaveform(page, () => page.evaluate(() => Reflect.get(window, 'stereoWaveformReads')()));
 await timeline.screenshot({ path: testInfo.outputPath('stereo-timeline-waveforms.png') });
 await page.getByRole('button', { name: 'Control', exact: true }).click();
 await page.getByRole('button', { name: 'Preview saved audio...', exact: true }).click();
 const preview = page.getByRole('dialog', { name: 'Preview audio', exact: true });
 await preview.getByLabel('Use project folder WAV files').check();
 await preview.getByRole('button', { name: 'Prepare audio', exact: true }).click();
 await expect(preview.getByText(/Audio prepared. Playback starts/)).toBeVisible();
 const [download] = await Promise.all([page.waitForEvent('download'),
  preview.getByRole('button', { name: 'Download prepared WAV', exact: true }).click()]);
 await download.saveAs(testInfo.outputPath('stereo-scene.wav'));
 expect(await recovery(page)).toEqual(project);
});

for (const mixed of [false, true]) test(mixed
 ? 'Automatic WAV preserves adjacent 96 kHz points in a mixed-rate project'
 : '96 kHz clips with adjacent envelope points draw both timeline waveforms', async ({ page }, testInfo) => {
 const { project, bytes, second } = mixed ? mixedRateEnvelopeWaveformFixture() : { ...denseEnvelopeWaveformFixture(), second: undefined };
 const folder = 'C:/SplashTests/HighRateWaveform.spl', license = process.env.SPLASH_TEST_LICENSE;
 await page.addInitScript(({ project, bytes, second, folder, license }) => {
  if (window !== window.top) return;
  localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder, manifest: null }));
  Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
   invoke: async (command: string, args?: unknown) => {
    if (command === 'project_operation') return (args as { request: { op: string } }).request.op === 'select' ? folder : false;
    if (command === 'read_license') return license;
    if (command === 'project_audio_read') {
     const sourcePath = (args as { owner: { path: string } }).owner.path;
     return Uint8Array.from(sourcePath === project.assets[1]?.path ? second! : bytes).buffer;
    }
    return null;
   },
  });
 }, { project, bytes: [...bytes], second: second && [...second], folder, license });
 await page.goto('/');
 await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
 await verifyDenseEnvelopeWaveforms(page, project);
 await page.getByRole('button', { name: 'Control', exact: true }).click();
 await page.getByRole('button', { name: 'Preview saved audio...', exact: true }).click();
 const preview = page.getByRole('dialog', { name: 'Preview audio', exact: true });
 await preview.getByLabel('Use project folder WAV files', { exact: true }).check();
 await expect(preview.getByRole('combobox', { name: 'Audio output sample rate', exact: true })).toHaveValue('source');
 await preview.getByRole('button', { name: 'Prepare audio', exact: true }).click();
 await expect(preview.getByText(/Audio prepared. Playback starts/)).toBeVisible();
 const download = page.waitForEvent('download');
 await preview.getByRole('button', { name: 'Download prepared WAV', exact: true }).click();
 const bytesOut = await readFile((await (await download).path())!);
 verifyDenseEnvelopeWav(bytesOut);
 await writeFile(testInfo.outputPath('high-rate.wav'), bytesOut);
 if (mixed) {
  const rate = preview.getByRole('combobox', { name: 'Audio output sample rate', exact: true });
  await expect(rate.locator('option:checked')).toHaveText('Automatic (96000 Hz)');
  await rate.selectOption('48000');
  await preview.getByRole('button', { name: 'Prepare audio', exact: true }).click();
  await expect(preview.getByRole('alert')).toContainText('Volume envelope points are too close');
  await expect(preview.getByRole('button', { name: 'Download prepared WAV', exact: true })).toBeDisabled();
  await rate.selectOption('source');
  await preview.getByLabel('Audio range first frame').fill('7');
  await preview.getByLabel('Audio range last frame').fill('8');
  await preview.getByRole('button', { name: 'Prepare audio', exact: true }).click();
  await expect(preview.getByText(/Audio prepared. Playback starts/)).toBeVisible();
  const selected = page.waitForEvent('download');
  await preview.getByRole('button', { name: 'Download prepared WAV', exact: true }).click();
  const selectedWav = await readFile((await (await selected).path())!);
  verifyDenseEnvelopeWav(selectedWav, true);
  await writeFile(testInfo.outputPath('high-rate-selected.wav'), selectedWav);
 }
 expect(await recovery(page)).toEqual(project);
});

test('exports a prepared 8 kHz selection as 48 kHz Opus', async ({ page }, testInfo) => {
 const { project } = audioFadeFixture();
 project.fps = 29.97;
 project.audioClips![0].repeatCount = 1;
 const license = process.env.SPLASH_TEST_LICENSE;
 test.skip(!license, 'Run with the isolated licensing fixture.');
 const tone = Array.from({ length: 4000 }, (_, i) => Math.round(16384 * Math.sin(2 * Math.PI * 440 * i / 8000)));
 const wav = pcm16WavFixture([tone]);
 await page.addInitScript(({ project, license }) => {
  if (window !== window.top) return;
  localStorage.setItem('splash-license-v1', license!);
  localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
 }, { project, license });
 await page.goto('/');
 await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
 const settings = await openExportSettings(page);
 await prepareSelectedAudioExport(settings, 'opus', 3, 8);
 const dialog = page.getByRole('dialog', { name: 'Preview audio', exact: true });
 await dialog.getByLabel('Audio output sample rate').selectOption('8000');
 await dialog.getByLabel('WAV for assets/audio/tone.wav')
  .setInputFiles({ name: 'tone.wav', mimeType: 'audio/wav', buffer: Buffer.from(wav) });
 await dialog.getByRole('button', { name: 'Prepare audio', exact: true }).click();
 await expect(dialog.getByRole('status')).toContainText('Audio prepared.');
 const publish = dialog.getByRole('button', { name: 'Download prepared Opus', exact: true });
 await expect(publish).toBeEnabled({ timeout: 4000 });
 await dialog.getByRole('checkbox', { name: 'Stop export if the mix clips', exact: true }).check();
 const [opusDownload] = await Promise.all([page.waitForEvent('download'), publish.click()]);
 const opus = testInfo.outputPath('upsampled-selected.opus');
 await opusDownload.saveAs(opus);
 const decoded = await page.evaluate(async bytes => {
  const audio = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(Uint8Array.from(bytes).buffer);
  const samples = audio.getChannelData(0);
  let error = 0, energy = 0;
  for (let i = 3600; i < 7600; i++) {
   const expected = .125 * Math.sin(2 * Math.PI * 440 * (i - 1602 + 2400) / 48000);
   error += (samples[i] - expected) ** 2;
   energy += expected ** 2;
  }
  return { frames: audio.length, rate: audio.sampleRate, channels: audio.numberOfChannels,
   silentLeadIn: samples.slice(0, 800).every(sample => Math.abs(sample) < .005), error: Math.sqrt(error / energy) };
 }, [...await readFile(opus)]);
 expect(decoded).toMatchObject({ frames: 9610, rate: 48000, channels: 1, silentLeadIn: true });
 expect(decoded.error).toBeLessThan(.16);
 const [wavDownload] = await Promise.all([page.waitForEvent('download'),
  dialog.getByRole('button', { name: 'Download prepared WAV', exact: true }).click()]);
 const prepared = decodePcm16Wav(new Uint8Array(await readFile((await wavDownload.path())!)));
 expect(prepared).toMatchObject({ sampleRate: 8000, frames: 1601 });
 expect(prepared.channels[0][269]).toBe(Math.round(tone[402] / 4) / 32768);
 expect(await recovery(page)).toEqual(project);
});

for (const [format, range] of [['wav', 'full'], ['wav', 'selected'], ['opus', 'full'], ['opus', 'selected']] as const)
test(`audio-only ${format === 'wav' ? 'WAV' : 'Opus'} ${range} Stream export matches through Download and Save`, async ({ page }, testInfo) => {
  const label = format === 'wav' ? 'WAV' : 'Opus';
  const selected = range === 'selected';
  const license = process.env.SPLASH_TEST_LICENSE;
  test.skip(!license, 'Run with the isolated licensing fixture.');
  const { project, path, source, bytes } = streamExportFixture();
  await page.addInitScript(({ project, license }) => {
    if (window !== window.top || !license) return;
    localStorage.setItem('splash-license-v1', license);
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
    Reflect.set(window, 'showSaveFilePicker', async (options: { suggestedName: string; types: { accept: Record<string, string[]> }[] }) => {
      const active = navigator.userActivation.isActive;
      const handle = await (await navigator.storage.getDirectory()).getFileHandle(options.suggestedName, { create: true });
      Reflect.set(window, 'streamAudioFile', { active, handle, suggestedName: options.suggestedName, types: options.types });
      return handle;
    });
  }, { project, license });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const settings = await openExportSettings(page);
  if (selected) await prepareSelectedAudioExport(settings, format, 4, 13);
  else {
    await settings.getByLabel('Export format').selectOption(format);
    await settings.getByRole('button', { name: `Prepare ${label} audio…`, exact: true }).click();
  }
  const dialog = page.getByRole('dialog', { name: 'Preview audio', exact: true });
  await expect(dialog.getByLabel('Audio range first frame')).toHaveValue(selected ? '4' : '1');
  await expect(dialog.getByLabel('Audio range last frame')).toHaveValue(selected ? '13' : '14');
  await dialog.getByLabel(`WAV for ${path}`).setInputFiles({
    name: 'stream.wav', mimeType: 'audio/wav', buffer: Buffer.from(bytes),
  });
  await dialog.getByRole('button', { name: 'Prepare audio', exact: true }).click();
  await expect(dialog.getByRole('status')).toContainText('Audio prepared.');
  if (format === 'opus') await dialog.getByLabel('Opus target bitrate').selectOption('256000');
  else await expect(dialog.getByLabel('WAV export precision', { exact: true })).toHaveValue('16');
  const downloads: string[] = [];
  page.on('download', download => downloads.push(download.suggestedFilename()));
  const [download] = await Promise.all([page.waitForEvent('download'),
    dialog.getByRole('button', { name: `Download prepared ${label}`, exact: true }).click()]);
  const filename = `splash-audio.${format}`;
  const downloadPath = testInfo.outputPath(`stream-${range}-download.${format}`);
  await download.saveAs(downloadPath);
  await dialog.getByRole('button', { name: `Save prepared ${label} to file...`, exact: true }).click();
  await expect(dialog.getByRole('status')).toContainText(`${label} file saved.`);
  const saved = await page.evaluate(async () => {
    const { active, handle, suggestedName, types } = Reflect.get(window, 'streamAudioFile') as {
      active: boolean; handle: FileSystemFileHandle; suggestedName: string; types: { accept: Record<string, string[]> }[];
    };
    const file = await handle.getFile();
    return { active, suggestedName, types, bytes: [...new Uint8Array(await file.arrayBuffer())] };
  });
  expect(downloads).toEqual([filename]);
  expect(saved).toMatchObject({
    active: true, suggestedName: filename, types: [{ accept: { [format === 'wav' ? 'audio/wav' : 'audio/ogg']: [`.${format}`] } }],
  });
  const exported = Buffer.from(saved.bytes);
  expect(exported.equals(await readFile(downloadPath))).toBe(true);
  await writeFile(testInfo.outputPath(`stream-${range}-saved.${format}`), exported);
  const first = selected ? 7200 : 0, frames = selected ? 24000 : 33600;
  if (format === 'opus') await verifyStreamOpus(page, saved.bytes, source, first, frames);
  else verifyStreamWav(exported, source, first, frames);
  expect(await recovery(page)).toEqual(project);
});

test('audio-only Opus mixes 96 kHz edits before converting the exact selected range', async ({ page }, testInfo) => {
 const { project, bytes, tone } = selectedHighRateOpusFixture();
 const license = process.env.SPLASH_TEST_LICENSE;
 test.skip(!license, 'Run with the isolated licensing fixture.');
 await page.addInitScript(({ project, license }) => {
  if (window !== window.top) return;
  localStorage.setItem('splash-license-v1', license!);
  localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
  const Native = AudioEncoder;
  window.AudioEncoder = class extends Native {
   override encode(data: AudioData) {
    const samples = new Float32Array(data.numberOfFrames);
    data.copyTo(samples, { planeIndex: 0, format: 'f32-planar' });
    Reflect.set(window, 'highRateOpusInput', Array.from(samples));
    super.encode(data);
   }
  };
 }, { project, license });
 await page.goto('/');
 await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
 const settings = await openExportSettings(page);
 const selectedAction = await prepareSelectedAudioExport(settings, 'opus', 3, 9);
 const dialog = page.getByRole('dialog', { name: 'Preview audio', exact: true });
 await expect(dialog.getByLabel('Audio range first frame')).toHaveValue('3');
 await expect(dialog.getByLabel('Audio range last frame')).toHaveValue('9');
 const select = (wav: Uint8Array) => dialog.getByLabel('WAV for assets/audio/tone.wav')
   .setInputFiles({ name: 'tone.wav', mimeType: 'audio/wav', buffer: Buffer.from(wav) });
 const prepare = dialog.getByRole('button', { name: 'Prepare audio', exact: true });
 const publish = dialog.getByRole('button', { name: 'Download prepared Opus', exact: true });
 await select(pcm16WavFixture([Array(tone.length).fill(24576)], 96000));
 await prepare.click();
 await expect(dialog.getByRole('status')).toContainText('Audio prepared.', { timeout: 4000 });
 await dialog.getByRole('checkbox', { name: 'Stop export if the mix clips', exact: true }).check();
 await publish.click();
 await expect(dialog.getByRole('alert')).toContainText('channel samples would clip (peak 1.500)');
 expect(await page.evaluate(() => Reflect.has(window, 'highRateOpusInput'))).toBe(false);
 await select(bytes);
 await prepare.click();
 await expect(dialog.getByText('48 kHz Opus from the prepared mix', { exact: false })).toBeVisible();
 await page.evaluate(() => {
  const native = OfflineAudioContext.prototype.startRendering;
  // Model a platform filter overshoot without depending on its implementation.
  OfflineAudioContext.prototype.startRendering = async function () {
   OfflineAudioContext.prototype.startRendering = native;
   const rendered = await native.call(this);
   rendered.getChannelData(0)[0] = 1.01;
   return rendered;
  };
 });
 await publish.click();
 await expect(dialog.getByRole('alert')).toContainText('48 kHz conversion would clip');
 expect(await page.evaluate(() => Reflect.has(window, 'highRateOpusInput'))).toBe(false);
 const pending = page.waitForEvent('download');
 await publish.click();
 const encoded = await readFile((await (await pending).path())!);
 const result = await page.evaluate(async ({ encoded, tone }) => {
  const context = new OfflineAudioContext(1, 11211, 48000);
  const buffer = context.createBuffer(1, 22423, 96000);
  const samples = buffer.getChannelData(0);
  samples.set(tone.slice(1).map(sample => sample / 16384), 3204);
  samples[3204] *= .25;
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.connect(context.destination);
  source.start();
  const expected = (await context.startRendering()).getChannelData(0);
  const input = Reflect.get(window, 'highRateOpusInput') as number[];
  const audio = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(Uint8Array.from(encoded).buffer);
  return { frames: audio.length, rate: audio.sampleRate, channels: audio.numberOfChannels,
   exact: input.length === expected.length && input.every((sample, i) => sample === expected[i]) };
 }, { encoded: [...encoded], tone });
 expect(result).toEqual({ frames: 11211, rate: 48000, channels: 1, exact: true });
 await writeFile(testInfo.outputPath('high-rate-selected.opus'), encoded);
 await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
 await expect(selectedAction).toBeFocused();
 expect(await recovery(page)).toEqual(project);
});

test('timeline waveforms mark exact trimmed repeat boundaries at fractional FPS', async ({ page }) => {
 const { project, bytes } = repeatWaveformFixture(), folder = 'C:/SplashTests/RepeatMarks.spl';
 const license = process.env.SPLASH_TEST_LICENSE;
 test.skip(!license, 'Run with the isolated licensing fixture.');
 await page.addInitScript(({ project, folder, bytes, license }) => {
  if (window !== window.top) return;
  localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder, manifest: null }));
  Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
   invoke: async (command: string, args?: unknown) => command === 'project_operation'
    ? ((args as { request: { op: string } }).request.op === 'select' ? folder : false)
    : command === 'read_license' ? license : command === 'project_audio_read' ? Uint8Array.from(bytes).buffer : null });
 }, { project, folder, bytes: [...bytes], license });
 await page.goto('/');
 await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
 await verifyRepeatWaveform(page, project);
 await page.getByRole('button', { name: 'Control', exact: true }).click();
 await page.getByRole('button', { name: 'Preview saved audio...', exact: true }).click();
 await page.getByLabel('Use project folder WAV files').check();
 await page.getByRole('button', { name: 'Prepare audio', exact: true }).click();
 await expect(page.getByText(/Audio prepared. Playback starts/)).toBeVisible();
 const pending = page.waitForEvent('download');
 await page.getByRole('button', { name: 'Download prepared WAV', exact: true }).click();
 const output = await readFile((await (await pending).path())!);
 const decoded = await page.evaluate(async bytes => {
  const context = new OfflineAudioContext(1, 1, 48000);
  const wav = await context.decodeAudioData(Uint8Array.from(bytes).buffer), channel = wav.getChannelData(0);
  return [3203, 7203, 11203, 15203].map(at => [channel[at - 1], channel[at]]);
 }, [...output]);
 const transitions = [[0, .5], [-.25, .5], [-.25, .5], [-.25, 0]];
 for (const [i, pair] of transitions.entries()) {
  for (const [j, sample] of pair.entries()) {
   if (sample === 0) expect(decoded[i][j]).toBe(0);
   else expect(Math.abs(decoded[i][j] - sample)).toBeLessThanOrEqual(1 / 32768);
  }
 }
 expect(await recovery(page)).toEqual(project);
});

test('timeline waveform distinguishes muted zero-volume and Solo-excluded clips',async({page})=>{
 const {project,bytes}=timelineAudioStateFixture(),folder='C:/SplashTests/AudioState.spl',license=process.env.SPLASH_TEST_LICENSE;
 await page.addInitScript(({project,bytes,folder,license})=>{
  if(window!==window.top)return;localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder,manifest:null}));
  Reflect.set(window,'__TAURI_INTERNALS__',{metadata:{currentWindow:{label:'main'}},invoke:async(command:string,args?:unknown)=>command==='project_operation'?((args as {request:{op:string}}).request.op==='select'?folder:false):command==='read_license'?license:command==='project_audio_read'?Uint8Array.from(bytes).buffer:null});
 },{project,bytes:[...bytes],folder,license});
 await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();await verifyTimelineAudioState(page,project);
});

test('reuses the saved sound across visible layer waveforms and reloads it on Refresh', async ({ page }) => {
  const project = newProject(), folder = 'C:/SplashTests/SharedWaveform.spl';
  const source = 'assets/audio/shared.wav';
  project.layers = Array.from({ length: 4 }, (_, index) => newLayer(`Sound layer ${index + 1}`));
  project.assets = [{ id: 'shared', path: source, audio: {
    name: 'Shared', format: 'pcm16-wav', sampleRate: 8000, channels: 1, frames: 2000,
  } }];
  project.audioClips = project.layers.map((layer, index) => ({
    id: `clip-${index}`, layerId: layer.id, assetId: 'shared', startFrame: index * 6,
    offsetSamples: 0, gain: (index + 1) / 4,
  }));
  const waveBytes = (sample: number) => [...pcm16WavFixture([Array<number>(2000).fill(sample)])];
  await page.addInitScript(({ project, folder, source, bytes }) => {
    if (window !== window.top) return;
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder, manifest: null }));
    const state = { reads: 0, bytes };
    Reflect.set(window, 'sharedWaveSource', state);
    Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
      invoke: async (command: string, args?: unknown) => {
        if (command === 'project_operation') return (args as { request: { op: string } }).request.op === 'select' ? folder : false;
        if (command !== 'project_audio_read') return null;
        if ((args as { owner: { path: string } }).owner.path !== source) throw Error('Unexpected waveform source.');
        state.reads++;
        return Uint8Array.from(state.bytes).buffer;
      },
    });
  }, { project, folder, source, bytes: waveBytes(8192) });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const lane = page.locator('[data-waveform-state]');
  const layers = page.getByRole('img', { name: 'Timeline layer audio waveforms', exact: true });
  const rows = project.layers.map(layer =>
    layers.locator(`[data-layer-audio="${layer.id}"] [data-layer-audio-samples]`));
  await expect(layers).toHaveAttribute('data-layer-audio-state', 'ready');
  await expect(lane).toHaveAttribute('data-waveform-state', 'ready');
  const paths = await Promise.all(rows.map(async (row, index) => {
    await expect(row).toHaveAttribute('d', new RegExp(`^M${index * 108}\\.5,`));
    return (await row.getAttribute('d'))!;
  }));
  const readCount = () => page.evaluate(() => Number(Reflect.get(window, 'sharedWaveSource').reads));
  expect(await readCount()).toBe(2); // One read each for the scene mix and visible layer mix.
  await page.getByLabel('Timeline frames', { exact: true }).press('ArrowRight');
  expect(await readCount()).toBe(2);
  await page.evaluate(bytes => { Reflect.get(window, 'sharedWaveSource').bytes = bytes; }, waveBytes(-8192));
  await page.getByRole('button', { name: 'Refresh audio waveform', exact: true }).click();
  for (const [index, row] of rows.entries()) {
    await expect(row).toHaveAttribute('d', new RegExp(`^M${index * 108}\\.5,23\\.00V`));
    await expect(row).not.toHaveAttribute('d', paths[index]);
  }
  await expect(layers).toHaveAttribute('data-layer-audio-state', 'ready');
  await expect(lane).toHaveAttribute('data-waveform-state', 'ready');
  expect(await readCount()).toBe(4);
  expect(await recovery(page)).toEqual(project);
});

test('keeps waveforms aligned when scrolling and seeking with touch and pen on a large audio timeline', async ({ page }) => {
  const project = newProject(), folder = 'C:/SplashTests/LargeWaveform.spl';
  const path = 'assets/audio/shared.wav';
  project.duration = 240;
  project.layers = Array.from({ length: 96 }, (_, row) => newLayer(`Sound layer ${row + 1}`));
  project.assets = [{ id: 'shared', path, audio: {
    name: 'Shared', format: 'pcm16-wav', sampleRate: 8000, channels: 1, frames: 2000,
  } }];
  project.audioClips = project.layers.flatMap((layer, row) => Array.from({ length: 8 }, (_, block) => ({
    id: `clip-${row}-${block}`, layerId: layer.id, assetId: 'shared', startFrame: block * 30 + (row % 4) * 6,
    offsetSamples: 0, gain: row % 2 ? .5 : .25,
  })));
  const bytes = [...pcm16WavFixture([Array<number>(2000).fill(8192)])];
  await page.addInitScript(({ project, folder, path, bytes }) => {
    if (window !== window.top) return;
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder, manifest: null }));
    const source = { reads: 0, decodes: 0 };
    Reflect.set(window, 'largeWaveSource', source);
    const BaseWorker = window.Worker;
    window.Worker = class extends BaseWorker {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        if (options?.name === 'Splash WAV decoder') source.decodes++;
      }
    };
    Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
      invoke: async (command: string, args?: { request?: { op: string }; owner?: { path: string } }) => {
        if (command === 'project_operation') return args?.request?.op === 'select' ? folder : false;
        if (command !== 'project_audio_read') return null;
        if (args?.owner?.path !== path) throw Error('Unexpected waveform source.');
        source.reads++;
        await Reflect.get(window, 'pendingWaveRead');
        return Uint8Array.from(bytes).buffer;
      },
    });
  }, { project, folder, path, bytes });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const mix = page.locator('[data-waveform-state]');
  const overlay = page.getByRole('img', { name: 'Timeline layer audio waveforms', exact: true });
  const waveform = (row: number) => overlay.locator(`[data-layer-audio="${project.layers[row].id}"] [data-layer-audio-samples]`);
  const reads = () => page.evaluate(() => Number(Reflect.get(window, 'largeWaveSource').reads));
  const decodes = () => page.evaluate(() => Number(Reflect.get(window, 'largeWaveSource').decodes));
  await expect(overlay).toHaveAttribute('data-layer-audio-state', 'ready');
  await expect(mix).toHaveAttribute('data-waveform-state', 'ready');
  await expect(waveform(95)).toHaveAttribute('d', /^M324\.5,20\.50V23\.00/);
  await expect(waveform(0)).toHaveCount(0);
  expect(await reads()).toBe(2);
  expect(await decodes()).toBe(2);

  await page.getByLabel('Timeline layer scroll', { exact: true }).press('End');
  await expect(waveform(95)).toHaveCount(0);
  await expect(waveform(0)).toHaveAttribute('d', /^M0\.5,21\.75V23\.00/);
  await expect(overlay).toHaveAttribute('data-layer-audio-state', 'ready');
  expect(await reads()).toBe(3);
  expect(await decodes()).toBe(3);

  const rail = page.getByLabel('Timeline scroll', { exact: true });
  await rail.evaluate(element => { element.scrollLeft = 123 * 18; });
  await expect(overlay).toHaveAttribute('data-start-frame', '123');
  await expect(mix).toHaveAttribute('data-start-frame', '123');
  await expect(overlay).toHaveAttribute('data-layer-audio-state', 'ready');
  await expect(mix).toHaveAttribute('data-waveform-state', 'ready');
  await expect(waveform(0)).toHaveAttribute('d', /^M0\.5,/);
  await expect(waveform(1)).toHaveAttribute('d', /^M54\.5,20\.50V23\.00/);
  expect(await reads()).toBe(5);
  expect(await decodes()).toBe(5);
  const seek = page.getByRole('slider', { name: 'Audio waveform timeline position' });
  const audition = page.getByRole('button', { name: 'Audition timeline seeking', exact: true });
  await page.evaluate(() => {
    const Base = window.AudioContext;
    Reflect.set(window, 'waveformAuditions', 0);
    window.AudioContext = class extends Base {
      override createBufferSource() {
        Reflect.set(window, 'waveformAuditions', Number(Reflect.get(window, 'waveformAuditions')) + 1);
        return super.createBufferSource();
      }
    };
  });
  await audition.click();
  await expect(audition).toHaveAttribute('data-audition-ready', 'true');
  const preparedReads = await reads();
  const preparedDecodes = await decodes();
  const auditions = () => page.evaluate(() => Number(Reflect.get(window, 'waveformAuditions')));
  const box = (await seek.boundingBox())!;
  const point = (column: number, y = box.y + box.height / 2) => ({ x: box.x + column * 18 + 9, y });
  const inputs: string[] = [];
  await page.exposeFunction('recordWaveformInput', (type: string) => { inputs.push(type); });
  await seek.evaluate(element => element.addEventListener('pointerdown', event =>
    void Reflect.get(window, 'recordWaveformInput')((event as PointerEvent).pointerType)));
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point(2)] });
    await expect(seek).toHaveAttribute('aria-valuenow', '126');
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...point(2, box.y + 8), x: point(2).x + 3 }] });
    expect(await auditions()).toBe(1);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [point(5, box.y - 10)] });
    await expect(seek).toHaveAttribute('aria-valuenow', '129');
    expect(await auditions()).toBe(2);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false });

    await cdp.send('Input.dispatchMouseEvent', {
      type: 'mousePressed', ...point(7), button: 'left', buttons: 1, clickCount: 1, pointerType: 'pen', force: .4,
    });
    await expect(seek).toHaveAttribute('aria-valuenow', '131');
    await cdp.send('Input.dispatchMouseEvent', {
      type: 'mouseMoved', ...point(7, box.y + 8), buttons: 1, pointerType: 'pen', force: .4,
    });
    expect(await auditions()).toBe(3);
    await cdp.send('Input.dispatchMouseEvent', {
      type: 'mouseMoved', ...point(9, box.y - 10), buttons: 1, pointerType: 'pen', force: .4,
    });
    await expect(seek).toHaveAttribute('aria-valuenow', '133');
    expect(await auditions()).toBe(4);
    await cdp.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased', ...point(9, box.y - 10), button: 'left', clickCount: 1, pointerType: 'pen',
    });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point(12), pointerType: 'pen' });
    await expect(seek).toHaveAttribute('aria-valuenow', '133');
  } finally {
    await cdp.detach();
  }
  expect(inputs).toEqual(['touch', 'pen']);
  expect(await reads()).toBe(preparedReads);
  expect(await decodes()).toBe(preparedDecodes);
  // Hold the replacement mix so we can inspect the actual painted coordinates mid-scroll.
  await page.evaluate(() => {
    Reflect.set(window, 'pendingWaveRead', new Promise<void>(resolve => Reflect.set(window, 'releaseWaveRead', resolve)));
  });
  const sceneSamples = mix.locator('[data-waveform-samples]');
  const layerSamples = waveform(1);
  const firstColumn = (samples: Locator) => samples.evaluate(node => {
    const path = node as SVGPathElement;
    if (!path.getAttribute('d')) return null;
    return path.getPointAtLength(0).matrixTransform(path.getScreenCTM()!).x - path.ownerSVGElement!.getBoundingClientRect().left;
  });
  const sceneColumn = (await firstColumn(sceneSamples))!;
  const layerColumn = (await firstColumn(layerSamples))!;
  try {
    for (const offset of [1, 2, -1]) {
      await rail.evaluate((element, at) => { element.scrollLeft = at * 18; }, 123 + offset);
      await expect(mix).toHaveAttribute('data-start-frame', String(123 + offset));
      await expect(mix).toHaveAttribute('data-waveform-state', 'loading');
      await expect(overlay).toHaveAttribute('data-layer-audio-state', 'loading');
      if (offset === 1) await expect.poll(reads).toBeGreaterThan(preparedReads);
      expect(await firstColumn(sceneSamples)).toBe(sceneColumn - offset * 18);
      expect(await firstColumn(layerSamples)).toBe(layerColumn - offset * 18);
    }
    await page.getByRole('button', { name: 'Separate left and right waveforms' }).click();
    expect(await firstColumn(mix.locator('[data-waveform-channel="left"]'))).toBe(sceneColumn + 18);
    expect(await firstColumn(overlay.locator(`[data-layer-audio="${project.layers[1].id}"] [data-layer-audio-channel="right"]`))).toBe(layerColumn + 18);
  } finally {
    await page.evaluate(() => Reflect.get(window, 'releaseWaveRead')());
  }
  await expect(mix).toHaveAttribute('data-waveform-state', 'ready');
  await expect(overlay).toHaveAttribute('data-layer-audio-state', 'ready');
  await expect(overlay.locator(`[data-layer-audio="${project.layers[1].id}"] [data-layer-audio-channel="right"]`)).toHaveAttribute('d', /^M72\.5,/);
  expect(await recovery(page)).toEqual(project);
});

test('reopens a large timeline with distinct audio assets and regenerates the saved range', async ({ page, context }, testInfo) => {
  const license = process.env.SPLASH_TEST_LICENSE;
  test.skip(!license, 'Run with the isolated licensing fixture.');
  const { project, level, lateFrame } = largeDistinctAudioFixture();
  await mkdir(testInfo.outputDir, { recursive: true });
  const folder = testInfo.outputPath('Distinct Audio.spl');
  await createDirectory(folder);
  const store = new NodeDirectoryStore(folder);
  await Promise.all(project.assets.map((asset, row) =>
    store.writeNewAudio(asset.path, pcm16WavFixture([Array<number>(400).fill(level(row))]))));
  await saveProject(store, project, null);

  type FolderRequest = { op: string; project?: string; path?: string; content?: string; expected?: string | null };
  const reads: string[] = [];
  await context.exposeFunction('audioFixtureFolder', async (request: FolderRequest) => {
    if (request.op === 'select') return folder;
    if (request.project !== folder) throw Error('Unexpected project folder.');
    const path = request.path!;
    if (request.op === 'read') return store.read(path);
    if (request.op === 'exists') return store.exists(path);
    if (request.op === 'write') return store.writeNew(path, request.content!);
    if (request.op === 'commit') return store.commit(path, request.content!, request.expected ?? null);
    if (request.op === 'audio') {
      reads.push(path);
      return Array.from(await store.readAudio(path));
    }
    return null;
  });
  await context.addInitScript(license => {
    if (window !== window.top) return;
    const folderRequest = Reflect.get(window, 'audioFixtureFolder');
    Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
      invoke: async (command: string, args?: { request?: FolderRequest; owner?: { project: string; path: string } }) => {
        if (command === 'read_license') return license;
        if (command === 'project_operation') return folderRequest(args?.request);
        if (command === 'project_audio_read') return Uint8Array.from(await folderRequest({ op: 'audio', ...args?.owner })).buffer;
        return null;
      },
    });
  }, license);

  const pathSet = (paths: string[]) => [...new Set(paths)].sort();
  const openFolder = async (tab: Page) => {
    reads.length = 0;
    await tab.goto('/');
    await tab.getByRole('button', { name: 'File', exact: true }).click();
    await tab.getByRole('button', { name: /Open \.spl folder/ }).click();
    await expect(tab.getByText('Opened Distinct Audio', { exact: true })).toBeVisible();
    const mix = tab.locator('[data-waveform-state]');
    const overlay = tab.getByRole('img', { name: 'Timeline layer audio waveforms', exact: true });
    await expect(mix).toHaveAttribute('data-waveform-state', 'ready');
    await expect(overlay).toHaveAttribute('data-layer-audio-state', 'ready');
    expect(pathSet(reads)).toEqual(pathSet(project.assets.slice(0, 12).map(asset => asset.path)));
    reads.length = 0;
    await tab.getByLabel('Timeline scroll', { exact: true }).evaluate((element, frame) => { element.scrollLeft = frame * 18; }, lateFrame);
    await expect(mix).toHaveAttribute('data-start-frame', String(lateFrame));
    await expect(overlay).toHaveAttribute('data-start-frame', String(lateFrame));
    await expect(mix).toHaveAttribute('data-waveform-state', 'ready');
    await expect(overlay).toHaveAttribute('data-layer-audio-state', 'ready');
    expect(pathSet(reads)).toEqual(pathSet(project.assets.slice(84).map(asset => asset.path)));
    const wave = overlay.locator(`[data-layer-audio="${project.layers[95].id}"] [data-layer-audio-samples]`);
    await expect(wave).toHaveAttribute('d', /^M0\.5,/);
    await tab.getByLabel('Timeline frames', { exact: true }).click({ position: { x: 8, y: 40 } });
    return { mix, wave, volume: tab.getByLabel('Volume (%) for Tone 96', { exact: true }) };
  };

  const initial = await openFolder(page);
  await expect(initial.volume).toHaveValue('12.5');
  const previousWave = await initial.wave.getAttribute('d');
  await initial.volume.fill('25');
  await initial.volume.press('Tab');
  await expect(initial.wave).not.toHaveAttribute('d', previousWave!);
  await expect(initial.mix).toHaveAttribute('data-waveform-state', 'ready');
  await expect(initial.wave).toHaveAttribute('d', /^M0\.5,/);
  const updatedWave = await initial.wave.getAttribute('d');
  await page.getByLabel('Timeline frames', { exact: true }).press('Control+s');
  await expect(page.getByText('Saved Distinct Audio.spl · all vectors editable', { exact: true })).toBeVisible();
  const edit = project.audioClips!.find(clip => clip.id === 'clip-95-0')!;
  edit.gain = .25;
  expect((await loadProject(store)).project).toEqual(project);
  await page.close();

  const reopened = await context.newPage();
  const restored = await openFolder(reopened);
  await expect(restored.volume).toHaveValue('25');
  await expect(restored.wave).toHaveAttribute('d', updatedWave!);
  await reopened.getByRole('button', { name: 'Control', exact: true }).click();
  await reopened.getByRole('button', { name: 'Preview saved audio...', exact: true }).click();
  const preview = reopened.getByRole('dialog', { name: 'Preview audio', exact: true });
  await preview.getByLabel('Audio output sample rate').selectOption('8000');
  await preview.getByLabel('Use project folder WAV files').check();
  await preview.getByLabel('Audio range first frame').fill(String(lateFrame + 1));
  await preview.getByLabel('Audio range last frame').fill(String(lateFrame + 1));
  reads.length = 0;
  await preview.getByRole('button', { name: 'Prepare audio', exact: true }).click();
  await expect(preview.getByText(/Audio prepared./)).toBeVisible();
  expect(pathSet(reads)).toEqual(pathSet(project.assets.slice(84).map(asset => asset.path)));
  const [download] = await Promise.all([
    reopened.waitForEvent('download'), preview.getByRole('button', { name: 'Download prepared WAV', exact: true }).click(),
  ]);
  const bytes = await readFile((await download.path())!);
  await writeFile(testInfo.outputPath('reopened-audio-range.wav'), bytes);
  const expected = project.assets.slice(84).reduce((sum, _, index) => sum + level(index + 84) / 8, level(95) / 8);
  expect(decodePcm16Wav(bytes)).toEqual({ sampleRate: 8000, frames: 400,
    channels: [Float32Array.from({ length: 400 }, () => expected / 32768)] });
});

test('a missing audio source leaves healthy layer waveforms visible and can be retried', async ({ page }, testInfo) => {
 const { project, sources } = unavailableLayerAudioFixture(), folder = 'C:/SplashTests/PartialWaveforms.spl';
 const license = process.env.SPLASH_TEST_LICENSE;
 test.skip(!license, 'Run with the isolated licensing fixture.');
 await page.addInitScript(({ project, sources, folder, license }) => {
  if (window !== window.top) return;
  Reflect.set(window, 'showSaveFilePicker', undefined);
  localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder, manifest: null }));
  Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
   invoke: async (command: string, args?: { request?: { op: string }; owner?: { path: string } } | ArrayBuffer) => {
    if (command === 'export_audio_file') {
     if (!(args instanceof ArrayBuffer)) throw Error('Expected binary audio');
     Reflect.set(window, 'savedNativeAudio', [...new Uint8Array(args)]);
     return 'C:/SplashTests/splash-audio.wav';
    }
    if (args instanceof ArrayBuffer) throw Error('Unexpected binary command');
    if (command === 'project_operation') return args?.request?.op === 'select' ? folder : false;
    if (command === 'read_license') return license;
    if (command === 'project_audio_read') {
     const source = sources.find(item => item.path === args?.owner?.path);
     if (!source || source.id === 'missing' && !Reflect.get(window, 'restoreLayerAudio')) throw Error('Audio source unavailable');
     return Uint8Array.from(source.bytes).buffer;
    }
    return null;
   } });
 }, { project, sources: sources.map(({ bytes, ...source }) => ({ ...source, bytes: [...bytes] })), folder, license });
 await page.goto('/');
 await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
 await prepareRangeBeforeMissingAudio(page);
 const selected = await prepareRangeWithManualWav(page, sources[1].bytes);
 const selectedDownload = page.waitForEvent('download');
 await selected.getByRole('button', { name: 'Download prepared WAV', exact: true }).click();
 const output = testInfo.outputPath('before-missing-audio.wav');
 await (await selectedDownload).saveAs(output);
 expect(await readFile(output)).toEqual(Buffer.from(pcm16WavFixture([Array(2000).fill(8192)])));
 await selected.getByRole('button', { name: 'Close dialog', exact: true }).click();
 const settings = await openExportSettings(page);
 const selectedAction = await prepareSelectedAudioExport(settings, 'wav', 1, 6);
 await expect(selected.getByLabel('Audio range first frame')).toHaveValue('1');
 await expect(selected.getByLabel('Audio range last frame')).toHaveValue('6');
 await selected.getByLabel('Use project folder WAV files').check();
 await selected.getByRole('button', { name: 'Prepare audio', exact: true }).click();
 await expect(selected.getByRole('status')).toContainText('Audio prepared.');
 const rangeDownload = page.waitForEvent('download');
 await selected.getByRole('button', { name: 'Download prepared WAV', exact: true }).click();
 const rangeOutput = testInfo.outputPath('selected-audio.wav');
 await (await rangeDownload).saveAs(rangeOutput);
 const expectedWav = await readFile(output);
 expect(await readFile(rangeOutput)).toEqual(expectedWav);
 const nativeSave = selected.getByRole('button', { name: 'Save prepared WAV to file...', exact: true });
 await expect(nativeSave).toBeEnabled({ timeout: 3000 });
 await nativeSave.press('Enter');
 await expect(selected.getByRole('status')).toContainText('WAV file saved.');
 expect(await page.evaluate(() => Reflect.get(window, 'savedNativeAudio'))).toEqual([0, ...expectedWav]);
 await selected.getByRole('button', { name: 'Close dialog', exact: true }).click();
 await expect(selectedAction).toBeFocused();
 await settings.getByRole('button', { name: 'Close dialog', exact: true }).click();
 await verifyPartialLayerWaveforms(page, project, async () => {
  await page.evaluate(() => Reflect.set(window, 'restoreLayerAudio', true));
 });
 await page.getByRole('button', { name: 'Control', exact: true }).click();
 await page.getByRole('button', { name: 'Preview saved audio...', exact: true }).click();
 await page.getByLabel('Use project folder WAV files').check();
 await page.getByRole('button', { name: 'Prepare audio', exact: true }).click();
 await expect(page.getByText(/Audio prepared. Playback starts/)).toBeVisible();
 const download = page.waitForEvent('download');
 await page.getByRole('button', { name: 'Download prepared WAV', exact: true }).click();
 const restoredPath = testInfo.outputPath('restored-scene-audio.wav');
 await (await download).saveAs(restoredPath);
 const bytes = [...await readFile(restoredPath)];
 const decoded = await page.evaluate(async bytes => {
  const audio = await new OfflineAudioContext(1, 1, 8000).decodeAudioData(Uint8Array.from(bytes).buffer);
  let error = 0;
  for (const [i, actual] of audio.getChannelData(0).entries()) {
   const expected = (i < 4000 ? .25 : 0) - (i >= 2000 && i < 6000 ? .125 : 0);
   error = Math.max(error, Math.abs(actual - expected));
  }
  return { frames: audio.length, rate: audio.sampleRate, channels: audio.numberOfChannels, error };
 }, bytes);
 expect(decoded).toMatchObject({ frames: 8000, rate: 8000, channels: 1 });
 expect(decoded.error).toBeLessThan(1 / 32768);
 expect(await recovery(page)).toEqual(project);
});

test('audio preview exports 22050 Hz WAV with retained pitch and duration',async({page}, testInfo)=>{
 const license=process.env.SPLASH_TEST_LICENSE;test.skip(!license,'Run with the isolated licensing fixture.');
 const project=newProject();project.duration=24;project.fps=24;
 await page.addInitScript(({project,license})=>{
  if(window!==window.top)return;localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null}));
  Reflect.set(window,'__TAURI_INTERNALS__',{metadata:{currentWindow:{label:'main'}},invoke:async(command:string)=>command==='read_license'?license:null});
 },{project,license});
 await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
 const before=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1')),dialog=await prepareHalfRateAudio(page);
 const float32 = await verifyHighPrecisionWav(page, true);
 await writeFile(testInfo.outputPath('wav-float32-full.wav'), float32.bytes);
 const pcm32 = await verifyHighPrecisionWav(page, false);
 await writeFile(testInfo.outputPath('pcm32-full.wav'), pcm32.bytes);
 await writeFile(testInfo.outputPath('pcm32-prepared-reference.f32le'), pcm32.reference);
 const pcm8=await verifyPcm8Export(page);const pcm8Pending=page.waitForEvent('download');await dialog.getByRole('button',{name:'Download prepared WAV',exact:true}).click();expect([...await readFile((await (await pcm8Pending).path())!)]).toEqual(pcm8);
 const pcm24=await verifyPcm24Export(page);await dialog.getByLabel('WAV export precision',{exact:true}).selectOption('24');const pcm24Pending=page.waitForEvent('download');await dialog.getByRole('button',{name:'Download prepared WAV',exact:true}).click();expect([...await readFile((await (await pcm24Pending).path())!)]).toEqual(pcm24);await dialog.getByLabel('WAV export precision',{exact:true}).selectOption('16');
 const pending=page.waitForEvent('download');await dialog.getByRole('button',{name:'Download prepared WAV',exact:true}).click();
 const bytes=await readFile((await (await pending).path())!),pcm=decodePcm16Wav(bytes);
 expect(pcm.sampleRate).toBe(22050);expect(pcm.frames).toBe(22050);expect(bytes.length).toBe(44144);
 const decoded=await page.evaluate(async bytes=>{
  const context=new OfflineAudioContext(1,1,22050),buffer=await context.decodeAudioData(Uint8Array.from(bytes).buffer),data=buffer.getChannelData(0);
  let error=0;for(let i=32;i<data.length-32;i++)error=Math.max(error,Math.abs(data[i]-.5*Math.sin(2*Math.PI*441*i/22050)));
  return {frames:buffer.length,rate:buffer.sampleRate,error};
 },[...bytes]);expect(decoded).toMatchObject({frames:22050,rate:22050});expect(decoded.error).toBeLessThan(.002);
 const selected24=await verifyPcm24Selection(page,pcm24);
 const selectedFloat = await verifyHighPrecisionWav(page, true, float32.bytes);
 await writeFile(testInfo.outputPath('wav-float32-selected.wav'), selectedFloat.bytes);
 const selected32 = await verifyHighPrecisionWav(page, false, pcm32.bytes);
 await writeFile(testInfo.outputPath('pcm32-selected.wav'), selected32.bytes);
 await dialog.getByLabel('WAV export precision',{exact:true}).selectOption('24');
 const selectedDownload=page.waitForEvent('download');await dialog.getByRole('button',{name:'Download prepared WAV',exact:true}).click();expect([...await readFile((await (await selectedDownload).path())!)]).toEqual(selected24);
 const selected8=await verifyPcm8Export(page,pcm8);const selected8Download=page.waitForEvent('download');await dialog.getByRole('button',{name:'Download prepared WAV',exact:true}).click();expect([...await readFile((await (await selected8Download).path())!)]).toEqual(selected8);
 const quarter=await verifyQuarterRateAudio(page);const quarterDownload=page.waitForEvent('download');await dialog.getByRole('button',{name:'Download prepared WAV',exact:true}).click();expect([...await readFile((await (await quarterDownload).path())!)]).toEqual(quarter.selected);
 await dialog.getByLabel('Audio output sample rate').selectOption('source');await expect(dialog.getByRole('button',{name:'Download prepared WAV',exact:true})).toBeDisabled();
 expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);
});

test('temporary audio preview converts mono and stereo downloads without importing assets',async({page})=>{
 const license=process.env.SPLASH_TEST_LICENSE;test.skip(!license,'Run with the isolated licensing fixture.');
 const project=newProject();project.duration=24;project.fps=24;
 await page.addInitScript(({project,license})=>{
  if(window!==window.top)return;localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null}));
  Reflect.set(window,'__TAURI_INTERNALS__',{metadata:{currentWindow:{label:'main'}},invoke:async(command:string)=>command==='read_license'?license:null});
 },{project,license});
 await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
 await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Preview audio...',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'Preview audio',exact:true}),output=dialog.getByLabel('Audio output channels');
 await expect(output).toHaveValue('source');
 await dialog.getByLabel('Audio start frame',{exact:true}).fill('3');
 for(const mode of ['mono','stereo'] as const){
  const channels=mode==='mono'?[Array(4000).fill(16384),Array(4000).fill(-8192)]:[Array(4000).fill(16384)];
  await dialog.getByLabel('PCM16 WAV file').setInputFiles({name:'temporary.wav',mimeType:'audio/wav',buffer:Buffer.from(pcm16WavFixture(channels))});
  await output.selectOption(mode);await expect(dialog.getByRole('button',{name:'Download prepared WAV',exact:true})).toBeDisabled();
  await dialog.getByRole('button',{name:'Prepare audio',exact:true}).click();await expect(dialog.getByText(/Audio prepared. Playback starts/)).toBeVisible();
  const pending=page.waitForEvent('download');await dialog.getByRole('button',{name:'Download prepared WAV',exact:true}).click();
  const bytes=await readFile((await (await pending).path())!);
  const pcm=decodePcm16Wav(bytes);expect(pcm.channels).toHaveLength(mode==='mono'?1:2);
  for(const channel of pcm.channels)expect(channel.every((value,i)=>value===(i>=667&&i<4667?(mode==='mono'?.125:.5):0))).toBe(true);
  const result=await page.evaluate(async({bytes,mode})=>{
   const context=new OfflineAudioContext(2,1,8000),decoded=await context.decodeAudioData(Uint8Array.from(bytes).buffer);
   let error=0;for(let c=0;c<decoded.numberOfChannels;c++)for(let i=0;i<decoded.length;i++)error=Math.max(error,Math.abs(decoded.getChannelData(c)[i]-(i>=667&&i<4667?(mode==='mono'?.125:.5):0)));
   return {channels:decoded.numberOfChannels,frames:decoded.length,rate:decoded.sampleRate,error};
  },{bytes:[...bytes],mode});
  expect(result).toMatchObject({channels:mode==='mono'?1:2,frames:8000,rate:8000});expect(result.error).toBeLessThan(1/32768);expect(await recovery(page)).toEqual(project);
 }
 await output.selectOption('source');await expect(dialog.getByRole('button',{name:'Download prepared WAV',exact:true})).toBeDisabled();
 await dialog.getByRole('button',{name:'Close dialog',exact:true}).click();expect(await recovery(page)).toEqual(project);
});
test('channel presets isolate the left or right source and restore centered stereo', async ({ page }, testInfo) => {
 const { project, bytes } = stereoChannelPresetFixture();
 const folder = 'C:/SplashTests/ChannelPreset.spl', license = process.env.SPLASH_TEST_LICENSE;
 test.skip(!license, 'Run with the isolated licensing test fixture.');
 await page.addInitScript(({ project, bytes, folder, license }) => {
  if (window !== window.top) return;
  localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder, manifest: null }));
  Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
   invoke: async (command: string, args?: unknown) => {
    if (command === 'read_license') return license;
    if (command === 'project_operation') return (args as { request: { op: string } }).request.op === 'select' ? folder : false;
    if (command === 'project_audio_read') return Uint8Array.from(bytes).buffer;
    return null;
   },
  });
 }, { project, bytes: [...bytes], folder, license });
 await page.goto('/');
 await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
 const waveform = page.locator(`[data-layer-audio="${project.layers[0].id}"] [data-layer-audio-samples]`);
 await expect(waveform).toHaveAttribute('d', /^M54\.5,/);
 let current = project;
 for (const balance of [-1, 1, 0] as const) {
  const previousWave = await waveform.getAttribute('d');
  current = await applyChannelPreset(page, current, balance);
  await expect(waveform).toHaveAttribute('d', /^M54\.5,/);
  await expect(waveform).not.toHaveAttribute('d', previousWave!);
  if (balance === -1) {
   const timeline = page.getByLabel('Timeline frames', { exact: true });
   await timeline.press('Control+z');
   await expect.poll(() => recovery(page)).toEqual(project);
   await timeline.press('Control+Shift+z');
   await expect.poll(() => recovery(page)).toEqual(current);
  }
  await page.getByRole('button', { name: 'Control', exact: true }).click();
  await page.getByRole('button', { name: 'Preview saved audio...', exact: true }).click();
  const preview = page.getByRole('dialog', { name: 'Preview audio', exact: true });
  await preview.getByLabel('Use project folder WAV files', { exact: true }).check();
  await preview.getByRole('button', { name: 'Prepare audio', exact: true }).click();
  await expect(preview.getByText(/Audio prepared. Playback starts/)).toBeVisible();
  const download = page.waitForEvent('download');
  await preview.getByRole('button', { name: 'Download prepared WAV', exact: true }).click();
  const output = await readFile((await (await download).path())!);
  const mix = decodePcm16Wav(output);
  expect(mix).toMatchObject({ sampleRate: 48000, frames: 96000 });
  expect(mix.channels).toHaveLength(2);
  const levels = [balance === 1 ? 0 : .125, balance === -1 ? 0 : -.0625];
  expect(mix.channels.map((channel, index) => channel.every((sample, i) => sample === (i < 7200 ? 0 : levels[index]))))
   .toEqual([true, true]);
  await writeFile(testInfo.outputPath(`channel-${balance}.wav`), output);
  await preview.getByRole('button', { name: 'Close dialog', exact: true }).click();
 }
 expect(await recovery(page)).toEqual(current);
});

test('timeline playback preserves animated stereo balance on a mono source',async({page})=>{
 const license=process.env.SPLASH_TEST_LICENSE;test.skip(!license,'Run with the isolated licensing fixture.');
 const {project,bytes}=timelinePanFixture(),folder='C:/SplashTests/TimelinePan.spl';
 await page.addInitScript(({project,folder,license,bytes})=>{
  if(window!==window.top)return;localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder,manifest:null}));
  Reflect.set(window,'__TAURI_INTERNALS__',{metadata:{currentWindow:{label:'main'}},invoke:async(command:string,args?:unknown)=>{
   if(command==='project_operation')return (args as {request:{op:string}}).request.op==='select'?folder:false;
   if(command==='read_license')return license;if(command==='project_audio_read')return Uint8Array.from(bytes).buffer;return null;
  }});
 },{project,folder,license,bytes:[...bytes]});
 await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
 await verifyTimelinePanPlayback(page);expect(await recovery(page)).toEqual(project);
});
for(const bits of [8,16,24,32,'raw','in24','in32','42n1','23ni','twos','sowt8','sowt20','sowt24','sowt32','ima4','ADP4','SDX2','CBD2','AIFC32','AIFCBlock','AIFCDVD41','AIFCWAVE61','AIFCAAC70','AIFC50','AIFC51','AIFCDescribed51','AIFCRaw51','AIFCMuLaw51','AIFCFloat51','AIFC61','AIFCBitmap514','AIFCAtmos512','AIFC71','AIFCQuad',...appleSurroundLayouts.map(layout => layout.name),'AIFC20','AIFCFloat','AIFCFloat64','FL32','FL64','AIFCMuLaw','AIFCALaw','WavALaw','WavMuLaw','FLAC','FLACUnknownLength','OggFLAC','AIFC_LE','AIFC','PCM32','ExtensiblePCM32','ExtensibleFloat','Float32','Float64','ExtensibleFloat64','WAV8','WAV24','WAV21','WAV30','WAV31','WAV40','WAV41','WAVQuad','WAVQuadSide','WAV5024','WAV51','WAV5120','WAV5124','WAV51Float','WAV60Hex','WAV61','WAV61Back','WAV70','WAV70Front','WAV71','WAV7132','WAV71Wide','WAV71WideSide','WAV512Back','WAV512Side','WAV514Back','WAV514Side','WAV712','WAV714','RIFX16','RF64','BW64','Extensible16','Extensible20','Extensible24','Vorbis','AU','AU_LE','AU_DEC'] as const)test(`imports ${appleSurroundLayouts.some(layout => layout.name === bits)?bits+' AIFF-C':bits==='AU'?'Sun AU':bits==='AU_LE'?'little-endian Sun AU':bits==='AU_DEC'?'DEC AU':bits==='WavALaw'?'A-law WAV':bits==='WavMuLaw'?'mu-law WAV':bits==='AIFCALaw'?'A-law AIFF-C':bits==='AIFCMuLaw'?'mu-law AIFF-C':bits==='AIFCFloat'?'float32 AIFF-C fl32':bits==='AIFCFloat64'?'float64 AIFF-C fl64':bits==='FL32'||bits==='FL64'?'AIFF-C '+bits:bits==='AIFC32'?'PCM32 AIFF-C NONE':bits==='AIFCBlock'?'block-aligned AIFF-C':bits==='AIFCDVD41'?'DVD 4.1 AIFF-C':bits==='AIFCWAVE61'?'Core Audio WAVE 6.1 AIFF-C':bits==='AIFCAAC70'?'AAC-layout 7.0 AIFF-C':bits==='AIFC50'?'5.0 AIFF-C':bits==='AIFC51'?'5.1 AIFF-C':bits==='AIFCDescribed51'?'5.1 AIFF-C with explicitly described speakers':bits==='AIFCRaw51'?'5.1 unsigned PCM8 AIFF-C':bits==='AIFCMuLaw51'?'5.1 μ-law AIFF-C':bits==='AIFCFloat51'?'5.1 float32 AIFF-C':bits==='AIFC61'?'6.1 AIFF-C':bits==='AIFCBitmap514'?'5.1.4 AIFF-C with a channel bitmap':bits==='AIFCAtmos512'?'Atmos-layout 5.1.2 AIFF-C':bits==='AIFC71'?'7.1 AIFF-C':bits==='AIFCQuad'?'quadraphonic AIFF-C':bits==='AIFC20'?'left-aligned PCM20 AIFF-C NONE':bits==='raw'?'unsigned PCM8 AIFF-C raw':bits==='ima4'||bits==='ADP4'||bits==='twos'||bits==='SDX2'||bits==='CBD2'?'AIFF-C '+bits:bits==='in24'||bits==='in32'||bits==='42n1'||bits==='23ni'?`AIFF-C ${bits}`:bits==='FLAC'?'FLAC':bits==='FLACUnknownLength'?'FLAC without a sample total':bits==='OggFLAC'?'Ogg FLAC':bits==='sowt8'?'8-bit AIFF-C sowt':bits==='sowt20'?'left-aligned PCM20 AIFF-C sowt':bits==='sowt24'?'24-bit AIFF-C sowt':bits==='sowt32'?'32-bit AIFF-C sowt':bits==='AIFC_LE'?'AIFF-C sowt':bits==='AIFC'?'AIFF-C NONE':bits==='PCM32'?'PCM32 WAV':bits==='ExtensiblePCM32'?'extensible PCM32 WAV':bits==='ExtensibleFloat'?'extensible float32 WAV':bits==='Float32'?'float32 WAV':bits==='Float64'?'float64 WAV':bits==='ExtensibleFloat64'?'extensible float64 WAV':bits==='BW64'?'BW64 PCM16 WAV':bits==='RF64'?'RF64 PCM16 WAV':bits==='RIFX16'?'big-endian RIFX PCM16 WAV':bits==='WAV8'?'PCM8 WAV':bits==='WAV21'?'2.1 PCM16 WAV':bits==='WAV30'?'3.0 PCM16 WAV':bits==='WAV31'?'3.1 PCM16 WAV':bits==='WAV40'?'4.0 PCM16 WAV':bits==='WAV41'?'4.1 PCM16 WAV':bits==='WAVQuad'?'quadraphonic PCM16 WAV':bits==='WAVQuadSide'?'side quadraphonic PCM16 WAV':bits==='WAV5024'?'5.0 PCM24 WAV':bits==='WAV51'?'5.1 PCM16 WAV':bits==='WAV5120'?'5.1 left-aligned PCM20 WAV':bits==='WAV5124'?'5.1 PCM24 WAV':bits==='WAV51Float'?'5.1 float32 WAV':bits==='WAV60Hex'?'hexagonal 6.0 PCM16 WAV':bits==='WAV61'?'6.1 PCM16 WAV':bits==='WAV61Back'?'6.1 back-surround PCM16 WAV':bits==='WAV70'?'7.0 PCM16 WAV':bits==='WAV70Front'?'7.0 front-wide PCM16 WAV':bits==='WAV71'?'7.1 PCM16 WAV':bits==='WAV7132'?'7.1 PCM32 WAV':bits==='WAV71Wide'?'7.1 wide PCM16 WAV':bits==='WAV71WideSide'?'7.1 wide side-surround PCM16 WAV':bits==='WAV512Back'?'5.1.2 back-surround PCM16 WAV':bits==='WAV512Side'?'5.1.2 side-surround PCM16 WAV':bits==='WAV514Back'?'5.1.4 back-surround PCM16 WAV':bits==='WAV514Side'?'5.1.4 side-surround PCM16 WAV':bits==='WAV712'?'7.1.2 PCM16 WAV':bits==='WAV714'?'7.1.4 PCM16 WAV':bits==='Vorbis'?'Ogg Vorbis':bits==='WAV24'?'PCM24 WAV':bits==='Extensible16'?'extensible PCM16 WAV':bits==='Extensible20'?'extensible 20-bit-in-24-bit PCM WAV':bits==='Extensible24'?'extensible PCM24 WAV':`PCM${bits} AIFF`} onto the timeline as normalized WAV and rejects malformed AIFF-C without writes`,async({page})=>{
 const license=process.env.SPLASH_TEST_LICENSE;test.skip(!license,'Run with the isolated licensing fixture.');
 const project=newProject(),folder='C:/SplashTests/Aiff.spl';
 await page.addInitScript(({license,project,folder})=>{
  if(window!==window.top)return;
  localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder,manifest:null}));
  const audio=new Map<string,Uint8Array>();Reflect.set(window,'importedAudio',audio);
  Reflect.set(window,'__TAURI_INTERNALS__',{metadata:{currentWindow:{label:'main'}},invoke:async(command:string,args?:unknown)=>{
   if(command==='read_license')return license;
   if(command==='project_operation')return (args as {request:{op:string}}).request.op==='select'?folder:false;
   if(command==='project_audio_write'){
    const bytes=new Uint8Array(args as ArrayBuffer),end=4+new DataView(bytes.buffer).getUint32(0,true),owner=JSON.parse(new TextDecoder().decode(bytes.subarray(4,end)));
    if(owner.project!==folder||audio.has(owner.path))throw Error('Invalid test asset write.');audio.set(owner.path,bytes.slice(end));return null;
   }
   if(command==='project_audio_read'){const {owner} = args as {owner:{path:string}};return audio.get(owner.path)!.slice().buffer;}
   return null;
  }});
 },{license,project,folder});
 await page.goto('/');
 const splash=page.getByRole('button',{name:'Open editor',exact:true}),recover=page.getByRole('button',{name:'Recover changes',exact:true});
 await expect(splash.or(recover).first()).toBeVisible();if(await splash.isVisible())await splash.click();await recover.click();
 await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Import audio...',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'Import audio',exact:true}),input=dialog.getByLabel('Audio file'),submit=dialog.getByRole('button',{name:'Import audio asset',exact:true});
 await dialog.getByLabel('Place on timeline at frame 1',{exact:true}).check();
 const surroundPcm20=bits==='WAV5120';
 const surroundPcm24=surroundPcm20||bits==='WAV5124'||bits==='WAV5024';
 const surroundFloat=bits==='WAV51Float';
 const surroundDepth=bits==='WAV7132'||surroundFloat?32:surroundPcm24?24:16;
 const surround61=bits==='WAV61'||bits==='WAV61Back';
 const surround70=bits==='WAV70'||bits==='WAV70Front';
 const heightPair = bits === 'WAV512Back' || bits === 'WAV512Side';
 const twoHeightPairs = bits === 'WAV514Back' || bits === 'WAV514Side';
 const surround=bits==='WAV714'?12:bits==='WAV712'||twoHeightPairs?10:heightPair||bits==='WAV71'||bits==='WAV7132'||bits==='WAV71Wide'||bits==='WAV71WideSide'?8:surround61||surround70?7:bits==='WAV5024'||bits==='WAV41'?5:bits==='WAV60Hex'||bits==='WAV51'||surroundPcm24||surroundFloat?6:bits==='WAVQuad'||bits==='WAVQuadSide'||bits==='WAV40'||bits==='WAV31'?4:bits==='WAV30'||bits==='WAV21'?3:0;
 const surroundSamples=surround?Array.from({length:surround},(_,channel)=>Array.from({length:4410},(_,frame)=>{
  const at=frame%(surround+2);
  const min=surroundFloat?-1:-(2**(surroundDepth-1)), max=surroundFloat?1:-min-(surroundPcm20?16:1);
  return at===surround+1?min:at===surround||at===channel?max:0;
 })):undefined;
 const littleAu=bits==='AU_LE';
 const decAu=bits==='AU_DEC';
 const au=bits==='AU'||littleAu||decAu;
 const rifx=bits==='RIFX16', rf64=bits==='RF64', bw64=bits==='BW64';
 const oggFlac=bits==='OggFLAC';
 const flac=oggFlac||bits==='FLAC'||bits==='FLACUnknownLength';
 const flacFile=flac?await readFile(new URL(oggFlac?'../fixtures/import-tone-ogg-flac.oga':'../fixtures/import-tone.flac',import.meta.url)):undefined;
 const g711Wav = bits === 'WavALaw' || bits === 'WavMuLaw';
 const g711=bits==='AIFCALaw'||bits==='WavALaw'?'alaw':bits==='AIFCMuLaw'||bits==='WavMuLaw'?'ulaw':undefined;
 const codes=g711==='alaw'?[0,15,85,127,128,143,213,255]:[0,15,126,127,128,143,254,255];
 const decodedG711=g711==='alaw'?[-5504,-6784,-8,-848,5504,6784,8,848]:[-32124,-16764,-8,0,32124,16764,8,0];
 const floatAifc64 = bits === 'AIFCFloat64' || bits === 'FL64';
 const floatAifcSource = floatAifc64 ? float64AifcFixture : bits === 'AIFCFloat' || bits === 'FL32' ? float32AifcFixture : undefined;
 const floatAifc = floatAifcSource && ((channels: number[][], offset?: number) => {
  const source = floatAifcSource(channels, offset);
  if (bits === 'FL32' || bits === 'FL64') source.set(new TextEncoder().encode(bits), 38);
  return source;
 });
 const partialPcm = bits === 'Extensible20';
 const sowt20 = bits === 'sowt20';
 const aifc20 = bits === 'AIFC20' || sowt20;
 const extensiblePcm24 = partialPcm || bits === 'Extensible24';
 const float64Wav = bits === 'Float64' || bits === 'ExtensibleFloat64';
 const doublePrecision = float64Wav || floatAifc64;
 const floating = !!floatAifc || float64Wav || bits === 'Float32' || bits === 'ExtensibleFloat';
 const ima4 = bits === 'ima4';
 const adp4 = bits === 'ADP4';
 const packedAdp4 = adp4 ? adp4AifcFixture([
  [0x17, 0x42, 0xf9, 0x76, 0x77, 0x77, 0xe5, 0x31],
  [0x9f, 0xca, 0x71, 0xfe, 0xff, 0xff, 0x6d, 0xb9],
 ].map(channel => Array.from({ length: 2205 }, (_, i) => channel[i % channel.length])), 3) : undefined;
 const dpcm = bits === 'SDX2' || bits === 'CBD2' ? bits : undefined;
 const dpcmSamples = [[10,3,5,4,-3,127,127,2,-128,-1],[-10,-3,-5,-4,3,-127,-127,-2,126,1]];
 const taggedPcm = bits === 'in24' || bits === '42n1' ? 24 : bits === 'in32' || bits === '23ni' ? 32 : undefined;
 const littleTaggedPcm = bits === '42n1' || bits === '23ni';
 const sowtDepth = bits === 'sowt8' ? 8 : bits === 'sowt24' ? 24 : bits === 'sowt32' ? 32 : undefined;
 const pcm32 = sowtDepth === 32 || bits === 32 || bits === 'AIFC32' || bits === 'PCM32' || bits === 'ExtensiblePCM32' || taggedPcm === 32;
 const unsignedAifc = bits === 'raw';
 const signedPcm8 = bits === 8 || bits === 'sowt8';
 const aiffBitmap = bits === 'AIFCBitmap514' ? 0x2d60f : 0;
 const appleLayout = appleSurroundLayouts.find(layout => layout.name === bits);
 const aiffLayout = appleLayout ? { ...appleLayout, order: appleLayout.stereo[0].map((_, index) => index), little: false }
  : aiffBitmap ? { name: 'bitmap514', tag: 1 << 16, order: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], little: false,
   stereo: [[10217, 0, 7225, 0, 5108, 0, 5108, 0, 5108, 0], [0, 10217, 7225, 0, 0, 5108, 0, 5108, 0, 5108]] }
  : bits === 'AIFCAtmos512' ? { name: 'atmos512', tag: (194 << 16) | 8, order: [0, 1, 2, 3, 4, 5, 6, 7], little: false,
   stereo: [[12104, 0, 8559, 0, 6052, 0, 6052, 0], [0, 12104, 8559, 0, 0, 6052, 0, 6052]] }
  : bits === 'AIFCQuad' ? { name: 'quad', tag: (108 << 16) | 4, order: [0, 1, 2, 3], little: false,
   stereo: [[19194, 0, 13573, 0], [0, 19194, 0, 13573]] }
  : bits === 'AIFCDVD41' ? { name: 'dvd41', tag: (137 << 16) | 5, order: [0, 1, 2, 3, 4], little: false,
    stereo: [[13573, 0, 9597, 0, 9597], [0, 13573, 9597, 0, 9597]] }
  : bits === 'AIFCAAC70' ? { name: 'aac70', tag: (143 << 16) | 7, order: [2, 0, 1, 3, 4, 5, 6], little: false,
    stereo: [[12104, 0, 8559, 6052, 0, 6052, 0], [0, 12104, 8559, 0, 6052, 0, 6052]] }
  : bits === 'AIFC50' ? { name: '50', tag: (117 << 16) | 5, order: [0, 1, 2, 3, 4], little: false,
   stereo: [[13573, 0, 9597, 9597, 0], [0, 13573, 9597, 0, 9597]] }
  : bits === 'AIFC61' ? { name: '61', tag: (125 << 16) | 7, order: [0, 1, 2, 3, 4, 5, 6], little: false,
   stereo: [[10498, 0, 7423, 0, 7423, 0, 7423], [0, 10498, 7423, 0, 0, 7423, 7423]] }
  : bits === 'AIFCWAVE61' ? { name: 'wave61', tag: (188 << 16) | 7, order: [0, 1, 2, 3, 4, 5, 6], little: false,
   stereo: [[10498, 0, 7423, 0, 7423, 7423, 0], [0, 10498, 7423, 0, 7423, 0, 7423]] }
  : bits === 'AIFC71' ? { name: '71', tag: (128 << 16) | 8, order: [0, 1, 2, 3, 4, 5, 6, 7], little: false,
   stereo: [[12104, 0, 8559, 0, 6052, 0, 6052, 0], [0, 12104, 8559, 0, 0, 6052, 0, 6052]] }
  : bits === 'AIFCDescribed51' ? { name: 'described51', tag: 0, order: [5, 3, 0, 2, 1, 4], little: false,
   stereo: [[13573, 0, 9597, 0, 9597, 0], [0, 13573, 9597, 0, 0, 9597]] }
  : bits === 'AIFCRaw51' ? { name: 'raw51', tag: (121 << 16) | 6, order: [0, 1, 2, 3, 4, 5], little: false,
   stereo: [[13467, 0, 9523, 0, 9523, 0], [0, 13467, 9523, 0, 0, 9523]] }
  : bits === 'AIFCMuLaw51' ? { name: 'mulaw51', tag: (121 << 16) | 6, order: [0, 1, 2, 3, 4, 5], little: false,
   stereo: [[13306, 0, 9409, 0, 9409, 0], [0, 13306, 9409, 0, 0, 9409]] }
  : bits === 'AIFC51' || bits === 'AIFCFloat51' ? { name: bits === 'AIFCFloat51' ? 'float51' : '51', tag: (123 << 16) | 6, order: [0, 2, 1, 4, 5, 3], little: true,
   stereo: [[13573, 0, 9597, 0, 9597, 0], [0, 13573, 9597, 0, 0, 9597]] } : undefined;
 const aifc=bits==='AIFCBlock'||!!aiffLayout||aifc20||unsignedAifc||ima4||adp4||!!dpcm||!!sowtDepth||bits==='twos'||taggedPcm!==undefined||bits==='AIFC'||bits==='AIFC_LE'||bits==='AIFC32'||!!floatAifc||(g711!==undefined&&!g711Wav);
 const channels=g711?[Array.from({length:4410},(_,i)=>codes[i%8]),Array.from({length:4410},(_,i)=>codes[7-i%8])]:pcm32?[Array.from({length:4410},(_,i)=>[-2147483648,2147483647,1073774591,1073774592,1073774593,-1073774593,-1073774592,-1073774591][i%8]),Array.from({length:4410},(_,i)=>i%2?32768:-32769)]:floating?[Array.from({length:4410},(_,i)=>(doublePrecision?[-1,1,1/65536-2**-45,-1/65536-2**-45,0,.25]:[-1,1,0,1/65536,-1/65536,.25])[i%6]),Array.from({length:4410},(_,i)=>i%2?.125:-.125)]:(partialPcm||aifc20)?[Array.from({length:4410},(_,i)=>[-524288,524287,-9,-8,-7,7,8,9][i%8]*16),Array.from({length:4410},(_,i)=>i%2?1920:-1920)]:signedPcm8?[Array.from({length:4410},(_,i)=>[-128,-1,0,1,127][i%5]),Array.from({length:4410},(_,i)=>i%2?72:-72)]:bits==='WAV8'||unsignedAifc?[Array.from({length:4410},(_,i)=>[0,127,128,129,255][i%5]),Array.from({length:4410},(_,i)=>i%2?200:56)]:bits===16||bits==='twos'||rifx||rf64||bw64||(bits==='AIFC'||bits==='AIFC_LE')||bits==='Extensible16'?[Array.from({length:4410},(_,i)=>i%2?32767:-32768),Array.from({length:4410},(_,i)=>i%3?1234:-2345)]:[Array.from({length:4410},(_,i)=>[-8388608,8388607,-129,128,1,0][i%6]),Array.from({length:4410},(_,i)=>i%3?345678:-456789)];
 const surroundMask=bits==='WAV60Hex'?0x137:surround70?(bits==='WAV70'?0x637:0x6c7):bits==='WAV714'?0x2d63f:bits==='WAV712'?0x563f:bits==='WAV514Back'?0x2d03f:bits==='WAV514Side'?0x2d60f:bits==='WAV512Back'?0x503f:bits==='WAV512Side'?0x560f:bits==='WAV71Wide'?0xff:bits==='WAV71WideSide'?0x6cf:bits==='WAV61Back'?0x13f:bits==='WAV61'?0x70f:
  bits==='WAV21'?0xb:bits==='WAVQuadSide'?0x603:surround===3?0x7:bits==='WAV31'?0xf:bits==='WAV40'?0x107:bits==='WAV41'?0x10f:surround===4?0x33:undefined;
 const aiffPulses = aiffLayout && aiffLayout.order.map(speaker =>
  Array.from({ length: 4410 }, (_, frame) => frame % aiffLayout.order.length === speaker ? 32767 : 0));
 const multichannelAiff = aiffLayout && aiffPulses && (bits === 'AIFCRaw51'
  ? unsignedPcmAifcFixture(aiffPulses.map(plane => plane.map(sample => sample ? 255 : 128)), 3)
  : bits === 'AIFCMuLaw51'
  ? g711AifcFixture(aiffPulses.map(plane => plane.map(sample => sample ? 0x80 : 0xff)), 3, 'ulaw')
  : bits === 'AIFCFloat51'
  ? float32AifcFixture(aiffPulses.map(channel => channel.map(sample => sample / 32768)), 3)
  : leftAlignedAiffFixture(aiffPulses, 16, true, 3, aiffLayout.little));
 const aifcBlock=bits==='AIFCBlock';
 const alignedAiff=aifcBlock ? blockAlignedAiffFixture(leftAlignedAiffFixture(channels,24,true),512):undefined;
 const source=alignedAiff??packedAdp4??(aiffLayout&&multichannelAiff?withAiffChannelTag(multichannelAiff,aiffLayout.tag,aiffBitmap,bits === 'AIFCDescribed51' ? aiffLayout.order.map(speaker => speaker + 1) : undefined):aifc20?leftAlignedAiffFixture(channels.map(channel=>channel.map(sample=>sample/16)),20,true,3,sowt20):dpcm?dpcmAifcFixture(dpcm,dpcmSamples.map(channel=>Array.from({length:4410},(_,frame)=>channel[frame%channel.length]))):surroundSamples?(surroundDepth!==16?extensibleWavFixture(surroundSamples,44100,surroundDepth,surroundFloat,surroundPcm20?20:surroundDepth,surround===8?0x63f:surround===5?0x607:0x60f):surroundPcm16WavFixture(surroundSamples,44100,surroundMask)):bw64?bw64WavFixture(pcm16WavFixture(channels,44100,true),true):rf64?rf64WavFixture(pcm16WavFixture(channels,44100,true,true),channels[0].length,true):rifx?rifxWavFixture(channels,44100,16,true,true):ima4?await readFile(new URL('../fixtures/import-tone-ima4.aifc',import.meta.url)):au?auFixture(channels,4,44100,false,littleAu,decAu):sowtDepth?pcmAifcFixture(channels,sowtDepth,3,true):bits==='twos'?twosPcmAifcFixture(channels,16,3):unsignedAifc?unsignedPcmAifcFixture(channels,3):taggedPcm?taggedPcmAifcFixture(channels,taggedPcm,3,littleTaggedPcm):g711?(g711Wav?g711WavFixture(channels,g711,44100):g711AifcFixture(channels,3,g711)):floatAifc?floatAifc(channels,3):flacFile?(bits==='FLACUnknownLength'?flacWithoutSampleTotal(flacFile):flacFile):(bits==='AIFC'||bits==='AIFC_LE'||bits==='AIFC32')?pcmAifcFixture(channels,bits==='AIFC32'?32:16,3,bits==='AIFC_LE'):bits==='PCM32'?pcm32WavFixture(channels,44100,true,true):bits==='ExtensiblePCM32'?extensibleWavFixture(channels,44100,32,false):bits==='ExtensibleFloat'?extensibleWavFixture(channels,44100,32):bits==='Float32'?float32WavFixture(channels,44100,true,true):bits==='Float64'?float64WavFixture(channels,44100,true,true):bits==='ExtensibleFloat64'?extensibleWavFixture(channels,44100,64):bits==='WAV8'?pcm8WavFixture(channels,44100,true,true):bits==='Vorbis'?await readFile(new URL('../fixtures/import-tone.ogg',import.meta.url)):bits==='Extensible16'||extensiblePcm24?extensibleWavFixture(channels,44100,bits==='Extensible16'?16:24,false,partialPcm?20:undefined):bits==='WAV24'?pcm24WavFixture(channels,44100,true,true):(bits===8?pcm8AiffFixture:bits===16?pcm16AiffFixture:bits===32?pcm32AiffFixture:pcm24AiffFixture)(channels,3)),before=Uint8Array.from(source),broken=pcm16AiffFixture([[0]]);broken[11]=67;
 await input.setInputFiles({name:'compressed.aiff',mimeType:'audio/aiff',buffer:Buffer.from(broken)});await submit.click();await expect(dialog.getByRole('alert')).toContainText('AIFF-C');
 expect(await page.evaluate(()=>Reflect.get(window,'importedAudio').size)).toBe(0);expect((await recovery(page)).assets).toEqual([]);
 if (alignedAiff) {
  const invalid=alignedAiff.slice(),header=new DataView(invalid.buffer);
  header.setUint32(78,header.getUint32(78)-1);
  await input.setInputFiles({name:'misaligned.aifc',mimeType:'audio/aiff',buffer:Buffer.from(invalid)});
  await submit.click();
  await expect(dialog.getByRole('alert')).toContainText('block alignment');
  expect(await page.evaluate(()=>Reflect.get(window,'importedAudio').size)).toBe(0);
  expect((await recovery(page)).assets).toEqual([]);
 }
 if (aiffLayout && multichannelAiff) {
  await input.setInputFiles({name:'unmapped.aifc',mimeType:'audio/aiff',buffer:Buffer.from(multichannelAiff)});
  await submit.click();
  await expect(dialog.getByRole('alert')).toContainText('requires a supported channel layout');
  expect(await page.evaluate(()=>Reflect.get(window,'importedAudio').size)).toBe(0);
  expect((await recovery(page)).assets).toEqual([]);
 }
 if (bits === 'AIFCFloat51' && aiffLayout && aiffPulses) {
  const malformed = aiffPulses.map(pulses => pulses.map(sample => sample / 32768));
  malformed[aiffLayout.order.indexOf(3)][0] = Infinity;
  const tagged = withAiffChannelTag(float32AifcFixture(malformed), aiffLayout.tag);
  await input.setInputFiles({ name: 'nonfinite-lfe.aifc', mimeType: 'audio/aiff', buffer: Buffer.from(tagged) });
  await submit.click();
  await expect(dialog.getByRole('alert')).toContainText('samples must be finite');
  expect(await page.evaluate(() => Reflect.get(window, 'importedAudio').size)).toBe(0);
  expect((await recovery(page)).assets).toEqual([]);
 }
 if (sowtDepth === 24 || sowtDepth === 32) {
  const invalid = Uint8Array.from(source);
  new DataView(invalid.buffer).setUint16(26, 16);
  await input.setInputFiles({name:'mismatched-sowt.aifc',mimeType:'audio/aiff',buffer:Buffer.from(invalid)});
  await submit.click();
  await expect(dialog.getByRole('alert')).toContainText('inconsistent AIFF audio data');
  expect(await page.evaluate(()=>Reflect.get(window,'importedAudio').size)).toBe(0);
 }
 if(surround){
  await dialog.getByText('Supported audio formats',{exact:true}).click();
  await expect(dialog.getByText(surroundFloat?'Multichannel float WAV':bits==='WAV21'?'2.1 WAV':bits==='WAV31'||bits==='WAV41'?'3.1 and 4.1 WAV':bits==='WAV712'||bits==='WAV714'?'7.1.2 and 7.1.4 WAV':twoHeightPairs?'5.1.4 WAV':heightPair?'5.1.2 WAV':surround===8?'7.1 WAV':surround70?'7.0 WAV':surround61?'6.1 WAV':bits==='WAV60Hex'?'6.0 WAV':surround===6?'5.1 WAV':surround===5?'5.0 WAV':bits==='WAV40'?'4.0 WAV':surround===4?'Quadraphonic WAV':'3.0 WAV',{exact:true})).toBeVisible();
  const invalid=surroundDepth!==16?extensibleWavFixture(surroundSamples!,44100,surroundDepth,surroundFloat,surroundDepth,0):
    surroundPcm16WavFixture(surroundSamples!,44100,0);
  await input.setInputFiles({name:'unmapped.wav',mimeType:'audio/wav',buffer:Buffer.from(invalid)});
  await submit.click();
  await expect(dialog.getByRole('alert')).toContainText('speaker mask');
  expect(await page.evaluate(()=>Reflect.get(window,'importedAudio').size)).toBe(0);
  if(surroundPcm20){
   const badPadding=Uint8Array.from(source);
   badPadding[68+3*3]|=1;
   await input.setInputFiles({name:'nonzero-lfe-padding.wav',mimeType:'audio/wav',buffer:Buffer.from(badPadding)});
   await submit.click();
   await expect(dialog.getByRole('alert')).toContainText('zero padding bits');
   expect(await page.evaluate(()=>Reflect.get(window,'importedAudio').size)).toBe(0);
   expect((await recovery(page)).assets).toEqual([]);
  }
 }
 if(au){
  const invalid=Uint8Array.from(source);
  new DataView(invalid.buffer).setUint32(8,invalid.length,littleAu);
  await input.setInputFiles({name:'invalid.au',mimeType:'audio/basic',buffer:Buffer.from(invalid)});
  await submit.click();await expect(dialog.getByRole('alert')).toContainText('AU audio data');
  expect(await page.evaluate(()=>Reflect.get(window,'importedAudio').size)).toBe(0);
  expect((await recovery(page)).assets).toEqual([]);
 }
 if(flac){
  await page.evaluate(()=>{const Base=window.OfflineAudioContext;Reflect.set(window,'flacDecodeContexts',0);window.OfflineAudioContext=new Proxy(Base,{construct(target,args){Reflect.set(window,'flacDecodeContexts',Reflect.get(window,'flacDecodeContexts')+1);return Reflect.construct(target,args);}});});
  const invalid=Uint8Array.from(source),view=new DataView(invalid.buffer);
  if (oggFlac) invalid[invalid.length - 1] ^= 1;
  else view.setBigUint64(18,(view.getBigUint64(18)&~0xfffffffffn)|1n);
  const unknownLength = bits === 'FLACUnknownLength';
  const brokenFlac = unknownLength ? source.subarray(0, source.length - 1) : invalid;
  await input.setInputFiles({name:oggFlac?'bad-page.oga':unknownLength?'truncated.flac':'false-total.flac',mimeType:oggFlac?'audio/ogg':'audio/flac',buffer:Buffer.from(brokenFlac)});await submit.click();await expect(dialog.getByRole('alert')).toContainText(oggFlac?'Ogg':'FLAC');
  expect(await page.evaluate(()=>Reflect.get(window,'flacDecodeContexts'))).toBe(0);expect(await page.evaluate(()=>Reflect.get(window,'importedAudio').size)).toBe(0);
 }
 if(aifc){
  const compressed=pcmAifcFixture([[0]]);compressed.set(new TextEncoder().encode('MAC3'),38);
  await input.setInputFiles({name:'compressed.aifc',mimeType:'audio/aiff',buffer:Buffer.from(compressed)});await submit.click();
  await expect(dialog.getByRole('alert')).toContainText('Unsupported AIFF-C encoding');
  expect(await page.evaluate(()=>Reflect.get(window,'importedAudio').size)).toBe(0);expect((await recovery(page)).assets).toEqual([]);
 }
 if (ima4) {
  const invalid = Uint8Array.from(source);
  invalid[73] = 127;
  await input.setInputFiles({name:'invalid-step.aifc',mimeType:'audio/aiff',buffer:Buffer.from(invalid)});
  await submit.click();
  await expect(dialog.getByRole('alert')).toContainText('ima4 packet step index');
  expect(await page.evaluate(()=>Reflect.get(window,'importedAudio').size)).toBe(0);
  expect((await recovery(page)).assets).toEqual([]);
 }
 if (packedAdp4) {
  const invalid = packedAdp4.slice();
  new DataView(invalid.buffer).setUint32(34, 2206);
  await input.setInputFiles({ name: 'wrong-adp4-frame-count.aifc', mimeType: 'audio/aiff', buffer: Buffer.from(invalid) });
  await submit.click();
  await expect(dialog.getByRole('alert')).toContainText('inconsistent AIFF audio data');
  expect(await page.evaluate(()=>Reflect.get(window,'importedAudio').size)).toBe(0);
  expect((await recovery(page)).assets).toEqual([]);
 }
 if (dpcm) {
  await dialog.getByText('Supported audio formats', { exact: true }).click();
  await expect(dialog.getByText(dpcm, { exact: true })).toBeVisible();
  const invalid = Uint8Array.from(source);
  new DataView(invalid.buffer).setUint32(34, 4411);
  await input.setInputFiles({name:'wrong-frame-count.aifc',mimeType:'audio/aiff',buffer:Buffer.from(invalid)});
  await submit.click();
  await expect(dialog.getByRole('alert')).toContainText('inconsistent AIFF audio data');
  expect(await page.evaluate(()=>Reflect.get(window,'importedAudio').size)).toBe(0);
 }
 if (taggedPcm || unsignedAifc) {
  if (unsignedAifc) {
    await dialog.getByText('Supported audio formats', { exact: true }).click();
    const format = dialog.getByRole('listitem').filter({ has: page.getByText('AIFF and AIFF-C', { exact: true }) });
    await expect(format).toContainText('unsigned 8-bit raw');
  }
  const invalid = Uint8Array.from(source);
  new DataView(invalid.buffer).setUint16(38, 16);
  await input.setInputFiles({name:'wrong-width.aifc',mimeType:'audio/aiff',buffer:Buffer.from(invalid)});
  await submit.click();
  await expect(dialog.getByRole('alert')).toContainText(`requires ${unsignedAifc ? '8-bit unsigned' : taggedPcm + '-bit'} PCM`);
  expect(await page.evaluate(()=>Reflect.get(window,'importedAudio').size)).toBe(0);
  expect((await recovery(page)).assets).toEqual([]);
 }
 if(bits==='Extensible24'){
  const invalid=extensibleWavFixture([[0],[0]]);new DataView(invalid.buffer).setUint32(40,12,true);
  await input.setInputFiles({name:'surround.wav',mimeType:'audio/wav',buffer:Buffer.from(invalid)});await submit.click();
  await expect(dialog.getByRole('alert')).toContainText('mono center or stereo left/right');
  expect(await page.evaluate(()=>Reflect.get(window,'importedAudio').size)).toBe(0);expect((await recovery(page)).assets).toEqual([]);
 }
 if(floating){
  for(const value of [NaN,doublePrecision?1+Number.EPSILON:1.5]){
   await input.setInputFiles({name:floatAifc?'invalid.aifc':'invalid.wav',mimeType:floatAifc?'audio/aiff':'audio/wav',buffer:Buffer.from(floatAifc?floatAifc([[value]]):bits==='ExtensibleFloat'?extensibleWavFixture([[value]],8000,32):bits==='ExtensibleFloat64'?extensibleWavFixture([[value]],8000,64):bits==='Float64'?float64WavFixture([[value]]):float32WavFixture([[value]]))});await submit.click();
   await expect(dialog.getByRole('alert')).toContainText(Number.isFinite(value)?'Lower the source level':'must be finite');
   expect(await page.evaluate(()=>Reflect.get(window,'importedAudio').size)).toBe(0);expect((await recovery(page)).assets).toEqual([]);
  }
 }
 if(partialPcm||aifc20){
  const invalid = Uint8Array.from(source);invalid[sowt20?89:aifc20?91:68] |= 1;
  await input.setInputFiles({name:aifc20?'padding.aifc':'padding.wav',mimeType:aifc20?'audio/aiff':'audio/wav',buffer:Buffer.from(invalid)});await submit.click();
  await expect(dialog.getByRole('alert')).toContainText('zero padding bits');
  expect(await page.evaluate(()=>Reflect.get(window,'importedAudio').size)).toBe(0);expect((await recovery(page)).assets).toEqual([]);
 }
 if(g711Wav){
  const invalid=Uint8Array.from(source);
  new DataView(invalid.buffer).setUint32(46,1,true);
  await input.setInputFiles({name:'invalid-fact.wav',mimeType:'audio/wav',buffer:Buffer.from(invalid)});await submit.click();
  await expect(dialog.getByRole('alert')).toContainText('G.711 WAV fact');
  expect(await page.evaluate(()=>Reflect.get(window,'importedAudio').size)).toBe(0);expect((await recovery(page)).assets).toEqual([]);
 }
 if(bits==='WAV24'){
  const invalid=pcm24WavFixture([[0]]);invalid[20]=3;
  await input.setInputFiles({name:'float.wav',mimeType:'audio/wav',buffer:Buffer.from(invalid)});await submit.click();
  await expect(dialog.getByRole('alert')).toContainText('WAV encoding must be integer PCM');
  expect(await page.evaluate(()=>Reflect.get(window,'importedAudio').size)).toBe(0);expect((await recovery(page)).assets).toEqual([]);
 }
 if (rifx) {
  await dialog.getByText('Supported audio formats', { exact: true }).click();
  await expect(dialog.getByText('Big-endian WAV (RIFX)', { exact: true })).toBeVisible();
  const invalid = Uint8Array.from(source);
  new DataView(invalid.buffer).setUint32(4, invalid.length - 8, true);
  await input.setInputFiles({name:'wrong-byte-order.wav',mimeType:'audio/wav',buffer:Buffer.from(invalid)});
  await submit.click();
  await expect(dialog.getByRole('alert')).toContainText('WAV RIFF or RIFX header');
  expect(await page.evaluate(()=>Reflect.get(window,'importedAudio').size)).toBe(0);
  expect((await recovery(page)).assets).toEqual([]);
 }
 if (rf64) {
  await dialog.getByText('Supported audio formats', { exact: true }).click();
  await expect(dialog.getByText('RF64 WAV', { exact: true })).toBeVisible();
  const invalid = Uint8Array.from(source);
  new DataView(invalid.buffer).setBigUint64(28, 1n << 55n, true);
  await input.setInputFiles({name:'oversized-rf64.wav',mimeType:'audio/wav',buffer:Buffer.from(invalid)});
  await submit.click();
  await expect(dialog.getByRole('alert')).toContainText('RF64 size or sample count exceeds the file length');
  expect(await page.evaluate(()=>Reflect.get(window,'importedAudio').size)).toBe(0);
  expect((await recovery(page)).assets).toEqual([]);
 }
 if (bw64) {
  await dialog.getByText('Supported audio formats', { exact: true }).click();
  await expect(dialog.getByText('BW64 WAV', { exact: true })).toBeVisible();
  const invalid = Uint8Array.from(source);
  new DataView(invalid.buffer).setBigUint64(28, 1n << 55n, true);
  await input.setInputFiles({name:'oversized.bw64',mimeType:'audio/wav',buffer:Buffer.from(invalid)});
  await submit.click();
  await expect(dialog.getByRole('alert')).toContainText('BW64 size exceeds the file length');
  expect(await page.evaluate(()=>Reflect.get(window,'importedAudio').size)).toBe(0);
  expect((await recovery(page)).assets).toEqual([]);
 }
 if (bits === 'AIFCAAC70') {
   await dialog.getByText('Supported audio formats', { exact: true }).click();
   await expect(dialog.getByText(/Core Audio AAC speaker tags include 6\.0, 6\.1, 7\.0/)).toBeVisible();
 }
 if (bits === 'AIFCAtmos512') {
   await dialog.getByText('Supported audio formats', { exact: true }).click();
   await expect(dialog.getByText(/Atmos speaker tags for PCM beds include 5\.1\.2/)).toBeVisible();
 }
 if (bits === 'AIFCWAVE61') {
   await dialog.getByText('Supported audio formats', { exact: true }).click();
   await expect(dialog.getByText(/Core Audio WAVE speaker tags include 4\.0, 5\.0, 5\.1, 6\.1 and 7\.1/)).toBeVisible();
 }
 const wav = surround||bw64||rf64||rifx||g711Wav||bits==='PCM32'||bits==='ExtensiblePCM32'||(floating&&!aifc)||bits==='WAV8'||bits==='WAV24'||bits==='Extensible16'||extensiblePcm24;
 const name = bw64?'stereo.BW64':au?'stereo.SND':oggFlac?'stereo.oga':flac?'stereo.flac':aifc?'stereo.aifc':bits==='Vorbis'?'stereo.ogg':wav?'stereo.wav':'stereo.AIF';
 const mimeType = au?'audio/basic':oggFlac?'audio/ogg':flac?'audio/flac':bits==='Vorbis'?'audio/ogg':wav?'audio/wav':'audio/aiff';
 await input.setInputFiles({name,mimeType,buffer:Buffer.from(source)});
 const expectSamePlayhead = flac ? await dropFlacOnTimeline(page, Uint8Array.from(source), name, 0) : undefined;
 if(au){
  await dialog.getByRole('button',{name:'Close dialog',exact:true}).click();
  await dropAudioOnStage(page,Uint8Array.from(source),name,1,project.layers[0].name);
 }
 await submit.click();await expectAudioImportComplete(page);
 await expectSamePlayhead?.();
 const loaded=await recovery(page) as Project,asset=loaded.assets[0];
 expect(asset.audio).toEqual({name,format:'pcm16-wav',sampleRate:ima4||bits==='Vorbis'||flac?48000:44100,channels:2,frames:ima4||flac?11520:bits==='Vorbis'?11392:4410});
 expect(loaded.audioClips?.[0]).toMatchObject({assetId:asset.id,layerId:project.layers[0].id,startFrame:0});
 const stored=await page.evaluate(path=>Array.from((Reflect.get(window,'importedAudio') as Map<string,Uint8Array>).get(path)!),asset.path);
 if (littleAu) await writeFile(test.info().outputPath('little-endian-au-import.wav'), Uint8Array.from(stored));
 if (decAu) {
  await writeFile(test.info().outputPath('dec-source.snd'), source);
  await writeFile(test.info().outputPath('dec-import.wav'), Uint8Array.from(stored));
 }
 if (aifc20) {
  await writeFile(test.info().outputPath('pcm20-source.aifc'), source);
  await writeFile(test.info().outputPath('pcm20-import.wav'), Uint8Array.from(stored));
 }
 const decoded=decodePcm16Wav(Uint8Array.from(stored));
 if (sowtDepth === 24 || sowtDepth === 32) {
  await writeFile(test.info().outputPath('source-sowt.aifc'),source);
  await writeFile(test.info().outputPath('imported-sowt.wav'),Uint8Array.from(stored));
 }
 if (aifcBlock) {
  const expected=channels.map(channel=>channel.map(sample=>Math.min(32767,Math.round(sample/256))||0));
  expect(decoded.channels.map(channel=>Array.from(channel,value=>value*32768))).toEqual(expected);
  await writeFile(test.info().outputPath('source-block.aifc'),source);
  await writeFile(test.info().outputPath('imported-block.wav'),Uint8Array.from(stored));
 } else if (surround) {
  const expected = bits==='WAV21'?
   [[32767,0,0,32767,-32768],[0,32767,0,32767,-32768]]
   : bits==='WAV31'?
   [[19194,0,13573,0,32767,-32768],[0,19194,13573,0,32767,-32768]]
   : bits==='WAV41'?
   [[13573,0,9597,0,9597,32767,-32768],[0,13573,9597,0,9597,32767,-32768]]
   : bits==='WAV40'?
   [[13573,0,9597,9597,32767,-32768],[0,13573,9597,9597,32767,-32768]]
   : surround===5
   ? [[13573,0,9598,9598,0,32767,-32768],[0,13573,9598,0,9598,32767,-32768]]
   : surroundPcm24||surroundFloat
   ? [[13573,0,9598,0,9598,0,32767,-32768],[0,13573,9598,0,0,9598,32767,-32768]]
   : surround70
   ? [[12104,0,8559,6052,0,6052,0,32767,-32768],[0,12104,8559,0,6052,0,6052,32767,-32768]]
   : bits==='WAV60Hex'
   ? [[10498,0,7423,7423,0,7423,32767,-32768],[0,10498,7423,0,7423,7423,32767,-32768]]
   : bits==='WAV61Back'
   ? [[10498,0,7423,0,7423,0,7423,32767,-32768],[0,10498,7423,0,0,7423,7423,32767,-32768]]
   : bits==='WAV61'
   ? [[10498,0,7423,0,7423,7423,0,32767,-32768],[0,10498,7423,0,7423,0,7423,32767,-32768]]
   : bits==='WAV714'
   ? [[8839,0,6250,0,4419,0,4419,0,4419,0,4419,0,32767,-32768],[0,8839,6250,0,0,4419,0,4419,0,4419,0,4419,32767,-32768]]
   : surround===10
   ? [[10217,0,7225,0,5108,0,5108,0,5108,0,32767,-32768],[0,10217,7225,0,0,5108,0,5108,0,5108,32767,-32768]]
   : surround===8
   ? [[12104,0,8559,0,6052,0,6052,0,32767,-32768],[0,12104,8559,0,0,6052,0,6052,32767,-32768]]
   : surround===6
     ? [[13573,0,9597,0,9597,0,32767,-32768],[0,13573,9597,0,0,9597,32767,-32768]]
     : surround===4
       ? [[19194,0,13573,0,32767,-32768],[0,19194,0,13573,32767,-32768]]
       : [[19194,0,13573,32767,-32768],[0,19194,13573,32767,-32768]];
  expect(decoded.channels.map(channel=>Array.from(channel,value=>value*32768)))
    .toEqual(expected.map(channel=>Array.from({length:4410},(_,frame)=>channel[frame%channel.length])));
  await writeFile(test.info().outputPath('surround-source.wav'),source);
  await writeFile(test.info().outputPath('surround-stereo.wav'),Uint8Array.from(stored));
 } else if (aiffLayout) {
  const { stereo: expected, name: layout } = aiffLayout;
  expect(decoded.channels.map(channel=>Array.from(channel,value=>value*32768)))
    .toEqual(expected.map(channel=>Array.from({length:4410},(_,frame)=>channel[frame%channel.length])));
  await writeFile(test.info().outputPath('source-'+layout+'.aifc'),source);
  await writeFile(test.info().outputPath('imported-'+layout+'.wav'),Uint8Array.from(stored));
 } else if (packedAdp4) {
  const reference = [13, 19, 27, 41, 35, 9, 59, 162, 383, 857, 1877, 4063, 7499, 1552, 3983, 9140];
  expect(decoded.channels.map(channel => Array.from(channel.slice(0, 16), sample => sample * 32768)))
   .toEqual([reference, reference.map(sample => -sample)]);
  await writeFile(test.info().outputPath('source-adp4.aifc'), source);
  await writeFile(test.info().outputPath('imported-adp4.wav'), Uint8Array.from(stored));
 } else if (dpcm) {
  const expected = dpcm==='CBD2'
   ? [[15,15,16,1,1,32006,32767,0,-32768,-32768],[-15,-15,-16,-1,-1,-32006,-32768,0,31255,31255]]
   : [[200,218,268,32,14,32272,32767,8,-32768,-32768],[-200,-218,-268,-32,-14,-32272,-32768,-8,31752,31754]];
  expect(decoded.channels.map(channel=>Array.from(channel,value=>value*32768)))
    .toEqual(expected.map(channel=>Array.from({length:4410},(_,frame)=>channel[frame%channel.length])));
  await writeFile(test.info().outputPath(dpcm.toLowerCase() + '-source.aifc'),source);
  await writeFile(test.info().outputPath(dpcm.toLowerCase() + '-import.wav'),Uint8Array.from(stored));
 } else if (ima4) {
  const reference = await readFile(new URL('../fixtures/import-tone-ima4.pcm', import.meta.url));
  expect(Buffer.from(stored).subarray(44)).toEqual(reference);
 } else if(bits==='Vorbis'||flac){
  const reference=await readFile(new URL(flac?'../fixtures/import-tone-flac.pcm':'../fixtures/import-tone-vorbis.pcm',import.meta.url));
  for(let frame=0;frame<reference.length/4;frame++)for(let channel=0;channel<2;channel++)expect(Math.abs(decoded.channels[channel][frame]-reference.readInt16LE(frame*4+channel*2)/32768)).toBeLessThan(.0001);
 }else expect(decoded.channels.map(c=>Array.from(c))).toEqual(channels.map(c=>c.map(n=>{const q=g711?decodedG711[codes.indexOf(n)]:pcm32?Math.min(32767,Math.max(-32768,Math.floor(n/65536+.5))):floating?Math.min(32767,Math.max(-32768,Math.round(n*32768))):signedPcm8?n*256:bits==='WAV8'||unsignedAifc?(n-128)*256:Math.min(32767,Math.max(-32768,Math.floor(n/(au||bits===24||sowtDepth===24||taggedPcm===24||bits==='WAV24'||extensiblePcm24||aifc20?256:1)+.5)));return q===0?0:q/32768;})));
 expect(Uint8Array.from(source)).toEqual(before);
 await expect(page.locator('[data-waveform-state]')).toHaveAttribute('data-waveform-state','ready');
 await expect(page.locator('[data-waveform-samples]')).not.toHaveAttribute('d','');
 await page.getByLabel('Drawing stage',{exact:true}).focus();await page.keyboard.press('Control+z');
 await expect.poll(async()=>(await recovery(page)).assets.length).toBe(0);await page.keyboard.press('Control+Shift+z');
 await expect.poll(async()=>(await recovery(page)).assets.length).toBe(1);
});
for (const codec of ['Opus', 'Vorbis', 'FLAC'] as const) for (const mixed of [false, true])
test(`imports ${mixed ? 'mixed-layout ' : ''}chained Ogg ${codec} onto the timeline after admitting every link`, async ({ page }, testInfo) => {
  const license = process.env.SPLASH_TEST_LICENSE;
  test.skip(!license, 'Run with the isolated licensing fixture.');
  const project = newProject(), folder = `C:/SplashTests/Chained${codec}.spl`;
  const opus = codec === 'Opus', flac = codec === 'FLAC', extension = opus ? 'opus' : flac ? 'oga' : 'ogg';
  const name = flac ? 'chained.flac' : 'chained.ogg';
  const stereoFrames = codec === 'Vorbis' ? 11392 : 11520;
  const monoFrames = codec === 'Vorbis' ? 7072 : 7200;
  const monoFirst = mixed && codec !== 'Vorbis';
  const firstFrames = monoFirst ? monoFrames : stereoFrames;
  const secondFrames = mixed && !monoFirst ? monoFrames : stereoFrames;
  const fixture = flac ? 'import-tone-ogg-flac.oga' : `import-tone.${extension}`;
  const stereo = Uint8Array.from(await readFile(new URL(`../fixtures/${fixture}`, import.meta.url)));
  const mono = mixed ? Uint8Array.from(await readFile(new URL(`../fixtures/import-mono.${extension}`, import.meta.url))) : stereo;
  const first = withOggSerial(monoFirst ? mono : stereo, 1);
  const second = withOggSerial(mixed && !monoFirst ? mono : stereo, 2, opus && !mixed ? -6 * 256 : undefined);
  const chain = Buffer.concat([first, second]);
  await page.addInitScript(({ project, folder, license }) => {
    if (window !== window.top) return;
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder, manifest: null }));
    const audio = new Map<string, Uint8Array>();
    Reflect.set(window, 'opusChainWrites', audio);
    Reflect.set(window, 'opusChainDecodes', 0);
    const decode = OfflineAudioContext.prototype.decodeAudioData;
    OfflineAudioContext.prototype.decodeAudioData = function (this: OfflineAudioContext, bytes: ArrayBuffer) {
      Reflect.set(window, 'opusChainDecodes', Reflect.get(window, 'opusChainDecodes') + 1);
      return decode.call(this, bytes);
    };
    Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
      invoke: async (command: string, args?: unknown) => {
        if (command === 'read_license') return license;
        if (command === 'project_operation') return (args as { request: { op: string } }).request.op === 'select' ? folder : false;
        if (command === 'project_audio_read') return audio.get((args as { owner: { path: string } }).owner.path)?.slice().buffer;
        if (command === 'project_audio_write') {
          const bytes = new Uint8Array(args as ArrayBuffer);
          const boundary = 4 + new DataView(bytes.buffer).getUint32(0, true);
          const owner = JSON.parse(new TextDecoder().decode(bytes.subarray(4, boundary)));
          audio.set(owner.path, bytes.slice(boundary));
        }
        return null;
      },
    });
  }, { project, folder, license });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await page.getByRole('button', { name: 'Control', exact: true }).click();
  await page.getByRole('button', { name: 'Import audio...', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Import audio', exact: true });
  const input = dialog.getByLabel('Audio file');
  const submit = dialog.getByRole('button', { name: 'Import audio asset', exact: true });
  await dialog.getByLabel('Place on timeline at frame 1', { exact: true }).check();
  await input.setInputFiles({ name: `truncated.${extension}`, mimeType: 'audio/ogg', buffer: chain.subarray(0, chain.length - 1) });
  await submit.click();
  await expect(dialog.getByRole('alert')).toContainText(flac ? 'Invalid or unsupported Ogg FLAC stream' : `Truncated Ogg ${codec} page`);
  const counts = () => page.evaluate(() => ({
    writes: Reflect.get(window, 'opusChainWrites').size, decodes: Reflect.get(window, 'opusChainDecodes'),
  }));
  expect(await counts()).toEqual({ writes: 0, decodes: 0 });
  await input.setInputFiles({ name, mimeType: 'audio/ogg', buffer: chain });
  await submit.click();
  await expectAudioImportComplete(page);
  expect(await counts()).toEqual({ writes: 1, decodes: 2 });
  const loaded = await recovery(page) as Project;
  const asset = loaded.assets[0];
  expect(asset.audio).toMatchObject({ name, channels: 2, frames: firstFrames + secondFrames, sampleRate: 48000 });
  expect(loaded.audioClips).toEqual([expect.objectContaining({ startFrame: 0, layerId: project.layers[0].id, assetId: asset.id })]);
  const stored = Uint8Array.from(await page.evaluate(path => Array.from(
    Reflect.get(window, 'opusChainWrites').get(path) as Uint8Array), asset.path));
  const decoded = decodePcm16Wav(stored);
  if (mixed) {
    const monoSamples = (channel: Float32Array) => monoFirst ? channel.slice(0, firstFrames) : channel.slice(firstFrames);
    const stereoSamples = (channel: Float32Array) => monoFirst ? channel.slice(firstFrames) : channel.slice(0, firstFrames);
    const [left, right] = decoded.channels;
    expect(monoSamples(left)).toEqual(monoSamples(right));
    expect(Math.max(...monoSamples(left).map(Math.abs))).toBeGreaterThan(.07);
    expect(Math.max(...stereoSamples(left).map(Math.abs))).toBeGreaterThan(.07);
    if (opus) expect(stereoSamples(left)).not.toEqual(stereoSamples(right));
  } else {
    for (const channel of decoded.channels) {
      const firstLink = channel.slice(0, firstFrames);
      const secondLink = channel.slice(firstFrames);
      const firstPeak = Math.max(...firstLink.map(Math.abs));
      const secondPeak = Math.max(...secondLink.map(Math.abs));
      expect(firstPeak).toBeGreaterThan(.07);
      if (opus) expect(secondPeak / firstPeak).toBeCloseTo(10 ** (-6 / 20), 3);
      else expect(secondLink).toEqual(firstLink);
    }
  }
  await writeFile(testInfo.outputPath('chained-import.wav'), stored);
  await writeFile(testInfo.outputPath(`link-a.${extension}`), first);
  await writeFile(testInfo.outputPath(`link-b.${extension}`), second);
});

test('loops selected timeline audio, restores the selection on Stop and plays the mix in reverse', async ({ page }) => {
 const project = newProject(), folder = 'C:/SplashTests/SelectedLoop.spl';
 project.duration = 12;
 project.fps = 29.97;
 project.assets = [{ id: 'tone', path: 'assets/audio/tone.wav',
   audio: { name: 'Tone', format: 'pcm16-wav', sampleRate: 8000, channels: 1, frames: 800 } }];
 project.audioClips = [{ id: 'loop', assetId: 'tone', layerId: project.layers[0].id, startFrame: 1,
   offsetSamples: 100, endSamples: 700, loopToEnd: true, gain: .5 }];
 const samples = Array.from({ length: 800 }, (_, sample) => sample * 2 - 600);
 const bytes = pcm16WavFixture([samples]);
 await page.addInitScript(({ project, folder, bytes }) => {
   if (window !== window.top) return;
   localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder, manifest: null }));
   Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
     invoke: async (command: string, args?: unknown) => {
       if (command === 'project_operation') return (args as { request: { op: string } }).request.op === 'select' ? folder : false;
       if (command === 'project_audio_read') return Uint8Array.from(bytes).buffer;
       return null;
     } });
   const clock = { time: 0, buffers: [] as { samples: number[]; loop: boolean; offset: number }[],
     stopped: 0, closed: 0, paused: 0, resumed: 0 };
   Reflect.set(window, 'selectionAudioClock', clock);
   window.AudioContext = class {
     sampleRate = 8000;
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
           clock.buffers.push({ samples: Array.from(this.buffer!.getChannelData(0)), loop: this.loop, offset });
         },
       };
     }
   } as unknown as typeof AudioContext;
 }, { project, folder, bytes: [...bytes] });
 await page.goto('/');
 const recover = page.getByRole('button', { name: 'Recover changes', exact: true });
 const splash = page.getByRole('button', { name: 'Open editor', exact: true });
 await expect(recover.or(splash).first()).toBeVisible();
 if (await splash.isVisible()) await splash.click();
 await recover.click();
 await page.getByLabel('Layers to select from', { exact: true }).selectOption('visible');
 const timeline = page.getByLabel('Timeline frames', { exact: true });
 const waveform = page.getByRole('slider', { name: 'Audio waveform timeline position' });
 await timeline.click({ position: { x: 2 * 18 + 8, y: 40 } });
 await timeline.click({ position: { x: 4 * 18 + 8, y: 40 }, modifiers: ['Shift'] });
 const control = page.getByRole('button', { name: 'Control', exact: true });
 await control.click();
 const command = page.getByRole('button', { name: 'Loop selected frames with audio', exact: true });
 await expect(command).toBeEnabled();
 await command.click();
 const records = () => page.evaluate(() => Reflect.get(window, 'selectionAudioClock').buffers as
   { samples: number[]; loop: boolean; offset: number }[]);
 await expect.poll(async () => (await records()).length).toBe(1);
 const expected = Array.from({ length: 1335 - 534 }, (_, sample) => samples[100 + (534 + sample - 267) % 600] / 65536);
 expect((await records())[0]).toEqual({ samples: expected, loop: true, offset: 0 });
 await expect(waveform).toHaveAttribute('aria-valuenow', '3');
 const clock = (time: number) => page.evaluate(time => { Reflect.get(window, 'selectionAudioClock').time = time; }, time);
 await clock((expected.length - .25) / 8000);
 await expect(waveform).toHaveAttribute('aria-valuenow', '5');
 await control.click();
 const pause = page.getByRole('button', { name: 'Pause timeline playback', exact: true });
 await expect(pause).toBeVisible();
 await pause.click();
 await expect.poll(() => page.evaluate(() => Reflect.get(window, 'selectionAudioClock').paused)).toBe(1);
 await expect(waveform).toHaveAttribute('aria-valuenow', '5');
 await control.click();
 await page.getByRole('button', { name: 'Resume timeline playback', exact: true }).click();
 await expect.poll(() => page.evaluate(() => Reflect.get(window, 'selectionAudioClock').resumed)).toBe(1);
 expect(await records()).toHaveLength(1);
 await clock((expected.length + .25) / 8000);
 await expect(waveform).toHaveAttribute('aria-valuenow', '3');
 await control.click();
 await pause.click();
 await expect.poll(() => page.evaluate(() => Reflect.get(window, 'selectionAudioClock').paused)).toBe(2);
 await control.click();
 await page.getByRole('button', { name: /^Stop(?:$|\s)/ }).first().click();
 await expect(waveform).toHaveAttribute('aria-valuenow', '5');
 expect(await page.evaluate(() => {
   const { stopped, closed } = Reflect.get(window, 'selectionAudioClock');
   return { stopped, closed };
 })).toEqual({ stopped: 1, closed: 1 });
 await control.click();
 await expect(command).toBeEnabled();
 const reverse = page.getByRole('button', { name: 'Play timeline audio in reverse', exact: true });
 await clock(0);
 await reverse.click();
 await expect.poll(async () => (await records()).length).toBe(2);
 const reverseSamples = Array.from({ length: 1335 }, (_, sample) => {
   const source = 1334 - sample;
   return source < 267 ? 0 : samples[100 + (source - 267) % 600] / 65536;
 });
 expect((await records())[1]).toEqual({ samples: reverseSamples, loop: false, offset: 0 });
 await expect(waveform).toHaveAttribute('aria-valuenow', '5');
 await clock((267 + .25) / 8000);
 await expect(waveform).toHaveAttribute('aria-valuenow', '4');
 await clock((1335 + .25) / 8000);
 await expect(waveform).toHaveAttribute('aria-valuenow', '1');
 await expect.poll(() => page.evaluate(() => Reflect.get(window, 'selectionAudioClock').closed)).toBe(2);
 expect(await recovery(page)).toEqual(project);
});

for (const owner of ['layer', 'scene'] as const) test(`splits a trimmed ${owner} clip and keeps its fades and envelopes in the exported WAV`, async ({ page }) => {
 const license = process.env.SPLASH_TEST_LICENSE;
 test.skip(!license, 'Run with the isolated licensing fixture.');
 const project = newProject(), folder = 'C:/SplashTests/Split.spl';
 project.duration = 16;
 project.fps = 20;
 project.assets = [{ id: 'tone', path: 'assets/audio/tone.wav',
   audio: { name: 'Tone', format: 'pcm16-wav', sampleRate: 8000, channels: 1, frames: 4800 } }];
 project.audioClips = [{ id: 'cue', assetId: 'tone', ...(owner === 'layer' ? { layerId: project.layers[0].id } : {}), startFrame: 1,
   offsetSamples: 400, endSamples: 4400, gain: .6, fadeInSamples: 80, fadeOutSamples: 160,
   volumeEnvelope: [{ sample: 0, gain: .25 }, { sample: 2600, gain: 1 }],
   balanceEnvelope: [{ sample: 0, balance: -1 }, { sample: 3200, balance: 1 }] }];
 if (owner === 'layer') project.layers[0].keys.push({ frame: 1, shapes: [] });
 const bytes = pcm16WavFixture([Array.from({ length: 4800 }, (_, i) => (i * 731) % 20000 - 10000)]);
 await page.addInitScript(({ project, folder, license, bytes }) => {
   if (window !== window.top) return;
   if (!localStorage.getItem('splash-recovery-v1'))
     localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder, manifest: null }));
   Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
     invoke: async (command: string, args?: unknown) => {
       if (command === 'project_operation') return (args as { request: { op: string } }).request.op === 'select' ? folder : false;
       if (command === 'read_license') return license;
       if (command === 'project_audio_read') return Uint8Array.from(bytes).buffer;
       return null;
     } });
 }, { project, folder, license, bytes: [...bytes] });
 await page.goto('/');
 await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
 const control = () => page.getByRole('button', { name: 'Control', exact: true }).click();
 const wav = async () => {
   await control();
   await page.getByRole('button', { name: 'Preview saved audio...', exact: true }).click();
   await page.getByLabel('Use project folder WAV files').check();
   await page.getByRole('button', { name: 'Prepare audio', exact: true }).click();
   await expect(page.getByText(/Audio prepared. Playback starts/)).toBeVisible();
   const pending = page.waitForEvent('download');
   await page.getByRole('button', { name: 'Download prepared WAV', exact: true }).click();
   const output = await readFile((await (await pending).path())!);
   await page.getByRole('dialog').getByRole('button', { name: 'Close dialog', exact: true }).click();
   return output;
 };
 const original = await wav();
 const timeline = page.getByLabel('Timeline frames', { exact: true });
 const clipSurface = owner === 'layer' ? timeline : page.getByRole('slider', { name: 'Audio waveform timeline position' });
 const clipMenu = (index: number) => openTimelineAudioMenu(clipSurface, { x: index * 18 + 8, y: owner === 'layer' ? 40 : 16 });
 const editClip = page.getByRole('menuitem', { name: 'Edit audio clip: Tone', exact: true });
 const dialog = page.getByRole('dialog', { name: 'Edit audio clips', exact: true });
 await clipMenu(1);
 await expect(editClip).toBeVisible();
 await editClip.click();
 await expect(dialog.getByRole('combobox', { name: 'Clip 1 asset', exact: true })).toBeFocused();
 await expect(dialog.getByRole('button', { name: 'Move clip 1 to frame 2', exact: true })).toBeVisible();
 await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
 await expect(clipSurface).toBeFocused();
 await clipMenu(11);
 await expect(page.getByRole('menu', { name: 'Editing actions' })).toBeVisible();
 await expect(editClip).toHaveCount(0);
 await expect(page.getByRole('menuitem', { name: /^Remove audio clip/ })).toHaveCount(0);
 await expect(page.getByRole('menuitem', { name: /^Trim audio/ })).toHaveCount(0);
 await page.keyboard.press('Escape');
 if (owner === 'layer') {
   await clipMenu(1);
   await page.getByRole('menuitem', { name: 'Remove audio clip: Tone', exact: true }).click();
   const afterRemoval = structuredClone(project);
   delete afterRemoval.audioClips;
   await expect.poll(() => recovery(page)).toEqual(afterRemoval);
   await expect(page.getByRole('slider', { name: 'Audio waveform timeline position' })).toHaveCount(0);
   await expect(timeline).toBeFocused();
   await timeline.press('Control+z');
   await expect.poll(() => recovery(page)).toEqual(project);
 }
 await timeline.click({ position: { x: 5 * 18 + 8, y: 10 } });
 const open = async () => {
   await control();
   await page.getByRole('button', { name: 'Edit audio clips...', exact: true }).click();
   await showAudioClipSection(page,'Trim & fades');
 };
 if (owner === 'layer') {
   await open();
   const trimEnd = dialog.getByRole('button', { name: 'Trim end of clip 1 to frame 6', exact: true });
   await trimEnd.click();
   await expect(dialog.getByLabel('Clip 1 out point samples', { exact: true })).toHaveValue('2000');
   expect(await recovery(page)).toEqual(project);
   await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
   await open();
   await expect(dialog.getByLabel('Clip 1 out point samples', { exact: true })).toHaveValue('4400');
   await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
 }
 const decode = (bytes: Buffer) => page.evaluate(async bytes => {
   const context = new OfflineAudioContext(2, 1, 8000);
   const audio = await context.decodeAudioData(Uint8Array.from(bytes).buffer);
   return Array.from({ length: audio.numberOfChannels }, (_, index) => Array.from(audio.getChannelData(index)));
 }, [...bytes]);
 const before = await decode(original);
 const reset = async () => {
   await timeline.press('Control+z');
   await expect.poll(() => recovery(page)).toEqual(project);
 };
 await clipMenu(5);
 const trimEndHere = page.getByRole('menuitem', { name: 'Trim audio end here', exact: true });
 await expect(trimEndHere).toBeVisible();
 await trimEndHere.press('Enter');
 await expect(clipSurface).toBeFocused();
 expect((await recovery(page)).audioClips).toMatchObject([{ id: 'cue', startFrame: 1, endSamples: 2000, fadeInSamples: 80 }]);
 const left = await decode(await wav());
 expect(left).toHaveLength(2);
 left.forEach((channel, index) => {
   expect(channel.slice(0, 2000)).toEqual(before[index].slice(0, 2000));
   expect(channel.slice(2000).every(sample => sample === 0)).toBe(true);
 });
 await reset();

 await clipMenu(5);
 const trimStartHere = page.getByRole('menuitem', { name: 'Trim audio start here', exact: true });
 await expect(trimStartHere).toBeVisible();
 await trimStartHere.click();
 await expect(clipSurface).toBeFocused();
 const trimmed = await recovery(page);
 expect(trimmed.audioClips).toMatchObject([{ id: 'cue', startFrame: 5, offsetSamples: 2000, endSamples: 4400, fadeOutSamples: 160 }]);
 const right = await decode(await wav());
 expect(right).toHaveLength(2);
 right.forEach((channel, index) => {
   expect(channel.slice(0, 2000).every(sample => sample === 0)).toBe(true);
   expect(channel.slice(2000)).toEqual(before[index].slice(2000));
 });
 await reset();
 await timeline.press('Control+Shift+z');
 await expect.poll(() => recovery(page)).toEqual(trimmed);
 await reset();
 await open();
 const split = dialog.getByRole('button', { name: 'Split clip 1 at frame 6', exact: true });
 await split.click();
 await expect(dialog.getByLabel('Clip 2 offset samples')).toHaveValue('2000');
 expect(await recovery(page)).toEqual(project);
 await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
 await open();
 await expect(dialog.getByRole('button', { name: 'Select clip 2', exact: true })).toHaveCount(0);
 await split.click();
 await dialog.getByRole('button', { name: 'Apply audio clips', exact: true }).click();
 const applied = await recovery(page);
 expect(applied.audioClips).toHaveLength(2);
 expect(applied.audioClips[0]).toMatchObject({ endSamples: 2000, fadeInSamples: 80 });
 expect(applied.audioClips[1]).toMatchObject({ startFrame: 5, offsetSamples: 2000, fadeOutSamples: 160 });
 if (owner === 'layer') expect(applied.layers[0].keys).toContainEqual({ frame: 5, shapes: [] });
 await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
 const exported = await wav();
 expect(exported).toEqual(original);
 const decoded = await page.evaluate(async base64 => {
   const bytes = Uint8Array.from(atob(base64), character => character.charCodeAt(0));
   const context = new OfflineAudioContext(2, 1, 8000);
   const audio = await context.decodeAudioData(bytes.buffer);
   const samples = audio.getChannelData(0);
   return { rate: audio.sampleRate, frames: audio.length, channels: audio.numberOfChannels,
     silentLead: samples.slice(0, 400).every(sample => sample === 0), peak: Math.max(...samples.map(Math.abs)) };
 }, exported.toString('base64'));
 expect(decoded).toMatchObject({ rate: 8000, frames: 6400, channels: 2, silentLead: true });
 expect(decoded.peak).toBeGreaterThan(.05);
 await timeline.press('Control+z');
 await expect.poll(() => recovery(page)).toEqual(project);
 await timeline.press('Control+Shift+z');
 await expect.poll(() => recovery(page)).toEqual(applied);
 await timeline.press('Control+z');
 const command = page.getByRole('menuitem', { name: 'Split audio', exact: true });
 if (owner === 'layer') {
   await openTimelineAudioMenu(timeline, { x: 1 * 18 + 8, y: 40 });
   await expect(page.getByRole('menu', { name: 'Editing actions' })).toBeVisible();
   await expect(command).toHaveCount(0);
   await expect(page.getByRole('menuitem', { name: /^Trim audio/ })).toHaveCount(0);
   await page.keyboard.press('Escape');
   const lock = page.getByRole('button', { name: 'Toggle lock ' + project.layers[0].name, exact: true });
   await lock.click();
   await openTimelineAudioMenu(timeline, { x: 5 * 18 + 8, y: 40 });
   await expect(page.getByRole('menu', { name: 'Editing actions' })).toBeVisible();
   await expect(command).toHaveCount(0);
   await expect(page.getByRole('menuitem', { name: /^Trim audio/ })).toHaveCount(0);
   await page.keyboard.press('Escape');
   await lock.click();
   await timeline.click({ position: { x: 3 * 18 + 8, y: 40 } });
   await timeline.click({ position: { x: 8 * 18 + 8, y: 40 }, modifiers: ['Shift'] });
   await openTimelineAudioMenu(timeline, { x: 5 * 18 + 8, y: 40 });
 } else {
   await timeline.click({ position: { x: 5 * 18 + 8, y: 10 } });
   const waveform = page.getByRole('slider', { name: 'Audio waveform timeline position' });
   await openTimelineAudioMenu(waveform, { x: 1 * 18 + 8, y: 23 });
   await expect(page.getByRole('menuitem', { name: 'Edit audio clips…', exact: true })).toBeVisible();
   await expect(command).toHaveCount(0);
   await page.keyboard.press('Escape');
   await openTimelineAudioMenu(waveform);
 }
 await expect(command).toBeVisible();
 await command.click();
 const fromMenu = await recovery(page);
 expect(fromMenu.audioClips).toHaveLength(2);
 expect(fromMenu.audioClips![0]).toEqual(applied.audioClips![0]);
 expect({ ...fromMenu.audioClips![1], id: applied.audioClips![1].id }).toEqual(applied.audioClips![1]);
 expect(fromMenu.layers).toEqual(applied.layers);
 await timeline.press('Control+z');
 await expect.poll(() => recovery(page)).toEqual(project);
 await timeline.press('Control+Shift+z');
 await expect.poll(() => recovery(page)).toEqual(fromMenu);
 if (owner === 'layer') {
   await timeline.press('Control+z');
   await open();
   await showAudioClipSection(page, 'Clip settings');
   await dialog.getByRole('button', { name: 'Duplicate clip 1', exact: true }).click();
   await dialog.getByRole('button', { name: 'Apply audio clips', exact: true }).click();
   await expect(dialog.getByRole('alert')).toContainText('A keyframe can hold only one sound');
   expect(await recovery(page)).toEqual(project);
   await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
 }
});

test('clears one clip effects with draft discard undo and unchanged timing in exported audio',async({page})=>{
 const license=process.env.SPLASH_TEST_LICENSE;test.skip(!license,'Run with the isolated licensing fixture.');
 const project=newProject(),folder='C:/SplashTests/Effects.spl';project.duration=40;project.fps=20;project.audioMasterGain=.5;
 project.layers.push({...structuredClone(project.layers[0]),id:'locked',name:'Locked audio',locked:true});
 const samples=Array.from({length:8000},(_,i)=>(i%1000)-500),bytes=pcm16WavFixture([samples]);
 project.assets=[{id:'tone',path:'assets/audio/tone.wav',audio:{name:'Tone',format:'pcm16-wav',sampleRate:8000,channels:1,frames:8000}}];
 project.audioClips=[{id:'main',assetId:'tone',layerId:project.layers[0].id,startFrame:3,offsetSamples:400,endSamples:6400,gain:.5,solo:true,repeatCount:2,loopToEnd:true,fadeInSamples:80,fadeOutSamples:160,balance:-.5,volumeEnvelope:[{sample:0,gain:.25},{sample:1000,gain:1}],balanceEnvelope:[{sample:0,balance:-1},{sample:1000,balance:1}]},
  {id:'other',assetId:'tone',startFrame:1,offsetSamples:0,gain:.25,muted:true,fadeInSamples:10,balance:.5},
  {id:'locked',assetId:'tone',layerId:'locked',startFrame:0,offsetSamples:0,gain:1,muted:true,fadeOutSamples:20}];
 await page.addInitScript(({project,folder,license,bytes})=>{
  if(window!==window.top)return;localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder,manifest:null}));
  Reflect.set(window,'__TAURI_INTERNALS__',{metadata:{currentWindow:{label:'main'}},invoke:async(command:string,args?:unknown)=>{
   if(command==='project_operation')return (args as {request:{op:string}}).request.op==='select'?folder:false;
   if(command==='read_license')return license;if(command==='project_audio_read')return Uint8Array.from(bytes).buffer;return null;
  }});
 },{project,folder,license,bytes:[...bytes]});
 await page.goto('/');await page.getByRole('button',{name:'Recover changes',exact:true}).click();
 const open=async()=>{await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Edit audio clips...',exact:true}).click();};
 await open();const dialog=page.getByRole('dialog',{name:'Edit audio clips',exact:true}),clear=dialog.getByRole('button',{name:'Clear clip 1 effects',exact:true});
 await showAudioClipSection(page,'Mix & curves',3);
 await expect(dialog.getByRole('button',{name:'Clear clip 3 effects',exact:true})).toBeDisabled();
 await showAudioClipSection(page,'Trim & fades');
 await expect(dialog.getByRole('button',{name:'Fade in across clip 3',exact:true})).toBeDisabled();
 await expect(dialog.getByRole('button',{name:'Fade out across clip 3',exact:true})).toBeDisabled();
 await showAudioClipSection(page,'Clip settings');
 await expect(dialog.getByRole('button',{name:'Move clip 3 to frame 1',exact:true})).toBeDisabled();
 await showAudioClipSection(page,'Mix & curves',1);
 await clear.press('Enter');
 await expect(clear).toBeFocused();
 await expect(dialog.getByLabel('Clip 1 stereo balance',{exact:true})).toHaveValue('0');
 await expect(dialog.getByLabel('Clip 1 stereo balance',{exact:true})).toBeEnabled();
 await expect(dialog.getByLabel('Clip 1 envelope point 1 sample',{exact:true})).toHaveCount(0);
 await expect(dialog.getByLabel('Clip 1 balance point 1 sample',{exact:true})).toHaveCount(0);
 await showAudioClipSection(page,'Trim & fades');
 await expect(dialog.getByLabel('Clip 1 fade in samples',{exact:true})).toHaveValue('0');
 await expect(dialog.getByLabel('Clip 1 fade out samples',{exact:true})).toHaveValue('0');
 await expect(dialog.getByLabel('Clip 1 offset samples',{exact:true})).toHaveValue('400');
 await expect(dialog.getByLabel('Clip 1 out point samples',{exact:true})).toHaveValue('6400');
 await showAudioClipSection(page,'Clip settings');
 await expect(dialog.getByLabel('Clip 1 volume (%)',{exact:true})).toHaveValue('50');
 await expect(dialog.getByLabel('Loop clip 1 to scene end',{exact:true})).toBeChecked();await expect(dialog.getByLabel('Solo clip 1 in project mix',{exact:true})).toBeChecked();
 expect(await recovery(page)).toEqual(project);await dialog.getByRole('button',{name:'Close dialog',exact:true}).click();await open();
 await showAudioClipSection(page,'Trim & fades');
 await expect(dialog.getByLabel('Clip 1 fade in samples',{exact:true})).toHaveValue('80');
 await showAudioClipSection(page,'Mix & curves');
 await expect(dialog.getByLabel('Clip 1 envelope point 1 volume (%)',{exact:true})).toHaveValue('25');
 await clear.click();await dialog.getByRole('button',{name:'Apply audio clips',exact:true}).click();
 const expected=structuredClone(project),clip=expected.audioClips![0];delete clip.fadeInSamples;delete clip.fadeOutSamples;delete clip.volumeEnvelope;delete clip.balance;delete clip.balanceEnvelope;
 expect(await recovery(page)).toEqual(expected);await dialog.getByRole('button',{name:'Close dialog',exact:true}).click();
 await page.getByLabel('Drawing stage',{exact:true}).press('Control+z');await expect.poll(()=>recovery(page)).toEqual(project);await page.keyboard.press('Control+Shift+z');await expect.poll(()=>recovery(page)).toEqual(expected);
 await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Preview saved audio...',exact:true}).click();
 await page.getByLabel('Use project folder WAV files').check();await page.getByRole('button',{name:'Prepare audio',exact:true}).click();await expect(page.getByText(/Audio prepared. Playback starts/)).toBeVisible();
 const pending=page.waitForEvent('download');await page.getByRole('button',{name:'Download prepared WAV',exact:true}).click();const decoded=decodePcm16Wav(new Uint8Array(await readFile((await (await pending).path())!)));
 expect(decoded).toMatchObject({sampleRate:8000,frames:16000});expect(decoded.channels).toHaveLength(2); // Other clip's retained balance still selects automatic stereo.
 for(const channel of decoded.channels)expect(channel.every((value,index)=>Math.abs(value-(index<1200?0:samples[400+(index-1200)%6000]/32768*.25))<=1/32768)).toBe(true);
 expect(await recovery(page)).toEqual(expected);
});
async function saved(page:Page){
 await page.goto('/');await page.getByLabel('Drawing stage').focus();await page.keyboard.press('Control+s');
 const folder=`Audio-import-${Date.now()}.spl`;await page.getByLabel('Project name').fill(folder.slice(0,-4));await page.getByRole('button',{name:'Save project folder',exact:true}).click();await expect(page.getByText('Saved to folder',{exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Import audio...',exact:true}).click();return folder;
}
const wav=()=>({name:'sample.wav',mimeType:'audio/wav',buffer:Buffer.from(pcm16WavFixture([[0,16384,-32768]]))});
const recovery=(page:Page)=>page.evaluate(()=>JSON.parse(localStorage.getItem('splash-recovery-v1')??'null')?.project??null);
for(const placeOnTimeline of [false,true]) test(`imports real MP3 and Opus into ${placeOnTimeline?'the current timeline frame':'the library'}`,async({page},testInfo)=>{
 const license=process.env.SPLASH_TEST_LICENSE;
 test.skip(!license,'Run with the isolated licensing fixture.');
 const project=newProject(),folder='C:/SplashTests/Compressed.spl';
 project.duration=200;
 project.layers[0].keys.push({frame:6,shapes:[]},{frame:12,shapes:[]},{frame:32,shapes:[]});
 if(placeOnTimeline)for(let i=2;i<=9;i++)project.layers.push({...structuredClone(project.layers[0]),id:`audio-layer-${i}`,name:`Audio test layer ${i}`});
 else project.layers.push(
  {...structuredClone(project.layers[0]),id:'audio-target',name:'Audio drop target'},
  {...structuredClone(project.layers[0]),id:'audio-locked',name:'Locked audio target',locked:true});
 await page.addInitScript(({license,project,folder})=>{
  if(window!==window.top)return;
  localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder,manifest:null}));
  const audio=new Map<string,Uint8Array>();
  Reflect.set(window,'importedAudio',audio);
  Reflect.set(window,'__TAURI_INTERNALS__',{
   metadata:{currentWindow:{label:'main'}},
   invoke:async(command:string,args?:unknown)=>{
    if(command==='read_license')return license;
    if(command==='project_operation')
     return (args as {request:{op:string}}).request.op==='select'?folder:false;
    if(command==='project_audio_write'){
     const bytes=new Uint8Array(args as ArrayBuffer),end=4+new DataView(bytes.buffer).getUint32(0,true);
     const owner=JSON.parse(new TextDecoder().decode(bytes.subarray(4,end)));
     if(owner.project!==folder||audio.has(owner.path))throw Error('Invalid test asset write.');
     audio.set(owner.path,bytes.slice(end));
     return null;
    }
    if(command==='export_audio_file'){
     const payload=Array.from(new Uint8Array(args as ArrayBuffer));
     if(payload[0]===1){
      Reflect.set(window,'savedLibraryOpusPayload',payload);
      return 'C:/SplashTests/splash-audio.opus';
     }
     Reflect.set(window,'savedLibraryWavPayload',payload);
     return 'C:/SplashTests/splash-audio.wav';
    }
    if(command==='project_audio_read'){
     const owner=(args as {owner:{project:string;path:string}}).owner;
     if(owner.project!==folder||!audio.has(owner.path))throw Error('Missing test WAV.');
     if(Reflect.get(window,'invalidLibraryWav'))return audio.values().next().value!.slice().buffer;
     Reflect.set(window,'audioReadCount',(Reflect.get(window,'audioReadCount')??0)+1);
     const bytes=audio.get(owner.path)!.slice().buffer;
     if(Reflect.get(window,'holdWaveformRead')){
      Reflect.set(window,'holdWaveformRead',false);
      return new Promise(resolve=>Reflect.set(window,'finishWaveformRead',()=>resolve(bytes)));
     }
     return bytes;
    }
    return null;
   },
  });
 },{license,project,folder});
 await page.goto('/');
 const splash=page.getByRole('button',{name:'Open editor',exact:true});
 const recover=page.getByRole('button',{name:'Recover changes',exact:true});
 await expect(splash.or(recover).first()).toBeVisible();
 if(await splash.isVisible())await splash.click();
 await recover.click();
 const timeline=page.getByLabel('Timeline frames',{exact:true});
 const originalTimelineHeight=(await timeline.boundingBox())!.height;
 for(let i=0;i<6;i++)await timeline.press('ArrowRight');
 await expect(page.getByRole('status').filter({hasText:'Frame 7 of 200.'})).toBeVisible();
 const control=page.getByRole('button',{name:'Control',exact:true});
 const dialog=page.getByRole('dialog',{name:'Import audio',exact:true});
 const open=async()=>{await control.click();await page.getByRole('button',{name:'Import audio...',exact:true}).click();};
 const input=dialog.getByLabel('Audio file');
 const submit=dialog.getByRole('button',{name:'Import audio asset',exact:true});
 const writes=()=>page.evaluate(()=>[...(Reflect.get(window,'importedAudio') as Map<string,Uint8Array>).keys()]);
 await open();
 if(placeOnTimeline)await dialog.getByLabel('Place on timeline at frame 7',{exact:true}).check();
 await input.setInputFiles({name:'broken.opus',mimeType:'audio/ogg',buffer:Buffer.alloc(44)});
 await submit.click();
 await expect(dialog.getByRole('alert')).toContainText('Ogg Opus');
 expect(await writes()).toEqual([]);
 for(const [format,channels] of [['mp3',1],['opus',2]] as const){
  const file=await readFile(new URL(`../fixtures/import-tone.${format}`,import.meta.url));
  if(format==='opus'){
   await page.getByRole('group',{name:'Library browser',exact:true}).evaluate((library,bytes)=>{
    const dataTransfer=new DataTransfer();
    dataTransfer.items.add(new File([Uint8Array.from(bytes)],'tone.opus',{type:'audio/ogg'}));
    library.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer}));
   },[...file]);
   await expect(dialog.getByText('Selected: tone.opus', { exact: true })).toBeVisible();
   if(placeOnTimeline)await dialog.getByLabel('Place on timeline at frame 7',{exact:true}).check();
  }else{
   await input.setInputFiles({name:'tone.mp3',mimeType:'audio/mpeg',buffer:file});
   await page.evaluate(()=>{
    const original=OfflineAudioContext.prototype.decodeAudioData;
    OfflineAudioContext.prototype.decodeAudioData=function(this:OfflineAudioContext,bytes:ArrayBuffer){
     OfflineAudioContext.prototype.decodeAudioData=original;
     const native=original.call(this,bytes);
     return new Promise<AudioBuffer>((resolve,reject)=>{
      Reflect.set(window,'finishImportDecode',async()=>{await native.then(resolve,reject);});
     });
    };
   });
   await submit.click();
   await expect.poll(()=>page.evaluate(()=>typeof Reflect.get(window,'finishImportDecode'))).toBe('function');
   if(placeOnTimeline)await expect(dialog.getByLabel('Place on timeline at frame 7',{exact:true})).toBeDisabled();
   await dialog.getByRole('button',{name:'Cancel audio import'}).click();
   await expect(submit).toBeEnabled();
   await page.evaluate(()=>Reflect.get(window,'finishImportDecode')());
   expect(await writes()).toEqual([]);
   expect((await recovery(page) as Project).audioClips).toBeUndefined();
  }
  await submit.click();
  await expectAudioImportComplete(page, placeOnTimeline ? 'Placed on the timeline at frame 7.' : 'Audio asset imported.');
  const loaded=await recovery(page) as Project;
  const asset=loaded.assets.at(-1)!;
  expect(asset.path).toMatch(/^assets\/audio\/.+\.wav$/);
  expect(asset.audio).toMatchObject({name:`tone.${format}`,format:'pcm16-wav',channels,sampleRate:48000,frames:11520});
  if(placeOnTimeline){
   expect(loaded.audioClips).toHaveLength(loaded.assets.length);
   expect(loaded.audioClips!.at(-1)).toMatchObject({assetId:asset.id,layerId:project.layers[0].id,startFrame:6,offsetSamples:0,gain:1});
  }else expect(loaded.audioClips).toBeUndefined();
  const stored=await page.evaluate(path=>Array.from((Reflect.get(window,'importedAudio') as Map<string,Uint8Array>).get(path)!),asset.path);
  const wav=decodePcm16Wav(Uint8Array.from(stored));
  expect(wav.frames).toBe(11520);
  expect(wav.channels).toHaveLength(channels);
  expect(wav.channels[0].subarray(1000,6000).some(n=>Math.abs(n)>0.07)).toBe(true);
  if (placeOnTimeline && format === 'mp3') {
    await control.click();
    await page.getByRole('button', { name: 'Edit audio clips...', exact: true }).click();
    await page.getByLabel('Clip 1 timeline layer', { exact: true }).selectOption(project.layers[1].id);
    await page.getByRole('button', { name: 'Apply audio clips', exact: true }).click();
    await page.getByRole('button', { name: 'Close dialog', exact: true }).click();
  }
 }
 if(!placeOnTimeline){
  const projectBeforeSave=await recovery(page) as Project;
  const source=projectBeforeSave.assets.at(-1)!;
  const row=page.getByRole('option',{name:'Library item tone.opus',exact:true});
  const save=async()=>{
   await row.press('Shift+F10');
   await page.getByRole('menuitem',{name:'Save Library WAV…',exact:true}).press('Enter',{timeout:5000});
  };
  await page.evaluate(()=>Reflect.set(window,'invalidLibraryWav',true));
  await save();
  await expect(page.getByText('Stored WAV metadata does not match tone.opus.',{exact:false})).toBeVisible();
  expect(await page.evaluate(()=>Reflect.get(window,'savedLibraryWavPayload'))).toBeUndefined();
  await expect(row).toBeFocused();
  await page.evaluate(()=>Reflect.set(window,'invalidLibraryWav',false));
  await save();
  await expect(page.getByText('Library WAV file saved.',{exact:true})).toBeVisible();
  await expect(row).toBeFocused();
  const saved=await page.evaluate(path=>({
   payload:Reflect.get(window,'savedLibraryWavPayload') as number[],
   source:Array.from((Reflect.get(window,'importedAudio') as Map<string,Uint8Array>).get(path)!),
  }),source.path);
  expect(saved.payload).toEqual([0,...saved.source]);
  expect(await recovery(page)).toEqual(projectBeforeSave);
  await writeFile(testInfo.outputPath('library-source.wav'),Uint8Array.from(saved.payload.slice(1)));
  const opusDialog=page.getByRole('dialog',{name:'Save Library Opus',exact:true});
  const openOpus=async()=>{
   await row.press('Shift+F10');
   await page.getByRole('menuitem',{name:'Save Library Opus…',exact:true}).press('Enter',{timeout:5000});
   await expect(opusDialog).toBeVisible({timeout:3000});
  };
  const bitrate=opusDialog.getByLabel('Opus bitrate');
  await openOpus();
  await expect(bitrate).toBeFocused();
  await expect(bitrate).toHaveValue('128000');
  const channels=opusDialog.getByLabel('Opus channels');
  await expect(channels).toHaveValue('source');
  await channels.selectOption('mono');
  await page.keyboard.press('Escape');
  await expect(row).toBeFocused();
  expect(await page.evaluate(()=>Reflect.get(window,'savedLibraryOpusPayload'))).toBeUndefined();
  const saveOpus=async(value:string,layout='source')=>{
   await openOpus();
   await expect(channels).toHaveValue('source');
   await channels.selectOption(layout);
   await bitrate.selectOption(value);
   await opusDialog.getByRole('button',{name:'Save Opus…',exact:true}).press('Enter');
  };
  await page.evaluate(()=>{
   const support=AudioEncoder.isConfigSupported;
   AudioEncoder.isConfigSupported=async config=>({supported:false,config});
   Reflect.set(window,'restoreLibraryOpusSupport',()=>{AudioEncoder.isConfigSupported=support;});
  });
  await saveOpus('64000');
  await expect(page.getByText('Requested Opus configuration is unsupported.',{exact:false})).toBeVisible();
  expect(await page.evaluate(()=>Reflect.get(window,'savedLibraryOpusPayload'))).toBeUndefined();
  await expect(row).toBeFocused();
  await page.evaluate(()=>{
   Reflect.get(window,'restoreLibraryOpusSupport')();
   const support=AudioEncoder.isConfigSupported.bind(AudioEncoder);
   AudioEncoder.isConfigSupported=config=>{
    Reflect.set(window,'requestedLibraryOpusBitrate',config.bitrate);
    Reflect.set(window,'requestedLibraryOpusChannels',config.numberOfChannels);
    return support(config);
   };
  });
  await saveOpus('64000');
  await expect(page.getByText('Library Opus file saved.',{exact:true})).toBeVisible();
  expect(await page.evaluate(()=>Reflect.get(window,'requestedLibraryOpusBitrate'))).toBe(64000);
  const compact=await page.evaluate(()=>Reflect.get(window,'savedLibraryOpusPayload') as number[]);
  await writeFile(testInfo.outputPath('library-64.opus'),Uint8Array.from(compact.slice(1)));
  await saveOpus('256000');
  await expect(page.getByText('Library Opus file saved.',{exact:true})).toBeVisible();
  expect(await page.evaluate(()=>Reflect.get(window,'requestedLibraryOpusBitrate'))).toBe(256000);
  await expect(row).toBeFocused();
  const opus=await page.evaluate(()=>Reflect.get(window,'savedLibraryOpusPayload') as number[]);
  expect(opus[0]).toBe(1);
  expect(opus.length).toBeGreaterThan(compact.length);
  expect(Buffer.from(opus.slice(1,5)).toString('ascii')).toBe('OggS');
  expect(await recovery(page)).toEqual(projectBeforeSave);
  await writeFile(testInfo.outputPath('library-source.opus'),Uint8Array.from(opus.slice(1)));
  expect(await page.evaluate(()=>Reflect.get(window,'requestedLibraryOpusChannels'))).toBe(2);
  await saveOpus('128000','mono');
  await expect(page.getByText('Library Opus file saved.',{exact:true})).toBeVisible();
  await expect(row).toBeFocused();
  expect(await page.evaluate(()=>Reflect.get(window,'requestedLibraryOpusChannels'))).toBe(1);
  const mono=await page.evaluate(()=>Reflect.get(window,'savedLibraryOpusPayload') as number[]);
  await writeFile(testInfo.outputPath('library-mono.opus'),Uint8Array.from(mono.slice(1)));
  expect(await recovery(page)).toEqual(projectBeforeSave);
 }
 const stage=page.getByLabel('Drawing stage',{exact:true});
 if(placeOnTimeline){
  // Keep each sound on its own layer before testing independent time edits.
  await control.click();await page.getByRole('button',{name:'Edit audio clips...',exact:true}).click();
  await showAudioClipSection(page,'Clip settings',2);
  await page.getByLabel('Clip 2 timeline layer',{exact:true}).selectOption(project.layers[2].id);
  await page.getByRole('button',{name:'Apply audio clips',exact:true}).click();
  await page.getByRole('button',{name:'Close dialog',exact:true}).click();
 }
 const imported=await recovery(page) as Project;
 if(placeOnTimeline){
  const lane=page.locator('[data-waveform-state]');
  await expect(lane).toHaveAttribute('data-waveform-state','ready');
  await expect(lane.getByLabel('Visible audio clips at current frame')).toHaveText('2 clips');
  const description=`At this frame: tone.mp3 (${project.layers[1].name}), tone.opus (${project.layers[2].name}). Silent clips are included.`;
  await expect(lane.getByLabel('Visible audio clips at current frame')).toHaveAttribute('title',description);
  await expect(lane.getByLabel('Visible audio clips at current frame')).toHaveAccessibleDescription(description);
  await expect(lane.locator('[data-current-enabled-audio-spans]')).not.toHaveAttribute('d','');
  const waveformPosition=lane.getByRole('slider',{name:'Audio waveform timeline position',exact:true});
  await waveformPosition.click({position:{x:5*18+9,y:23}});
  await expect(waveformPosition).toHaveAttribute('aria-valuenow','6');
  await expect(lane.getByLabel('Visible audio clips at current frame')).toHaveText('0 clips');
  await waveformPosition.press('ArrowRight');
  await expect(waveformPosition).toHaveAttribute('aria-valuenow','7');
  expect(await recovery(page)).toEqual(imported);
  await timeline.press('ArrowLeft');
  await expect(lane.getByLabel('Visible audio clips at current frame')).toHaveText('0 clips');
  await expect(lane.getByLabel('Visible audio clips at current frame')).toHaveAttribute('title','No visible audio clips overlap this frame.');
  await expect(lane.locator('[data-current-enabled-audio-spans]')).toHaveAttribute('d','');
  await timeline.press('ArrowRight');
  await expect(lane.getByLabel('Visible audio clips at current frame')).toHaveText('2 clips');
  // The Scene audio panel keeps its place while shown, with or without audio (Dec 3), so placing
  // audio leaves the frame grid's height unchanged.
  expect((await timeline.boundingBox())!.height).toBe(originalTimelineHeight);
  expect((await lane.getByRole('img',{name:'Scene audio waveform',exact:true}).boundingBox())!.x).toBeCloseTo((await timeline.boundingBox())!.x,0);
  const layerRail=page.getByLabel('Timeline layer scroll',{exact:true});
  await layerRail.press('End');
  await expect(page.getByRole('group',{name:'Layer row Layer 1',exact:true})).toBeInViewport();
  await layerRail.press('Home');
  await expect(page.getByRole('group',{name:'Layer row Audio test layer 9',exact:true})).toBeInViewport();
  const path=(await lane.locator('[data-waveform-samples]').getAttribute('d'))!;
  const columns=[...path.matchAll(/M([\d.]+),/g)].map(match=>Number(match[1]));
  expect(columns.length).toBeGreaterThan(50);
  expect(Math.min(...columns)).toBeGreaterThanOrEqual(6*18);
  expect(Math.max(...columns)).toBeLessThan(12*18);
  await page.getByRole('region',{name:'Timeline',exact:true}).screenshot({path:test.info().outputPath('audio-waveform.png')});
  const reads=await page.evaluate(()=>Reflect.get(window,'audioReadCount'));
  await timeline.press('ArrowRight');
  await expect(lane.locator('[data-waveform-playhead]')).toHaveAttribute('d','M134.5,0V46');
  for(let i=0;i<5;i++)await timeline.press('ArrowRight');
  await expect(lane.getByLabel('Visible audio clips at current frame')).toHaveText('0 clips');
  for(let i=0;i<5;i++)await timeline.press('ArrowLeft');
  await expect(lane.getByLabel('Visible audio clips at current frame')).toHaveText('2 clips');
  await page.waitForTimeout(250); // Longer than waveform debounce: playhead motion must not reload sources.
  expect(await page.evaluate(()=>Reflect.get(window,'audioReadCount'))).toBe(reads);
  // Audio retains its source duration and authored start frame when FPS changes.
  const fps=page.getByLabel('FPS',{exact:true});
  await fps.fill('29.97');
  await fps.press('Tab');
  await expect.poll(async()=>(await recovery(page) as Project).fps).toBe(29.97);
  expect((await recovery(page) as Project).audioClips).toEqual(imported.audioClips);
  const fractional=await recovery(page);
  // A rate below 1 is raised to 1 by the shared number field (Dec 9), so it is no longer refused.
  for(const invalidFps of ['120.01','']){
   await fps.fill(invalidFps);await fps.press('Tab');
   await expect(fps).toHaveValue('29.97');
   expect(await recovery(page)).toEqual(fractional);
  }
  await expect(lane).toHaveAttribute('data-waveform-state','ready');
  await expect(lane.locator('[data-waveform-samples]')).not.toHaveAttribute('d',path);
  const changedColumns=[...(await lane.locator('[data-waveform-samples]').getAttribute('d'))!.matchAll(/M([\d.]+),/g)].map(match=>Number(match[1]));
  expect(Math.min(...changedColumns)).toBeGreaterThanOrEqual(6*18);
  expect(Math.max(...changedColumns)).toBeGreaterThan(13*18);
  expect(Math.max(...changedColumns)).toBeLessThan(14*18);
  await expect(lane.locator('[data-waveform-playhead]')).toHaveAttribute('d','M134.5,0V46');
  for(let i=0;i<6;i++)await timeline.press('ArrowRight');
  await expect(lane.getByLabel('Visible audio clips at current frame')).toHaveText('2 clips');
  await timeline.press('ArrowRight');
  await expect(lane.getByLabel('Visible audio clips at current frame')).toHaveText('0 clips');
  for(let i=0;i<7;i++)await timeline.press('ArrowLeft');
  await timeline.press('Control+z');
  await expect.poll(()=>recovery(page)).toEqual(imported);
  await expect(lane).toHaveAttribute('data-waveform-state','ready');
  await expect(lane.locator('[data-waveform-samples]')).toHaveAttribute('d',path);
  await page.evaluate(()=>{
   const files=Reflect.get(window,'importedAudio') as Map<string,Uint8Array>;
   const first=[...files.entries()][0];Reflect.set(window,'waveformMissingFile',first);files.delete(first[0]);
  });
  await page.getByRole('button',{name:'Refresh audio waveform',exact:true}).click();
  await expect(lane).toHaveAttribute('data-waveform-state','error');
  await expect(lane.locator('[data-waveform-samples]')).toHaveAttribute('d','');
  expect(await recovery(page)).toEqual(imported);
  await page.evaluate(()=>{
   const [path,bytes]=Reflect.get(window,'waveformMissingFile') as [string,Uint8Array];
   (Reflect.get(window,'importedAudio') as Map<string,Uint8Array>).set(path,bytes);
  });
  await page.getByRole('button',{name:'Refresh audio waveform',exact:true}).click();
  await expect(lane).toHaveAttribute('data-waveform-state','ready');
  const originalWave=await lane.locator('[data-waveform-samples]').getAttribute('d');
  const editClips=async()=>{
   await lane.getByRole('button',{name:'Edit timeline audio clips',exact:true}).press('Enter');
  };
  await editClips();
  const layerOwner=page.getByRole('combobox',{name:'Clip 1 timeline layer',exact:true});
  await expect(layerOwner).toHaveValue(project.layers[1].id);
  await layerOwner.selectOption(imported.layers[0].id);
  expect(await recovery(page)).toEqual(imported);
  await page.getByRole('button',{name:'Apply audio clips',exact:true}).click();
  await expect.poll(async()=>(await recovery(page) as Project).audioClips![0].layerId).toBe(imported.layers[0].id);
  const owned=await recovery(page) as Project;
  await page.getByRole('button',{name:'Close dialog',exact:true}).click();
  await expect(lane.getByLabel('Visible audio clips at current frame')).toHaveAttribute('title',new RegExp(imported.layers[0].name));
  const ownerRow=page.locator(`[data-layer-audio="${imported.layers[0].id}"]`);
  await expect(ownerRow).toHaveCount(0);
  await layerRail.press('End');
  await expect(page.locator('[data-layer-audio-state]')).toHaveAttribute('data-layer-audio-state','ready');
  await expect(ownerRow.locator('[data-layer-audio-samples]')).not.toHaveAttribute('d','');
  const labelRow=page.getByRole('group',{name:'Layer row Layer 1',exact:true});
  const waveBox=(await ownerRow.boundingBox())!,labelBox=(await labelRow.boundingBox())!;
  expect(waveBox.y+waveBox.height/2).toBeCloseTo(labelBox.y+labelBox.height/2,0);
  await layerRail.press('Home');await expect(ownerRow).toHaveCount(0);
  expect(await recovery(page)).toEqual(owned);
  await timeline.press('Control+z');await expect.poll(()=>recovery(page)).toEqual(imported);
  await timeline.press('Control+Shift+z');await expect.poll(()=>recovery(page)).toEqual(owned);
  // Insert before the clip through the normal timeline shortcut.
  await timeline.press('Home');for(let i=0;i<5;i++)await timeline.press('ArrowRight');
  await expect(page.getByRole('status').filter({hasText:'Frame 6 of 200.'})).toBeVisible();
  await timeline.press('F5');
  await expect.poll(async()=>(await recovery(page) as Project).audioClips![0].startFrame).toBe(7);
  expect((await recovery(page) as Project).audioClips![1].startFrame).toBe(6);
  await timeline.press('Control+z');await expect.poll(()=>recovery(page)).toEqual(owned);
  await timeline.press('Control+z');await expect.poll(()=>recovery(page)).toEqual(imported);
  await timeline.press('Home');for(let i=0;i<6;i++)await timeline.press('ArrowRight');
  await editClips();
  const endWarning=page.locator('[data-audio-end-warning]');
  await expect(endWarning).toHaveCount(0);
  await page.getByLabel('Clip 1 start frame',{exact:true}).fill('200');
  await expect(endWarning).toContainText('Only 0.042 of its 0.240 seconds');
  await showAudioClipSection(page,'Trim & fades');
  await page.getByLabel('Clip 1 source in point (seconds)',{exact:true}).fill('0.22');
  await expect(endWarning).toHaveCount(0);
  await page.getByLabel('Clip 1 source in point (seconds)',{exact:true}).fill('0');
  await expect(endWarning).toBeVisible();
  expect(await recovery(page)).toEqual(imported);
  await showAudioClipSection(page,'Clip settings');
  await page.getByLabel('Clip 1 start frame',{exact:true}).fill('7');
  await expect(endWarning).toHaveCount(0);
  await page.getByText('Gain multiplier',{exact:true}).click();
  await page.getByLabel('Clip 1 volume slider',{exact:true}).press('Home');
  await expect(page.getByLabel('Clip 1 gain',{exact:true})).toHaveValue('0');
  await page.getByLabel('Clip 1 volume slider',{exact:true}).press('ArrowRight');
  await expect(page.getByLabel('Clip 1 volume (%)',{exact:true})).toHaveValue('1');
  await page.getByLabel('Clip 1 volume (%)',{exact:true}).fill('50');
  await expect(page.getByLabel('Clip 1 gain',{exact:true})).toHaveValue('0.5');
  expect(await recovery(page)).toEqual(imported);
  await page.getByRole('button',{name:'Close dialog',exact:true}).click();
  await expect(lane.getByRole('button',{name:'Edit timeline audio clips',exact:true})).toBeFocused();
  await editClips();
  await expect(page.getByLabel('Clip 1 volume (%)',{exact:true})).toHaveValue('100');
  for(const invalidVolume of ['1601','-0.000001']){
   await page.getByLabel('Clip 1 volume (%)',{exact:true}).fill(invalidVolume);
   await page.getByRole('button',{name:'Apply audio clips',exact:true}).click();
   await expect(page.getByRole('alert')).toBeVisible();
   await expect(page.getByLabel('Clip 1 volume (%)',{exact:true})).toHaveValue(invalidVolume);
   await expect(page.getByLabel('Clip 1 volume (%)',{exact:true})).toHaveAttribute('aria-invalid','true');
   expect(await recovery(page)).toEqual(imported);
  }
  await page.getByText('Gain multiplier',{exact:true}).click();
  await page.getByLabel('Clip 1 gain',{exact:true}).fill('1');
  await expect(page.getByLabel('Clip 1 volume (%)',{exact:true})).toHaveValue('100');
  await page.getByLabel('Clip 1 gain',{exact:true}).fill('-1');
  await page.getByLabel('Clip 1 volume (%)',{exact:true}).fill('50');
  await expect(page.getByLabel('Clip 1 gain',{exact:true})).toHaveValue('-0.5');
  await expect(page.getByLabel('Clip 1 volume slider',{exact:true})).toHaveValue('50');
  await page.getByRole('button',{name:'Apply audio clips',exact:true}).click();
  await expect.poll(async()=>(await recovery(page) as Project).audioClips![0].gain).toBe(-0.5);
  await page.getByRole('button',{name:'Close dialog',exact:true}).click();
  await expect(lane).toHaveAttribute('data-waveform-state','ready');
  await expect(lane.locator('[data-waveform-samples]')).not.toHaveAttribute('d',originalWave!);
  await timeline.press('Control+z');
  await expect.poll(()=>recovery(page)).toEqual(imported);
  await expect(lane).toHaveAttribute('data-waveform-state','ready');
  await expect(lane.locator('[data-waveform-samples]')).toHaveAttribute('d',originalWave!);
  await editClips();
  await showAudioClipSection(page,'Trim & fades');
  await page.getByLabel('Clip 1 source in point (seconds)',{exact:true}).fill('-0.000001');
  await page.getByRole('button',{name:'Apply audio clips',exact:true}).click();
  await expect(page.getByRole('alert')).toBeVisible();
  expect(await recovery(page)).toEqual(imported);
  await page.getByLabel('Clip 1 source in point (seconds)',{exact:true}).fill('0.1');
  const expectedOffset=Math.round(imported.assets[0].audio!.sampleRate*.1);
  await expect(page.getByLabel('Clip 1 offset samples',{exact:true})).toHaveValue(String(expectedOffset));
  expect(await recovery(page)).toEqual(imported);
  await page.getByRole('button',{name:'Apply audio clips',exact:true}).click();
  await expect.poll(async()=>(await recovery(page) as Project).audioClips![0].offsetSamples).toBe(expectedOffset);
  await page.getByRole('button',{name:'Close dialog',exact:true}).click();
  await expect(lane).toHaveAttribute('data-waveform-state','ready');
  await expect(lane.locator('[data-waveform-samples]')).not.toHaveAttribute('d',originalWave!);
  await timeline.press('Control+z');
  await expect.poll(()=>recovery(page)).toEqual(imported);
  await expect(lane).toHaveAttribute('data-waveform-state','ready');
  await expect(lane.locator('[data-waveform-samples]')).toHaveAttribute('d',originalWave!);
  await editClips();
  await showAudioClipSection(page,'Trim & fades');
  for(const invalidFade of ['-0.000001','0.240001']){
   await page.getByLabel('Clip 1 fade in (seconds)',{exact:true}).fill(invalidFade);
   await page.getByRole('button',{name:'Apply audio clips',exact:true}).click();
   await expect(page.getByRole('alert')).toBeVisible();
   expect(await recovery(page)).toEqual(imported);
  }
  await page.getByLabel('Clip 1 fade in (seconds)',{exact:true}).fill('0.1');
  await page.getByLabel('Clip 1 fade out (seconds)',{exact:true}).fill('0.2');
  await expect(page.getByLabel('Clip 1 fade in samples',{exact:true})).toHaveValue('4800');
  await expect(page.getByLabel('Clip 1 fade out samples',{exact:true})).toHaveValue('9600');
  await page.getByRole('button',{name:'Apply audio clips',exact:true}).click();
  await expect.poll(async()=>(await recovery(page) as Project).audioClips![0]).toMatchObject({fadeInSamples:4800,fadeOutSamples:9600});
  await page.getByRole('button',{name:'Close dialog',exact:true}).click();
  await expect(lane).toHaveAttribute('data-waveform-state','ready');
  await expect(lane.locator('[data-waveform-samples]')).not.toHaveAttribute('d',originalWave!);
  await timeline.press('Control+z');
  await expect.poll(()=>recovery(page)).toEqual(imported);
  await expect(lane).toHaveAttribute('data-waveform-state','ready');
  await expect(lane.locator('[data-waveform-samples]')).toHaveAttribute('d',originalWave!);
  await editClips();
  await showAudioClipSection(page,'Trim & fades');
  await page.getByLabel('Clip 1 source out point (seconds)',{exact:true}).fill('0.1');
  await expect(page.getByLabel('Clip 1 out point samples',{exact:true})).toHaveValue('4800');
  await page.getByRole('button',{name:'Apply audio clips',exact:true}).click();
  // One schema version since the project format cleanup.
  await expect.poll(async()=>(await recovery(page) as Project).schemaVersion).toBe(82);
  await expect.poll(async()=>(await recovery(page) as Project).audioClips![0].endSamples).toBe(4800);
  await page.getByRole('button',{name:'Close dialog',exact:true}).click();
  await expect(lane).toHaveAttribute('data-waveform-state','ready');
  await expect(lane.locator('[data-waveform-samples]')).not.toHaveAttribute('d',originalWave!);
  await timeline.press('Control+z');
  await expect.poll(()=>recovery(page)).toEqual(imported);
  await editClips();
  await page.getByLabel('Clip 1 volume (%)',{exact:true}).fill('50');
  await showAudioClipSection(page,'Trim & fades');
  await page.getByLabel('Clip 1 source in point (seconds)',{exact:true}).fill('0.1');
  await page.getByLabel('Clip 1 fade in (seconds)',{exact:true}).fill('0.05');
  await showAudioClipSection(page,'Clip settings');
  await page.getByRole('button',{name:'Duplicate clip 1',exact:true}).click();
  await expect(page.getByRole('combobox',{name:'Clip 2 asset',exact:true})).toBeFocused();
  await page.getByLabel('Clip 2 timeline layer',{exact:true}).selectOption(project.layers[3].id);
  await showAudioClipSection(page,'Mix & curves',1);
  await page.getByLabel('Clip 1 stereo balance',{exact:true}).fill('101');
  await page.getByRole('button',{name:'Apply audio clips',exact:true}).click();
  await expect(page.getByRole('alert')).toContainText('balance');
  expect(await recovery(page)).toEqual(imported);
  await page.getByLabel('Clip 1 balance slider',{exact:true}).press('Home');
  await expect(page.getByLabel('Clip 1 stereo balance',{exact:true})).toHaveValue('-100');
  await showAudioClipSection(page,'Mix & curves',2);
  await page.getByLabel('Clip 2 stereo balance',{exact:true}).fill('-100');
  await showAudioClipSection(page,'Clip settings');
  await expect(page.getByLabel('Clip 2 volume (%)',{exact:true})).toHaveValue('50');
  await showAudioClipSection(page,'Trim & fades');
  await expect(page.getByLabel('Clip 2 source in point (seconds)',{exact:true})).toHaveValue('0.1');
  await expect(page.getByLabel('Clip 2 fade in (seconds)',{exact:true})).toHaveValue('0.05');
  expect(await recovery(page)).toEqual(imported);
  await showAudioClipSection(page,'Clip settings',1);
  await page.getByLabel('Clip 1 volume (%)',{exact:true}).fill('1601');
  await page.getByRole('button',{name:'Preview draft audio',exact:true}).click();
  await expect(page.getByRole('alert')).toContainText('before previewing audio clips');
  await page.getByLabel('Clip 1 volume (%)',{exact:true}).fill('50');
  await page.evaluate(()=>{
   const Base=window.AudioContext,contexts:AudioContext[]=[];
   Reflect.set(window,'draftAudioContexts',contexts);
   window.AudioContext=class extends Base{
    constructor(options?:AudioContextOptions){super(options);contexts.push(this);}
   };
  });
  await page.getByRole('button',{name:'Preview draft audio',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Preview unapplied audio',exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Return to audio edits',exact:true})).toBeFocused();
  await expect(page.getByLabel('Use project folder WAV files')).toBeChecked();
  await page.getByRole('combobox',{name:'Audio output channels',exact:true}).selectOption('stereo');
  await page.getByRole('button',{name:'Prepare audio',exact:true}).click();
  await expect(page.getByText(/Audio prepared. Playback starts/)).toBeVisible();
  expect(await page.evaluate(()=>(Reflect.get(window,'draftAudioContexts') as AudioContext[]).length)).toBe(0);
  expect(await recovery(page)).toEqual(imported);
  await page.getByRole('button',{name:'Play audio',exact:true}).click();
  await expect(page.getByRole('button',{name:'Pause audio',exact:true})).toBeEnabled();
  await page.getByRole('button',{name:'Return to audio edits',exact:true}).click();
  await expect(page.getByRole('button',{name:'Preview draft audio',exact:true})).toBeFocused();
  await expect.poll(()=>page.evaluate(()=>(Reflect.get(window,'draftAudioContexts') as AudioContext[]).map(context=>context.state))).toEqual(['closed']);
  await showAudioClipSection(page,'Trim & fades',2);
  await expect(page.getByLabel('Clip 2 source in point (seconds)',{exact:true})).toHaveValue('0.1');
  await expect(page.getByLabel('Clip 2 fade in (seconds)',{exact:true})).toHaveValue('0.05');
  expect(await recovery(page)).toEqual(imported);
  await showAudioClipSection(page,'Clip settings',2);
  // Solo is a detached audition of the edited clip, not a saved mute/solo mutation.
  await page.getByLabel('Clip 2 total plays',{exact:true}).fill('0');
  await showAudioClipSection(page,'Clip settings',1);
  await page.getByRole('button',{name:'Preview clip 1 solo',exact:true}).click();
  await expect(page.getByRole('alert')).toContainText('repeat count');
  await showAudioClipSection(page,'Clip settings',2);
  await page.getByLabel('Clip 2 total plays',{exact:true}).fill('1');
  await showAudioClipSection(page,'Clip settings',1);
  await page.getByRole('button',{name:'Preview clip 1 solo',exact:true}).click();
  await expect(page.getByText('Solo preview of clip 1.',{exact:false})).toBeVisible();
  await expect(page.getByRole('button',{name:'Return to audio edits',exact:true})).toBeFocused();
  await expect(page.getByRole('combobox',{name:'Audio output channels',exact:true})).toHaveValue('source');
  await page.getByRole('button',{name:'Prepare audio',exact:true}).click();
  await expect(page.getByText(/Audio prepared. Playback starts/)).toBeVisible();
  const soloDownload=page.waitForEvent('download');
  await page.getByRole('button',{name:'Download prepared WAV',exact:true}).click();
  const soloBytes=await readFile((await (await soloDownload).path())!);
  const soloResult=await page.evaluate(async({bytes,path,startFrame})=>{
   const context=new OfflineAudioContext(2,1,48000);
   const output=await context.decodeAudioData(new Uint8Array(bytes).buffer);
   const original=(Reflect.get(window,'importedAudio') as Map<string,Uint8Array>).get(path)!;
   const source=await context.decodeAudioData(original.slice().buffer as ArrayBuffer);
   let error=0,peak=0;
   for(let c=0;c<2;c++)for(let i=0;i<output.length;i++){
    const age=i-startFrame*2000,index=age+4800;
    const expected=c===0&&age>=0&&index<source.length?source.getChannelData(0)[index]*.5*Math.min(1,age/2399):0;
    const actual=output.getChannelData(c)[i];error=Math.max(error,Math.abs(actual-expected));peak=Math.max(peak,Math.abs(actual));
   }
   return {error,peak,frames:output.length,channels:output.numberOfChannels};
  },{bytes:Array.from(soloBytes),path:imported.assets[0].path,startFrame:imported.audioClips![0].startFrame});
  expect(soloResult).toMatchObject({frames:400000,channels:2});
  expect(soloResult.error).toBeLessThan(.00004);expect(soloResult.peak).toBeGreaterThan(.001);
  expect(await recovery(page)).toEqual(imported);
  await page.getByRole('button',{name:'Play audio',exact:true}).click();
  await page.getByRole('button',{name:'Return to audio edits',exact:true}).click();
  await expect(page.getByRole('button',{name:'Preview clip 1 solo',exact:true})).toBeFocused();
  await expect.poll(()=>page.evaluate(()=>(Reflect.get(window,'draftAudioContexts') as AudioContext[]).map(context=>context.state))).toEqual(['closed','closed']);
  const groupPreview=page.getByRole('button',{name:'Preview selected clips',exact:true});
  await expect(groupPreview).toBeDisabled();
  await page.getByLabel('Select clip 1 for group preview',{exact:true}).check();
  await page.getByLabel('Select clip 2 for group preview',{exact:true}).check();
  await showAudioClipSection(page,'Clip settings',3);
  const excludedVolume=await page.getByLabel('Clip 3 volume (%)',{exact:true}).inputValue();
  await page.getByLabel('Clip 3 volume (%)',{exact:true}).fill('1601');await groupPreview.click();
  await expect(page.getByRole('alert')).toContainText('before previewing audio clips');
  await page.getByLabel('Clip 3 volume (%)',{exact:true}).fill(excludedVolume);
  await groupPreview.click();
  await expect(page.getByText('Group preview of clips 1, 2.',{exact:false})).toBeVisible();
  await expect(page.getByRole('button',{name:'Return to audio edits',exact:true})).toBeFocused();
  await page.getByRole('button',{name:'Prepare audio',exact:true}).click();
  await expect(page.getByText(/Audio prepared. Playback starts/)).toBeVisible();
  const groupDownload=page.waitForEvent('download');await page.getByRole('button',{name:'Download prepared WAV',exact:true}).click();
  const groupBytes=await readFile((await (await groupDownload).path())!);
  const groupResult=await page.evaluate(async({bytes,path,startFrame})=>{
    const context=new OfflineAudioContext(2,1,48000),output=await context.decodeAudioData(new Uint8Array(bytes).buffer);
    const original=(Reflect.get(window,'importedAudio') as Map<string,Uint8Array>).get(path)!;
    const source=await context.decodeAudioData(original.slice().buffer as ArrayBuffer);
    let error=0,peak=0;
    for(let c=0;c<2;c++)for(let i=0;i<output.length;i++){
      const age=i-startFrame*2000,index=age+4800;
      const expected=c===0&&age>=0&&index<source.length?source.getChannelData(0)[index]*Math.min(1,age/2399):0;
      const actual=output.getChannelData(c)[i];error=Math.max(error,Math.abs(actual-expected));peak=Math.max(peak,Math.abs(actual));
    }
    return {error,peak,frames:output.length,channels:output.numberOfChannels};
  },{bytes:Array.from(groupBytes),path:imported.assets[0].path,startFrame:imported.audioClips![0].startFrame});
  expect(groupResult).toMatchObject({frames:400000,channels:2});expect(groupResult.error).toBeLessThan(.00004);expect(groupResult.peak).toBeGreaterThan(soloResult.peak*1.9);
  await page.getByRole('button',{name:'Return to audio edits',exact:true}).click();await expect(groupPreview).toBeFocused();
  await expect(page.getByLabel('Select clip 1 for group preview',{exact:true})).toBeChecked();
  await page.getByRole('button',{name:'Clear group selection',exact:true}).click();await expect(groupPreview).toBeDisabled();
  expect(await recovery(page)).toEqual(imported);
  await showAudioClipSection(page, 'Clip settings', 1);
  await expect(page.getByLabel('Clip 1 volume (%)',{exact:true})).toHaveValue('50');
  expect(await recovery(page)).toEqual(imported);
  await page.getByRole('button',{name:'Apply audio clips',exact:true}).click();
  const duplicated=await recovery(page) as Project;
  expect(duplicated.audioClips).toHaveLength(3);
  expect(duplicated.audioClips![1]).toEqual({...duplicated.audioClips![0],id:duplicated.audioClips![1].id,layerId:project.layers[3].id});
  expect(duplicated.audioClips![1].id).not.toBe(duplicated.audioClips![0].id);
  expect(duplicated.assets).toEqual(imported.assets);
  expect(await writes()).toHaveLength(2);
  await page.getByRole('button',{name:'Close dialog',exact:true}).click();
  await timeline.press('Control+z');
  await expect.poll(()=>recovery(page)).toEqual(imported);
  await expect(lane).toHaveAttribute('data-waveform-state','ready');
  await expect(lane.locator('[data-waveform-samples]')).toHaveAttribute('d',originalWave!);
  const readsAfterDuplicate=await page.evaluate(()=>Reflect.get(window,'audioReadCount'));
  const audioRail=page.getByLabel('Timeline scroll',{exact:true});
  await audioRail.evaluate(element=>{element.scrollLeft=100*18;});
  await expect(lane).toHaveAttribute('data-start-frame','100');
  await expect(lane).toHaveAttribute('data-waveform-state','ready');
  await expect(lane.locator('[data-waveform-samples]')).toHaveAttribute('d','');
  expect(await page.evaluate(()=>Reflect.get(window,'audioReadCount'))).toBe(readsAfterDuplicate);
  await audioRail.evaluate(element=>{element.scrollLeft=0;});
  await expect(lane).toHaveAttribute('data-start-frame','0');
  await expect(lane).toHaveAttribute('data-waveform-state','ready');
  await expect(lane.locator('[data-waveform-samples]')).toHaveAttribute('d',originalWave!);
 }
 if(placeOnTimeline)await stage.press('Control+z'); // Undo the explicit scene-audio reassignment first.
 await stage.press('Control+z');
 await expect.poll(async()=>(await recovery(page) as Project).assets.length).toBe(1);
 if(placeOnTimeline)expect((await recovery(page) as Project).audioClips).toHaveLength(1);
 await stage.press('Control+Shift+z');
 await expect.poll(async()=>(await recovery(page) as Project).assets.length).toBe(2);
 if(placeOnTimeline)await stage.press('Control+Shift+z');
 expect(await recovery(page)).toEqual(imported);
 if(placeOnTimeline){
  await expect(page.locator('[data-waveform-state]')).toHaveAttribute('data-waveform-state','ready');
  await page.evaluate(()=>Reflect.set(window,'holdWaveformRead',true));
  await page.getByRole('button',{name:'Refresh audio waveform',exact:true}).click();
  await expect.poll(()=>page.evaluate(()=>typeof Reflect.get(window,'finishWaveformRead'))).toBe('function');
  for(let i=0;i<4;i++)await timeline.press('Control+z');
  await expect(page.locator('[data-waveform-state]')).toHaveCount(0);
  await page.evaluate(()=>Reflect.get(window,'finishWaveformRead')());
  await page.waitForTimeout(150);
  await expect(page.locator('[data-waveform-state]')).toHaveCount(0);
  expect((await recovery(page) as Project).assets).toHaveLength(0);
  for(let i=0;i<4;i++)await timeline.press('Control+Shift+z');
  await expect.poll(()=>recovery(page)).toEqual(imported);
  await expect(page.locator('[data-waveform-state]')).toHaveAttribute('data-waveform-state','ready');
 }
 if(!placeOnTimeline){
  const row=page.getByRole('option',{name:'Library item tone.opus',exact:true});
  await page.getByRole('option',{name:'Library item tone.mp3',exact:true}).click();
  await expect(page.getByLabel('Library audio properties',{exact:true})).toHaveText('0.240 seconds · Mono · 48000 Hz · PCM16 WAV');
  await page.evaluate(()=>{
   const Base=window.AudioContext,contexts:AudioContext[]=[],gains:GainNode[]=[];
   Reflect.set(window,'auditionContexts',contexts);
   Reflect.set(window,'auditionGains',gains);
   window.AudioContext=class extends Base{
    constructor(options?:AudioContextOptions){super(options);contexts.push(this);}
    override createGain(){const node=super.createGain();gains.push(node);return node;}
   };
  });
  await row.click();
  await expect(page.getByLabel('Library audio properties',{exact:true})).toHaveText('0.240 seconds · Stereo · 48000 Hz · PCM16 WAV');
  expect(await recovery(page)).toEqual(imported);
  const audition=page.getByRole('button',{name:'Preview library audio…',exact:true});
  await audition.click();
  await expect(page.getByRole('heading',{name:'Preview tone.opus',exact:true})).toBeVisible();
  await expect(page.getByLabel('Use project folder WAV files')).toBeChecked();
  await expect(page.getByLabel('Follow audio on root timeline')).toHaveCount(0);
  await page.getByRole('button',{name:'Prepare audio',exact:true}).click();
  await expect(page.getByText(/Audio prepared. Playback starts/)).toBeVisible();
  await expect(page.getByText(/2 channels · 48000 Hz/)).toBeVisible();
  const position=page.getByLabel('Audio position (seek and pause)',{exact:true});
  await position.press('End');
  await expect(page.getByLabel('Audio playback position')).toHaveText('Audio frame 6 of 6');
  await expect(page.getByLabel('Audio seek frame',{exact:true})).toHaveValue('6');
  await expect(position).toHaveAttribute('aria-valuetext','Frame 6, 0.208 seconds');
  await expect(page.getByRole('button',{name:'Pause audio',exact:true})).toBeDisabled();
  await position.press('Home');
  await expect(page.getByLabel('Audio playback position')).toHaveText('Audio frame 1 of 6');
  expect(await page.evaluate(()=>(Reflect.get(window,'auditionContexts') as AudioContext[]).length)).toBe(0);
  await page.getByLabel('Preview volume').press('End');
  await page.getByLabel('Preview volume').press('ArrowLeft');
  await expect(page.getByLabel('Preview volume')).toHaveValue('99');
  await page.getByLabel('Mute preview',{exact:true}).check();
  await page.getByLabel('Mute preview',{exact:true}).uncheck();
  await page.getByLabel('Loop prepared range',{exact:true}).check();
  expect(await recovery(page)).toEqual(imported);
  await page.getByRole('button',{name:'Play audio',exact:true}).click();
  expect(await page.evaluate(()=>(Reflect.get(window,'auditionGains') as GainNode[])[0].gain.value)).toBeCloseTo(.99,5);
  await expect(page.getByRole('button',{name:'Pause audio',exact:true})).toBeEnabled();
  // This prepared range is .25 seconds; playback must remain active beyond two wraps.
  const loopStarted=await page.evaluate(()=>(Reflect.get(window,'auditionContexts') as AudioContext[])[0].currentTime);
  await expect.poll(()=>page.evaluate(()=>(Reflect.get(window,'auditionContexts') as AudioContext[])[0].currentTime)).toBeGreaterThan(loopStarted+.6);
  await expect(page.getByRole('button',{name:'Pause audio',exact:true})).toBeEnabled();
  await page.getByRole('button',{name:'Pause audio',exact:true}).click();
  await expect(page.getByRole('button',{name:'Play audio',exact:true})).toBeEnabled();
  await page.getByRole('button',{name:'Play audio',exact:true}).click();
  await page.getByRole('button',{name:'Close dialog',exact:true}).click();
  await expect(audition).toBeFocused();
  await expect.poll(()=>page.evaluate(()=>(Reflect.get(window,'auditionContexts') as AudioContext[]).map(context=>context.state))).toEqual(['closed']);
  expect(await recovery(page)).toEqual(imported);
  const rail=page.getByLabel('Timeline scroll',{exact:true});
  await rail.evaluate(element=>{element.scrollLeft=20*18;});
  await expect(rail).toHaveAttribute('aria-valuenow','20');
  const box=(await timeline.boundingBox())!;
  // The layer list divider covers the first pixels of the frames (Dec 3), so point a little further in.
  await page.mouse.move(box.x+12,box.y+10);
  await page.mouse.wheel(0,-100);
  await expect.poll(()=>rail.evaluate(element=>element.scrollLeft)).toBe(20*24);
  await row.dragTo(timeline,{targetPosition:{x:12*24+12,y:10}});
  await expect.poll(async()=>(await recovery(page) as Project).audioClips?.[0]?.startFrame).toBe(32);
  const dropped=await recovery(page) as Project;
  expect(dropped.audioClips).toHaveLength(1);
  expect(dropped.audioClips![0].layerId).toBe(imported.layers[0].id);
  expect(dropped.audioClips![0]).toMatchObject({assetId:imported.assets[1].id,offsetSamples:0,gain:1});
  expect(dropped.assets).toEqual(imported.assets);
  expect(dropped.layers).toEqual(imported.layers);
  const layerWaves=page.getByRole('img',{name:'Timeline layer audio waveforms',exact:true});
  await expect(layerWaves).toHaveAttribute('data-layer-audio-state','ready');
  const ownedWave=layerWaves.locator(`[data-layer-audio="${imported.layers[0].id}"]`);
  await expect(ownedWave).toHaveAttribute('transform','translate(0,81)');
  await expect(ownedWave.locator('[data-layer-audio-samples]')).not.toHaveAttribute('d','');
  expect((await layerWaves.boundingBox())!.x).toBeCloseTo((await timeline.boundingBox())!.x,0);
  const layerPath=await ownedWave.locator('[data-layer-audio-samples]').getAttribute('d');
  await expect(page.locator('[data-waveform-state]')).toHaveAttribute('data-waveform-state','ready');
  await expect(page.locator('[data-waveform-state]')).toHaveAttribute('data-start-frame','20');
  const wave=(await page.locator('[data-waveform-samples]').getAttribute('d'))!;
  const positions=[...wave.matchAll(/M([\d.]+),/g)].map(match=>Number(match[1]));
  expect(positions.length).toBeGreaterThan(50);
  expect(Math.min(...positions)).toBeGreaterThanOrEqual(12*24);
  expect(Math.max(...positions)).toBeLessThan(18*24);
  const waveformPosition=page.getByRole('slider',{name:'Audio waveform timeline position',exact:true});
  await waveformPosition.click({position:{x:11*24+12,y:23}});
  await expect(waveformPosition).toHaveAttribute('aria-valuenow','32');
  await waveformPosition.press('ArrowRight');
  await expect(waveformPosition).toHaveAttribute('aria-valuenow','33');
  await expect(ownedWave.locator('[data-layer-audio-active]')).not.toHaveAttribute('d','');
  await expect(ownedWave.locator('[data-layer-audio-samples]')).toHaveAttribute('d',layerPath!);
  const seekBox=(await waveformPosition.boundingBox())!,readsBeforeDrag=await page.evaluate(()=>Reflect.get(window,'audioReadCount'));
  await page.mouse.move(seekBox.x+13*24+12,seekBox.y+23);await page.mouse.down();
  await expect(waveformPosition).toHaveAttribute('aria-valuenow','34');
  await page.mouse.move(seekBox.x+16*24+12,seekBox.y+23);
  await expect(waveformPosition).toHaveAttribute('aria-valuenow','37');
  // Pointer capture keeps seeking when the pointer leaves the waveform vertically.
  await page.mouse.move(seekBox.x+11*24+12,seekBox.y-15);
  await expect(waveformPosition).toHaveAttribute('aria-valuenow','32');
  await page.mouse.up();await page.mouse.move(seekBox.x+18*24+12,seekBox.y+23);
  await expect(waveformPosition).toHaveAttribute('aria-valuenow','32');
  await waveformPosition.evaluate(element=>element.addEventListener('pointerdown',event=>Reflect.set(window,'waveformSeekPointer',(event as PointerEvent).pointerId),{once:true}));
  await page.mouse.move(seekBox.x+13*24+12,seekBox.y+23);await page.mouse.down();
  await expect(waveformPosition).toHaveAttribute('aria-valuenow','34');
  await waveformPosition.evaluate(element=>element.dispatchEvent(new PointerEvent('pointercancel',{bubbles:true,pointerId:Reflect.get(window,'waveformSeekPointer')})));
  await page.mouse.move(seekBox.x+16*24+12,seekBox.y+23);await page.mouse.up();
  await expect(waveformPosition).toHaveAttribute('aria-valuenow','34');
  await waveformPosition.click({position:{x:11*24+12,y:23}});
  await expect(waveformPosition).toBeFocused();await waveformPosition.press('ArrowRight');
  await expect(waveformPosition).toHaveAttribute('aria-valuenow','33');
  await expect(ownedWave.locator('[data-layer-audio-samples]')).toHaveAttribute('d',layerPath!);
  expect(await page.evaluate(()=>Reflect.get(window,'audioReadCount'))).toBe(readsBeforeDrag);
  expect(await recovery(page)).toEqual(dropped);
  await timeline.locator('..').screenshot({path:test.info().outputPath('layer-audio-waveform.png')});
  expect(await recovery(page)).toEqual(dropped);
  await timeline.press('Control+z');
  await expect.poll(()=>recovery(page)).toEqual(imported);
  await expect(layerWaves).toHaveCount(0);
  await timeline.press('Control+Shift+z');
  await expect.poll(()=>recovery(page)).toEqual(dropped);
  await timeline.evaluate(element=>{
   const dataTransfer=new DataTransfer(),box=element.getBoundingClientRect();
   dataTransfer.setData('application/x-splash-library','unowned-token');
   element.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer,clientX:box.x+12,clientY:box.y+10}));
  });
  expect(await recovery(page)).toEqual(dropped);
  await row.dragTo(timeline,{targetPosition:{x:12*24+12,y:25+28+10}});
  await expect.poll(async()=>(await recovery(page) as Project).audioClips?.length).toBe(2);
  expect((await recovery(page) as Project).audioClips!.at(-1)).toMatchObject({layerId:'audio-target',startFrame:32,assetId:imported.assets[1].id});
  await expect(layerWaves).toHaveAttribute('data-layer-audio-state','ready');
  await expect(layerWaves.locator('[data-layer-audio="audio-target"]')).toHaveAttribute('transform','translate(0,53)');
  await expect(layerWaves.locator('[data-layer-audio="audio-target"] [data-layer-audio-samples]')).not.toHaveAttribute('d','');
  await timeline.press('Control+z');await expect.poll(()=>recovery(page)).toEqual(dropped);
  await row.dragTo(timeline,{targetPosition:{x:12*24+12,y:25+10}});
  expect(await recovery(page)).toEqual(dropped);
  // One refresh must invalidate both the scene mix and the visible layer rows.
  await page.evaluate(path=>{
   const files=Reflect.get(window,'importedAudio') as Map<string,Uint8Array>;
   Reflect.set(window,'missingLayerAudio',[path,files.get(path)]);files.delete(path);
  },imported.assets[1].path);
  await page.getByRole('button',{name:'Refresh audio waveform',exact:true}).click();
  await expect(layerWaves).toHaveAttribute('data-layer-audio-state','error');
  await expect(ownedWave.locator('[data-layer-audio-samples]')).toHaveAttribute('d','');
  await page.evaluate(()=>{
   const [path,bytes]=Reflect.get(window,'missingLayerAudio') as [string,Uint8Array];
   (Reflect.get(window,'importedAudio') as Map<string,Uint8Array>).set(path,bytes);
  });
  await page.getByRole('button',{name:'Refresh audio waveform',exact:true}).click();
  await expect(layerWaves).toHaveAttribute('data-layer-audio-state','ready');
  await expect(ownedWave.locator('[data-layer-audio-samples]')).toHaveAttribute('d',layerPath!);
  expect(await recovery(page)).toEqual(dropped);
  // Trim and fade through normal controls, then keep source duration while FPS changes.
  await page.getByRole('button',{name:'Edit timeline audio clips',exact:true}).click();
  await showAudioClipSection(page,'Trim & fades');
  await page.getByLabel('Clip 1 source in point (seconds)',{exact:true}).fill('0.05');
  await page.getByLabel('Clip 1 source out point (seconds)',{exact:true}).fill('0.15');
  await showAudioClipSection(page,'Clip settings');
  await page.getByLabel('Clip 1 total plays',{exact:true}).fill('0');
  await page.getByRole('button',{name:'Apply audio clips',exact:true}).click();
  await expect(page.getByRole('alert')).toContainText('repeat count');
  expect(await recovery(page)).toEqual(dropped);
  await page.getByLabel('Clip 1 total plays',{exact:true}).fill('3');
  await showAudioClipSection(page,'Trim & fades');
  await page.getByLabel('Clip 1 fade out (seconds)',{exact:true}).fill('0.05');
  await showAudioClipSection(page,'Clip settings');
  await page.getByLabel('Clip 1 volume (%)',{exact:true}).fill('50');
  await page.getByRole('button',{name:'Apply audio clips',exact:true}).click();
  await page.getByRole('button',{name:'Close dialog',exact:true}).click();
  await expect(layerWaves).toHaveAttribute('data-layer-audio-state','ready');
  const trimmed=await recovery(page) as Project;
  expect(trimmed.audioClips![0]).toMatchObject({offsetSamples:2400,endSamples:7200,fadeOutSamples:2400,gain:.5});
  const right=async()=>Number((await ownedWave.locator('.bounds').getAttribute('d'))!.match(/H([\d.]+)/)![1]);
  expect(await right()).toBeCloseTo((32+.3*24-20)*24,3);
  await expect(ownedWave.locator('[data-layer-audio-samples]')).not.toHaveAttribute('d',layerPath!);
  const trimmedPath=await ownedWave.locator('[data-layer-audio-samples]').getAttribute('d');
  const fps=page.getByLabel('FPS',{exact:true});await fps.fill('29.97');await fps.press('Tab');
  await expect.poll(async()=>(await recovery(page) as Project).fps).toBe(29.97);
  await expect(layerWaves).toHaveAttribute('data-layer-audio-state','ready');
  expect(await right()).toBeCloseTo((32+.3*29.97-20)*24,2);
  expect((await recovery(page) as Project).audioClips).toEqual(trimmed.audioClips);
  await timeline.press('Control+z');await expect.poll(()=>recovery(page)).toEqual(trimmed);
  await expect(ownedWave.locator('[data-layer-audio-samples]')).toHaveAttribute('d',trimmedPath!);
  await timeline.press('Control+z');await expect.poll(()=>recovery(page)).toEqual(dropped);
  await expect(ownedWave.locator('[data-layer-audio-samples]')).toHaveAttribute('d',layerPath!);
 }
 await control.click();
 await page.getByRole('button',{name:'Preview saved audio...',exact:true}).click();
 await page.getByLabel('Use project folder WAV files').check();
 if(placeOnTimeline)await page.getByLabel('Audio output channels').selectOption({label:'Stereo (duplicate mono)'});
 await page.getByRole('button',{name:'Prepare audio',exact:true}).click();
 await expect(page.getByText(/Audio prepared. Playback starts/)).toBeVisible();
 if(placeOnTimeline){
  await page.getByRole('button',{name:'Close dialog',exact:true}).click();
  const beforeDrop=await recovery(page) as Project;
  const dropWav=(name='dropped.wav',count=1)=>timeline.evaluate((element,{bytes,name,count})=>{
   const dataTransfer=new DataTransfer(),box=element.getBoundingClientRect();
   for(let i=0;i<count;i++)dataTransfer.items.add(new File([Uint8Array.from(bytes)],name,{type:'audio/wav'}));
   element.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer,clientX:box.x+12*18+9,clientY:box.y+10}));
  },{bytes:[...wav().buffer],name,count});
  await dropWav('unsupported.txt');
  await expect(dialog).not.toBeVisible();
  await dropWav('dropped.wav',2);
  await expect(dialog.getByText('2 audio files selected', { exact: true })).toBeVisible();
  await expect(dialog.getByLabel('Place on timeline at frame 13',{exact:true})).toBeChecked();
  await dialog.getByRole('button',{name:'Close dialog',exact:true}).click();
  expect(await recovery(page)).toEqual(beforeDrop);
  expect(await writes()).toHaveLength(2);
  await dropWav();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('Place on timeline at frame 13',{exact:true})).toBeChecked();
  await expect(dialog.getByText(`Timeline layer: ${project.layers[0].name}. The clip will follow this layer during frame edits.`,{exact:true})).toBeVisible();
  await dialog.getByRole('button',{name:'Close dialog',exact:true}).click();
  expect(await recovery(page)).toEqual(beforeDrop);
  // Timeline drops preserve the playhead. Stage drops use its current frame.
  await timeline.press('Home');
  for (let i = 0; i < 12; i++) await timeline.press('ArrowRight');
  await dropAudioOnStage(page, new Uint8Array(wav().buffer), 'dropped.wav', 13, project.layers[0].name);
  await submit.click();
  await expectAudioImportComplete(page, 'Placed on the timeline at frame 13.');
  const afterDrop=await recovery(page) as Project;
  expect(afterDrop.assets).toHaveLength(3);
  expect(afterDrop.audioClips).toHaveLength(3);
  expect(afterDrop.audioClips!.at(-1)).toMatchObject({assetId:afterDrop.assets.at(-1)!.id,layerId:project.layers[0].id,startFrame:12,offsetSamples:0,gain:1});
  expect(afterDrop.assets.at(-1)!.audio).toMatchObject({name:'dropped.wav',sampleRate:8000,frames:3});
  await timeline.press('Control+z');
  await expect.poll(()=>recovery(page)).toEqual(beforeDrop);
  await timeline.press('Control+Shift+z');
  await expect.poll(()=>recovery(page)).toEqual(afterDrop);
  await open();
  await expect(dialog.getByLabel('Place on timeline at frame 13',{exact:true})).not.toBeChecked();
  await dialog.getByRole('button',{name:'Close dialog',exact:true}).click();
  await page.getByRole('button',{name:'File',exact:true}).click();
  await page.getByRole('button',{name:'Export…',exact:true}).click();
  const exporter=page.getByRole('dialog',{name:'Export',exact:true});
  const guidance=exporter.getByLabel('Export audio guidance',{exact:true});
  for(const [format,notice] of [['gif','cannot contain audio'],['png','cannot contain audio'],['still','cannot contain audio'],['ivf','cannot carry an audio track'],['mp4','H.264 MP4 with 48 kHz AAC'],['webm','VP8 video and 48 kHz Opus'],['ffmpeg','leaving it unchecked produces silent output'],
   // HTML includes the soundtrack by default since Dec 4.
   ['html','The export includes the timeline soundtrack.']]){
   await exporter.getByLabel('Export format',{exact:true}).selectOption(format);
   await expect(guidance).toContainText(notice);
  }
  // The HTML audio format choices belong to the previous player; the Splash player picks its own.
  await previousHtmlPlayer(page);
  await exporter.getByLabel('HTML audio format',{exact:true}).selectOption('wav');
  // Since Dec 4 the HTML note only says whether the soundtrack is included.
  await expect(guidance).toContainText('The export includes the timeline soundtrack.');
  expect(await recovery(page)).toEqual(afterDrop);
  await exporter.getByLabel('Export format',{exact:true}).selectOption('wav');
  await expect(guidance).toContainText('Export the timeline soundtrack for the frame range above.');
  await expect(exporter.getByLabel('Export start frame',{exact:true})).toBeVisible();
  await exporter.getByRole('button',{name:'Prepare WAV audio…',exact:true}).click();
  await page.getByLabel('Use project folder WAV files').check();
  await page.getByLabel('Audio output sample rate').selectOption('48000');
  await page.getByLabel('Audio output channels').selectOption('stereo');
  await page.getByLabel('Preview volume').press('Home');
  await page.getByLabel('Mute preview',{exact:true}).check();
  await page.getByLabel('Loop prepared range',{exact:true}).check();
  const exportWave=async()=>{
   await page.getByRole('button',{name:'Prepare audio',exact:true}).click();
   await expect(page.getByText(/Audio prepared. Playback starts/)).toBeVisible();
   const pending=page.waitForEvent('download');
   await page.getByRole('button',{name:'Download prepared WAV',exact:true}).click();
   const downloaded=await pending;
   expect(downloaded.suggestedFilename()).toBe('splash-audio.wav');
   return (await readFile((await downloaded.path())!)).toString('base64');
  };
  const full=await exportWave();
  await page.getByLabel('Audio range first frame',{exact:true}).fill('7');
  await page.getByLabel('Audio range last frame',{exact:true}).fill('12');
  await page.getByLabel('Audio range last frame',{exact:true}).blur();
  const selected=await exportWave();
  const decoded=await page.evaluate(async({full,selected})=>{
   const context=new OfflineAudioContext(2,1,48000);
   const bytes=(encoded:string)=>Uint8Array.from(atob(encoded),character=>character.charCodeAt(0)).buffer;
   const whole=await context.decodeAudioData(bytes(full));
   const part=await context.decodeAudioData(bytes(selected));
   let error=0,peak=0,silence=0,droppedPeak=0,droppedSurroundingPeak=0;
   for(let c=0;c<2;c++){
    const a=whole.getChannelData(c),b=part.getChannelData(c);
    for(let i=0;i<12000;i++)silence=Math.max(silence,Math.abs(a[i]));
    for(let i=0;i<b.length;i++){error=Math.max(error,Math.abs(b[i]-a[i+12000]));peak=Math.max(peak,Math.abs(b[i]));}
    // Frame 13 starts at sample 24000. The Stage drop contains three samples at 8 kHz.
    for(let i=23900;i<24100;i++){
     if(i>=24000&&i<24018)droppedPeak=Math.max(droppedPeak,Math.abs(a[i]));
     else droppedSurroundingPeak=Math.max(droppedSurroundingPeak,Math.abs(a[i]));
    }
   }
   return {frames:whole.length,partFrames:part.length,channels:whole.numberOfChannels,partChannels:part.numberOfChannels,error,peak,silence,droppedPeak,droppedSurroundingPeak};
  },{full,selected});
  expect(decoded).toMatchObject({frames:400000,partFrames:12000,channels:2,partChannels:2,error:0,silence:0,droppedSurroundingPeak:0});
  expect(decoded.peak).toBeGreaterThan(.01);
  expect(decoded.droppedPeak).toBeGreaterThan(.25);
  expect(await recovery(page)).toEqual(afterDrop);
  await page.getByRole('button',{name:'Close dialog',exact:true}).click();
  await page.getByRole('button',{name:'Edit timeline audio clips',exact:true}).click();
  await page.getByLabel('Clip 1 volume (%)',{exact:true}).fill('50');
  await showAudioClipSection(page,'Trim & fades');
  await page.getByLabel('Clip 1 source in point (seconds)',{exact:true}).fill('0.1');
  await page.getByLabel('Clip 1 fade in (seconds)',{exact:true}).fill('0.05');
  await page.getByLabel('Clip 1 fade out (seconds)',{exact:true}).fill('0.1');
  await page.getByLabel('Clip 1 source out point (seconds)',{exact:true}).fill('0.2');
  await showAudioClipSection(page,'Clip settings');
  await page.getByLabel('Clip 1 total plays',{exact:true}).fill('2');
  await showAudioClipSection(page,'Mix & curves');
  await page.getByLabel('Clip 1 stereo balance',{exact:true}).fill('-50');
  await showAudioClipSection(page,'Mix & curves',2);
  await page.getByLabel('Clip 2 stereo balance',{exact:true}).fill('50');
  await showAudioClipSection(page,'Clip settings');
  await page.getByLabel('Clip 2 volume (%)',{exact:true}).fill('1600');
  await showAudioClipSection(page,'Mix & curves',1);
  await page.getByRole('button',{name:'Add clip 1 envelope point',exact:true}).click();
  await page.getByLabel('Clip 1 envelope point 1 volume (%)',{exact:true}).fill('25');
  await page.getByRole('button',{name:'Add clip 1 envelope point',exact:true}).click();
  await page.getByLabel('Clip 1 envelope point 2 sample',{exact:true}).fill('0');
  await page.getByRole('button',{name:'Apply audio clips',exact:true}).click();
  await expect(page.getByRole('alert')).toContainText('envelope');
  const graph=page.getByRole('group',{name:'Clip 1 volume envelope graph',exact:true});
  await expect(graph.getByRole('status')).toContainText('Correct the envelope');
  await expect(graph.getByRole('button')).toHaveCount(0);
  expect(await recovery(page)).toEqual(afterDrop);
  await page.getByLabel('Clip 1 envelope point 2 sample',{exact:true}).fill('2400');
  await page.getByRole('button',{name:'Add clip 1 envelope point',exact:true}).click();
  await page.getByRole('button',{name:'Remove clip 1 envelope point 3',exact:true}).click();
  const firstHandle=graph.getByRole('button',{name:/^Clip 1 envelope point 1 graph handle/}),secondHandle=graph.getByRole('button',{name:/^Clip 1 envelope point 2 graph handle/});
  await page.getByLabel('Clip 1 envelope point 2 sample',{exact:true}).fill('1');
  await firstHandle.press('ArrowRight');await expect(page.getByLabel('Clip 1 envelope point 1 sample',{exact:true})).toHaveValue('0');
  await page.getByLabel('Clip 1 envelope point 2 sample',{exact:true}).fill('2400');
  await page.getByLabel('Clip 1 envelope point 1 volume (%)',{exact:true}).fill('25.5');
  await firstHandle.press('ArrowRight');await expect(page.getByLabel('Clip 1 envelope point 1 sample',{exact:true})).toHaveValue('1');
  await expect(page.getByLabel('Clip 1 envelope point 1 volume (%)',{exact:true})).toHaveValue('25.5');await firstHandle.press('ArrowLeft');
  await firstHandle.scrollIntoViewIfNeeded();
  const plot=await graph.locator('.plot').boundingBox();expect(plot).not.toBeNull();
  const handle=await firstHandle.boundingBox();expect(handle).not.toBeNull();
  await page.mouse.move(handle!.x+handle!.width/2,handle!.y+handle!.height/2);await page.mouse.down();
  await page.mouse.move(plot!.x,plot!.y+plot!.height*.5,{steps:4});await page.mouse.up();
  await expect(page.getByLabel('Clip 1 envelope point 1 volume (%)',{exact:true})).toHaveValue('50');
  await expect(page.getByLabel('Clip 1 envelope point 1 sample',{exact:true})).toHaveValue('0');
  await firstHandle.press('ArrowLeft');await expect(page.getByLabel('Clip 1 envelope point 1 sample',{exact:true})).toHaveValue('0');
  await firstHandle.press('Shift+ArrowUp');await expect(page.getByLabel('Clip 1 envelope point 1 volume (%)',{exact:true})).toHaveValue('60');
  await firstHandle.press('Shift+ArrowDown');
  await secondHandle.press('ArrowRight');await expect(page.getByLabel('Clip 1 envelope point 2 sample',{exact:true})).toHaveValue('2401');
  await secondHandle.press('ArrowLeft');
  expect(await recovery(page)).toEqual(afterDrop);
  await graph.screenshot({path:test.info().outputPath('audio-envelope-graph.png')});
  await page.getByRole('button',{name:'Apply audio clips',exact:true}).click();
  await page.getByRole('button',{name:'Close dialog',exact:true}).click();
  const mixedProject=await recovery(page);
  expect((mixedProject as Project).audioClips![0].volumeEnvelope).toEqual([{sample:0,gain:.5},{sample:2400,gain:1}]);
  await control.click();
  await page.getByRole('button',{name:'Preview saved audio...',exact:true}).click();
  await page.getByLabel('Use project folder WAV files').check();
  await page.getByLabel('Audio output sample rate').selectOption('48000');
  await page.getByLabel('Audio output channels').selectOption('stereo');
  await page.getByLabel('Audio range first frame',{exact:true}).fill('7');
  await page.getByLabel('Audio range last frame',{exact:true}).fill('12');
  await page.getByLabel('Audio range last frame',{exact:true}).blur();
  const processed=await exportWave();
  const comparison=await page.evaluate(async({processed,paths})=>{
   const context=new OfflineAudioContext(2,1,48000);
   const final=await context.decodeAudioData(Uint8Array.from(atob(processed),c=>c.charCodeAt(0)).buffer);
   const files=Reflect.get(window,'importedAudio') as Map<string,Uint8Array>;
   const mono=await context.decodeAudioData(files.get(paths[0])!.slice().buffer as ArrayBuffer);
   const stereo=await context.decodeAudioData(files.get(paths[1])!.slice().buffer as ArrayBuffer);
   let error=0,clipped=0;
   // Reference the independently decoded sources and authored envelope, not the mixer.
   for(let c=0;c<2;c++)for(let i=0;i<final.length;i++){
    const phase=i%4800;
    const left=i<9600?mono.getChannelData(0)[phase+4800]*Math.min(1,.5+.5*phase/2400)*.5*Math.min(1,phase/2399)*Math.min(1,(4799-phase)/4799):0;
    const right=i<11520?stereo.getChannelData(c)[i]*16:0;
    const sum=left*(c===0?1:.5)+right*(c===0?.5:1),expected=Math.max(-1,Math.min(1,sum));
    if(Math.abs(sum)>1)clipped++;
    error=Math.max(error,Math.abs(final.getChannelData(c)[i]-expected));
   }
   return {frames:final.length,channels:final.numberOfChannels,error,clipped};
  },{processed,paths:afterDrop.assets.slice(0,2).map(asset=>asset.path)});
  expect(comparison).toMatchObject({frames:12000,channels:2});
  expect(comparison.error).toBeLessThan(0.00004);
  expect(comparison.clipped).toBeGreaterThan(0);
  expect(await recovery(page)).toEqual(mixedProject);
  await page.getByRole('button',{name:'Close dialog',exact:true}).click();
  await page.getByRole('button',{name:'Edit timeline audio clips',exact:true}).click();
  await page.getByLabel('Scene master volume (%)',{exact:true}).fill('101');await page.getByRole('button',{name:'Apply audio clips',exact:true}).click();
  await expect(page.getByRole('alert')).toContainText('master volume');expect(await recovery(page)).toEqual(mixedProject);
  await page.getByLabel('Scene master volume (%)',{exact:true}).fill('50');
  await page.getByLabel('Scene master volume slider',{exact:true}).press('ArrowRight');await expect(page.getByLabel('Scene master volume (%)',{exact:true})).toHaveValue('51');
  await page.getByLabel('Scene master volume slider',{exact:true}).press('ArrowLeft');
  await showAudioClipSection(page,'Mix & curves');
  await page.getByRole('button',{name:'Fade clip 1 left to right',exact:true}).click();
  await expect(page.getByLabel('Clip 1 balance point 1 balance (%)',{exact:true})).toHaveValue('-100');await expect(page.getByLabel('Clip 1 balance point 2 balance (%)',{exact:true})).toHaveValue('100');await expect(page.getByLabel('Clip 1 balance point 2 sample',{exact:true})).toHaveValue('4799');
  await showAudioClipSection(page,'Trim & fades');
  await page.getByLabel('Clip 1 out point samples',{exact:true}).fill('4801');
  await showAudioClipSection(page,'Mix & curves');
  await page.getByRole('button',{name:'Fade clip 1 right to left',exact:true}).click();await expect(page.getByRole('alert')).toContainText('at least two samples');await expect(page.getByLabel('Clip 1 balance point 1 balance (%)',{exact:true})).toHaveValue('-100');
  await showAudioClipSection(page,'Trim & fades');
  await page.getByLabel('Clip 1 out point samples',{exact:true}).fill('9600');
  await showAudioClipSection(page,'Mix & curves');
  await page.getByRole('button',{name:'Fade clip 1 right to left',exact:true}).click();
  await expect(page.getByLabel('Clip 1 balance point 1 balance (%)',{exact:true})).toHaveValue('100');await expect(page.getByLabel('Clip 1 balance point 2 balance (%)',{exact:true})).toHaveValue('-100');await expect(page.getByLabel('Clip 1 balance point 3 sample',{exact:true})).toHaveCount(0);
  await page.getByRole('button',{name:'Fade clip 1 left to right',exact:true}).click();expect(await recovery(page)).toEqual(mixedProject);
  await page.getByLabel('Clip 1 balance point 2 sample',{exact:true}).fill('2400');await page.getByLabel('Clip 1 balance point 2 balance (%)',{exact:true}).fill('101');
  await page.getByRole('button',{name:'Apply audio clips',exact:true}).click();await expect(page.getByRole('alert')).toContainText('balance envelope');expect(await recovery(page)).toEqual(mixedProject);
  const balanceGraph=page.getByRole('group',{name:'Clip 1 balance envelope graph',exact:true});await expect(balanceGraph.getByRole('status')).toContainText('Correct the envelope');await expect(balanceGraph.getByRole('button')).toHaveCount(0);
  await page.getByLabel('Clip 1 balance point 2 balance (%)',{exact:true}).fill('100');await expect(page.getByLabel('Clip 1 stereo balance',{exact:true})).toBeDisabled();
  const balanceHandle=balanceGraph.getByRole('button',{name:/^Clip 1 balance envelope point 1 graph handle/});
  await page.getByLabel('Clip 1 balance point 2 sample',{exact:true}).fill('1');await balanceHandle.press('ArrowRight');await expect(page.getByLabel('Clip 1 balance point 1 sample',{exact:true})).toHaveValue('0');
  await page.getByLabel('Clip 1 balance point 2 sample',{exact:true}).fill('2400');
  const balanceValue=page.getByLabel('Clip 1 balance point 1 balance (%)',{exact:true});await balanceValue.fill('-25.123456789');const preciseBalance=await balanceValue.inputValue();
  await balanceHandle.press('ArrowRight');await expect(page.getByLabel('Clip 1 balance point 1 sample',{exact:true})).toHaveValue('1');await expect(balanceValue).toHaveValue(preciseBalance);await balanceHandle.press('ArrowLeft');
  await balanceHandle.scrollIntoViewIfNeeded();const balancePlot=(await balanceGraph.locator('.plot').boundingBox())!,balanceBox=(await balanceHandle.boundingBox())!;
  await page.mouse.move(balanceBox.x+balanceBox.width/2,balanceBox.y+balanceBox.height/2);await page.mouse.down();await page.mouse.move(balancePlot.x,balancePlot.y+balancePlot.height*.5,{steps:4});await page.mouse.up();
  await expect(balanceValue).toHaveValue('0');await balanceHandle.press('ArrowDown');await expect(balanceValue).toHaveValue('-1');await balanceHandle.press('Shift+ArrowUp');await expect(balanceValue).toHaveValue('9');
  const movedBalanceBox=(await balanceHandle.boundingBox())!;await page.mouse.move(movedBalanceBox.x+movedBalanceBox.width/2,movedBalanceBox.y+movedBalanceBox.height/2);await page.mouse.down();await page.mouse.move(balancePlot.x,balancePlot.y+balancePlot.height,{steps:4});await page.mouse.up();
  await expect(balanceValue).toHaveValue('-100');await balanceHandle.press('ArrowDown');await expect(balanceValue).toHaveValue('-100');await expect(page.getByLabel('Clip 1 balance point 1 sample',{exact:true})).toHaveValue('0');
  expect(await recovery(page)).toEqual(mixedProject);await balanceGraph.screenshot({path:test.info().outputPath('audio-balance-graph.png')});
  await showAudioClipSection(page,'Clip settings');
  await page.getByLabel('Loop clip 1 to scene end',{exact:true}).check();await expect(page.getByLabel('Clip 1 total plays',{exact:true})).toBeDisabled();
  await page.getByLabel('Solo clip 1 in project mix',{exact:true}).check();expect(await recovery(page)).toEqual(mixedProject);
  await page.getByRole('button',{name:'Apply audio clips',exact:true}).click();
  const soloProject=await recovery(page) as Project;expect(soloProject.audioClips![0].balanceEnvelope).toEqual([{sample:0,balance:-1},{sample:2400,balance:1}]);expect(soloProject.audioClips![0].loopToEnd).toBe(true);expect(soloProject.audioMasterGain).toBe(.5);expect(soloProject.audioClips![0].solo).toBe(true);
  await page.getByRole('button',{name:'Close dialog',exact:true}).click();
  await expect(page.locator('[data-waveform-state]')).toHaveAttribute('data-waveform-state','ready');
  await control.click();await page.getByRole('button',{name:'Preview saved audio...',exact:true}).click();
  await page.getByLabel('Use project folder WAV files').check();await page.getByLabel('Audio output sample rate').selectOption('48000');await page.getByLabel('Audio output channels').selectOption('stereo');
  await page.getByLabel('Audio range first frame',{exact:true}).fill('8');await page.getByLabel('Audio range last frame',{exact:true}).fill('12');await page.getByLabel('Audio range last frame',{exact:true}).blur();
  const soloWave=await exportWave();
  const soloError=await page.evaluate(async({wave,path})=>{
   const context=new OfflineAudioContext(2,1,48000),output=await context.decodeAudioData(Uint8Array.from(atob(wave),c=>c.charCodeAt(0)).buffer);
   const files=Reflect.get(window,'importedAudio') as Map<string,Uint8Array>,source=await context.decodeAudioData(files.get(path)!.slice().buffer as ArrayBuffer);
   let error=0;for(let c=0;c<2;c++)for(let i=0;i<output.length;i++){
    const phase=(i+2000)%4800,balance=Math.min(1,-1+phase/1200),expected=source.getChannelData(0)[phase+4800]*Math.min(1,.5+.5*phase/2400)*.5*Math.min(1,phase/2399)*Math.min(1,(4799-phase)/4799)*(c===0?(balance>0?1-balance:1):(balance<0?1+balance:1))*.5;
    error=Math.max(error,Math.abs(output.getChannelData(c)[i]-expected));
   }
   return {error,frames:output.length,channels:output.numberOfChannels};
  },{wave:soloWave,path:afterDrop.assets[0].path});
  expect(soloError.frames).toBe(10000);expect(soloError.channels).toBe(2);expect(soloError.error).toBeLessThan(.00004);expect(await recovery(page)).toEqual(soloProject);
  await page.getByRole('button',{name:'Close dialog',exact:true}).click();
  await page.getByRole('button',{name:'Edit timeline audio clips',exact:true}).click();await expect(page.getByLabel('Solo clip 1 in project mix',{exact:true})).toBeChecked();
  await expect(page.getByLabel('Scene master volume (%)',{exact:true})).toHaveValue('50');
  await expect(page.getByLabel('Loop clip 1 to scene end',{exact:true})).toBeChecked();
  await showAudioClipSection(page,'Mix & curves');
  await expect(page.getByLabel('Clip 1 balance point 1 balance (%)',{exact:true})).toHaveValue('-100');await expect(page.getByLabel('Clip 1 balance point 2 sample',{exact:true})).toHaveValue('2400');
  await page.getByRole('button',{name:'Remove clip 1 balance point 2',exact:true}).click();await page.getByRole('button',{name:'Remove clip 1 balance point 1',exact:true}).click();
  await expect(page.getByLabel('Clip 1 stereo balance',{exact:true})).toBeEnabled();await expect(page.getByLabel('Clip 1 stereo balance',{exact:true})).toHaveValue('-50');expect(await recovery(page)).toEqual(soloProject);
  await page.getByRole('button',{name:'Close dialog',exact:true}).click();
  await page.getByRole('button',{name:'Edit timeline audio clips',exact:true}).click();
  await showAudioClipSection(page,'Mix & curves');
  await expect(page.getByLabel('Clip 1 balance point 2 balance (%)',{exact:true})).toHaveValue('100');
  await showAudioClipSection(page,'Clip settings');
  await page.getByLabel('Loop clip 1 to scene end',{exact:true}).uncheck();await expect(page.getByLabel('Clip 1 total plays',{exact:true})).toBeEnabled();await expect(page.getByLabel('Clip 1 total plays',{exact:true})).toHaveValue('2');
  await page.getByLabel('Loop clip 1 to scene end',{exact:true}).check();
  await page.getByLabel('Scene master volume (%)',{exact:true}).fill('0');await page.getByRole('button',{name:'Apply audio clips',exact:true}).click();
  await page.getByRole('button',{name:'Close dialog',exact:true}).click();
  await expect(page.locator('[data-waveform-state]')).toHaveAttribute('data-waveform-state','ready');await expect(page.locator('[data-waveform-samples]')).toHaveAttribute('d','');
  await page.getByLabel('Drawing stage').press('Control+z');await expect.poll(()=>recovery(page)).toEqual(soloProject);
  await expect(page.locator('[data-waveform-state]')).toHaveAttribute('data-waveform-state','ready');await expect(page.locator('[data-waveform-samples]')).not.toHaveAttribute('d','');
  await page.getByRole('button',{name:'Edit timeline audio clips',exact:true}).click();
  await page.getByRole('button',{name:'Close dialog',exact:true}).click();await page.getByLabel('Drawing stage').press('Control+z');await expect.poll(()=>recovery(page)).toEqual(mixedProject);
  await page.getByLabel('Drawing stage').press('Control+Shift+z');await expect.poll(()=>recovery(page)).toEqual(soloProject);
  await page.getByLabel('Drawing stage').press('Control+z');await expect.poll(()=>recovery(page)).toEqual(mixedProject);
  await page.getByRole('button',{name:'Edit timeline audio clips',exact:true}).click();
  for(let i=1;i<=3;i++){
   await showAudioClipSection(page,'Clip settings',i);
   await page.getByLabel(`Mute clip ${i}`,{exact:true}).check();
  }
  expect(await recovery(page)).toEqual(mixedProject);
  await page.getByRole('button',{name:'Apply audio clips',exact:true}).click();
  const mutedProject=await recovery(page) as Project;
  expect(mutedProject.audioClips).toEqual((mixedProject as Project).audioClips!.map(clip=>({...clip,muted:true})));
  await page.getByRole('button',{name:'Close dialog',exact:true}).click();
  await expect(page.locator('[data-waveform-state]')).toHaveAttribute('data-waveform-state','ready');
  await expect(page.locator('[data-waveform-samples]')).toHaveAttribute('d','');
  await expect(page.locator('[data-layer-audio-state]')).toHaveAttribute('data-layer-audio-state','ready');
  for(const samples of await page.locator('[data-layer-audio-samples]').all())await expect(samples).toHaveAttribute('d','');
  await control.click();await page.getByRole('button',{name:'Preview saved audio...',exact:true}).click();
  await page.getByLabel('Use project folder WAV files').check();
  await page.getByLabel('Audio output sample rate').selectOption('48000');
  await page.getByLabel('Audio output channels').selectOption('stereo');
  const silent=await exportWave();
  const silentAudio=decodePcm16Wav(Buffer.from(silent,'base64'));
  expect(silentAudio.frames).toBe(400000);
  expect(silentAudio.channels).toHaveLength(2);
  expect(silentAudio.channels.every(channel=>channel.every(sample=>sample===0))).toBe(true);
  await page.getByRole('button',{name:'Close dialog',exact:true}).click();
  await page.getByLabel('Drawing stage').press('Control+z');
  await expect.poll(()=>recovery(page)).toEqual(mixedProject);
  await page.getByLabel('Drawing stage').press('Control+Shift+z');
  await expect.poll(()=>recovery(page)).toEqual(mutedProject);
  await page.getByRole('button',{name:'Edit timeline audio clips',exact:true}).click();
  await expect(page.getByLabel('Mute clip 1',{exact:true})).toBeChecked();
  await expect(page.getByLabel('Clip 1 volume (%)',{exact:true})).toHaveValue('50');
  await page.getByLabel('Mute clip 1',{exact:true}).uncheck();
  await page.getByRole('button',{name:'Apply audio clips',exact:true}).click();
  const unmuted=await recovery(page) as Project;
  expect(unmuted.audioClips![0]).toEqual((mixedProject as Project).audioClips![0]);
  expect(unmuted.audioClips![1].muted).toBe(true);
 }
});
test('imports a WAV through real workers and storage with undo redo and saved metadata',async({page})=>{
 const folder=await saved(page);const before={assets:[]};await page.getByLabel('Audio file').setInputFiles(wav());await page.getByRole('button',{name:'Import audio asset',exact:true}).click();await expectAudioImportComplete(page);
 const after=await recovery(page);expect(after.assets.length).toBe(before.assets.length+1);expect(after.assets.at(-1).audio.frames).toBe(3);expect(after.audioClips).toBeUndefined();
 await page.getByLabel('Drawing stage').focus();await page.keyboard.press('Control+z');expect((await recovery(page)).assets).toEqual(before.assets);await page.keyboard.press('Control+Shift+z');expect((await recovery(page)).assets).toEqual(after.assets);
 await page.keyboard.press('Control+s');await expect(page.getByText('Saved to folder',{exact:true})).toBeVisible();
 const manifest=await page.evaluate(async(folder)=>{return await (await fetch('/api/projects',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({op:'read',project:folder,path:'project.json'})})).json();},folder);expect(JSON.parse(manifest.result).document.assets).toEqual(after.assets);
});
test('invalid WAV and cancelled upload leave history unchanged and permit retry',async({page})=>{
 await saved(page);const before=await recovery(page);await page.getByLabel('Audio file').setInputFiles({name:'bad.wav',mimeType:'audio/wav',buffer:Buffer.alloc(44)});await page.getByRole('button',{name:'Import audio asset',exact:true}).click();await expect(page.getByRole('alert')).toContainText('RIFF');expect(await recovery(page)).toEqual(before);
 let seen=false;await page.route('**/api/audio-assets',async route=>{seen=true;await new Promise(resolve=>setTimeout(resolve,300));await route.abort();});
 await page.getByLabel('Audio file').setInputFiles(wav());await page.getByRole('button',{name:'Import audio asset',exact:true}).click();await expect.poll(()=>seen).toBe(true);await page.getByRole('button',{name:'Cancel audio import',exact:true}).click();await expect(page.getByRole('alert')).toContainText('unreferenced asset');expect(await recovery(page)).toEqual(before);
 await page.unroute('**/api/audio-assets');await page.getByRole('button',{name:'Import audio asset',exact:true}).click();await expectAudioImportComplete(page);
});

test('closing an upload prevents late publication and reopening starts clean',async({page})=>{
 await saved(page);let seen=false;await page.route('**/api/audio-assets',async route=>{seen=true;await new Promise(resolve=>setTimeout(resolve,250));await route.abort();});
 await page.getByLabel('Audio file').setInputFiles(wav());await page.getByRole('button',{name:'Import audio asset',exact:true}).click();await expect.poll(()=>seen).toBe(true);await page.getByRole('button',{name:'Close dialog',exact:true}).click();
 await page.getByRole('button',{name:'Control',exact:true}).click();await expect(page.getByRole('button',{name:'Import audio...',exact:true})).toBeEnabled();expect(await recovery(page)).toBeNull();await page.getByRole('button',{name:'Import audio...',exact:true}).click();await expect(page.getByRole('button',{name:'Import audio asset',exact:true})).toBeDisabled();
});

test('saved preview explicitly resolves folder WAVs and source changes invalidate preparation',async({page})=>{
 await saved(page);await page.getByLabel('Audio file').setInputFiles(wav());await page.getByRole('button',{name:'Import audio asset',exact:true}).click();await expectAudioImportComplete(page);
 await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Edit audio clips...',exact:true}).click();await page.getByRole('button',{name:'Add audio clip',exact:true}).click();await page.getByRole('button',{name:'Apply audio clips',exact:true}).click();await page.getByRole('button',{name:'Close dialog',exact:true}).click();const before=await recovery(page);
 await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Preview saved audio...',exact:true}).click();await expect(page.getByRole('button',{name:'Prepare audio',exact:true})).toBeDisabled();await page.getByLabel('Use project folder WAV files').check();await page.getByRole('button',{name:'Prepare audio',exact:true}).click();await expect(page.getByText(/Audio prepared. Playback starts/)).toBeVisible();await expect(page.getByText(/Peak 1.000/)).toBeVisible();await expect(page.getByRole('button',{name:'Stop audio',exact:true})).toBeDisabled();expect(await recovery(page)).toEqual(before);
 await page.getByLabel('Use project folder WAV files').uncheck();await expect(page.getByRole('button',{name:'Play audio',exact:true})).toBeDisabled();await expect(page.getByRole('button',{name:'Prepare audio',exact:true})).toBeDisabled();
 await page.getByLabel('Use project folder WAV files').check();await page.route('**/api/audio-assets',route=>route.fulfill({status:404,body:'missing'}));await page.getByRole('button',{name:'Prepare audio',exact:true}).click();await expect(page.getByRole('alert')).toContainText('missing');expect(await recovery(page)).toEqual(before);await page.unroute('**/api/audio-assets');await page.getByRole('button',{name:'Prepare audio',exact:true}).click();await expect(page.getByText(/Audio prepared. Playback starts/)).toBeVisible();
 await page.getByRole('button',{name:'Close dialog',exact:true}).click();await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Preview saved audio...',exact:true}).click();await expect(page.getByLabel('Use project folder WAV files')).not.toBeChecked();
});
