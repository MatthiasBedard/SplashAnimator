import { installMovieAudioClock } from '../test-movie-audio';
import { useSceneAudioWorkspace } from '../scene-audio-workspace';
import { openExportSettings, previousHtmlPlayer } from './export-settings';
import { readFile, writeFile } from 'node:fs/promises';
import { pcm16WavFixture } from '../wav-fixture';
import { openWebExport, readWebDownload } from './web-export-files';
import { generateMotionFrames } from '../../packages/animation/src/motion-frames';
import { test, expect, type Page } from '@playwright/test';
import { newProject, type Project } from '../../packages/document/src';
import { convertToSymbol, symbolInstance } from '../../packages/geometry/src/symbols';
import { exportHTML } from '../../packages/export-web/src';
import { buttonSoundFixture, movieButtonSoundFixture, openButtonSoundTools, verifyButtonSoundAuthoring, verifyMovieButtonSounds, verifyPublishedButtonSounds } from '../button-sound';
import { symbolAudioPlacementFixture, moveAndDuplicateSymbolAudio, expectSymbolAudioPlacement, previewSymbolAudioClip, overlappingSymbolAudioFixture, removeSymbolAudioClip, expectSymbolAudioRemoval, editOverlappingSymbolAudioClip, expectEditedSymbolAudioClip, symbolAudioMixFixture, soloSymbolAudioClip, expectSymbolAudioSolo, symbolAudioCutFixture, expectSymbolAudioCut, cutSymbolAudio, symbolLibraryDropFixture, librarySymbolPlaybackFixture, playSymbolAudioFromLibraryTimeline, playSharedSymbolAudio, verifySymbolLibraryDrop, symbolLibraryLayersFixture, placeLibrarySoundsOnSeparateSymbolLayers, expectLibrarySoundsOnSeparateSymbolLayers, librarySoundTestFixture, openSymbolLibrarySoundTest, placeLibrarySoundFromSymbolStageAndFrameMenu, importAudioIntoSymbol, symbolKeyframeSoundFixture, editSoundInSymbolKeyframe, authorSymbolClipEffects, expectedSymbolClipEffectsSample, symbolClipEffectsFixture, publishedMovieTimelineEventFixture, verifyPublishedMovieTimelineEvents, verifyLoopMovieClipLocalEvents, movieTimelineStartStopFixture, verifyMovieTimelineStartStop, authorMovieTimelineEvent, movieTimelineEventFixture, verifyMovieTimelineEvents, loopMovieClipFixture, verifyLoopMovieClipAudio, verifyLoopMovieClipEvents, verifyPublishedMovieLoop, verifyPublishedMovieOnePass, moveMovieSoundToGraphic, verifyPublishedMovieSoundtrack, sceneMovieLayerWaveformFixture, verifyNoPlacedSoundWaveforms, sceneMovieWaveformFixture, verifyMovieClipWaveform, graphicVideoAudioFixture, verifyMovieClipAudioPreview, sceneMovieSoundtrackFixture, nestedGraphicAudioFixture, verifyNestedSymbolAudio, sceneGraphicAudioFixture, sceneGraphicWaveformFixture, sceneLayerGraphicWaveformFixture, symbolWaveformFixture, verifyGraphicSoundtrackWav, verifyPublishedGraphicSoundtrack, verifySceneGraphicAudio, verifySceneGraphicWaveform, verifySceneLayerGraphicWaveform, verifySymbolWaveforms } from '../symbol-timeline-audio';

test.beforeEach(async ({ context }) => { await useSceneAudioWorkspace(context); });

test('routes Library Edit timeline to the shared symbol workspace and plays trimmed audio', async ({ page }) => {
  const { project, bytes } = librarySymbolPlaybackFixture();
  const folder = 'C:/SplashTests/DedicatedSymbolAudio.spl';
  await page.addInitScript(({ project, folder, bytes }) => {
    if (window !== window.top) return;
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder, manifest: null }));
    Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
      invoke: async (command: string, args?: unknown) => {
        if (command === 'project_audio_read') {
          if ((args as { owner: { project: string } }).owner.project !== folder) throw Error('Unexpected symbol sound owner.');
          return Uint8Array.from(bytes).buffer;
        }
        if (command === 'project_operation') return (args as { request: { op: string } }).request.op === 'select' ? folder : false;
        return null;
      },
    });
  }, { project, folder, bytes: [...bytes] });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await playSymbolAudioFromLibraryTimeline(page);
});

test('plays draft audio on the shared symbol timeline from its local frame', async ({ page }) => {
  const { project, bytes } = symbolLibraryDropFixture();
  const folder = 'C:/SplashTests/PlayingSymbolDraft.spl';
  await page.addInitScript(({ project, folder, bytes }) => {
    if (window !== window.top) return;
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder, manifest: null }));
    Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
      invoke: async (command: string, args?: unknown) => {
        if (command === 'project_audio_read') {
          if ((args as { owner: { project: string } }).owner.project !== folder) throw Error('Unexpected symbol sound owner.');
          return Uint8Array.from(bytes).buffer;
        }
        if (command === 'project_operation') return (args as { request: { op: string } }).request.op === 'select' ? folder : false;
        return null;
      },
    });
  }, { project, folder, bytes: [...bytes] });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await playSharedSymbolAudio(page);
});

test('shared symbol timeline accepts Library audio drops and shows the local waveform', async ({ page }, testInfo) => {
  const license = process.env.SPLASH_TEST_LICENSE;
  test.skip(!license, 'Requires the signed audio export fixture.');
  const { project, bytes } = symbolLibraryDropFixture();
  const folder = 'C:/SplashTests/SymbolLibraryDrop.spl';
  await page.addInitScript(({ project, folder, bytes, license }) => {
    if (window !== window.top) return;
    localStorage.setItem('splash-license-v1', license!);
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder, manifest: null }));
    Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
      invoke: async (command: string, args?: unknown) => {
        if (command === 'read_license') return license;
        if (command === 'project_audio_read') return Uint8Array.from(bytes).buffer;
        if (command === 'project_operation') return (args as { request: { op: string } }).request.op === 'select' ? folder : false;
        return null;
      },
    });
  }, { project, folder, bytes: [...bytes], license });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await verifySymbolLibraryDrop(page);
  const saved = await page.evaluate(() => (JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project));
  expect(saved.audioClips).toBeUndefined();
  expect(saved.symbols![0].timeline!.audioClips).toEqual([1, 2].map(startFrame => ({
    id: expect.any(String), assetId: 'beep', layerId: '@base', startFrame, offsetSamples: 0, gain: 1,
  })));
  expect(saved.assets).toEqual(project.assets);
  const settings = await openExportSettings(page);
  await settings.getByLabel('Export format', { exact: true }).selectOption('wav');
  await settings.getByRole('button', { name: 'Prepare WAV audio…', exact: true }).click();
  const preview = page.getByRole('dialog', { name: 'Preview audio', exact: true });
  await preview.getByLabel('Use project folder WAV files', { exact: true }).check();
  await preview.getByRole('button', { name: 'Prepare audio', exact: true }).click();
  const download = page.waitForEvent('download');
  await preview.getByRole('button', { name: 'Download prepared WAV', exact: true }).click();
  const file = testInfo.outputPath('symbol-drop-mix.wav');
  await (await download).saveAs(file);
  const wav = await readFile(file);
  expect([wav.readUInt32LE(24), wav.readUInt16LE(22), wav.length]).toEqual([8000, 1, 44 + 19200 * 2]);
  const expected = Buffer.alloc(19200 * 2);
  for (let frame = 400; frame < 1400; frame++)
    expected.writeInt16LE((Number(frame < 1000) + Number(frame >= 800)) * 4096, frame * 2);
  expect(wav.subarray(44)).toEqual(expected);
});

test('tests Library audio from a symbol without placing a clip', async ({ page }) => {
  const { project, bytes, path, samples } = librarySoundTestFixture();
  const folder = 'C:/SplashTests/SymbolLibrarySoundTest.spl';
  await page.addInitScript(({ project, folder, bytes, path }) => {
    if (window !== window.top) return;
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder, manifest: null }));
    const read = { mode: 'hold', requests: 0, release: undefined as (() => void) | undefined };
    Reflect.set(window, 'libraryAuditionRead', read);
    Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
      invoke: async (command: string, args?: unknown) => {
        if (command === 'project_operation') return (args as { request: { op: string } }).request.op === 'select' ? folder : false;
        if (command === 'project_audio_read') {
          const owner = (args as { owner: { project: string; path: string } }).owner;
          if (owner.project !== folder || owner.path !== path) throw Error('Wrong WAV owner');
          read.requests++;
          if (read.mode === 'hold') await new Promise<void>(resolve => { read.release = resolve; });
          if (read.mode === 'mismatch') {
            const partial = Uint8Array.from(bytes.slice(0, -2));
            const header = new DataView(partial.buffer);
            header.setUint32(4, partial.length - 8, true);
            header.setUint32(40, partial.length - 44, true);
            return partial.buffer;
          }
          return Uint8Array.from(bytes).buffer;
        }
        return null;
      },
    });
  }, { project, folder, bytes: [...bytes], path });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await page.getByRole('option', { name: 'Library item Beep', exact: true }).click();
  const sceneVolume = page.getByRole('slider', { name: 'Sound test volume', exact: true });
  await expect(sceneVolume).toBeInViewport({ ratio: 1 });
  await sceneVolume.fill('30');
  await expect(sceneVolume).toHaveAttribute('aria-valuetext', '30%');
  const { workspace, start, stop, volume, pause, resume, position, playback } = await openSymbolLibrarySoundTest(page);
  await expect(volume).toHaveValue('100');
  await volume.fill('40');
  expect(await playback.evaluate(({ contexts }) => contexts.length)).toBe(0);
  const playingBuffers = () => playback.evaluate(({ sources }) => sources.map(source => {
    const buffer = source.buffer!;
    return { rate: buffer.sampleRate, samples: Array.from(buffer.getChannelData(0)) };
  }));
  await start.click();
  await expect(stop).toBeEnabled();
  await expect(pause).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => typeof Reflect.get(window, 'libraryAuditionRead').release)).toBe('function');
  await stop.click();
  await page.evaluate(() => {
    const read = Reflect.get(window, 'libraryAuditionRead');
    read.mode = 'mismatch';
    read.release();
  });
  await expect.poll(() => playback.evaluate(({ contexts }) => contexts.map(context => context.state))).toEqual(['closed']);
  expect(await playingBuffers()).toEqual([]);

  await start.click();
  await expect(workspace.getByRole('alert')).toContainText('WAV metadata does not match Beep');
  await expect(start).toBeEnabled();
  expect(await playingBuffers()).toEqual([]);
  await page.evaluate(() => { Reflect.get(window, 'libraryAuditionRead').mode = 'ok'; });
  await start.click();
  await expect.poll(async () => (await playingBuffers()).length).toBe(1);
  expect(await playingBuffers()).toEqual([{ rate: 8000, samples: samples.map(sample => sample / 32768) }]);
  expect(await playback.evaluate(({ contexts, sources, gains, routes }) => ({
    level: gains[0]?.gain.value,
    routed: routes.some(({ from, to }) => from === sources[0] && to === gains[0]) &&
      routes.some(({ from, to }) => from === gains[0] && to === contexts.at(-1)?.destination),
  }))).toEqual({ level: expect.closeTo(0.4, 5), routed: true });
  await pause.press('Enter', { timeout: 3000 });
  await expect(resume).toBeFocused();
  const clock = () => playback.evaluate(({ contexts }) => {
    const context = contexts.at(-1)!;
    return { state: context.state, time: context.currentTime };
  });
  const paused = await clock();
  expect(paused.state).toBe('suspended');
  await volume.press('Home');
  await expect(volume).toHaveAttribute('aria-valuetext', '0%');
  await volume.press('End');
  await expect(volume).toHaveAttribute('aria-valuetext', '100%');
  expect(await playback.evaluate(({ sources, targets }) => ({ sources: sources.length, targets })))
    .toEqual({ sources: 1, targets: [0, 1] });
  expect(await clock()).toEqual(paused);
  await position.fill('0.5', { timeout: 3000 });
  await expect(position).toHaveAttribute('aria-valuetext', '0.500 seconds');
  expect(await clock()).toEqual(paused);
  expect(await playback.evaluate(({ sources, offsets }) => ({
    sameBuffer: sources[0].buffer === sources[1].buffer, offsets,
  }))).toEqual({ sameBuffer: true, offsets: [0, 0.5] });
  await resume.press('Enter');
  await expect(pause).toBeFocused();
  await expect.poll(async () => (await clock()).time).toBeGreaterThan(paused.time);
  await expect.poll(async () => Number(await position.inputValue())).toBeGreaterThan(0.5);
  expect(await playingBuffers()).toHaveLength(2);
  await position.fill('0.25');
  expect(await playback.evaluate(({ offsets }) => offsets)).toEqual([0, 0.5, 0.25]);
  await pause.press('Enter');
  await expect(resume).toBeEnabled();
  const releaseResume = await playback.evaluateHandle(({ contexts }) => {
    const context = contexts.at(-1)!;
    const next = context.resume.bind(context);
    let release: (() => void) | undefined;
    context.resume = () => new Promise<void>((resolve, reject) => {
      release = () => { void next().then(resolve, reject); };
    });
    return () => release?.();
  });
  await resume.press('Enter');
  await expect(resume).toHaveAttribute('aria-disabled', 'true');
  await workspace.getByRole('option', { name: 'Library item Sound button', exact: true }).click();
  await expect.poll(() => playback.evaluate(({ contexts }) => contexts.map(context => context.state)))
    .toEqual(['closed', 'closed', 'closed']);
  await releaseResume.evaluate(release => release());
  expect(await playingBuffers()).toHaveLength(3);
  await expect(workspace.getByRole('img', { name: 'Symbol timeline layer audio waveforms', exact: true })).toHaveCount(0);
  await workspace.getByRole('option', { name: 'Library item Beep', exact: true }).click();
  const advanced = workspace.getByRole('button', { name: 'Preview library audio…', exact: true });
  await advanced.click();
  const dialog = page.getByRole('dialog', { name: 'Preview audio', exact: true });
  await expect(dialog.getByLabel('Use project folder WAV files', { exact: true })).toBeChecked();
  await dialog.getByRole('button', { name: 'Prepare audio', exact: true }).click();
  await expect(dialog.getByText(/1 channels · 8000 Hz · 8800 samples/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await expect(advanced).toBeFocused();
  await page.getByRole('button', { name: 'Save and return to scene', exact: true }).click();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project)).toEqual(project);
});

test('places Library sounds from the symbol stage and frame menu', async ({ page }, testInfo) => {
  const license = process.env.SPLASH_TEST_LICENSE;
  test.skip(!license, 'Requires the signed audio export fixture.');
  const { project, bytes } = symbolLibraryDropFixture();
  const folder = 'C:/SplashTests/SymbolStageLibraryAudio.spl';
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
  }, { project, folder, bytes: [...bytes], license });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await placeLibrarySoundFromSymbolStageAndFrameMenu(page);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  expect(saved.assets).toEqual(project.assets);
  expect(saved.audioClips).toBeUndefined();
  expect(saved.symbols![0].shapes).toEqual(project.symbols![0].shapes);
  expect(saved.symbols![0].timeline!.keys).toEqual(project.symbols![0].timeline!.keys);
  expect(saved.symbols![0].timeline!.audioClips).toEqual([0, 2].map(startFrame => ({
    id: expect.any(String), assetId: 'beep', layerId: '@base', startFrame, offsetSamples: 0, gain: 1,
  })));
  const settings = await openExportSettings(page);
  await settings.getByLabel('Export format', { exact: true }).selectOption('wav');
  await settings.getByRole('button', { name: 'Prepare WAV audio…', exact: true }).click();
  const preview = page.getByRole('dialog', { name: 'Preview audio', exact: true });
  await preview.getByLabel('Use project folder WAV files', { exact: true }).check();
  await preview.getByRole('button', { name: 'Prepare audio', exact: true }).click();
  await expect(preview.getByText(/Audio prepared. Playback starts/)).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent('download'),
    preview.getByRole('button', { name: 'Download prepared WAV', exact: true }).click()]);
  const output = testInfo.outputPath('symbol-library-stage.wav');
  await download.saveAs(output);
  const wav = await readFile(output);
  expect([wav.readUInt32LE(24), wav.readUInt16LE(22), wav.length]).toEqual([8000, 1, 44 + 19200 * 2]);
  const expected = Buffer.alloc(19200 * 2);
  for (const start of [0, 800])
    for (let sample = start; sample < start + 600; sample++) expected.writeInt16LE(4096, sample * 2);
  expect(wav.subarray(44)).toEqual(expected);
});

test('places selected Library sounds on separate symbol layers', async ({ page }, testInfo) => {
  const license = process.env.SPLASH_TEST_LICENSE;
  test.skip(!license, 'Requires the signed audio export fixture.');
  const { project, path, bytes, secondPath, secondBytes } = symbolLibraryLayersFixture();
  const folder = 'C:/SplashTests/SymbolLibraryLayers.spl';
  const sources = [[path, [...bytes]], [secondPath, [...secondBytes]]] as const;
  await page.addInitScript(({ project, folder, sources, license }) => {
    if (window !== window.top) return;
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder, manifest: null }));
    const audio = new Map(sources);
    Reflect.set(window, 'symbolAudioWrites', 0);
    Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
      invoke: async (command: string, args?: unknown) => {
        if (command === 'read_license') return license;
        if (command === 'project_operation') return (args as { request: { op: string } }).request.op === 'select' ? folder : false;
        if (command === 'project_audio_read') {
          const { owner } = args as { owner: { path: string; project: string } };
          if (owner.project !== folder) throw Error('Unexpected audio source folder.');
          return Uint8Array.from(audio.get(owner.path)!).buffer;
        }
        if (command === 'project_audio_write') {
          Reflect.set(window, 'symbolAudioWrites', Reflect.get(window, 'symbolAudioWrites') + 1);
          throw Error('Unexpected audio write.');
        }
        return null;
      },
    });
  }, { project, folder, sources, license });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await placeLibrarySoundsOnSeparateSymbolLayers(page);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  expectLibrarySoundsOnSeparateSymbolLayers(saved, project);
  expect(await page.evaluate(() => Reflect.get(window, 'symbolAudioWrites'))).toBe(0);
  const settings = await openExportSettings(page);
  await settings.getByLabel('Export format', { exact: true }).selectOption('wav');
  await settings.getByRole('button', { name: 'Prepare WAV audio…', exact: true }).click();
  const preview = page.getByRole('dialog', { name: 'Preview audio', exact: true });
  await preview.getByLabel('Use project folder WAV files', { exact: true }).check();
  await preview.getByRole('button', { name: 'Prepare audio', exact: true }).click();
  await expect(preview.getByText(/Audio prepared. Playback starts/)).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent('download'),
    preview.getByRole('button', { name: 'Download prepared WAV', exact: true }).click()]);
  const output = testInfo.outputPath('library-symbol-layer-mix.wav');
  await download.saveAs(output);
  const wav = await readFile(output);
  expect([wav.readUInt32LE(24), wav.readUInt16LE(22), wav.length]).toEqual([8000, 1, 44 + 19200 * 2]);
  const expected = Buffer.alloc(19200 * 2);
  for (let sample = 400; sample < 1000; sample++) expected.writeInt16LE(12288, sample * 2);
  expect(wav.subarray(44)).toEqual(expected);
});

for (const [batch, separateLayers] of [[false, false], [true, false], [true, true]] as const) test(separateLayers
  ? 'imports external audio onto separate symbol layers'
  : `imports ${batch ? 'a batch of external WAVs' : 'an external WAV'} directly at a symbol frame`, async ({ page }, testInfo) => {
  const license = process.env.SPLASH_TEST_LICENSE;
  test.skip(!license, 'Requires the signed audio import and export fixture.');
  const { project, bytes } = symbolLibraryDropFixture();
  const folder = 'C:/SplashTests/SymbolExternalAudio.spl';
  await page.addInitScript(({ project, folder, license }) => {
    if (window !== window.top) return;
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder, manifest: null }));
    const writes = new Map<string, Uint8Array>();
    Reflect.set(window, 'symbolAudioWrites', writes);
    Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
      invoke: async (command: string, args?: unknown) => {
        if (command === 'read_license') return license;
        if (command === 'project_operation') return (args as { request: { op: string } }).request.op === 'select' ? folder : false;
        if (command === 'project_audio_write') {
          const payload = args as ArrayBuffer;
          const length = new DataView(payload).getUint32(0, true);
          const owner = JSON.parse(new TextDecoder().decode(new Uint8Array(payload, 4, length)));
          if (owner.project !== folder || writes.has(owner.path)) throw Error('Unexpected audio write ownership.');
          writes.set(owner.path, new Uint8Array(payload.slice(4 + length)));
        }
        if (command === 'project_audio_read') {
          const { owner } = args as { owner: { path: string; project: string } };
          if (owner.project !== folder) throw Error('Unexpected waveform source folder.');
          return writes.get(owner.path)?.buffer ?? null;
        }
        return null;
      },
    });
  }, { project, folder, license });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const harmony = batch ? pcm16WavFixture([Array(600).fill(8192)]) : undefined;
  await importAudioIntoSymbol(page, bytes, 'drop', harmony, separateLayers);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  const assets = saved.assets.slice(1), names = ['External tone.wav', ...(harmony ? ['External harmony.wav'] : [])];
  const sources = [bytes, ...(harmony ? [harmony] : [])];
  expect(saved.audioClips).toBeUndefined();
  expect(assets.map(asset => asset.audio)).toEqual(names.map(name => expect.objectContaining({ name, sampleRate: 8000, frames: 600 })));
  for (const asset of assets) expect(saved.libraryLinks).toContainEqual(expect.objectContaining({ kind: 'audio', id: asset.id }));
  const savedTimeline = saved.symbols![0].timeline!, originalTimeline = project.symbols![0].timeline!;
  expect(savedTimeline.layers!.slice(0, originalTimeline.layers!.length)).toEqual(originalTimeline.layers);
  const newLayers = savedTimeline.layers!.slice(originalTimeline.layers!.length).reverse();
  expect(newLayers.map(layer => layer.name)).toEqual(names.slice(separateLayers ? 0 : 1));
  expect(savedTimeline.audioClips).toEqual(assets.map((asset, i) => ({
    id: expect.any(String), assetId: asset.id, layerId: newLayers[separateLayers ? i : i - 1]?.id ?? '@base', startFrame: 1, offsetSamples: 0, gain: 1,
  })));
  expect(await page.evaluate(() => [...(Reflect.get(window, 'symbolAudioWrites') as Map<string, Uint8Array>)]
    .map(([path, payload]) => [path, [...payload]]))).toEqual(assets.map((asset, index) => [asset.path, [...sources[index]]]));
  const sceneTimeline = page.getByLabel('Timeline frames', { exact: true });
  await sceneTimeline.press('Control+z');
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project))
    .toEqual(project);
  await sceneTimeline.press('Control+Shift+z');
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project))
    .toEqual(saved);
  const settings = await openExportSettings(page);
  await settings.getByLabel('Export format', { exact: true }).selectOption('wav');
  await settings.getByRole('button', { name: 'Prepare WAV audio…', exact: true }).click();
  const preview = page.getByRole('dialog', { name: 'Preview audio', exact: true });
  await preview.getByLabel('Use project folder WAV files', { exact: true }).check();
  await preview.getByRole('button', { name: 'Prepare audio', exact: true }).click();
  await expect(preview.getByText(/Audio prepared. Playback starts/)).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent('download'),
    preview.getByRole('button', { name: 'Download prepared WAV', exact: true }).click()]);
  const output = testInfo.outputPath('imported-symbol-sound.wav');
  await download.saveAs(output);
  const wav = await readFile(output);
  expect([wav.readUInt32LE(24), wav.readUInt16LE(22), wav.length]).toEqual([8000, 1, 44 + 19200 * 2]);
  const expected = Buffer.alloc(19200 * 2);
  for (let sample = 400; sample < 1000; sample++) expected.writeInt16LE(batch ? 12288 : 4096, sample * 2);
  expect(wav.subarray(44)).toEqual(expected);
});

test('edits and auditions sound in symbol Keyframe Properties', async ({ page }, testInfo) => {
  const license = process.env.SPLASH_TEST_LICENSE;
  test.skip(!license, 'Requires the signed audio export fixture.');
  const { project, bytes } = symbolKeyframeSoundFixture();
  const folder = 'C:/SplashTests/SymbolKeyframeSound.spl';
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
  }, { project, folder, bytes: [...bytes], license });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await editSoundInSymbolKeyframe(page, async dialog => {
    const [download] = await Promise.all([page.waitForEvent('download'),
      dialog.getByRole('button', { name: 'Download prepared WAV', exact: true }).click()]);
    const output = testInfo.outputPath('symbol-keyframe-sound.wav');
    await download.saveAs(output);
    const wav = await readFile(output);
    expect([wav.readUInt32LE(24), wav.readUInt16LE(22), wav.length]).toEqual([48000, 1, 44 + 4800 * 2]);
    const pcm = Array.from({ length: 4800 }, (_, sample) => wav.readInt16LE(44 + sample * 2));
    expect(pcm).toEqual(Array.from({ length: 4800 }, (_, sample) => sample < 3000 ? 2048 : 0));
  });
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  expect(saved.audioClips).toBeUndefined();
  expect(saved.assets).toEqual(project.assets);
  expect(saved.symbols![0].timeline!.audioClips).toEqual([{
    id: expect.any(String), assetId: 'beep', layerId: '@base', startFrame: 0, offsetSamples: 0,
    gain: .5, endSamples: 3000, startMode: 'if-idle', playbackFrames: 1,
  }]);
});

for (const edit of ['split', 'start', 'end', 'mix', 'placement', 'preview', 'remove', 'effects', 'window', 'stream'] as const) test(edit === 'stream'
  ? 'splits Stream audio from the symbol waveform without changing the soundtrack'
  : edit === 'window'
  ? 'splits inside a symbol audio repeat and overlapping fades with the exact soundtrack'
  : edit === 'effects'
  ? 'edits an overlapping audio clip directly from a symbol timeline'
  : edit === 'remove'
  ? 'removes an overlapping audio clip from a symbol timeline'
  : edit === 'preview'
  ? 'previews a symbol timeline audio clip in isolation'
  : edit === 'placement'
  ? 'moves and duplicates an audio clip on a symbol timeline'
  : edit === 'mix' ? 'mutes and solos clips directly on a symbol timeline'
  : edit === 'split' ? 'splits audio on a symbol timeline and keeps the exported soundtrack intact'
  : `trims the ${edit} of a symbol audio clip without changing its retained samples`, async ({ page }, testInfo) => {
  const license = process.env.SPLASH_TEST_LICENSE;
  test.skip(!license, 'Requires the signed audio export fixture.');
  const { project, bytes } = edit === 'placement' ? symbolAudioPlacementFixture()
    : edit === 'remove' || edit === 'effects' ? overlappingSymbolAudioFixture()
    : edit === 'mix' || edit === 'preview' ? symbolAudioMixFixture() : symbolAudioCutFixture(undefined, edit);
  const folder = 'C:/SplashTests/SymbolAudioEdit.spl';
  await page.addInitScript(({ project, license, folder, bytes }) => {
    if (window !== window.top) return;
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder, manifest: null }));
    Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
      invoke: async (command: string, args?: unknown) => {
        if (command === 'read_license') return license;
        if (command === 'project_operation') return (args as {request:{op:string}}).request.op === 'select' ? folder : false;
        if (command === 'project_audio_read') return Uint8Array.from(bytes).buffer;
        if (command === 'project_audio_write') throw Error('Editing must reuse the existing WAV.');
        return null;
      },
    });
  }, { project, license, folder, bytes: [...bytes] });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  if (edit === 'preview') {
    await previewSymbolAudioClip(page, bytes);
    return;
  }
  async function savePreparedWav(name: string) {
    await page.getByRole('button', { name: 'Control', exact: true }).click();
    await page.getByRole('button', { name: 'Preview saved audio...', exact: true }).click();
    await page.getByLabel('Use project folder WAV files').check();
    await page.getByRole('button', { name: 'Prepare audio', exact: true }).click();
    await expect(page.getByText(/Audio prepared. Playback starts/)).toBeVisible();
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download prepared WAV', exact: true }).click();
    const file = testInfo.outputPath(name);
    await (await download).saveAs(file);
    await page.getByRole('dialog').getByRole('button', { name: 'Close dialog', exact: true }).click();
    return readFile(file);
  }
  const before = await savePreparedWav('before-symbol-cut.wav');
  expect(before.readUInt32LE(24)).toBe(48000);
  expect(before.readUInt32LE(40)).toBe(12 * 2400 * 2);
  expect(before.subarray(44).some(byte => byte !== 0)).toBe(true);
  if (edit === 'placement') await moveAndDuplicateSymbolAudio(page);
  else if (edit === 'remove') await removeSymbolAudioClip(page);
  else if (edit === 'effects') await editOverlappingSymbolAudioClip(page);
  else if (edit === 'mix') await soloSymbolAudioClip(page);
  else await cutSymbolAudio(page, edit);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  const expected = Buffer.from(before);
  if (edit === 'placement') {
    expectSymbolAudioPlacement(saved, project);
    before.copy(expected, 44 + 6 * 2400 * 2, 44 + 2400 * 2, 44 + 5 * 2400 * 2);
  } else if (edit === 'remove') {
    expectSymbolAudioRemoval(saved, project);
    const source = Buffer.from(bytes);
    for (let sample = 2400; sample < 12000; sample++) {
      const index = 44 + sample * 2;
      expected.writeInt16LE(before.readInt16LE(index) - source.readInt16LE(index) * .5, index);
    }
  } else if (edit === 'effects') {
    expectEditedSymbolAudioClip(saved, project);
    const source = Buffer.from(bytes);
    const original = Buffer.from(before);
    original.fill(0, 44);
    expected.fill(0, 44);
    for (let sample = 2400; sample < 14400; sample++) {
      const index = 44 + sample * 2;
      const main = sample < 12000 ? source.readInt16LE(index) * .75 : 0;
      const overlap = sample >= 4800 ? source.readInt16LE(index - 2400 * 2) : 0;
      original.writeInt16LE(main + overlap * .125, index);
      expected.writeInt16LE(main + overlap * .25, index);
    }
    expect(before).toEqual(original);
  } else if (edit === 'mix') {
    expectSymbolAudioSolo(saved, project);
    const source = Buffer.from(bytes);
    const original = Buffer.from(before);
    original.fill(0, 44);
    expected.fill(0, 44);
    for (let sample = 2400; sample < 12000; sample++) {
      const index = 44 + sample * 2;
      original.writeInt16LE(source.readInt16LE(index) * .75, index);
      expected.writeInt16LE(source.readInt16LE(index) * .5, index);
    }
    expect(before).toEqual(original);
  } else {
    expectSymbolAudioCut(saved, project, edit);
    const boundary = 44 + 3 * 2400 * 2;
    if (edit === 'start') expected.fill(0, 44, boundary);
    if (edit === 'end') expected.fill(0, boundary);
    if (edit === 'stream') expect(expected.subarray(44 + 7 * 2400 * 2).every(byte => byte === 0)).toBe(true);
  }
  expect(expected.subarray(44).some(byte => byte !== 0)).toBe(true);
  expect(await savePreparedWav('after-symbol-cut.wav')).toEqual(expected);
});

test('symbol clip editor applies independent stereo curves with trims, fades, repeats and balance', async ({ page }, testInfo) => {
  const license = process.env.SPLASH_TEST_LICENSE;
  test.skip(!license, 'Requires the signed audio export fixture.');
  const { project, path, bytes } = symbolClipEffectsFixture();
  await page.addInitScript(({ project, license }) => {
    localStorage.setItem('splash-license-v1', license!);
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
  }, { project, license });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const read = () => page.evaluate(() => (JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project));
  await authorSymbolClipEffects(page, async editor => {
    await editor.getByLabel(`WAV for ${path}`, { exact: true }).setInputFiles({
      name: 'beep.wav', mimeType: 'audio/wav', buffer: Buffer.from(bytes),
    });
    await editor.getByRole('button', { name: 'Prepare audio', exact: true }).click();
    const download = page.waitForEvent('download');
    await editor.getByRole('button', { name: 'Download prepared WAV', exact: true }).click();
    const file = testInfo.outputPath('edited-symbol.wav');
    await (await download).saveAs(file);
    const wav = await readFile(file);
    expect([wav.readUInt16LE(22), wav.readUInt32LE(24), wav.readUInt16LE(34), wav.length])
      .toEqual([2, 48000, 16, 44 + 9600 * 4]);
    let maxError = 0;
    for (let i = 0; i < 9600; i++) {
      const [left, right] = expectedSymbolClipEffectsSample(i);
      const phase = ((i - 2400 + 4800) % 4800) / 4799;
      maxError = Math.max(maxError,
        Math.abs(wav.readInt16LE(44 + i * 4) - Math.round(left * phase)),
        Math.abs(wav.readInt16LE(46 + i * 4) - Math.round(right * (1 - phase))));
    }
    expect(maxError).toBeLessThanOrEqual(1);
    expect(await read()).toEqual(project);
  }, true);
  const saved = await read();
  expect(saved.symbols![0].timeline!.audioClips).toEqual([
    { ...project.symbols![0].timeline!.audioClips![0], offsetSamples: 4800, endSamples: 9600,
      repeatCount: 2, fadeInSamples: 3, balance: .5,
      leftVolumeEnvelope: [{ sample: 0, gain: 0 }, { sample: 2399, gain: 2399 / 4799 }, { sample: 4799, gain: 1 }],
      rightVolumeEnvelope: [{ sample: 0, gain: 1 }, { sample: 2399, gain: ((1 - 2399 / 4799) * 100) / 100 }, { sample: 4799, gain: 0 }] },
    project.symbols![0].timeline!.audioClips![1],
  ]);
  expect(saved.audioClips).toBeUndefined();
});

test('Movie Clip sounds stay off parent timeline rows and the scene waveform', async ({ page }) => {
  const { project } = sceneMovieLayerWaveformFixture();
  const folder = 'C:/SplashTests/MovieLayerWaveform.spl';
  await page.addInitScript(({ project, folder }) => {
    if (window !== window.top) return;
    Reflect.set(window, 'waveformAudioReads', 0);
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder, manifest: null }));
    Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
      invoke: async (command: string, args?: unknown) => {
        if (command === 'project_audio_read') {
          Reflect.set(window, 'waveformAudioReads', Number(Reflect.get(window, 'waveformAudioReads')) + 1);
          throw Error('Parent waveform attempted to load child audio.');
        }
        if (command === 'project_operation') return (args as { request: { op: string } }).request.op === 'select' ? folder : false;
        return null;
      },
    });
  }, { project, folder });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await verifyNoPlacedSoundWaveforms(page);
  expect(await page.evaluate(() => Reflect.get(window, 'waveformAudioReads'))).toBe(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project)).toEqual(project);
});

test('scene seeking auditions Movie Clip sounds without drawing them', async ({ page }) => {
  const { project, bytes, distantPath } = sceneMovieWaveformFixture();
  const folder = 'C:/SplashTests/MovieWaveform.spl';
  await page.addInitScript(({ project, folder, bytes, distantPath }) => {
    if (window !== window.top) return;
    Reflect.set(window, 'distantMovieAudioMissing', true);
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder, manifest: null }));
    Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
      invoke: async (command: string, args?: unknown) => {
        if (command === 'project_audio_read') {
          if ((args as {owner:{path:string}}).owner.path === distantPath && Reflect.get(window, 'distantMovieAudioMissing'))
            throw Error('Distant Movie Clip audio unavailable.');
          return Uint8Array.from(bytes).buffer;
        }
        if (command === 'project_operation') return (args as { request: { op: string } }).request.op === 'select' ? folder : false;
        return null;
      },
    });
  }, { project, folder, distantPath, bytes: [...bytes] });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await verifyMovieClipWaveform(page);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project)).toEqual(project);
});

for (const mode of ['loop', 'movie', 'open symbol'] as const) {
  test(`ordinary timeline Play lets a ${mode} symbol Event play past its frame`, async ({ page }) => {
    const { project, bytes } = movieTimelineEventFixture();
    const layer = project.layers[0], placed = layer.keys[0].shapes[0];
    placed.symbolPlayback = { mode: mode === 'loop' ? 'loop' : 'movie', firstFrame: 0 };
    project.layers = [layer];
    layer.keys = [{ frame: 0, shapes: [placed] }, { frame: 1, shapes: [] }];
    const folder = 'C:/SplashTests/MovieTimelineEvents.spl';
    await page.addInitScript(({ project, folder, bytes }) => {
      if (window !== window.top) return;
      localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder, manifest: null }));
      Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
        invoke: async (command: string, args?: unknown) => {
          if (command === 'project_audio_read') return Uint8Array.from(bytes).buffer;
          if (command === 'project_operation') return (args as { request: { op: string } }).request.op === 'select' ? folder : false;
          return null;
        },
      });
    }, { project, folder, bytes: [...bytes] });
    await page.goto('/');
    await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
    if (mode === 'open symbol') {
      await page.getByRole('option', { name: `Library item ${project.symbols![0].name}`, exact: true }).click({button:'right'});
      await page.getByRole('menuitem', { name: 'Edit timeline', exact: true }).click();
      await expect(page.getByRole('main', { name: 'Symbol editing workspace', exact: true })).toBeVisible();
    }
    const clock = await installMovieAudioClock(page, 48000);
    await page.getByRole('button', { name: 'Play animation', exact: true }).click();
    await expect.poll(async () => (await clock()).records.some(r => r.samples.length === 9600)).toBe(true);
    await page.evaluate(time => { Reflect.get(window, 'movieAudioClock').time = time; }, 1.5 / project.fps);
    await expect(page.getByRole('region', { name: 'Timeline', exact: true }).getByText('Frame 2', { exact: false }).first()).toBeVisible();
    const event = (await clock()).records.find(r => r.samples.length === 9600)!;
    expect(event.samples.some(sample => sample !== 0)).toBe(true);
    expect(event.when).toBe(0);
    expect(event.stopped).toBe(false);
    expect(event.scheduledStop ?? Infinity).toBeGreaterThanOrEqual(9600 / 48000);
  });
}

test('Test Movie schedules Event cues authored in a Movie Clip independently of its picture', async ({ page }) => {
  const { project, bytes } = movieTimelineEventFixture();
  const folder = 'C:/SplashTests/MovieTimelineEvents.spl';
  await page.addInitScript(({ project, folder, bytes }) => {
    if (window !== window.top) return;
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder, manifest: null }));
    Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
      invoke: async (command: string, args?: unknown) => {
        if (command === 'project_audio_read') return Uint8Array.from(bytes).buffer;
        if (command === 'project_operation') return (args as { request: { op: string } }).request.op === 'select' ? folder : false;
        return null;
      },
    });
  }, { project, folder, bytes: [...bytes] });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await verifyMovieTimelineEvents(page);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project)).toEqual(project);
});

test('Test Movie loops Movie Clip Event cues on the independent instance clock', async ({ page }) => {
  const { project, bytes } = movieTimelineEventFixture();
  const folder = 'C:/SplashTests/LoopMovieLocalEvents.spl';
  await page.addInitScript(({ project, folder, bytes }) => {
    if (window !== window.top) return;
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder, manifest: null }));
    Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
      invoke: async (command: string, args?: unknown) => {
        if (command === 'project_audio_read') return Uint8Array.from(bytes).buffer;
        if (command === 'project_operation') return (args as { request: { op: string } }).request.op === 'select' ? folder : false;
        return null;
      },
    });
  }, { project, folder, bytes: [...bytes] });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await verifyLoopMovieClipLocalEvents(page);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project)).toEqual(project);
});

test('Movie Clip timeline arbitrates Start and Stop playback after Pause', async ({ page }) => {
  const { project, bytes } = movieTimelineStartStopFixture();
  const folder = 'C:/SplashTests/MovieTimelineStartStop.spl';
  await page.addInitScript(({ project, folder, bytes }) => {
    if (window !== window.top) return;
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder, manifest: null }));
    Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
      invoke: async (command: string, args?: unknown) => {
        if (command === 'project_audio_read') return Uint8Array.from(bytes).buffer;
        if (command === 'project_operation') return (args as { request: { op: string } }).request.op === 'select' ? folder : false;
        return null;
      },
    });
  }, { project, folder, bytes: [...bytes] });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const read = () => page.evaluate(() => (JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project).symbols![0].timeline!.audioClips);
  const clips = await read();
  expect(clips?.map(clip => [clip.startMode, clip.playbackFrames])).toEqual([['event', 2], ['if-idle', 1]]);
  await verifyMovieTimelineStartStop(page);
  expect(await read()).toEqual(clips);
});

test('Movie Clip timeline authors Event sync with local Undo and Redo', async ({ page }) => {
  const { project } = movieTimelineEventFixture(undefined, false);
  await page.addInitScript(project => {
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
  }, project);
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await authorMovieTimelineEvent(page);
  const saved = await page.evaluate(() => (JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project).symbols![0].timeline!.audioClips);
  expect(saved).toEqual([{ ...project.symbols![0].timeline!.audioClips![0], startMode: 'event' }]);
});

for (const independent of [false, true]) test(independent
  ? 'Test Movie continuously loops Movie Clip audio with independent Event and Start'
  : 'Test Movie continuously loops Movie Clip audio across scene wraps', async ({ page }) => {
  const { project, bytes, samples } = loopMovieClipFixture(undefined, independent);
  const folder = 'C:/SplashTests/LoopMovieSoundtrack.spl';
  await page.addInitScript(({ project, folder, bytes }) => {
    if (window !== window.top) return;
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder, manifest: null }));
    Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
      invoke: async (command: string, args?: unknown) => {
        if (command === 'project_audio_read') return Uint8Array.from(bytes).buffer;
        if (command === 'project_operation') return (args as { request: { op: string } }).request.op === 'select' ? folder : false;
        return null;
      },
    });
  }, { project, folder, bytes: [...bytes] });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  if (independent) await verifyLoopMovieClipEvents(page, samples);
  else await verifyLoopMovieClipAudio(page, samples);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project)).toEqual(project);
});

for (const routing of ['direct', 'Graphic inside Movie Clip']) test(
  routing === 'direct' ? 'Test Movie plays one pass with Movie Clip sound synchronized to the visible poses'
    : 'Test Movie plays one synchronized pass with Graphic inside Movie Clip sound', async ({ page }) => {
  const { project, bytes, mix } = graphicVideoAudioFixture('Test Movie soundtrack', 'movie');
  if (routing !== 'direct') moveMovieSoundToGraphic(project);
  const folder = 'C:/SplashTests/TestMovieSoundtrack.spl';
  await page.addInitScript(({ project, folder, bytes }) => {
    if (window !== window.top) return;
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder, manifest: null }));
    Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
      invoke: async (command: string, args?: unknown) => {
        if (command === 'project_audio_read') return Uint8Array.from(bytes).buffer;
        if (command === 'project_operation') return (args as { request: { op: string } }).request.op === 'select' ? folder : false;
        return null;
      },
    });
  }, { project, folder, bytes: [...bytes] });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await verifyMovieClipAudioPreview(page, mix, routing !== 'direct' ? project.layers[0].id : undefined);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project)).toEqual(project);
});

for (const routing of ['Movie Clip', 'Graphic inside Movie Clip']) test(
  `WAV soundtrack follows ${routing} clocks through key changes and reentry`, async ({ page }, testInfo) => {
  const license = process.env.SPLASH_TEST_LICENSE;
  test.skip(!license, 'Requires a signed export fixture.');
  const { project, path, bytes, mix } = sceneMovieSoundtrackFixture('Movie soundtrack');
  if (routing !== 'Movie Clip') moveMovieSoundToGraphic(project);
  await page.addInitScript(({ project, license }) => {
    if (window !== window.top) return;
    localStorage.setItem('splash-license-v1', license!);
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
  }, { project, license });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const settings = await openExportSettings(page);
  await settings.getByLabel('Export format', { exact: true }).selectOption('wav');
  const launch = settings.getByRole('button', { name: 'Prepare WAV audio…', exact: true });
  await expect(launch).toBeEnabled({ timeout: 4500 });
  await launch.click();
  const preview = page.getByRole('dialog', { name: 'Preview audio', exact: true });
  await preview.getByLabel(`WAV for ${path}`, { exact: true }).setInputFiles({
    name: 'beep.wav', mimeType: 'audio/wav', buffer: Buffer.from(bytes),
  });
  await preview.getByLabel('Audio range first frame').fill('4');
  await preview.getByLabel('Audio range last frame').fill('11');
  await preview.getByRole('button', { name: 'Prepare audio', exact: true }).click();
  await expect(preview.getByText(/Audio prepared. Playback starts/)).toBeVisible();
  const pending = page.waitForEvent('download');
  await preview.getByRole('button', { name: 'Download prepared WAV', exact: true }).click();
  const file = testInfo.outputPath('movie-soundtrack-selected.wav');
  await (await pending).saveAs(file);
  verifyGraphicSoundtrackWav(await readFile(file), mix.slice(3 * 2400, 11 * 2400));
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project)).toEqual(project);
});

test('nested graphic audio plays and exports while its waveform stays on its own timeline', async ({ page }, testInfo) => {
  const license = process.env.SPLASH_TEST_LICENSE;
  const { project, path, bytes, mix } = nestedGraphicAudioFixture();
  const folder = 'C:/SplashTests/NestedGraphicAudio.spl';
  await page.addInitScript(({ project, folder, bytes, license }) => {
    if (window !== window.top) return;
    const forExport = sessionStorage.getItem('nested-graphic-export') === 'true';
    if (license) localStorage.setItem('splash-license-v1', license);
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: forExport ? null : folder, manifest: null }));
    if (forExport) return;
    Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
      invoke: async (command: string, args?: unknown) => {
        if (command === 'project_audio_read') return Uint8Array.from(bytes).buffer;
        if (command === 'project_operation') return (args as { request: { op: string } }).request.op === 'select' ? folder : false;
        return null;
      },
    });
  }, { project, folder, bytes: [...bytes], license });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await verifyNoPlacedSoundWaveforms(page);
  await verifySceneGraphicAudio(page, mix, 48000);
  if (!license) return;

  await page.evaluate(() => sessionStorage.setItem('nested-graphic-export', 'true'));
  await page.reload();
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const settings = await openExportSettings(page);
  await settings.getByLabel('Export format', { exact: true }).selectOption('wav');
  await settings.getByRole('button', { name: 'Prepare WAV audio…', exact: true }).click();
  const preview = page.getByRole('dialog', { name: 'Preview audio', exact: true });
  await preview.getByLabel(`WAV for ${path}`, { exact: true }).setInputFiles({
    name: 'beep.wav', mimeType: 'audio/wav', buffer: Buffer.from(bytes),
  });
  await preview.getByRole('button', { name: 'Prepare audio', exact: true }).click();
  await expect(preview.getByText(/Audio prepared. Playback starts/)).toBeVisible();
  const pending = page.waitForEvent('download');
  await preview.getByRole('button', { name: 'Download prepared WAV', exact: true }).click();
  const file = testInfo.outputPath('nested-graphic.wav');
  await (await pending).saveAs(file);
  verifyGraphicSoundtrackWav(await readFile(file), mix);
});

test('scene waveforms draw only the parent sound alongside graphic placements', async ({ page }) => {
  const { project, otherPath, bytes, layerId } = sceneLayerGraphicWaveformFixture();
  const folder = 'C:/SplashTests/SceneLayerGraphicWaveform.spl';
  await page.addInitScript(({ project, folder, bytes, otherPath }) => {
    if (window !== window.top) return;
    Reflect.set(window, 'missingGraphicLayerAudio', true);
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder, manifest: null }));
    Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
      invoke: async (command: string, args?: unknown) => {
        if (command === 'project_audio_read') {
          if ((args as {owner:{path:string}}).owner.path === otherPath && Reflect.get(window, 'missingGraphicLayerAudio'))
            throw Error('Missing graphic audio source.');
          return Uint8Array.from(bytes).buffer;
        }
        if (command === 'project_operation') return (args as { request: { op: string } }).request.op === 'select' ? folder : false;
        return null;
      },
    });
  }, { project, folder, otherPath, bytes: [...bytes] });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await verifySceneLayerGraphicWaveform(page, layerId);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project)).toEqual(project);
});

test('scene seeking auditions graphic sounds without drawing them', async ({ page }) => {
  const { project, bytes } = sceneGraphicWaveformFixture();
  const folder = 'C:/SplashTests/SceneGraphicWaveform.spl';
  await page.addInitScript(({ project, folder, bytes }) => {
    if (window !== window.top) return;
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder, manifest: null }));
    Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
      invoke: async (command: string, args?: unknown) => {
        if (command === 'project_audio_read') return Uint8Array.from(bytes).buffer;
        if (command === 'project_operation') return (args as { request: { op: string } }).request.op === 'select' ? folder : false;
        return null;
      },
    });
  }, { project, folder, bytes: [...bytes] });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await verifySceneGraphicWaveform(page);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project)).toEqual(project);
});

test('audio-only exports include graphic symbol timing in WAV and selected Opus', async ({ page }, testInfo) => {
  const license = process.env.SPLASH_TEST_LICENSE;
  test.skip(!license, 'Requires a signed export fixture.');
  const { project, path, bytes, mix } = sceneGraphicAudioFixture('Graphic soundtrack', 48000);
  await page.addInitScript(({ project, license }) => {
    if (window !== window.top) return;
    localStorage.setItem('splash-license-v1', license!);
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
  }, { project, license });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  for (const [mode, label] of [['wav', 'WAV'], ['opus', 'Opus']] as const) {
    const settings = await openExportSettings(page);
    await settings.getByLabel('Export format', { exact: true }).selectOption(mode);
    const action = settings.getByRole('button', { name: `Prepare ${label} audio…`, exact: true });
    await expect(action).toBeEnabled({ timeout: 4500 });
    await action.click();
    const preview = page.getByRole('dialog', { name: 'Preview audio', exact: true });
    await expect(preview.getByRole('button', { name: 'Prepare audio', exact: true })).toBeDisabled();
    await preview.getByLabel(`WAV for ${path}`, { exact: true }).setInputFiles({
      name: 'beep.wav', mimeType: 'audio/wav', buffer: Buffer.from(bytes),
    });
    if (mode === 'opus') {
      await preview.getByLabel('Audio range first frame').fill('4');
      await preview.getByLabel('Audio range last frame').fill('9');
    }
    await preview.getByRole('button', { name: 'Prepare audio', exact: true }).click();
    await expect(preview.getByText(/Audio prepared. Playback starts/)).toBeVisible();
    await expect(preview.getByLabel('Audio playback position')).toHaveText(`Audio frame ${mode === 'opus' ? 4 : 1} of 12`);
    await preview.getByRole('button', { name: 'Play audio', exact: true }).click();
    await expect(preview.getByRole('status')).toHaveText('Playback ended.');
    const pending = page.waitForEvent('download');
    await preview.getByRole('button', { name: `Download prepared ${label}`, exact: true }).click();
    const download = await pending;
    expect(download.suggestedFilename()).toBe(`splash-audio.${mode}`);
    const destination = testInfo.outputPath(`graphic-audio-only.${mode}`);
    await download.saveAs(destination);
    if (mode === 'wav') verifyGraphicSoundtrackWav(await readFile(destination), mix);
    await preview.getByRole('button', { name: 'Close dialog', exact: true }).click();
  }
  await page.getByRole('button', { name: 'Control', exact: true }).click();
  await page.getByRole('button', { name: 'Edit audio clips...', exact: true }).click();
  const draft = page.getByRole('dialog', { name: 'Edit audio clips', exact: true });
  await draft.getByLabel('Scene master volume (%)', { exact: true }).fill('50');
  await draft.getByRole('button', { name: 'Preview draft audio', exact: true }).click();
  await draft.getByLabel(`WAV for ${path}`, { exact: true }).setInputFiles({
    name: 'beep.wav', mimeType: 'audio/wav', buffer: Buffer.from(bytes),
  });
  await draft.getByRole('button', { name: 'Prepare audio', exact: true }).click();
  await expect(draft.getByText(/Audio prepared. Playback starts/)).toBeVisible();
  const draftDownload = page.waitForEvent('download');
  await draft.getByRole('button', { name: 'Download prepared WAV', exact: true }).click();
  const draftFile = testInfo.outputPath('graphic-draft.wav');
  await (await draftDownload).saveAs(draftFile);
  verifyGraphicSoundtrackWav(await readFile(draftFile), mix.map(sample => sample * .5));
  await draft.getByRole('button', { name: 'Close dialog', exact: true }).click();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project)).toEqual(project);
});

for (const movie of [false, true])
for (const mode of ['wav', 'opus'] as const)
test(`HTML publishes a synchronized soundtrack from ${movie ? 'Movie Clips' : 'placed graphic symbols'} as ${mode}`, async ({ page, browser }, testInfo) => {
  const license = process.env.SPLASH_TEST_LICENSE;
  test.skip(!license, 'Requires a signed export fixture.');
  const { project, path, bytes, mix } = movie
    ? graphicVideoAudioFixture('Movie soundtrack', 'movie') : sceneGraphicAudioFixture('Graphic soundtrack', 48000);
  await page.addInitScript(({ project, license }) => {
    if (window !== window.top) return;
    localStorage.setItem('splash-license-v1', license!);
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
  }, { project, license });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const settings = await openExportSettings(page);
  await settings.getByLabel('Export format').selectOption('html');
  await previousHtmlPlayer(page);
  const audio = settings.getByLabel('HTML audio format', { exact: true });
  await expect(audio).toHaveValue('wav');
  if (mode !== 'wav') await audio.selectOption(mode);
  if (mode === 'wav') await settings.getByLabel('HTML audio channels', { exact: true }).selectOption('stereo');
  const action = settings.getByRole('button', { name: 'Export HTML animation…', exact: true });
  await expect(action).toBeDisabled();
  await settings.getByLabel(`WAV for ${path}`, { exact: true }).setInputFiles({
    name: 'beep.wav', mimeType: 'audio/wav', buffer: Buffer.from(bytes),
  });
  const pending = page.waitForEvent('download');
  await action.click();
  const files = await readWebDownload(await pending);
  const soundtrack = files.get(`assets/audio/soundtrack.${mode === 'wav' ? 'wav' : 'ogg'}`)!;
  if (mode === 'wav') verifyGraphicSoundtrackWav(soundtrack, mix, 2);
  else expect(soundtrack.toString('ascii', 0, 4)).toBe('OggS');
  await writeFile(testInfo.outputPath(`web-${movie ? 'movie' : 'graphic'}.${mode === 'wav' ? 'wav' : 'ogg'}`), soundtrack);
  const player = await browser.newPage();
  try {
    await openWebExport(player, files);
    // Chromium's duration metadata may differ by one Opus pre-skip; the decoded file is checked independently.
    if (movie) await verifyPublishedMovieSoundtrack(player);
    else await verifyPublishedGraphicSoundtrack(player, mode === 'opus' ? .007 : .001);
  } finally { await player.close(); }
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project)).toEqual(project);
});

for (const localCues of [false, true]) test(
  localCues ? 'published HTML loops Movie Clip-local Event and Start cues' : 'published HTML can loop Movie Clip audio with independent scene sounds',
  async ({ page, browser }, testInfo) => {
  const license = process.env.SPLASH_TEST_LICENSE;
  test.skip(!license, 'Requires the signed export fixture.');
  const { project, path, bytes, samples } = localCues
    ? publishedMovieTimelineEventFixture('Published Movie Clip cues') : loopMovieClipFixture('Published Movie Clip loop', true);
  await page.addInitScript(({ project, license }) => {
    if (window !== window.top) return;
    localStorage.setItem('splash-license-v1', license!);
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
  }, { project, license });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const settings = await openExportSettings(page);
  await settings.getByLabel('Export format').selectOption('html');
  await previousHtmlPlayer(page);
  const audio = settings.getByLabel('HTML audio format', { exact: true });
  await expect(audio.locator('option[value="wav-loop"]')).toHaveCount(1, { timeout: 3000 });
  await audio.selectOption('wav-loop');
  const publish = settings.getByRole('button', { name: 'Export HTML animation…', exact: true });
  await expect(publish).toBeDisabled();
  await settings.getByLabel(`WAV for ${path}`, { exact: true }).setInputFiles({
    name: 'beep.wav', mimeType: 'audio/wav', buffer: Buffer.from(bytes),
  });
  const pending = page.waitForEvent('download');
  await publish.click();
  const files = await readWebDownload(await pending);
  const soundtrack = files.get('assets/audio/soundtrack.wav')!;
  expect(soundtrack).toHaveLength(44 + samples.length * 2);
  await writeFile(testInfo.outputPath('movie-clip-loop.wav'), soundtrack);
  const cues = [...files].filter(([name]) => name.startsWith('assets/audio/event-'));
  expect(cues).toHaveLength(localCues ? 6 : 2);
  for (const [name, cue] of cues) await writeFile(testInfo.outputPath(name.split('/').at(-1)!), cue);
  const player = await browser.newPage();
  try {
    await openWebExport(player, files);
    if (localCues) await verifyPublishedMovieTimelineEvents(player);
    else await verifyPublishedMovieLoop(player, samples);
  } finally { await player.close(); }
});

test('published HTML plays one pass with Movie Clip audio and independent scene sounds', async ({ page, browser }, testInfo) => {
  const license = process.env.SPLASH_TEST_LICENSE;
  test.skip(!license, 'Requires the signed export fixture.');
  const { project, path, bytes, samples } = loopMovieClipFixture('Single-pass Movie Clip', true);
  await page.addInitScript(({ project, license }) => {
    if (window !== window.top) return;
    localStorage.setItem('splash-license-v1', license!);
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
  }, { project, license });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const settings = await openExportSettings(page);
  await settings.getByLabel('Export format').selectOption('html');
  await previousHtmlPlayer(page);
  await settings.getByLabel('HTML audio format').selectOption('wav-events');
  await expect(settings.getByRole('checkbox', { name: 'Include Movie Clip audio', exact: true })).toBeChecked();
  await settings.getByLabel(`WAV for ${path}`, { exact: true }).setInputFiles({
    name: 'beep.wav', mimeType: 'audio/wav', buffer: Buffer.from(bytes),
  });
  const [download] = await Promise.all([page.waitForEvent('download'),
    settings.getByRole('button', { name: 'Export HTML animation…', exact: true }).click()]);
  const files = await readWebDownload(download);
  for (const [name, contents] of files) if (name.startsWith('assets/audio/'))
    await writeFile(testInfo.outputPath(name.split('/').at(-1)!), contents);
  expect(files.get('assets/audio/soundtrack.wav')).toHaveLength(44 + 7200 * 2);
  expect([...files.keys()].filter(name => name.startsWith('assets/audio/event-'))).toHaveLength(2);
  const player = await browser.newPage();
  try {
    await openWebExport(player, files);
    await verifyPublishedMovieOnePass(player, samples);
  } finally { await player.close(); }
});

test('mixed HTML can retain looping scene sound with Movie Clip audio turned off', async ({ page }) => {
  const license = process.env.SPLASH_TEST_LICENSE;
  test.skip(!license, 'Requires a signed export fixture.');
  const { project, path, bytes } = graphicVideoAudioFixture('Mixed soundtrack', 'movie');
  const rootPath = 'assets/audio/scene.wav';
  project.assets.push({ ...project.assets[0], id: 'scene-sound', path: rootPath });
  project.audioClips = [{ id: 'root-sound', assetId: 'scene-sound', startFrame: 0, offsetSamples: 0, gain: .5 }];
  await page.addInitScript(({ project, license }) => {
    if (window !== window.top) return;
    localStorage.setItem('splash-license-v1', license!);
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
  }, { project, license });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const settings = await openExportSettings(page);
  await settings.getByLabel('Export format', { exact: true }).selectOption('html');
  await previousHtmlPlayer(page);
  await settings.getByLabel('HTML audio format', { exact: true }).selectOption('wav');
  const includeMovie = settings.getByRole('checkbox', { name: 'Include Movie Clip audio', exact: true });
  await expect(includeMovie).toBeChecked();
  await expect(settings.getByLabel(`WAV for ${path}`, { exact: true })).toBeVisible();
  await includeMovie.uncheck();
  await expect(settings.getByLabel(`WAV for ${path}`, { exact: true })).toHaveCount(0);
  await settings.getByLabel(`WAV for ${rootPath}`, { exact: true }).setInputFiles({
    name: 'scene.wav', mimeType: 'audio/wav', buffer: Buffer.from(bytes),
  });
  const pending = page.waitForEvent('download');
  await settings.getByRole('button', { name: 'Export HTML animation…', exact: true }).click();
  const files = await readWebDownload(await pending);
  expect(files.get('index.html')!.toString()).toMatch(/<audio[^>]+ loop src=/);
  expect(files.has('assets/audio/soundtrack.wav')).toBe(true);
});

test('scene playback follows placed graphic symbol audio through offsets, repeats and exposure ends', async ({ page }) => {
  const { project, bytes } = sceneGraphicAudioFixture();
  const folder = 'C:/SplashTests/SceneGraphicAudio.spl';
  await page.addInitScript(({ project, folder, bytes }) => {
    if (window !== window.top) return;
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder, manifest: null }));
    Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
      invoke: async (command: string, args?: unknown) => {
        if (command === 'project_audio_read') return Uint8Array.from(bytes).buffer;
        if (command === 'project_operation') return (args as { request: { op: string } }).request.op === 'select' ? folder : false;
        return null;
      },
    });
  }, { project, folder, bytes: [...bytes] });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Recover changes', exact: true })).toHaveCount(0);
  await verifySceneGraphicAudio(page);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project)).toEqual(project);
});

test('a containing symbol auditions nested graphic sound while showing only its own waveforms', async ({ page }) => {
  const { project, bytes } = nestedGraphicAudioFixture();
  const folder = 'C:/SplashTests/NestedSymbolWaveform.spl';
  await page.addInitScript(({ project, folder, bytes }) => {
    if (window !== window.top) return;
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder, manifest: null }));
    Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
      invoke: async (command: string, args?: unknown) => {
        if (command === 'project_audio_read') return Uint8Array.from(bytes).buffer;
        if (command === 'project_operation') return (args as { request: { op: string } }).request.op === 'select' ? folder : false;
        return null;
      },
    });
  }, { project, folder, bytes: [...bytes] });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await verifyNestedSymbolAudio(page, project.fps);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project)).toEqual(project);
});

test('symbol timeline waveforms follow local frames through zoom and scroll', async ({ page }) => {
  const { project, bytes } = symbolWaveformFixture();
  const folder = 'C:/SplashTests/SymbolWaveform.spl';
  await page.addInitScript(({ project, folder, bytes }) => {
    if (window !== window.top) return;
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder, manifest: null }));
    Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
      invoke: async (command: string, args?: unknown) => {
        if (command === 'project_audio_read') return Uint8Array.from(bytes).buffer;
        if (command === 'project_operation') return (args as { request: { op: string } }).request.op === 'select' ? folder : false;
        return null;
      },
    });
  }, { project, folder, bytes: [...bytes] });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await verifySymbolWaveforms(page);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project)).toEqual(project);
});


test('button state sound reuses Library audio and plays on keyboard and pointer Down', async ({ page }) => {
  const { project, bytes } = buttonSoundFixture();
  const folder = 'C:/SplashTests/ButtonSounds.spl';
  await page.addInitScript(({ project, folder, bytes }) => {
    if (window !== window.top) return;
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder, manifest: null }));
    Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
      invoke: async (command: string, args?: unknown) => {
        if (command === 'project_audio_read') return Uint8Array.from(bytes).buffer;
        if (command === 'project_operation') return (args as { request: { op: string } }).request.op === 'select' ? folder : false;
        return null;
      },
    });
  }, { project, folder, bytes: [...bytes] });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await verifyButtonSoundAuthoring(page, await openButtonSoundTools(page));
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  expect(saved.symbols?.[0].buttonSounds).toEqual({ down: 'beep' });
  expect(saved.assets).toEqual(project.assets);
  expect(saved.audioClips).toBeUndefined();
});

test('Test Movie plays saved button cues on pointer and keyboard state changes', async ({ page }) => {
  const { project, bytes, path } = movieButtonSoundFixture();
  project.assets.push({ ...project.assets[0], id: 'unused', path: 'assets/audio/unused.wav' });
  project.symbols!.push({ ...project.symbols![0], id: 'unused-button', name: 'Unused button', buttonSounds: { down: 'unused' } });
  const folder = 'C:/SplashTests/MovieButtonSounds.spl';
  await page.addInitScript(({ project, folder, bytes, path }) => {
    if (window !== window.top) return;
    const reads: string[] = [];
    Reflect.set(window, 'movieButtonSoundReads', reads);
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder, manifest: null }));
    Reflect.set(window, '__TAURI_INTERNALS__', { metadata: { currentWindow: { label: 'main' } },
      invoke: async (command: string, args?: unknown) => {
        if (command === 'project_audio_read') {
          const requested = (args as { owner: { path: string } }).owner.path;
          reads.push(requested);
          if (requested !== path) throw Error('Unexpected audio read.');
          return Uint8Array.from(bytes).buffer;
        }
        if (command === 'project_operation') return (args as { request: { op: string } }).request.op === 'select' ? folder : false;
        return null;
      },
    });
  }, { project, folder, bytes: [...bytes], path });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await verifyMovieButtonSounds(page);
  expect(await page.evaluate(() => Reflect.get(window, 'movieButtonSoundReads'))).toEqual([path, path]);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project)).toEqual(project);
});

test('published HTML plays independent button sounds from one shared WAV', async ({ page, browser }, testInfo) => {
  const license = process.env.SPLASH_TEST_LICENSE;
  const { project, bytes, path } = movieButtonSoundFixture();
  await page.addInitScript(({ project, license }) => {
    if (window !== window.top) return;
    if (license) localStorage.setItem('splash-license-v1', license);
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
  }, { project, license });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const settings = await openExportSettings(page);
  await settings.getByLabel('Export format').selectOption('html');
  await previousHtmlPlayer(page);
  await expect(settings.getByLabel('Include button sounds', { exact: true })).toBeChecked({ timeout: 4500 });
  test.skip(!license, 'Requires a signed export fixture.');
  const exportButton = settings.getByRole('button', { name: 'Export HTML animation…', exact: true });
  await expect(exportButton).toBeDisabled();
  await settings.getByLabel(`WAV for ${path}`, { exact: true }).setInputFiles({
    name: 'beep.wav', mimeType: 'audio/wav', buffer: Buffer.from(bytes),
  });
  const pending = page.waitForEvent('download');
  await exportButton.click();
  const files = await readWebDownload(await pending);
  const audioPath = 'assets/audio/button-1.wav';
  expect([...files.keys()].filter(path => path.startsWith('assets/audio/'))).toEqual([audioPath]);
  expect(files.get(audioPath)).toEqual(Buffer.from(bytes));
  await writeFile(testInfo.outputPath('published-button.wav'), files.get(audioPath)!);
  const player = await browser.newPage();
  try {
    await openWebExport(player, files, true);
    await verifyPublishedButtonSounds(player, project);
  } finally { await player.close(); }
});
async function closeStaticLibraryProperties(page:Page){const close=page.getByRole('button',{name:'Close library properties',exact:true});if(await close.isVisible())await close.click();}
async function openStaticLibraryProperties(page:Page,name:string){
  await closeStaticLibraryProperties(page);
  await page.getByRole('option',{name:'Library item '+name,exact:true}).click({button:'right'});
  await page.getByRole('menuitem',{name:'Properties…',exact:true}).click();
}

test('movie clips advance with the root paused and export across root loops', async ({ page }) => {
  const p = newProject();
  p.duration = 2;
  p.fps = 10;
  p.layers[0].keys[0].shapes = [
    {
      id: 'art',
      kind: 'rectangle',
      x: 100,
      y: 100,
      width: 80,
      height: 60,
      rotation: 0,
      fill: '#ff0000',
      stroke: '#000000',
      strokeWidth: 0,
      points: [],
    },
  ];
  const instance = convertToSymbol(p, p.layers[0].id, 0, ['art'], 'Movie');
  instance.symbolPlayback = { mode: 'movie', firstFrame: 0 };
  p.symbols![0].timeline = {
    duration: 3,
    keys: [{ frame: 2, shapes: [{ ...p.symbols![0].shapes[0], fill: '#0000ff' }] }],
  };
  await page.addInitScript((p) => {
    localStorage.setItem(
      'splash-recovery-v1',
      JSON.stringify({ project: p, folder: null, manifest: null }),
    );
  }, p);
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await page.getByLabel('Drawing stage').focus();
  await page.keyboard.press('Control+Enter');
  await expect(page.getByText('WebGL · PixiJS', { exact: true })).toBeVisible();
  await page.keyboard.press('Enter');
  const preview = page.getByRole('dialog', { name: 'Test movie' }).locator('canvas');
  const pixel = async () => {
    const png = (await preview.screenshot()).toString('base64');
    return page.evaluate(async (encoded) => {
      const image = new Image();
      image.src = 'data:image/png;base64,' + encoded;
      await image.decode();
      const c = document.createElement('canvas');
      c.width = image.width;
      c.height = image.height;
      const ctx = c.getContext('2d')!;
      ctx.drawImage(image, 0, 0);
      return Array.from(
        ctx.getImageData((125 * image.width) / 960, (120 * image.height) / 540, 1, 1).data,
      );
    }, png);
  };
  await expect.poll(pixel, { intervals: [20] }).toEqual([0, 0, 255, 255]);
  await expect.poll(pixel, { intervals: [20] }).toEqual([255, 0, 0, 255]);
  await page.keyboard.press('Escape');
  const rootTrack = page.getByLabel('Timeline frames');
  await rootTrack.focus();
  await rootTrack.press('Home');
  await page.getByRole('button', { name: 'Play animation', exact: true }).click();
  await expect
    .poll(() => page.locator('.frame-readout').textContent(), { intervals: [20] })
    .toContain('Frame 2');
  await page.getByRole('button', { name: 'Stop playback', exact: true }).click();
  const output = await page.context().newPage();
  await output.evaluate(() => {
    window.requestAnimationFrame = (cb) => {
      (window as unknown as { next: FrameRequestCallback }).next = cb;
      return 1;
    };
  });
  await output.setContent(exportHTML(p));
  await expect
    .poll(() =>
      output.evaluate(() => typeof (window as unknown as { next: FrameRequestCallback }).next),
    )
    .toBe('function');
  for (const [time, color] of [
    [0, [255, 0, 0, 255]],
    [100, [255, 0, 0, 255]],
    [200, [0, 0, 255, 255]],
    [300, [255, 0, 0, 255]],
  ] as const) {
    await output.evaluate(
      (t) => (window as unknown as { next: FrameRequestCallback }).next(t),
      time,
    );
    expect(
      await output
        .locator('canvas')
        .evaluate((c) =>
          Array.from((c as HTMLCanvasElement).getContext('2d')!.getImageData(125, 120, 1, 1).data),
        ),
    ).toEqual(color);
  }
  await output.close();
  p.duration = 6;
  p.layers[0].keys = [
    p.layers[0].keys[0],
    { frame: 2, shapes: [] },
    { frame: 4, shapes: structuredClone(p.layers[0].keys[0].shapes) },
  ];
  const stalled = await page.context().newPage();
  await stalled.evaluate(() => {
    window.requestAnimationFrame = (cb) => {
      (window as unknown as { next: FrameRequestCallback }).next = cb;
      return 1;
    };
  });
  await stalled.setContent(exportHTML(p));
  await expect
    .poll(() =>
      stalled.evaluate(() => typeof (window as unknown as { next: FrameRequestCallback }).next),
    )
    .toBe('function');
  for (const [time, color] of [
    [0, [255, 0, 0, 255]],
    [500, [255, 0, 0, 255]],
    [1700, [255, 0, 0, 255]],
    [1800, [0, 0, 255, 255]],
  ] as const) {
    await stalled.evaluate(
      (t) => (window as unknown as { next: FrameRequestCallback }).next(t),
      time,
    );
    expect(
      await stalled
        .locator('canvas')
        .evaluate((c) =>
          Array.from((c as HTMLCanvasElement).getContext('2d')!.getImageData(125, 120, 1, 1).data),
        ),
    ).toEqual(color);
  }
  await stalled.close();
});
test('shared artwork replacement respects unique instances and undoes without touching source art', async ({
  page,
}) => {
  const p = newProject(),
    layer = p.layers[0];
  layer.drawingMode = 'object';
  layer.keys[0].shapes = [
    {
      id: 'red',
      kind: 'rectangle',
      x: 100,
      y: 100,
      width: 80,
      height: 60,
      rotation: 0,
      fill: '#ff0000',
      stroke: '#000000',
      strokeWidth: 0,
      points: [],
    },
  ];
  const first = convertToSymbol(p, layer.id, 0, ['red'], 'Badge');
  layer.keys[0].shapes.push(symbolInstance(p.symbols![0], 300, 100), {
    id: 'blue',
    kind: 'rectangle',
    x: 600,
    y: 100,
    width: 100,
    height: 80,
    rotation: 0,
    fill: '#0000ff',
    stroke: '#000000',
    strokeWidth: 0,
    points: [],
  });
  await page.addInitScript(
    (p) =>
      localStorage.setItem(
        'splash-recovery-v1',
        JSON.stringify({ project: p, folder: null, manifest: null }),
      ),
    p,
  );
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await page.getByRole('combobox', { name: 'Zoom', exact: true }).selectOption('1');
  const stage = page.getByLabel('Drawing stage'),
    box = (await stage.boundingBox())!;
  const pos = (x: number, y: number) => ({
    x: (box.width - 960) / 2 + x,
    y: (box.height - 540) / 2 + y,
  });
  const read = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project);
  const pixel = (x: number, y: number) =>
    stage.evaluate(
      (c, p) =>
        Array.from((c as HTMLCanvasElement).getContext('2d')!.getImageData(p.x, p.y, 1, 1).data),
      pos(x, y),
    );
  await stage.click({ position: pos(125, 120) });
  await page.getByRole('button', { name: 'Make instance unique', exact: true }).click();
  const unique = await read();
  expect(unique.symbols).toHaveLength(2);
  expect(unique.layers[0].keys[0].shapes[0].symbolId).not.toBe(first.symbolId);
  await stage.click({ position: pos(625, 120) });
  await openStaticLibraryProperties(page,'Badge');
  await page
    .getByRole('group', { name: 'Symbol Badge', exact: true })
    .getByRole('button', { name: 'Replace artwork from selection', exact: true })
    .click();
  await closeStaticLibraryProperties(page);
  const replaced = await read();
  expect(replaced.layers).toEqual(unique.layers);
  await expect.poll(() => pixel(325, 120)).toEqual([0, 0, 255, 255]);
  await expect.poll(() => pixel(125, 120)).toEqual([255, 0, 0, 255]);
  await stage.focus();
  await page.keyboard.press('Control+z');
  expect(await read()).toEqual(unique);
  await expect.poll(() => pixel(325, 120)).toEqual([255, 0, 0, 255]);
  await page.keyboard.press('Control+Shift+z');
  expect(await read()).toEqual(replaced);
  await openStaticLibraryProperties(page,'Badge');
  await page
    .getByRole('group', { name: 'Symbol Badge', exact: true })
    .getByRole('button', { name: 'Duplicate symbol', exact: true })
    .click();
  expect((await read()).symbols).toHaveLength(3);
  await closeStaticLibraryProperties(page);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('movie export retains transitive nested bitmap assets and rich text painting', async ({
  page,
}) => {
  const dataUrl = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 2;
    c.height = 2;
    const x = c.getContext('2d')!;
    x.fillStyle = '#00ff00';
    x.fillRect(0, 0, 2, 2);
    return c.toDataURL();
  });
  const p = newProject();
  p.duration = 1;
  p.assets = [
    {
      id: 'image',
      path: 'assets/bitmaps/nested.png',
      bitmap: { name: 'Nested', width: 2, height: 2, dataUrl },
    },
  ];
  const base = {
    id: 'bitmap',
    kind: 'rectangle' as const,
    x: 0,
    y: 0,
    width: 40,
    height: 30,
    rotation: 0,
    fill: '#ff0000',
    stroke: '#000000',
    strokeWidth: 0,
    points: [],
  };
  const leaf: NonNullable<Project['symbols']>[number] = {
    id: 'paint-leaf',
    name: 'Paint',
    width: 160,
    height: 60,
    shapes: [
      { ...base, bitmap: { assetId: 'image', x: 0, y: 0, width: 40, height: 30 } },
      {
        ...base,
        id: 'text',
        kind: 'text',
        x: 60,
        y: 0,
        width: 100,
        height: 60,
        text: {
          content: 'AA',
          font: 'Arial',
          size: 40,
          bold: false,
          italic: false,
          align: 'left',
          runs: [{ start: 0, end: 2, style: { color: '#0000ff', bold: true } }],
        },
      },
    ],
  };
  const middle = {
    id: 'middle',
    name: 'Middle',
    width: 160,
    height: 60,
    shapes: [symbolInstance(leaf, 0, 0)],
  };
  const parent = {
    id: 'movie',
    name: 'Movie',
    width: 160,
    height: 60,
    shapes: [symbolInstance(middle, 0, 0)],
  };
  p.symbols = [parent, middle, leaf];
  parent.shapes[0].symbolPlayback = { mode: 'movie', firstFrame: 0 };
  middle.shapes[0].symbolPlayback = { mode: 'movie', firstFrame: 0 };
  const root = symbolInstance(parent, 100, 100);
  root.symbolPlayback = { mode: 'movie', firstFrame: 0 };
  p.layers[0].keys[0].shapes = [root];
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setContent(exportHTML(p));
  await expect
    .poll(() =>
      page
        .locator('canvas')
        .evaluate((c) =>
          Array.from((c as HTMLCanvasElement).getContext('2d')!.getImageData(120, 115, 1, 1).data),
        ),
    )
    .toEqual([0, 255, 0, 255]);
  const blue = await page.locator('canvas').evaluate((c) => {
    const bytes = (c as HTMLCanvasElement).getContext('2d')!.getImageData(155, 60, 110, 130).data;
    let count = 0;
    for (let i = 0; i < bytes.length; i += 4)
      if (bytes[i] < 30 && bytes[i + 1] < 30 && bytes[i + 2] > 200) count++;
    return count;
  });
  expect(blue).toBeGreaterThan(100);
  expect(errors).toEqual([]);
});

test('root button Test movie switches poses and cancels outside release without edits', async ({
  page,
}) => {
  const p = newProject();
  p.duration = 1;
  const shape = {
    id: 'a',
    kind: 'rectangle' as const,
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    rotation: 0,
    fill: '#ff0000',
    stroke: '#000000',
    strokeWidth: 0,
    points: [],
  };
  p.symbols = [
    {
      id: 'b',
      name: 'Button',
      width: 100,
      height: 100,
      shapes: [shape],
      buttonStates: { up: 0, over: 1, down: 2, hit: 3 },
      timeline: {
        duration: 4,
        keys: [
          { frame: 1, shapes: [{ ...shape, fill: '#00ff00' }] },
          { frame: 2, shapes: [{ ...shape, fill: '#0000ff' }] },
          { frame: 3, shapes: [{ ...shape, width: 50 }] },
        ],
      },
    },
  ];
  p.layers[0].keys[0].shapes = [symbolInstance(p.symbols[0], 100, 100)];
  await page.addInitScript(
    (p) =>
      localStorage.setItem(
        'splash-recovery-v1',
        JSON.stringify({ project: p, folder: null, manifest: null }),
      ),
    p,
  );
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const before = await page.evaluate(() => localStorage.getItem('splash-recovery-v1'));
  await page.getByLabel('Drawing stage').focus();
  await page.keyboard.press('Control+Enter');
  const dialog = page.getByRole('dialog', { name: 'Test movie', exact: true });
  await expect(page.getByText('WebGL · PixiJS', { exact: true })).toBeVisible();
  const canvas = dialog.locator('canvas');
  const b = (await canvas.boundingBox())!;
  const move = (x: number) =>
    page.mouse.move(b.x + (x * b.width) / p.width, b.y + (125 * b.height) / p.height);
  const pixel = async () => {
    const png = (await canvas.screenshot()).toString('base64');
    return page.evaluate(async (encoded) => {
      const image = new Image();
      image.src = 'data:image/png;base64,' + encoded;
      await image.decode();
      const c = document.createElement('canvas');
      c.width = image.width;
      c.height = image.height;
      const ctx = c.getContext('2d')!;
      ctx.drawImage(image, 0, 0);
      return Array.from(ctx.getImageData((125 * c.width) / 960, (125 * c.height) / 540, 1, 1).data);
    }, png);
  };
  await move(175);
  await expect.poll(pixel).toEqual([255, 0, 0, 255]);
  await move(125);
  await expect.poll(pixel).toEqual([0, 255, 0, 255]);
  await page.mouse.down();
  await expect.poll(pixel).toEqual([0, 0, 255, 255]);
  await move(175);
  await expect.poll(pixel).toEqual([255, 0, 0, 255]);
  await page.mouse.up();
  await expect(dialog.getByText(/Activations:\s*0/)).toBeVisible();
  await move(125);
  await page.mouse.down();
  await page.mouse.up();
  await expect(dialog.getByText(/Activations:\s*1/)).toBeVisible();
  await canvas.focus();
  await page.keyboard.down('Space');
  await expect.poll(pixel).toEqual([0, 0, 255, 255]);
  await page.keyboard.up('Space');
  await expect(dialog.getByText(/Activations:\s*2/)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('splash-recovery-v1')))
    .toBe(before);
});

for (const nested of [
  false,
  true,
  'one-frame',
  'single-frame',
  'advancing',
  'movie',
  'nested-movie',
  'reentry-movie',
])
  test(`exported buttons use affine Hit, lifetimes and activation details (static parent: ${nested})`, async ({
    page,
  }) => {
    const p = newProject();
    p.width = 400;
    p.height = 240;
    p.duration = 2;
    p.fps = 10;
    const shape = {
      id: 'art',
      kind: 'rectangle' as const,
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      rotation: 0,
      fill: '#ff0000',
      stroke: '#000000',
      strokeWidth: 0,
      points: [],
    };
    p.symbols = [
      {
        id: 'button',
        name: 'Export button',
        width: 100,
        height: 100,
        shapes: [shape],
        buttonStates: { up: 0, over: 1, down: 2, hit: 3 },
        timeline: {
          duration: 4,
          keys: [
            { frame: 1, shapes: [{ ...shape, fill: '#00ff00' }] },
            { frame: 2, shapes: [{ ...shape, fill: '#0000ff' }] },
            { frame: 3, shapes: [{ ...shape, width: 50 }] },
          ],
        },
      },
    ];
    const instance = symbolInstance(p.symbols[0], 100, 100);
    instance.transform = [2, 0, 0, 1];
    p.layers[0].keys = [
      { frame: 0, shapes: [instance] },
      { frame: 1, shapes: [] },
    ];
    let identity = instance.id;
    if (nested) {
      const wrapper = {
        id: 'wrapper',
        name: 'Static wrapper',
        ...(nested === 'one-frame'
          ? { timeline: { duration: 1, keys: [] } }
          : ['advancing', 'movie', 'nested-movie'].includes(String(nested))
            ? { timeline: { duration: 2, keys: [{ frame: 1, shapes: [] }] } }
            : nested === 'single-frame'
              ? { timeline: { duration: 4, keys: [] } }
              : {}),
        width: 400,
        height: 240,
        shapes: [instance],
      };
      p.symbols.push(wrapper);
      const container = symbolInstance(wrapper, 0, 0);
      if (nested === 'single-frame') container.symbolPlayback = { mode: 'single', firstFrame: 3 };
      if (['movie', 'nested-movie', 'reentry-movie'].includes(String(nested)))
        container.symbolPlayback = { mode: 'movie', firstFrame: 0 };
      container.transform = [1, 0.1, 0, 1];
      p.layers[0].keys[0].shapes = [container];
      identity = container.id + '/' + instance.id;
      if (['advancing', 'movie', 'nested-movie'].includes(String(nested)))
        p.layers[0].keys = [p.layers[0].keys[0]];
      if (nested === 'nested-movie') {
        const outer = {
          id: 'outer-movie',
          name: 'Outer movie',
          width: 400,
          height: 240,
          shapes: [container],
        };
        p.symbols.push(outer);
        const root = symbolInstance(outer, 0, 0);
        root.symbolPlayback = { mode: 'movie', firstFrame: 0 };
        p.layers[0].keys[0].shapes = [root];
        identity = root.id + '/' + identity;
      }
    }
    const original = JSON.stringify(p);
    const html = exportHTML(p);
    expect(JSON.stringify(p)).toBe(original);
    await page.evaluate(() => {
      window.requestAnimationFrame = (cb) => {
        (window as unknown as { next: FrameRequestCallback }).next = cb;
        return 1;
      };
    });
    await page.setContent(html);
    await page.evaluate(() => {
      (window as unknown as { events: unknown[] }).events = [];
      document.addEventListener('splash-button-activate', (e) =>
        (window as unknown as { events: unknown[] }).events.push((e as CustomEvent).detail),
      );
    });
    await expect
      .poll(() =>
        page.evaluate(() => typeof (window as unknown as { next: FrameRequestCallback }).next),
      )
      .toBe('function');
    const step = (time = 0) =>
      page.evaluate((t) => (window as unknown as { next: FrameRequestCallback }).next(t), time);
    await step();
    const canvas = page.locator('canvas');
    const b = (await canvas.boundingBox())!;
    const move = (x: number) =>
      page.mouse.move(b.x + (x * b.width) / 400, b.y + (125 * b.height) / 240);
    const pixel = () =>
      canvas.evaluate((c) =>
        Array.from((c as HTMLCanvasElement).getContext('2d')!.getImageData(150, 125, 1, 1).data),
      );
    await move(250);
    await step();
    await expect.poll(pixel).toEqual([255, 0, 0, 255]);
    await move(150);
    await step();
    await expect.poll(pixel).toEqual([0, 255, 0, 255]);
    await page.mouse.down();
    await step();
    await expect.poll(pixel).toEqual([0, 0, 255, 255]);
    await move(250);
    await step();
    await page.mouse.up();
    await expect(canvas).toHaveAttribute('data-activations', '0');
    await move(150);
    await page.mouse.down();
    await step(100);
    await step(200);
    await page.mouse.up();
    await expect(canvas).toHaveAttribute('data-activations', '0');
    await page.mouse.down();
    await page.mouse.up();
    await step(200);
    await expect(canvas).toHaveAttribute('data-activations', '1');
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { events: unknown[] }).events))
      .toEqual([
        {
          token: ['advancing', 'movie', 'nested-movie', 'reentry-movie'].includes(String(nested))
            ? expect.any(String)
            : JSON.stringify([p.layers[0].id + '/0', identity, 'button']),
          instanceId: identity,
          symbolId: 'button',
        },
      ]);
    await canvas.focus();
    for (const key of ['Space', 'Enter']) {
      await page.keyboard.down(key);
      await step(200);
      await expect.poll(pixel).toEqual([0, 0, 255, 255]);
      await page.keyboard.press('Escape');
      await step(200);
      await expect.poll(pixel).toEqual([255, 0, 0, 255]);
      await page.keyboard.up(key);
      await expect(canvas).toHaveAttribute('data-activations', '1');
    }
    await move(150);
    await page.mouse.down();
    await step(200);
    await expect.poll(pixel).toEqual([0, 0, 255, 255]);
    await page.keyboard.press('Escape');
    await step(200);
    await expect.poll(pixel).toEqual([255, 0, 0, 255]);
    await page.mouse.up();
    await expect(canvas).toHaveAttribute('data-activations', '1');
    await canvas.focus();
    await page.keyboard.down('Space');
    await step(200);
    await expect.poll(pixel).toEqual([0, 0, 255, 255]);
    await page.keyboard.up('Space');
    await expect(canvas).toHaveAttribute('data-activations', '2');
    await page.keyboard.down('Enter');
    await canvas.evaluate((c) => (c as HTMLCanvasElement).blur());
    await page.keyboard.up('Enter');
    await expect(canvas).toHaveAttribute('data-activations', '2');
    if (['advancing', 'movie', 'nested-movie', 'reentry-movie'].includes(String(nested))) {
      await move(151);
      await page.mouse.down();
      await step(200);
      await expect.poll(pixel).toEqual([0, 0, 255, 255]);
      await step(600);
      await expect.poll(pixel).toEqual([255, 0, 0, 255]);
      await page.mouse.up();
      await expect(canvas).toHaveAttribute('data-activations', '2');
      await canvas.focus();
      await page.keyboard.down('Space');
      await step(600);
      await expect.poll(pixel).toEqual([0, 0, 255, 255]);
      await step(1000);
      await expect.poll(pixel).toEqual([255, 0, 0, 255]);
      await page.keyboard.up('Space');
      await expect(canvas).toHaveAttribute('data-activations', '2');
    }
  });

test('button authoring preview animates nested movies and restarts changed state frames', async ({
  page,
}) => {
  const p = newProject();
  p.fps = 2;
  const shape = {
    id: 'red',
    kind: 'rectangle' as const,
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    rotation: 0,
    fill: '#ff0000',
    stroke: '#000000',
    strokeWidth: 0,
    points: [],
  };
  const leaf = {
    id: 'leaf',
    name: 'Leaf',
    width: 100,
    height: 100,
    shapes: [shape],
    timeline: { duration: 2, keys: [{ frame: 1, shapes: [{ ...shape, fill: '#0000ff' }] }] },
  };
  const child = symbolInstance(leaf, 0, 0);
  child.symbolPlayback = { mode: 'movie', firstFrame: 0 };
  const graphic = { id: 'graphic', name: 'Graphic', width: 100, height: 100, shapes: [child] };
  const g = symbolInstance(graphic, 0, 0);
  p.symbols = [
    leaf,
    graphic,
    {
      id: 'button',
      name: 'Animated button',
      width: 100,
      height: 100,
      shapes: [g],
      buttonStates: { up: 0, over: 0, down: 1, hit: 2 },
      timeline: {
        duration: 3,
        keys: [
          { frame: 1, shapes: [structuredClone(g)] },
          { frame: 2, shapes: [{ ...shape, id: 'hit' }] },
        ],
      },
    },
  ];
  await page.addInitScript(
    (p) =>
      localStorage.setItem(
        'splash-recovery-v1',
        JSON.stringify({ project: p, folder: null, manifest: null }),
      ),
    p,
  );
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const before = await page.evaluate(() => localStorage.getItem('splash-recovery-v1'));
  await page
    .getByRole('group', { name: 'Symbol Animated button', exact: true })
    .getByRole('button', { name: 'Edit symbol timeline', exact: true })
    .click();
  await page.getByRole('button', { name: 'Test button states', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Button state test', exact: true });
  const canvas = dialog.locator('canvas');
  const pixel = () =>
    canvas.evaluate((c) =>
      Array.from((c as HTMLCanvasElement).getContext('2d')!.getImageData(165, 165, 1, 1).data),
    );
  await expect.poll(pixel, { intervals: [20] }).toEqual([0, 0, 255, 255]);
  const b = (await canvas.boundingBox())!;
  await page.mouse.move(b.x + (b.width * 165) / 540, b.y + (b.height * 165) / 330);
  await page.mouse.down();
  await expect.poll(pixel, { intervals: [20], timeout: 300 }).toEqual([255, 0, 0, 255]);
  await expect.poll(pixel, { intervals: [20] }).toEqual([0, 0, 255, 255]);
  await page.mouse.up();
  await expect.poll(pixel, { intervals: [20], timeout: 300 }).toEqual([255, 0, 0, 255]);
  await dialog.getByRole('button', { name: 'Close button test', exact: true }).click();
  await page.getByRole('button', { name: 'Cancel symbol editing', exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('splash-recovery-v1')))
    .toBe(before);
});

test('stage button poses run nested movies independently and restart changed states', async ({
  page,
}) => {
  const p = newProject();
  p.fps = 2;
  p.duration = 1;
  const shape = {
    id: 'red',
    kind: 'rectangle' as const,
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    rotation: 0,
    fill: '#ff0000',
    stroke: '#000000',
    strokeWidth: 0,
    points: [],
  };
  const leaf = {
    id: 'leaf',
    name: 'Leaf',
    width: 100,
    height: 100,
    shapes: [shape],
    timeline: { duration: 2, keys: [{ frame: 1, shapes: [{ ...shape, fill: '#0000ff' }] }] },
  };
  const child = symbolInstance(leaf, 0, 0);
  child.symbolPlayback = { mode: 'movie', firstFrame: 0 };
  const graphic = { id: 'graphic', name: 'Graphic', width: 100, height: 100, shapes: [child] };
  const g = symbolInstance(graphic, 0, 0);
  p.symbols = [
    leaf,
    graphic,
    {
      id: 'button',
      name: 'Animated button',
      width: 100,
      height: 100,
      shapes: [g],
      buttonStates: { up: 0, over: 0, down: 1, hit: 2 },
      timeline: {
        duration: 3,
        keys: [
          { frame: 1, shapes: [structuredClone(g)] },
          { frame: 2, shapes: [{ ...shape, id: 'hit' }] },
        ],
      },
    },
  ];
  p.layers[0].keys[0].shapes = [symbolInstance(p.symbols[2], 0, 0)];
  await page.addInitScript(
    (p) =>
      localStorage.setItem(
        'splash-recovery-v1',
        JSON.stringify({ project: p, folder: null, manifest: null }),
      ),
    p,
  );
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const before = await page.evaluate(() => localStorage.getItem('splash-recovery-v1'));
  await page.getByLabel('Drawing stage').focus();
  await page.keyboard.press('Control+Enter');
  await expect(page.getByText('WebGL · PixiJS', { exact: true })).toBeVisible();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Test movie', exact: true });
  const canvas = dialog.locator('canvas');
  const pixel = async () => {
    const png = (await canvas.screenshot()).toString('base64');
    return page.evaluate(async (encoded) => {
      const image = new Image();
      image.src = 'data:image/png;base64,' + encoded;
      await image.decode();
      const c = document.createElement('canvas');
      c.width = image.width;
      c.height = image.height;
      const ctx = c.getContext('2d')!;
      ctx.drawImage(image, 0, 0);
      return Array.from(ctx.getImageData((50 * c.width) / 960, (50 * c.height) / 540, 1, 1).data);
    }, png);
  };
  await expect.poll(pixel, { intervals: [20] }).toEqual([0, 0, 255, 255]);
  const b = (await canvas.boundingBox())!;
  await page.mouse.move(b.x + (b.width * 50) / 960, b.y + (b.height * 50) / 540);
  await page.mouse.down();
  await expect.poll(pixel, { intervals: [20], timeout: 300 }).toEqual([255, 0, 0, 255]);
  await expect.poll(pixel, { intervals: [20] }).toEqual([0, 0, 255, 255]);
  await page.mouse.up();
  await expect.poll(pixel, { intervals: [20], timeout: 300 }).toEqual([255, 0, 0, 255]);
  await page.keyboard.press('Escape');
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('splash-recovery-v1')))
    .toBe(before);
});

for (const nested of [false, true, 'one-frame', 'single-frame', 'advancing', 'movie', 'button'])
  test(`exported button movies preserve states and reentry (static parent: ${nested})`, async ({
    page,
  }) => {
    const p = newProject();
    p.fps = 2;
    p.duration = 4;
    p.width = 400;
    p.height = 240;
    const shape = {
      id: 'red',
      kind: 'rectangle' as const,
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      rotation: 0,
      fill: '#ff0000',
      stroke: '#000000',
      strokeWidth: 0,
      points: [],
    };
    const leaf = {
      id: 'leaf',
      name: 'Leaf',
      width: 100,
      height: 100,
      shapes: [shape],
      timeline: { duration: 2, keys: [{ frame: 1, shapes: [{ ...shape, fill: '#0000ff' }] }] },
    };
    const child = symbolInstance(leaf, 0, 0);
    child.symbolPlayback = { mode: 'movie', firstFrame: 0 };
    const graphic = { id: 'graphic', name: 'Graphic', width: 100, height: 100, shapes: [child] };
    const g = symbolInstance(graphic, 0, 0);
    p.symbols = [
      leaf,
      graphic,
      {
        id: 'button',
        name: 'Animated button',
        width: 100,
        height: 100,
        shapes: [g],
        buttonStates: { up: 0, over: 0, down: 1, hit: 2 },
        timeline: {
          duration: 3,
          keys: [
            { frame: 1, shapes: [structuredClone(g)] },
            { frame: 2, shapes: [{ ...shape, id: 'hit' }] },
          ],
        },
      },
    ];
    const first = symbolInstance(p.symbols[2], 0, 0);
    const second = symbolInstance(p.symbols[2], 200, 0);
    first.transform = [1.5, 0, 0, 1];
    p.layers[0].keys = [
      { frame: 0, shapes: [first, second] },
      { frame: 2, shapes: [second] },
    ];
    if (nested) {
      const wrapper = {
        id: 'static',
        name: 'Static graphic',
        ...(nested === 'button' ? { buttonStates: { up: 0, over: 0, down: 0, hit: 0 } } : {}),
        ...(nested === 'one-frame'
          ? { timeline: { duration: 1, keys: [] } }
          : nested === 'single-frame' || nested === 'advancing' || nested === 'movie'
            ? { timeline: { duration: 4, keys: [] } }
            : {}),
        width: 100,
        height: 100,
        shapes: [
          symbolInstance(p.symbols[2], 0, 0),
          ...(nested === 'button'
            ? [
                {
                  ...symbolInstance(leaf, 0, 120),
                  id: 'sibling-movie',
                  symbolPlayback: { mode: 'movie' as const, firstFrame: 0 },
                },
              ]
            : []),
        ],
      };
      p.symbols.push(wrapper);
      for (const key of p.layers[0].keys)
        key.shapes = key.shapes.map((source) => ({
          ...symbolInstance(wrapper, source.x, source.y),
          ...(nested === 'single-frame'
            ? { symbolPlayback: { mode: 'single' as const, firstFrame: 3 } }
            : {}),
          ...(nested === 'movie'
            ? { symbolPlayback: { mode: 'movie' as const, firstFrame: 1 } }
            : {}),
          transform: source.transform,
        }));
    }
    const before = JSON.stringify(p);
    const html = exportHTML(p);
    expect(JSON.stringify(p)).toBe(before);
    await page.evaluate(() => {
      window.requestAnimationFrame = (cb) => {
        (window as unknown as { next: FrameRequestCallback }).next = cb;
        return 1;
      };
    });
    await page.setContent(html);
    await expect
      .poll(() =>
        page.evaluate(() => typeof (window as unknown as { next: FrameRequestCallback }).next),
      )
      .toBe('function');
    const step = (time: number) =>
      page.evaluate((t) => (window as unknown as { next: FrameRequestCallback }).next(t), time);
    const canvas = page.locator('canvas');
    const pixel = (x: number) =>
      canvas.evaluate(
        (c, x) =>
          Array.from((c as HTMLCanvasElement).getContext('2d')!.getImageData(x, 50, 1, 1).data),
        x,
      );
    const red = [255, 0, 0, 255],
      blue = [0, 0, 255, 255];
    await step(0);
    expect(await pixel(125)).toEqual(red);
    expect(await pixel(250)).toEqual(red);
    await step(500);
    expect(await pixel(125)).toEqual(blue);
    const b = (await canvas.boundingBox())!;
    await page.mouse.move(b.x + (125 * b.width) / 400, b.y + (50 * b.height) / 240);
    await step(500); // Up and Over share their display frame.
    expect(await pixel(125)).toEqual(blue);
    await page.mouse.down();
    await step(500);
    expect(await pixel(125)).toEqual(red);
    expect(await pixel(250)).toEqual(blue); // Other instance's clock is untouched.
    if (nested === 'button')
      expect(
        await canvas.evaluate((c) =>
          Array.from((c as HTMLCanvasElement).getContext('2d')!.getImageData(125, 170, 1, 1).data),
        ),
      ).toEqual(blue);

    await step(999);
    expect(await pixel(125)).toEqual(red);
    await step(1000); // First exposure disappears and cancels the press.
    await step(2000); // Root loops and the first exposure starts fresh.
    expect(await pixel(125)).toEqual(red);
    await page.mouse.up();
    await expect(canvas).toHaveAttribute('data-activations', '0');
    await step(2500);
    expect(await pixel(125)).toEqual(blue);
    await page.mouse.down();
    await step(2500);
    expect(await pixel(125)).toEqual(red);
    await page.mouse.up();
    await step(2500); // Return to the shared Up/Over frame starts fresh.
    expect(await pixel(125)).toEqual(red);
    await expect(canvas).toHaveAttribute('data-activations', '1');
  });

test('exported buttons cancel skipped reentry while whole-timeline holds keep movie continuity', async ({
  page,
}) => {
  const p = newProject();
  p.fps = 2;
  p.duration = 4;
  p.width = 400;
  p.height = 240;
  const shape = {
    id: 'red',
    kind: 'rectangle' as const,
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    rotation: 0,
    fill: '#ff0000',
    stroke: '#000000',
    strokeWidth: 0,
    points: [],
  };
  const leaf = {
    id: 'leaf',
    name: 'Leaf',
    width: 100,
    height: 100,
    shapes: [shape],
    timeline: { duration: 2, keys: [{ frame: 1, shapes: [{ ...shape, fill: '#0000ff' }] }] },
  };
  const child = symbolInstance(leaf, 0, 0);
  child.symbolPlayback = { mode: 'movie', firstFrame: 0 };
  const graphic = { id: 'graphic', name: 'Graphic', width: 100, height: 100, shapes: [child] };
  const g = symbolInstance(graphic, 0, 0);
  p.symbols = [
    leaf,
    graphic,
    {
      id: 'button',
      name: 'Animated button',
      width: 100,
      height: 100,
      shapes: [g],
      buttonStates: { up: 0, over: 0, down: 1, hit: 2 },
      timeline: {
        duration: 3,
        keys: [
          { frame: 1, shapes: [structuredClone(g)] },
          { frame: 2, shapes: [{ ...shape, id: 'hit' }] },
        ],
      },
    },
  ];
  const first = symbolInstance(p.symbols[2], 0, 0);
  const second = symbolInstance(p.symbols[2], 200, 0);
  first.transform = [1.5, 0, 0, 1];
  p.layers[0].keys = [
    { frame: 0, shapes: [first] },
    { frame: 2, shapes: [] },
  ];
  p.layers.push({
    ...structuredClone(p.layers[0]),
    id: 'continuous',
    keys: [{ frame: 0, shapes: [second] }],
  });
  const before = JSON.stringify(p);
  const html = exportHTML(p);
  expect(JSON.stringify(p)).toBe(before);
  await page.evaluate(() => {
    window.requestAnimationFrame = (cb) => {
      (window as unknown as { next: FrameRequestCallback }).next = cb;
      return 1;
    };
  });
  await page.setContent(html);
  await expect
    .poll(() =>
      page.evaluate(() => typeof (window as unknown as { next: FrameRequestCallback }).next),
    )
    .toBe('function');
  const step = (time: number) =>
    page.evaluate((t) => (window as unknown as { next: FrameRequestCallback }).next(t), time);
  const canvas = page.locator('canvas');
  const pixel = (x: number) =>
    canvas.evaluate(
      (c, x) =>
        Array.from((c as HTMLCanvasElement).getContext('2d')!.getImageData(x, 50, 1, 1).data),
      x,
    );
  const red = [255, 0, 0, 255],
    blue = [0, 0, 255, 255];
  await step(0);
  const b = (await canvas.boundingBox())!;
  await page.mouse.move(b.x + (125 * b.width) / 400, b.y + (50 * b.height) / 240);
  await page.mouse.down();
  await step(0);
  await step(500);
  expect(await pixel(125)).toEqual(blue);
  expect(await pixel(250)).toEqual(blue);
  await step(3000000500); // Six million frames skipped; current root frame is unchanged.
  expect(await pixel(125)).toEqual(red);
  expect(await pixel(250)).toEqual(blue); // Continuous full-timeline exposure stays alive.
  await page.mouse.up();
  await expect(canvas).toHaveAttribute('data-activations', '0');
  await canvas.focus();
  await page.keyboard.down('Space');
  await step(3000000500);
  await step(3000002500); // Keyboard activation must also expire across an unseen gap.
  await page.keyboard.up('Space');
  await expect(canvas).toHaveAttribute('data-activations', '0');
});

test('buttons nested below static graphics route affine Hit and keyboard interactions without edits', async ({
  page,
}) => {
  const p = newProject();
  p.duration = 1;
  const shape = {
    id: 'a',
    kind: 'rectangle' as const,
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    rotation: 0,
    fill: '#ff0000',
    stroke: '#000000',
    strokeWidth: 0,
    points: [],
  };
  p.symbols = [
    {
      id: 'b',
      name: 'Button',
      width: 100,
      height: 100,
      shapes: [shape],
      buttonStates: { up: 0, over: 1, down: 2, hit: 3 },
      timeline: {
        duration: 4,
        keys: [
          { frame: 1, shapes: [{ ...shape, fill: '#00ff00' }] },
          { frame: 2, shapes: [{ ...shape, fill: '#0000ff' }] },
          { frame: 3, shapes: [{ ...shape, width: 50 }] },
        ],
      },
    },
  ];
  const inner = {
    id: 'inner',
    name: 'Inner static graphic',
    width: 100,
    height: 100,
    shapes: [symbolInstance(p.symbols[0], 0, 0)],
  };
  const outer = {
    id: 'outer',
    name: 'Outer static graphic',
    width: 100,
    height: 100,
    shapes: [symbolInstance(inner, 0, 0)],
  };
  p.symbols.push(inner, outer);
  const container = symbolInstance(outer, 100, 100);
  container.transform = [1, 0.2, 0.3, 1];
  p.layers[0].keys[0].shapes = [container];
  await page.addInitScript(
    (p) =>
      localStorage.setItem(
        'splash-recovery-v1',
        JSON.stringify({ project: p, folder: null, manifest: null }),
      ),
    p,
  );
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const before = await page.evaluate(() => localStorage.getItem('splash-recovery-v1'));
  await page.getByLabel('Drawing stage').focus();
  await page.keyboard.press('Control+Enter');
  const dialog = page.getByRole('dialog', { name: 'Test movie', exact: true });
  await expect(page.getByText('WebGL · PixiJS', { exact: true })).toBeVisible();
  const canvas = dialog.locator('canvas');
  const b = (await canvas.boundingBox())!;
  const move = (x: number) =>
    page.mouse.move(b.x + (x * b.width) / p.width, b.y + (125 * b.height) / p.height);
  const pixel = async () => {
    const png = (await canvas.screenshot()).toString('base64');
    return page.evaluate(async (encoded) => {
      const image = new Image();
      image.src = 'data:image/png;base64,' + encoded;
      await image.decode();
      const c = document.createElement('canvas');
      c.width = image.width;
      c.height = image.height;
      const ctx = c.getContext('2d')!;
      ctx.drawImage(image, 0, 0);
      return Array.from(ctx.getImageData((125 * c.width) / 960, (125 * c.height) / 540, 1, 1).data);
    }, png);
  };
  await move(175);
  await expect.poll(pixel).toEqual([255, 0, 0, 255]);
  await move(125);
  await expect.poll(pixel).toEqual([0, 255, 0, 255]);
  await page.mouse.down();
  await expect.poll(pixel).toEqual([0, 0, 255, 255]);
  await move(175);
  await expect.poll(pixel).toEqual([255, 0, 0, 255]);
  await page.mouse.up();
  await expect(dialog.getByText(/Activations:\s*0/)).toBeVisible();
  await move(125);
  await page.mouse.down();
  await page.mouse.up();
  await expect(dialog.getByText(/Activations:\s*1/)).toBeVisible();
  await canvas.focus();
  await page.keyboard.down('Space');
  await expect.poll(pixel).toEqual([0, 0, 255, 255]);
  await page.keyboard.up('Space');
  await expect(dialog.getByText(/Activations:\s*2/)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('splash-recovery-v1')))
    .toBe(before);
});

test('buttons nested below one-frame graphic timelines retain affine interaction without edits', async ({
  page,
}) => {
  const p = newProject();
  p.duration = 1;
  const shape = {
    id: 'a',
    kind: 'rectangle' as const,
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    rotation: 0,
    fill: '#ff0000',
    stroke: '#000000',
    strokeWidth: 0,
    points: [],
  };
  p.symbols = [
    {
      id: 'b',
      name: 'Button',
      width: 100,
      height: 100,
      shapes: [shape],
      buttonStates: { up: 0, over: 1, down: 2, hit: 3 },
      timeline: {
        duration: 4,
        keys: [
          { frame: 1, shapes: [{ ...shape, fill: '#00ff00' }] },
          { frame: 2, shapes: [{ ...shape, fill: '#0000ff' }] },
          { frame: 3, shapes: [{ ...shape, width: 50 }] },
        ],
      },
    },
  ];
  const inner = {
    id: 'inner',
    name: 'Inner static graphic',
    timeline: { duration: 1, keys: [] },
    width: 100,
    height: 100,
    shapes: [symbolInstance(p.symbols[0], 0, 0)],
  };
  const outer = {
    id: 'outer',
    name: 'Outer static graphic',
    timeline: { duration: 1, keys: [] },
    width: 100,
    height: 100,
    shapes: [symbolInstance(inner, 0, 0)],
  };
  p.symbols.push(inner, outer);
  const container = symbolInstance(outer, 100, 100);
  container.transform = [1, 0.2, 0.3, 1];
  p.layers[0].keys[0].shapes = [container];
  await page.addInitScript(
    (p) =>
      localStorage.setItem(
        'splash-recovery-v1',
        JSON.stringify({ project: p, folder: null, manifest: null }),
      ),
    p,
  );
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const before = await page.evaluate(() => localStorage.getItem('splash-recovery-v1'));
  await page.getByLabel('Drawing stage').focus();
  await page.keyboard.press('Control+Enter');
  const dialog = page.getByRole('dialog', { name: 'Test movie', exact: true });
  await expect(page.getByText('WebGL · PixiJS', { exact: true })).toBeVisible();
  const canvas = dialog.locator('canvas');
  const b = (await canvas.boundingBox())!;
  const move = (x: number) =>
    page.mouse.move(b.x + (x * b.width) / p.width, b.y + (125 * b.height) / p.height);
  const pixel = async () => {
    const png = (await canvas.screenshot()).toString('base64');
    return page.evaluate(async (encoded) => {
      const image = new Image();
      image.src = 'data:image/png;base64,' + encoded;
      await image.decode();
      const c = document.createElement('canvas');
      c.width = image.width;
      c.height = image.height;
      const ctx = c.getContext('2d')!;
      ctx.drawImage(image, 0, 0);
      return Array.from(ctx.getImageData((125 * c.width) / 960, (125 * c.height) / 540, 1, 1).data);
    }, png);
  };
  await move(175);
  await expect.poll(pixel).toEqual([255, 0, 0, 255]);
  await move(125);
  await expect.poll(pixel).toEqual([0, 255, 0, 255]);
  await page.mouse.down();
  await expect.poll(pixel).toEqual([0, 0, 255, 255]);
  await move(175);
  await expect.poll(pixel).toEqual([255, 0, 0, 255]);
  await page.mouse.up();
  await expect(dialog.getByText(/Activations:\s*0/)).toBeVisible();
  await move(125);
  await page.mouse.down();
  await page.mouse.up();
  await expect(dialog.getByText(/Activations:\s*1/)).toBeVisible();
  await canvas.focus();
  await page.keyboard.down('Space');
  await expect.poll(pixel).toEqual([0, 0, 255, 255]);
  await page.keyboard.up('Space');
  await expect(dialog.getByText(/Activations:\s*2/)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('splash-recovery-v1')))
    .toBe(before);
});

for (const parentMode of ['graphic', 'movie', 'nested-movie', 'reentry-movie'])
  test(`advancing ${parentMode} parents route affine buttons and cancel observed and skipped reentry`, async ({
    page,
  }) => {
    const p = newProject();
    p.duration = 4;
    p.fps = 1;
    const shape = {
      id: 'a',
      kind: 'rectangle' as const,
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      rotation: 0,
      fill: '#ff0000',
      stroke: '#000000',
      strokeWidth: 0,
      points: [],
    };
    p.symbols = [
      {
        id: 'b',
        name: 'Button',
        width: 100,
        height: 100,
        shapes: [shape],
        buttonStates: { up: 0, over: 1, down: 2, hit: 3 },
        timeline: {
          duration: 4,
          keys: [
            { frame: 1, shapes: [{ ...shape, fill: '#00ff00' }] },
            { frame: 2, shapes: [{ ...shape, fill: '#0000ff' }] },
            { frame: 3, shapes: [{ ...shape, width: 50 }] },
          ],
        },
      },
    ];
    const inner = {
      id: 'inner',
      name: 'Inner static graphic',
      timeline: {
        duration: 4,
        keys: [
          { frame: 2, shapes: [] },
          { frame: 3, shapes: [symbolInstance(p.symbols[0], 0, 0)] },
        ],
      },
      width: 100,
      height: 100,
      shapes: [symbolInstance(p.symbols[0], 0, 0)],
    };
    const outer = {
      id: 'outer',
      name: 'Outer static graphic',
      timeline: { duration: 4, keys: [] },
      width: 100,
      height: 100,
      shapes: [symbolInstance(inner, 0, 0)],
    };
    if (parentMode === 'nested-movie')
      outer.shapes[0].symbolPlayback = { mode: 'movie', firstFrame: 0 };
    p.symbols.push(inner, outer);
    const container = symbolInstance(outer, 100, 100);
    if (parentMode !== 'graphic') container.symbolPlayback = { mode: 'movie', firstFrame: 0 };
    container.transform = [1, 0.2, 0.3, 1];
    p.layers[0].keys[0].shapes = [container];
    if (parentMode === 'reentry-movie') p.layers[0].keys.push({ frame: 2, shapes: [] });
    await page.addInitScript(
      (p) =>
        localStorage.setItem(
          'splash-recovery-v1',
          JSON.stringify({ project: p, folder: null, manifest: null }),
        ),
      p,
    );
    await page.addInitScript(() => {
      const actual = window.requestAnimationFrame.bind(window);
      (window as unknown as { testTime: number }).testTime = 0;
      window.requestAnimationFrame = (cb) =>
        actual(() => cb((window as unknown as { testTime: number }).testTime));
    });
    await page.goto('/');
    await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
    const before = await page.evaluate(() => localStorage.getItem('splash-recovery-v1'));
    await page.getByLabel('Drawing stage').focus();
    await page.keyboard.press('Control+Enter');
    const dialog = page.getByRole('dialog', { name: 'Test movie', exact: true });
    await expect(page.getByText('WebGL · PixiJS', { exact: true })).toBeVisible();
    const canvas = dialog.locator('canvas');
    if (parentMode === 'movie' || parentMode === 'nested-movie')
      await dialog.dispatchEvent('keydown', { key: 'Enter', bubbles: true });
    const b = (await canvas.boundingBox())!;
    const move = (x: number) =>
      page.mouse.move(b.x + (x * b.width) / p.width, b.y + (125 * b.height) / p.height);
    const pixel = async () => {
      const png = (await canvas.screenshot()).toString('base64');
      return page.evaluate(async (encoded) => {
        const image = new Image();
        image.src = 'data:image/png;base64,' + encoded;
        await image.decode();
        const c = document.createElement('canvas');
        c.width = image.width;
        c.height = image.height;
        const ctx = c.getContext('2d')!;
        ctx.drawImage(image, 0, 0);
        return Array.from(
          ctx.getImageData((125 * c.width) / 960, (125 * c.height) / 540, 1, 1).data,
        );
      }, png);
    };
    await move(175);
    await expect.poll(pixel).toEqual([255, 0, 0, 255]);
    await move(125);
    await expect.poll(pixel).toEqual([0, 255, 0, 255]);
    await page.mouse.down();
    await expect.poll(pixel).toEqual([0, 0, 255, 255]);
    await move(175);
    await expect.poll(pixel).toEqual([255, 0, 0, 255]);
    await page.mouse.up();
    await expect(dialog.getByText(/Activations:\s*0/)).toBeVisible();
    await move(125);
    await page.mouse.down();
    await page.mouse.up();
    await expect(dialog.getByText(/Activations:\s*1/)).toBeVisible();
    await canvas.focus();
    await page.keyboard.down('Space');
    await expect.poll(pixel).toEqual([0, 0, 255, 255]);
    await page.keyboard.up('Space');
    await expect(dialog.getByText(/Activations:\s*2/)).toBeVisible();
    await move(125);
    await page.mouse.down();
    await expect.poll(pixel).toEqual([0, 0, 255, 255]);
    await page.evaluate(() => {
      (window as unknown as { testTime: number }).testTime = 2000;
    });
    await expect(dialog.getByText(/Button test:/)).toHaveCount(0);
    await page.mouse.up();
    await page.evaluate(() => {
      (window as unknown as { testTime: number }).testTime = 4000;
    });
    await expect(dialog.getByText(/Activations:\s*2/)).toBeVisible();
    await move(126);
    await page.mouse.down();
    await expect.poll(pixel).toEqual([0, 0, 255, 255]);
    await page.evaluate(() => {
      (window as unknown as { testTime: number }).testTime = 8000;
    });
    await expect.poll(pixel).toEqual([255, 0, 0, 255]);
    await page.mouse.up();
    await expect(dialog.getByText(/Activations:\s*2/)).toBeVisible();
    await canvas.focus();
    await page.keyboard.down('Space');
    await expect.poll(pixel).toEqual([0, 0, 255, 255]);
    await page.evaluate(() => {
      (window as unknown as { testTime: number }).testTime = 12000;
    });
    await expect.poll(pixel).toEqual([255, 0, 0, 255]);
    await page.keyboard.up('Space');
    await expect(dialog.getByText(/Activations:\s*2/)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect
      .poll(() => page.evaluate(() => localStorage.getItem('splash-recovery-v1')))
      .toBe(before);
  });

for (const backend of ['stage', 'export', 'stage-movie', 'export-movie'])
  test(`advancing ${backend} offsets and once poses preserve sibling movie clocks and moving Hit`, async ({
    page,
  }) => {
    const p = newProject();
    p.width = 400;
    p.height = 160;
    p.duration = 8;
    p.fps = 2;
    const art = {
      id: 'paint',
      kind: 'rectangle' as const,
      x: 0,
      y: 0,
      width: 20,
      height: 20,
      rotation: 0,
      fill: '#ff0000',
      stroke: '#000000',
      strokeWidth: 0,
      points: [],
    };
    const button = {
      id: 'button',
      name: 'Moving button',
      width: 20,
      height: 20,
      shapes: [art],
      buttonStates: { up: 0, over: 1, down: 2, hit: 0 },
      timeline: {
        duration: 3,
        keys: [
          { frame: 1, shapes: [{ ...art, fill: '#00ff00' }] },
          { frame: 2, shapes: [{ ...art, fill: '#0000ff' }] },
        ],
      },
    };
    const movie = {
      id: 'movie',
      name: 'Sibling movie',
      width: 20,
      height: 20,
      shapes: [art],
      timeline: {
        duration: 3,
        keys: [
          { frame: 1, shapes: [{ ...art, fill: '#0000ff' }] },
          { frame: 2, shapes: [{ ...art, fill: '#ffff00' }] },
        ],
      },
    };
    const child = { ...symbolInstance(button, 0, 0), id: 'button-child' };
    const sibling = {
      ...symbolInstance(movie, 0, 40),
      id: 'sibling',
      symbolPlayback: { mode: 'movie' as const, firstFrame: 0 },
    };
    const parent = {
      id: 'parent',
      name: 'Advancing parent',
      width: 100,
      height: 80,
      shapes: [child, sibling],
      timeline: {
        duration: 4,
        keys: [
          { frame: 1, shapes: [{ ...child, x: 60 }, sibling] },
          { frame: 2, shapes: [sibling] },
          { frame: 3, shapes: [child, sibling] },
        ],
      },
    };
    p.symbols = [button, movie, parent];
    p.layers[0].keys[0].shapes = [
      {
        ...symbolInstance(parent, 0, 0),
        id: 'loop',
        symbolPlayback: { mode: backend.endsWith('-movie') ? 'movie' : 'loop', firstFrame: 0 },
      },
      {
        ...symbolInstance(parent, 200, 0),
        id: 'once',
        symbolPlayback: { mode: 'once', firstFrame: 1 },
      },
    ];
    const before = JSON.stringify(p);
    const html = exportHTML(p);
    expect(JSON.stringify(p)).toBe(before);
    let saved: string | null = null;
    if (backend.startsWith('export')) {
      await page.evaluate(() => {
        window.requestAnimationFrame = (cb) => {
          (window as unknown as { next: FrameRequestCallback }).next = cb;
          return 1;
        };
      });
      await page.setContent(html);
      await expect
        .poll(() =>
          page.evaluate(() => typeof (window as unknown as { next: FrameRequestCallback }).next),
        )
        .toBe('function');
    } else {
      await page.addInitScript((p) => {
        localStorage.setItem(
          'splash-recovery-v1',
          JSON.stringify({ project: p, folder: null, manifest: null }),
        );
        const actual = window.requestAnimationFrame.bind(window);
        (window as unknown as { testTime: number }).testTime = 0;
        window.requestAnimationFrame = (cb) =>
          actual(() => cb((window as unknown as { testTime: number }).testTime));
      }, p);
      await page.goto('/');
      await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
      saved = await page.evaluate(() => localStorage.getItem('splash-recovery-v1'));
      await page.getByLabel('Drawing stage').focus();
      await page.keyboard.press('Control+Enter');
      await expect(page.getByText('WebGL · PixiJS', { exact: true })).toBeVisible();
    }
    const step = async (time: number) => {
      if (backend.startsWith('export'))
        await page.evaluate(
          (t) => (window as unknown as { next: FrameRequestCallback }).next(t),
          time,
        );
      else
        await page.evaluate(async (t) => {
          (window as unknown as { testTime: number }).testTime = t;
          await new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          );
        }, time);
    };
    const canvas = backend.startsWith('export')
      ? page.locator('canvas')
      : page.getByRole('dialog', { name: 'Test movie', exact: true }).locator('canvas');
    const pixel = async (x: number, y = 10) => {
      const png = (await canvas.screenshot()).toString('base64');
      return page.evaluate(
        async ({ png, x, y }) => {
          const image = new Image();
          image.src = 'data:image/png;base64,' + png;
          await image.decode();
          const c = document.createElement('canvas');
          c.width = image.width;
          c.height = image.height;
          const ctx = c.getContext('2d')!;
          ctx.drawImage(image, 0, 0);
          return Array.from(ctx.getImageData((x * c.width) / 400, (y * c.height) / 160, 1, 1).data);
        },
        { png, x, y },
      );
    };
    const activations = async (count: number) => {
      if (backend.startsWith('export'))
        await expect(canvas).toHaveAttribute('data-activations', String(count));
      else
        await expect(
          page
            .getByRole('dialog', { name: 'Test movie', exact: true })
            .getByText(new RegExp(`Activations:\\s*${count}\\.`)),
        ).toBeVisible();
    };
    const red = [255, 0, 0, 255],
      blue = [0, 0, 255, 255],
      yellow = [255, 255, 0, 255],
      white = [255, 255, 255, 255];
    await step(0);
    expect(await pixel(10)).toEqual(red);
    expect(await pixel(270)).toEqual(red);
    const b = (await canvas.boundingBox())!;
    const move = (x: number) =>
      page.mouse.move(b.x + (x * b.width) / 400, b.y + (10 * b.height) / 160);
    await move(10);
    await page.mouse.down();
    await step(0);
    expect(await pixel(10)).toEqual(blue);
    await step(500);
    await page.mouse.up();
    await activations(0);
    expect(await pixel(10)).toEqual(white);
    expect(await pixel(70)).toEqual(red);
    expect(await pixel(270)).toEqual(white);
    for (const x of [10, 210]) expect(await pixel(x, 50)).toEqual(blue);
    await move(70);
    await page.mouse.down();
    await page.mouse.up();
    await step(500);
    await activations(1);
    await step(1000);
    expect(await pixel(70)).toEqual(white);
    expect(await pixel(210)).toEqual(red);
    for (const x of [10, 210]) expect(await pixel(x, 50)).toEqual(yellow);
    await step(1500);
    expect(await pixel(10)).toEqual(red);
    expect(await pixel(210)).toEqual(red);
    for (const x of [10, 210]) expect(await pixel(x, 50)).toEqual(red);
    await step(2500);
    expect(await pixel(70)).toEqual(red);
    expect(await pixel(210)).toEqual(red);
    for (const x of [10, 210]) expect(await pixel(x, 50)).toEqual(yellow);
    if (!backend.startsWith('export')) {
      await page.keyboard.press('Escape');
      await expect
        .poll(() => page.evaluate(() => localStorage.getItem('splash-recovery-v1')))
        .toBe(saved);
    }
  });

for (const backend of ['export', 'stage'])
  for (const generated of [false, true, 'graphic'] as const)
    test(`${backend} moving movie-parent poses retain button movie time while cancelling stale presses (generated ${generated})`, async ({
      page,
    }) => {
      const p = newProject();
      p.width = 320;
      p.height = 120;
      p.duration = 4;
      p.fps = 2;
      const art = {
        id: 'art',
        kind: 'rectangle' as const,
        x: 0,
        y: 0,
        width: 40,
        height: 40,
        rotation: 0,
        fill: '#ff0000',
        stroke: '#000000',
        strokeWidth: 0,
        points: [],
      };
      const leaf = {
        id: 'leaf',
        name: 'Leaf',
        width: 40,
        height: 40,
        shapes: [art],
        timeline: {
          duration: 3,
          keys: [
            { frame: 1, shapes: [{ ...art, fill: '#0000ff' }] },
            { frame: 2, shapes: [{ ...art, fill: '#ffff00' }] },
          ],
        },
      };
      const animation = {
        ...symbolInstance(leaf, 0, 0),
        id: 'animation',
        symbolPlayback: { mode: 'movie' as const, firstFrame: 0 },
      };
      const button = {
        id: 'button',
        name: 'Button',
        width: 40,
        height: 40,
        shapes: [animation],
        buttonStates: { up: 0, over: 0, down: 0, hit: 1 },
        timeline: { duration: 2, keys: [{ frame: 1, shapes: [art] }] },
      };
      const parent = {
        id: 'parent',
        name: 'Parent',
        width: 40,
        height: 40,
        shapes: [{ ...symbolInstance(button, 0, 0), id: 'button-child' }],
      };
      const instance = {
        ...symbolInstance(parent, 20, 20),
        id: 'parent-instance',
        symbolPlayback: { mode: 'movie' as const, firstFrame: 0 },
      };
      p.symbols = [leaf, button, parent];
      p.layers[0].keys = [
        { frame: 0, shapes: [instance] },
        { frame: 1, shapes: [{ ...instance, x: 120 }] },
        { frame: 3, shapes: [instance] },
      ];
      if (generated === 'graphic') {
        const wrapper = {
          id: 'graphic-wrapper',
          name: 'Graphic wrapper',
          width: 40,
          height: 40,
          shapes: [{ ...instance, x: 0, y: 0 }],
        };
        p.symbols.push(wrapper);
        for (const key of p.layers[0].keys) {
          key.shapes[0].symbolId = wrapper.id;
          key.shapes[0].symbolPlayback = { mode: 'loop', firstFrame: 0 };
        }
      }
      if (generated) {
        p.layers[0].keys[1] = { frame: 2, shapes: [{ ...p.layers[0].keys[0].shapes[0], x: 220 }] };
        const endpoints = structuredClone(p.layers[0].keys);
        generateMotionFrames(p, [p.layers[0].id], 0, 2, 'linear');
        expect(p.layers[0].keys.filter((k) => k.frame !== 1)).toEqual(endpoints);
        expect(p.layers[0].keys[1].shapes[0].x).toBe(120);
      }
      const before = JSON.stringify(p),
        html = exportHTML(p);
      expect(JSON.stringify(p)).toBe(before);
      let saved: string | null = null;
      if (backend === 'export') {
        await page.evaluate(() => {
          window.requestAnimationFrame = (cb) => {
            (window as unknown as { next: FrameRequestCallback }).next = cb;
            return 1;
          };
        });
        await page.setContent(html);
        await expect
          .poll(() =>
            page.evaluate(() => typeof (window as unknown as { next: FrameRequestCallback }).next),
          )
          .toBe('function');
      } else {
        await page.addInitScript((p) => {
          localStorage.setItem(
            'splash-recovery-v1',
            JSON.stringify({ project: p, folder: null, manifest: null }),
          );
          const actual = window.requestAnimationFrame.bind(window);
          (window as unknown as { testTime: number }).testTime = 0;
          window.requestAnimationFrame = (cb) =>
            actual(() => cb((window as unknown as { testTime: number }).testTime));
        }, p);
        await page.goto('/');
        await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
        saved = await page.evaluate(() => localStorage.getItem('splash-recovery-v1'));
        await page.getByLabel('Drawing stage').focus();
        await page.keyboard.press('Control+Enter');
        await expect(page.getByText('WebGL · PixiJS', { exact: true })).toBeVisible();
      }
      const step = async (time: number) => {
        if (backend === 'export')
          await page.evaluate(
            (t) => (window as unknown as { next: FrameRequestCallback }).next(t),
            time,
          );
        else
          await page.evaluate(async (t) => {
            (window as unknown as { testTime: number }).testTime = t;
            await new Promise<void>((resolve) =>
              requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
            );
          }, time);
      };
      const canvas =
        backend === 'export'
          ? page.locator('canvas')
          : page.getByRole('dialog', { name: 'Test movie', exact: true }).locator('canvas');
      const noActivation = async () => {
        if (backend === 'export') await expect(canvas).toHaveAttribute('data-activations', '0');
        else
          await expect(
            page
              .getByRole('dialog', { name: 'Test movie', exact: true })
              .getByText(/Activations:\s*0\./),
          ).toBeVisible();
      };
      const pixel = async (x: number) => {
        const png = (await canvas.screenshot()).toString('base64');
        return page.evaluate(
          async ({ png, x }) => {
            const image = new Image();
            image.src = 'data:image/png;base64,' + png;
            await image.decode();
            const c = document.createElement('canvas');
            c.width = image.width;
            c.height = image.height;
            const ctx = c.getContext('2d')!;
            ctx.drawImage(image, 0, 0);
            return Array.from(
              ctx.getImageData((x * c.width) / 320, (30 * c.height) / 120, 1, 1).data,
            );
          },
          { png, x },
        );
      };
      await step(0);
      expect(await pixel(30)).toEqual([255, 0, 0, 255]);
      const box = (await canvas.boundingBox())!;
      await page.mouse.move(box.x + (30 * box.width) / 320, box.y + (30 * box.height) / 120);
      await page.mouse.down();
      await step(0);
      await step(500);
      expect(await pixel(30)).toEqual([255, 255, 255, 255]);
      expect(await pixel(130)).toEqual([0, 0, 255, 255]);
      await page.mouse.up();
      await noActivation();
      await canvas.focus();
      await page.keyboard.down('Space');
      await step(500);
      await step(1500); // Returns to the original compiled pose without restarting its clock.
      expect(await pixel(30)).toEqual([255, 0, 0, 255]);
      await page.keyboard.up('Space');
      await noActivation();
      await step(2000);
      expect(await pixel(30)).toEqual([0, 0, 255, 255]);
      await step(2500);
      expect(await pixel(130)).toEqual([255, 255, 0, 255]);
      if (backend === 'stage') {
        await page.keyboard.press('Escape');
        expect(await page.evaluate(() => localStorage.getItem('splash-recovery-v1'))).toBe(saved);
      }
    });

test('buttons nested inside two button parents route affine Hit and keyboard interactions without edits', async ({
  page,
}) => {
  const p = newProject();
  p.duration = 1;
  const shape = {
    id: 'a',
    kind: 'rectangle' as const,
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    rotation: 0,
    fill: '#ff0000',
    stroke: '#000000',
    strokeWidth: 0,
    points: [],
  };
  p.symbols = [
    {
      id: 'b',
      name: 'Button',
      width: 100,
      height: 100,
      shapes: [shape],
      buttonStates: { up: 0, over: 1, down: 2, hit: 3 },
      timeline: {
        duration: 4,
        keys: [
          { frame: 1, shapes: [{ ...shape, fill: '#00ff00' }] },
          { frame: 2, shapes: [{ ...shape, fill: '#0000ff' }] },
          { frame: 3, shapes: [{ ...shape, width: 50 }] },
        ],
      },
    },
  ];
  const inner = {
    id: 'inner',
    name: 'Inner button',
    buttonStates: { up: 0, over: 0, down: 0, hit: 0 },
    width: 100,
    height: 100,
    shapes: [symbolInstance(p.symbols[0], 0, 0)],
  };
  const outer = {
    id: 'outer',
    name: 'Outer button',
    buttonStates: { up: 0, over: 0, down: 1, hit: 0 },
    timeline: { duration: 2, keys: [{ frame: 1, shapes: [] }] },
    width: 100,
    height: 100,
    shapes: [symbolInstance(inner, 0, 0)],
  };
  p.symbols.push(inner, outer);
  const container = symbolInstance(outer, 100, 100);
  container.transform = [1, 0.2, 0.3, 1];
  p.layers[0].keys[0].shapes = [container];
  await page.addInitScript(
    (p) =>
      localStorage.setItem(
        'splash-recovery-v1',
        JSON.stringify({ project: p, folder: null, manifest: null }),
      ),
    p,
  );
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const before = await page.evaluate(() => localStorage.getItem('splash-recovery-v1'));
  await page.getByLabel('Drawing stage').focus();
  await page.keyboard.press('Control+Enter');
  const dialog = page.getByRole('dialog', { name: 'Test movie', exact: true });
  await expect(page.getByText('WebGL · PixiJS', { exact: true })).toBeVisible();
  const canvas = dialog.locator('canvas');
  const b = (await canvas.boundingBox())!;
  const move = (x: number) =>
    page.mouse.move(b.x + (x * b.width) / p.width, b.y + (125 * b.height) / p.height);
  const pixel = async () => {
    const png = (await canvas.screenshot()).toString('base64');
    return page.evaluate(async (encoded) => {
      const image = new Image();
      image.src = 'data:image/png;base64,' + encoded;
      await image.decode();
      const c = document.createElement('canvas');
      c.width = image.width;
      c.height = image.height;
      const ctx = c.getContext('2d')!;
      ctx.drawImage(image, 0, 0);
      return Array.from(ctx.getImageData((125 * c.width) / 960, (125 * c.height) / 540, 1, 1).data);
    }, png);
  };
  await move(175);
  await expect.poll(pixel).toEqual([255, 0, 0, 255]);
  await move(125);
  await expect.poll(pixel).toEqual([0, 255, 0, 255]);
  await page.mouse.down();
  await expect.poll(pixel).toEqual([0, 0, 255, 255]);
  await move(175);
  await expect.poll(pixel).toEqual([255, 0, 0, 255]);
  await page.mouse.up();
  await expect(dialog.getByText(/Activations:\s*0/)).toBeVisible();
  await move(125);
  await page.mouse.down();
  await page.mouse.up();
  await expect(dialog.getByText(/Activations:\s*1/)).toBeVisible();
  await canvas.focus();
  await page.keyboard.down('Space');
  await expect.poll(pixel).toEqual([0, 0, 255, 255]);
  await page.keyboard.up('Space');
  await expect(dialog.getByText(/Activations:\s*2/)).toBeVisible();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect(dialog.getByText(/Button test: Outer button/)).toBeVisible();
  await page.keyboard.down('Space');
  await expect.poll(pixel).toEqual([255, 255, 255, 255]);
  await page.keyboard.up('Space');
  await expect(dialog.getByText(/Activations:\s*3/)).toBeVisible();
  await expect.poll(pixel).toEqual([255, 0, 0, 255]);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(dialog.getByText(/Button test: Button/)).toBeVisible();
  await page.keyboard.down('Space');
  await expect.poll(pixel).toEqual([0, 0, 255, 255]);
  await page.keyboard.up('Space');
  await expect(dialog.getByText(/Activations:\s*4/)).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem('splash-recovery-v1')))
    .toBe(before);
});

test('exported nested buttons route child Hit, shared states and parent disappearance', async ({
  page,
}) => {
  const p = newProject();
  p.duration = 1;
  const shape = {
    id: 'a',
    kind: 'rectangle' as const,
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    rotation: 0,
    fill: '#ff0000',
    stroke: '#000000',
    strokeWidth: 0,
    points: [],
  };
  p.symbols = [
    {
      id: 'b',
      name: 'Button',
      width: 100,
      height: 100,
      shapes: [shape],
      buttonStates: { up: 0, over: 1, down: 2, hit: 3 },
      timeline: {
        duration: 4,
        keys: [
          { frame: 1, shapes: [{ ...shape, fill: '#00ff00' }] },
          { frame: 2, shapes: [{ ...shape, fill: '#0000ff' }] },
          { frame: 3, shapes: [{ ...shape, width: 50 }] },
        ],
      },
    },
  ];
  const inner = {
    id: 'inner',
    name: 'Inner button',
    buttonStates: { up: 0, over: 0, down: 0, hit: 0 },
    width: 100,
    height: 100,
    shapes: [symbolInstance(p.symbols[0], 0, 0)],
  };
  const outer = {
    id: 'outer',
    name: 'Outer button',
    buttonStates: { up: 0, over: 0, down: 1, hit: 0 },
    timeline: { duration: 2, keys: [{ frame: 1, shapes: [] }] },
    width: 100,
    height: 100,
    shapes: [symbolInstance(inner, 0, 0)],
  };
  p.symbols.push(inner, outer);
  const container = symbolInstance(outer, 100, 100);
  container.transform = [1, 0.2, 0.3, 1];
  p.layers[0].keys[0].shapes = [container];
  const before = JSON.stringify(p);
  await page.setContent(exportHTML(p));
  expect(JSON.stringify(p)).toBe(before);
  const canvas = page.locator('canvas');
  await expect(canvas).toHaveAttribute('data-activations', '0');
  const b = (await canvas.boundingBox())!;
  const move = (x: number) =>
    page.mouse.move(b.x + (x * b.width) / p.width, b.y + (125 * b.height) / p.height);
  const pixel = () =>
    canvas.evaluate((c) =>
      Array.from((c as HTMLCanvasElement).getContext('2d')!.getImageData(125, 125, 1, 1).data),
    );
  await move(125);
  await expect.poll(pixel).toEqual([0, 255, 0, 255]);
  await page.mouse.down();
  await expect.poll(pixel).toEqual([0, 0, 255, 255]);
  await move(175);
  await page.mouse.up();
  await expect(canvas).toHaveAttribute('data-activations', '0');
  await move(125);
  await page.mouse.down();
  await page.mouse.up();
  await expect(canvas).toHaveAttribute('data-activations', '1');
  await canvas.focus();
  await page.keyboard.down('Space');
  await expect.poll(pixel).toEqual([0, 0, 255, 255]);
  await page.keyboard.up('Space');
  await expect(canvas).toHaveAttribute('data-activations', '2');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.down('Space');
  await expect.poll(pixel).toEqual([255, 255, 255, 255]);
  await page.keyboard.up('Space');
  await expect(canvas).toHaveAttribute('data-activations', '3');
  await expect.poll(pixel).toEqual([255, 0, 0, 255]);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.down('Space');
  await expect.poll(pixel).toEqual([0, 0, 255, 255]);
  await page.keyboard.press('Escape');
  await page.keyboard.up('Space');
  await expect(canvas).toHaveAttribute('data-activations', '3');
  await expect.poll(pixel).toEqual([255, 0, 0, 255]);
});

for (const target of ['stage', 'export'])
  test(`${target} routes buttons through two movies inside a button state with paused-root reentry cancellation`, async ({
    page,
  }) => {
    const p = newProject();
    p.duration = 1;
    const shape = {
      id: 'a',
      kind: 'rectangle' as const,
      x: 0,
      y: 0,
      width: 100,
      height: 100,
      rotation: 0,
      fill: '#ff0000',
      stroke: '#000000',
      strokeWidth: 0,
      points: [],
    };
    p.symbols = [
      {
        id: 'b',
        name: 'Button',
        width: 100,
        height: 100,
        shapes: [shape],
        buttonStates: { up: 0, over: 1, down: 2, hit: 3 },
        timeline: {
          duration: 4,
          keys: [
            { frame: 1, shapes: [{ ...shape, fill: '#00ff00' }] },
            { frame: 2, shapes: [{ ...shape, fill: '#0000ff' }] },
            { frame: 3, shapes: [{ ...shape, width: 50 }] },
          ],
        },
      },
    ];
    const inner = {
      id: 'inner',
      name: 'Inner button',
      buttonStates: { up: 0, over: 0, down: 0, hit: 0 },
      width: 100,
      height: 100,
      shapes: [symbolInstance(p.symbols[0], 0, 0)],
    };
    const outer = {
      id: 'outer',
      name: 'Outer button',
      buttonStates: { up: 0, over: 0, down: 1, hit: 0 },
      timeline: { duration: 2, keys: [{ frame: 1, shapes: [] }] },
      width: 100,
      height: 100,
      shapes: [symbolInstance(inner, 0, 0)],
    };
    p.symbols.push(inner, outer);
    const container = symbolInstance(outer, 100, 100);
    container.transform = [1, 0.2, 0.3, 1];
    p.layers[0].keys[0].shapes = [container];
    const innerDefinition = p.symbols.find((d) => d.id === 'inner')!;
    innerDefinition.buttonStates = undefined;
    const middle = {
      id: 'middle',
      name: 'Middle movie',
      width: 100,
      height: 100,
      shapes: innerDefinition.shapes,
      timeline: { duration: 4, keys: [{ frame: 2, shapes: [] }] },
    };
    p.symbols.push(middle);
    innerDefinition.shapes = [
      { ...symbolInstance(middle, 0, 0), symbolPlayback: { mode: 'movie', firstFrame: 0 } },
    ];
    outer.shapes[0].symbolPlayback = { mode: 'movie', firstFrame: 0 };
    p.fps = 2;
    await page.addInitScript((p) => {
      localStorage.setItem(
        'splash-recovery-v1',
        JSON.stringify({ project: p, folder: null, manifest: null }),
      );
      const actual = window.requestAnimationFrame.bind(window);
      (window as unknown as { testTime: number }).testTime = 0;
      window.requestAnimationFrame = (cb) =>
        actual(() => cb((window as unknown as { testTime: number }).testTime));
    }, p);
    await page.goto('/');
    await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
    const before = await page.evaluate(() => localStorage.getItem('splash-recovery-v1'));
    const dialog = page.getByRole('dialog', { name: 'Test movie', exact: true });
    if (target === 'stage') {
      await page.getByLabel('Drawing stage').focus();
      await page.keyboard.press('Control+Enter');
      await expect(page.getByText('WebGL · PixiJS', { exact: true })).toBeVisible();
    } else await page.setContent(exportHTML(p));
    const canvas = target === 'stage' ? dialog.locator('canvas') : page.locator('canvas'),
      bounds = (await canvas.boundingBox())!;
    const activations = async (count: number) => {
      if (target === 'stage')
        await expect(dialog.getByText(new RegExp('Activations:\\s*' + count))).toBeVisible();
      else await expect(canvas).toHaveAttribute('data-activations', String(count));
    };
    const step = async (time: number) =>
      page.evaluate(async (t) => {
        (window as unknown as { testTime: number }).testTime = t;
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
      }, time);
    const move = () =>
      page.mouse.move(
        bounds.x + (125 * bounds.width) / p.width,
        bounds.y + (125 * bounds.height) / p.height,
      );
    const pixel = async () => {
      const png = (await canvas.screenshot()).toString('base64');
      return page.evaluate(async (png) => {
        const image = new Image();
        image.src = 'data:image/png;base64,' + png;
        await image.decode();
        const c = document.createElement('canvas');
        c.width = image.width;
        c.height = image.height;
        const ctx = c.getContext('2d')!;
        ctx.drawImage(image, 0, 0);
        return Array.from(
          ctx.getImageData((125 * c.width) / 960, (125 * c.height) / 540, 1, 1).data,
        );
      }, png);
    };
    await move();
    await expect.poll(pixel).toEqual([0, 255, 0, 255]);
    await page.mouse.down();
    await expect.poll(pixel).toEqual([0, 0, 255, 255]);
    await step(1000);
    await expect.poll(pixel).toEqual([255, 255, 255, 255]);
    await step(2000);
    await expect.poll(pixel).toEqual([255, 0, 0, 255]);
    await page.mouse.up();
    await activations(0);
    await move();
    await page.mouse.down();
    await page.mouse.up();
    await activations(1);
    await canvas.focus();
    await page.keyboard.down('Space');
    await expect.poll(pixel).toEqual([0, 0, 255, 255]);
    await step(4000);
    await expect.poll(pixel).toEqual([255, 0, 0, 255]);
    await page.keyboard.up('Space');
    await activations(1);
    await move();
    await page.mouse.down();
    await page.mouse.up();
    await activations(2);
    // Outside the child Hit but inside the parent's Hit: changing the parent
    // mapping removes its state movies, then Up starts a fresh descendant session.
    await page.mouse.move(
      bounds.x + (180 * bounds.width) / p.width,
      bounds.y + (125 * bounds.height) / p.height,
    );
    await page.mouse.down();
    await expect.poll(pixel).toEqual([255, 255, 255, 255]);
    await page.mouse.up();
    await activations(3);
    await expect.poll(pixel).toEqual([255, 0, 0, 255]);
    await step(5000);
    await expect.poll(pixel).toEqual([255, 255, 255, 255]);
    await page.keyboard.press('Escape');
    expect(await page.evaluate(() => localStorage.getItem('splash-recovery-v1'))).toBe(before);
  });
