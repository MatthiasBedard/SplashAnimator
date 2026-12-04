import { useSceneAudioWorkspace } from '../scene-audio-workspace';
import { openTimelineAudioMenu } from '../timeline-audio-menu';
import { showAudioClipSection } from '../audio-clip-section';
import {audioTailFixture,removeArtworkTail,removeFramesBeforeAudio,shiftedAudioTailFixture} from '../audio-tail-removal';
import {audioClippingFixture,reduceDraftClipping,rejectClippedAudioExport} from '../audio-reduce-clipping';
import {dropAudioOnStage,dropFlacOnTimeline,expectAudioImportComplete,importAudioIntoLibraryFolder,dropLibraryAudioBatch,dropAudioBatch} from '../audio-file-drop';
import { prepareSelectedAudioExport } from '../e2e/export-settings';
import {flacWithoutSampleTotal} from '../flac-fixture';
import {duplicateAudioClipFromTimeline,moveAudioClipFromTimeline} from '../audio-clip-position';
import {audioFadeFixture,applyAudioFadePreset,trimAudioWaveform} from '../audio-fade-preset';
import {dragCurveWithAnotherContact,dragCurveWithPen} from '../audio-envelope-pointer';
import { changeKeyframeClipVolume, keyframeAudioFixture, keyframeVolumeFixture, placeSoundAtSelectedKeyframe, removeSoundAtSelectedKeyframe } from '../keyframe-audio';
import { audioAssetStopFixture, audioClipStopFixture, stopClipDuringRepeat, stopSoundAcrossLayers, verifyStoppedWaveform } from '../audio-clip-stop';
import { enableTimelineStarts, timelineStartFixture } from '../audio-timeline-start';
import {stereoTimelineWaveformFixture,verifyStereoTimelineWaveform,timelineAudioStateFixture,timelineMixControlFixture,toggleTimelineClipMix,unavailableLayerAudioFixture,prepareRangeBeforeMissingAudio,prepareRangeWithManualWav,verifyPartialLayerWaveforms,verifyTimelineAudioState} from '../timeline-audio-state';
import {denseEnvelopeWaveformFixture,mixedRateEnvelopeWaveformFixture,repeatWaveformFixture,selectedHighRateOpusFixture,streamExportFixture,verifyStreamOpus,verifyStreamWav,verifyDenseEnvelopeWaveforms,verifyDenseEnvelopeWav,verifyRepeatWaveform} from '../timeline-audio-repeats';
import {prepareHalfRateAudio,verifyPcm24Export,verifyPcm24Selection,verifyPcm8Export,verifyQuarterRateAudio} from '../audio-preview-rate';
import { expect, test, type Page } from '@playwright/test';
import { decodePcm16Wav } from '../../packages/audio/src/wav';
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readdir, readFile, rename, rm, unlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import {
  newProject,
  newLayer,
  setAudioClips,
  type Project,
  type SymbolDefinition,
  type SymbolAudioClip,
  type Vector,
} from '../../packages/document/src';
import { NodeDirectoryStore } from '../../packages/document/src/node-store';
import { MAX_AUDIO_FILE_BYTES } from '../../packages/document/src/audio-limits';
import { largeDistinctAudioFixture } from '../timeline-audio-state';
import { loadProject, saveProject } from '../../packages/document/src/storage';
import { symbolInstance } from '../../packages/geometry/src/symbols';
import { addDenseTimeline, denseDrawingProject } from '../e2e/dense-drawing-project';
import { expectSource, fillSource, sourceEditor } from '../e2e/monaco-source';
import { auFixture } from '../au-fixture';
import { appleDoubleSoundDesignerFixture, macBinarySoundDesignerFixture, soundDesignerFixture, splitSoundDesignerFixture } from '../sound-designer-fixture';
import { pcm32WavFixture, float32WavFixture, pcm8WavFixture, pcm16WavFixture, pcm24WavFixture, extensibleWavFixture, g711WavFixture, rifxWavFixture, rf64WavFixture, bw64WavFixture } from '../wav-fixture';
import { g711AifcFixture, float32AifcFixture, float64AifcFixture, pcm32AiffFixture, pcmAifcFixture, leftAlignedAiffFixture, pcm8AiffFixture, pcm24AiffFixture, taggedPcmAifcFixture, unsignedPcmAifcFixture, withAiffChannelTag, blockAlignedAiffFixture, adp4AifcFixture } from '../aiff-fixture';
import { applyChannelPreset, stereoChannelPresetFixture, timelinePanFixture, verifyTimelinePanPlayback } from '../timeline-pan-playback';
import { highRateClipAuditionFixture, playHighRateClipAudition, prepareHighRateClipAudition, timelineClipAuditionFixture, verifyTimelineClipAudition } from '../timeline-clip-audition';
import { findLibrarySoundUses, librarySoundUsesFixture, libraryAudioPlacementFixture, placeLibraryAudioAtCell, placeLibraryAudioSelection, verifyLibraryAudioMix } from '../library-audio-placement';
import { installMovieAudioClock, addRememberedEventArtwork, testMovieAudioFixture, testMovieAuthoredStopFixture, testMovieEventFixture, testMovieStartFixture, verifyMovieAuthoredStop, verifyMovieDynamicStart, verifyMovieEventTail, verifyMovieLoopEvent, verifyTestMovieAudio } from '../test-movie-audio';
import { webExportData } from '../e2e/web-export-files';
import { gradientTransformFixture, verifyGradientRamp, verifyGradientTransform } from '../gradient-transform-workflow';
import { buttonSoundFixture, movieButtonSoundFixture, openButtonSoundTools, verifyButtonSoundAuthoring, verifyMovieButtonSounds, verifyPublishedButtonSounds } from '../button-sound';
import { symbolAudioPlacementFixture, moveAndDuplicateSymbolAudio, expectSymbolAudioPlacement, previewSymbolAudioClip, overlappingSymbolAudioFixture, removeSymbolAudioClip, expectSymbolAudioRemoval, editOverlappingSymbolAudioClip, expectEditedSymbolAudioClip, symbolAudioMixFixture, soloSymbolAudioClip, expectSymbolAudioSolo, symbolAudioCutBounds, symbolAudioCutFixture, expectSymbolAudioCut, cutSymbolAudio, symbolLibraryDropFixture, librarySymbolPlaybackFixture, playSymbolAudioFromLibraryTimeline, playSharedSymbolAudio, verifySymbolLibraryDrop, symbolLibraryLayersFixture, placeLibrarySoundsOnSeparateSymbolLayers, expectLibrarySoundsOnSeparateSymbolLayers, librarySoundTestFixture, openSymbolLibrarySoundTest, placeLibrarySoundFromSymbolStageAndFrameMenu, importAudioIntoSymbol, symbolKeyframeSoundFixture, editSoundInSymbolKeyframe, authorSymbolClipEffects, expectedSymbolClipEffectsSample, symbolClipEffectsFixture, publishedMovieTimelineEventFixture, verifyPublishedMovieTimelineEvents, verifyLoopMovieClipLocalEvents, movieTimelineStartStopFixture, verifyMovieTimelineStartStop, authorMovieTimelineEvent, movieTimelineEventFixture, verifyMovieTimelineEvents, loopMovieClipFixture, verifyLoopMovieClipAudio, verifyLoopMovieClipEvents, verifyPublishedMovieLoop, verifyPublishedMovieOnePass, movieLocalOnePassFixture, verifyPublishedMovieLocalOnePass, moveMovieSoundToGraphic, verifyPublishedMovieSoundtrack, sceneMovieLayerWaveformFixture, verifyNoPlacedSoundWaveforms, sceneMovieWaveformFixture, verifyMovieClipWaveform, verifyMovieClipAudioPreview, sceneMovieSoundtrackFixture, nestedGraphicAudioFixture, verifyNestedSymbolAudio, graphicVideoAudioFixture, sceneGraphicAudioFixture, sceneGraphicWaveformFixture, sceneLayerGraphicWaveformFixture, symbolWaveformFixture, verifyGraphicSoundtrackWav, verifyPublishedGraphicSoundtrack, verifySceneGraphicAudio, verifySceneGraphicWaveform, verifySceneLayerGraphicWaveform, verifySymbolWaveforms } from '../symbol-timeline-audio';

const exec = promisify(execFile);
const binary = process.env.SPLASH_NATIVE_PROJECT_TEST_EXE;
const license = process.env.SPLASH_NATIVE_PROJECT_TEST_LICENSE_FILE;
const fixtureName = 'Native project acceptance';

for (const scope of ['scene', 'symbol'] as const)
test(scope === 'symbol'
  ? 'Windows saves and reopens a large symbol audio timeline and exports the edited range'
  : 'Windows saves and reopens a large audio timeline and exports the edited range', async ({ playwright }, testInfo) => {
  test.skip(process.platform !== 'win32' || !binary || !license, 'Requires the packaged Windows editor and fixture license.');
  await mkdir(testInfo.outputDir, { recursive: true });
  const root = await mkdtemp(path.join(testInfo.outputDir, 'native-'));
  let app: Awaited<ReturnType<typeof launchNative>> | undefined;
  try {
    const { project, lateFrame, level } = largeDistinctAudioFixture(fixtureName);
    const editingSymbol = scope === 'symbol';
    const savedProject = editingSymbol ? buttonSoundFixture(fixtureName).project : project;
    if (editingSymbol) {
      const symbol = savedProject.symbols![0];
      delete symbol.buttonStates;
      const audioClips = project.audioClips!.filter((clip): clip is SymbolAudioClip => clip.layerId !== undefined);
      expect(audioClips).toHaveLength(768);
      symbol.timeline = { duration: project.duration, keys: [], layers: project.layers, audioClips };
      savedProject.fps = project.fps;
      savedProject.schemaVersion = 77;
      savedProject.assets = project.assets;
    }
    const folder = path.join(root, fixtureName + '.spl');
    await mkdir(folder);
    const store = new NodeDirectoryStore(folder);
    const files = project.assets.map((_, row) => pcm16WavFixture([Array<number>(400).fill(level(row))]));
    for (const [row, asset] of project.assets.entries()) await store.writeNewAudio(asset.path, files[row]);
    await saveProject(store, savedProject, null);
    app = await launchNative(playwright.chromium, root, 'audio-timeline-profile', useSceneAudioWorkspace);
    const { page, owner } = app;
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.getByRole('button', { name: 'Open editor', exact: true }).click();
    await page.getByRole('button', { name: 'Help', exact: true }).click();
    await page.getByRole('button', { name: 'Register…', exact: true }).click();
    const registration = page.getByRole('dialog', { name: 'Register Splash Animator', exact: true });
    const code = registration.getByLabel('Signed license code');
    await expect(code.or(registration.getByRole('button', { name: 'Replace license', exact: true }))).toBeVisible();
    if (await code.isVisible()) {
      await code.fill(await readFile(license!, 'utf8'));
      await registration.getByRole('button', { name: 'Register license', exact: true }).click();
      await expect(registration.getByRole('status')).toContainText('License registered.');
    }
    await page.keyboard.press('Escape');
    const timeline = page.getByLabel('Timeline frames', { exact: true });
    const mix = page.locator('[data-waveform-state]');
    const overlay = page.getByRole('img', { name: editingSymbol ? 'Symbol timeline layer audio waveforms' : 'Timeline layer audio waveforms', exact: true });
    const wave = overlay.locator(`[data-layer-audio="${project.layers[95].id}"] [data-layer-audio-samples]`);
    const volume = page.getByLabel('Volume (%) for Tone 96', { exact: true });
    const openLateRange = async () => {
      await openNativeProject(app!, folder);
      if (editingSymbol) await openButtonSoundTools(page);
      await expect(mix).toHaveAttribute('data-waveform-state', 'ready');
      await page.getByLabel('Timeline scroll', { exact: true }).evaluate((element, frame) => { element.scrollLeft = frame * 18; }, lateFrame);
      await expect(overlay).toHaveAttribute('data-start-frame', String(lateFrame));
      await expect(overlay).toHaveAttribute('data-layer-audio-state', 'ready');
      await expect(wave).toHaveAttribute('d', /^M0\.5,/);
      await timeline.click({ position: { x: 8, y: 40 } });
    };
    await openLateRange();
    await expect(volume).toHaveValue('12.5');
    const originalWave = (await wave.getAttribute('d'))!;
    await volume.fill('25');
    await volume.press('Tab');
    await expect(wave).not.toHaveAttribute('d', originalWave);
    await expect(wave).toHaveAttribute('d', /^M0\.5,/);
    const editedWave = (await wave.getAttribute('d'))!;
    project.audioClips!.find(clip => clip.id === 'clip-95-0')!.gain = .25;
    if (editingSymbol) {
      await page.getByRole('button', { name: 'Save and return to scene', exact: true }).click();
      await page.keyboard.press('Control+s');
    } else await timeline.press('Control+s');
    await expect.poll(async () => (await loadProject(store)).project).toEqual(savedProject);
    await page.getByRole('button', { name: 'Close ' + fixtureName, exact: true }).click();
    await openLateRange();
    await expect(volume).toHaveValue('25');
    await expect(wave).toHaveAttribute('d', editedWave);
    await page.evaluate(() => Reflect.set(window, 'showSaveFilePicker', undefined));
    await page.getByRole('button', { name: 'Control', exact: true }).click();
    await page.getByRole('button', { name: 'Preview saved audio...', exact: true }).click();
    const preview = page.getByRole('dialog', { name: 'Preview audio', exact: true });
    await preview.getByLabel('Use project folder WAV files').check();
    await preview.getByLabel('Audio output sample rate').selectOption('8000');
    await preview.getByLabel('Audio range first frame').fill(String(lateFrame + 1));
    await preview.getByLabel('Audio range last frame').fill(String(lateFrame + 1));
    await preview.getByRole('button', { name: 'Prepare audio', exact: true }).click();
    await expect(preview.getByText(/Audio prepared\. Playback starts/)).toBeVisible();
    const save = preview.getByRole('button', { name: 'Save prepared WAV to file...', exact: true });
    await Promise.all([selectFolder(owner, 'Save WAV audio', root), save.click()]);
    await expect(preview.getByRole('status')).toContainText('WAV file saved.');
    const exported = await readFile(path.join(root, 'splash-audio.wav'));
    const expected = project.assets.slice(84).reduce((sum, _, index) => sum + level(index + 84) / 8, level(95) / 8);
    expect(decodePcm16Wav(exported)).toEqual({ sampleRate: 8000, frames: 400,
      channels: [new Float32Array(400).fill(expected / 32768)] });
    await writeFile(testInfo.outputPath('native-reopened-range.wav'), exported);
    await preview.getByRole('button', { name: 'Close dialog', exact: true }).click();
    const seek = page.getByRole('slider', { name: 'Audio waveform timeline position', exact: true });
    const audition = page.getByRole('button', { name: 'Audition timeline seeking', exact: true });
    await page.evaluate(() => {
      const Base = window.AudioContext;
      const contexts: AudioContext[] = [];
      const sources: AudioBufferSourceNode[] = [];
      Reflect.set(window, 'largeTimelineAuditions', () => ({
        count: sources.length,
        closed: contexts.every(context => context.state === 'closed'),
        buffers: sources.map(source => {
          const buffer = source.buffer!;
          const center = Math.floor(buffer.length / 2);
          return {
            frames: buffer.length,
            rate: buffer.sampleRate,
            levels: Array.from({ length: buffer.numberOfChannels }, (_, channel) => buffer.getChannelData(channel)[center]),
          };
        }),
      }));
      window.AudioContext = class extends Base {
        constructor(options?: AudioContextOptions) { super(options); contexts.push(this); }
        override createBufferSource() {
          const source = super.createBufferSource();
          sources.push(source);
          return source;
        }
      };
    });
    await audition.click();
    await expect(audition).toHaveAttribute('data-audition-ready', 'true');
    const auditions = () => page.evaluate(() => Reflect.get(window, 'largeTimelineAuditions')() as {
      count: number; closed: boolean; buffers: { frames: number; rate: number; levels: number[] }[];
    });
    const box = (await seek.boundingBox())!;
    const point = (column: number, y = box.y + box.height / 2) => ({ x: box.x + column * 18 + 9, y });
    const selectFrame = (column: number) => expect(seek).toHaveAttribute('aria-valuenow', String(lateFrame + column + 1));
    await seek.evaluate(element => {
      const pointerTypes: string[] = [];
      Reflect.set(window, 'nativeSeekPointerTypes', pointerTypes);
      element.addEventListener('pointerdown', event => pointerTypes.push((event as PointerEvent).pointerType));
    });
    const session = await page.context().newCDPSession(page);
    try {
      await session.send('Emulation.setTouchEmulationEnabled', { enabled: true });
      await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point(1)] });
      await selectFrame(1);
      await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...point(1, box.y + 8), x: point(1).x + 3 }] });
      expect((await auditions()).count).toBe(1);
      await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [point(3, box.y - 10)] });
      await selectFrame(3);
      expect((await auditions()).count).toBe(2);
      await session.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
      await expect.poll(auditions).toMatchObject({ count: 2, closed: true });
      await session.send('Emulation.setTouchEmulationEnabled', { enabled: false });

      await session.send('Input.dispatchMouseEvent', {
        type: 'mousePressed', ...point(2), button: 'left', buttons: 1, clickCount: 1, pointerType: 'pen', force: .4,
      });
      await selectFrame(2);
      await session.send('Input.dispatchMouseEvent', {
        type: 'mouseMoved', ...point(2, box.y + 8), buttons: 1, pointerType: 'pen', force: .4,
      });
      expect((await auditions()).count).toBe(3);
      await session.send('Input.dispatchMouseEvent', {
        type: 'mouseMoved', ...point(0, box.y - 10), buttons: 1, pointerType: 'pen', force: .4,
      });
      await selectFrame(0);
      await session.send('Input.dispatchMouseEvent', {
        type: 'mouseReleased', ...point(0, box.y - 10), button: 'left', clickCount: 1, pointerType: 'pen',
      });
      await session.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point(5), pointerType: 'pen' });
      await selectFrame(0);
    } finally {
      await session.send('Emulation.setTouchEmulationEnabled', { enabled: false });
      await session.detach();
    }
    expect(await page.evaluate(() => Reflect.get(window, 'nativeSeekPointerTypes'))).toEqual(['touch', 'pen']);
    await expect.poll(auditions).toMatchObject({ count: 4, closed: true });
    const { buffers } = await auditions();
    expect(buffers.slice(0, 3)).toEqual(Array.from({ length: 3 }, () => ({ frames: 2400, rate: 48000, levels: [0, 0] })));
    expect(buffers[3]).toMatchObject({ frames: 2400, rate: 48000 });
    expect(buffers[3].levels).toHaveLength(2);
    for (const level of buffers[3].levels) expect(level).toBeCloseTo(expected / 32768, 4);
    await expect(overlay).toHaveAttribute('data-start-frame', String(lateFrame));
    await expect(wave).toHaveAttribute('d', editedWave);
    expect((await loadProject(store)).project).toEqual(savedProject);
    for (const [row, asset] of project.assets.entries()) expect(await store.readAudio(asset.path)).toEqual(files[row]);
  } finally {
    await app?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('Windows Gradient ramp and Gradient Transform edit paint independently', async ({ playwright }) => {
  test.skip(process.platform !== 'win32' || !binary, 'Requires the packaged Windows editor.');
  const root = await mkdtemp(path.join(tmpdir(), 'splash-gradient-transform-'));
  let app: Awaited<ReturnType<typeof launchNative>> | undefined;
  try {
    const project = gradientTransformFixture(fixtureName);
    const folder = path.join(root, project.name + '.spl');
    await mkdir(folder);
    const store = new NodeDirectoryStore(folder);
    await saveProject(store, project, null);
    app = await launchNative(playwright.chromium, root, 'gradient-transform');
    await app.page.setViewportSize({ width: 1440, height: 1000 });
    await app.page.getByRole('button', { name: 'Open editor', exact: true }).click();
    await openNativeProject(app, folder);
    await verifyGradientRamp(app.page, project);
    await verifyGradientTransform(app.page, project);
  } finally {
    await app?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

for (const startStop of [false, true]) test(
  startStop ? 'Windows plays Movie Clip Start and Stop sounds' : 'Windows authors and plays independent Movie Clip Event sounds',
  async ({ playwright }) => {
  test.skip(process.platform !== 'win32' || !binary || !license, 'Requires the packaged Windows editor and fixture license.');
  const root = await mkdtemp(path.join(tmpdir(), 'splash-movie-local-events-'));
  let app: Awaited<ReturnType<typeof launchNative>> | undefined;
  try {
    const { project, path: audioPath, bytes } = startStop
      ? movieTimelineStartStopFixture(fixtureName) : movieTimelineEventFixture(fixtureName, false);
    const folder = path.join(root, `${project.name}.spl`);
    await mkdir(folder);
    const store = new NodeDirectoryStore(folder);
    await store.writeNewAudio(audioPath, bytes);
    await saveProject(store, project, null);
    app = await launchNative(playwright.chromium, root, 'movie-local-events', useSceneAudioWorkspace);
    await app.page.setViewportSize({ width: 1440, height: 1000 });
    await app.page.getByRole('button', { name: 'Open editor', exact: true }).click();
    await app.page.getByRole('button', { name: 'Help', exact: true }).click();
    await app.page.getByRole('button', { name: 'Register…', exact: true }).click();
    const registration = app.page.getByRole('dialog', { name: 'Register Splash Animator', exact: true });
    const code = registration.getByLabel('Signed license code');
    const replace = registration.getByRole('button', { name: 'Replace license', exact: true });
    await expect(code.or(replace)).toBeVisible();
    if (await code.isVisible()) {
      await code.fill(await readFile(license!, 'utf8'));
      await registration.getByRole('button', { name: 'Register license', exact: true }).click();
      await expect(registration.getByRole('status')).toContainText('License registered.');
    }
    await app.page.keyboard.press('Escape');
    await openNativeProject(app, folder);
    if (!startStop) await authorMovieTimelineEvent(app.page);
    await expect(app.page.locator('[data-waveform-samples]')).toHaveAttribute('d', /^M/);
    await (startStop ? verifyMovieTimelineStartStop : verifyMovieTimelineEvents)(app.page);
    await app.page.keyboard.press('Control+s');
    await expect.poll(async () => (await loadProject(store)).project.symbols![0].timeline!.audioClips!
      .map(clip => [clip.startMode, clip.playbackFrames]))
      .toEqual(startStop ? [['event', 2], ['if-idle', 1]] : [['event', undefined]]);
    await app.page.getByRole('button', { name: 'Close ' + fixtureName, exact: true }).click();
    await openNativeProject(app, folder);
    const workspace = await openButtonSoundTools(app.page);
    await workspace.getByLabel('Timeline frames', { exact: true }).click({ position: { x: startStop ? 27 : 9, y: 38 } });
    const sound = workspace.getByRole('region', { name: 'Keyframe sound', exact: true });
    await expect(sound.getByLabel('Sound sync for Beep', { exact: true })).toHaveValue(startStop ? 'if-idle' : 'event');
    expect(await store.readAudio(audioPath)).toEqual(bytes);
  } finally {
    await app?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('Windows Test Movie loops Movie Clip-local Event cues', async ({ playwright }) => {
  test.skip(process.platform !== 'win32' || !binary, 'Requires the packaged Windows editor.');
  const root = await mkdtemp(path.join(tmpdir(), 'splash-movie-local-event-loop-'));
  let app: Awaited<ReturnType<typeof launchNative>> | undefined;
  try {
    const { project, path: audioPath, bytes } = movieTimelineEventFixture(fixtureName);
    const folder = path.join(root, `${project.name}.spl`);
    await mkdir(folder);
    const store = new NodeDirectoryStore(folder);
    await store.writeNewAudio(audioPath, bytes);
    await saveProject(store, project, null);
    app = await launchNative(playwright.chromium, root, 'movie-local-event-loop', useSceneAudioWorkspace);
    await app.page.getByRole('button', { name: 'Open editor', exact: true }).click();
    await openNativeProject(app, folder);
    await expect(app.page.locator('[data-waveform-samples]')).toHaveAttribute('d', /^M/);
    await verifyLoopMovieClipLocalEvents(app.page);
    expect((await loadProject(store)).project).toEqual(project);
    expect(await store.readAudio(audioPath)).toEqual(bytes);
  } finally {
    await app?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('Windows keeps Movie Clip waveforms off the parent scene', async ({ playwright }) => {
  test.skip(process.platform !== 'win32' || !binary, 'Requires the packaged Windows editor.');
  const root = await mkdtemp(path.join(tmpdir(), 'splash-movie-layer-waveform-'));
  let app: Awaited<ReturnType<typeof launchNative>> | undefined;
  try {
    const { project, path: assetPath, distantPath, bytes } = sceneMovieLayerWaveformFixture(fixtureName);
    const folder = path.join(root, `${project.name}.spl`);
    await mkdir(folder);
    const store = new NodeDirectoryStore(folder);
    await store.writeNewAudio(assetPath, bytes);
    await store.writeNewAudio(distantPath, bytes);
    await saveProject(store, project, null);
    app = await launchNative(playwright.chromium, root, 'movie-layer-waveform', useSceneAudioWorkspace);
    await app.page.setViewportSize({ width: 1440, height: 1000 });
    await app.page.getByRole('button', { name: 'Open editor', exact: true }).click();
    await openNativeProject(app, folder);
    await verifyNoPlacedSoundWaveforms(app.page);
    expect((await loadProject(store)).project).toEqual(project);
    expect(await store.readAudio(assetPath)).toEqual(bytes);
    expect(await store.readAudio(distantPath)).toEqual(bytes);
  } finally {
    await app?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('Windows auditions Movie Clip sound with an empty parent waveform', async ({ playwright }) => {
  test.skip(process.platform !== 'win32' || !binary, 'Requires the packaged Windows editor.');
  const root = await mkdtemp(path.join(tmpdir(), 'splash-movie-waveform-'));
  let app: Awaited<ReturnType<typeof launchNative>> | undefined;
  try {
    const { project, path: assetPath, distantPath, bytes } = sceneMovieWaveformFixture(fixtureName);
    const folder = path.join(root, `${project.name}.spl`);
    await mkdir(folder);
    const store = new NodeDirectoryStore(folder);
    await store.writeNewAudio(assetPath, bytes);
    await store.writeNewAudio(distantPath, bytes);
    await saveProject(store, project, null);
    app = await launchNative(playwright.chromium, root, 'movie-waveform', useSceneAudioWorkspace);
    await app.page.setViewportSize({ width: 1440, height: 1000 });
    await app.page.getByRole('button', { name: 'Open editor', exact: true }).click();
    await openNativeProject(app, folder);
    await verifyMovieClipWaveform(app.page);
    expect((await loadProject(store)).project).toEqual(project);
    expect(await store.readAudio(assetPath)).toEqual(bytes);
    expect(await store.readAudio(distantPath)).toEqual(bytes);
  } finally {
    await app?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

for (const independent of [false, true]) test(independent
  ? 'Windows Test Movie continuously loops Movie Clip audio with independent Event and Start'
  : 'Windows Test Movie continuously loops Movie Clip audio across scene wraps', async ({ playwright }) => {
  test.skip(process.platform !== 'win32' || !binary, 'Requires the packaged Windows editor.');
  const root = await mkdtemp(path.join(tmpdir(), 'splash-movie-audio-loop-'));
  let app: Awaited<ReturnType<typeof launchNative>> | undefined;
  try {
    const { project, path: assetPath, bytes, samples } = loopMovieClipFixture(fixtureName, independent);
    const folder = path.join(root, `${project.name}.spl`);
    await mkdir(folder);
    const store = new NodeDirectoryStore(folder);
    await store.writeNewAudio(assetPath, bytes);
    await saveProject(store, project, null);
    app = await launchNative(playwright.chromium, root, 'movie-audio-loop', useSceneAudioWorkspace);
    await app.page.getByRole('button', { name: 'Open editor', exact: true }).click();
    await openNativeProject(app, folder);
    if (independent) await verifyLoopMovieClipEvents(app.page, samples);
    else await verifyLoopMovieClipAudio(app.page, samples);
    expect((await loadProject(store)).project).toEqual(project);
    expect(await store.readAudio(assetPath)).toEqual(bytes);
  } finally {
    await app?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

for (const routing of ['Movie Clip', 'Graphic inside Movie Clip']) test(
  routing === 'Movie Clip' ? 'Windows Test Movie plays and pauses authored Movie Clip audio with the visible poses'
    : 'Windows Test Movie plays and pauses Graphic inside Movie Clip audio with the visible poses', async ({ playwright }) => {
  test.skip(process.platform !== 'win32' || !binary, 'Requires the packaged Windows editor.');
  const root = await mkdtemp(path.join(tmpdir(), 'splash-movie-audio-preview-'));
  let app: Awaited<ReturnType<typeof launchNative>> | undefined;
  try {
    const { project, path: assetPath, bytes, mix } = graphicVideoAudioFixture(fixtureName, 'movie');
    if (routing !== 'Movie Clip') moveMovieSoundToGraphic(project);
    const folder = path.join(root, `${project.name}.spl`);
    await mkdir(folder);
    const store = new NodeDirectoryStore(folder);
    await store.writeNewAudio(assetPath, bytes);
    await saveProject(store, project, null);
    app = await launchNative(playwright.chromium, root, 'movie-audio-preview', useSceneAudioWorkspace);
    await app.page.setViewportSize({ width: 1440, height: 1000 });
    await app.page.getByRole('button', { name: 'Open editor', exact: true }).click();
    await openNativeProject(app, folder);
    await verifyMovieClipAudioPreview(app.page, mix, routing !== 'Movie Clip' ? project.layers[0].id : undefined);
    expect((await loadProject(store)).project).toEqual(project);
    expect(await store.readAudio(assetPath)).toEqual(bytes);
  } finally {
    await app?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('Windows plays nested graphic audio and leaves its parent waveforms empty', async ({ playwright }) => {
  test.skip(process.platform !== 'win32' || !binary, 'Requires the packaged Windows editor.');
  const root = await mkdtemp(path.join(tmpdir(), 'splash-nested-graphic-'));
  const { project, path: assetPath, bytes, mix } = nestedGraphicAudioFixture(fixtureName);
  const folder = path.join(root, `${project.name}.spl`);
  await mkdir(folder, { recursive: true });
  const store = new NodeDirectoryStore(folder);
  await store.writeNewAudio(assetPath, bytes);
  await saveProject(store, project, null);
  let app: Awaited<ReturnType<typeof launchNative>> | undefined;
  try {
    app = await launchNative(playwright.chromium, root, 'nested-graphic', useSceneAudioWorkspace);
    await app.page.setViewportSize({ width: 1440, height: 1000 });
    await app.page.getByRole('button', { name: 'Open editor', exact: true }).click();
    await openNativeProject(app, folder);
    await verifyNoPlacedSoundWaveforms(app.page);
    await verifySceneGraphicAudio(app.page, mix, 48000);
    expect((await loadProject(store)).project).toEqual(project);
    expect(await store.readAudio(assetPath)).toEqual(bytes);
  } finally {
    await app?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('Windows draws the parent sound on a layer that also contains a graphic', async ({ playwright }) => {
  test.skip(process.platform !== 'win32' || !binary, 'Requires the packaged Windows editor.');
  const root = await mkdtemp(path.join(tmpdir(), 'splash-native-layer-graphic-wave-'));
  let app: Awaited<ReturnType<typeof launchNative>> | undefined;
  try {
    const { project, path: assetPath, otherPath, layerId, bytes } = sceneLayerGraphicWaveformFixture(fixtureName);
    const folder = path.join(root, `${project.name}.spl`);
    await mkdir(folder);
    const store = new NodeDirectoryStore(folder);
    await store.writeNewAudio(assetPath, bytes);
    await store.writeNewAudio(otherPath, bytes);
    await saveProject(store, project, null);
    app = await launchNative(playwright.chromium, root, 'layer-graphic-wave', useSceneAudioWorkspace);
    await app.page.setViewportSize({ width: 1440, height: 1000 });
    await app.page.getByRole('button', { name: 'Open editor', exact: true }).click();
    await openNativeProject(app, folder);
    await verifySceneLayerGraphicWaveform(app.page, layerId);
    expect((await loadProject(store)).project).toEqual(project);
    expect(await store.readAudio(assetPath)).toEqual(bytes);
    expect(await store.readAudio(otherPath)).toEqual(bytes);
  } finally {
    await app?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('Windows auditions graphic audio without drawing its waveform on the scene', async ({ playwright }) => {
  test.skip(process.platform !== 'win32' || !binary, 'Requires the packaged Windows editor.');
  const root = await mkdtemp(path.join(tmpdir(), 'splash-native-scene-graphic-wave-'));
  let app: Awaited<ReturnType<typeof launchNative>> | undefined;
  try {
    const { project, path: assetPath, bytes } = sceneGraphicWaveformFixture(fixtureName);
    const folder = path.join(root, `${project.name}.spl`);
    await mkdir(folder);
    const store = new NodeDirectoryStore(folder);
    await store.writeNewAudio(assetPath, bytes);
    await saveProject(store, project, null);
    app = await launchNative(playwright.chromium, root, 'scene-graphic-wave', useSceneAudioWorkspace);
    await app.page.setViewportSize({ width: 1440, height: 1000 });
    await app.page.getByRole('button', { name: 'Open editor', exact: true }).click();
    await openNativeProject(app, folder);
    await verifySceneGraphicWaveform(app.page);
    expect((await loadProject(store)).project).toEqual(project);
    expect(await store.readAudio(assetPath)).toEqual(bytes);
  } finally {
    await app?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

for (const movie of [false, true])
test(`Windows saves audio-only WAV and Opus with ${movie ? 'Movie Clip' : 'placed graphic symbol'} sounds`, async ({ playwright }, testInfo) => {
  test.skip(process.platform !== 'win32' || !binary || !license, 'Requires the packaged Windows editor and fixture license.');
  const root = await mkdtemp(path.join(tmpdir(), 'splash-native-graphic-soundtrack-'));
  let app: Awaited<ReturnType<typeof launchNative>> | undefined;
  try {
    const { project, path: assetPath, bytes, mix } = movie ? sceneMovieSoundtrackFixture(fixtureName) : sceneGraphicAudioFixture(fixtureName, 48000);
    const folder = path.join(root, `${project.name}.spl`);
    await mkdir(folder);
    const store = new NodeDirectoryStore(folder);
    await store.writeNewAudio(assetPath, bytes);
    await saveProject(store, project, null);
    app = await launchNative(playwright.chromium, root, 'graphic-soundtrack');
    const { page } = app;
    await page.getByRole('button', { name: 'Open editor', exact: true }).click();
    await page.getByRole('button', { name: 'Help', exact: true }).click();
    await page.getByRole('button', { name: 'Register…', exact: true }).click();
    const registration = page.getByRole('dialog', { name: 'Register Splash Animator', exact: true });
    await registration.getByLabel('Signed license code').fill(await readFile(license!, 'utf8'));
    await registration.getByRole('button', { name: 'Register license', exact: true }).click();
    await expect(registration.getByRole('status')).toContainText('License registered.');
    await page.keyboard.press('Escape');
    await openNativeProject(app, folder);
    await page.evaluate(() => {
      const saved = new Map<string, Blob>();
      Reflect.set(window, 'graphicSoundtrackSaves', saved);
      Reflect.set(window, 'showSaveFilePicker', async ({ suggestedName }: { suggestedName: string }) => ({
        async createWritable() {
          const chunks: Uint8Array<ArrayBuffer>[] = [];
          return new WritableStream<Uint8Array>({
            write(chunk) { chunks.push(Uint8Array.from(chunk)); },
            close() { saved.set(suggestedName, new Blob(chunks)); },
          });
        },
      }));
    });
    for (const [mode, label] of [['wav', 'WAV'], ['opus', 'Opus']] as const) {
      await page.getByRole('button', { name: 'File', exact: true }).click();
      await page.getByRole('button', { name: 'Export…', exact: true }).click();
      const exportDialog = page.getByRole('dialog', { name: 'Export', exact: true });
      await exportDialog.getByLabel('Export format', { exact: true }).selectOption(mode);
      await exportDialog.getByRole('button', { name: `Prepare ${label} audio…`, exact: true }).click();
      const preview = page.getByRole('dialog', { name: 'Preview audio', exact: true });
      await preview.getByLabel('Use project folder WAV files').check();
      if (mode === 'wav') {
        await preview.getByLabel('Audio range first frame').fill('4');
        await preview.getByLabel('Audio range last frame').fill('9');
      }
      await preview.getByRole('button', { name: 'Prepare audio', exact: true }).click();
      await expect(preview.getByText(/Audio prepared. Playback starts/)).toBeVisible();
      await preview.getByRole('button', { name: `Save prepared ${label} to file...`, exact: true }).click();
      await expect(preview.getByRole('status')).toContainText(`${label} file saved`);
      const data = await page.evaluate(async name => {
        const blob = Reflect.get(window, 'graphicSoundtrackSaves').get(name) as Blob;
        return Array.from(new Uint8Array(await blob.arrayBuffer()));
      }, `splash-audio.${mode}`);
      const output = Buffer.from(data);
      if (mode === 'wav') verifyGraphicSoundtrackWav(output, mix.slice(3 * 2400, 9 * 2400));
      await writeFile(testInfo.outputPath(`native-${movie ? 'movie' : 'graphic'}-audio-only.${mode}`), output);
      await preview.getByRole('button', { name: 'Close dialog', exact: true }).click();
    }
    expect((await loadProject(store)).project).toEqual(project);
    expect(await store.readAudio(assetPath)).toEqual(bytes);
  } finally {
    await app?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

for (const mode of ['graphic', 'movie', 'loop', 'local-loop', 'event-once', 'local-once'] as const)
test(mode === 'event-once' ? 'Windows saves and locally plays remembered HTML with single-pass Movie Clip and Event audio'
  : mode === 'local-once' ? 'Windows saves and locally plays remembered HTML with one-pass Movie Clip-local audio'
  : mode === 'local-loop' ? 'Windows saves and locally plays remembered HTML with Movie Clip-local cues'
  : mode === 'loop' ? 'Windows saves and locally plays remembered HTML with looping Movie Clip audio'
  : `Windows saves and locally plays remembered HTML with a ${mode === 'movie' ? 'Movie Clip' : 'graphic symbol'} soundtrack`, async ({ playwright }, testInfo) => {
  test.skip(process.platform !== 'win32' || !binary || !license, 'Requires the packaged Windows editor and fixture license.');
  const root = await mkdtemp(path.join(tmpdir(), 'splash-native-web-graphic-audio-'));
  let app: Awaited<ReturnType<typeof launchNative>> | undefined;
  try {
    const onePass = mode === 'local-once' || mode === 'event-once';
    const loopFixture = mode === 'local-once' ? movieLocalOnePassFixture(fixtureName)
      : mode === 'local-loop' ? publishedMovieTimelineEventFixture(fixtureName)
      : mode === 'loop' || mode === 'event-once' ? loopMovieClipFixture(fixtureName, mode === 'event-once') : undefined;
    const fixture = loopFixture ?? (mode === 'movie'
      ? graphicVideoAudioFixture(fixtureName, 'movie') : sceneGraphicAudioFixture(fixtureName, 48000));
    const { project, path: assetPath, bytes, mix } = fixture;
    if (mode === 'local-once') expect(project.audioClips ?? []).toHaveLength(0);
    const folder = path.join(root, `${project.name}.spl`), name = `${project.name.replace(/ /g, '-')}-remembered-web`;
    await mkdir(folder);
    const store = new NodeDirectoryStore(folder);
    await store.writeNewAudio(assetPath, bytes);
    await saveProject(store, project, null);
    app = await launchNative(playwright.chromium, root, 'web-graphic-audio');
    const { page, owner } = app;
    await page.getByRole('button', { name: 'Open editor', exact: true }).click();
    await page.getByRole('button', { name: 'Help', exact: true }).click();
    await page.getByRole('button', { name: 'Register…', exact: true }).click();
    const registration = page.getByRole('dialog', { name: 'Register Splash Animator', exact: true });
    await expect(registration).toBeVisible();
    const code = registration.getByLabel('Signed license code');
    if (await code.isVisible()) {
      await code.fill(await readFile(license!, 'utf8'));
      await registration.getByRole('button', { name: 'Register license', exact: true }).click();
      await expect(registration.getByRole('status')).toContainText('License registered.');
    }
    await page.keyboard.press('Escape');
    await openNativeProject(app, folder);
    await page.getByRole('button', { name: 'File', exact: true }).click();
    await page.getByRole('button', { name: 'Export…', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Export', exact: true });
    await dialog.getByLabel('Export format', { exact: true }).selectOption('html');
    await dialog.getByLabel('HTML audio format', { exact: true }).selectOption(onePass ? 'wav-events' : loopFixture ? 'wav-loop' : 'wav');
    if (mode === 'event-once') await expect(dialog.getByRole('checkbox', { name: 'Include Movie Clip audio' })).toBeChecked();
    await expect(dialog.getByLabel(`WAV for ${assetPath}`, { exact: true })).toHaveCount(0);
    await Promise.all([selectFolder(owner, `Choose where to create ${name}`, root),
      dialog.getByRole('button', { name: 'Export remembered HTML animation…', exact: true }).click()]);
    await expect(dialog).toHaveCount(0);
    const output = path.join(root, name);
    const wav = await readFile(path.join(output, 'assets', 'audio', 'soundtrack.wav'));
    const expected = loopFixture?.samples ?? mix;
    if (onePass) expect(wav).toHaveLength(44 + 7200 * 2);
    else verifyGraphicSoundtrackWav(wav, expected);
    await writeFile(testInfo.outputPath(`native-${mode}.wav`), wav);
    if (mode === 'local-loop' || onePass) {
      for (let index = 1; index <= (onePass ? 2 : 6); index++) {
        const name = `event-${index}.wav`;
        await writeFile(testInfo.outputPath(name), await readFile(path.join(output, 'assets', 'audio', name)));
      }
    }
    const browser = await playwright.chromium.launch();
    try {
      const player = await browser.newPage();
      await player.goto(pathToFileURL(path.join(output, 'index.html')).href);
      if (mode === 'event-once') await verifyPublishedMovieOnePass(player, expected);
      else if (mode === 'local-once') await verifyPublishedMovieLocalOnePass(player);
      else if (mode === 'local-loop') await verifyPublishedMovieTimelineEvents(player);
      else if (mode === 'loop') await verifyPublishedMovieLoop(player, expected, false);
      else if (mode === 'movie') await verifyPublishedMovieSoundtrack(player);
      else await verifyPublishedGraphicSoundtrack(player);
    } finally { await browser.close(); }
    expect((await loadProject(store)).project).toEqual(project);
    expect(await store.readAudio(assetPath)).toEqual(bytes);
  } finally {
    await app?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('Windows plays graphic symbol audio in the containing scene and Test Movie', async ({ playwright }) => {
  test.skip(process.platform !== 'win32' || !binary, 'Requires the packaged Windows editor.');
  const root = await mkdtemp(path.join(tmpdir(), 'splash-native-graphic-audio-'));
  let app: Awaited<ReturnType<typeof launchNative>> | undefined;
  try {
    const { project, path: assetPath, bytes } = sceneGraphicAudioFixture(fixtureName);
    const folder = path.join(root, `${project.name}.spl`);
    await mkdir(folder);
    const store = new NodeDirectoryStore(folder);
    await store.writeNewAudio(assetPath, bytes);
    await saveProject(store, project, null);
    app = await launchNative(playwright.chromium, root, 'graphic-symbol-audio');
    await app.page.getByRole('button', { name: 'Open editor', exact: true }).click();
    await openNativeProject(app, folder);
    await verifySceneGraphicAudio(app.page);
    expect((await loadProject(store)).project).toEqual(project);
    expect(await store.readAudio(assetPath)).toEqual(bytes);
  } finally {
    await app?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('Windows auditions nested graphic sound while drawing only local symbol waveforms', async ({ playwright }) => {
  test.skip(process.platform !== 'win32' || !binary, 'Requires the packaged Windows editor.');
  const root = await mkdtemp(path.join(tmpdir(), 'splash-native-nested-symbol-audio-'));
  let app: Awaited<ReturnType<typeof launchNative>> | undefined;
  try {
    const { project, path: assetPath, bytes } = nestedGraphicAudioFixture(fixtureName);
    const folder = path.join(root, `${project.name}.spl`);
    await mkdir(folder);
    const store = new NodeDirectoryStore(folder);
    await store.writeNewAudio(assetPath, bytes);
    await saveProject(store, project, null);
    app = await launchNative(playwright.chromium, root, 'nested-symbol-audio', useSceneAudioWorkspace);
    await app.page.setViewportSize({ width: 1440, height: 1000 });
    await app.page.getByRole('button', { name: 'Open editor', exact: true }).click();
    await openNativeProject(app, folder);
    await verifyNestedSymbolAudio(app.page, project.fps);
    expect((await loadProject(store)).project).toEqual(project);
    expect(await store.readAudio(assetPath)).toEqual(bytes);
  } finally {
    await app?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('Windows draws saved symbol waveforms in the shared timeline', async ({ playwright }) => {
  test.skip(process.platform !== 'win32' || !binary, 'Requires the packaged Windows editor.');
  const root = await mkdtemp(path.join(tmpdir(), 'splash-native-symbol-waveforms-'));
  let app: Awaited<ReturnType<typeof launchNative>> | undefined;
  try {
    const { project, path: assetPath, bytes } = symbolWaveformFixture(fixtureName);
    const folder = path.join(root, `${project.name}.spl`);
    await mkdir(folder);
    const store = new NodeDirectoryStore(folder);
    await store.writeNewAudio(assetPath, bytes);
    await saveProject(store, project, null);
    app = await launchNative(playwright.chromium, root, 'symbol-waveforms', useSceneAudioWorkspace);
    await app.page.setViewportSize({ width: 1440, height: 1000 });
    await app.page.getByRole('button', { name: 'Open editor', exact: true }).click();
    await openNativeProject(app, folder);
    await verifySymbolWaveforms(app.page);
    expect((await loadProject(store)).project).toEqual(project);
    expect(await store.readAudio(assetPath)).toEqual(bytes);
  } finally {
    await app?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

for (const placement of ['timeline', 'stage', 'separate'] as const) test(placement === 'timeline'
  ? 'Windows places Library sounds directly on the shared symbol timeline'
  : placement === 'separate' ? 'Windows places Library sounds on separate symbol layers'
  : 'Windows places Library sounds from the symbol stage and frame menu', async ({ playwright }) => {
  test.skip(process.platform !== 'win32' || !binary || !license, 'Requires the packaged Windows editor and fixture license.');
  const root = await mkdtemp(path.join(tmpdir(), 'splash-native-symbol-library-drop-'));
  let app: Awaited<ReturnType<typeof launchNative>> | undefined;
  try {
    const separate = placement === 'separate' ? symbolLibraryLayersFixture(fixtureName) : undefined;
    const { project, path: assetPath, bytes } = separate ?? symbolLibraryDropFixture(fixtureName);
    const folder = path.join(root, `${project.name}.spl`);
    await mkdir(folder);
    const store = new NodeDirectoryStore(folder);
    await store.writeNewAudio(assetPath, bytes);
    if (separate) await store.writeNewAudio(separate.secondPath, separate.secondBytes);
    await saveProject(store, project, null);
    app = await launchNative(playwright.chromium, root, 'symbol-library-audio-drop', useSceneAudioWorkspace);
    const { page } = app;
    if (separate) await page.setViewportSize({ width: 1440, height: 1000 });
    await page.getByRole('button', { name: 'Open editor', exact: true }).click();
    await page.getByRole('button', { name: 'Help', exact: true }).click();
    await page.getByRole('button', { name: 'Register…', exact: true }).click();
    const registration = page.getByRole('dialog', { name: 'Register Splash Animator', exact: true });
    const code = registration.getByLabel('Signed license code');
    const replace = registration.getByRole('button', { name: 'Replace license', exact: true });
    await expect(code.or(replace)).toBeVisible();
    if (await code.isVisible()) {
      await code.fill(await readFile(license!, 'utf8'));
      await registration.getByRole('button', { name: 'Register license', exact: true }).click();
      await expect(registration.getByRole('status')).toContainText('License registered.');
    }
    await page.keyboard.press('Escape');
    await openNativeProject(app, folder);
    const place = separate ? placeLibrarySoundsOnSeparateSymbolLayers
      : placement === 'timeline' ? verifySymbolLibraryDrop : placeLibrarySoundFromSymbolStageAndFrameMenu;
    await place(page);
    await page.keyboard.press('Control+s');
    await expect.poll(async () => (await loadProject(store)).project.symbols![0].timeline!.audioClips?.length).toBe(2);
    const saved = (await loadProject(store)).project;
    if (separate) expectLibrarySoundsOnSeparateSymbolLayers(saved, project);
    else {
      const frames = placement === 'timeline' ? [1, 2] : [0, 2];
      expect(saved.symbols![0].timeline!.audioClips).toEqual(frames.map(startFrame => ({
        id: expect.any(String), assetId: 'beep', layerId: '@base', startFrame, offsetSamples: 0, gain: 1,
      })));
      expect(saved.audioClips).toBeUndefined();
    }
    await page.getByRole('button', { name: 'Close ' + fixtureName, exact: true }).click();
    await openNativeProject(app, folder);
    await page.getByRole('option', { name: 'Library item Sound button', exact: true }).dblclick();
    const overlay = page.getByRole('img', { name: 'Symbol timeline layer audio waveforms', exact: true });
    await expect(overlay).toHaveAttribute('data-layer-audio-state', 'ready');
    expect(await store.readAudio(assetPath)).toEqual(bytes);
    if (separate) {
      await expect(overlay.locator('[data-layer-audio-samples]')).toHaveCount(2);
      expect(await store.readAudio(separate.secondPath)).toEqual(separate.secondBytes);
    }
  } finally {
    await app?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('Windows routes Library Edit timeline to the shared symbol workspace and plays trimmed audio', async ({ playwright }) => {
  test.skip(process.platform !== 'win32' || !binary, 'Requires the packaged Windows editor.');
  const root = await mkdtemp(path.join(tmpdir(), 'splash-native-symbol-playback-'));
  let app: Awaited<ReturnType<typeof launchNative>> | undefined;
  try {
    const { project, path: assetPath, bytes } = librarySymbolPlaybackFixture(fixtureName);
    const folder = path.join(root, project.name + '.spl');
    await mkdir(folder);
    const store = new NodeDirectoryStore(folder);
    await store.writeNewAudio(assetPath, bytes);
    await saveProject(store, project, null);
    app = await launchNative(playwright.chromium, root, 'symbol-timeline-playback', useSceneAudioWorkspace);
    await app.page.setViewportSize({ width: 1440, height: 1000 });
    await app.page.getByRole('button', { name: 'Open editor', exact: true }).click();
    await openNativeProject(app, folder);
    await playSymbolAudioFromLibraryTimeline(app.page);
    expect((await loadProject(store)).project).toEqual(project);
    expect(await store.readAudio(assetPath)).toEqual(bytes);
  } finally {
    await app?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('Windows plays draft audio on the shared symbol timeline', async ({ playwright }) => {
  test.skip(process.platform !== 'win32' || !binary, 'Requires the packaged Windows editor.');
  const root = await mkdtemp(path.join(tmpdir(), 'splash-native-symbol-draft-audio-'));
  let app: Awaited<ReturnType<typeof launchNative>> | undefined;
  try {
    const { project, path: assetPath, bytes } = symbolLibraryDropFixture(fixtureName);
    const folder = path.join(root, project.name + '.spl');
    await mkdir(folder);
    const store = new NodeDirectoryStore(folder);
    await store.writeNewAudio(assetPath, bytes);
    await saveProject(store, project, null);
    app = await launchNative(playwright.chromium, root, 'symbol-draft-audio', useSceneAudioWorkspace);
    await app.page.setViewportSize({ width: 1440, height: 1000 });
    await app.page.getByRole('button', { name: 'Open editor', exact: true }).click();
    await openNativeProject(app, folder);
    await playSharedSymbolAudio(app.page);
    expect((await loadProject(store)).project).toEqual(project);
    expect(await store.readAudio(assetPath)).toEqual(bytes);
  } finally {
    await app?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('Windows tests Library audio from a symbol without placing a clip', async ({ playwright }) => {
  test.skip(process.platform !== 'win32' || !binary, 'Requires the packaged Windows editor.');
  const root = await mkdtemp(path.join(tmpdir(), 'splash-native-library-sound-test-'));
  let app: Awaited<ReturnType<typeof launchNative>> | undefined;
  try {
    const { project, path: assetPath, bytes, samples } = librarySoundTestFixture(fixtureName);
    const folder = path.join(root, `${project.name}.spl`);
    await mkdir(folder);
    const store = new NodeDirectoryStore(folder);
    await store.writeNewAudio(assetPath, bytes);
    await saveProject(store, project, null);
    app = await launchNative(playwright.chromium, root, 'symbol-library-sound-test');
    await app.page.getByRole('button', { name: 'Open editor', exact: true }).click();
    await openNativeProject(app, folder);
    const { workspace, start, volume, pause, resume, position, playback } = await openSymbolLibrarySoundTest(app.page);
    await volume.fill('25');
    await start.click();
    await expect.poll(() => playback.evaluate(({ sources }) => sources.length)).toBe(1);
    expect(await playback.evaluate(({ gains }) => gains.map(gain => gain.gain.value))).toEqual([0.25]);
    await pause.press('Enter');
    await expect(resume).toBeFocused();
    const clock = () => playback.evaluate(({ contexts }) => ({
      state: contexts[0].state, time: contexts[0].currentTime,
    }));
    const paused = await clock();
    expect(paused.state).toBe('suspended');
    await volume.press('End');
    expect(await playback.evaluate(({ targets }) => targets)).toEqual([1]);
    expect(await playback.evaluate(({ sources }) => {
      const buffer = sources[0].buffer!;
      return { rate: buffer.sampleRate, samples: Array.from(buffer.getChannelData(0)) };
    })).toEqual({ rate: 8000, samples: samples.map(sample => sample / 32768) });
    await position.fill('0.5');
    await expect(position).toHaveAttribute('aria-valuetext', '0.500 seconds');
    expect(await playback.evaluate(({ offsets }) => offsets)).toEqual([0, 0.5]);
    expect(await clock()).toEqual(paused);
    await resume.press('Enter');
    await expect.poll(async () => (await clock()).time).toBeGreaterThan(paused.time);
    expect(await playback.evaluate(({ sources }) => sources.length)).toBe(2);
    await expect(start).toBeEnabled();
    await expect(workspace.getByRole('status').filter({ hasText: 'Sound test finished.' })).toHaveCount(1);
    expect(await playback.evaluate(({ contexts }) => contexts[0].state)).toBe('closed');
    await workspace.getByRole('button', { name: 'Save and return to scene', exact: true }).click();
    expect((await loadProject(store)).project).toEqual(project);
    expect(await store.readAudio(assetPath)).toEqual(bytes);
  } finally {
    await app?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

for (const [batch, separateLayers] of [[false, false], [true, false], [true, true]] as const) test(separateLayers
  ? 'Windows imports external audio onto separate symbol layers'
  : `Windows imports ${batch ? 'a batch of external WAVs' : 'an external WAV'} directly at a symbol frame`, async ({ playwright }) => {
  test.skip(process.platform !== 'win32' || !binary || !license, 'Requires the packaged Windows editor and fixture license.');
  const root = await mkdtemp(path.join(tmpdir(), 'splash-native-symbol-external-audio-'));
  let app: Awaited<ReturnType<typeof launchNative>> | undefined;
  try {
    const { project, path: assetPath, bytes } = symbolLibraryDropFixture(fixtureName);
    const folder = path.join(root, `${project.name}.spl`);
    await mkdir(folder);
    const store = new NodeDirectoryStore(folder);
    await store.writeNewAudio(assetPath, bytes);
    await saveProject(store, project, null);
    app = await launchNative(playwright.chromium, root, 'symbol-external-audio');
    const { page } = app;
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.getByRole('button', { name: 'Open editor', exact: true }).click();
    await page.getByRole('button', { name: 'Help', exact: true }).click();
    await page.getByRole('button', { name: 'Register…', exact: true }).click();
    const registration = page.getByRole('dialog', { name: 'Register Splash Animator', exact: true });
    const code = registration.getByLabel('Signed license code');
    const replace = registration.getByRole('button', { name: 'Replace license', exact: true });
    await expect(code.or(replace)).toBeVisible();
    if (await code.isVisible()) {
      await code.fill(await readFile(license!, 'utf8'));
      await registration.getByRole('button', { name: 'Register license', exact: true }).click();
      await expect(registration.getByRole('status')).toContainText('License registered.');
    }
    await page.keyboard.press('Escape');
    await openNativeProject(app, folder);
    const harmony = batch ? pcm16WavFixture([Array(600).fill(8192)]) : undefined;
    await importAudioIntoSymbol(page, bytes, 'picker', harmony, separateLayers);
    await page.keyboard.press('Control+s');
    await expect.poll(async () => (await loadProject(store)).project.assets.length).toBe(batch ? 3 : 2);
    const saved = (await loadProject(store)).project;
    const assets = saved.assets.slice(1);
    expect(saved.audioClips).toBeUndefined();
    const savedTimeline = saved.symbols![0].timeline!, originalTimeline = project.symbols![0].timeline!;
    expect(savedTimeline.layers!.slice(0, originalTimeline.layers!.length)).toEqual(originalTimeline.layers);
    const newLayers = savedTimeline.layers!.slice(originalTimeline.layers!.length).reverse();
    expect(newLayers.map(layer => layer.name)).toEqual(assets.slice(separateLayers ? 0 : 1).map(asset => asset.audio!.name));
    expect(savedTimeline.audioClips).toEqual(assets.map((asset, i) => ({
      id: expect.any(String), assetId: asset.id, layerId: newLayers[separateLayers ? i : i - 1]?.id ?? '@base', startFrame: 1, offsetSamples: 0, gain: 1,
    })));
    expect(await Promise.all([assetPath, ...assets.map(asset => asset.path)].map(path => store.readAudio(path))))
      .toEqual([bytes, bytes, ...(harmony ? [harmony] : [])]);
    await page.getByRole('button', { name: 'Close ' + fixtureName, exact: true }).click();
    await openNativeProject(app, folder);
    await page.getByRole('option', { name: 'Library item Sound button', exact: true }).dblclick();
    const waveforms = page.getByRole('img', { name: 'Symbol timeline layer audio waveforms', exact: true });
    await expect(waveforms).toHaveAttribute('data-layer-audio-state', 'ready');
    for (const layer of newLayers)
      await expect(waveforms.locator(`[data-layer-audio="${layer.id}"] [data-layer-audio-samples]`)).toHaveAttribute('d', /^M18\.5,/);
  } finally {
    await app?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('Windows authors and exports a Stream cutoff from the shared symbol timeline', async ({ playwright }, testInfo) => {
  test.skip(process.platform !== 'win32' || !binary || !license, 'Requires the packaged Windows editor and fixture license.');
  const root = testInfo.outputPath('symbol-stream');
  const { project, path: assetPath, bytes } = sceneGraphicAudioFixture(fixtureName, 48000);
  const symbol = project.symbols![0], symbolTimeline = symbol.timeline!;
  symbolTimeline.duration = 6;
  symbolTimeline.keys = [1, 3].map(frame => ({ frame, shapes: [] }));
  const graphic = project.layers[1].keys[1].shapes[0];
  graphic.symbolPlayback = { mode: 'once', firstFrame: 0 };
  project.layers[0].keys = [{ frame: 0, shapes: [graphic] }];
  project.layers = project.layers.slice(0, 1);
  project.duration = 6;
  const folder = path.join(root, `${project.name}.spl`);
  await mkdir(folder, { recursive: true });
  const store = new NodeDirectoryStore(folder);
  await store.writeNewAudio(assetPath, bytes);
  await saveProject(store, project, null);
  const app = await launchNative(playwright.chromium, root, 'symbol-stream-preview');
  try {
    const { page, owner } = app;
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.getByRole('button', { name: 'Open editor', exact: true }).click();
    const menu = (name: string) => page.getByRole('button', { name, exact: true }).click();
    await menu('Help');
    await menu('Register…');
    const registration = page.getByRole('dialog', { name: 'Register Splash Animator', exact: true });
    const code = registration.getByLabel('Signed license code');
    await expect(code.or(registration.getByRole('button', { name: 'Replace license', exact: true }))).toBeVisible();
    if (await code.isVisible()) {
      await code.fill(await readFile(license!, 'utf8'));
      await registration.getByRole('button', { name: 'Register license', exact: true }).click();
      await expect(registration.getByRole('status')).toContainText('License registered.');
    }
    await page.keyboard.press('Escape');
    await openNativeProject(app, folder);
    const workspace = await openButtonSoundTools(page);
    const timeline = workspace.getByLabel('Timeline frames', { exact: true });
    const bounds = workspace.locator('[data-layer-audio="@base"] .bounds');
    await expect(bounds).toHaveAttribute('d', 'M18,2H90V26H18Z');
    await timeline.click({ position: { x: 27, y: 37 } });
    await workspace.getByLabel('Sound sync for Beep', { exact: true }).selectOption('stream');
    await expect(bounds).toHaveAttribute('d', 'M18,2H54V26H18Z');
    await timeline.click({ position: { x: 45, y: 37 } });
    await timeline.press('F7');
    await expect(bounds).toHaveAttribute('d', 'M18,2H36V26H18Z');
    await timeline.press('Control+z');
    await expect(bounds).toHaveAttribute('d', 'M18,2H54V26H18Z');
    await timeline.press('Control+Shift+z');
    await expect(bounds).toHaveAttribute('d', 'M18,2H36V26H18Z');
    await workspace.getByRole('button', { name: 'Save and return to scene', exact: true }).click();
    await page.keyboard.press('Control+s');
    const expectedTimeline = {
      ...symbolTimeline, keys: [1, 2, 3].map(frame => ({ frame, shapes: [] })),
      audioClips: [{ ...symbolTimeline.audioClips![0], startMode: 'stream' }],
    };
    await expect.poll(async () => (await loadProject(store)).project.symbols![0].timeline).toEqual(expectedTimeline);
    await page.getByRole('button', { name: 'Close ' + fixtureName, exact: true }).click();
    await openNativeProject(app, folder);
    await page.evaluate(() => Reflect.set(window, 'showSaveFilePicker', undefined));
    await menu('Control');
    await menu('Preview saved audio...');
    const preview = page.getByRole('dialog', { name: 'Preview audio', exact: true });
    await preview.getByLabel('Use project folder WAV files', { exact: true }).check();
    await preview.getByRole('button', { name: 'Prepare audio', exact: true }).click();
    await expect(preview.getByText(/Audio prepared\. Playback starts/)).toBeVisible();
    await Promise.all([selectFolder(owner, 'Save WAV audio', root),
      preview.getByRole('button', { name: 'Save prepared WAV to file...', exact: true }).click()]);
    await expect(preview.getByRole('status')).toContainText('WAV file saved');
    const output = decodePcm16Wav(await readFile(path.join(root, 'splash-audio.wav')));
    const source = decodePcm16Wav(bytes);
    expect(output).toMatchObject({ sampleRate: 48000, frames: 14400 });
    expect(output.channels).toEqual([Float32Array.from({ length: 14400 }, (_, sample) =>
      sample >= 2400 && sample < 4800 ? source.channels[0][sample] * .5 : 0)]);
    expect(await store.readAudio(assetPath)).toEqual(bytes);
  } finally {
    await app.close();
  }
});

test('Windows edits and auditions sound in symbol Keyframe Properties', async ({ playwright }) => {
  test.skip(process.platform !== 'win32' || !binary || !license, 'Requires the packaged Windows editor and fixture license.');
  const root = await mkdtemp(path.join(tmpdir(), 'splash-native-symbol-keyframe-sound-'));
  let app: Awaited<ReturnType<typeof launchNative>> | undefined;
  try {
    const { project, path: assetPath, bytes } = symbolKeyframeSoundFixture(fixtureName);
    const folder = path.join(root, `${project.name}.spl`);
    await mkdir(folder);
    const store = new NodeDirectoryStore(folder);
    await store.writeNewAudio(assetPath, bytes);
    await saveProject(store, project, null);
    app = await launchNative(playwright.chromium, root, 'symbol-keyframe-sound');
    const { page } = app;
    await page.getByRole('button', { name: 'Open editor', exact: true }).click();
    await page.getByRole('button', { name: 'Help', exact: true }).click();
    await page.getByRole('button', { name: 'Register…', exact: true }).click();
    const registration = page.getByRole('dialog', { name: 'Register Splash Animator', exact: true });
    const code = registration.getByLabel('Signed license code');
    const replace = registration.getByRole('button', { name: 'Replace license', exact: true });
    await expect(code.or(replace)).toBeVisible();
    if (await code.isVisible()) {
      await code.fill(await readFile(license!, 'utf8'));
      await registration.getByRole('button', { name: 'Register license', exact: true }).click();
      await expect(registration.getByRole('status')).toContainText('License registered.');
    }
    await page.keyboard.press('Escape');
    await openNativeProject(app, folder);
    await editSoundInSymbolKeyframe(page, async dialog => {
      await page.evaluate(() => {
        const create = AudioContext.prototype.createBufferSource;
        AudioContext.prototype.createBufferSource = function () {
          const node = create.call(this);
          Reflect.set(window, 'symbolKeyframeAudio', node);
          return node;
        };
      });
      await dialog.getByLabel('Loop prepared range').check();
      await dialog.getByRole('button', { name: 'Play audio', exact: true }).click();
      await expect(dialog.getByRole('status')).toHaveText('Playing audio.');
      expect(await page.evaluate(() => {
        const node = Reflect.get(window, 'symbolKeyframeAudio') as AudioBufferSourceNode;
        const buffer = node.buffer!;
        return { sampleRate: buffer.sampleRate, samples: Array.from(buffer.getChannelData(0)) };
      })).toEqual({ sampleRate: 48000, samples: Array.from({ length: 4800 }, (_, sample) => sample < 3000 ? .0625 : 0) });
    });
    await page.keyboard.press('Control+s');
    await expect.poll(async () => (await loadProject(store)).project.symbols![0].timeline!.audioClips).toEqual([{
      id: expect.any(String), assetId: 'beep', layerId: '@base', startFrame: 0, offsetSamples: 0,
      gain: .5, endSamples: 3000, startMode: 'if-idle', playbackFrames: 1,
    }]);
    expect(await store.readAudio(assetPath)).toEqual(bytes);
    await page.getByRole('button', { name: 'Close ' + fixtureName, exact: true }).click();
    await openNativeProject(app, folder);
    await page.getByRole('option', { name: 'Library item Sound button', exact: true }).dblclick();
    await page.getByLabel('Timeline frames', { exact: true }).click({ position: { x: 9, y: 65 } });
    const sound = page.getByRole('region', { name: 'Keyframe sound', exact: true });
    await expect(sound.getByLabel('Sound sync for Beep', { exact: true })).toHaveValue('if-idle');
    await expect(sound.getByLabel('Volume (%) for Beep', { exact: true })).toHaveValue('50');
  } finally {
    await app?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

for (const edit of ['split', 'start', 'end', 'mix', 'placement', 'preview', 'remove', 'effects', 'window', 'stream'] as const) test(edit === 'stream'
  ? 'Windows splits Stream audio from the symbol waveform'
  : edit === 'window'
  ? 'Windows splits inside a symbol audio repeat and overlapping fades'
  : edit === 'effects'
  ? 'Windows edits an overlapping audio clip directly from a symbol timeline'
  : edit === 'remove'
  ? 'Windows removes an overlapping audio clip from a symbol timeline'
  : edit === 'preview'
  ? 'Windows previews a symbol timeline audio clip in isolation'
  : edit === 'placement'
  ? 'Windows moves and duplicates an audio clip on a symbol timeline'
  : edit === 'mix' ? 'Windows mutes and solos clips directly on a symbol timeline'
  : edit === 'split' ? 'Windows splits audio on a symbol timeline and reopens both clips'
  : `Windows trims the ${edit} of a symbol audio clip and reopens it`, async ({ playwright }) => {
  test.skip(process.platform !== 'win32' || !binary || !license, 'Requires the packaged Windows editor and fixture license.');
  const root = await mkdtemp(path.join(tmpdir(), 'splash-native-symbol-audio-split-'));
  let app: Awaited<ReturnType<typeof launchNative>> | undefined;
  try {
    const { project, path: assetPath, bytes } = edit === 'placement' ? symbolAudioPlacementFixture(fixtureName)
      : edit === 'remove' || edit === 'effects' ? overlappingSymbolAudioFixture(fixtureName)
      : edit === 'mix' || edit === 'preview' ? symbolAudioMixFixture(fixtureName) : symbolAudioCutFixture(fixtureName, edit);
    const folder = path.join(root, project.name + '.spl');
    await mkdir(folder);
    const store = new NodeDirectoryStore(folder);
    await store.writeNewAudio(assetPath, bytes);
    await saveProject(store, project, null);
    app = await launchNative(playwright.chromium, root, 'symbol-audio-cut', useSceneAudioWorkspace);
    const { page } = app;
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.getByRole('button', { name: 'Open editor', exact: true }).click();
    await page.getByRole('button', { name: 'Help', exact: true }).click();
    await page.getByRole('button', { name: 'Register…', exact: true }).click();
    const registration = page.getByRole('dialog', { name: 'Register Splash Animator', exact: true });
    const code = registration.getByLabel('Signed license code');
    if (await code.isVisible()) {
      await code.fill(await readFile(license!, 'utf8'));
      await registration.getByRole('button', { name: 'Register license', exact: true }).click();
      await expect(registration.getByRole('status')).toContainText('License registered.');
    }
    await page.keyboard.press('Escape');
    await openNativeProject(app, folder);
    if (edit === 'preview') {
      await previewSymbolAudioClip(page, bytes);
      expect((await loadProject(store)).project).toEqual(project);
      expect(await store.readAudio(assetPath)).toEqual(bytes);
      return;
    }
    if (edit === 'placement') await moveAndDuplicateSymbolAudio(page);
    else if (edit === 'remove') await removeSymbolAudioClip(page);
    else if (edit === 'effects') await editOverlappingSymbolAudioClip(page);
    else if (edit === 'mix') await soloSymbolAudioClip(page);
    else await cutSymbolAudio(page, edit);
    const edited = await projectSnapshot(page);
    if (edit === 'placement') expectSymbolAudioPlacement(edited, project);
    else if (edit === 'remove') expectSymbolAudioRemoval(edited, project);
    else if (edit === 'effects') expectEditedSymbolAudioClip(edited, project);
    else if (edit === 'mix') expectSymbolAudioSolo(edited, project);
    else expectSymbolAudioCut(edited, project, edit);
    await page.keyboard.press('Control+s');
    await expect.poll(async () => (await loadProject(store)).project).toEqual(edited);
    await page.getByRole('button', { name: 'Close ' + fixtureName, exact: true }).click();
    await openNativeProject(app, folder);
    await page.getByRole('option', { name: 'Library item Sound button', exact: true }).dblclick();
    const workspace = page.getByRole('main', { name: 'Symbol editing workspace', exact: true });
    const row = workspace.locator('[data-layer-audio="@base"]');
    if (edit === 'placement') {
      await expect(row.locator('.bounds')).toHaveAttribute('d', 'M18,2H90V26H18Z');
      await expect(workspace.locator('[data-layer-audio="destination-sound"] .bounds')).toHaveAttribute('d', 'M108,2H180V26H108Z');
    } else if (edit === 'effects') {
      await openTimelineAudioMenu(workspace.getByLabel('Timeline frames', { exact: true }), { x: 62, y: 65 });
      await page.getByRole('menuitem', { name: 'Edit audio clip: Beep (clip 3)', exact: true }).press('Enter');
      const editor = page.getByRole('dialog', { name: 'Edit audio clips', exact: true });
      await expect(editor.getByLabel('Clip 3 volume (%)', { exact: true })).toHaveValue('25');
    } else if (edit === 'remove') await expect(row.locator('.bounds')).toHaveAttribute('d', 'M36,2H108V26H36Z');
    else if (edit === 'mix')
      await expect(workspace.locator('[data-layer-audio="locked-sound"]')).toHaveAttribute('aria-label', /excluded by Solo/);
    else await expect(row.locator('.bounds')).toHaveAttribute('d', symbolAudioCutBounds[edit]);
    await expect(row.locator('[data-layer-audio-samples]')).toHaveAttribute('d', /^M/);
    expect(await store.readAudio(assetPath)).toEqual(bytes);
  } finally { await app?.close(); }
});

test('Windows saves and reopens independent curves on a symbol audio clip', async ({ playwright }, testInfo) => {
  test.skip(process.platform !== 'win32' || !binary || !license, 'Requires the packaged Windows editor and fixture license.');
  const root = testInfo.outputPath('symbol-channel-curves');
  let app: Awaited<ReturnType<typeof launchNative>> | undefined;
  try {
    const { project, path: assetPath, bytes } = symbolClipEffectsFixture(fixtureName);
    const folder = path.join(root, `${project.name}.spl`);
    await mkdir(folder, { recursive: true });
    const store = new NodeDirectoryStore(folder);
    await store.writeNewAudio(assetPath, bytes);
    await saveProject(store, project, null);
    app = await launchNative(playwright.chromium, root, 'symbol-clip-effects', useSceneAudioWorkspace);
    const { page, owner } = app;
    await page.getByRole('button', { name: 'Open editor', exact: true }).click();
    await page.getByRole('button', { name: 'Help', exact: true }).click();
    await page.getByRole('button', { name: 'Register…', exact: true }).click();
    const registration = page.getByRole('dialog', { name: 'Register Splash Animator', exact: true });
    const code = registration.getByLabel('Signed license code');
    const replace = registration.getByRole('button', { name: 'Replace license', exact: true });
    await expect(code.or(replace)).toBeVisible();
    if (await code.isVisible()) {
      await code.fill(await readFile(license!, 'utf8'));
      await registration.getByRole('button', { name: 'Register license', exact: true }).click();
      await expect(registration.getByRole('status')).toContainText('License registered.');
    }
    await page.keyboard.press('Escape');
    await openNativeProject(app, folder);
    await expect(page.locator('[data-waveform-samples]')).toHaveAttribute('d', /^M/);
    await page.evaluate(() => Reflect.set(window, 'showSaveFilePicker', undefined));
    const saveWav = async (editor: ReturnType<Page['getByRole']>, name: string) => {
      await editor.getByRole('button', { name: 'Prepare audio', exact: true }).click();
      await expect(editor.getByText(/Audio prepared\. Playback starts/)).toBeVisible();
      const save = editor.getByRole('button', { name: 'Save prepared WAV to file...', exact: true });
      await Promise.all([selectFolder(owner, 'Save WAV audio', root), save.press('Enter')]);
      await expect(editor.getByRole('status')).toContainText('WAV file saved.');
      const destination = path.join(root, name + '.wav');
      await rename(path.join(root, 'splash-audio.wav'), destination);
      return readFile(destination);
    };
    let draft: Buffer | undefined;
    await authorSymbolClipEffects(page, async editor => { draft = await saveWav(editor, 'draft'); }, true);
    const decoded = decodePcm16Wav(draft!);
    expect(decoded).toMatchObject({ sampleRate: 48000, frames: 9600 });
    expect(decoded.channels).toHaveLength(2);
    let maxError = 0;
    for (let i = 0; i < 9600; i++) {
      const [left, right] = expectedSymbolClipEffectsSample(i);
      const phase = ((i - 2400 + 4800) % 4800) / 4799;
      maxError = Math.max(maxError,
        Math.abs(decoded.channels[0][i] * 32768 - Math.round(left * phase)),
        Math.abs(decoded.channels[1][i] * 32768 - Math.round(right * (1 - phase))));
    }
    expect(maxError).toBeLessThanOrEqual(1);
    await page.keyboard.press('Control+s');
    const original = project.symbols![0].timeline!.audioClips!;
    const expected = structuredClone(project);
    expected.schemaVersion = 80;
    expected.symbols![0].timeline!.audioClips = [{
      ...original[0], offsetSamples: 4800, endSamples: 9600, repeatCount: 2, fadeInSamples: 3, balance: .5,
      leftVolumeEnvelope: [{ sample: 0, gain: 0 }, { sample: 2399, gain: 2399 / 4799 }, { sample: 4799, gain: 1 }],
      rightVolumeEnvelope: [{ sample: 0, gain: 1 }, { sample: 2399, gain: ((1 - 2399 / 4799) * 100) / 100 }, { sample: 4799, gain: 0 }],
    }, original[1]];
    await expect.poll(async () => (await loadProject(store)).project).toEqual(expected);
    await page.getByRole('button', { name: 'Close ' + fixtureName, exact: true }).click();
    await openNativeProject(app, folder);
    const editor = page.getByRole('dialog', { name: 'Edit audio clips', exact: true });
    const openCurves = async () => {
      await openButtonSoundTools(page);
      await page.getByRole('button', { name: 'Control', exact: true }).click();
      await page.getByRole('button', { name: 'Edit audio clips...', exact: true }).click();
      await showAudioClipSection(page, 'Trim & fades');
      await expect(editor.getByLabel('Clip 1 offset samples', { exact: true })).toHaveValue('4800');
      await showAudioClipSection(page, 'Mix & curves');
      await editor.getByText('Left and right volume curves', { exact: true }).first().click();
    };
    await openCurves();
    await expect(editor.getByLabel('Clip 1 left volume point 2 sample', { exact: true })).toHaveValue('2399');
    await expect(editor.getByLabel('Clip 1 left volume point 3 (%)', { exact: true })).toHaveValue('100');
    await expect(editor.getByLabel('Clip 1 right volume point 2 sample', { exact: true })).toHaveValue('2399');
    await expect(editor.getByLabel('Clip 1 right volume point 3 (%)', { exact: true })).toHaveValue('0');
    await editor.getByRole('button', { name: 'Preview draft audio', exact: true }).click();
    expect(await saveWav(editor, 'reopened')).toEqual(draft);
    await editor.getByRole('button', { name: 'Return to audio edits', exact: true }).click();

    const leftGraph = editor.getByRole('group', { name: 'Clip 1 left volume envelope graph', exact: true });
    const rightGraph = editor.getByRole('group', { name: 'Clip 1 right volume envelope graph', exact: true });
    if (!(await leftGraph.isVisible())) await editor.getByText('Left and right volume curves', { exact: true }).first().click();
    const leftPoint = editor.getByLabel('Clip 1 left volume point 2 (%)', { exact: true });
    const rightPoint = editor.getByLabel('Clip 1 right volume point 2 (%)', { exact: true });
    const leftSample = editor.getByLabel('Clip 1 left volume point 2 sample', { exact: true });
    const rightSample = editor.getByLabel('Clip 1 right volume point 2 sample', { exact: true });
    const leftBeforeTouch = await leftPoint.inputValue();
    await dragCurveWithAnotherContact(page, rightGraph, 65);
    await expect(leftPoint).toHaveValue(leftBeforeTouch);
    await expect(leftSample).toHaveValue('2399');
    await dragCurveWithPen(page, leftGraph, 35);
    await expect(leftPoint).toHaveValue('35');
    await expect(rightPoint).toHaveValue('65');
    const leftAt = Number(await leftSample.inputValue()), rightAt = Number(await rightSample.inputValue());
    for (const sample of [leftAt, rightAt]) expect(Math.abs(sample - 2399)).toBeLessThan(25);

    const edited = structuredClone(expected);
    const clip = edited.symbols![0].timeline!.audioClips![0];
    clip.leftVolumeEnvelope![1] = { sample: leftAt, gain: .35 };
    clip.rightVolumeEnvelope![1] = { sample: rightAt, gain: .65 };
    await editor.getByRole('button', { name: 'Apply audio clips', exact: true }).click();
    await expect(editor.getByText('Audio clips applied.', { exact: true })).toBeVisible();
    await editor.getByRole('button', { name: 'Close dialog', exact: true }).click();
    await page.getByRole('button', { name: 'Save and return to scene', exact: true }).click();
    await page.keyboard.press('Control+s');
    await expect.poll(async () => (await loadProject(store)).project).toEqual(edited);

    await page.getByRole('button', { name: 'Close ' + fixtureName, exact: true }).click();
    await openNativeProject(app, folder);
    await openCurves();
    await expect(leftPoint).toHaveValue('35');
    await expect(rightPoint).toHaveValue('65');
    await expect(leftSample).toHaveValue(String(leftAt));
    await expect(rightSample).toHaveValue(String(rightAt));
    await editor.getByRole('button', { name: 'Preview draft audio', exact: true }).click();
    const editedWav = decodePcm16Wav(await saveWav(editor, 'pointer-reopened'));
    expect(editedWav).toMatchObject({ sampleRate: 48000, frames: 9600 });
    const gainAt = (sample: number, middle: number, gain: number, first: number, last: number) =>
      sample < middle ? first + (gain - first) * sample / middle : gain + (last - gain) * (sample - middle) / (4799 - middle);
    let editedError = 0;
    for (let i = 0; i < 9600; i++) {
      const [left, right] = expectedSymbolClipEffectsSample(i);
      const sample = (i - 2400 + 4800) % 4800;
      editedError = Math.max(editedError,
        Math.abs(editedWav.channels[0][i] * 32768 - Math.round(left * gainAt(sample, leftAt, .35, 0, 1))),
        Math.abs(editedWav.channels[1][i] * 32768 - Math.round(right * gainAt(sample, rightAt, .65, 1, 0))));
    }
    expect(editedError).toBeLessThanOrEqual(1);
    expect(await store.readAudio(assetPath)).toEqual(bytes);
    expect((await loadProject(store)).project).toEqual(edited);
  } finally {
    await app?.close();
  }
});


test('Windows publishes remembered HTML with an independent button WAV', async ({ playwright }, testInfo) => {
  test.skip(process.platform !== 'win32' || !binary || !license, 'Requires the packaged Windows editor and fixture license.');
  const root = await mkdtemp(path.join(tmpdir(), 'splash-native-web-button-sound-'));
  let app: Awaited<ReturnType<typeof launchNative>> | undefined;
  try {
    const { project, path: assetPath, bytes } = movieButtonSoundFixture(fixtureName);
    const folder = path.join(root, `${project.name}.spl`), exportName = `${project.name.replace(/ /g, '-')}-remembered-web`;
    await mkdir(folder);
    const store = new NodeDirectoryStore(folder);
    await store.writeNewAudio(assetPath, bytes);
    await saveProject(store, project, null);
    app = await launchNative(playwright.chromium, root, 'web-button-sound');
    const { page, owner } = app;
    await page.getByRole('button', { name: 'Open editor', exact: true }).click();
    await page.getByRole('button', { name: 'Help', exact: true }).click();
    await page.getByRole('button', { name: 'Register…', exact: true }).click();
    const registration = page.getByRole('dialog', { name: 'Register Splash Animator', exact: true });
    await registration.getByLabel('Signed license code').fill(await readFile(license!, 'utf8'));
    await registration.getByRole('button', { name: 'Register license', exact: true }).click();
    await expect(registration.getByRole('status')).toContainText('License registered.');
    await page.keyboard.press('Escape');
    await openNativeProject(app, folder);
    await page.getByRole('button', { name: 'File', exact: true }).click();
    await page.getByRole('button', { name: 'Export…', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Export', exact: true });
    await dialog.getByLabel('Export format', { exact: true }).selectOption('html');
    await expect(dialog.getByLabel('Include button sounds', { exact: true })).toBeChecked();
    await Promise.all([selectFolder(owner, `Choose where to create ${exportName}`, root),
      dialog.getByRole('button', { name: 'Export remembered HTML animation…', exact: true }).click()]);
    await expect(dialog).toHaveCount(0);
    const output = path.join(root, exportName);
    const audio = await readFile(path.join(output, 'assets', 'audio', 'button-1.wav'));
    expect(audio).toEqual(Buffer.from(bytes));
    expect(await readdir(path.join(output, 'assets', 'audio'))).toEqual(['button-1.wav']);
    expect(await readFile(path.join(output, 'index.html'), 'utf8')).toContain('Enable button sounds');
    expect(await store.readAudio(assetPath)).toEqual(bytes);
    await writeFile(testInfo.outputPath('native-published-button.wav'), audio);
    const browser = await playwright.chromium.launch();
    try {
      const player = await browser.newPage();
      await player.goto(pathToFileURL(path.join(output, 'index.html')).href);
      await verifyPublishedButtonSounds(player, project);
    } finally { await browser.close(); }
  } finally {
    await app?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('Windows Test Movie plays saved button cues from its project folder', async ({ playwright }) => {
  test.skip(process.platform !== 'win32' || !binary, 'Requires the packaged Windows editor.');
  const root = await mkdtemp(path.join(tmpdir(), 'splash-native-movie-button-sound-'));
  let app: Awaited<ReturnType<typeof launchNative>> | undefined;
  try {
    const { project, path: assetPath, bytes } = movieButtonSoundFixture(fixtureName);
    const folder = path.join(root, project.name + '.spl');
    await mkdir(folder);
    const store = new NodeDirectoryStore(folder);
    await store.writeNewAudio(assetPath, bytes);
    await saveProject(store, project, null);
    app = await launchNative(playwright.chromium, root, 'movie-button-sound');
    await app.page.getByRole('button', { name: 'Open editor', exact: true }).click();
    await openNativeProject(app, folder);
    await verifyMovieButtonSounds(app.page);
    expect((await loadProject(store)).project).toEqual(project);
    expect(await store.readAudio(assetPath)).toEqual(bytes);
  } finally {
    await app?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('Windows saves a button state sound and reopens its Library association', async ({ playwright }) => {
  test.skip(process.platform !== 'win32' || !binary || !license, 'Requires the packaged Windows editor and fixture license.');
  const root = await mkdtemp(path.join(tmpdir(), 'splash-native-button-sound-'));
  let app: Awaited<ReturnType<typeof launchNative>> | undefined;
  try {
    const { project, path: assetPath, bytes } = buttonSoundFixture(fixtureName);
    const folder = path.join(root, project.name + '.spl');
    await mkdir(folder);
    const store = new NodeDirectoryStore(folder);
    await store.writeNewAudio(assetPath, bytes);
    await saveProject(store, project, null);
    app = await launchNative(playwright.chromium, root, 'button-sound');
    const { page } = app;
    await page.getByRole('button', { name: 'Open editor', exact: true }).click();
    await page.getByRole('button', { name: 'Help', exact: true }).click();
    await page.getByRole('button', { name: 'Register…', exact: true }).click();
    const registration = page.getByRole('dialog', { name: 'Register Splash Animator', exact: true });
    await registration.getByLabel('Signed license code').fill(await readFile(license!, 'utf8'));
    await registration.getByRole('button', { name: 'Register license', exact: true }).click();
    await expect(registration.getByRole('status')).toContainText('License registered.');
    await page.keyboard.press('Escape');
    await openNativeProject(app, folder);
    await verifyButtonSoundAuthoring(page, await openButtonSoundTools(page));
    await page.keyboard.press('Control+s');
    await expect.poll(async () => (await loadProject(store)).project.symbols?.[0].buttonSounds).toEqual({ down: 'beep' });
    await page.getByRole('button', { name: 'Close ' + fixtureName, exact: true }).click();
    await openNativeProject(app, folder);
    const timeline = await openButtonSoundTools(page);
    await expect(timeline.getByLabel('Button down sound', { exact: true })).toHaveValue('beep');
    const saved = (await loadProject(store)).project;
    expect(saved.schemaVersion).toBe(76);
    expect(saved.assets).toEqual(project.assets);
    expect(await store.readAudio(assetPath)).toEqual(bytes);
  } finally {
    await app?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

for (const mode of ['standard', 'high-rate', 'one-pass', 'event-tail', 'stream-event', 'event-loop', 'dynamic-start', 'authored-stop'] as const) test(mode === 'authored-stop'
  ? 'Windows Test Movie applies authored Stop when the paused playhead reaches its frame'
  : mode === 'dynamic-start'
  ? 'Windows Test Movie starts a quiet asset after an Event finishes during Pause'
  : mode === 'event-loop'
  ? 'Windows looping Test Movie retriggers a still-playing Event sound'
  : mode === 'event-tail'
  ? 'Windows Test Movie holds the final frame while a saved Event sound finishes'
  : mode === 'stream-event'
  ? 'Windows Test Movie preserves Event playback while Stream pauses and cuts off'
  : mode === 'one-pass'
  ? 'Windows Test Movie plays once with audio and holds the final frame'
  : mode === 'high-rate'
  ? 'Windows Test Movie mixes adjacent 96 kHz edits on a 48 kHz device clock'
  : 'Windows Test Movie plays a saved WAV and releases the preview audio', async ({ playwright }, testInfo) => {
  test.skip(process.platform !== 'win32' || !binary || (mode === 'stream-event' && !license),
    'Requires the packaged Windows editor and, for WAV save, the fixture license.');
  const root = await mkdtemp(path.join(tmpdir(), 'splash-native-test-movie-audio-'));
  let app: Awaited<ReturnType<typeof launchNative>> | undefined;
  try {
    const { project, bytes } = mode === 'authored-stop' ? testMovieAuthoredStopFixture(fixtureName)
      : mode === 'dynamic-start' ? testMovieStartFixture(fixtureName) : mode === 'event-tail' || mode === 'stream-event' || mode === 'event-loop' ? (() => {
      const fixture = testMovieEventFixture(fixtureName, mode === 'event-loop', mode === 'stream-event');
      setAudioClips(fixture.project, [...fixture.project.audioClips!, fixture.event]);
      return fixture;
    })() : testMovieAudioFixture(fixtureName, mode === 'high-rate');
    const folder = path.join(root, project.name + '.spl');
    await mkdir(folder);
    const store = new NodeDirectoryStore(folder);
    await store.writeNewAudio(project.assets[0].path, bytes);
    await saveProject(store, project, null);
    app = await launchNative(playwright.chromium, root, 'test-movie-audio', useSceneAudioWorkspace);
    await app.page.getByRole('button', { name: 'Open editor', exact: true }).click();
    if (mode === 'stream-event') {
      const { page } = app;
      await page.getByRole('button', { name: 'Help', exact: true }).click();
      await page.getByRole('button', { name: 'Register…', exact: true }).click();
      const registration = page.getByRole('dialog', { name: 'Register Splash Animator', exact: true });
      const code = registration.getByLabel('Signed license code');
      if (await code.isVisible()) {
        await code.fill(await readFile(license!, 'utf8'));
        await registration.getByRole('button', { name: 'Register license', exact: true }).click();
        await expect(registration.getByRole('status')).toContainText('License registered.');
      }
      await page.keyboard.press('Escape');
    }
    await openNativeProject(app, folder);
    await expect(app.page.locator('[data-waveform-state]')).toHaveAttribute('data-waveform-state', 'ready');
    if (mode === 'authored-stop') await verifyMovieAuthoredStop(app.page);
    else if (mode === 'dynamic-start') await verifyMovieDynamicStart(app.page);
    else if (mode === 'event-loop') await verifyMovieLoopEvent(app.page);
    else if (mode === 'event-tail') await verifyMovieEventTail(app.page);
    else if (mode === 'stream-event') {
      const { page, owner } = app;
      const streamEnd = 5600;
      await verifyMovieEventTail(page, streamEnd);
      await page.evaluate(() => Reflect.set(window, 'showSaveFilePicker', undefined));
      await page.getByRole('button', { name: 'Control', exact: true }).click();
      await page.getByRole('button', { name: 'Preview saved audio...', exact: true }).click();
      const preview = page.getByRole('dialog', { name: 'Preview audio', exact: true });
      await preview.getByLabel('Use project folder WAV files').check();
      await preview.getByLabel('Audio output sample rate').selectOption('8000');
      await preview.getByRole('button', { name: 'Prepare audio', exact: true }).click();
      await expect(preview.getByText(/Audio prepared\. Playback starts/)).toBeVisible();
      const save = preview.getByRole('button', { name: 'Save prepared WAV to file...', exact: true });
      await Promise.all([selectFolder(owner, 'Save WAV audio', root), save.press('Enter')]);
      await expect(preview.getByRole('status')).toContainText('WAV file saved.');
      const wav = await readFile(path.join(root, 'splash-audio.wav'));
      expect(decodePcm16Wav(wav)).toEqual({ sampleRate: 8000, frames: 6400,
        channels: [new Float32Array(6400).fill(.75, 4800, streamEnd).fill(.5, streamEnd)] });
      await writeFile(testInfo.outputPath('native-stream-event.wav'), wav);
    } else await verifyTestMovieAudio(app.page, mode);
    expect((await loadProject(store)).project).toEqual(project);
    expect(await store.readAudio(project.assets[0].path)).toEqual(bytes);
  } finally {
    await app?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('Windows finds each Library sound use on the timeline without editing it', async ({ playwright }) => {
  test.skip(process.platform !== 'win32' || !binary || !license, 'Requires the packaged Windows editor and fixture license.');
  const root = await mkdtemp(path.join(tmpdir(), 'splash-native-library-sound-uses-'));
  let app: Awaited<ReturnType<typeof launchNative>> | undefined;
  try {
    const { project, files } = librarySoundUsesFixture(fixtureName);
    const folder = path.join(root, project.name + '.spl');
    await mkdir(folder);
    const store = new NodeDirectoryStore(folder);
    for (const [index, asset] of project.assets.entries()) await store.writeNewAudio(asset.path, files[index]);
    await saveProject(store, project, null);
    app = await launchNative(playwright.chromium, root, 'library-sound-uses');
    const { page } = app;
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.getByRole('button', { name: 'Open editor', exact: true }).click();
    await page.getByRole('button', { name: 'Help', exact: true }).click();
    await page.getByRole('button', { name: 'Register…', exact: true }).click();
    const registration = page.getByRole('dialog', { name: 'Register Splash Animator', exact: true });
    const code = registration.getByLabel('Signed license code');
    if (await code.isVisible()) {
      await code.fill(await readFile(license!, 'utf8'));
      await registration.getByRole('button', { name: 'Register license', exact: true }).click();
      await expect(registration.getByRole('status')).toContainText('License registered.');
    }
    await page.keyboard.press('Escape');
    await openNativeProject(app, folder);
    await findLibrarySoundUses(page, project);
    expect((await loadProject(store)).project).toEqual(project);
    for (const [index, asset] of project.assets.entries()) expect(await store.readAudio(asset.path)).toEqual(files[index]);
  } finally { await app?.close(); }
});

for (const placement of ['same', 'separate', 'cell'] as const) test(placement === 'cell'
  ? 'Windows saves and reopens a Library sound placed from a timeline cell'
  : placement === 'separate' ? 'Windows saves and reopens Library sounds on separate layers'
  : 'Windows saves and reopens a group of sounds placed from the Library', async ({ playwright }) => {
  test.skip(process.platform !== 'win32' || !binary || !license, 'Requires the packaged Windows editor and fixture license.');
  const root = await mkdtemp(path.join(tmpdir(), 'splash-native-library-audio-'));
  let app: Awaited<ReturnType<typeof launchNative>> | undefined;
  try {
    const { project, files } = libraryAudioPlacementFixture(fixtureName, 48000);
    const folder = path.join(root, project.name + '.spl');
    await mkdir(folder);
    const store = new NodeDirectoryStore(folder);
    for (const [index, asset] of project.assets.entries()) await store.writeNewAudio(asset.path, files[index]);
    await saveProject(store, project, null);
    app = await launchNative(playwright.chromium, root, 'library-audio-placement', useSceneAudioWorkspace);
    const { page } = app;
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.getByRole('button', { name: 'Open editor', exact: true }).click();
    await page.getByRole('button', { name: 'Help', exact: true }).click();
    await page.getByRole('button', { name: 'Register…', exact: true }).click();
    const registration = page.getByRole('dialog', { name: 'Register Splash Animator', exact: true });
    const code = registration.getByLabel('Signed license code');
    if (await code.isVisible()) {
      await code.fill(await readFile(license!, 'utf8'));
      await registration.getByRole('button', { name: 'Register license', exact: true }).click();
      await expect(registration.getByRole('status')).toContainText('License registered.');
    }
    await page.keyboard.press('Escape');
    await openNativeProject(app, folder);
    const atCell = placement === 'cell';
    const expected = atCell ? await placeLibraryAudioAtCell(page, project) : await placeLibraryAudioSelection(page, project, placement === 'separate');
    await page.keyboard.press('Control+s');
    await expect.poll(async () => (await loadProject(store)).project).toEqual(expected);
    await page.getByRole('button', { name: 'Close ' + fixtureName, exact: true }).click();
    await openNativeProject(app, folder);
    const waves = page.getByRole('img', { name: 'Timeline layer audio waveforms', exact: true });
    for (const owner of new Set(expected.audioClips!.map(clip => clip.layerId)))
      await expect(waves.locator(`[data-layer-audio="${owner}"] [data-layer-audio-samples]`)).toHaveAttribute('d', /^M108\.5,/);
    if (atCell) {
      expect((await loadProject(store)).project).toEqual(expected);
      for (const [index, asset] of project.assets.entries()) expect(await store.readAudio(asset.path)).toEqual(files[index]);
      return;
    }
    await page.evaluate(() => {
      Reflect.set(window, 'showSaveFilePicker', async () => ({
        createWritable: async () => {
          const saved: number[] = [];
          return new WritableStream<Uint8Array>({
            write(bytes) { saved.push(...bytes); },
            close() { Reflect.set(window, 'authoredWav', saved); },
          });
        },
      }));
    });
    await page.getByRole('button', { name: 'Control', exact: true }).click();
    await page.getByRole('button', { name: 'Preview saved audio...', exact: true }).click();
    const preview = page.getByRole('dialog', { name: 'Preview audio', exact: true });
    await preview.getByLabel('Use project folder WAV files').check();
    await expect(preview.getByLabel('Audio output channels')).toHaveValue('source');
    await expect(preview.getByLabel('Audio output sample rate')).toHaveValue('source');
    await preview.getByLabel('Audio range first frame').fill('6');
    await preview.getByLabel('Audio range last frame').fill('9');
    await preview.getByRole('button', { name: 'Prepare audio', exact: true }).click();
    await expect(preview.getByText(/Audio prepared. Playback starts/)).toBeVisible();
    await expect(preview.getByText(/Resampled 1 saved asset to 48000 Hz/)).toBeVisible();
    await preview.getByRole('button', { name: 'Save prepared WAV to file...', exact: true }).click();
    await expect(preview.getByRole('status')).toHaveText('WAV file saved. PCM16 quantization; no dithering.');
    const saved = Uint8Array.from(await page.evaluate(() => Reflect.get(window, 'authoredWav') as number[]));
    verifyLibraryAudioMix(saved, 48000, true);
    await writeFile(test.info().outputPath('authored-mix-native.wav'), saved);
    expect((await loadProject(store)).project).toEqual(expected);
    for (const [index, asset] of project.assets.entries()) expect(await store.readAudio(asset.path)).toEqual(files[index]);
  } finally {
    await app?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

for (const mode of ['timeline', 'keyframe', 'high-rate'] as const) test(mode === 'keyframe'
  ? 'Windows previews one isolated saved clip from Keyframe Properties'
  : mode === 'high-rate' ? 'Windows previews a one-sample 96 kHz clip from the timeline'
  : 'Windows previews one isolated saved clip from the timeline', async ({ playwright }) => {
  test.skip(process.platform !== 'win32' || !binary, 'Requires the packaged Windows editor.');
  const root = await mkdtemp(path.join(tmpdir(), 'splash-native-clip-audition-'));
  let app: Awaited<ReturnType<typeof launchNative>> | undefined;
  try {
    const { project, bytes, source } = mode === 'high-rate' ? highRateClipAuditionFixture() : timelineClipAuditionFixture(mode === 'keyframe');
    project.name = fixtureName;
    const folder = path.join(root, project.name + '.spl');
    await mkdir(folder);
    const store = new NodeDirectoryStore(folder);
    await store.writeNewAudio(project.assets[0].path, bytes);
    await saveProject(store, project, null);
    app = await launchNative(playwright.chromium, root, 'clip-audition', useSceneAudioWorkspace);
    await app.page.setViewportSize({ width: 1280, height: 900 });
    await app.page.getByRole('button', { name: 'Open editor', exact: true }).click();
    await openNativeProject(app, folder);
    if (mode === 'high-rate') {
      const { timeline, preview } = await prepareHighRateClipAudition(app.page, project);
      await playHighRateClipAudition(app.page, preview);
      await expect(timeline).toBeFocused();
    } else await verifyTimelineClipAudition(app.page, project, source, mode === 'keyframe');
    expect((await loadProject(store)).project).toEqual(project);
    expect(await store.readAudio(project.assets[0].path)).toEqual(bytes);
  } finally {
    await app?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

for (const precision of [16, 32, 'float32'] as const) test(`Windows saves prepared WAV and Opus through the native audio picker${precision === 32 ? ' at PCM32 precision' : precision === 'float32' ? ' at floating-point precision' : ''}`, async ({ playwright }, testInfo) => {
  test.skip(process.platform !== 'win32' || !binary || !license, 'Requires the packaged Windows editor and fixture license.');
  const root = await mkdtemp(path.join(tmpdir(), 'splash-native-audio-file-'));
  let app: Awaited<ReturnType<typeof launchNative>> | undefined;
  try {
    const project = newProject(fixtureName);
    project.duration = 24;
    project.fps = 24;
    const source = Array.from({ length: 4800 }, (_, i) => 2 * Math.round(4096 * Math.sin(2 * Math.PI * i / 120)));
    const bytes = pcm16WavFixture([source], 48000);
    const assetPath = 'assets/audio/tone.wav';
    project.assets = [{ id: 'tone', path: assetPath, audio: {
      name: 'Tone', format: 'pcm16-wav', channels: 1, sampleRate: 48000, frames: source.length,
    } }];
    setAudioClips(project, [{ id: 'clip', assetId: 'tone', startFrame: 3, offsetSamples: 240, endSamples: 3840, gain: .5, repeatCount: 2 }]);
    const folder = path.join(root, fixtureName + '.spl');
    await mkdir(folder);
    const store = new NodeDirectoryStore(folder);
    await store.writeNewAudio(assetPath, bytes);
    await saveProject(store, project, null);
    app = await launchNative(playwright.chromium, root, 'native-audio-picker');
    const { page, owner } = app;
    await page.getByRole('button', { name: 'Open editor', exact: true }).click();
    await page.getByRole('button', { name: 'Help', exact: true }).click();
    await page.getByRole('button', { name: 'Register…', exact: true }).click();
    const registration = page.getByRole('dialog', { name: 'Register Splash Animator', exact: true });
    const code = registration.getByLabel('Signed license code');
    await expect(code.or(registration.getByRole('button', { name: 'Replace license', exact: true }))).toBeVisible();
    if (await code.isVisible()) {
      await code.fill(await readFile(license!, 'utf8'));
      await registration.getByRole('button', { name: 'Register license', exact: true }).click();
      await expect(registration.getByRole('status')).toContainText('License registered.');
    }
    await page.keyboard.press('Escape');
    await openNativeProject(app, folder);
    await page.evaluate(() => Reflect.set(window, 'showSaveFilePicker', undefined));
    await page.getByRole('button', { name: 'File', exact: true }).click();
    await page.getByRole('button', { name: 'Export…', exact: true }).click();
    const settings = page.getByRole('dialog', { name: 'Export', exact: true });
    await prepareSelectedAudioExport(settings, 'wav', 3, 7);
    const dialog = page.getByRole('dialog', { name: 'Preview audio', exact: true });
    await dialog.getByLabel('Use project folder WAV files').check();
    await dialog.getByRole('button', { name: 'Prepare audio', exact: true }).click();
    await expect(dialog.getByRole('status')).toContainText('Audio prepared.');
    await dialog.getByLabel('WAV export precision', { exact: true }).selectOption(String(precision));
    for (const format of ['wav', 'opus'] as const) {
      const label = format === 'wav' ? 'WAV' : 'Opus';
      const button = dialog.getByRole('button', { name: `Save prepared ${label} to file...`, exact: true });
      const title = `Save ${label} audio`;
      const output = path.join(root, `splash-audio.${format}`);
      if (format === 'wav') {
        await Promise.all([selectFolder(owner, title), button.press('Enter')]);
        await expect(dialog.getByRole('status')).toHaveText('Audio export cancelled.');
        await expect(button).toBeFocused();
        await expect(readFile(output)).rejects.toMatchObject({ code: 'ENOENT' });
      }
      await Promise.all([selectFolder(owner, title, root), button.press('Enter')]);
      await expect(dialog.getByRole('status')).toContainText(`${label} file saved.`);
      await expect(button).toBeFocused();
      const saved = await readFile(output);
      if (format === 'wav') {
        const pcm = Array.from({ length: 10000 }, (_, i) => i >= 2000 && i < 9200 ? source[240 + (i - 2000) % 3600] / 2 : 0);
        if (precision === 'float32') {
          expect([saved.readUInt16LE(20), saved.readUInt16LE(34), saved.readUInt32LE(24), saved.readUInt32LE(46), saved.length])
            .toEqual([3, 32, 48000, pcm.length, 58 + pcm.length * 4]);
          expect(Array.from({ length: pcm.length }, (_, i) => saved.readFloatLE(58 + i * 4))).toEqual(pcm.map(sample => sample / 32768 || 0));
        } else {
          const expected = precision === 32 ? pcm32WavFixture([pcm.map(sample => sample * 65536)], 48000) : pcm16WavFixture([pcm], 48000);
          expect(saved).toEqual(Buffer.from(expected));
        }
      }
      const suffix = format === 'wav' && precision !== 16 ? (precision === 32 ? '-pcm32' : '-float32') : '';
      await writeFile(testInfo.outputPath(`native-audio-picker${suffix}.${format}`), saved);
    }
    expect((await loadProject(store)).project).toEqual(project);
    expect(await store.readAudio(assetPath)).toEqual(bytes);
  } finally {
    await app?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

for (const [destination, separateLayers] of [['timeline', false], ['Stage', false], ['Stage', true]] as const) test(separateLayers
  ? 'Windows imports a Stage drop onto separate audio layers and reopens them'
  : `Windows drops multiple external sounds onto the timeline from the ${destination} and reopens them`, async ({ playwright }, testInfo) => {
  test.skip(process.platform !== 'win32' || !binary || !license, 'Requires the packaged Windows editor and fixture license.');
  const root = await mkdtemp(path.join(tmpdir(), 'splash-native-timeline-batch-'));
  let app: Awaited<ReturnType<typeof launchNative>> | undefined;
  try {
    const project = newProject(fixtureName);
    const layer = project.layers[0];
    layer.name = 'Audio target';
    layer.keys.push({ frame: 6, shapes: [] });
    const folder = path.join(root, fixtureName + '.spl');
    await mkdir(folder);
    const store = new NodeDirectoryStore(folder);
    await saveProject(store, project, null);
    app = await launchNative(playwright.chromium, root, 'timeline-batch');
    const { page, owner } = app;
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.getByRole('button', { name: 'Open editor', exact: true }).click();
    await page.getByRole('button', { name: 'Help', exact: true }).click();
    await page.getByRole('button', { name: 'Register…', exact: true }).click();
    const register = page.getByRole('dialog', { name: 'Register Splash Animator', exact: true });
    const code = register.getByLabel('Signed license code');
    await expect(code.or(register.getByRole('button', { name: 'Replace license', exact: true }))).toBeVisible();
    if (await code.isVisible()) {
      await code.fill(await readFile(license!, 'utf8'));
      await register.getByRole('button', { name: 'Register license', exact: true }).click();
      await expect(register.getByRole('status')).toContainText('License registered.');
    }
    await page.keyboard.press('Escape');
    await openNativeProject(app, folder);

    const timeline = page.getByLabel('Timeline frames', { exact: true });
    const dialog = page.getByRole('dialog', { name: 'Import audio', exact: true });
    const first = pcm16WavFixture([Array(2400).fill(4096)], 48000);
    const second = pcm16WavFixture([Array(2400).fill(8192), Array(2400).fill(-4096)], 48000);
    const isStage = destination === 'Stage';
    const origin = isStage ? page.getByLabel('Drawing stage', { exact: true }) : timeline;
    if (isStage) {
      await timeline.press('Home');
      for (let frame = 0; frame < 6; frame++) await timeline.press('ArrowRight');
    }
    await dropAudioBatch(origin, first, second, isStage ? undefined : 6);
    await expect(dialog.getByLabel('Place on timeline at frame 7', { exact: true })).toBeChecked();
    if (separateLayers) await dialog.getByLabel('Place each sound on a separate layer', { exact: true }).check();
    await dialog.getByRole('button', { name: 'Import audio assets', exact: true }).press('Enter');
    const where = separateLayers ? 'on separate layers' : 'on the timeline';
    await expectAudioImportComplete(page, `2 audio assets imported. Placed ${where} at frame 7.`);
    const imported = await projectSnapshot(page);
    const names = ['drop-first.wav', 'drop-second.wav'];
    expect(imported.assets.map(asset => asset.audio?.name)).toEqual(names);
    const newLayers = imported.layers.slice(project.layers.length).reverse();
    expect(newLayers.map(layer => layer.name)).toEqual(names.slice(separateLayers ? 0 : 1));
    expect(imported.audioClips).toEqual(imported.assets.map((asset, i) => ({
      id: expect.any(String), assetId: asset.id, layerId: newLayers[separateLayers ? i : i - 1]?.id ?? layer.id, startFrame: 6, offsetSamples: 0, gain: 1,
    })));
    await expect(origin).toBeFocused();
    await origin.press('Control+s');
    await expect.poll(async () => (await loadProject(store)).project).toEqual(imported);
    await page.getByRole('button', { name: 'Close ' + fixtureName, exact: true }).click();
    await openNativeProject(app, folder);
    for (const row of newLayers.length ? newLayers : [layer])
      await expect(page.locator(`[data-layer-audio="${row.id}"] [data-layer-audio-samples]`)).toHaveAttribute('d', /^M108\.5,/);
    expect(await Promise.all(imported.assets.map(asset => store.readAudio(asset.path)))).toEqual([first, second]);
    if (separateLayers) {
      await page.evaluate(() => Reflect.set(window, 'showSaveFilePicker', undefined));
      await page.getByRole('button', { name: 'Control', exact: true }).click();
      await page.getByRole('button', { name: 'Preview saved audio...', exact: true }).click();
      const preview = page.getByRole('dialog', { name: 'Preview audio', exact: true });
      await preview.getByLabel('Use project folder WAV files').check();
      await preview.getByRole('button', { name: 'Prepare audio', exact: true }).click();
      await expect(preview.getByText(/Audio prepared. Playback starts/)).toBeVisible();
      const save = preview.getByRole('button', { name: 'Save prepared WAV to file...', exact: true });
      await Promise.all([selectFolder(owner, 'Save WAV audio', root), save.press('Enter')]);
      await expect(preview.getByRole('status')).toContainText('WAV file saved.');
      await writeFile(testInfo.outputPath('timeline-batch.wav'), await readFile(path.join(root, 'splash-audio.wav')));
    }
  } finally {
    await app?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('Windows saves an individual Library sound as Opus', async ({ playwright }, testInfo) => {
  test.skip(process.platform !== 'win32' || !binary || !license, 'Requires the packaged Windows editor and fixture license.');
  const root = await mkdtemp(path.join(tmpdir(), 'splash-native-library-opus-'));
  let app: Awaited<ReturnType<typeof launchNative>> | undefined;
  try {
    const project = newProject(fixtureName);
    const assetPath = 'assets/audio/low-tone.wav';
    const source = pcm16WavFixture([Array.from({ length: 1600 }, (_, i) =>
      Math.round(8192 * Math.sin(2 * Math.PI * 500 * i / 8000)))]);
    project.assets = [{ id: 'low-tone', path: assetPath, audio: {
      name: 'Low-rate tone', format: 'pcm16-wav', channels: 1, sampleRate: 8000, frames: 1600,
    } }];
    const folder = path.join(root, fixtureName + '.spl');
    await mkdir(folder);
    const store = new NodeDirectoryStore(folder);
    await store.writeNewAudio(assetPath, source);
    await saveProject(store, project, null);
    app = await launchNative(playwright.chromium, root, 'native-library-opus');
    const { page, owner } = app;
    await page.getByRole('button', { name: 'Open editor', exact: true }).click();
    await page.getByRole('button', { name: 'Help', exact: true }).click();
    await page.getByRole('button', { name: 'Register…', exact: true }).click();
    const register = page.getByRole('dialog', { name: 'Register Splash Animator', exact: true });
    const code = register.getByLabel('Signed license code');
    await expect(code.or(register.getByRole('button', { name: 'Replace license', exact: true }))).toBeVisible();
    if (await code.isVisible()) {
      await code.fill(await readFile(license!, 'utf8'));
      await register.getByRole('button', { name: 'Register license', exact: true }).click();
      await expect(register.getByRole('status')).toContainText('License registered.');
    }
    await page.keyboard.press('Escape');
    await openNativeProject(app, folder);

    const row = page.getByRole('option', { name: 'Library item Low-rate tone', exact: true });
    const libraryOpus = page.getByRole('menuitem', { name: 'Save Library Opus…', exact: true });
    const dialog = page.getByRole('dialog', { name: 'Save Library Opus', exact: true });
    const bitrate = dialog.getByLabel('Opus bitrate');
    const saveOpus = dialog.getByRole('button', { name: 'Save Opus…', exact: true });
    await page.evaluate(() => {
      const support = AudioEncoder.isConfigSupported.bind(AudioEncoder);
      AudioEncoder.isConfigSupported = config => {
        Reflect.set(window, 'libraryOpusBitrate', config.bitrate);
        Reflect.set(window, 'libraryOpusChannels', config.numberOfChannels);
        return support(config);
      };
    });
    const openOpus = async () => {
      await row.press('Shift+F10');
      await libraryOpus.press('Enter');
      await expect(bitrate).toBeFocused();
      await expect(bitrate).toHaveValue('128000');
      await bitrate.selectOption('192000');
      const channels = dialog.getByLabel('Opus channels');
      await expect(channels).toHaveValue('source');
      await channels.selectOption('stereo');
    };
    const output = path.join(root, 'splash-audio.opus');
    await openOpus();
    await Promise.all([selectFolder(owner, 'Save Opus audio'), saveOpus.press('Enter')]);
    await expect(page.getByText('Library Opus save cancelled.', { exact: true })).toBeVisible();
    await expect(row).toBeFocused();
    await expect(readFile(output)).rejects.toMatchObject({ code: 'ENOENT' });
    await openOpus();
    await Promise.all([selectFolder(owner, 'Save Opus audio', root), saveOpus.press('Enter')]);
    await expect(page.getByText('Library Opus file saved.', { exact: true })).toBeVisible();
    await expect(row).toBeFocused();
    expect(await page.evaluate(() => Reflect.get(window, 'libraryOpusBitrate'))).toBe(192000);
    expect(await page.evaluate(() => Reflect.get(window, 'libraryOpusChannels'))).toBe(2);
    await writeFile(testInfo.outputPath('library-stereo.opus'), await readFile(output));
    await writeFile(testInfo.outputPath('library-source.wav'), source);
    expect(await store.readAudio(assetPath)).toEqual(source);
    expect((await loadProject(store)).project).toEqual(project);
  } finally {
    await app?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

for (const [format, mode] of [
  ['opus', 'low-rate'], ['opus', 'high-rate'], ['opus', 'stream'], ['opus', 'full-stream'],
  ['wav', 'stream'], ['wav', 'full-stream'], ['wav', 'direct'], ['opus', 'direct'],
] as const) test(mode === 'direct' ? `Windows saves a playable ${format} directly from the audio export page`
  : mode === 'stream' || mode === 'full-stream'
  ? `Windows saves ${mode === 'stream' ? 'selected' : 'full-timeline'} audio-only ${format === 'wav' ? 'WAV' : 'Opus'} with Stream phase and stereo curves`
  : mode === 'high-rate' ? 'Windows exports audio-only Opus with 96 kHz edits in a selected range'
  : 'Windows exports audio-only Opus from a prepared 8 kHz project mix', async ({ playwright }, testInfo) => {
  test.skip(process.platform !== 'win32' || !binary || !license, 'Requires the packaged Windows editor.');
  const root = await mkdtemp(path.join(tmpdir(), 'splash-native-audio-export-'));
  let app: Awaited<ReturnType<typeof launchNative>> | undefined;
  try {
    const highRate = mode === 'high-rate';
    const stream = mode === 'stream' || mode === 'full-stream' || mode === 'direct' ? streamExportFixture() : undefined;
    const label = format === 'wav' ? 'WAV' : 'Opus';
    const filename = `splash-audio.${format}`;
    const { project, bytes } = stream ?? (highRate ? selectedHighRateOpusFixture() : {
      ...audioFadeFixture(),
      bytes: pcm16WavFixture([Array.from({ length: 4000 }, (_, i) =>
        Math.round(16384 * Math.sin(2 * Math.PI * 440 * i / 8000)),
      )]),
    });
    project.name = fixtureName;
    const folder = path.join(root, project.name + '.spl');
    await mkdir(folder);
    const store = new NodeDirectoryStore(folder);
    await store.writeNewAudio(project.assets[0].path, bytes);
    await saveProject(store, project, null);
    app = await launchNative(playwright.chromium, root, 'audio-export');
    const { page } = app;
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.getByRole('button', { name: 'Open editor', exact: true }).click();
    await page.getByRole('button', { name: 'Help', exact: true }).click();
    await page.getByRole('button', { name: 'Register…', exact: true }).click();
    const registration = page.getByRole('dialog', { name: 'Register Splash Animator', exact: true });
    const licenseCode = registration.getByLabel('Signed license code');
    if (await licenseCode.isVisible()) {
      await licenseCode.fill(await readFile(license!, 'utf8'));
      await registration.getByRole('button', { name: 'Register license', exact: true }).click();
      await expect(registration.getByRole('status')).toContainText('License registered.');
    }
    await page.keyboard.press('Escape');
    await openNativeProject(app, folder);
    const before = await page.evaluate(() => localStorage.getItem('splash-recovery-v1'));
    if (mode === 'direct' && stream) {
      await page.getByRole('button', { name: 'File', exact: true }).click();
      await page.getByRole('button', { name: 'Export…', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: 'Export', exact: true });
      await dialog.getByLabel('Export format').selectOption(format);
      await expect(dialog.locator('input[type=file]:visible')).toHaveCount(0);
      await dialog.getByLabel('Export start frame').fill('4');
      await dialog.getByLabel('Export end frame').fill('13');
      if (format === 'opus') await dialog.getByLabel('Opus bitrate').selectOption('256000');
      const action = dialog.getByRole('button', { name: `Export ${label} audio…`, exact: true });
      await Promise.all([selectFolder(app.owner, `Save ${label} audio`), action.click()]);
      await expect(dialog).toBeVisible();
      await expect(action).toBeEnabled();
      await Promise.all([selectFolder(app.owner, `Save ${label} audio`, root), action.click()]);
      await expect(dialog).toHaveCount(0);
      const output = await readFile(path.join(root, filename));
      if (format === 'wav') verifyStreamWav(output, stream.source, 7200, 24000);
      else await verifyStreamOpus(page, [...output], stream.source, 7200, 24000);
      expect(await readFile(path.join(folder, project.assets[0].path))).toEqual(Buffer.from(bytes));
      return;
    }
    await page.evaluate(({ highRate, filename, mime }) => {
      Reflect.set(window, 'showSaveFilePicker', highRate ? async () => ({
        async createWritable() {
          const chunks: Uint8Array<ArrayBuffer>[] = [];
          return new WritableStream<Uint8Array>({
            write(chunk) { chunks.push(Uint8Array.from(chunk)); },
            close() { Reflect.set(window, 'nativeOpusSaved', new Blob(chunks, { type: 'audio/ogg' })); },
          });
        },
      }) : undefined);
      const create = URL.createObjectURL.bind(URL);
      URL.createObjectURL = (source) => {
        if (source instanceof Blob && source.type === mime)
          Reflect.set(window, 'nativeAudioDownload', source);
        return create(source);
      };
      const click = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function () {
        if (this.download === filename) Reflect.set(window, 'nativeAudioFilename', this.download);
        else click.call(this);
      };
    }, { highRate, filename, mime: format === 'wav' ? 'audio/wav' : 'audio/ogg' });
    await page.getByRole('button', { name: 'File', exact: true }).click();
    await page.getByRole('button', { name: 'Export…', exact: true }).click();
    const settings = page.getByRole('dialog', { name: 'Export', exact: true });
    const range = mode === 'stream' ? [4, 13] as const : highRate ? [3, 9] as const : undefined;
    const selectedAction = range ? await prepareSelectedAudioExport(settings, format, range[0], range[1]) : undefined;
    if (!selectedAction) {
      await settings.getByLabel('Export format').selectOption(format);
      await settings.getByRole('button', { name: `Prepare ${label} audio…`, exact: true }).click();
    }
    const dialog = page.getByRole('dialog', { name: 'Preview audio', exact: true });
    await dialog.getByLabel('Use project folder WAV files').check();
    if (range) {
      await expect(dialog.getByLabel('Audio range first frame')).toHaveValue(String(range[0]));
      await expect(dialog.getByLabel('Audio range last frame')).toHaveValue(String(range[1]));
    } else if (stream) {
      await expect(dialog.getByLabel('Audio range first frame')).toHaveValue('1');
      await expect(dialog.getByLabel('Audio range last frame')).toHaveValue(String(project.duration));
    } else {
      await dialog.getByLabel('Audio output sample rate').selectOption('8000');
    }
    await dialog.getByRole('button', { name: 'Prepare audio', exact: true }).click();
    await expect(dialog.getByText(/Audio prepared. Playback starts/)).toBeVisible();
    const targetBitrate = stream ? '256000' : '192000';
    const encodingDetail = format === 'wav' ? 'PCM16 quantization; no dithering.' : `${Number(targetBitrate) / 1000} kbps`;
    if (format === 'wav') {
      await expect(dialog.getByLabel('WAV export precision', { exact: true })).toHaveValue('16');
    } else {
      const bitrate = dialog.getByLabel('Opus target bitrate', { exact: true });
      await expect(bitrate).toHaveValue('128000');
      await bitrate.selectOption(targetBitrate);
    }
    await dialog.getByRole('checkbox', { name: 'Stop export if the mix clips', exact: true }).check();
    await dialog.getByRole('button', { name: `Download prepared ${label}`, exact: true }).click();
    await expect(dialog.getByRole('status')).toContainText(`${label} download started.`);
    await expect(dialog.getByRole('status')).toContainText(encodingDetail);
    const artifact = await page.evaluate(async ({ highRate, stream }) => {
      const blob: Blob = Reflect.get(window, 'nativeAudioDownload');
      const bytes = await blob.arrayBuffer();
      const decoded = await new OfflineAudioContext(stream ? 2 : 1, 1, 48000).decodeAudioData(bytes.slice(0));
      const pcm = decoded.getChannelData(0);
      let error = 0, energy = 0;
      const start = highRate ? 2400 : 10000;
      for (let i = start; !stream && i < start + 1000; i++) {
        const reference = highRate ? .25 * Math.cos(2 * Math.PI * 523 * (2 * (i - 1602) + 1) / 96000)
          : .125 * Math.sin(2 * Math.PI * 440 * (i - 6000) / 48000);
        error += (pcm[i] - reference) ** 2;
        energy += reference ** 2;
      }
      return { frames: decoded.length, rate: decoded.sampleRate, channels: decoded.numberOfChannels, filename: Reflect.get(window, 'nativeAudioFilename'),
        error: Math.sqrt(error / energy), bytes: [...new Uint8Array(bytes)] };
    }, { highRate, stream: !!stream });
    const firstSample = mode === 'stream' ? 7200 : 0;
    const expectedFrames = mode === 'full-stream' ? 33600 : mode === 'stream' ? 24000 : highRate ? 11211 : 48000;
    expect(artifact).toMatchObject({ frames: expectedFrames,
      rate: 48000, channels: stream ? 2 : 1, filename });
    await writeFile(testInfo.outputPath(`native-project.${format}`), Uint8Array.from(artifact.bytes));
    if (stream) {
      if (format === 'opus') await verifyStreamOpus(page, artifact.bytes, stream.source, firstSample, expectedFrames);
      else verifyStreamWav(Uint8Array.from(artifact.bytes), stream.source, firstSample, expectedFrames);
      await writeFile(testInfo.outputPath('stream-source.wav'), bytes);
    } else expect(artifact.error).toBeLessThan(.16);
    const save = dialog.getByRole('button', { name: `Save prepared ${label} to file...`, exact: true });
    if (highRate) await save.click();
    else await Promise.all([selectFolder(app.owner, `Save ${label} audio`, root), save.press('Enter')]);
    await expect(dialog.getByRole('status')).toContainText(`${label} file saved.`);
    await expect(dialog.getByRole('status')).toContainText(encodingDetail);
    const saved = highRate ? await page.evaluate(async () => {
      const blob: Blob = Reflect.get(window, 'nativeOpusSaved');
      return [...new Uint8Array(await blob.arrayBuffer())];
    }) : [...await readFile(path.join(root, filename))];
    expect(saved).toEqual(artifact.bytes);
    await writeFile(testInfo.outputPath(`native-saved.${format}`), Uint8Array.from(saved));
    if (selectedAction) {
      await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
      await expect(selectedAction).toBeFocused();
    }
    expect(await page.evaluate(() => localStorage.getItem('splash-recovery-v1'))).toBe(before);
    expect((await loadProject(store)).project).toEqual(project);
    expect(await store.readAudio(project.assets[0].path)).toEqual(bytes);
  } finally {
    await app?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

for (const operation of ['split', 'repeat split', 'trim', 'remove', 'waveform trim', 'stereo waveform trim', 'waveform Stream split'] as const) test(operation === 'remove'
 ? 'Windows remove audio preserves source bytes and layers after save and reopen'
 : operation === 'waveform Stream split' ? 'Windows splits layer-owned Stream audio from the scene waveform'
 : operation.endsWith('waveform trim') ? `Windows ${operation} preserves exact samples and source bytes after save and reopen`
 : `Windows ${operation} audio preserves clip effects and source bytes after save and reopen`, async ({ playwright }, testInfo) => {
 test.skip(process.platform !== 'win32' || !binary || !license, 'Requires the packaged editor and fixture license.');
 const root = await mkdtemp(path.join(tmpdir(), 'splash-native-audio-cut-'));
 let app: Awaited<ReturnType<typeof launchNative>> | undefined;
 try {
  const waveformTrim = operation === 'waveform trim' || operation === 'stereo waveform trim';
  const waveformStream = operation === 'waveform Stream split';
  const { project, bytes: source } = audioFadeFixture(operation === 'stereo waveform trim');
  const samples = waveformStream ? Array.from({ length: 4000 }, (_, i) => (i * 19) % 5000 - 2500) : [];
  const bytes = waveformStream ? pcm16WavFixture([samples.map(sample => sample * 4)], 8000) : source;
  project.name = fixtureName;
  const clip = project.audioClips![0];
  if (waveformStream) {
    project.fps = 20;
    const layer = project.layers[0];
    layer.keys = [0, 1, 8].map(frame => ({ frame, shapes: [] }));
    delete clip.repeatCount;
    setAudioClips(project, [{ ...clip, startFrame: 1, layerId: layer.id, startMode: 'stream', loopToEnd: true }]);
  } else if (!waveformTrim) {
    delete clip.repeatCount;
    clip.layerId = project.layers[0].id;
    clip.fadeInSamples = 80;
    clip.fadeOutSamples = 100;
    clip.volumeEnvelope = [{ sample: 0, gain: .5 }, { sample: 1500, gain: 1 }];
  }
  const repeated = operation === 'repeat split';
  if (repeated) {
    project.fps = 20;
    Object.assign(clip, { startFrame: 1, endSamples: 2000, repeatCount: 3 });
  }
  const folder = path.join(root, fixtureName + '.spl');
  await mkdir(folder);
  const store = new NodeDirectoryStore(folder);
  await store.writeNewAudio(project.assets[0].path, bytes);
  await saveProject(store, project, null);
  app = await launchNative(playwright.chromium, root, 'audio-split', useSceneAudioWorkspace);
  const { page } = app;
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole('button', { name: 'Open editor', exact: true }).click();
  await page.getByRole('button', { name: 'Help', exact: true }).click();
  await page.getByRole('button', { name: 'Register…', exact: true }).click();
  const registration = page.getByRole('dialog', { name: 'Register Splash Animator', exact: true });
  await expect(registration).toBeVisible();
  const licenseCode = registration.getByLabel('Signed license code');
  if (await licenseCode.isVisible()) {
    await licenseCode.fill(await readFile(license!, 'utf8'));
    await registration.getByRole('button', { name: 'Register license', exact: true }).click();
    await expect(registration.getByRole('status')).toContainText('License registered.');
  }
  await page.keyboard.press('Escape');
  await openNativeProject(app, folder);
  if (waveformTrim) {
    const expected = await trimAudioWaveform(page, project);
    await page.keyboard.press('Control+s');
    await expect.poll(async () => (await loadProject(store)).project).toEqual(expected);
    await page.getByRole('button', { name: 'Close ' + fixtureName, exact: true }).click();
    await openNativeProject(app, folder);
    await page.getByRole('button', { name: 'Control', exact: true }).click();
    await page.getByRole('button', { name: 'Edit audio clips...', exact: true }).click();
    await showAudioClipSection(page, 'Trim & fades');
    await expect(page.getByLabel('Clip 1 offset samples', { exact: true })).toHaveValue('3989');
    await expect(page.getByLabel('Clip 1 out point samples', { exact: true })).toHaveValue('4000');
    expect(await store.readAudio(project.assets[0].path)).toEqual(bytes);
    return;
  }
  const timeline = page.getByLabel('Timeline frames', { exact: true });
  if (waveformStream) {
    const waveform = page.getByRole('slider', { name: 'Audio waveform timeline position', exact: true });
    const split = page.getByRole('menuitem', { name: 'Split audio', exact: true });
    await expect(page.locator('[data-waveform-state]')).toHaveAttribute('data-waveform-state', 'ready');
    await openTimelineAudioMenu(waveform, { x: 8 * 18 + 8, y: 16 });
    await expect(page.getByRole('menu', { name: 'Editing actions', exact: true })).toBeVisible();
    await expect(split).toHaveCount(0);
    await page.keyboard.press('Escape');
    await openTimelineAudioMenu(waveform, { x: 4 * 18 + 8, y: 16 });
    await split.press('Enter');
    const expected = await projectSnapshot(page);
    const [left, right] = expected.audioClips!;
    expect(expected.audioClips).toEqual([
      { ...project.audioClips![0], playbackWindowFrames: 3 },
      { ...project.audioClips![0], id: right.id, startFrame: 4, playbackOffsetFrames: 3 },
    ]);
    expect(left.id).not.toBe(right.id);
    await timeline.press('Control+z');
    await expect.poll(() => projectSnapshot(page)).toEqual(project);
    await timeline.press('Control+Shift+z');
    await expect.poll(() => projectSnapshot(page)).toEqual(expected);
    await page.keyboard.press('Control+s');
    await expect.poll(async () => (await loadProject(store)).project).toEqual(expected);
    await page.getByRole('button', { name: 'Close ' + fixtureName, exact: true }).click();
    await openNativeProject(app, folder);
    await expect(page.locator('[data-waveform-state]')).toHaveAttribute('data-waveform-state', 'ready');
    await page.evaluate(() => Reflect.set(window, 'showSaveFilePicker', undefined));
    await page.getByRole('button', { name: 'Control', exact: true }).click();
    await page.getByRole('button', { name: 'Preview saved audio...', exact: true }).click();
    const preview = page.getByRole('dialog', { name: 'Preview audio', exact: true });
    await preview.getByLabel('Use project folder WAV files').check();
    await preview.getByLabel('Audio output sample rate').selectOption('8000');
    await preview.getByRole('button', { name: 'Prepare audio', exact: true }).click();
    await expect(preview.getByText(/Audio prepared\. Playback starts/)).toBeVisible();
    await Promise.all([selectFolder(app.owner, 'Save WAV audio', root),
      preview.getByRole('button', { name: 'Save prepared WAV to file...', exact: true }).click()]);
    await expect(preview.getByRole('status')).toContainText('WAV file saved');
    const wav = await readFile(path.join(root, 'splash-audio.wav'));
    const pcm = Float32Array.from({ length: 9600 }, (_, i) =>
      i >= 400 && i < 3200 ? samples[400 + (i - 400) % 2000] / 32768 : 0);
    expect(decodePcm16Wav(wav)).toEqual({ sampleRate: 8000, frames: 9600, channels: [pcm] });
    await writeFile(testInfo.outputPath('scene-stream-split.wav'), wav);
    await writeFile(testInfo.outputPath('scene-stream-source.wav'), bytes);
    expect(await store.readAudio(project.assets[0].path)).toEqual(bytes);
    return;
  }
  if (operation === 'remove') {
    const waveform = page.getByRole('slider', { name: 'Audio waveform timeline position' });
    await openTimelineAudioMenu(waveform, { x: 5 * 18 + 8, y: 16 });
    await page.getByRole('menuitem', { name: 'Remove audio clip: Tone', exact: true }).click();
    await expect(waveform).toHaveCount(0);
    await expect(timeline).toBeFocused();
    const expected = structuredClone(project);
    delete expected.audioClips;
    await page.keyboard.press('Control+s');
    await expect.poll(async () => (await loadProject(store)).project).toEqual(expected);
    await page.getByRole('button', { name: 'Close ' + fixtureName, exact: true }).click();
    await openNativeProject(app, folder);
    await expect(waveform).toHaveCount(0);
    expect(await store.readAudio(project.assets[0].path)).toEqual(bytes);
    return;
  }
  await timeline.click({ position: { x: 5 * 18 + 8, y: 10 } });
  const open = async () => {
   await page.getByRole('button', { name: 'Control', exact: true }).click();
   await page.getByRole('button', { name: 'Edit audio clips...', exact: true }).click();
  };
  const dialog = page.getByRole('dialog', { name: 'Edit audio clips', exact: true });
  if (operation === 'trim') {
    await openTimelineAudioMenu(timeline, { x: 5 * 18 + 8, y: 40 });
    await page.getByRole('menuitem', { name: 'Trim audio start here', exact: true }).press('Enter');
    await expect(timeline).toBeFocused();
  } else {
    await open();
    await showAudioClipSection(page, 'Trim & fades');
    await dialog.getByRole('button', { name: 'Split clip 1 at frame 6', exact: true }).click();
    await dialog.getByRole('button', { name: 'Apply audio clips', exact: true }).click();
    await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
  }
  const expected: Project = await page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project);
  const tailNumber = operation === 'split' || repeated ? 2 : 1;
  expect(expected.audioClips).toHaveLength(tailNumber);
  if (repeated) {
    const [left, right] = expected.audioClips!;
    expect(left).toEqual({ ...clip, repeatCount: 1 });
    expect(right).toEqual({ ...clip, id: right.id, startFrame: 5, repeatCount: 2 });
  } else if (operation === 'split') {
    expect(expected.audioClips![0]).toMatchObject({ endSamples: 1067, fadeInSamples: 80, layerId: clip.layerId });
  } else {
    expect(expected.audioClips![0].id).toBe(clip.id);
  }
  expect(expected.audioClips![tailNumber - 1]).toMatchObject({
    startFrame: 5, offsetSamples: repeated ? 400 : 1067, fadeOutSamples: 100, layerId: clip.layerId,
  });
  if (operation === 'trim' || repeated) {
    await timeline.press('Control+z');
    await expect.poll(() => projectSnapshot(page)).toEqual(project);
    await timeline.press('Control+Shift+z');
    await expect.poll(() => projectSnapshot(page)).toEqual(expected);
  }
  await page.keyboard.press('Control+s');
  await expect.poll(async () => (await loadProject(store)).project).toEqual(expected);
  await page.getByRole('button', { name: 'Close ' + fixtureName, exact: true }).click();
  await openNativeProject(app, folder);
  await open();
  await showAudioClipSection(page, 'Trim & fades', tailNumber);
  await expect(dialog.getByLabel(`Clip ${tailNumber} offset samples`, { exact: true })).toHaveValue(repeated ? '400' : '1067');
  if (repeated) {
    await showAudioClipSection(page, 'Clip settings');
    await expect(dialog.getByLabel('Clip 2 total plays', { exact: true })).toHaveValue('2');
  }
  expect(await store.readAudio(project.assets[0].path)).toEqual(bytes);
 } finally {
  await app?.close();
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
 }
});

for (const duplicate of [false, true]) test(`Windows timeline audio ${duplicate ? 'duplication' : 'move'} to another layer survives save and reopen`,async({playwright})=>{
 test.skip(process.platform!=='win32'||!binary||!license,'Requires the packaged editor and fixture license.');
 const root=await mkdtemp(path.join(tmpdir(),'splash-native-clip-position-'));let app:Awaited<ReturnType<typeof launchNative>>|undefined;
 try{
  const {project,bytes}=audioFadeFixture();project.name=fixtureName;project.audioClips![0].layerId=project.layers[0].id;
  const destination = newLayer('Destination audio'), locked = newLayer('Locked audio');
  destination.keys.push({ frame: 3, shapes: [] }, { frame: 6, shapes: [] });
  locked.locked = true;
  project.layers.unshift(destination, locked);
  const folder=path.join(root,project.name+'.spl');await mkdir(folder);const store=new NodeDirectoryStore(folder);
  await store.writeNewAudio(project.assets[0].path,bytes);await saveProject(store,project,null);
  app=await launchNative(playwright.chromium,root,'clip-position', useSceneAudioWorkspace);const {page}=app;await page.getByRole('button',{name:'Open editor',exact:true}).click();
  await page.getByRole('button',{name:'Help',exact:true}).click();await page.getByRole('button',{name:'Register…',exact:true}).click();
  const registration=page.getByRole('dialog',{name:'Register Splash Animator',exact:true});
  const code=registration.getByLabel('Signed license code');
  if(await code.isVisible()){
   await code.fill(await readFile(license!,'utf8'));await registration.getByRole('button',{name:'Register license',exact:true}).click();await expect(registration.getByRole('status')).toContainText('License registered.');
  }
  await page.keyboard.press('Escape');
  await openNativeProject(app,folder);
  const placeClip = duplicate ? duplicateAudioClipFromTimeline : moveAudioClipFromTimeline;
  const expected=await placeClip(page,project,true,destination.id);
  await page.keyboard.press('Control+s');await expect.poll(async()=>(await loadProject(store)).project).toEqual(expected);
  await page.getByRole('button',{name:'Close '+fixtureName,exact:true}).click();await openNativeProject(app,folder);
  await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Edit audio clips...',exact:true}).click();
  const clipNumber = duplicate ? 2 : 1;
  await showAudioClipSection(page, 'Clip settings', clipNumber);
  await expect(page.getByLabel(`Clip ${clipNumber} start frame`,{exact:true})).toHaveValue(duplicate ? '7' : '4');
  await expect(page.getByRole('combobox',{name:`Clip ${clipNumber} timeline layer`,exact:true})).toHaveValue(destination.id);
  await showAudioClipSection(page, 'Trim & fades', clipNumber);
  await expect(page.getByLabel(`Clip ${clipNumber} offset samples`,{exact:true})).toHaveValue('400');
  if (duplicate) {
    await showAudioClipSection(page, 'Clip settings', 1);
    await expect(page.getByLabel('Clip 1 start frame',{exact:true})).toHaveValue('4');
  }
  expect(await store.readAudio(project.assets[0].path)).toEqual(bytes);
 }finally{await app?.close();await rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:200});}
});

for (const idle of [false, true]) test(idle
  ? 'Windows keyframe Start-only sound survives save and reopen with its sync setting'
  : 'Windows keyframe Library sound placement and removal survive save and reopen with the correct waveform', async ({ playwright }) => {
  test.skip(process.platform !== 'win32' || !binary || !license, 'Requires the packaged editor and fixture license.');
  const root = await mkdtemp(path.join(tmpdir(), 'splash-native-keyframe-sound-'));
  let app: Awaited<ReturnType<typeof launchNative>> | undefined;
  try {
    const { project, bytes } = keyframeAudioFixture(idle);
    project.name = fixtureName;
    const folder = path.join(root, project.name + '.spl');
    await mkdir(folder);
    const store = new NodeDirectoryStore(folder);
    await store.writeNewAudio(project.assets[0].path, bytes);
    await saveProject(store, project, null);

    app = await launchNative(playwright.chromium, root, 'keyframe-sound');
    const { page } = app;
    await page.getByRole('button', { name: 'Open editor', exact: true }).click();
    await page.getByRole('button', { name: 'Help', exact: true }).click();
    await page.getByRole('button', { name: 'Register…', exact: true }).click();
    const registration = page.getByRole('dialog', { name: 'Register Splash Animator', exact: true });
    const code = registration.getByLabel('Signed license code');
    if (await code.isVisible()) {
      await code.fill(await readFile(license!, 'utf8'));
      await registration.getByRole('button', { name: 'Register license', exact: true }).click();
      await expect(registration.getByRole('status')).toContainText('License registered.');
    }
    await page.keyboard.press('Escape');
    await openNativeProject(app, folder);
    const expected = await placeSoundAtSelectedKeyframe(page, project, idle);
    const waves = page.getByRole('img', { name: 'Timeline layer audio waveforms', exact: true });
    const samples = waves.locator(`[data-layer-audio="${project.layers[0].id}"] [data-layer-audio-samples]`);
    await expect(waves).toHaveAttribute('data-layer-audio-state', 'ready');
    await expect(samples).toHaveAttribute('d', idle ? '' : /^M54\.5,/);
    const waveform = await samples.getAttribute('d');
    await page.keyboard.press('Control+s');
    await expect.poll(async () => (await loadProject(store)).project).toEqual(expected);
    await page.getByRole('button', { name: 'Close ' + fixtureName, exact: true }).click();
    await openNativeProject(app, folder);
    await page.getByLabel('Timeline frames', { exact: true }).click({ position: { x: 62, y: 68 } });
    const panel = page.locator('[data-keyframe-properties]');
    await expect(panel.getByRole('button', { name: 'Edit audio clip: Tone', exact: true })).toBeVisible();
    await expect(panel.getByRole('combobox', { name: 'Sound sync for Tone', exact: true })).toHaveValue(idle ? 'if-idle' : 'overlap');
    await expect(samples).toHaveAttribute('d', waveform!);

    const removed = await removeSoundAtSelectedKeyframe(page, expected, expected.audioClips!.at(-1)!.id, 'Tone');
    await expect(samples).toHaveCount(0);
    await page.keyboard.press('Control+s');
    await expect.poll(async () => (await loadProject(store)).project).toEqual(removed);
    await page.getByRole('button', { name: 'Close ' + fixtureName, exact: true }).click();
    await openNativeProject(app, folder);
    await page.getByLabel('Timeline frames', { exact: true }).click({ position: { x: 62, y: 68 } });
    await expect(panel.getByRole('button', { name: 'Remove audio clip: Tone', exact: true })).toHaveCount(0);
    await expect(panel.getByRole('combobox', { name: 'Library sound', exact: true }).getByRole('option', { name: 'Tone', exact: true })).toHaveCount(1);
    await expect(samples).toHaveCount(0);
    expect(await store.readAudio(project.assets[0].path)).toEqual(bytes);
  } finally {
    await app?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('Windows saves and reopens clip volume changed in Keyframe Properties', async ({ playwright }) => {
  test.skip(process.platform !== 'win32' || !binary || !license, 'Requires the packaged editor and fixture license.');
  const root = await mkdtemp(path.join(tmpdir(), 'splash-native-keyframe-volume-'));
  let app: Awaited<ReturnType<typeof launchNative>> | undefined;
  try {
    const { project, bytes } = keyframeVolumeFixture();
    project.name = fixtureName;
    const folder = path.join(root, project.name + '.spl');
    await mkdir(folder);
    const store = new NodeDirectoryStore(folder);
    await store.writeNewAudio(project.assets[0].path, bytes);
    await saveProject(store, project, null);
    app = await launchNative(playwright.chromium, root, 'keyframe-volume');
    const { page } = app;
    await page.getByRole('button', { name: 'Open editor', exact: true }).click();
    await page.getByRole('button', { name: 'Help', exact: true }).click();
    await page.getByRole('button', { name: 'Register…', exact: true }).click();
    const registration = page.getByRole('dialog', { name: 'Register Splash Animator', exact: true });
    const code = registration.getByLabel('Signed license code');
    if (await code.isVisible()) {
      await code.fill(await readFile(license!, 'utf8'));
      await registration.getByRole('button', { name: 'Register license', exact: true }).click();
      await expect(registration.getByRole('status')).toContainText('License registered.');
    }
    await page.keyboard.press('Escape');
    await openNativeProject(app, folder);
    const expected = await changeKeyframeClipVolume(page, project);
    await page.keyboard.press('Control+s');
    await expect.poll(async () => (await loadProject(store)).project).toEqual(expected);
    await page.getByRole('button', { name: 'Close ' + fixtureName, exact: true }).click();
    await openNativeProject(app, folder);
    await page.getByLabel('Timeline frames', { exact: true }).click({ position: { x: 62, y: 68 } });
    await expect(page.getByRole('spinbutton', { name: 'Volume (%) for Tone', exact: true })).toHaveValue('75');
    expect(await store.readAudio(project.assets[0].path)).toEqual(bytes);
  } finally {
    await app?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

for (const mode of ['clip', 'sound', 'start', 'high-rate-start'] as const) test(mode === 'high-rate-start'
  ? 'Windows saves and reopens a skipped same-frame Start cue after a 96 kHz trim'
  : mode === 'start'
  ? 'Windows saves and reopens an idle-only timeline Start cue'
  : mode === 'sound' ? 'Windows saves and reopens a sound stopped across layers from Keyframe Properties'
    : 'Windows saves and reopens a clip stopped during a repeat', async ({ playwright }) => {
  test.skip(process.platform !== 'win32' || !binary || !license, 'Requires the packaged Windows editor and fixture license.');
  const root = await mkdtemp(path.join(tmpdir(), 'splash-native-clip-stop-'));
  let app: Awaited<ReturnType<typeof launchNative>> | undefined;
  try {
    const starts = mode === 'start' || mode === 'high-rate-start';
    const { project, bytes } = starts ? timelineStartFixture(mode === 'high-rate-start')
      : mode === 'sound' ? audioAssetStopFixture(false, true) : audioClipStopFixture();
    project.name = fixtureName;
    const folder = path.join(root, project.name + '.spl');
    await mkdir(folder);
    const store = new NodeDirectoryStore(folder);
    for (const asset of project.assets) await store.writeNewAudio(asset.path, bytes);
    await saveProject(store, project, null);
    app = await launchNative(playwright.chromium, root, 'clip-stop', useSceneAudioWorkspace);
    const { page } = app;
    await page.getByRole('button', { name: 'Open editor', exact: true }).click();
    await page.getByRole('button', { name: 'Help', exact: true }).click();
    await page.getByRole('button', { name: 'Register…', exact: true }).click();
    const registration = page.getByRole('dialog', { name: 'Register Splash Animator', exact: true });
    const code = registration.getByLabel('Signed license code');
    if (await code.isVisible()) {
      await code.fill(await readFile(license!, 'utf8'));
      await registration.getByRole('button', { name: 'Register license', exact: true }).click();
      await expect(registration.getByRole('status')).toContainText('License registered.');
    }
    await page.keyboard.press('Escape');
    await openNativeProject(app, folder);
    const expected = starts ? await enableTimelineStarts(page, project)
      : mode === 'sound' ? await stopSoundAcrossLayers(page, project, false, true) : await stopClipDuringRepeat(page, project);
    const wave = page.getByRole('img', { name: 'Timeline layer audio waveforms', exact: true });
    const layer = wave.locator(`[data-layer-audio="${project.layers[0].id}"]`);
    if (mode !== 'high-rate-start') {
      await expect(layer.locator('.bounds')).toHaveAttribute('d', 'M54,2H198V26H54Z');
      await verifyStoppedWaveform(page, project, 198);
    }
    await expect(wave).toHaveAttribute('data-layer-audio-state', 'ready');
    const shape = await layer.locator('[data-layer-audio-samples]').getAttribute('d');
    expect(shape).toBeTruthy();
    await page.keyboard.press('Control+s');
    await expect.poll(async () => (await loadProject(store)).project).toEqual(expected);
    await page.getByRole('button', { name: 'Close ' + fixtureName, exact: true }).click();
    await openNativeProject(app, folder);
    await expect(wave).toHaveAttribute('data-layer-audio-state', 'ready');
    await expect(layer.locator('[data-layer-audio-samples]')).toHaveAttribute('d', shape!);
    if (mode !== 'high-rate-start') await verifyStoppedWaveform(page, project, 198);
    if (starts) {
      const response = wave.locator(`[data-layer-audio="${project.layers[1].id}"]`);
      await expect(response.locator('[data-layer-audio-samples]')).toHaveAttribute('d', /^M198\.5,/);
      await expect(response).toHaveAttribute('aria-label', /Tone \[sound already playing\]/);
    }
    for (const asset of project.assets) expect(await store.readAudio(asset.path)).toEqual(bytes);
  } finally {
    await app?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('Windows draws separate left and right scene and layer waveforms', async ({ playwright }) => {
  test.skip(process.platform !== 'win32' || !binary || !license, 'Requires the packaged editor and fixture license.');
  const root = await mkdtemp(path.join(tmpdir(), 'splash-native-stereo-waveform-'));
  let app: Awaited<ReturnType<typeof launchNative>> | undefined;
  try {
    const { project, path: source, bytes } = stereoTimelineWaveformFixture();
    project.name = fixtureName;
    const folder = path.join(root, project.name + '.spl');
    await mkdir(folder);
    const store = new NodeDirectoryStore(folder);
    await store.writeNewAudio(source, bytes);
    await saveProject(store, project, null);
    app = await launchNative(playwright.chromium, root, 'stereo-waveform', useSceneAudioWorkspace);
    const { page } = app;
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.getByRole('button', { name: 'Open editor', exact: true }).click();
    await page.getByRole('button', { name: 'Help', exact: true }).click();
    await page.getByRole('button', { name: 'Register…', exact: true }).click();
    const register = page.getByRole('dialog', { name: 'Register Splash Animator', exact: true });
    await register.getByLabel('Signed license code').fill(await readFile(license!, 'utf8'));
    await register.getByRole('button', { name: 'Register license', exact: true }).click();
    await expect(register.getByRole('status')).toContainText('License registered.');
    await page.keyboard.press('Escape');
    await openNativeProject(app, folder);
    await verifyStereoTimelineWaveform(page);
    expect(await store.readAudio(source)).toEqual(bytes);
    expect((await loadProject(store)).project).toEqual(project);
  } finally {
    await app?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('Windows clipping reduction survives project save and reopen',async({playwright})=>{
 test.skip(process.platform!=='win32'||!binary||!license,'Requires the packaged editor and fixture license.');
 const root=await mkdtemp(path.join(tmpdir(),'splash-native-reduce-clipping-'));let app:Awaited<ReturnType<typeof launchNative>>|undefined;
 try{
  const {project,bytes}=audioClippingFixture();project.name=fixtureName;const folder=path.join(root,project.name+'.spl');await mkdir(folder);const store=new NodeDirectoryStore(folder);
  await store.writeNewAudio(project.assets[0].path,bytes);await saveProject(store,project,null);
  app=await launchNative(playwright.chromium,root,'reduce-clipping', useSceneAudioWorkspace);const {page}=app;await page.getByRole('button',{name:'Open editor',exact:true}).click();
  await page.getByRole('button',{name:'Help',exact:true}).click();await page.getByRole('button',{name:'Register…',exact:true}).click();
  const registration=page.getByRole('dialog',{name:'Register Splash Animator',exact:true});
  const code = registration.getByLabel('Signed license code');
  if (await code.isVisible()) {
    await code.fill(await readFile(license!, 'utf8'));
    await registration.getByRole('button', { name: 'Register license', exact: true }).click();
    await expect(registration.getByRole('status')).toContainText('License registered.');
  }
  await page.keyboard.press('Escape');
  await openNativeProject(app,folder);await rejectClippedAudioExport(page);const expected=await reduceDraftClipping(page);
  await page.keyboard.press('Control+s');await expect.poll(async()=>(await loadProject(store)).project).toEqual(expected);
  await page.getByRole('button',{name:'Close '+fixtureName,exact:true}).click();await openNativeProject(app,folder);
  await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Edit audio clips...',exact:true}).click();
  await expect(page.getByLabel('Scene master volume (%)',{exact:true})).toHaveValue('66');expect(await store.readAudio(project.assets[0].path)).toEqual(bytes);
 }finally{await app?.close();await rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:200});}
});

for (const shifted of [false, true]) test(shifted
 ? 'Windows frame removal saves the shifted owned audio and shortened scene'
 : 'Windows artwork tail removal retains repeated audio after reopening',async({playwright})=>{
 test.skip(process.platform!=='win32'||!binary||!license,'Requires the packaged editor and fixture license.');
 const root=await mkdtemp(path.join(tmpdir(),'splash-native-audio-tail-'));let app:Awaited<ReturnType<typeof launchNative>>|undefined;
 try{
  const {project,bytes}=shifted ? shiftedAudioTailFixture() : audioTailFixture();
  project.name=fixtureName;const folder=path.join(root,project.name+'.spl');await mkdir(folder);const store=new NodeDirectoryStore(folder);
  await store.writeNewAudio(project.assets[0].path,bytes);await saveProject(store,project,null);
  app=await launchNative(playwright.chromium,root,'audio-tail', useSceneAudioWorkspace);const {page}=app;await page.setViewportSize({width:1280,height:900});await page.getByRole('button',{name:'Open editor',exact:true}).click();
  await page.getByRole('button',{name:'Help',exact:true}).click();await page.getByRole('button',{name:'Register…',exact:true}).click();
  const registration=page.getByRole('dialog',{name:'Register Splash Animator',exact:true});
  const licenseCode = registration.getByLabel('Signed license code');
  if (await licenseCode.isVisible()) {
    await licenseCode.fill(await readFile(license!, 'utf8'));
    await registration.getByRole('button', { name: 'Register license', exact: true }).click();
    await expect(registration.getByRole('status')).toContainText('License registered.');
  }
  await page.keyboard.press('Escape');
  await openNativeProject(app,folder);
  const expected=shifted ? await removeFramesBeforeAudio(page,project) : await removeArtworkTail(page);
  await page.keyboard.press('Control+s');await expect.poll(async()=>(await loadProject(store)).project).toEqual(expected);
  await page.getByRole('button',{name:'Close '+fixtureName,exact:true}).click();await openNativeProject(app,folder);
  await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Edit audio clips...',exact:true}).click();
  await expect(page.getByLabel('Clip 1 total plays',{exact:true})).toHaveValue(shifted ? '2' : '3');
  expect((await loadProject(store)).project).toEqual(expected);
  expect(await store.readAudio(project.assets[0].path)).toEqual(bytes);
 }finally{await app?.close();await rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:200});}
});

test('Windows full-clip fades survive project save and reopen',async({playwright})=>{
 test.skip(process.platform!=='win32'||!binary||!license,'Requires the packaged editor and fixture license.');
 const root=await mkdtemp(path.join(tmpdir(),'splash-native-fade-preset-'));let app:Awaited<ReturnType<typeof launchNative>>|undefined;
 try{
  const {project,bytes}=audioFadeFixture();project.name=fixtureName;const folder=path.join(root,project.name+'.spl');await mkdir(folder);const store=new NodeDirectoryStore(folder);
  await store.writeNewAudio(project.assets[0].path,bytes);await saveProject(store,project,null);
  app=await launchNative(playwright.chromium,root,'fade-preset', useSceneAudioWorkspace);const {page}=app;await page.getByRole('button',{name:'Open editor',exact:true}).click();
  await page.getByRole('button',{name:'Help',exact:true}).click();await page.getByRole('button',{name:'Register…',exact:true}).click();
  const registration=page.getByRole('dialog',{name:'Register Splash Animator',exact:true});
  const code=registration.getByLabel('Signed license code');
  if(await code.isVisible()){
   await code.fill(await readFile(license!,'utf8'));
   await registration.getByRole('button',{name:'Register license',exact:true}).click();
   await expect(registration.getByRole('status')).toContainText('License registered.');
  }
  await page.keyboard.press('Escape');
  await openNativeProject(app,folder);const expected=await applyAudioFadePreset(page);
  await page.keyboard.press('Control+s');await expect.poll(async()=>(await loadProject(store)).project).toEqual(expected);
  await page.getByRole('button',{name:'Close '+fixtureName,exact:true}).click();await openNativeProject(app,folder);
  await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Edit audio clips...',exact:true}).click();
  await showAudioClipSection(page, 'Trim & fades');
  await expect(page.getByLabel('Clip 1 fade in samples',{exact:true})).toHaveValue('2000');await expect(page.getByLabel('Clip 1 fade out samples',{exact:true})).toHaveValue('100');expect(await store.readAudio(project.assets[0].path)).toEqual(bytes);
 }finally{await app?.close();await rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:200});}
});

for (const mode of ['repeats', 'common', 'mixed'] as const) test(mode === 'repeats'
 ? 'Windows timeline waveforms mark trimmed audio repeats'
 : mode === 'mixed' ? 'Windows saves Automatic WAV with adjacent 96 kHz envelope points at mixed rates'
 : 'Windows timeline shows a saved 96 kHz clip with adjacent envelope points', async ({ playwright }, testInfo) => {
 test.skip(process.platform !== 'win32' || !binary || (mode === 'mixed' && !license), 'Requires the packaged Windows editor and a fixture license for export.');
 const root = await mkdtemp(path.join(tmpdir(), 'splash-native-audio-repeat-marks-'));
 let app: Awaited<ReturnType<typeof launchNative>> | undefined;
 try {
  const { project, bytes, second } = mode === 'mixed' ? mixedRateEnvelopeWaveformFixture() : {
   ...(mode === 'common' ? denseEnvelopeWaveformFixture() : repeatWaveformFixture()), second: undefined,
  };
  project.name = fixtureName;
  const folder = path.join(root, project.name + '.spl');
  await mkdir(folder);
  const store = new NodeDirectoryStore(folder);
  await store.writeNewAudio(project.assets[0].path, bytes);
  if (second) await store.writeNewAudio(project.assets[1].path, second);
  await saveProject(store, project, null);
  app = await launchNative(playwright.chromium, root, 'repeat-marks', useSceneAudioWorkspace);
  await app.page.setViewportSize({ width: 1280, height: 900 });
  await app.page.getByRole('button', { name: 'Open editor', exact: true }).click();
  await openNativeProject(app, folder);
  if (mode !== 'repeats') await verifyDenseEnvelopeWaveforms(app.page, project);
  else await verifyRepeatWaveform(app.page, project);
  if (mode === 'mixed') {
   const { page } = app;
   await page.getByRole('button', { name: 'Help', exact: true }).click();
   await page.getByRole('button', { name: 'Register…', exact: true }).click();
   const registration = page.getByRole('dialog', { name: 'Register Splash Animator', exact: true });
   const code = registration.getByLabel('Signed license code');
   if (await code.isVisible()) {
    await code.fill(await readFile(license!, 'utf8'));
    await registration.getByRole('button', { name: 'Register license', exact: true }).click();
    await expect(registration.getByRole('status')).toContainText('License registered.');
   }
   await page.keyboard.press('Escape');
   await page.evaluate(() => {
    Reflect.set(window, 'showSaveFilePicker', async () => ({
     createWritable: async () => {
      const bytes: number[] = [];
      return new WritableStream<Uint8Array>({
       write(chunk) { bytes.push(...chunk); },
       close() { Reflect.set(window, 'autoHighRateWav', bytes); },
      });
     },
    }));
   });
   await page.getByRole('button', { name: 'Control', exact: true }).click();
   await page.getByRole('button', { name: 'Preview saved audio...', exact: true }).click();
   const preview = page.getByRole('dialog', { name: 'Preview audio', exact: true });
   await preview.getByLabel('Use project folder WAV files', { exact: true }).check();
   await expect(preview.getByRole('combobox', { name: 'Audio output sample rate', exact: true })).toHaveValue('source');
   await preview.getByLabel('Audio range first frame').fill('7');
   await preview.getByLabel('Audio range last frame').fill('8');
   await preview.getByRole('button', { name: 'Prepare audio', exact: true }).click();
   await expect(preview.getByText(/Audio prepared. Playback starts/)).toBeVisible();
   await preview.getByRole('button', { name: 'Save prepared WAV to file...', exact: true }).click();
   await expect(preview.getByRole('status')).toHaveText('WAV file saved. PCM16 quantization; no dithering.');
   const saved = Uint8Array.from(await page.evaluate(() => Reflect.get(window, 'autoHighRateWav') as number[]));
   verifyDenseEnvelopeWav(saved, true);
   await writeFile(testInfo.outputPath('high-rate-selected-native.wav'), saved);
  }
  expect((await loadProject(store)).project).toEqual(project);
  expect(await store.readAudio(project.assets[0].path)).toEqual(bytes);
  if (second) expect(await store.readAudio(project.assets[1].path)).toEqual(second);
 } finally {
  await app?.close();
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
 }
});

test('Windows timeline shows why overlapping audio clips are silenced',async({playwright})=>{
 test.skip(process.platform!=='win32'||!binary,'Requires the packaged Windows editor.');
 const root=await mkdtemp(path.join(tmpdir(),'splash-native-audio-state-'));let app:Awaited<ReturnType<typeof launchNative>>|undefined;
 try{
  const {project,bytes}=timelineAudioStateFixture();project.name=fixtureName;
  const folder=path.join(root,project.name+'.spl');await mkdir(folder);const store=new NodeDirectoryStore(folder);
  await store.writeNewAudio(project.assets[0].path,bytes);await saveProject(store,project,null);
  app=await launchNative(playwright.chromium,root,'audio-state', useSceneAudioWorkspace);await app.page.setViewportSize({width:1280,height:900});await app.page.getByRole('button',{name:'Open editor',exact:true}).click();await openNativeProject(app,folder);
  await verifyTimelineAudioState(app.page,project);expect((await loadProject(store)).project).toEqual(project);expect(await store.readAudio(project.assets[0].path)).toEqual(bytes);
 }finally{await app?.close();await rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:200});}
});

test('Windows keeps healthy layer waveforms when an audio file is missing', async ({ playwright }) => {
 test.skip(process.platform !== 'win32' || !binary, 'Requires the packaged Windows editor.');
 const root = await mkdtemp(path.join(tmpdir(), 'splash-native-partial-waveforms-'));
 let app: Awaited<ReturnType<typeof launchNative>> | undefined;
 try {
  const { project, sources } = unavailableLayerAudioFixture();
  project.name = fixtureName;
  const [missing, healthy] = sources;
  const folder = path.join(root, project.name + '.spl');
  await mkdir(folder);
  const store = new NodeDirectoryStore(folder);
  await store.writeNewAudio(healthy.path, healthy.bytes);
  await saveProject(store, project, null);
  app = await launchNative(playwright.chromium, root, 'partial-waveforms', useSceneAudioWorkspace);
  await app.page.getByRole('button', { name: 'Open editor', exact: true }).click();
  await openNativeProject(app, folder);
  const clock = await installMovieAudioClock(app.page, 8000);
  await prepareRangeBeforeMissingAudio(app.page);
  const selected = await prepareRangeWithManualWav(app.page, healthy.bytes);
  await selected.getByRole('button', { name: 'Play audio', exact: true }).click();
  await expect.poll(async () => (await clock()).records.map(({ rate, samples }) => ({ rate, samples })))
    .toEqual([{ rate: 8000, samples: Array(2000).fill(.25) }]);
  await selected.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await verifyPartialLayerWaveforms(app.page, project, () => store.writeNewAudio(missing.path, missing.bytes));
  expect((await loadProject(store)).project).toEqual(project);
  for (const source of sources) expect(await store.readAudio(source.path)).toEqual(source.bytes);
 } finally {
  await app?.close();
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
 }
});

test('Windows timeline mute and solo preserve the saved mix and source audio', async ({ playwright }) => {
 test.skip(process.platform !== 'win32' || !binary || !license, 'Requires the packaged editor and fixture license.');
 const root = await mkdtemp(path.join(tmpdir(), 'splash-native-context-mix-'));
 let app: Awaited<ReturnType<typeof launchNative>> | undefined;
 try {
  const { project, bytes } = timelineMixControlFixture();
  project.name = fixtureName;
  const folder = path.join(root, project.name + '.spl');
  await mkdir(folder);
  const store = new NodeDirectoryStore(folder);
  await store.writeNewAudio(project.assets[0].path, bytes);
  await saveProject(store, project, null);
  app = await launchNative(playwright.chromium, root, 'context-mix', useSceneAudioWorkspace);
  const { page } = app;
  await page.getByRole('button', { name: 'Open editor', exact: true }).click();
  await page.getByRole('button', { name: 'Help', exact: true }).click();
  await page.getByRole('button', { name: 'Register…', exact: true }).click();
  const registration = page.getByRole('dialog', { name: 'Register Splash Animator', exact: true });
  const code = registration.getByLabel('Signed license code');
  if (await code.isVisible()) {
   await code.fill(await readFile(license!, 'utf8'));
   await registration.getByRole('button', { name: 'Register license', exact: true }).click();
   await expect(registration.getByRole('status')).toContainText('License registered.');
  }
  await page.keyboard.press('Escape');
  await openNativeProject(app, folder);
  const expected = await toggleTimelineClipMix(page, project);
  await page.keyboard.press('Control+s');
  await expect.poll(async () => (await loadProject(store)).project).toEqual(expected);
  await page.getByRole('button', { name: 'Close ' + fixtureName, exact: true }).click();
  await openNativeProject(app, folder);
  await page.getByRole('button', { name: 'Edit timeline audio clips', exact: true }).click();
  await expect(page.getByLabel('Solo clip 1 in project mix', { exact: true })).toBeChecked();
  await expect(page.getByLabel('Mute clip 1', { exact: true })).not.toBeChecked();
  expect(await store.readAudio(project.assets[0].path)).toEqual(bytes);
 } finally {
  await app?.close();
  await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
 }
});

test('Windows audio preview schedules 22050 Hz output and releases playback',async({playwright})=>{
 test.skip(process.platform!=='win32'||!binary||!license,'Requires the packaged Windows editor.');
 const root=await mkdtemp(path.join(tmpdir(),'splash-native-audio-rate-'));let app:Awaited<ReturnType<typeof launchNative>>|undefined;
 try{
  app=await launchNative(playwright.chromium,root,'audio-rate');const {page}=app;
  await page.getByRole('button',{name:'Open editor',exact:true}).click();
  await page.getByRole('button',{name:'Help',exact:true}).click();await page.getByRole('button',{name:'Register…',exact:true}).click();const registration=page.getByRole('dialog',{name:'Register Splash Animator',exact:true});await registration.getByLabel('Signed license code').fill(await readFile(license!,'utf8'));await registration.getByRole('button',{name:'Register license',exact:true}).click();await expect(registration.getByRole('status')).toContainText('License registered.');await page.keyboard.press('Escape');
  const before=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
  const dialog=await prepareHalfRateAudio(page),pcm8=await verifyPcm8Export(page),full=await verifyPcm24Export(page);await writeFile(test.info().outputPath('export-pcm8.wav'),Uint8Array.from(pcm8));await writeFile(test.info().outputPath('export-pcm24.wav'),Uint8Array.from(full));await writeFile(test.info().outputPath('selected-pcm24.wav'),Uint8Array.from(await verifyPcm24Selection(page,full)));await writeFile(test.info().outputPath('selected-pcm8.wav'),Uint8Array.from(await verifyPcm8Export(page,pcm8)));const quarter=await verifyQuarterRateAudio(page);await writeFile(test.info().outputPath('quarter-rate.wav'),Uint8Array.from(quarter.full));await writeFile(test.info().outputPath('quarter-rate-selected.wav'),Uint8Array.from(quarter.selected));await dialog.getByRole('button',{name:'Close dialog',exact:true}).click();
  expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);
 }finally{await app?.close();await rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:200});}
});

for (const large of [false, true]) test(large
  ? 'Windows imports, saves, reopens and plays a 256 MiB WAV'
  : 'Windows saves and reopens audio imported before the first project save', async ({ playwright }) => {
  test.skip(process.platform !== 'win32' || !binary || !license, 'Requires the packaged Windows editor and fixture license.');
  if (large) test.setTimeout(180000);
  const root = await mkdtemp(path.join(tmpdir(), 'splash-native-draft-audio-'));
  let app: Awaited<ReturnType<typeof launchNative>> | undefined;
  try {
    app = await launchNative(playwright.chromium, root, 'draft-audio', useSceneAudioWorkspace);
    const { page, owner } = app;
    await page.getByRole('button', { name: 'Open editor', exact: true }).click();
    await page.getByRole('button', { name: 'Help', exact: true }).click();
    await page.getByRole('button', { name: 'Register…', exact: true }).click();
    const register = page.getByRole('dialog', { name: 'Register Splash Animator', exact: true });
    const licenseCode = register.getByLabel('Signed license code');
    if (await licenseCode.isVisible()) {
      await licenseCode.fill(await readFile(license!, 'utf8'));
      await register.getByRole('button', { name: 'Register license', exact: true }).click();
      await expect(register.getByRole('status')).toContainText('License registered.');
    }
    await page.keyboard.press('Escape');
    const file = page.getByRole('button', { name: 'File', exact: true });
    await file.click();
    await page.getByRole('button', { name: 'Import audio to timeline…', exact: true }).click();
    const audio = page.getByRole('dialog', { name: 'Import audio', exact: true });
    const input = audio.getByLabel('Audio file');
    const wav = Buffer.from(pcm16WavFixture(large ? [[12288], [-8192]] : [Array(800).fill(12288)], large ? 48000 : 8000));
    const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
    let expectedHash = hash(wav);
    if (large) {
      await expect(audio.getByText(/up to 256 MiB each/)).toBeVisible();
      const header = wav.subarray(0,44);
      const source = Buffer.alloc(MAX_AUDIO_FILE_BYTES);
      header.copy(source);
      source.writeUInt32LE(source.length-8,4);
      source.writeUInt32LE(source.length-44,40);
      source.fill(wav.subarray(44),44);
      const pathToSource = path.join(root,'draft-256-mib.wav');
      await writeFile(pathToSource,source);
      expectedHash = hash(source);
      // The WebView and fixture share a filesystem. Set the path without uploading it over Playwright.
      await expect(input).toBeVisible();
      const session = await page.context().newCDPSession(page);
      try {
        const {root:{nodeId}} = await session.send('DOM.getDocument');
        const {nodeId:inputId} = await session.send('DOM.querySelector',{nodeId,selector:'dialog[open] input[type="file"]'});
        expect(inputId).toBeGreaterThan(0);
        await session.send('DOM.setFileInputFiles',{nodeId:inputId,files:[pathToSource]});
      } finally {
        await session.detach();
      }
    } else await input.setInputFiles({ name: 'draft.wav', mimeType: 'audio/wav', buffer: wav });
    await audio.getByRole('button', { name: 'Import audio asset', exact: true }).click();
    if (large) await expect(audio).toHaveCount(0,{timeout:60000});
    await expectAudioImportComplete(page, 'Placed on the timeline');
    const stage = page.getByLabel('Drawing stage', { exact: true });
    const before = await projectSnapshot(page);
    const pathToAsset = before.assets[0].path;
    const temporaryFiles = () => page.evaluate(async (projectId) => {
      const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('draft-audio:' + projectId));
      const project = Array.from(new Uint8Array(hash), value => value.toString(16).padStart(2, '0')).join('');
      const storage = await navigator.storage.getDirectory();
      const drafts = await storage.getDirectoryHandle('splash-draft-audio');
      try { await drafts.getDirectoryHandle(project); return true; }
      catch (cause) {
        if (cause instanceof DOMException && cause.name === 'NotFoundError') return false;
        throw cause;
      }
    }, before.id);
    expect(await temporaryFiles()).toBe(true);
    await stage.press('Control+s');
    const save = page.getByRole('dialog', { name: 'Save project', exact: true });
    await save.getByLabel('Project name').fill(fixtureName);
    await Promise.all([
      selectFolder(owner, 'Choose parent folder for new .spl project', root),
      save.getByRole('button', { name: 'Save project folder', exact: true }).click(),
    ]);
    await expect(save.getByRole('alert')).toHaveCount(0);
    await expect(save).toHaveCount(0,{timeout:large?60000:5000});
    expect(await temporaryFiles()).toBe(false);
    const folder = path.join(root, fixtureName + '.spl');
    const stored = await loadProject(new NodeDirectoryStore(folder));
    expect(stored.missingAssets).toEqual([]);
    expect(stored.project).toEqual({ ...before, name: fixtureName });
    expect(hash(await readFile(path.join(folder, pathToAsset)))).toBe(expectedHash);
    await page.getByRole('button', { name: 'Close ' + fixtureName, exact: true }).click();
    await openNativeProject(app, folder);
    await page.setViewportSize({ width: 1200, height: 800 });
    await page.getByRole('separator', { name: 'Resize timeline', exact: true }).press('End');
    await expect(page.locator('[data-waveform-state]')).toHaveAttribute('data-waveform-state', 'ready',{timeout:large?60000:5000});
    await expect(page.locator('[data-waveform-samples]')).not.toHaveAttribute('d', '');
    if (large) {
      expect(stored.project.assets[0].audio).toMatchObject({sampleRate:48000,channels:2,frames:(MAX_AUDIO_FILE_BYTES-44)/4});
      await page.evaluate(() => {
        const outputs: Array<{ rate: number; left: number; right: number }> = [];
        Reflect.set(window,'largeAudioOutputs',outputs);
        const start = AudioBufferSourceNode.prototype.start;
        AudioBufferSourceNode.prototype.start = function(...args: Parameters<typeof start>) {
          start.apply(this,args);
          const buffer = this.buffer;
          if (buffer?.numberOfChannels === 2) outputs.push({rate:buffer.sampleRate,
            left:buffer.getChannelData(0)[0],right:buffer.getChannelData(1)[0]});
        };
      });
      await page.getByRole('button',{name:'Play animation',exact:true}).click();
      await expect.poll(() => page.evaluate(() => Reflect.get(window,'largeAudioOutputs')),{timeout:60000})
        .toContainEqual({rate:48000,left:.375,right:-.25});
    }
  } finally {
    await app?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('Windows exports a browser script preview with two linked sounds', async ({ playwright }, testInfo) => {
  test.skip(process.platform !== 'win32' || !binary || !license, 'Requires the packaged Windows editor and fixture license.');
  const longRun = process.env.SPLASH_QA_LONG_AUDIO_CLOCK === '1';
  const nativeIntervals = longRun ? 1800 : 300;
  const resumedIntervals = longRun ? 1800 : 30;
  const publishedIntervals = nativeIntervals;
  const checkpointTimeout = longRun ? 75000 : 20000;
  test.setTimeout(longRun ? 315000 : 90000);
  const root = testInfo.outputPath('native-script-preview');
  const folder = path.join(root, fixtureName + '.spl');
  await mkdir(folder, { recursive: true });
  const store = new NodeDirectoryStore(folder);
  const project = newProject(fixtureName);
  Object.assign(project, { width: 32, height: 24, duration: 12, fps: 29.97, schemaVersion: 71 });
  const sounds = [
    { id: 'bed', rate: 8000, frames: 3961, pitch: 220, levels: [8192] },
    { id: 'cue', rate: 16000, frames: 6661, pitch: 440, levels: [16384, -8192] },
  ];
  const sources = sounds.map(({ id, rate, frames, pitch, levels }) => ({
    id, path: `assets/audio/${id}.wav`,
    wav: pcm16WavFixture(levels.map(level => Array.from({ length: frames }, (_, sample) =>
      Math.round(level * Math.cos(2 * Math.PI * pitch * sample / rate)))), rate),
    audio: { name: id, format: 'pcm16-wav' as const, sampleRate: rate, channels: levels.length as 1 | 2, frames },
  }));
  project.assets = sources.map(({ id, path, audio }) => ({ id, path, audio }));
  project.libraryLinks = sounds.map(({ id }) => ({ id, kind: 'audio', name: `fx.${id}` }));
  project.frameScripts = [{ frame: 0, source: `
    if (!state.started) {
      stage!.sound!.playLooped("fx.bed");
      stage!.sound!.channel("cue").playLooped("fx.cue");
      state.started = true;
    }
  ` }];
  for (const source of sources) await store.writeNewAudio(source.path, source.wav);
  await saveProject(store, project, null);
  const app = await launchNative(playwright.chromium, root, 'script-audio');
  try {
    const { page, owner } = app;
    await page.getByRole('button', { name: 'Open editor', exact: true }).click();
    await page.getByRole('button', { name: 'Help', exact: true }).click();
    await page.getByRole('button', { name: 'Register…', exact: true }).click();
    const register = page.getByRole('dialog', { name: 'Register Splash Animator', exact: true });
    if (await register.getByLabel('Signed license code').isVisible()) {
      await register.getByLabel('Signed license code').fill(await readFile(license!, 'utf8'));
      await register.getByRole('button', { name: 'Register license', exact: true }).click();
      await expect(register.getByRole('status')).toContainText('License registered.');
    }
    await page.keyboard.press('Escape');
    await openNativeProject(app, folder);
    const recovery = () => page.evaluate(() => localStorage.getItem('splash-recovery-v1'));
    const before = await recovery();
    await page.getByRole('button', { name: 'Control', exact: true }).click();
    const [preview] = await Promise.all([
      page.context().waitForEvent('page'),
      page.getByRole('button', { name: 'Preview saved scripts…', exact: true }).click(),
    ]);
    const playerFrame = preview.frameLocator('iframe[title="Script playback"]');
    await expect(playerFrame.getByRole('status')).toContainText('Ready. Press Play scripts');
    const guard = await playerFrame.locator('body').evaluate(() => {
      let parentReadable = false;
      try { void parent.document.body; parentReadable = true; } catch { /* The preview has an opaque origin. */ }
      const NativeAudio = window.AudioContext, contexts: AudioContext[] = [];
      const active = new Set<AudioBufferSourceNode>();
      const starts: { rate: number; channels: number; when: number; offset: number }[] = [];
      const samples: { tick: number; time: number; starts: number }[] = [];
      let denyFirstActivation = true;
      const activation = { hold: false, release: undefined as (() => void) | undefined, settled: false };
      window.AudioContext = class extends NativeAudio {
        constructor() { super(); contexts.push(this); }
        override async resume() {
          if (denyFirstActivation) {
            denyFirstActivation = false;
            throw new DOMException('Audio activation was denied.', 'NotAllowedError');
          }
          if (!activation.hold) return super.resume();
          await new Promise<void>(resolve => { activation.release = resolve; });
          try { await super.resume(); }
          finally { activation.settled = true; }
        }
      };
      const start = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function (...args: Parameters<typeof start>) {
        active.add(this);
        starts.push({ rate: this.buffer!.sampleRate, channels: this.buffer!.numberOfChannels,
          when: args[0] ?? 0, offset: args[1] ?? 0 });
        return start.apply(this, args);
      };
      const disconnect = AudioBufferSourceNode.prototype.disconnect;
      AudioBufferSourceNode.prototype.disconnect = function (...args: unknown[]) {
        active.delete(this);
        Reflect.apply(disconnect, this, args);
      };
      const status = document.getElementById('script-status')!;
      new MutationObserver(() => {
        const tick = Number(status.textContent?.match(/Tick (\d+)/)?.[1]);
        if (tick && contexts[0]) samples.push({ tick, time: contexts[0].currentTime, starts: starts.length });
      }).observe(status, { childList: true });
      Reflect.set(window, 'nativeScriptSoundProbe', () => ({
        starts, samples, live: active.size, contexts: contexts.map(context => context.state),
      }));
      Reflect.set(window, 'nativeScriptActivation', activation);
      return { parentReadable, origin: self.origin };
    });
    expect(guard).toEqual({ parentReadable: false, origin: 'null' });
    const ipcDenied = await preview.evaluate(async () => {
      try {
        await Reflect.get(window, '__TAURI_INTERNALS__').invoke('read_license');
        return false;
      } catch { return true; }
    });
    expect(ipcDenied).toBe(true);
    const permissions = await playerFrame.locator('body').evaluate(async () => {
      const bridge = Reflect.get(window, '__TAURI_INTERNALS__');
      const ipc = bridge?.invoke
        ? Promise.race([bridge.invoke('read_license').then(() => false, () => true),
          new Promise<boolean>(resolve => setTimeout(() => resolve(true), 500))])
        : Promise.resolve(true);
      const network = new Promise<string>(resolve => {
        addEventListener('securitypolicyviolation', event => resolve(event.effectiveDirective), { once: true });
        setTimeout(() => resolve('no policy event'), 3000);
      });
      void fetch('https://example.invalid/playback-probe').catch(() => {});
      return { ipcDenied: await ipc, networkRule: await network };
    });
    expect(permissions).toEqual({ ipcDenied: true, networkRule: 'connect-src' });
    const sound = () => playerFrame.locator('body').evaluate(() => Reflect.get(window, 'nativeScriptSoundProbe')() as {
      starts: { rate: number; channels: number; when: number; offset: number }[];
      samples: { tick: number; time: number; starts: number }[];
      live: number; contexts: AudioContextState[];
    });
    const waitForNativeTick = (tick: number) => expect.poll(async () => (await sound()).samples.at(-1)?.tick ?? 0,
      { timeout: checkpointTimeout }).toBeGreaterThanOrEqual(tick);
    const nativePlay = playerFrame.getByRole('button', { name: 'Play scripts', exact: true });
    const nativePause = playerFrame.getByRole('button', { name: 'Pause scripts', exact: true });
    await nativePlay.click();
    await expect(playerFrame.getByRole('status')).toContainText('NotAllowedError: Audio activation was denied.');
    await expect.poll(sound).toMatchObject({ starts: [], samples: [], live: 0, contexts: ['suspended'] });

    await nativePlay.click();
    await expect.poll(sound).toMatchObject({
      starts: [{ rate: 8000, channels: 1 }, { rate: 16000, channels: 2 }], live: 2, contexts: ['running'],
    });
    await waitForNativeTick(nativeIntervals + 1);
    const firstRun = await sound();
    const firstTick = firstRun.samples.find(sample => sample.tick === nativeIntervals + 1)!;
    expect(firstRun.starts).toHaveLength(2);
    expect(firstRun.starts[1].when).toBe(firstRun.starts[0].when);
    const firstDrift = firstTick.time - firstRun.starts[0].when - nativeIntervals / project.fps;
    expect(Math.abs(firstDrift)).toBeLessThan(.12);
    await nativePause.click();
    await expect.poll(sound).toMatchObject({ live: 0, contexts: ['suspended'] });
    const paused = await sound();
    const frameBody = playerFrame.locator('body');
    await frameBody.evaluate(() => { Reflect.get(window, 'nativeScriptActivation').hold = true; });
    await nativePlay.click();
    await expect.poll(() => frameBody.evaluate(() => !!Reflect.get(window, 'nativeScriptActivation').release)).toBe(true);
    await nativePause.click();
    await expect(playerFrame.getByRole('status')).toHaveText('Script playback paused.');
    await frameBody.evaluate(() => {
      const activation = Reflect.get(window, 'nativeScriptActivation');
      activation.hold = false;
      activation.release();
    });
    await expect.poll(() => frameBody.evaluate(() => Reflect.get(window, 'nativeScriptActivation').settled)).toBe(true);
    await expect.poll(sound).toEqual(paused);

    await nativePlay.click();
    await expect.poll(async () => (await sound()).samples.some(sample => sample.starts === 4)).toBe(true);
    const resumedNative = await sound();
    const nativeResumeTick = resumedNative.samples.find(sample => sample.starts === 4)!.tick;
    expect(resumedNative.starts[3].when).toBe(resumedNative.starts[2].when);
    for (const [index, { rate, frames }] of sounds.entries()) {
      const offset = (Math.floor((nativeResumeTick - 1) * rate / project.fps) % frames) / rate;
      expect(resumedNative.starts[index + 2].offset).toBeCloseTo(offset, 8);
    }
    await waitForNativeTick(nativeResumeTick + resumedIntervals);
    const finalRun = await sound();
    const finalTick = finalRun.samples.find(sample => sample.tick === nativeResumeTick + resumedIntervals)!;
    const resumedDrift = finalTick.time - resumedNative.starts[2].when - resumedIntervals / project.fps;
    expect(finalRun.starts).toEqual(resumedNative.starts);
    expect(finalRun.live).toBe(2);
    expect(Math.abs(resumedDrift)).toBeLessThan(.12);
    await playerFrame.locator('body').evaluate(() => dispatchEvent(new PageTransitionEvent('pagehide')));
    await expect.poll(sound).toMatchObject({ live: 0, contexts: ['closed'] });
    await preview.close();
    await writeFile(testInfo.outputPath('in-app-windows-script-clock.json'), JSON.stringify({
      nativeIntervals, resumedIntervals, firstTick, firstDrift, nativeResumeTick, finalTick, resumedDrift, starts: finalRun.starts,
    }, null, 2));
    expect(await recovery()).toBe(before);
    await page.getByRole('button', { name: 'Control', exact: true }).click();
    await page.getByRole('button', { name: 'Export script preview…', exact: true }).click();
    const settings = page.getByRole('dialog', { name: 'Export', exact: true });
    await expect(settings.getByLabel('Export format')).toHaveValue('html');
    const send = settings.getByRole('button', { name: 'Export script preview with linked sounds…', exact: true });
    const target = path.join(root, 'splash-script-preview.html');
    const usePicker = (...args: string[]) => exec('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
        path.resolve('tests/native/select-windows-audio-file.ps1'), '-OwnerProcess', String(owner),
        '-Title', 'Save script preview', ...args], { timeout: 20000 });
    await Promise.all([usePicker('-Cancel'), send.press('Enter')]);
    await expect(settings.getByRole('status')).toHaveText('Script preview export cancelled.');
    await expect(readFile(target)).rejects.toMatchObject({ code: 'ENOENT' });

    const [bed, cue] = sources;
    const cuePath = path.join(folder, cue.path);
    await writeFile(cuePath, bed.wav);
    try {
      await send.press('Enter');
      await expect(settings.getByRole('alert')).toContainText('Published WAV does not match its captured metadata.');
      await expect(readFile(target)).rejects.toMatchObject({ code: 'ENOENT' });
      expect(await recovery()).toBe(before);
    } finally { await writeFile(cuePath, cue.wav); }

    await Promise.all([usePicker('-FilePath', target), send.press('Enter')]);
    await expect(settings).toBeHidden();
    expect(await recovery()).toBe(before);
    expect((await loadProject(store)).project).toEqual(project);
    for (const source of sources) expect(await store.readAudio(source.path)).toEqual(source.wav);

    const firefoxRunner = process.env.SPLASH_QA_FIREFOX_PLAYWRIGHT;
    const publishedPlayer = firefoxRunner
      ? (createRequire(import.meta.url)(firefoxRunner) as typeof playwright).firefox : playwright.chromium;
    const browser = await publishedPlayer.launch();
    try {
      const player = await browser.newPage({ offline: true });
      const requests: string[] = [];
      player.on('request', request => { if (/^https?:/.test(request.url())) requests.push(request.url()); });

      await player.addInitScript(() => {
        const starts: { rate: number; frames: number; levels: number[]; when: number; offset: number }[] = [];
        const samples: { tick: number; time: number; starts: number }[] = [];
        const active = new Set<AudioBufferSourceNode>();
        const Context = window.AudioContext;
        const contexts: AudioContext[] = [];
        let deny = true;
        const delayedResume = { hold: false, settled: false, release: undefined as (() => void) | undefined };
        window.AudioContext = class extends Context {
          constructor() { super(); contexts.push(this); }
          override async resume() {
            if (deny) {
              deny = false;
              throw new DOMException('Audio activation was denied.', 'NotAllowedError');
            }
            if (!delayedResume.hold) return super.resume();
            await new Promise<void>(resolve => { delayedResume.release = resolve; });
            try { await super.resume(); }
            finally { delayedResume.settled = true; }
          }
        };
        const start = AudioBufferSourceNode.prototype.start;
        const stop = AudioBufferSourceNode.prototype.stop;
        AudioBufferSourceNode.prototype.start = function (...args: Parameters<typeof start>) {
          const buffer = this.buffer!;
          starts.push({ rate: buffer.sampleRate, frames: buffer.length, when: args[0] ?? 0, offset: args[1] ?? 0,
            levels: Array.from({ length: buffer.numberOfChannels }, (_, channel) => buffer.getChannelData(channel)[0]) });
          active.add(this);
          return start.apply(this, args);
        };
        AudioBufferSourceNode.prototype.stop = function (...args: Parameters<typeof stop>) {
          active.delete(this);
          return stop.apply(this, args);
        };
        addEventListener('DOMContentLoaded', () => {
          const status = document.getElementById('script-status')!;
          new MutationObserver(() => {
            const tick = Number(status.textContent?.match(/Tick (\d+)/)?.[1]);
            const context = contexts[0];
            if (tick && context) samples.push({ tick, time: context.currentTime, starts: starts.length });
          }).observe(status, { childList: true });
        });
        Reflect.set(window, 'scriptPreviewProbe', () => ({ starts, samples, active: active.size, state: contexts[0]?.state }));
        Reflect.set(window, 'scriptPreviewDelayedResume', delayedResume);
      });
      await player.goto(pathToFileURL(target).href);
      const probe = () => player.evaluate(() => Reflect.get(window, 'scriptPreviewProbe')() as {
        starts: { rate: number; frames: number; levels: number[]; when: number; offset: number }[];
        samples: { tick: number; time: number; starts: number }[];
        active: number;
        state?: AudioContextState;
      });
      const play = player.getByRole('button', { name: 'Play scripts', exact: true });
      const pause = player.getByRole('button', { name: 'Pause scripts', exact: true });
      const playerStatus = () => player.getByRole('status').textContent();
      await expect.poll(playerStatus).toContain('Ready. Press Play scripts');
      expect(await probe()).toMatchObject({ starts: [], active: 0 });
      await play.click();
      await expect.poll(playerStatus).toContain('NotAllowedError: Audio activation was denied.');
      await expect.poll(probe).toMatchObject({ starts: [], active: 0, state: 'suspended' });
      await play.click();
      const waitForTick = (tick: number) => expect.poll(() => player.evaluate(() =>
        Reflect.get(window, 'scriptPreviewProbe')().samples.at(-1)?.tick ?? 0), { timeout: checkpointTimeout })
        .toBeGreaterThanOrEqual(tick);
      await waitForTick(1 + publishedIntervals);
      const running = await probe();
      const checkpoint = running.samples.find(sample => sample.tick === 1 + publishedIntervals)!;
      const drift = checkpoint.time - running.starts[0].when - (checkpoint.tick - 1) / project.fps;
      expect(Math.abs(drift)).toBeLessThan(.12);
      expect(running.active).toBe(2);
      expect(running.starts[0].when).toBe(running.starts[1].when);
      expect(running.starts.map(({ rate, frames, levels, offset }) => ({ rate, frames, levels, offset })))
        .toEqual(sounds.map(({ rate, frames, levels }) => ({ rate, frames, levels: levels.map(level => level / 32768), offset: 0 })));
      await pause.click();
      await expect.poll(probe).toMatchObject({ active: 0, state: 'suspended' });
      await player.evaluate(() => { Reflect.get(window, 'scriptPreviewDelayedResume').hold = true; });
      await play.click();
      await expect.poll(() => player.evaluate(() => !!Reflect.get(window, 'scriptPreviewDelayedResume').release)).toBe(true);
      await pause.click();
      await expect.poll(playerStatus).toBe('Script playback paused.');
      await player.evaluate(() => {
        const activation = Reflect.get(window, 'scriptPreviewDelayedResume');
        activation.hold = false;
        activation.release();
      });
      await expect.poll(() => player.evaluate(() => Reflect.get(window, 'scriptPreviewDelayedResume').settled)).toBe(true);
      await expect.poll(probe).toMatchObject({ starts: running.starts, active: 0, state: 'suspended' });
      await play.click();
      await expect.poll(async () => (await probe()).samples.some(sample => sample.starts === 4)).toBe(true);
      const resumed = await probe();
      const resumeTick = resumed.samples.find(sample => sample.starts === 4)!.tick;
      expect(resumed.starts[2].when).toBe(resumed.starts[3].when);
      for (const [index, { rate, frames }] of sounds.entries()) {
        const offset = (Math.floor((resumeTick - 1) * rate / project.fps) % frames) / rate;
        expect(resumed.starts[index + 2].offset).toBeCloseTo(offset, 8);
      }
      await waitForTick(resumeTick + publishedIntervals);
      const continued = await probe();
      const resumedCheckpoint = continued.samples.find(sample => sample.tick === resumeTick + publishedIntervals)!;
      const resumedDrift = resumedCheckpoint.time - resumed.starts[2].when - publishedIntervals / project.fps;
      expect(continued.starts).toEqual(resumed.starts);
      expect(continued.active).toBe(2);
      expect(Math.abs(resumedDrift)).toBeLessThan(.12);
      const checkpoints = [];
      for (const [origin, when] of [[1, running.starts[0].when], [resumeTick, resumed.starts[2].when]]) {
        for (let interval = 300; interval <= publishedIntervals; interval += 300) {
          const sample = continued.samples.find(sample => sample.tick === origin + interval)!;
          const difference = sample.time - when - interval / project.fps;
          expect(Math.abs(difference)).toBeLessThan(.12);
          checkpoints.push({ tick: sample.tick, interval, drift: difference });
        }
      }
      await player.evaluate(() => dispatchEvent(new PageTransitionEvent('pagehide')));
      await expect.poll(probe).toMatchObject({ active: 0, state: 'closed' });
      expect(requests).toEqual([]);
      await writeFile(testInfo.outputPath('windows-script-clock.json'), JSON.stringify({
        engine: publishedPlayer.name(), version: browser.version(), publishedIntervals, checkpoints,
        checkpoint, drift, resumeTick, resumedCheckpoint, resumedDrift, starts: resumed.starts,
      }, null, 2));
    } finally {
      await browser.close();
    }
  } finally {
    await app.close();
  }
});

test('Windows temporary audio preview converts channels without importing assets',async({playwright})=>{
 test.skip(process.platform!=='win32'||!binary,'Requires the packaged Windows editor.');
 const root=await mkdtemp(path.join(tmpdir(),'splash-native-preview-channels-'));
 let app:Awaited<ReturnType<typeof launchNative>>|undefined;
 try{
  app=await launchNative(playwright.chromium,root,'preview-channels');const {page}=app;
  await page.getByRole('button',{name:'Open editor',exact:true}).click();
  const recovery=()=>page.evaluate(()=>localStorage.getItem('splash-recovery-v1')),before=await recovery();
  await page.evaluate(()=>{
   const Base=window.AudioContext,sources:AudioBufferSourceNode[]=[],contexts:AudioContext[]=[];
   Reflect.set(window,'temporarySources',sources);Reflect.set(window,'temporaryContexts',contexts);
   window.AudioContext=class extends Base{
    constructor(options?:AudioContextOptions){super(options);contexts.push(this);}
    override createBufferSource(){const source=super.createBufferSource();sources.push(source);return source;}
   };
  });
  await page.getByRole('button',{name:'Control',exact:true}).click();await page.getByRole('button',{name:'Preview audio...',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Preview audio',exact:true});
  for(const mode of ['mono','stereo'] as const){
   const channels=mode==='mono'?[Array(4000).fill(16384),Array(4000).fill(-8192)]:[Array(4000).fill(16384)];
   await dialog.getByLabel('PCM16 WAV file').setInputFiles({name:'temporary.wav',mimeType:'audio/wav',buffer:Buffer.from(pcm16WavFixture(channels))});
   await dialog.getByLabel('Audio output channels').selectOption(mode);await dialog.getByRole('button',{name:'Prepare audio',exact:true}).click();
   await expect(dialog.getByText(/Audio prepared. Playback starts/)).toBeVisible();await dialog.getByRole('button',{name:'Play audio',exact:true}).click();
   await expect(dialog.getByRole('status')).toHaveText('Playing audio.');
   const actual=await page.evaluate(mode=>{
    const buffer=(Reflect.get(window,'temporarySources') as AudioBufferSourceNode[]).at(-1)!.buffer!;
    return {channels:buffer.numberOfChannels,rate:buffer.sampleRate,valid:Array.from({length:buffer.numberOfChannels},(_,c)=>buffer.getChannelData(c).every((value,i)=>value===(i<4000?(mode==='mono'?.125:.5):0))).every(Boolean)};
   },mode);
   expect(actual).toEqual({channels:mode==='mono'?1:2,rate:8000,valid:true});
   await dialog.getByRole('button',{name:'Stop audio',exact:true}).click();expect(await recovery()).toBe(before);
  }
  await dialog.getByRole('button',{name:'Close dialog',exact:true}).click();
  await expect.poll(()=>page.evaluate(()=>(Reflect.get(window,'temporaryContexts') as AudioContext[]).map(context=>context.state))).toEqual(['closed','closed']);
  expect(await recovery()).toBe(before);
 }finally{await app?.close();await rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:200});}
});

for (const preset of [false, true]) test(preset
 ? 'Windows saves and reopens a right-only channel preset'
 : 'Windows timeline playback preserves animated stereo balance on a mono source',async({playwright})=>{
 test.skip(process.platform!=='win32'||!binary||!license,'Requires the packaged Windows editor and fixture license.');
 const root=await mkdtemp(path.join(tmpdir(),'splash-native-timeline-pan-'));
 let app:Awaited<ReturnType<typeof launchNative>>|undefined;
 try{
  const {project,bytes}=preset ? stereoChannelPresetFixture() : timelinePanFixture();
  project.name=fixtureName;
  const folder=path.join(root,project.name+'.spl');await mkdir(path.join(folder,'assets','audio'),{recursive:true});
  const store = new NodeDirectoryStore(folder);
  await writeFile(path.join(folder,project.assets[0].path),bytes);await saveProject(store,project,null);
  app=await launchNative(playwright.chromium,root,'timeline-pan', useSceneAudioWorkspace);const {page}=app;
  await page.getByRole('button',{name:'Open editor',exact:true}).click();
  await page.getByRole('button',{name:'Help',exact:true}).click();await page.getByRole('button',{name:'Register…',exact:true}).click();
  const registration=page.getByRole('dialog',{name:'Register Splash Animator',exact:true});
  if(await registration.getByLabel('Signed license code').isVisible()){
   await registration.getByLabel('Signed license code').fill(await readFile(license!,'utf8'));
   await registration.getByRole('button',{name:'Register license',exact:true}).click();await expect(registration.getByRole('status')).toContainText('License registered.');
  }
  await page.keyboard.press('Escape');await openNativeProject(app,folder);
  if (preset) {
   const expected = await applyChannelPreset(page, project, 1);
   await page.keyboard.press('Control+s');
   await expect.poll(async () => (await loadProject(store)).project).toEqual(expected);
   await page.getByRole('button', { name: 'Close ' + fixtureName, exact: true }).click();
   await openNativeProject(app, folder);
   await page.getByRole('button', { name: 'Control', exact: true }).click();
   await page.getByRole('button', { name: 'Edit audio clips...', exact: true }).click();
   await expect(page.getByRole('combobox', { name: 'Clip 1 channel preset', exact: true })).toHaveValue('1');
   expect((await loadProject(store)).project).toEqual(expected);
  } else {
   const recovery=()=>page.evaluate(()=>localStorage.getItem('splash-recovery-v1')),before=await recovery();
   await verifyTimelinePanPlayback(page);
   expect(await recovery()).toBe(before);expect((await loadProject(store)).project).toEqual(project);
  }
  expect(await readFile(path.join(folder,project.assets[0].path))).toEqual(Buffer.from(bytes));
 }finally{await app?.close();await rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:200});}
});

async function localPort() {
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject).listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('No loopback port');
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
  return address.port;
}

async function selectFolder(owner: number, title: string, folder?: string) {
  await exec(
    'powershell.exe',
    [
      '-NoProfile',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      path.resolve('tests/native/select-windows-project-folder.ps1'),
      '-OwnerProcess',
      String(owner),
      '-Title',
      title,
      ...(folder === undefined ? ['-Cancel'] : ['-Folder', folder]),
    ],
    { timeout: 20_000 },
  );
}

function fixture(bitmap: string): Project {
  const project = newProject();
  Object.assign(project, { width: 500, height: 300, fps: 18, duration: 10 });
  const art: Vector = {
    id: 'native-art',
    kind: 'rectangle',
    x: 0,
    y: 0,
    width: 45,
    height: 45,
    rotation: 0,
    fill: '#e63122',
    stroke: '#000000',
    strokeWidth: 0,
    points: [],
  };
  const inner: SymbolDefinition = {
    id: 'native-inner',
    name: 'Nested artwork',
    width: 130,
    height: 85,
    shapes: [art],
    timeline: { duration: 8, keys: [{ frame: 6, shapes: [{ ...art, x: 75 }] }] },
  };
  const outer: SymbolDefinition = {
    id: 'native-outer',
    name: 'Outer artwork',
    width: 150,
    height: 100,
    shapes: [symbolInstance(inner, 10, 10)],
  };
  project.symbols = [inner, outer];
  project.layers[0].drawingMode = 'object';
  project.layers[0].keys[0].shapes = [symbolInstance(outer, 65, 65)];
  project.assets = [
    {
      id: 'native-bitmap',
      path: 'assets/bitmaps/native-bitmap.json',
      bitmap: { name: 'Native bitmap', width: 1, height: 1, dataUrl: bitmap },
    },
  ];
  return project;
}

async function projectSnapshot(page: Page) {
  return page.evaluate(
    () => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project as Project,
  );
}

async function launchNative(
  chromium: typeof import('@playwright/test').chromium,
  root: string,
  profile: string,
  beforeNavigation?: (page: Page) => Promise<void>,
) {
  const endpoint = `http://127.0.0.1:${await localPort()}`;
  const app = spawn(path.resolve(binary!), [], {
    stdio: 'ignore',
    env: {
      ...process.env,
      SPLASH_NATIVE_PROJECT_SAVE_FOLDER: root,
      SPLASH_NATIVE_PROJECT_OPEN_FOLDER: path.join(root, fixtureName + '.spl'),
      WEBVIEW2_USER_DATA_FOLDER: path.join(root, profile),
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${new URL(endpoint).port} --remote-debugging-address=127.0.0.1`,
    },
  });
  const stopped = new Promise<void>((resolve) => {
    app.once('exit', () => resolve());
    app.once('error', () => resolve());
  });
  let browser: Awaited<ReturnType<typeof chromium.connectOverCDP>> | undefined;
  async function close(interrupt = false) {
    const killed = app.kill();
    await stopped;
    await browser?.close();
    if (interrupt && !killed)
      throw Error('The fixture editor was already stopped before interruption.');
  }
  try {
    if (!app.pid) throw Error('Unable to launch the native editor.');
    const packaged = (url: string) => /^https?:\/\/tauri\.localhost\//.test(url);
    await expect
      .poll(
        async () => {
          try {
            const targets = (await (await fetch(`${endpoint}/json/list`)).json()) as {
              url: string;
            }[];
            return targets.some((target) => packaged(target.url));
          } catch {
            return false;
          }
        },
        { timeout: 30_000 },
      )
      .toBe(true);
    browser = await chromium.connectOverCDP(endpoint);
    const context = browser.contexts()[0];
    const page = context.pages()[0] ?? (await context.waitForEvent('page'));
    const connection = await browser.newBrowserCDPSession();
    const { targetInfos } = await connection.send('Target.getTargets');
    const editor = targetInfos.find((target) => target.type === 'page' && packaged(target.url));
    if (!editor) throw Error('The native WebView did not open the packaged editor.');
    await beforeNavigation?.(page);
    await page.goto(editor.url, { waitUntil: beforeNavigation ? 'commit' : 'load' });
    return { owner: app.pid, page, close, stopped, connection };
  } catch (error) {
    await close();
    throw error;
  }
}

async function openNativeProject(
  { page, owner }: Awaited<ReturnType<typeof launchNative>>,
  folder: string,
) {
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await Promise.all([
    selectFolder(owner, 'Open a .spl project folder', folder),
    page.getByRole('button', { name: /^Open \.spl folder…/ }).click(),
  ]);
  await expect(
    page.getByRole('button', { name: 'Close ' + fixtureName, exact: true }),
  ).toBeVisible();
  await expect(page.locator('.status-message').first()).toContainText('Opened ' + fixtureName);
  await page.getByRole('combobox', { name: 'Zoom', exact: true }).selectOption('1');
}

function sampleArtwork(page: Page, points: [number, number][]) {
  return page
    .getByLabel('Drawing stage', { exact: true })
    .evaluate((canvas: HTMLCanvasElement, points) => {
      const context = canvas.getContext('2d')!;
      return points.map(([x, y]) =>
        Array.from(
          context.getImageData(
            Math.round(canvas.width / 2 + (x - 250) * devicePixelRatio),
            Math.round(canvas.height / 2 + (y - 150) * devicePixelRatio),
            1,
            1,
          ).data,
        ),
      );
    }, points);
}

test('Windows sustained mixed editing releases the dense document on close', async ({ playwright }, testInfo) => {
  test.skip(process.platform !== 'win32' || !binary || !process.env.SPLASH_NATIVE_STRESS,
    'Requires the packaged editor and SPLASH_NATIVE_STRESS=1.');
  test.setTimeout(300_000);
  const root = testInfo.outputPath('native-profile');
  await mkdir(root, { recursive: true });
  const project = denseDrawingProject(false, true, true);
  project.name = 'Dense native session';
  addDenseTimeline(project);
  const recoveryKey = 'splash-recovery-v1';
  let current: Awaited<ReturnType<typeof launchNative>> | undefined;
  try {
    current = await launchNative(playwright.chromium, root, 'mixed', async page => {
      await page.addInitScript(({ key, project }) => {
        if (!sessionStorage.getItem('dense-seeded')) {
          localStorage.setItem(key, JSON.stringify({ project, folder: null, manifest: null }));
          sessionStorage.setItem('dense-seeded', '1');
        }
      }, { key: recoveryKey, project });
    });
    const { page, owner, connection } = current;
    const pageErrors: string[] = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    let liveWorkers = 0, peakWorkers = 0, closedWorkers = 0;
    page.on('worker', worker => {
      peakWorkers = Math.max(peakWorkers, ++liveWorkers);
      worker.once('close', () => { liveWorkers--; closedWorkers++; });
    });
    const session = await page.context().newCDPSession(page);
    const memory = async () => {
      await page.evaluate(async () => {
        for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
      });
      await session.send('HeapProfiler.collectGarbage');
      const heap = await session.send('Runtime.getHeapUsage');
      const { processInfo } = await connection.send('SystemInfo.getProcessInfo');
      const ids = [...new Set([owner, ...processInfo.map(process => process.id)])];
      const { stdout } = await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
        `Get-Process -Id ${ids.join(',')} -ErrorAction SilentlyContinue | Select-Object Id,PrivateMemorySize64,WorkingSet64 | ConvertTo-Json -Compress`],
      { timeout: 10_000 });
      const output = JSON.parse(stdout) as { PrivateMemorySize64: number; WorkingSet64: number }[] |
        { PrivateMemorySize64: number; WorkingSet64: number };
      const processes = Array.isArray(output) ? output : [output];
      expect(processes.length).toBeGreaterThan(1);
      return {
        heap: heap.usedSize,
        backing: heap.backingStorageSize,
        privateBytes: processes.reduce((total, process) => total + process.PrivateMemorySize64, 0),
        workingSet: processes.reduce((total, process) => total + process.WorkingSet64, 0),
        processes: processes.length,
      };
    };
    await page.getByRole('button', { name: 'Open editor', exact: true }).click();
    await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
    await page.getByRole('combobox', { name: 'Zoom', exact: true }).selectOption('1');
    const stage = page.getByLabel('Drawing stage', { exact: true });
    const timeline = page.getByLabel('Timeline frames', { exact: true });
    const move = async (x: number, y: number) => {
      const point = await stage.evaluate((canvas: HTMLCanvasElement, { x, y, width, height }) => {
        const rect = canvas.getBoundingClientRect();
        return {
          x: rect.left + rect.width * (0.5 + (x - width / 2) * devicePixelRatio / canvas.width),
          y: rect.top + rect.height * (0.5 + (y - height / 2) * devicePixelRatio / canvas.height),
        };
      }, { x, y, width: project.width, height: project.height });
      await page.mouse.move(point.x, point.y);
    };
    const started = performance.now();
    const checkpoints = [await memory()];
    const releaseMs: number[] = [];
    let expected = project;
    for (let cycle = 0; cycle < 6; cycle++) {
      await stage.press('Enter');
      await expect(timeline).toHaveAccessibleDescription(/Frame 4\d\d of 480/, { timeout: 26_000 });
      await expect(timeline).toHaveAccessibleDescription(/Frame [1-9]\d? of 480/, { timeout: 14_000 });
      await stage.press('Enter');
      await timeline.press('Home');
      for (const [index, tool] of (['Brush', 'Pencil'] as const).entries()) {
        await page.getByRole('button', { name: tool, exact: true }).click();
        await page.getByLabel(tool === 'Brush' ? 'Separate brush objects' : 'Separate Pencil objects',
          { exact: true }).check();
        const y = 280 + 11 * cycle + 5 * index;
        await move(275, y);
        await page.mouse.down();
        await move(325, y);
        const release = performance.now();
        await page.mouse.up();
        await expect.poll(() => page.evaluate(key => {
          const { project } = JSON.parse(localStorage.getItem(key)!) as { project: Project };
          return project.layers[0].keys[0].shapes.length;
        }, recoveryKey)).toBe(project.layers[0].keys[0].shapes.length + 2 * cycle + index + 1);
        releaseMs.push(performance.now() - release);
      }
      const before = await projectSnapshot(page);
      const ink = before.layers[0].keys[0].shapes[1];
      const dx = cycle % 2 ? -20 : 20;
      await page.getByRole('button', { name: 'Selection', exact: true }).click();
      await move(ink.x + 42, 125);
      await page.mouse.down();
      await move(ink.x + 42 + dx, 125);
      await page.mouse.up();
      expected = structuredClone(before);
      expected.layers[0].keys[0].shapes[1].x += dx;
      const matches = async (project: Project) =>
        JSON.stringify(await projectSnapshot(page)) === JSON.stringify(project);
      await expect.poll(() => matches(expected)).toBe(true);
      await stage.press('Control+z');
      await expect.poll(() => matches(before)).toBe(true);
      await stage.press('Control+Shift+z');
      await expect.poll(() => matches(expected)).toBe(true);
      if (cycle % 2 === 1) checkpoints.push(await memory());
    }
    const trimNotice = page.getByRole('status').filter({ hasText: 'Older Undo history was trimmed.' });
    await expect(trimNotice).toBeVisible();
    await expect.poll(() => liveWorkers).toBe(0);
    expect({ peakWorkers, closedWorkers }).toEqual({ peakWorkers: 1, closedWorkers: 12 });
    expect(expected.layers.slice(1)).toEqual(project.layers.slice(1));
    expect(expected.symbols).toEqual(project.symbols);
    const beforeClose = await page.evaluate(key => localStorage.getItem(key), recoveryKey);
    expect(beforeClose === JSON.stringify({ project: expected, folder: null, manifest: null })).toBe(true);
    const close = page.getByRole('button', { name: 'Close ' + project.name, exact: true });
    await close.click();
    const prompt = page.getByRole('dialog', { name: 'Close project', exact: true });
    await prompt.getByRole('button', { name: 'Cancel', exact: true }).click();
    expect(await page.evaluate(key => localStorage.getItem(key), recoveryKey) === beforeClose).toBe(true);
    await close.click();
    await prompt.getByRole('button', { name: 'Discard changes', exact: true }).click();
    await expect(close).toHaveCount(0);
    await expect(trimNotice).toHaveCount(0);
    await expect(timeline).toHaveAccessibleDescription(new RegExp(`Frame 1 of ${newProject().duration}\\.`));
    expect(await page.evaluate(key => localStorage.getItem(key), recoveryKey)).toBeNull();
    const afterClose = await memory();
    console.info('native dense session observations', JSON.stringify({
      elapsed: performance.now() - started, releaseMs, checkpoints, afterClose, peakWorkers, closedWorkers,
    }));
    expect(afterClose.heap).toBeLessThan(checkpoints.at(-1)!.heap);
    expect(afterClose.backing).toBeLessThan(checkpoints.at(-1)!.backing!);
    expect(pageErrors).toEqual([]);
    await session.detach();
  } finally {
    await current?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('native Windows forced colors distinguishes the selected drawing tool from keyboard focus', async ({ playwright }) => {
  test.skip(process.platform !== 'win32' || !binary, 'Requires the bundled Windows editor.');
  const root = await mkdtemp(path.join(tmpdir(), 'splash-native-forced-tools-'));
  const project = newProject();
  let app: Awaited<ReturnType<typeof launchNative>> | undefined;
  try {
    app = await launchNative(playwright.chromium, root, 'forced-tools', async page => {
      await page.addInitScript(project => {
        localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
      }, project);
    });
    const { page } = app;
    await page.emulateMedia({ forcedColors: 'active' });
    await page.getByRole('button', { name: 'Open editor', exact: true }).click();
    await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
    const tools = page.getByRole('complementary', { name: 'Drawing tools' });
    const selection = tools.getByRole('button', { name: 'Selection', exact: true });
    const rectangle = tools.getByRole('button', { name: 'Rectangle', exact: true });
    await rectangle.focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    await expect(rectangle).toBeFocused();
    const selections = await tools.evaluate(element => {
      const active = getComputedStyle(element.querySelector('[aria-pressed="true"]')!);
      const focus = getComputedStyle(element.querySelector(':focus-visible')!);
      const sample = element.ownerDocument.createElement('span');
      sample.style.cssText = 'forced-color-adjust:none;background:Highlight;color:HighlightText';
      element.append(sample);
      const palette = getComputedStyle(sample);
      const result = {
        highlight: active.backgroundColor === palette.backgroundColor && active.color === palette.color,
        distinct: active.backgroundColor !== focus.backgroundColor,
        outline: focus.outlineStyle, width: focus.outlineWidth,
      };
      sample.remove();
      return result;
    });
    expect(selections).toEqual({ highlight: true, distinct: true, outline: 'solid', width: '2px' });
    await rectangle.press('Enter');
    await expect(selection).toHaveAttribute('aria-pressed', 'false');
    await expect(rectangle).toHaveAttribute('aria-pressed', 'true');
    const accessibility = await page.context().newCDPSession(page);
    try {
      const { nodes } = await accessibility.send('Accessibility.getFullAXTree');
      const tool = nodes.find(node => !node.ignored && node.name?.value === 'Rectangle' &&
        node.properties?.some(property => property.name === 'pressed'));
      expect(tool?.role?.value).toBe('button');
      expect(String(tool?.properties?.find(property => property.name === 'pressed')?.value.value)).toBe('true');
    } finally { await accessibility.detach(); }

    const stage = page.getByLabel('Drawing stage', { exact: true });
    const box = (await stage.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2 - 25, box.y + box.height / 2 - 25);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 25, box.y + box.height / 2 + 25, { steps: 3 });
    await page.mouse.up();
    await expect.poll(async () => (await projectSnapshot(page)).layers[0].keys[0].shapes.length).toBe(1);
    await stage.press('Control+z');
    await expect.poll(() => projectSnapshot(page)).toEqual(project);
  } finally {
    await app?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('native script title bar commits before closing', async ({ playwright }) => {
  test.skip(process.platform !== 'win32' || !binary, 'Requires the bundled Windows editor.');
  const root = await mkdtemp(path.join(tmpdir(), 'splash-native-script-close-'));
  const project = newProject();
  project.frameScripts = [{ frame: 0, source: '// Original' }];
  let app: Awaited<ReturnType<typeof launchNative>> | undefined;
  try {
    app = await launchNative(playwright.chromium, root, 'script-close', async page => {
      await page.addInitScript(project => {
        if (!location.hash) localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
      }, project);
    });
    const { page, owner } = app;
    await page.getByRole('button', { name: 'Open editor', exact: true }).click();
    await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
    await expect(page.getByText('Recovered changes · save to commit them', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Control', exact: true }).click();
    const [floating] = await Promise.all([
      page.context().waitForEvent('page'),
      page.getByRole('button', { name: 'Edit current frame source…', exact: true }).click(),
    ]);
    const dialog = floating.getByRole('dialog', { name: 'Edit frame source', exact: true });
    const oversized = 'é'.repeat(131073);
    await fillSource(sourceEditor(dialog), oversized);
    const feedback = dialog.getByLabel('Frame save status', { exact: true });
    await expect(feedback).toHaveAttribute('aria-live', 'polite');
    await expect(feedback).toHaveText('Frame changes pending.');
    const accessibility = await floating.context().newCDPSession(floating);
    try {
      const { nodes } = await accessibility.send('Accessibility.getFullAXTree');
      expect(nodes.some(node => !node.ignored && node.name?.value === 'Frame changes pending.')).toBe(true);
    } finally { await accessibility.detach(); }
    await expect(dialog.getByRole('button', { name: 'Close dialog', exact: true })).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Apply frame source', exact: true }).click();
    await expect(feedback).toContainText('Frame changes remain unsaved.');
    expect(await projectSnapshot(page)).toEqual(project);
    const text = 'const pending: number = 42;';
    await fillSource(sourceEditor(dialog), text);
    expect(new URL(floating.url()).origin).toBe(new URL(page.url()).origin);
    expect(await projectSnapshot(page)).toEqual(project);
    // Require the close request to save the draft while the WebView is alive.
    await floating.evaluate(() => {
      for (const name of ['blur', 'focusout', 'pagehide'])
        window.addEventListener(name, event => event.stopImmediatePropagation(), { capture: true });
    });
    const close = floating.waitForEvent('close');
    await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', [
      'Add-Type -AssemblyName UIAutomationClient',
      '$root = [Windows.Automation.AutomationElement]::RootElement',
      '$match = New-Object Windows.Automation.PropertyCondition([Windows.Automation.AutomationElement]::ProcessIdProperty, ' + owner + ')',
      '$panel = $root.FindAll([Windows.Automation.TreeScope]::Children, $match) | Where-Object { $_.Current.Name -like "Script Editor*Splash Animator" }',
      'if (@($panel).Count -ne 1) { throw "Expected exactly one script editor owned by the fixture" }',
      'Add-Type -Name ScriptClose -Namespace SplashTest -MemberDefinition \'[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool PostMessage(System.IntPtr handle, uint message, System.IntPtr wParam, System.IntPtr lParam);\'',
      '$handle = [IntPtr]$panel.Current.NativeWindowHandle',
      'foreach ($attempt in 1..2) { [void][SplashTest.ScriptClose]::PostMessage($handle, 0x10, [IntPtr]::Zero, [IntPtr]::Zero) }',
    ].join('; ')], { timeout: 10_000 });
    await close;
    await expect.poll(() => projectSnapshot(page)).toEqual({ ...project, frameScripts: [{ frame: 0, layerId: project.layers[0].id, source: text }] });
    await expect(page.getByRole('dialog', { name: 'Edit frame source', exact: true })).toHaveCount(0);
    await expect(page.getByRole('tab', { name: 'Script Editor', exact: true })).toHaveCount(0);
    await page.getByLabel('Drawing stage', { exact: true }).press('Control+z');
    await expect.poll(() => projectSnapshot(page)).toEqual(project);
  } finally {
    await app?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('native Windows Code Editor preferences reach the open floating editor and canvas dock', async ({ playwright }) => {
  test.skip(process.platform !== 'win32' || !binary, 'Requires the bundled Windows editor.');
  const root = await mkdtemp(path.join(tmpdir(), 'splash-native-code-preferences-'));
  const project = newProject();
  const original = 'const draft = 1;\n';
  project.frameScripts = [{ frame: 0, source: original, layerId: project.layers[0].id }];
  let app: Awaited<ReturnType<typeof launchNative>> | undefined;
  try {
    app = await launchNative(playwright.chromium, root, 'code-preferences', async page => {
      await page.addInitScript(project => {
        if (!location.hash) localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
      }, project);
    });
    const { page } = app;
    await page.getByRole('button', { name: 'Open editor', exact: true }).click();
    await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
    await expect(page.getByText('Recovered changes · save to commit them', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Control', exact: true }).click();
    const [floating] = await Promise.all([
      page.context().waitForEvent('page'),
      page.getByRole('button', { name: 'Edit current frame source…', exact: true }).click(),
    ]);
    const dialog = floating.getByRole('dialog', { name: 'Edit frame source', exact: true });
    const editor = sourceEditor(dialog);
    const model = dialog.locator('.monaco-editor:visible');
    await expectSource(editor, original);
    const uri = await model.getAttribute('data-uri');
    const before = await projectSnapshot(page);

    await page.getByRole('button', { name: 'File', exact: true }).click();
    await page.getByRole('button', { name: 'Preferences…', exact: true }).click();
    const preferences = page.getByRole('dialog', { name: 'Preferences', exact: true });
    await preferences.getByRole('tab', { name: 'Code Editor', exact: true }).click();
    await preferences.getByLabel('Indent using').selectOption('tabs');
    await preferences.getByLabel('Indent size').selectOption('6');
    await preferences.getByLabel('Font size (px)').fill('18');
    await preferences.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(dialog.locator('.view-lines:visible')).toHaveCSS('font-size', '18px');
    await expect(model).toHaveAttribute('data-uri', uri!);
    await expectSource(editor, original);
    expect(await projectSnapshot(page)).toEqual(before);

    await editor.press('Control+End');
    await editor.press('Tab');
    await floating.keyboard.insertText('const floating = 2;');
    const authored = original + '\tconst floating = 2;';
    await expectSource(editor, authored);
    await Promise.all([
      floating.waitForEvent('close'),
      dialog.getByLabel('Script editor location').selectOption('canvas'),
    ]);
    const dock = page.locator('#canvas-script-panel');
    const dockedEditor = sourceEditor(dock);
    await expectSource(dockedEditor, authored);
    await expect(dock.locator('.view-lines:visible')).toHaveCSS('font-size', '18px');
    await dockedEditor.press('Control+End');
    await dockedEditor.press('Enter');
    await page.keyboard.insertText('const docked = 3;');
    const final = authored + '\n\tconst docked = 3;';
    await expectSource(dockedEditor, final);
    await dock.getByRole('button', { name: 'Apply frame source', exact: true }).click();
    await expect.poll(() => projectSnapshot(page))
      .toEqual({ ...before, frameScripts: [{ ...project.frameScripts![0], source: final }] });
    await dockedEditor.press('Control+End');
    await page.keyboard.insertText('\nArray.fr');
    await expect(dock.getByRole('listitem', { name: /from/ })).toBeVisible();
  } finally {
    await app?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('Windows menu bar controls the native window', async ({ playwright }) => {
  test.skip(process.platform !== 'win32' || !binary, 'Requires the bundled Windows editor.');
  const root = await mkdtemp(path.join(tmpdir(), 'splash-native-window-'));
  let current: Awaited<ReturnType<typeof launchNative>> | undefined;
  let releaseEditor!: () => void;
  const editorAllowed = new Promise<void>((resolve) => {
    releaseEditor = resolve;
  });
  try {
    current = await launchNative(playwright.chromium, root, 'window', async (target) => {
      await target.route(
        (url) => /\/assets\/start-editor-[\w-]+\.js$/.test(url.pathname),
        async (route) => {
          await editorAllowed;
          await route.continue();
        },
      );
    });
    const { page, stopped } = current;
    const openEditor = (target: Page) =>
      target
        .getByRole('dialog', { name: 'Splash Animator startup' })
        .getByRole('button', { name: 'Open editor', exact: true })
        .click();
    function state(target: Page, name: 'is_decorated' | 'is_maximized' | 'is_minimized') {
      return target.evaluate((command) => {
        const tauri = window as unknown as {
          __TAURI_INTERNALS__: { invoke: (command: string) => Promise<boolean> };
        };
        return tauri.__TAURI_INTERNALS__.invoke('plugin:window|' + command);
      }, name);
    }

    const menu = page.getByRole('navigation', { name: 'Application menu' });
    const controls = menu.getByRole('group', { name: 'Window controls' });
    const splash = page.getByRole('dialog', { name: 'Splash Animator startup' });
    await expect(splash.getByRole('status')).toHaveText('Starting Splash Animator…');
    for (const name of ['File', 'Edit', 'View', 'Insert', 'Control', 'Window', 'Help']) {
      await expect(menu.getByRole('button', { name, exact: true })).toBeDisabled();
    }
    await expect(controls.getByRole('button', { name: 'Minimize window' })).toBeEnabled();
    await expect(controls.getByRole('button', { name: 'Close window' })).toBeEnabled();
    expect(await state(page, 'is_decorated')).toBe(false);

    await controls.getByRole('button', { name: 'Maximize window' }).click();
    await expect.poll(() => state(page, 'is_maximized')).toBe(true);
    await controls.getByRole('button', { name: 'Restore window' }).click();
    await expect.poll(() => state(page, 'is_maximized')).toBe(false);
    await menu.locator('[data-tauri-drag-region]').dblclick();
    await expect.poll(() => state(page, 'is_maximized')).toBe(true);

    releaseEditor();
    await expect(splash.getByRole('button', { name: 'Open editor' })).toBeVisible();
    await expect(splash).toHaveCSS('backdrop-filter', 'blur(4px)');
    await expect(menu).toHaveCSS('backdrop-filter', 'none');
    const menuBounds = (await menu.boundingBox())!;
    const splashBounds = (await splash.boundingBox())!;
    expect(splashBounds.y).toBe(menuBounds.y + menuBounds.height);
    await expect(menu.locator('button.publish')).toBeDisabled();
    await expect(page.locator('#app')).toHaveAttribute('inert', '');

    await openEditor(page);
    await menu.getByRole('button', { name: 'File', exact: true }).click();
    await expect(menu.getByRole('button', { name: 'New project', exact: true })).toBeVisible();
    await menu.getByRole('button', { name: 'Help', exact: true }).click();
    const documentationWindow = page.context().waitForEvent('page');
    await menu.getByRole('button', { name: 'Documentation', exact: true }).click();
    const docs = await documentationWindow;
    await expect(docs.getByRole('heading', { name: 'Splash Animator Documentation' })).toBeVisible();
    await docs.getByRole('link', { name: 'Scripting guide and API reference' }).click();
    await expect(docs.getByRole('heading', { name: 'Scripting in Splash Animator' })).toBeVisible();
    expect(await docs.evaluate(() => window.opener)).toBeNull();
    await page.bringToFront();
    await menu.getByRole('button', { name: 'Help', exact: true }).click();
    await menu.getByRole('button', { name: 'Show Splash Screen', exact: true }).click();
    await expect(splash).toBeVisible();
    await expect(menu.getByRole('button', { name: 'File', exact: true })).toBeDisabled();
    await controls.getByRole('button', { name: 'Close window' }).click();
    await stopped;
    await current.close();

    current = await launchNative(playwright.chromium, root, 'minimize');
    await current.page.getByRole('button', { name: 'Minimize window' }).click();
    const minimizedPage = current.page;
    await expect.poll(() => state(minimizedPage, 'is_minimized')).toBe(true);
  } finally {
    releaseEditor();
    await current?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('Windows packaged update dialog starts without a configured release feed', async ({ playwright }, testInfo) => {
  test.skip(process.platform !== 'win32' || !binary, 'Requires the packaged Windows editor.');
  const root = testInfo.outputPath('updater-profile');
  await mkdir(root, { recursive: true });
  const current = await launchNative(playwright.chromium, root, 'webview');
  try {
    const { page } = current;
    await page.getByRole('button', { name: 'Open editor', exact: true }).click();
    const help = page.getByRole('button', { name: 'Help', exact: true });
    await help.click();
    await page.getByRole('button', { name: 'Update…', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Splash Animator Update' });
    await expect(dialog.getByRole('status')).toHaveText('This build has no update feed configured.');
    const config = JSON.parse(await readFile('apps/editor/src-tauri/tauri.conf.json', 'utf8'));
    await expect(dialog.getByTestId('installed-version')).toHaveText(config.version);
    await expect(dialog.getByRole('button', { name: 'Download and install' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(help).toBeFocused();
  } finally {
    await current.close();
  }
});

test('Windows application menus support keyboard navigation and restore dialog focus', async ({ playwright }) => {
  test.skip(process.platform !== 'win32' || !binary, 'Requires the packaged Windows editor.');
  const root = await mkdtemp(path.join(tmpdir(), 'splash-native-menu-keys-'));
  let current: Awaited<ReturnType<typeof launchNative>> | undefined;
  try {
    current = await launchNative(playwright.chromium, root, 'menu-keys');
    const { page } = current;
    const stage = page.getByLabel('Drawing stage', { exact: true });
    await expect(page.getByRole('button', { name: 'Open editor', exact: true })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(stage).toBeFocused();
    const menu = page.getByRole('navigation', { name: 'Application menu', exact: true });
    const file = menu.getByRole('button', { name: 'File', exact: true });
    const help = menu.getByRole('button', { name: 'Help', exact: true });
    await page.keyboard.press('F10');
    await expect(file).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(file).toHaveAttribute('aria-expanded', 'true');
    await expect(menu.getByRole('button', { name: 'New project', exact: true })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(menu.getByRole('button', { name: /^Open \.spl folder/ })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(file).toBeFocused();
    await expect(file).toHaveAttribute('aria-expanded', 'false');

    await page.keyboard.press('ArrowLeft');
    await expect(help).toBeFocused();
    await page.keyboard.press('Space');
    const aboutAction = menu.getByRole('button', { name: 'About', exact: true });
    const registerAction = menu.getByRole('button', { name: 'Register…', exact: true });
    await expect(aboutAction).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(registerAction).toBeFocused();
    await page.keyboard.press('Home');
    await expect(aboutAction).toBeFocused();
    await page.keyboard.press('Enter');
    const about = page.getByRole('dialog', { name: 'About Splash Animator', exact: true });
    await expect(about.getByRole('button', { name: 'Close About', exact: true })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(about.getByRole('link', { name: 'splashanimator.com', exact: true })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(about.getByRole('button', { name: 'Register…', exact: true })).toBeFocused();
    await page.keyboard.press('Enter');
    const register = page.getByRole('dialog', { name: 'Register Splash Animator', exact: true });
    await expect(register.getByRole('textbox', { name: 'Signed license code', exact: true })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(register).toHaveCount(0);
    await expect(help).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(stage).toBeFocused();
  } finally {
    await current?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('Windows File dialogs keep keyboard focus and return it after cancellation', async ({ playwright }) => {
  test.skip(process.platform !== 'win32' || !binary || !license, 'Requires the packaged Windows editor and fixture license.');
  const root = await mkdtemp(path.join(tmpdir(), 'splash-native-file-keys-'));
  let current: Awaited<ReturnType<typeof launchNative>> | undefined;
  try {
    current = await launchNative(playwright.chromium, root, 'file-keys');
    const { page, owner } = current;
    await expect(page.getByRole('button', { name: 'Open editor', exact: true })).toBeFocused();
    await page.keyboard.press('Enter');
    const stage = page.getByLabel('Drawing stage', { exact: true });
    await expect(stage).toBeFocused();
    const menu = page.getByRole('navigation', { name: 'Application menu', exact: true });
    const file = menu.getByRole('button', { name: 'File', exact: true });
    const recovery = () => page.evaluate(() => localStorage.getItem('splash-recovery-v1'));
    await page.getByRole('button', { name: 'Add layer', exact: true }).click();
    await stage.focus();
    const before = await recovery();
    expect(before).not.toBeNull();
    await page.keyboard.press('F10');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await expect(menu.getByRole('button', { name: /^Open \.spl folder/ })).toBeFocused();
    await Promise.all([
      selectFolder(owner, 'Open a .spl project folder'),
      page.keyboard.press('Enter'),
    ]);
    await expect(file).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(stage).toBeFocused();

    await menu.getByRole('button', { name: 'Help', exact: true }).click();
    await menu.getByRole('button', { name: 'Register…', exact: true }).click();
    const register = page.getByRole('dialog', { name: 'Register Splash Animator', exact: true });
    const code = register.getByLabel('Signed license code');
    if (await code.isVisible()) {
      await code.fill(await readFile(license!, 'utf8'));
      await register.getByRole('button', { name: 'Register license', exact: true }).click();
      await expect(register.getByRole('status')).toContainText('License registered.');
    }
    await page.keyboard.press('Escape');
    await expect(register).toHaveCount(0);
    await expect(menu.getByRole('button', { name: 'Help', exact: true })).toBeFocused();
    await page.keyboard.press('F10');
    await expect(file).toBeFocused();
    await page.keyboard.press('ArrowDown');
    for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowDown');
    await expect(menu.getByRole('button', { name: 'Save As / duplicate…', exact: true })).toBeFocused();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Save project', exact: true });
    const name = dialog.getByRole('textbox', { name: 'Project name', exact: true });
    await expect(name).toBeFocused();
    await page.keyboard.press('Control+a');
    await page.keyboard.insertText('Cancelled native save');
    await page.keyboard.press('Tab');
    const save = dialog.getByRole('button', { name: 'Save project folder', exact: true });
    await expect(save).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(dialog.getByRole('button', { name: 'Close dialog', exact: true })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(name).toBeFocused();
    await Promise.all([
      selectFolder(owner, 'Choose parent folder for new .spl project'),
      page.keyboard.press('Enter'),
    ]);
    await expect(name).toBeFocused();
    await expect(name).toHaveValue('Cancelled native save');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(file).toBeFocused();
    expect(await recovery()).toBe(before);
    expect(await readdir(root)).not.toContain('Cancelled native save.spl');

    const documents = page.getByRole('navigation', { name: 'Open documents', exact: true });
    const close = documents.getByRole('button', { name: 'Close Untitled', exact: true });
    const prompt = page.getByRole('dialog', { name: 'Close project', exact: true });
    await close.press('Enter');
    await expect(prompt.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(close).toBeFocused();
    expect(await recovery()).toBe(before);
    await page.keyboard.press('Enter');
    await expect(prompt.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(prompt.getByRole('button', { name: 'Discard changes', exact: true })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(prompt).toHaveCount(0);
    await expect(documents.getByRole('button', { name: 'Switch to Untitled', exact: true })).toBeFocused();
    expect(await recovery()).toBeNull();
  } finally {
    await current?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('Windows Web folder export restores keyboard focus and retries through the native folder chooser', async ({ playwright }, testInfo) => {
  test.skip(process.platform !== 'win32' || !binary || !license, 'Requires the packaged Windows editor and fixture license.');
  const root = await mkdtemp(path.join(tmpdir(), 'splash-native-export-keys-'));
  let current: Awaited<ReturnType<typeof launchNative>> | undefined;
  try {
    const folder = path.join(root, fixtureName + '.spl');
    const exportName = fixtureName.replace(/ /g, '-') + '-web';
    const output = path.join(root, exportName);
    const secondParent = path.join(root, 'configured-export');
    await mkdir(secondParent);
    const project = newProject();
    project.name = fixtureName;
    project.layers[0].drawingMode = 'object';
    project.layers[0].keys[0].shapes = [{
      id: 'native-export-art', kind: 'rectangle', x: 150, y: 100, width: 100, height: 100,
      rotation: 0, points: [], fill: '#ff0000', stroke: '#000000', strokeWidth: 0,
    }];
    project.frameScripts = [{ frame: 0, source: 'globalThis.unexpectedNativeExportScript = true;' }];
    project.schemaVersion = 75;
    const audioPath = 'assets/audio/pan.wav';
    const tone = Array.from({ length: 4800 }, (_, index) => Math.round(16384 * Math.cos(2 * Math.PI * index / 80)));
    const sourceAudio = pcm16WavFixture([tone], 48000);
    project.assets = [{ id: 'pan', path: audioPath,
      audio: { name: 'Pan', format: 'pcm16-wav', sampleRate: 48000, channels: 1, frames: 4800 } }];
    project.audioClips = [{ id: 'pan-clip', assetId: 'pan', startFrame: 1, offsetSamples: 0, gain: .5, startMode: 'event',
      balanceEnvelope: [{ sample: 0, balance: -1 }, { sample: 4000, balance: 1 }] }];
    await mkdir(folder);
    const store = new NodeDirectoryStore(folder);
    await store.writeNewAudio(audioPath, sourceAudio);
    await saveProject(store, project, null);
    const before = await loadProject(store);

    current = await launchNative(playwright.chromium, root, 'export-keys');
    const { page, owner } = current;
    await page.getByRole('button', { name: 'Open editor', exact: true }).press('Enter');
    const menu = page.getByRole('navigation', { name: 'Application menu', exact: true });
    await menu.getByRole('button', { name: 'Help', exact: true }).click();
    await menu.getByRole('button', { name: 'Register…', exact: true }).click();
    const register = page.getByRole('dialog', { name: 'Register Splash Animator', exact: true });
    const code = register.getByLabel('Signed license code');
    if (await code.isVisible()) {
      await code.fill(await readFile(license!, 'utf8'));
      await register.getByRole('button', { name: 'Register license', exact: true }).click();
      await expect(register.getByRole('status')).toContainText('License registered.');
    }
    await page.keyboard.press('Escape');
    await expect(register).toHaveCount(0);
    await openNativeProject(current, folder);
    await expect(page.getByLabel('Drawing stage', { exact: true })).toBeFocused();
    await page.keyboard.press('Control+a');
    await page.keyboard.press('ArrowRight');
    await expect.poll(async () => (await projectSnapshot(page)).layers[0].keys[0].shapes[0].x).toBe(151);
    const draft = await projectSnapshot(page);

    const file = menu.getByRole('button', { name: 'File', exact: true });
    const chooserTitle = `Choose where to create ${exportName}`;
    const settings = page.getByRole('dialog', { name: 'Export', exact: true });
    const exportAction = settings.getByRole('button', { name: 'Export HTML animation…', exact: true });
    const chooseDestination = (parent?: string) => Promise.all([
      selectFolder(owner, chooserTitle, parent),
      page.keyboard.press('Enter'),
    ]);
    async function openQuickExport() {
      await expect(file).toBeFocused();
      await page.keyboard.press('ArrowDown');
      for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowDown');
      await expect(menu.getByRole('button', { name: 'Export HTML animation…', exact: true })).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(settings.getByLabel('Export format')).toHaveValue('html');
      await exportAction.focus();
    }
    await page.keyboard.press('F10');
    await openQuickExport();
    await chooseDestination();
    await expect(exportAction).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(file).toBeFocused();
    expect(await readdir(root)).not.toContain(path.basename(output));
    await openQuickExport();
    await chooseDestination(root);
    await expect(file).toBeFocused();
    await expect.poll(async () => readFile(path.join(output, 'index.html'), 'utf8')).toContain('<!doctype html>');
    const quick = await readFile(path.join(output, 'data', 'animation.js'), 'utf8');
    expect(JSON.parse(quick.trim().slice('globalThis.animation = '.length, -1)).layers[0].keys[0].shapes[0])
      .toMatchObject({ x: 151, fill: '#ff0000' });
    expect(quick).not.toContain('unexpectedNativeExportScript');
    // The fixture confirms the picker's initial folder. Keep the first export and free its name for the WAV export.
    await rename(output, path.join(secondParent, exportName));

    await page.keyboard.press('ArrowDown');
    for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowDown');
    await expect(menu.getByRole('button', { name: 'Export…', exact: true })).toBeFocused();
    await page.keyboard.press('Enter');
    const exporter = page.getByRole('dialog', { name: 'Export', exact: true });
    const format = exporter.getByLabel('Export format', { exact: true });
    const action = exporter.getByRole('button', { name: 'Export HTML animation…', exact: true });
    await expect(format).toBeFocused();
    await format.selectOption('html');
    await exporter.getByLabel('HTML audio format', { exact: true }).selectOption('wav');
    await action.focus();
    await chooseDestination();
    await expect(action).toBeFocused();
    await expect(format).toHaveValue('html');
    expect(await readdir(root)).not.toContain(exportName);
    await chooseDestination(root);
    await expect(exporter).toHaveCount(0);
    await expect(file).toBeFocused();
    expect(await readFile(path.join(output, 'data', 'animation.js'), 'utf8')).toBe(quick);
    expect(await readFile(path.join(output, 'index.html'), 'utf8')).toContain('assets/audio/soundtrack.wav');
    const soundtrack = await readFile(path.join(output, 'assets', 'audio', 'soundtrack.wav'));
    expect(soundtrack.readUInt16LE(22)).toBe(2);
    expect(soundtrack.readUInt32LE(24)).toBe(48000);
    const at = Math.round(48000 / project.fps);
    const samples = [at - 1, at, at + 2000, at + 4000, at + 4800].map(index =>
      [soundtrack.readInt16LE(44 + index * 4), soundtrack.readInt16LE(46 + index * 4)]);
    expect(samples).toEqual([[0, 0], [8192, 0], [8192, 8192], [0, 8192], [0, 0]]);
    await rename(output, path.join(secondParent, `wav-${exportName}`));

    await menu.getByRole('button', { name: 'Control', exact: true }).click();
    await menu.getByRole('button', { name: 'Edit audio clips...', exact: true }).click();
    const clips = page.getByRole('dialog', { name: 'Edit audio clips', exact: true });
    await clips.getByLabel('Clip 1 volume (%)', { exact: true }).fill('400');
    await clips.getByRole('button', { name: 'Apply audio clips', exact: true }).click();
    await clips.getByRole('button', { name: 'Close dialog', exact: true }).click();
    await file.focus();
    await openQuickExport();
    await settings.getByLabel('HTML audio format', { exact: true }).selectOption('wav');
    const guard = settings.getByRole('checkbox', { name: 'Stop export if the mix clips', exact: true });
    await guard.check();
    await exportAction.click();
    await expect(settings.getByRole('alert')).toContainText(/channel samples would clip \(peak 2\.000\)/);
    expect(await readdir(root)).not.toContain(exportName);
    await page.keyboard.press('Escape');
    await page.getByLabel('Drawing stage', { exact: true }).press('Control+z');
    await expect.poll(() => projectSnapshot(page)).toEqual(draft);
    await file.focus();

    await page.evaluate(() => {
      const Native = AudioEncoder;
      globalThis.AudioEncoder = class extends Native {
        override configure(config: AudioEncoderConfig) {
          if (config.codec === 'opus') Reflect.set(window, 'nativeHtmlOpusConfig', config);
          super.configure(config);
        }
      };
    });
    await openQuickExport();
    await settings.getByLabel('HTML audio format', { exact: true }).selectOption('opus');
    const channels = settings.getByLabel('HTML audio channels', { exact: true });
    await expect(channels).toHaveValue('preserve');
    await channels.selectOption('mono');
    const bitrate = settings.getByLabel('HTML Opus target bitrate', { exact: true });
    await expect(bitrate).toHaveValue('128000');
    await bitrate.selectOption('192000');
    await expect(guard).not.toBeChecked();
    await guard.check();
    await exportAction.focus();
    await chooseDestination(root);
    await expect(settings).toHaveCount(0);
    await expect(file).toBeFocused();
    expect(await page.evaluate(() => Reflect.get(window, 'nativeHtmlOpusConfig'))).toMatchObject({
      codec: 'opus', bitrate: 192000, sampleRate: 48000, numberOfChannels: 1,
    });
    expect(await readFile(path.join(output, 'index.html'), 'utf8')).toContain('assets/audio/soundtrack.ogg');
    const opus = await readFile(path.join(output, 'assets', 'audio', 'soundtrack.ogg'));
    await writeFile(testInfo.outputPath('native-html-soundtrack.ogg'), opus);
    const decoded = await page.evaluate(async ({ bytes, tone, at }) => {
      const result = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(new Uint8Array(bytes).buffer);
      let delta = 0, energy = 0;
      const samples = result.getChannelData(0);
      for (let sample = 0; sample < samples.length; sample++) {
        const input = sample - at;
        const balance = Math.min(1, input / 2000 - 1);
        const scale = 1 - Math.abs(balance) / 2;
        const expected = (tone[input] ?? 0) / 65536 * scale;
        delta += (samples[sample] - expected) ** 2;
        energy += expected ** 2;
      }
      return { frames: result.length, channels: result.numberOfChannels, rate: result.sampleRate, error: Math.sqrt(delta / energy) };
    }, { bytes: [...opus], tone, at });
    expect(decoded).toMatchObject({ frames: Math.round(project.duration * 48000 / project.fps), channels: 1, rate: 48000 });
    expect(decoded.error).toBeLessThan(.12);
    await rename(output, path.join(secondParent, `opus-${exportName}`));
    await openQuickExport();
    await settings.getByLabel('HTML audio format', { exact: true }).selectOption('wav-events');
    await exportAction.focus();
    await chooseDestination(root);
    await expect(settings).toHaveCount(0);
    await expect(file).toBeFocused();
    const event = await readFile(path.join(output, 'assets', 'audio', 'event-1.wav'));
    const ordinary = await readFile(path.join(output, 'assets', 'audio', 'soundtrack.wav'));
    expect(event.length).toBe(44 + 4800 * 4);
    expect(event.readInt16LE(44)).toBe(8192);
    expect(ordinary.subarray(44).every(sample => sample === 0)).toBe(true);
    expect(await store.readAudio(audioPath)).toEqual(sourceAudio);
    expect(await projectSnapshot(page)).toEqual(draft);
    expect(await loadProject(store)).toEqual(before);
  } finally {
    await current?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('Windows exports 96 kHz edits in remembered Event WAV and converted HTML Opus', async ({ playwright }, testInfo) => {
  test.skip(process.platform !== 'win32' || !binary || !license, 'Requires the packaged Windows editor and fixture license.');
  const root = await mkdtemp(path.join(tmpdir(), 'splash-native-hi-rate-web-'));
  let app: Awaited<ReturnType<typeof launchNative>> | undefined;
  try {
    const { project, event } = testMovieEventFixture(fixtureName, true);
    addRememberedEventArtwork(project);
    Object.assign(project.assets[0].audio!, { sampleRate: 96000, frames: 92000 });
    setAudioClips(project, [...project.audioClips!, { ...event, offsetSamples: 1,
      volumeEnvelope: [{ sample: 0, gain: .25 }, { sample: 1, gain: 1 }] }]);
    const folder = path.join(root, `${project.name}.spl`), exportName = `${project.name.replace(/ /g, '-')}-remembered-web`;
    await mkdir(folder);
    const tone = Array.from({ length: 92000 }, (_, i) => i < 3 ? 16384 : Math.round(16384 * Math.cos(2 * Math.PI * 523 * (i - 3) / 96000)));
    const store = new NodeDirectoryStore(folder), source = pcm16WavFixture([tone], 96000);
    await store.writeNewAudio(project.assets[0].path, source);
    await saveProject(store, project, null);
    app = await launchNative(playwright.chromium, root, 'high-rate-html');
    const { page, owner } = app;
    await page.getByRole('button', { name: 'Open editor', exact: true }).click();
    await page.getByRole('button', { name: 'Help', exact: true }).click();
    await page.getByRole('button', { name: 'Register…', exact: true }).click();
    const register = page.getByRole('dialog', { name: 'Register Splash Animator', exact: true });
    const code = register.getByLabel('Signed license code');
    if (await code.isVisible()) {
      await code.fill(await readFile(license!, 'utf8'));
      await register.getByRole('button', { name: 'Register license', exact: true }).click();
      await expect(register.getByRole('status')).toContainText('License registered.');
    }
    await page.keyboard.press('Escape');
    await openNativeProject(app, folder);
    await page.getByRole('button', { name: 'File', exact: true }).click();
    await page.getByRole('button', { name: 'Export…', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Export', exact: true });
    await dialog.getByLabel('Export format', { exact: true }).selectOption('html');
    await dialog.getByLabel('HTML audio format', { exact: true }).selectOption('wav-events');
    await dialog.getByLabel('HTML audio channels', { exact: true }).selectOption('stereo');
    await Promise.all([selectFolder(owner, `Choose where to create ${exportName}`, root),
      dialog.getByRole('button', { name: 'Export remembered HTML animation…', exact: true }).click()]);
    await expect(dialog).toHaveCount(0);
    const cue = await readFile(path.join(root, exportName, 'assets', 'audio', 'event-1.wav'));
    const animation = await readFile(path.join(root, exportName, 'data', 'animation.js'), 'utf8');
    expect(webExportData(animation).layers[0].keys.find((key: { frame: number }) => key.frame === 6).shapes[0].x).toBeCloseTo(52, 9);
    expect(animation).not.toContain('unexpectedRememberedEventScript');
    expect(cue.readUInt32LE(24)).toBe(96000);
    expect(cue.length).toBe(44 + 91999 * 4);
    expect([44, 46, 48, 50].map(at => cue.readInt16LE(at))).toEqual([2048, 2048, 8192, 8192]);
    await writeFile(testInfo.outputPath('native-event-96k.wav'), cue);

    await page.getByRole('button', { name: 'File', exact: true }).click();
    await page.getByRole('button', { name: 'Export…', exact: true }).click();
    await dialog.getByLabel('Export format', { exact: true }).selectOption('html');
    await dialog.getByLabel('HTML audio format', { exact: true }).selectOption('opus');
    await dialog.getByRole('checkbox', { name: 'Stop export if the mix clips', exact: true }).check();
    const opusFolder = `${project.name.replace(/ /g, '-')}-web`;
    await Promise.all([selectFolder(owner, `Choose where to create ${opusFolder}`, root),
      dialog.getByRole('button', { name: 'Export HTML animation…', exact: true }).click()]);
    await expect(dialog).toHaveCount(0);
    const opus = await readFile(path.join(root, opusFolder, 'assets', 'audio', 'soundtrack.ogg'));
    await writeFile(testInfo.outputPath('native-high-rate-html.ogg'), opus);
    const decoded = await page.evaluate(async encoded => {
      const audio = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(Uint8Array.from(encoded).buffer);
      const samples = audio.getChannelData(0);
      const rms = (start: number, end: number) => Math.sqrt(samples.slice(start, end).reduce((sum, value) => sum + value ** 2, 0) / (end - start));
      return { frames: audio.length, rate: audio.sampleRate, channels: audio.numberOfChannels,
        lead: rms(0, 20000), active: rms(30000, 35000) };
    }, [...opus]);
    expect(decoded).toMatchObject({ frames: 38400, rate: 48000, channels: 1 });
    expect(decoded.lead).toBeLessThan(.001);
    expect(decoded.active).toBeGreaterThan(.33);
    expect(decoded.active).toBeLessThan(.37);
    expect(await store.readAudio(project.assets[0].path)).toEqual(source);
    expect((await loadProject(store)).project).toEqual(project);
  } finally {
    await app?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

for (const wrapper of ['a raw resource fork', 'original MacBinary', 'a selected AppleDouble pair', 'a swapped-metadata AppleDouble pair'] as const) test(
  `Windows imports and reopens Sound Designer II with ${wrapper}`,
  async ({ playwright }, testInfo) => {
  test.skip(process.platform !== 'win32' || !binary || !license, 'Requires the packaged Windows editor and fixture license.');
  const root = testInfo.outputPath('native-sound-designer');
  const project = newProject(fixtureName), folder = path.join(root, project.name + '.spl');
  await mkdir(folder, { recursive: true });
  const store = new NodeDirectoryStore(folder);
  await saveProject(store, project, null);
  const pcm = [[-16384, -2048, 8192, 30000], [16000, 4096, 0, -30000]].map(channel =>
    Array.from({ length: 2400 }, (_, frame) => channel[frame % channel.length]));
  const swapped = wrapper === 'a swapped-metadata AppleDouble pair';
  const fixture = soundDesignerFixture(pcm.map(channel => channel.map(sample => sample * 256)), 24, 48000, 2,
    swapped ? 'swapped' : 'standard');
  const wrapped = wrapper === 'original MacBinary';
  const pair = wrapper === 'a selected AppleDouble pair' || swapped;
  const { data, resource } = splitSoundDesignerFixture(fixture);
  const resourceBytes = pair ? appleDoubleSoundDesignerFixture(fixture).companion : resource;
  const name = wrapped ? 'Legacy.sd2.bin' : 'Legacy.sd2';
  const source = path.join(root, name), fork = path.join(root, pair ? '._' + name : 'Legacy.rsrc');
  const invalid = pair ? path.join(root, 'truncated', '._' + name)
    : path.join(root, wrapped ? 'Truncated.sd2.bin' : 'Truncated.rsrc');
  if (pair) await mkdir(path.dirname(invalid));
  const bytes = wrapped ? macBinarySoundDesignerFixture(fixture, 0) : data;
  const resourceEnd = 128 + Math.ceil(data.length / 128) * 128 + resource.length;
  await writeFile(source, bytes);
  if (!wrapped) await writeFile(fork, resourceBytes);
  await writeFile(invalid, wrapped ? bytes.subarray(0, resourceEnd - 1) : resourceBytes.subarray(0, -1));
  const app = await launchNative(playwright.chromium, root, 'sound-designer-profile', useSceneAudioWorkspace);
  try {
    const { page } = app;
    await page.getByRole('button', { name: 'Open editor', exact: true }).click();
    await page.getByRole('button', { name: 'Help', exact: true }).click();
    await page.getByRole('button', { name: 'Register…', exact: true }).click();
    const registration = page.getByRole('dialog', { name: 'Register Splash Animator', exact: true });
    const code = registration.getByLabel('Signed license code');
    if (await code.isVisible()) {
      await code.fill(await readFile(license!, 'utf8'));
      await registration.getByRole('button', { name: 'Register license', exact: true }).click();
      await expect(registration.getByRole('status')).toContainText('License registered.');
    }
    await page.keyboard.press('Escape');
    await openNativeProject(app, folder);
    const timeline = page.getByLabel('Timeline frames', { exact: true });
    await timeline.press('Home');
    await page.getByRole('button', { name: 'Control', exact: true }).click();
    await page.getByRole('button', { name: 'Import audio...', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Import audio', exact: true });
    const input = dialog.getByLabel('Audio file', { exact: true });
    const companion = dialog.getByLabel('Resource fork companion (optional)', { exact: true });
    const submit = dialog.getByRole('button', { name: 'Import audio asset', exact: true });
    const recovery = () => page.evaluate(() => localStorage.getItem('splash-recovery-v1'));
    const before = await recovery();
    await dialog.getByLabel('Place on timeline at frame 1', { exact: true }).check();
    if (pair) {
      await input.setInputFiles([invalid, source]);
      await expect(companion).toHaveCount(0);
      await expect(dialog.getByText(`Selected: ${name}`, { exact: true })).toBeVisible();
    } else {
      await input.setInputFiles(wrapped ? invalid : source);
      if (!wrapped) await companion.setInputFiles(invalid);
    }
    await submit.click();
    await expect(dialog.getByRole('alert')).toContainText(wrapped ? 'MacBinary fork or comment bounds' : pair ? 'AppleDouble entry bounds' : 'resource map');
    expect(await recovery()).toBe(before);
    expect((await loadProject(store)).project).toEqual(project);
    expect(await readdir(path.join(folder, 'assets', 'audio')).catch((cause: NodeJS.ErrnoException) => {
      if (cause.code !== 'ENOENT') throw cause;
      return [];
    })).toEqual([]);
    if (pair) await input.setInputFiles([fork, source]);
    else if (wrapped) await input.setInputFiles(source);
    else await companion.setInputFiles(fork);
    await submit.click();
    await expectAudioImportComplete(page);
    const authored = await projectSnapshot(page), [asset] = authored.assets;
    expect(asset.audio).toEqual({ name, format: 'pcm16-wav', sampleRate: 48000, channels: 2, frames: 2400 });
    expect(authored.audioClips).toMatchObject([{ assetId: asset.id, layerId: project.layers[0].id, startFrame: 0 }]);
    const expected = pcm16WavFixture(pcm, 48000);
    expect(await store.readAudio(asset.path)).toEqual(expected);
    await expect(page.locator('[data-waveform-state]')).toHaveAttribute('data-waveform-state', 'ready');
    const wave = page.locator(`[data-layer-audio="${project.layers[0].id}"] [data-layer-audio-samples]`);
    await expect(wave).toHaveAttribute('d', /^M/);
    const waveform = (await wave.getAttribute('d'))!;
    await timeline.press('Control+z');
    await expect.poll(() => projectSnapshot(page)).toEqual(project);
    await timeline.press('Control+Shift+z');
    await expect.poll(() => projectSnapshot(page)).toEqual(authored);
    await timeline.press('Control+s');
    await expect.poll(async () => (await loadProject(store)).project).toEqual(authored);
    await page.getByRole('button', { name: 'Close ' + fixtureName, exact: true }).click();
    await openNativeProject(app, folder);
    await expect(page.locator('[data-waveform-state]')).toHaveAttribute('data-waveform-state', 'ready');
    await expect(wave).toHaveAttribute('d', waveform);
    expect(await store.readAudio(asset.path)).toEqual(expected);
    expect(await readFile(source)).toEqual(Buffer.from(bytes));
    if (!wrapped) expect(await readFile(fork)).toEqual(Buffer.from(resourceBytes));
    await writeFile(path.join(root, 'imported.wav'), await store.readAudio(asset.path));
  } finally {
    await app.close();
  }
});

for(const stereoFormat of ['opus','flac','recorded.flac','ogg-flac.oga','aiff','sowt.aifc','sowt24.aifc','sowt32.aifc','sowt20.aifc','pcm20.aifc','5.1-sowt.aifc','4.1-dvd-float64.aifc','7.1c-aac-float64.aifc','7.1-wave-float64.aifc','5.0-24.aifc','7.1-24.aifc','7.1-float64.aifc','6.1-float64.aifc','5.1.4-bitmap-float64.aifc','7.1.4-bitmap24.aiff','7.1.4-atmos-float64.aifc','quad24.aifc','block24.aifc','aifc','in24.aifc','in32.aifc','42n1.aifc','23ni.aifc','raw.aifc','ima4.aifc','adp4.aifc','ogg','wav','extensible.wav','partial-pcm.wav','wide24.wav','wide-side-float.wav','7.0.wav','7.0-front.wav','5.1.4-back24.wav','5.1.4-side-float.wav','7.1.2-float.wav','7.1.4-pcm20.wav','7.1.4-pcm24.wav','pcm8.wav','pcm8.aiff','float.wav','extensible-float.wav','pcm32.wav','pcm32.aiff','float.aifc','float64.aifc','extensible-float64.wav','mulaw.aifc','alaw.aifc','mulaw.wav','alaw.wav','rifx.wav','rf64.wav','bw64','au','little-endian.snd','dec.snd'] as const)test(`Windows audio import retains keyboard focus and reopens placed clips with saved assets (${stereoFormat})`, async ({ playwright }) => {
  test.skip(process.platform !== 'win32' || !binary || !license, 'Requires the packaged Windows editor and fixture license.');
  const root = await mkdtemp(path.join(tmpdir(), 'splash-native-wav-keys-'));
  let app: Awaited<ReturnType<typeof launchNative>> | undefined;
  try {
    const project = newProject(fixtureName), folder = path.join(root, project.name + '.spl');
    project.layers[0].keys.push({ frame: 6, shapes: [] });
    const destination = newLayer('Second audio layer');
    destination.keys.push({ frame: 6, shapes: [] });
    project.layers.push(destination);
    if (stereoFormat === 'wav')
      project.libraryFolders = [{ id: 'sounds', name: 'Sounds' }, { id: 'percussion', name: 'Percussion', parentId: 'sounds' }];
    await mkdir(folder);
    await saveProject(new NodeDirectoryStore(folder), project, null);
    app = await launchNative(playwright.chromium, root, 'wav-keys', useSceneAudioWorkspace);
    const { page } = app;
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.getByRole('button', { name: 'Open editor', exact: true }).press('Enter');
    await page.getByRole('button', { name: 'Help', exact: true }).click();
    await page.getByRole('button', { name: 'Register…', exact: true }).click();
    const registration = page.getByRole('dialog', { name: 'Register Splash Animator', exact: true });
    if(await registration.getByLabel('Signed license code').isVisible()){
      await registration.getByLabel('Signed license code').fill(await readFile(license!, 'utf8'));
      await registration.getByRole('button', { name: 'Register license', exact: true }).click();
      await expect(registration.getByRole('status')).toContainText('License registered.');
    }
    await page.keyboard.press('Escape');
    await openNativeProject(app, folder);
    const control = page.getByRole('button', { name: 'Control', exact: true });
    const open = async () => {
      await control.click();
      await page.getByRole('button', { name: 'Import audio...', exact: true }).press('Enter');
    };
    const dialog = page.getByRole('dialog', { name: 'Import audio', exact: true });
    const input = dialog.getByLabel('Audio file');
    const action = dialog.getByRole('button', { name: 'Import audio asset', exact: true });
    const recovery = () => page.evaluate(() => localStorage.getItem('splash-recovery-v1'));
    const timeline = page.getByLabel('Timeline frames', { exact: true });
    await timeline.press('Home');
    await expect(page.getByRole('region', { name: 'Timeline', exact: true }).getByRole('status')).toContainText('Frame 1 of');
    const before = await recovery();
    await open();
    await expect(input).toBeFocused();
    await expect(dialog).toHaveCSS('padding', '0px');
    await expect.poll(() => dialog.locator('.popup-header').evaluate(header => {
      const modal = header.closest('dialog')!;
      const box = modal.getBoundingClientRect();
      const bar = header.getBoundingClientRect();
      return Math.round(bar.top - box.top - modal.clientTop);
    })).toBe(0);
    await page.keyboard.press('Shift+Tab');
    await expect(dialog.getByRole('button', { name: 'Close dialog', exact: true })).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    const help = dialog.locator('details');
    const summary = help.locator('summary');
    await expect(summary).toBeFocused();
    await expect(help).toHaveJSProperty('open', false);
    await summary.press('Enter');
    await expect(help).toHaveJSProperty('open', true);
    await expect(help.getByText('Sun AU', { exact: true })).toBeVisible();
    await summary.press('Enter');
    await page.keyboard.press('Shift+Tab');
    await expect(dialog.getByLabel('Place on timeline at frame 1',{exact:true})).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(control).toBeFocused();
    expect(await recovery()).toBe(before);
    await open();
    await input.setInputFiles({ name: 'invalid.wav', mimeType: 'audio/wav', buffer: Buffer.alloc(44) });
    await action.press('Enter');
    await expect(dialog.getByRole('alert')).toContainText('RIFF');
    await expect(action).toBeFocused();
    expect(await recovery()).toBe(before);
    const bytes = Buffer.from(pcm16WavFixture([[0, 16384, -32768]]));
    const fileMenu = page.getByRole('button', { name: 'File', exact: true });
    if (stereoFormat === 'wav') {
      await page.keyboard.press('Escape');
      await fileMenu.click();
      await page.getByRole('button', { name: 'Import audio to Library…', exact: true }).press('Enter');
      await expect(input).toBeFocused();
      await expect(dialog.getByRole('checkbox', { name: /Place on timeline/ })).toHaveCount(0);
    }
    await input.setInputFiles({ name: 'keyboard.wav', mimeType: 'audio/wav', buffer: bytes });
    await action.press('Enter');
    await expectAudioImportComplete(page);
    const after = await projectSnapshot(page);
    expect(after.audioClips).toBeUndefined();
    expect(after.assets).toHaveLength(1);
    expect(after.assets[0].audio?.frames).toBe(3);
    expect(await readFile(path.join(folder, after.assets[0].path))).toEqual(bytes);
    await expect(stereoFormat === 'wav' ? fileMenu : control).toBeFocused();
    await page.getByLabel('Drawing stage', { exact: true }).press('Control+z');
    await expect.poll(() => projectSnapshot(page)).toEqual(project);
    await timeline.press('Home');
    for(let i=0;i<6;i++)await timeline.press('ArrowRight');
    const placeOnTimeline = dialog.getByLabel('Place on timeline at frame 7', { exact: true });
    if (stereoFormat === 'wav') {
      await fileMenu.click();
      await page.getByRole('button', { name: 'Import audio to timeline…', exact: true }).press('Enter');
      await expect(input).toBeFocused();
      await expect(placeOnTimeline).toBeChecked();
    } else {
      await open();
      await placeOnTimeline.check();
    }
    for (const [extension, channels] of [['mp3', 1], [stereoFormat, 2]] as const) {
      if (extension !== 'mp3') {
        await open();
        await placeOnTimeline.check();
      }
      const oggFlac = extension === 'ogg-flac.oga';
      const flac = oggFlac || extension === 'flac' || extension === 'recorded.flac';
      const partialPcm = extension === 'partial-pcm.wav';
      const rifx = extension === 'rifx.wav', rf64 = extension === 'rf64.wav', bw64 = extension === 'bw64';
      const pcm24=[Array.from({length:11520},(_,i)=>[-8388608,8388607,128,-129][i%4]),Array.from({length:11520},(_,i)=>i%2?456789:-345678)];
      if (partialPcm) for (const channel of pcm24) for (let i = 0; i < channel.length; i++) channel[i] &= ~15;
      const pcm8=[Array.from({length:11520},(_,i)=>[0,127,128,129,255][i%5]),Array.from({length:11520},(_,i)=>i%2?200:56)];
      const float64Aifc = extension === 'float64.aifc';
      const float64Wav = extension === 'extensible-float64.wav';
      const floats=[Array.from({length:11520},(_,i)=>(float64Aifc||float64Wav?[-1,1,1/65536-2**-45,-1/65536-2**-45,0,.25]:[-1,1,0,1/65536,-1/65536,.25])[i%6]),Array.from({length:11520},(_,i)=>i%2?.125:-.125)];
      const pcm32=[Array.from({length:11520},(_,i)=>[-2147483648,2147483647,1073774591,1073774592,1073774593,-1073774593,-1073774592,-1073774591][i%8]),Array.from({length:11520},(_,i)=>i%2?32768:-32769)];
      const g711Wav = extension === 'alaw.wav' || extension === 'mulaw.wav';
      const g711 = extension === 'alaw.aifc' || extension === 'alaw.wav' ? 'alaw' : extension === 'mulaw.aifc' || extension === 'mulaw.wav' ? 'ulaw' : undefined;
      const g711Codes = g711 ? [Array.from({length:11520},(_,i)=>i%256),Array.from({length:11520},(_,i)=>255-i%256)] : undefined;
      const ima4 = extension === 'ima4.aifc';
      const adp4 = extension === 'adp4.aifc' ? adp4AifcFixture([
        [0x17, 0x42, 0xf9, 0x76, 0x77, 0x77, 0xe5, 0x31],
        [0x9f, 0xca, 0x71, 0xfe, 0xff, 0xff, 0x6d, 0xb9],
      ].map(channel => Array.from({ length: 5760 }, (_, i) => channel[i % channel.length])), 3, 4) : undefined;
      adp4?.set([0x40, 0x0e, 0xbb, 0x80, 0, 0, 0, 0, 0, 0], 40);
      const unsignedAifc = extension === 'raw.aifc';
      const unsignedCodes = unsignedAifc ? [Array.from({length:11520},(_,i)=>i%256),Array.from({length:11520},(_,i)=>255-i%256)] : undefined;
      const littleTaggedPcm = extension === '42n1.aifc' || extension === '23ni.aifc';
      const taggedPcm = extension === 'in24.aifc' || extension === '42n1.aifc' ? 24 : extension === 'in32.aifc' || extension === '23ni.aifc' ? 32 : undefined;
      const pcm16 = rifx || rf64 || bw64 ? pcm24.map(channel => channel.map(sample => sample >> 8)) : undefined;
      const sowt20 = extension === 'sowt20.aifc';
      const aifc20 = extension === 'pcm20.aifc' || sowt20;
      const sowtDepth = extension === 'sowt24.aifc' ? 24 : extension === 'sowt32.aifc' ? 32 : undefined;
      const sowtSamples = sowtDepth === 24 ? pcm24 : pcm32;
      const decAu = extension === 'dec.snd';
      const littleAu = extension === 'little-endian.snd' || decAu;
      const surroundPcm20 = extension === '7.1.4-pcm20.wav';
      const surroundLayouts = new Map([
        ['wide24.wav', { channels: 8, mask: 0xff, floating: false }],
        ['wide-side-float.wav', { channels: 8, mask: 0x6cf, floating: true }],
        ['7.0.wav', { channels: 7, mask: 0x637, floating: false }],
        ['7.0-front.wav', { channels: 7, mask: 0x6c7, floating: false }],
        ['5.1.4-back24.wav', { channels: 10, mask: 0x2d03f, floating: false }],
        ['5.1.4-side-float.wav', { channels: 10, mask: 0x2d60f, floating: true }],
        ['7.1.2-float.wav', { channels: 10, mask: 0x563f, floating: true }],
        ['7.1.4-pcm24.wav', { channels: 12, mask: 0x2d63f, floating: false }],
        ['7.1.4-pcm20.wav', { channels: 12, mask: 0x2d63f, floating: false }],
      ]);
      const layout = surroundLayouts.get(extension);
      const wideSamples = layout ? Array.from({ length: layout.channels }, (_, channel) =>
        Array.from({ length: 11520 }, (_, frame) => {
          const pulse = frame % (2 * layout.channels);
          const peak = surroundPcm20 ? .5 + 2 ** -19 : .5;
          return pulse === channel ? peak : pulse === channel + layout.channels ? -peak : 0;
        })) : undefined;
      const aiffBitmap714 = extension === '7.1.4-bitmap24.aiff';
      const aiffAtmos714 = extension === '7.1.4-atmos-float64.aifc';
      const aiffBitmap = aiffBitmap714 ? 0x2d63f : extension === '5.1.4-bitmap-float64.aifc' ? 0x2d60f : 0;
      const aiffLayout = aiffBitmap714 || aiffAtmos714 ? {
        name: aiffAtmos714 ? 'atmos714' : 'bitmap714', tag: aiffAtmos714 ? (192 << 16) | 12 : 1 << 16,
        order: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], little: false, label: 'surround',
        stereo: [[4420, 0, 3125, 0, 2210, 0, 2210, 0, 2210, 0, 2210, 0], [0, 4420, 3125, 0, 0, 2210, 0, 2210, 0, 2210, 0, 2210]],
      } : aiffBitmap ? { name: 'bitmap514', tag: 1 << 16, order: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], little: false,
        stereo: [[5109, 0, 3612, 0, 2554, 0, 2554, 0, 2554, 0], [0, 5109, 3612, 0, 0, 2554, 0, 2554, 0, 2554]] }
        : extension === 'quad24.aifc' ? { name: 'quad', tag: (108 << 16) | 4, order: [0, 1, 2, 3], little: false,
        stereo: [[9598, 0, 6786, 0], [0, 9598, 0, 6786]] }
        : extension === '4.1-dvd-float64.aifc' ? { name: 'dvd41', tag: (137 << 16) | 5, order: [0, 1, 2, 3, 4], little: false,
          stereo: [[6786, 0, 4799, 0, 4799], [0, 6786, 4799, 0, 4799]] }
        : extension === '7.1c-aac-float64.aifc' ? { name: 'aac71c', tag: (184 << 16) | 8, order: [2, 0, 1, 4, 5, 3, 6, 7], little: false,
          stereo: [[6052, 0, 4280, 0, 3026, 0, 3026, 0], [0, 6052, 4280, 0, 0, 3026, 0, 3026]] }
        : extension === '7.1-wave-float64.aifc' ? { name: 'wave71', tag: (189 << 16) | 8, order: [0, 1, 2, 3, 4, 5, 6, 7], little: false,
          stereo: [[6052, 0, 4280, 0, 3026, 0, 3026, 0], [0, 6052, 4280, 0, 0, 3026, 0, 3026]] }
        : extension === '5.0-24.aifc' ? { name: '50', tag: (120 << 16) | 5, order: [2, 0, 1, 3, 4], little: false,
          stereo: [[6786, 0, 4799, 4799, 0], [0, 6786, 4799, 0, 4799]] }
        : extension === '6.1-float64.aifc' ? { name: 'float61', tag: (142 << 16) | 7, order: [2, 0, 1, 4, 5, 6, 3],
          little: false, stereo: [[5249, 0, 3712, 0, 3712, 0, 3712], [0, 5249, 3712, 0, 0, 3712, 3712]] }
        : extension === '7.1-24.aifc' || extension === '7.1-float64.aifc'
        ? { name: extension === '7.1-float64.aifc' ? 'float71' : '71', tag: (127 << 16) | 8, order: [2, 6, 7, 0, 1, 4, 5, 3], little: false,
          stereo: [[6052, 0, 4280, 0, 3026, 0, 3026, 0], [0, 6052, 4280, 0, 0, 3026, 0, 3026]] }
        : extension === '5.1-sowt.aifc' ? { name: '51', tag: (122 << 16) | 6, order: [0, 1, 4, 5, 2, 3], little: true,
          stereo: [[6786, 0, 4799, 0, 4799, 0], [0, 6786, 4799, 0, 0, 4799]] } : undefined;
      const aiffPulses = aiffLayout && aiffLayout.order.map(speaker =>
        Array.from({ length: 11520 }, (_, frame) => frame % aiffLayout.order.length === speaker ? .5 : 0));
      const aiffFloatSurround = aiffAtmos714 || extension === '4.1-dvd-float64.aifc' || extension === '5.1.4-bitmap-float64.aifc' ||
        extension === '7.1-float64.aifc' || extension === '6.1-float64.aifc' || extension === '7.1c-aac-float64.aifc' ||
        extension === '7.1-wave-float64.aifc';
      const untaggedAiff = aiffLayout && aiffPulses && (aiffFloatSurround ? float64AifcFixture(aiffPulses, 3)
        : leftAlignedAiffFixture(aiffPulses.map(channel => channel.map(sample => sample * 8388608)), 24, !aiffBitmap714, 3, aiffLayout.little));
      untaggedAiff?.set([0x40, 0x0e, 0xbb, 0x80, 0, 0, 0, 0, 0, 0], aiffFloatSurround || aiffBitmap714 ? 28 : 40); // Exact 48000 Hz extended rate.
      const blockAiff = extension === 'block24.aifc' ? leftAlignedAiffFixture(pcm24, 24, true) : undefined;
      blockAiff?.set([0x40, 0x0e, 0xbb, 0x80, 0, 0, 0, 0, 0, 0], 40);
      const source = adp4 ? Buffer.from(adp4) : blockAiff ? Buffer.from(blockAlignedAiffFixture(blockAiff, 2048))
        : aiffLayout && untaggedAiff ? Buffer.from(withAiffChannelTag(untaggedAiff, aiffLayout.tag, aiffBitmap))
        : littleAu ? Buffer.from(auFixture(pcm24, 4, 48000, false, true, decAu))
        : wideSamples && layout
        ? Buffer.from(extensibleWavFixture(wideSamples.map(samples => samples.map(sample => layout.floating ? sample : sample * 8388608)),
          48000, layout.floating ? 32 : 24, layout.floating, surroundPcm20 ? 20 : layout.floating ? 32 : 24, layout.mask))
        : aifc20 ? Buffer.from(leftAlignedAiffFixture(pcm24.map(channel => channel.map(sample => sample >> 4)), 20, true, 3, sowt20))
        : sowtDepth ? Buffer.from(pcmAifcFixture(sowtSamples, sowtDepth, 3, true))
        : pcm16 ? Buffer.from(rifx ? rifxWavFixture(pcm16, 48000, 16, true) :
        bw64 ? bw64WavFixture(pcm16WavFixture(pcm16, 48000), true) : rf64WavFixture(pcm16WavFixture(pcm16, 48000), pcm16[0].length)) : ima4 ? await readFile(new URL('../fixtures/import-tone-ima4.aifc', import.meta.url)) : unsignedCodes ? Buffer.from(unsignedPcmAifcFixture(unsignedCodes, 3)) : taggedPcm ? Buffer.from(taggedPcmAifcFixture(taggedPcm === 24 ? pcm24 : pcm32, taggedPcm, 3, littleTaggedPcm)) : extension === 'au' ? Buffer.from(auFixture(pcm24, 4, 48000, true)) : g711 && g711Codes ? Buffer.from(g711Wav ? g711WavFixture(g711Codes,g711,48000) : g711AifcFixture(g711Codes,3,g711)) : float64Aifc?Buffer.from(float64AifcFixture(floats,3)):extension==='float.aifc'?Buffer.from(float32AifcFixture(floats,3)):extension==='pcm32.aiff'?Buffer.from(pcm32AiffFixture(pcm32,3)):(extension==='aifc'||extension==='sowt.aifc')?Buffer.from(pcmAifcFixture(extension==='sowt.aifc'?pcm24.map(c=>c.map(n=>Math.min(32767,Math.max(-32768,Math.floor(n/256+.5))))):pcm24,extension==='sowt.aifc'?16:24,3,extension==='sowt.aifc')):extension==='pcm32.wav'?Buffer.from(pcm32WavFixture(pcm32,48000,true,true)):extension==='extensible-float.wav'?Buffer.from(extensibleWavFixture(floats,48000,32)):float64Wav?Buffer.from(extensibleWavFixture(floats,48000,64)):extension==='float.wav'?Buffer.from(float32WavFixture(floats,48000,true,true)):extension==='pcm8.aiff'?Buffer.from(pcm8AiffFixture(pcm8.map(c=>c.map(v=>v-128)),3)):extension==='pcm8.wav'?Buffer.from(pcm8WavFixture(pcm8,48000,true,true)):extension==='extensible.wav'||partialPcm?Buffer.from(extensibleWavFixture(pcm24,48000,24,false,partialPcm?20:24)):extension==='wav'?Buffer.from(pcm24WavFixture(pcm24,48000,true,true)):extension==='aiff'?Buffer.from(pcm24AiffFixture(pcm24,3)):await readFile(new URL(oggFlac?'../fixtures/import-tone-ogg-flac.oga':`../fixtures/import-tone.${flac?'flac':extension}`, import.meta.url));
      if(sowtDepth||extension==='aiff'||(extension==='aifc'||extension==='sowt.aifc')||(extension==='pcm8.aiff'||extension==='pcm32.aiff'||extension==='float.aifc'||float64Aifc||(g711!==undefined&&!g711Wav)))source.set([0x40,0x0e,0xbb,0x80,0,0,0,0,0,0],28); // Exact 48000 Hz extended rate.
      if (taggedPcm || unsignedAifc || aifc20) {
        source.set([0x40,0x0e,0xbb,0x80,0,0,0,0,0,0],40); // Exact 48000 Hz extended rate.
        await writeFile(test.info().outputPath(`source-${extension}`), source);
      }
      if(sowtDepth||extension==='aifc'||extension==='sowt.aifc')await writeFile(test.info().outputPath('source.aifc'),source);
      if (extension === 'recorded.flac') {
        source.set(flacWithoutSampleTotal(source));
        await writeFile(test.info().outputPath('source-recorded.flac'), source);
      }
      if (oggFlac) await writeFile(test.info().outputPath('source-ogg-flac.oga'), source);
      if (sowtDepth || layout || littleAu || aifc20 || untaggedAiff || blockAiff) {
        const malformed = Buffer.from(untaggedAiff ?? source);
        if (blockAiff) malformed.writeUInt32BE(malformed.readUInt32BE(78) - 1, 78);
        else if (surroundPcm20) malformed[68 + 3 * 3] |= 1; // Padding in the omitted LFE.
        else if (layout) malformed.writeUInt32LE(0, 40);
        else if (littleAu) malformed.writeUInt32LE(malformed.length, 4);
        else if (aifc20) malformed[sowt20 ? 89 : 91] |= 1;
        else if (!untaggedAiff) malformed.writeUInt16BE(16, 26);
        const beforeRejected = await recovery();
        const assetsBefore = await readdir(path.join(folder, 'assets', 'audio'));
        if (surroundPcm20 || untaggedAiff || blockAiff) {
          const invalidFile = test.info().outputPath(blockAiff ? 'misaligned.aifc' : untaggedAiff ? 'untagged.aifc' : 'nonzero-lfe-padding.wav');
          await writeFile(invalidFile, malformed);
          await input.setInputFiles(invalidFile);
        } else await input.setInputFiles({ name: littleAu ? 'invalid.snd' : layout ? 'unmapped.wav' : 'invalid.aifc',
          mimeType: littleAu ? 'audio/basic' : layout ? 'audio/wav' : 'audio/aiff', buffer: malformed });
        await action.press('Enter');
        await expect(dialog.getByRole('alert')).toContainText(
          blockAiff ? 'block alignment' : aiffLayout ? 'requires a supported channel layout' : littleAu ? 'Invalid AU audio data offset' : surroundPcm20 || aifc20 ? 'zero padding bits' : layout ? 'speaker mask' : 'inconsistent AIFF audio data');
        expect(await recovery()).toBe(beforeRejected);
        expect(await readdir(path.join(folder, 'assets', 'audio'))).toEqual(assetsBefore);
      }
      const original=Buffer.from(source);
      const diskSource = layout || littleAu || aifc20 || aiffLayout || blockAiff || adp4 ? test.info().outputPath(`keyboard.${extension}`) : undefined;
      if (diskSource) {
        await writeFile(diskSource, source);
        await input.setInputFiles(diskSource);
      } else await input.setInputFiles({
        name: `keyboard.${extension}`,
        mimeType: extension === 'au' ? 'audio/basic' : oggFlac?'audio/ogg':flac?'audio/flac':extension === 'mp3' ? 'audio/mpeg' : ima4 || unsignedAifc || taggedPcm || sowtDepth || extension==='aiff'||(extension==='aifc'||extension==='sowt.aifc')||(extension==='pcm8.aiff'||extension==='pcm32.aiff'||extension==='float.aifc'||float64Aifc||(g711!==undefined&&!g711Wav))?'audio/aiff':bw64||rf64||rifx||g711Wav||extension==='wav'||extension==='extensible.wav'||partialPcm||extension==='pcm8.wav'||extension==='float.wav'||extension==='extensible-float.wav'||float64Wav||extension==='pcm32.wav'?'audio/wav':'audio/ogg',
        buffer: source,
      });
      const expectSamePlayhead = flac ? await dropFlacOnTimeline(page, source, `keyboard.${extension}`, 6) : undefined;
      if (extension === 'wav') {
        await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
        await dropAudioOnStage(page, source, 'keyboard.wav', 7, project.layers[0].name);
      }
      await action.press('Enter');
      await expectAudioImportComplete(page);
      await expectSamePlayhead?.();
      const imported = (await projectSnapshot(page)).assets.at(-1)!;
      expect(imported.audio).toMatchObject({
        name: `keyboard.${extension}`, format: 'pcm16-wav', frames: extension==='ogg'?11392:11520, channels, sampleRate: 48000,
      });
      const wave = await readFile(path.join(folder, imported.path));
      expect(wave.toString('ascii', 0, 12)).toMatch(/^RIFF....WAVE$/s);
      expect(wave.readUInt32LE(40)).toBe((extension==='ogg'?11392:11520) * channels * 2);
      if (pcm16) {
        await writeFile(test.info().outputPath(`source-${extension}`), source);
        await writeFile(test.info().outputPath(`imported-${extension}`), wave);
        expect(wave).toEqual(Buffer.from(pcm16WavFixture(pcm16, 48000)));
      }
      if(extension==='ogg'||flac){
        const reference=await readFile(new URL(flac?'../fixtures/import-tone-flac.pcm':'../fixtures/import-tone-vorbis.pcm',import.meta.url));
        await writeFile(test.info().outputPath(flac?'imported-flac.wav':'imported-vorbis.wav'),wave);
        expect(wave.length-44).toBe(reference.length);
        for(let at=0;at<reference.length;at+=2)expect(Math.abs(wave.readInt16LE(44+at)-reference.readInt16LE(at))).toBeLessThanOrEqual(3);
      }
      if (unsignedCodes) {
        await writeFile(test.info().outputPath('imported-raw.wav'), wave);
        for (let i = 0; i < unsignedCodes[0].length; i++) {
          expect(wave.readInt16LE(44 + i * 4)).toBe((unsignedCodes[0][i] - 128) * 256);
          expect(wave.readInt16LE(46 + i * 4)).toBe((unsignedCodes[1][i] - 128) * 256);
        }
      }
      if (g711) {
        await writeFile(test.info().outputPath(`source-${g711 === 'ulaw' ? 'mulaw' : 'alaw'}.${g711Wav ? 'wav' : 'aifc'}`), source);
        await writeFile(test.info().outputPath(g711 === 'ulaw' ? 'imported-mulaw.wav' : 'imported-alaw.wav'), wave);
        expect([wave.readInt16LE(44), wave.readInt16LE(46)]).toEqual(g711 === 'ulaw' ? [-32124, 0] : [-5504, 848]);
      }
      if (ima4) {
        const reference = await readFile(new URL('../fixtures/import-tone-ima4.pcm', import.meta.url));
        expect(wave.subarray(44)).toEqual(reference);
        await writeFile(test.info().outputPath('imported-ima4.wav'), wave);
      }
      if (adp4) {
        expect([wave.readInt16LE(44), wave.readInt16LE(46)]).toEqual([13, -13]);
        await writeFile(test.info().outputPath('imported-adp4.wav'), wave);
      }
      if (taggedPcm) {
        const tag = littleTaggedPcm ? extension.slice(0, 4) : `in${taggedPcm}`;
        await writeFile(test.info().outputPath(`imported-${tag}.wav`), wave);
        if (littleTaggedPcm) await writeFile(test.info().outputPath(`source-${extension}`), source);
      }
      if(extension==='pcm32.wav'||extension==='pcm32.aiff'||taggedPcm===32){
        await writeFile(test.info().outputPath(extension==='pcm32.aiff'?'source-pcm32.aiff':'source-pcm32.wav'),source);
        await writeFile(test.info().outputPath('imported-pcm32.wav'),wave);
        for(let frame=0;frame<11520;frame++)for(let channel=0;channel<2;channel++)expect(wave.readInt16LE(44+(frame*2+channel)*2)).toBe(Math.min(32767,Math.max(-32768,Math.floor(pcm32[channel][frame]/65536+.5)))||0);
      }
      if(extension==='float.wav'||extension==='extensible-float.wav'||extension==='float.aifc'||float64Aifc||float64Wav){
        if (extension === 'float.aifc' || float64Aifc) await writeFile(test.info().outputPath('source-float.aifc'), source);
        if (float64Wav) await writeFile(test.info().outputPath('source-float64.wav'), source);
        await writeFile(test.info().outputPath('imported-float.wav'),wave);
        for(let frame=0;frame<11520;frame++)for(let channel=0;channel<2;channel++)expect(wave.readInt16LE(44+(frame*2+channel)*2)).toBe(Math.min(32767,Math.max(-32768,Math.round(floats[channel][frame]*32768)))||0);
      }
      if(extension==='pcm8.wav'||extension==='pcm8.aiff'){
        await writeFile(test.info().outputPath('imported-pcm8.wav'),wave);
        for(let frame=0;frame<11520;frame++)for(let channel=0;channel<2;channel++)expect(wave.readInt16LE(44+(frame*2+channel)*2)).toBe((pcm8[channel][frame]-128)*256);
      }
      if(littleAu||extension==='au'||extension==='aiff'||(extension==='aifc'||extension==='sowt.aifc')||taggedPcm===24||extension==='wav'||extension==='extensible.wav'||partialPcm||blockAiff){
        if (partialPcm) await writeFile(test.info().outputPath('source-partial-pcm.wav'), source);
        await writeFile(test.info().outputPath('imported-pcm24.wav'),wave);
        for(let frame=0;frame<11520;frame++)for(let channel=0;channel<2;channel++)expect(wave.readInt16LE(44+(frame*2+channel)*2)).toBe(Math.min(32767,Math.max(-32768,Math.floor(pcm24[channel][frame]/256+.5))));
      }
      if (aifc20) {
        const expected = pcm24.map(channel => channel.map(sample => Math.min(32767, Math.round((sample >> 4) / 16)) || 0));
        expect(wave).toEqual(Buffer.from(pcm16WavFixture(expected, 48000)));
        await writeFile(test.info().outputPath('imported-aiff20.wav'), wave);
      }
      if (sowtDepth) {
        const scale = 2 ** (sowtDepth - 16);
        const expected = sowtSamples.map(channel => channel.map(sample =>
          Math.min(32767, Math.max(-32768, Math.round(sample / scale)))));
        expect(wave).toEqual(Buffer.from(pcm16WavFixture(expected, 48000)));
        await writeFile(test.info().outputPath('imported-sowt.wav'), wave);
      }
      if (aiffLayout) {
        const expected = aiffLayout.stereo.map(channel => Array.from({ length: 11520 }, (_, frame) => channel[frame % channel.length]));
        expect(wave).toEqual(Buffer.from(pcm16WavFixture(expected, 48000)));
        await writeFile(test.info().outputPath(`imported-${aiffLayout.name}.wav`), wave);
      }
      if (wideSamples && layout) {
        const firstPair = layout.channels === 7 ? 3 : 4;
        const headroom = 1 + Math.SQRT1_2 + (layout.channels - firstPair) * .25;
        const expected = [0, 1].map(side => {
          const surrounds = wideSamples.slice(firstPair).filter((_, channel) => channel % 2 === side);
          return wideSamples[side].map((front, frame) => {
            const surround = surrounds.reduce((sum, samples) => sum + samples[frame], 0);
            return Math.round(32768 * (front + Math.SQRT1_2 * wideSamples[2][frame] + .5 * surround) / headroom);
          });
        });
        expect(wave).toEqual(Buffer.from(pcm16WavFixture(expected, 48000)));
        await writeFile(test.info().outputPath('imported-wide.wav'), wave);
      }
      if (diskSource) expect(await readFile(diskSource)).toEqual(original);
      expect(source).toEqual(original);
    }
    const placed=await projectSnapshot(page);
    expect(placed.audioClips).toHaveLength(2);
    expect(placed.audioClips!.map(clip=>clip.startFrame)).toEqual([6,6]);
    expect(placed.schemaVersion).toBe(63);
    expect(placed.audioClips!.map(clip=>clip.layerId)).toEqual([placed.layers[0].id,placed.layers[0].id]);
    const waveformSeek=page.getByRole('slider',{name:'Audio waveform timeline position',exact:true}),seekBox=(await waveformSeek.boundingBox())!;
    await page.mouse.move(seekBox.x+30,seekBox.y+23);await page.mouse.down();
    const initialSeek=await waveformSeek.getAttribute('aria-valuenow');
    await page.mouse.move(seekBox.x+150,seekBox.y+23);
    await expect(waveformSeek).not.toHaveAttribute('aria-valuenow',initialSeek!);
    await page.mouse.move(seekBox.x+30,seekBox.y-15);
    await expect(waveformSeek).toHaveAttribute('aria-valuenow',initialSeek!);
    await page.mouse.up();await page.mouse.move(seekBox.x+150,seekBox.y+23);
    await expect(waveformSeek).toHaveAttribute('aria-valuenow',initialSeek!);
    expect(await projectSnapshot(page)).toEqual(placed);
    await timeline.press('Control+z');
    await expect.poll(async()=>(await projectSnapshot(page)).audioClips?.length).toBe(1);
    await timeline.press('Control+Shift+z');
    await expect.poll(()=>projectSnapshot(page)).toEqual(placed);
    const originalAudio=await Promise.all(placed.assets.map(asset=>readFile(path.join(folder,asset.path))));
    await control.click();
    await page.getByRole('button',{name:'Edit audio clips...',exact:true}).click();
    await showAudioClipSection(page, 'Trim & fades');
    const outPoint=page.getByLabel('Clip 1 source out point (seconds)',{exact:true});
    await outPoint.fill('0.240000001');
    await page.getByRole('button',{name:'Apply audio clips',exact:true}).click();
    await expect(page.getByRole('alert')).toContainText('out point');
    expect(await projectSnapshot(page)).toEqual(placed);
    await outPoint.fill('0.15');
    await expect(page.getByLabel('Clip 1 out point samples',{exact:true})).toHaveValue('7200');
    await page.getByRole('button',{name:'Reset clip 1 out point',exact:true}).click();
    await expect(outPoint).toHaveValue('0.24');
    expect(await projectSnapshot(page)).toEqual(placed);
    await page.getByLabel('Clip 1 source in point (seconds)',{exact:true}).fill('0.05');
    await outPoint.fill('0.15');
    await page.getByLabel('Clip 1 fade out (seconds)',{exact:true}).fill('0.05');
    await showAudioClipSection(page, 'Clip settings');
    await page.getByRole('combobox',{name:'Clip 1 timeline layer',exact:true}).selectOption(placed.layers[0].id);
    await showAudioClipSection(page, 'Clip settings', 2);
    await page.getByRole('combobox',{name:'Clip 2 timeline layer',exact:true}).selectOption(destination.id);
    await showAudioClipSection(page, 'Clip settings', 1);
    await page.getByLabel('Mute clip 1',{exact:true}).check();
    await page.getByLabel('Solo clip 1 in project mix',{exact:true}).check();
    await page.getByLabel('Scene master volume (%)',{exact:true}).fill('50');
    await page.getByLabel('Clip 1 total plays',{exact:true}).fill('3');
    await page.getByLabel('Loop clip 1 to scene end',{exact:true}).check();
    await showAudioClipSection(page, 'Mix & curves');
    await page.getByLabel('Clip 1 stereo balance',{exact:true}).fill('-50');
    await page.getByRole('button',{name:'Fade clip 1 left to right',exact:true}).click();
    await expect(page.getByLabel('Clip 1 balance point 2 sample',{exact:true})).toHaveValue('4799');await page.getByLabel('Clip 1 balance point 2 sample',{exact:true}).fill('2400');
    const balanceGraph=page.getByRole('group',{name:'Clip 1 balance envelope graph',exact:true}),balanceHandle=balanceGraph.getByRole('button',{name:/^Clip 1 balance envelope point 1 graph handle/});
    await balanceHandle.press('ArrowRight');await expect(page.getByLabel('Clip 1 balance point 1 sample',{exact:true})).toHaveValue('1');await balanceHandle.press('ArrowLeft');
    await balanceHandle.press('ArrowUp');await expect(page.getByLabel('Clip 1 balance point 1 balance (%)',{exact:true})).toHaveValue('-99');await balanceHandle.press('ArrowDown');
    await page.getByRole('button',{name:'Add clip 1 envelope point',exact:true}).click();
    await page.getByLabel('Clip 1 envelope point 1 volume (%)',{exact:true}).fill('25');
    await page.getByRole('button',{name:'Add clip 1 envelope point',exact:true}).click();
    await page.getByLabel('Clip 1 envelope point 2 sample',{exact:true}).fill('2400');
    expect(await projectSnapshot(page)).toEqual(placed);
    await page.getByRole('button',{name:'Apply audio clips',exact:true}).click();
    const trimmed=await projectSnapshot(page);
    expect(trimmed.schemaVersion).toBe(71);expect(trimmed.audioClips![0].balanceEnvelope).toEqual([{sample:0,balance:-1},{sample:2400,balance:1}]);expect(trimmed.audioClips![0].loopToEnd).toBe(true);expect(trimmed.audioMasterGain).toBe(.5);
    expect(trimmed.audioClips![0].volumeEnvelope).toEqual([{sample:0,gain:.25},{sample:2400,gain:1}]);
    expect(trimmed.audioClips![0].balance).toBe(-.5);
    expect(trimmed.audioClips![0].repeatCount).toBe(3);
    expect(trimmed.audioClips![0]).toMatchObject({layerId:placed.layers[0].id,offsetSamples:2400,endSamples:7200,fadeOutSamples:2400,muted:true,solo:true});
    expect(trimmed.audioClips![1].layerId).toBe(destination.id);
    await page.keyboard.press('Escape');
    await timeline.press('Control+z');
    await expect.poll(()=>projectSnapshot(page)).toEqual(placed);
    await timeline.press('Control+Shift+z');
    await expect.poll(()=>projectSnapshot(page)).toEqual(trimmed);
    await timeline.press('Control+s');
    await expect.poll(async()=>(await loadProject(new NodeDirectoryStore(folder))).project).toEqual(trimmed);
    expect(await Promise.all(trimmed.assets.map(asset=>readFile(path.join(folder,asset.path))))).toEqual(originalAudio);
    await page.getByRole('button',{name:'Close '+fixtureName,exact:true}).click();
    await expect(page.getByRole('button',{name:'Close '+fixtureName,exact:true})).toHaveCount(0);
    await openNativeProject(app,folder);
    await control.click();
    await page.getByRole('button',{name:'Edit audio clips...',exact:true}).click();
    await expect(page.getByLabel('Clip 1 start frame',{exact:true})).toHaveValue('7');
    await showAudioClipSection(page, 'Clip settings', 2);
    await expect(page.getByLabel('Clip 2 start frame',{exact:true})).toHaveValue('7');
    await showAudioClipSection(page, 'Trim & fades', 1);
    await expect(page.getByLabel('Clip 1 source in point (seconds)',{exact:true})).toHaveValue('0.05');
    await expect(page.getByLabel('Clip 1 source out point (seconds)',{exact:true})).toHaveValue('0.15');
    await expect(page.getByLabel('Clip 1 fade out (seconds)',{exact:true})).toHaveValue('0.05');
    await showAudioClipSection(page, 'Clip settings');
    await expect(page.getByLabel('Mute clip 1',{exact:true})).toBeChecked();
    await expect(page.getByLabel('Solo clip 1 in project mix',{exact:true})).toBeChecked();
    await expect(page.getByLabel('Scene master volume (%)',{exact:true})).toHaveValue('50');
    await expect(page.getByLabel('Clip 1 total plays',{exact:true})).toHaveValue('3');
    await expect(page.getByLabel('Clip 1 total plays',{exact:true})).toBeDisabled();await expect(page.getByLabel('Loop clip 1 to scene end',{exact:true})).toBeChecked();
    await showAudioClipSection(page, 'Mix & curves');
    await expect(page.getByLabel('Clip 1 stereo balance',{exact:true})).toHaveValue('-50');await expect(page.getByLabel('Clip 1 stereo balance',{exact:true})).toBeDisabled();
    await expect(page.getByLabel('Clip 1 balance point 1 balance (%)',{exact:true})).toHaveValue('-100');await expect(page.getByLabel('Clip 1 balance point 2 sample',{exact:true})).toHaveValue('2400');
    await expect(page.getByLabel('Clip 1 envelope point 1 volume (%)',{exact:true})).toHaveValue('25');
    await expect(page.getByLabel('Clip 1 envelope point 2 sample',{exact:true})).toHaveValue('2400');
    await showAudioClipSection(page, 'Clip settings');
    await expect(page.getByRole('combobox',{name:'Clip 1 timeline layer',exact:true})).toHaveValue(placed.layers[0].id);
    await showAudioClipSection(page, 'Clip settings', 2);
    await expect(page.getByRole('combobox',{name:'Clip 2 timeline layer',exact:true})).toHaveValue(destination.id);
    await showAudioClipSection(page, 'Clip settings', 1);
    // Closing a draft with a changed owner must not change the reopened document.
    await page.getByRole('combobox',{name:'Clip 1 timeline layer',exact:true}).selectOption(destination.id);
    expect((await loadProject(new NodeDirectoryStore(folder))).project).toEqual(trimmed);
    await page.keyboard.press('Escape');
    await control.click();await page.getByRole('button',{name:'Edit audio clips...',exact:true}).click();
    await expect(page.getByRole('combobox',{name:'Clip 1 timeline layer',exact:true})).toHaveValue(placed.layers[0].id);
    await page.keyboard.press('Escape');
    // CDP starts at 640x480: give the editor enough room for the audio lane.
    await page.setViewportSize({width:1280,height:900});
    await page.getByRole('separator',{name:'Resize timeline',exact:true}).press('End');
    await expect(page.locator('[data-waveform-state]')).toHaveAttribute('data-waveform-state','ready');
    await expect(page.locator('[data-waveform-samples]')).toHaveAttribute('d','');
    await control.click();await page.getByRole('button',{name:'Edit audio clips...',exact:true}).click();
    await page.getByLabel('Solo clip 1 in project mix',{exact:true}).uncheck();
    await page.getByRole('button',{name:'Apply audio clips',exact:true}).click();await page.keyboard.press('Escape');
    await expect(page.locator('[data-waveform-state]')).toHaveAttribute('data-waveform-state','ready');
    await expect(page.locator('[data-waveform-samples]')).not.toHaveAttribute('d','');
    expect((await projectSnapshot(page)).schemaVersion).toBe(71);
    const beforeClear=await projectSnapshot(page),cleared=structuredClone(beforeClear),clearClip=cleared.audioClips![0];
    delete clearClip.fadeInSamples;delete clearClip.fadeOutSamples;delete clearClip.volumeEnvelope;delete clearClip.balance;delete clearClip.balanceEnvelope;
    await control.click();await page.getByRole('button',{name:'Edit audio clips...',exact:true}).click();
    await showAudioClipSection(page, 'Mix & curves');
    await page.getByRole('button',{name:'Clear clip 1 effects',exact:true}).press('Enter');
    await showAudioClipSection(page, 'Trim & fades');
    await expect(page.getByLabel('Clip 1 fade out samples',{exact:true})).toHaveValue('0');
    await showAudioClipSection(page, 'Mix & curves');
    await expect(page.getByLabel('Clip 1 stereo balance',{exact:true})).toHaveValue('0');
    expect(await projectSnapshot(page)).toEqual(beforeClear);
    await page.getByRole('button',{name:'Apply audio clips',exact:true}).click();await page.keyboard.press('Escape');
    await expect.poll(()=>projectSnapshot(page)).toEqual(cleared);
    await timeline.press('Control+z');await expect.poll(()=>projectSnapshot(page)).toEqual(beforeClear);await timeline.press('Control+Shift+z');await expect.poll(()=>projectSnapshot(page)).toEqual(cleared);
    await timeline.press('Control+s');await expect.poll(async()=>(await loadProject(new NodeDirectoryStore(folder))).project).toEqual(cleared);
    expect(await Promise.all(cleared.assets.map(asset=>readFile(path.join(folder,asset.path))))).toEqual(originalAudio);
    await page.getByRole('button',{name:'Close '+fixtureName,exact:true}).click();await openNativeProject(app,folder);
    await control.click();await page.getByRole('button',{name:'Edit audio clips...',exact:true}).click();
    await showAudioClipSection(page, 'Trim & fades');
    await expect(page.getByLabel('Clip 1 fade out samples',{exact:true})).toHaveValue('0');
    await showAudioClipSection(page, 'Mix & curves');
    await expect(page.getByLabel('Clip 1 stereo balance',{exact:true})).toHaveValue('0');
    await expect(page.getByLabel('Clip 1 envelope point 1 sample',{exact:true})).toHaveCount(0);await expect(page.getByLabel('Clip 1 balance point 1 sample',{exact:true})).toHaveCount(0);
    if (stereoFormat === 'wav') {
      await page.keyboard.press('Escape');
      const chooser = page.getByLabel('Library folder', { exact: true });
      await chooser.selectOption('sounds');
      const soundFile = pcm16WavFixture([[0, 16384, -32768]]);
      await importAudioIntoLibraryFolder(page, soundFile);
      const withSound = await projectSnapshot(page);
      const asset = withSound.assets.at(-1)!;
      expect(withSound.libraryItems).toContainEqual({ kind: 'audio', id: asset.id, folderId: 'percussion' });
      expect(withSound.audioClips).toEqual(cleared.audioClips);
      await timeline.press('Control+z');
      await expect.poll(() => projectSnapshot(page)).toEqual(cleared);
      await timeline.press('Control+Shift+z');
      await expect.poll(() => projectSnapshot(page)).toEqual(withSound);
      await timeline.press('Control+s');
      await expect.poll(async () => (await loadProject(new NodeDirectoryStore(folder))).project).toEqual(withSound);
      await page.getByRole('button', { name: 'Close ' + fixtureName, exact: true }).click();
      await openNativeProject(app, folder);
      await chooser.selectOption('percussion');
      await expect(page.getByRole('option', { name: 'Library item folder.wav', exact: true })).toBeVisible();
      expect(await readFile(path.join(folder, asset.path))).toEqual(Buffer.from(soundFile));
      await chooser.selectOption('sounds');
      const target = page.getByRole('button', { name: 'Open library folder Percussion', exact: true });
      const second = pcm16WavFixture([[-10000, 12000, 0], [4096, -8192, 1024]], 48000);
      await dropLibraryAudioBatch(target, soundFile, second);
      await expect(dialog.getByText('Library folder: Sounds / Percussion', { exact: true })).toBeVisible();
      const batchAction = dialog.getByRole('button', { name: 'Import audio assets', exact: true });
      await expect(batchAction).toBeFocused();
      await batchAction.press('Enter');
      await expectAudioImportComplete(page, '2 audio assets imported.');
      await expect(target).toBeFocused();
      const savedBatch = await projectSnapshot(page);
      const sounds = savedBatch.assets.slice(-2);
      expect(sounds.map(item => item.audio?.name)).toEqual(['drop-first.wav', 'drop-second.wav']);
      expect(savedBatch.audioClips).toEqual(withSound.audioClips);
      await timeline.press('Control+z');
      await expect.poll(() => projectSnapshot(page)).toEqual(withSound);
      await timeline.press('Control+Shift+z');
      await expect.poll(() => projectSnapshot(page)).toEqual(savedBatch);
      await timeline.press('Control+s');
      await expect.poll(async () => (await loadProject(new NodeDirectoryStore(folder))).project).toEqual(savedBatch);
      await page.getByRole('button', { name: 'Close ' + fixtureName, exact: true }).click();
      await openNativeProject(app, folder);
      await chooser.selectOption('percussion');
      for (const [index, item] of sounds.entries()) {
        await expect(page.getByRole('option', { name: `Library item ${item.audio!.name}`, exact: true })).toBeVisible();
        expect(await readFile(path.join(folder, item.path))).toEqual(Buffer.from([soundFile, second][index]));
      }
      const row = page.getByRole('option', { name: 'Library item drop-second.wav', exact: true });
      const saveWav = page.getByRole('menuitem', { name: 'Save Library WAV…', exact: true });
      const output = path.join(root, 'splash-audio.wav');
      const recoveryData = () => page.evaluate(() => localStorage.getItem('splash-recovery-v1'));
      const recoveryBeforeSave = await recoveryData();
      await row.press('Shift+F10');
      await Promise.all([selectFolder(app.owner, 'Save WAV audio'), saveWav.press('Enter')]);
      await expect(page.getByText('Library WAV save cancelled.', { exact: true })).toBeVisible();
      await expect(row).toBeFocused();
      await expect(readFile(output)).rejects.toMatchObject({ code: 'ENOENT' });
      await row.press('Shift+F10');
      await Promise.all([selectFolder(app.owner, 'Save WAV audio', root), saveWav.press('Enter')]);
      await expect(page.getByText('Library WAV file saved.', { exact: true })).toBeVisible();
      await expect(row).toBeFocused();
      const exported = await readFile(output);
      expect(exported).toEqual(Buffer.from(second));
      expect(await recoveryData()).toEqual(recoveryBeforeSave);
      await expect(page.getByText('Saved to folder', { exact: true })).toBeVisible();
      expect((await loadProject(new NodeDirectoryStore(folder))).project).toEqual(savedBatch);
      await writeFile(test.info().outputPath('library-source.wav'), exported);
    }
  } finally {
    await app?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('Windows replaces a Library sound and reopens the original timeline edits', async ({ playwright }, testInfo) => {
  test.skip(process.platform !== 'win32' || !binary || !license, 'Requires the packaged Windows editor and fixture license.');
  const root = await mkdtemp(path.join(tmpdir(), 'splash-native-replace-sound-'));
  let app: Awaited<ReturnType<typeof launchNative>> | undefined;
  try {
    const project = newProject(fixtureName), folder = path.join(root, project.name + '.spl');
    const sourcePath = 'assets/audio/drum.wav';
    const frames = 4800;
    const original = pcm16WavFixture([Array(frames).fill(8192)], 48000);
    const updatedFrames = 4200;
    const updated = pcm16WavFixture([Array(updatedFrames * 2).fill(12000), Array(updatedFrames * 2).fill(-4096)], 96000);
    project.assets = [{ id: 'drum', path: sourcePath, audio: {
      name: 'Drum', format: 'pcm16-wav', channels: 1, sampleRate: 48000, frames,
    } }];
    setAudioClips(project, [{
      id: 'clip', assetId: 'drum', layerId: project.layers[0].id, startFrame: 0,
      offsetSamples: 300, endSamples: 4000, gain: 0.75, fadeOutSamples: 600,
    }]);
    await mkdir(folder);
    const store = new NodeDirectoryStore(folder);
    await store.writeNewAudio(sourcePath, original);
    await saveProject(store, project, null);
    app = await launchNative(playwright.chromium, root, 'replace-sound');
    const { page } = app;
    await page.getByRole('button', { name: 'Open editor', exact: true }).press('Enter');
    await page.getByRole('button', { name: 'Help', exact: true }).click();
    await page.getByRole('button', { name: 'Register…', exact: true }).click();
    const register = page.getByRole('dialog', { name: 'Register Splash Animator', exact: true });
    await register.getByLabel('Signed license code').fill(await readFile(license!, 'utf8'));
    await register.getByRole('button', { name: 'Register license', exact: true }).click();
    await expect(register.getByRole('status')).toContainText('License registered.');
    await page.keyboard.press('Escape');
    await openNativeProject(app, folder);
    const timeline = page.getByLabel('Timeline frames', { exact: true });
    const wave = page.locator(`[data-layer-audio="${project.layers[0].id}"] [data-layer-audio-samples]`);
    await expect(wave).toHaveAttribute('d', /^M/);
    const originalShape = await wave.getAttribute('d');
    const row = page.getByRole('option', { name: 'Library item Drum', exact: true });
    await row.press('Shift+F10');
    await page.getByRole('menuitem', { name: 'Replace Library sound…', exact: true }).press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Replace Library sound', exact: true });
    await dialog.getByLabel('Audio file').setInputFiles({
      name: 'edited.wav', mimeType: 'audio/wav', buffer: Buffer.from(updated),
    });
    await dialog.getByRole('button', { name: 'Replace sound', exact: true }).press('Enter');
    await expect(dialog.getByRole('status')).toHaveText('Library sound replaced.');
    const replaced = await projectSnapshot(page);
    const newPath = replaced.assets[0].path;
    expect(newPath).not.toBe(sourcePath);
    const expected = structuredClone(project);
    expected.assets[0].path = newPath;
    expected.assets[0].audio!.frames = updatedFrames;
    expect(replaced).toEqual(expected);
    await page.keyboard.press('Escape');
    await expect(row).toBeFocused();
    await expect(wave).toHaveAttribute('d', /^M/);
    await expect(wave).not.toHaveAttribute('d', originalShape!);
    const replacementShape = await wave.getAttribute('d');
    await timeline.press('Control+z');
    await expect(wave).toHaveAttribute('d', originalShape!);
    await timeline.press('Control+Shift+z');
    await expect(wave).toHaveAttribute('d', replacementShape!);
    await timeline.press('Control+s');
    await expect.poll(async () => (await loadProject(store)).project).toEqual(expected);
    await page.getByRole('button', { name: 'Close ' + fixtureName, exact: true }).click();
    await openNativeProject(app, folder);
    await expect(row).toBeVisible();
    await expect(wave).toHaveAttribute('d', replacementShape!);
    expect(await readFile(path.join(folder, sourcePath))).toEqual(Buffer.from(original));
    const reopened = await readFile(path.join(folder, newPath));
    const converted = decodePcm16Wav(reopened);
    expect(converted).toMatchObject({ sampleRate: 48000, frames: updatedFrames });
    expect(converted.channels).toHaveLength(1);
    expect(converted.channels[0][1000]).toBeCloseTo(3952 / 32768, 3);
    await writeFile(testInfo.outputPath('replacement.wav'), reopened);
  } finally {
    await app?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('Windows exports silent artwork from a project with symbol audio', async ({ playwright }, testInfo) => {
  test.skip(process.platform !== 'win32' || !binary || !license, 'Requires the packaged Windows editor.');
  test.setTimeout(120000);
  const root = testInfo.outputPath('silent-artwork');
  const { project, bytes } = graphicVideoAudioFixture(fixtureName, 'movie');
  const folder = path.join(root, fixtureName + '.spl');
  await mkdir(folder, { recursive: true });
  const store = new NodeDirectoryStore(folder);
  await store.writeNewAudio(project.assets[0].path, bytes);
  await saveProject(store, project, null);
  const app = await launchNative(playwright.chromium, root, 'silent-artwork');
  try {
    const { page, owner } = app;
    await page.getByRole('button', { name: 'Open editor', exact: true }).click();
    await page.getByRole('button', { name: 'Help', exact: true }).click();
    await page.getByRole('button', { name: 'Register…', exact: true }).click();
    const registration = page.getByRole('dialog', { name: 'Register Splash Animator', exact: true });
    const code = registration.getByLabel('Signed license code');
    if (await code.isVisible()) {
      await code.fill(await readFile(license!, 'utf8'));
      await registration.getByRole('button', { name: 'Register license', exact: true }).click();
      await expect(registration.getByRole('status')).toContainText('License registered.');
    }
    await page.keyboard.press('Escape');
    await openNativeProject(app, folder);
    for (const [format, action, filename] of [
      ['png', 'Export PNG sequence ZIP…', 'frames.zip'],
      ['gif', 'Export GIF animation…', 'animation.gif'],
      ['ivf', 'Export IVF video…', 'animation.ivf'],
    ]) {
      await page.getByRole('button', { name: 'File', exact: true }).click();
      await page.getByRole('button', { name: 'Export…', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: 'Export', exact: true });
      await dialog.getByLabel('Export format').selectOption(format);
      await expect(dialog.getByText(/audio will not be included/i)).toBeVisible();
      const destination = path.join(root, filename);
      await Promise.all([
        exec('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
          path.resolve('tests/native/select-windows-audio-file.ps1'), '-OwnerProcess', String(owner),
          '-Title', format === 'ivf' ? 'Save IVF video' : 'Save image export', '-FilePath', destination], { timeout: 25000 }),
        dialog.getByRole('button', { name: action, exact: true }).click(),
      ]);
      if (format === 'ivf') {
        await expect(dialog.getByRole('status')).toContainText(`Saved ${project.duration} frames`);
        await dialog.getByRole('button', { name: 'Close export', exact: true }).click();
      }
      await expect(dialog).toHaveCount(0);
      if (format === 'png') {
        const archive = await readFile(destination);
        expect(archive.includes(Buffer.from(`frame-${String(project.duration).padStart(6,'0')}.png`))).toBe(true);
        expect(archive.includes(Buffer.from('audio.wav'))).toBe(false);
      } else {
        const encoder = path.resolve('apps/editor/src-tauri/resources/video-encoder/ffmpeg.exe');
        const { stdout } = await exec(encoder, ['-v','error','-i', destination, '-map','0:v:0',
          '-fps_mode','passthrough','-pix_fmt','rgb24','-f','rawvideo','pipe:1'], { encoding:'buffer' });
        expect(stdout.length).toBe(project.duration * project.width * project.height * 3);
      }
    }
    const audio = await readFile(path.join(folder, project.assets[0].path));
    expect(audio).toEqual(Buffer.from(bytes));
  } finally { await app.close(); }
});

test('Windows desktop FFmpeg restores keyboard focus after cancelling its native file picker', async ({ playwright }) => {
  test.skip(process.platform !== 'win32' || !binary || !license, 'Requires the packaged Windows editor and fixture license.');
  const root = await mkdtemp(path.join(tmpdir(), 'splash-native-ffmpeg-keys-'));
  let current: Awaited<ReturnType<typeof launchNative>> | undefined;
  try {
    current = await launchNative(playwright.chromium, root, 'ffmpeg-keys');
    const { page, owner } = current;
    await page.getByRole('button', { name: 'Open editor', exact: true }).press('Enter');
    const menu = page.getByRole('navigation', { name: 'Application menu', exact: true });
    await menu.getByRole('button', { name: 'Help', exact: true }).click();
    await menu.getByRole('button', { name: 'Register…', exact: true }).click();
    const register = page.getByRole('dialog', { name: 'Register Splash Animator', exact: true });
    const code = register.getByLabel('Signed license code');
    if (await code.isVisible()) {
      await code.fill(await readFile(license!, 'utf8'));
      await register.getByRole('button', { name: 'Register license', exact: true }).click();
      await expect(register.getByRole('status')).toContainText('License registered.');
    }
    await page.keyboard.press('Escape');
    await expect(register).toHaveCount(0);
    await page.getByRole('button', { name: 'Add layer', exact: true }).click();
    const recovery = () => page.evaluate(() => localStorage.getItem('splash-recovery-v1'));
    const before = await recovery();
    expect(before).not.toBeNull();

    const file = menu.getByRole('button', { name: 'File', exact: true });
    await file.click();
    await menu.getByRole('button', { name: 'Export…', exact: true }).press('Enter');
    const exporter = page.getByRole('dialog', { name: 'Export', exact: true });
    await exporter.getByLabel('Export format').selectOption('ffmpeg');
    const dialog = exporter;
    const start = dialog.getByRole('button', { name: 'Export bundle as video…', exact: true });
    await start.focus();
    await Promise.all([
      selectFolder(owner, 'Choose the extracted ffmpeg.json'),
      page.keyboard.press('Enter'),
    ]);
    await expect(dialog.getByRole('status')).toHaveText('FFmpeg export cancelled.');
    await expect(start).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(file).toBeFocused();
    expect(await recovery()).toBe(before);
  } finally {
    await current?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('Windows accessibility tree exposes timeline navigation and the current position', async ({ playwright }) => {
  test.skip(process.platform !== 'win32' || !binary, 'Requires the packaged Windows editor.');
  const root = await mkdtemp(path.join(tmpdir(), 'splash-native-timeline-accessibility-'));
  let current: Awaited<ReturnType<typeof launchNative>> | undefined;
  try {
    const project = newProject();
    project.duration = 120;
    project.layers[0].name = 'Artwork';
    project.layers.push(newLayer('Ink'));
    current = await launchNative(playwright.chromium, root, 'timeline-accessibility', async page => {
      await page.addInitScript(project => localStorage.setItem(
        'splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }),
      ), project);
    });
    const { page } = current;
    await expect(page.getByRole('button', { name: 'Open editor', exact: true })).toBeFocused();
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
    const timeline = page.getByLabel('Timeline frames', { exact: true });
    const status = page.locator('#timeline-panel-position');
    const session = await page.context().newCDPSession(page);
    await session.send('Accessibility.enable');
    async function accessibleNode(selector: string) {
      const { root } = await session.send('DOM.getDocument');
      const { nodeId } = await session.send('DOM.querySelector', { nodeId: root.nodeId, selector });
      const { nodes } = await session.send('Accessibility.getPartialAXTree', { nodeId, fetchRelatives: false });
      return nodes[0];
    }
    const scrollbar = page.getByRole('scrollbar', { name: 'Timeline scroll', exact: true });
    const scrollbarNode = () => accessibleNode('[role="scrollbar"][aria-label="Timeline scroll"]');
    const positionText = async () => (await scrollbarNode()).description?.value;
    await expect(scrollbar).toHaveAccessibleDescription('First visible frame 1');
    const initialScrollbar = await scrollbarNode();
    expect(initialScrollbar.role?.value).toBe('scrollbar');
    expect(initialScrollbar.properties?.find(property => property.name === 'controls')?.value.relatedNodes)
      .toEqual([expect.objectContaining({ idref: 'timeline-panel' })]);
    await expect.poll(positionText).toBe('First visible frame 1');
    await scrollbar.press('ArrowRight');
    await expect(scrollbar).toBeFocused();
    await expect.poll(positionText).toBe('First visible frame 2');
    expect((await scrollbarNode()).value?.value).toBe(1);
    await scrollbar.press('Home');
    await expect.poll(positionText).toBe('First visible frame 1');
    await timeline.focus();
    await expect(status).toHaveAttribute('aria-live', 'polite');
    const initial = await accessibleNode('canvas[aria-label="Timeline frames"]');
    expect(initial.name?.value).toBe('Timeline frames');
    expect(initial.description?.value).toMatch(/Frame 1 of 120\. Layer Artwork\..*Left and Right.*Up and Down/);
    const live = await accessibleNode('#timeline-panel-position');
    expect(live.role?.value).toBe('status');
    expect(live.properties?.find(property => property.name === 'live')?.value.value).toBe('polite');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowRight');
    await expect(status).toHaveText('Frame 2 of 120. Layer Ink.');
    await expect.poll(async () => (await accessibleNode('canvas[aria-label="Timeline frames"]')).description?.value)
      .toContain('Frame 2 of 120. Layer Ink.');
    await expect(timeline).toBeFocused();

    await page.getByRole('button', { name: 'Play animation', exact: true }).click();
    await timeline.focus();
    await expect(page.getByRole('button', { name: 'Stop playback', exact: true })).toBeVisible();
    await expect(status).toHaveAttribute('aria-live', 'off');
    await expect(status).not.toHaveText('Frame 2 of 120. Layer Ink.');
    await page.getByRole('button', { name: 'Stop playback', exact: true }).click();
    await expect(status).toHaveAttribute('aria-live', 'off');
    await timeline.focus();
    await page.keyboard.press('End');
    await expect(status).toHaveText('Frame 120 of 120. Layer Ink.');
    await expect(status).toHaveAttribute('aria-live', 'polite');
    await page.getByRole('button', { name: 'First frame', exact: true }).press('Enter');
    await expect(status).toHaveText('Frame 1 of 120. Layer Ink.');
    await page.getByRole('button', { name: 'Last frame', exact: true }).press('Enter');
    await expect(status).toHaveText('Frame 120 of 120. Layer Ink.');
    await expect(page.getByRole('button', { name: 'Move layer up', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Move layer down', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Remove keyframe', exact: true })).toBeVisible();
    expect(await projectSnapshot(page)).toEqual(project);
    await session.detach();
  } finally {
    await current?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('Windows drawing controls work from the keyboard without changing artwork', async ({ playwright }) => {
  test.skip(process.platform !== 'win32' || !binary, 'Requires the packaged Windows editor.');
  const root = await mkdtemp(path.join(tmpdir(), 'splash-native-tool-keys-'));
  let current: Awaited<ReturnType<typeof launchNative>> | undefined;
  try {
    const project = newProject();
    project.layers[0].drawingMode = 'object';
    project.layers[0].keys[0].shapes = [{
      id: 'keyboard-selection',
      kind: 'rectangle',
      x: 40,
      y: 35,
      width: 60,
      height: 45,
      rotation: 0,
      fill: '#e63122',
      stroke: '#000000',
      strokeWidth: 0,
      points: [],
    }];
    current = await launchNative(playwright.chromium, root, 'tool-keys', async page => {
      await page.addInitScript(project => localStorage.setItem(
        'splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }),
      ), project);
    });
    const { page } = current;
    await expect(page.getByRole('button', { name: 'Open editor', exact: true })).toBeFocused();
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
    const stage = page.getByLabel('Drawing stage', { exact: true });
    await stage.focus();
    await page.keyboard.press('Control+a');
    await expect(page.getByLabel('Selected fill', { exact: true })).toBeVisible();
    const before = await projectSnapshot(page);
    const palette = page.getByRole('complementary', { name: 'Drawing tools', exact: true });
    const brush = palette.getByRole('button', { name: 'Brush', exact: true });
    const pencil = palette.getByRole('button', { name: 'Pencil', exact: true });
    await brush.focus();
    await page.keyboard.press('Enter');
    await expect(brush).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('button', { name: 'Play animation', exact: true })).toBeVisible();
    await page.keyboard.press('ArrowUp');
    await expect(pencil).toBeFocused();
    await expect(brush).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Space');
    await expect(pencil).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Escape');
    await expect(stage).toBeFocused();
    await page.keyboard.press('b');
    await expect(brush).toHaveAttribute('aria-pressed', 'true');

    const zoom = page.getByRole('combobox', { name: 'Zoom', exact: true });
    await zoom.focus();
    await page.keyboard.press('End');
    await expect(zoom).toHaveValue('20');
    await expect(zoom.getByRole('option', { name: '2000%', exact: true })).toHaveCount(1);
    await page.keyboard.press('ArrowUp');
    await expect(zoom).toHaveValue('16');
    await page.keyboard.press('Tab');
    const simplify = page.getByRole('slider', { name: 'Brush simplify slider', exact: true });
    await expect(simplify).toBeFocused();
    const smoothing = Number(await simplify.inputValue());
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('spinbutton', { name: 'Brush simplify amount', exact: true }))
      .toHaveValue(String(smoothing + 1));
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    const optimize = page.getByRole('checkbox', { name: 'Brush optimize', exact: true });
    await expect(optimize).toBeFocused();
    const optimized = await optimize.isChecked();
    await page.keyboard.press('Space');
    expect(await optimize.isChecked()).toBe(!optimized);
    await page.getByRole('button', { name: 'Fit', exact: true }).focus();
    await page.keyboard.press('Enter');
    await expect.poll(async () => Number(await zoom.inputValue())).toBeLessThan(16);
    await expect(page.getByRole('button', { name: 'Play animation', exact: true })).toBeVisible();
    expect(await projectSnapshot(page)).toEqual(before);
    expect(await projectSnapshot(page)).toEqual(project);
  } finally {
    await current?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('Windows stage and timeline repaint when only display scale changes', async ({ playwright }) => {
  test.skip(process.platform !== 'win32' || !binary, 'Requires the packaged Windows editor.');
  const root = await mkdtemp(path.join(tmpdir(), 'splash-native-display-'));
  let current: Awaited<ReturnType<typeof launchNative>> | undefined;
  try {
    current = await launchNative(playwright.chromium, root, 'display');
    const { page } = current;
    await page.getByRole('button', { name: 'Open editor', exact: true }).click();
    const stage = page.getByLabel('Drawing stage', { exact: true });
    await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
    const bounds = (await stage.boundingBox())!;
    await page.mouse.move(bounds.x + bounds.width / 2 - 35, bounds.y + bounds.height / 2 - 30);
    await page.mouse.down();
    await page.mouse.move(bounds.x + bounds.width / 2 + 35, bounds.y + bounds.height / 2 + 30, {
      steps: 5,
    });
    await page.mouse.up();

    const display = () => page.evaluate(() => {
      const stage = document.querySelector<HTMLCanvasElement>('canvas[aria-label="Drawing stage"]')!;
      const timeline = document.querySelector<HTMLCanvasElement>('canvas[aria-label="Timeline frames"]')!;
      const pixel = (canvas: HTMLCanvasElement, x: number, y: number) =>
        [...canvas.getContext('2d')!.getImageData(x, y, 1, 1).data];
      return {
        ratio: window.devicePixelRatio,
        client: [innerWidth, innerHeight],
        layout: [stage.clientWidth, stage.clientHeight, timeline.clientWidth, timeline.clientHeight],
        backing: [stage.width, stage.height, timeline.width, timeline.height],
        paint: pixel(stage, Math.floor(stage.width / 2), Math.floor(stage.height / 2)),
        rail: pixel(timeline, Math.round(devicePixelRatio * 12), Math.round(devicePixelRatio * 32)),
      };
    });
    await expect.poll(async () => (await display()).paint).not.toEqual([255, 255, 255, 255]);
    const baseline = await display();
    const webglRenderer = await page.evaluate(() => {
      const gl = document.createElement('canvas').getContext('webgl');
      const debug = gl?.getExtension('WEBGL_debug_renderer_info');
      return gl && debug ? String(gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)) : 'unavailable';
    });
    console.log(
      `Native display DPR ${baseline.ratio} · layout ${baseline.layout.join(' × ')} · backing ${baseline.backing.join(' × ')} · WebGL ${webglRenderer}`,
    );
    expect(baseline.paint[3]).toBe(255);
    expect(baseline.rail[3]).toBe(255);
    await expect
      .poll(() => page.evaluate(() => !!localStorage.getItem('splash-recovery-v1')))
      .toBe(true);
    const project = await projectSnapshot(page);
    expect(project.layers[0].keys[0].shapes.map((shape) => shape.kind)).toEqual(['polygon', 'path']);

    const session = await page.context().newCDPSession(page);
    const ratio = baseline.ratio * 2;
    await session.send('Emulation.setDeviceMetricsOverride', {
      width: baseline.client[0],
      height: baseline.client[1],
      deviceScaleFactor: ratio,
      mobile: false,
    });
    await expect.poll(async () => {
      const resized = await display();
      return { ratio: resized.ratio, layout: resized.layout, backing: resized.backing };
    }).toEqual({
      ratio,
      layout: baseline.layout,
      backing: baseline.layout.map((dimension) => Math.round(dimension * ratio)),
    });
    const resized = await display();
    expect(resized.paint).toEqual(baseline.paint);
    expect(resized.rail).toEqual(baseline.rail);
    expect(await projectSnapshot(page)).toEqual(project);

    await session.send('Emulation.clearDeviceMetricsOverride');
    await expect.poll(display).toEqual(baseline);
  } finally {
    await current?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('Windows host renders a masked gradient, text and onion skin through editing and Undo', async ({
  playwright,
}) => {
  test.skip(process.platform !== 'win32' || !binary, 'Requires the packaged Windows editor.');
  const root = await mkdtemp(path.join(tmpdir(), 'splash-native-render-'));
  let current: Awaited<ReturnType<typeof launchNative>> | undefined;
  try {
    const project = newProject();
    Object.assign(project, { width: 500, height: 300, duration: 3 });
    const rect = (
      id: string,
      x: number,
      y: number,
      width: number,
      height: number,
      fill: string,
    ): Vector => ({
      id,
      kind: 'rectangle',
      x,
      y,
      width,
      height,
      fill,
      stroke: '#000000',
      strokeWidth: 0,
      rotation: 0,
      points: [],
    });
    const paint = project.layers[0];
    paint.drawingMode = 'object';
    paint.keys[0].shapes = [
      {
        ...rect('gradient', 50, 55, 200, 90, '#ff0000'),
        gradient: {
          kind: 'linear',
          from: { x: 0, y: 0 },
          to: { x: 200, y: 0 },
          stops: [
            { offset: 0, color: '#ff0000' },
            { offset: 1, color: '#0000ff' },
          ],
        },
      },
    ];
    const mask = newLayer('Stencil');
    mask.outline = false;
    mask.keys[0].shapes = [rect('mask', 65, 55, 160, 90, '#ffffff')];
    const ghost = newLayer('Ghost');
    ghost.keys = [
      { frame: 0, shapes: [rect('ghost', 75, 205, 50, 55, '#00ff00')] },
      { frame: 1, shapes: [] },
    ];
    const text = newLayer('Caption');
    text.drawingMode = 'object';
    text.keys[0].shapes = [
      {
        ...rect('caption', 300, 105, 140, 39, '#000000'),
        kind: 'text',
        text: {
          content: 'HH',
          font: 'monospace',
          size: 32,
          bold: false,
          italic: false,
          align: 'left',
        },
      },
    ];
    project.layers.push(mask, ghost, text);
    project.layerMasks = [{ maskLayerId: mask.id, layerIds: [paint.id] }];

    current = await launchNative(playwright.chromium, root, 'host-render', async (page) => {
      await page.addInitScript(
        (project) =>
          localStorage.setItem(
            'splash-recovery-v1',
            JSON.stringify({ project, folder: null, manifest: null }),
          ),
        project,
      );
    });
    const { page } = current;
    await page.getByRole('button', { name: 'Open editor', exact: true }).click();
    await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
    await page.getByRole('combobox', { name: 'Zoom', exact: true }).selectOption('1');
    const stage = page.getByLabel('Drawing stage', { exact: true });
    await page.getByLabel('Timeline frames', { exact: true }).click({ position: { x: 27, y: 12 } });
    await page.getByText('Onion skin settings', { exact: true }).click();
    await page.getByLabel('Onion opacity', { exact: true }).fill('50');
    const onion = page.getByLabel('Enable onion skin', { exact: true });
    await page.getByRole('button', { name: 'Collapse Properties sidebar', exact: true }).click();
    await expect.poll(() => stage.evaluate(canvas => canvas.clientWidth)).toBeGreaterThan(440);
    const white = [255, 255, 255, 255];
    const probes: [number, number][] = [
      [95, 90],
      [200, 90],
      [238, 90],
      [100, 230],
    ];
    await expect.poll(async () => (await sampleArtwork(page, probes))[3]).toEqual(white);
    const original = await sampleArtwork(page, probes);
    expect(original[0][0]).toBeGreaterThan(185);
    expect(original[0][2]).toBeLessThan(70);
    expect(original[1][2]).toBeGreaterThan(180);
    expect(original[1][0]).toBeLessThan(75);
    expect(original[2]).toEqual(white);
    const outline = page.getByRole('button', { name: 'Toggle outline Stencil', exact: true });
    await outline.click();
    await expect.poll(async () => (await sampleArtwork(page, probes))[2][2]).toBeGreaterThan(220);
    await expect.poll(async () => (await sampleArtwork(page, probes))[2][0]).toBeLessThan(30);
    await outline.click();
    await expect.poll(() => sampleArtwork(page, probes)).toEqual(original);

    const toggle = page.getByRole('button', { name: 'Onion skin', exact: true });
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await toggle.press('Enter');
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect(onion).toBeChecked();
    await expect
      .poll(async () => (await sampleArtwork(page, probes))[3])
      .toEqual([127, 255, 127, 255]);
    await toggle.press('Space');
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await expect(onion).not.toBeChecked();
    await expect.poll(() => sampleArtwork(page, probes)).toEqual(original);
    expect(await projectSnapshot(page)).toEqual(project);

    const textCoverage = () =>
      stage.evaluate((canvas: HTMLCanvasElement) => {
        const scale = devicePixelRatio;
        const data = canvas
          .getContext('2d')!
          .getImageData(
            Math.round(canvas.width / 2 + 45 * scale),
            Math.round(canvas.height / 2 - 44 * scale),
            Math.round(105 * scale),
            Math.round(41 * scale),
          ).data;
        let dark = 0;
        for (let i = 0; i < data.length; i += 4)
          if (data[i] < 64 && data[i + 1] < 64 && data[i + 2] < 64) dark++;
        return dark;
      });
    const originalText = await textCoverage();
    expect(originalText).toBeGreaterThan(50);
    await page
      .getByRole('group', { name: 'Layer row Caption', exact: true })
      .locator('button.layer-name')
      .click();
    await page.getByRole('button', { name: 'Text', exact: true }).click();
    const box = (await stage.boundingBox())!;
    await page.mouse.dblclick(box.x + box.width / 2 + 65, box.y + box.height / 2 - 25);
    const input = page.getByRole('textbox', { name: 'Edit text on canvas', exact: true });
    await expect(input).toHaveValue('HH');
    await input.press('Control+a');
    await page.keyboard.insertText('HHHH');
    await input.press('Escape');
    await expect(input).toHaveCount(0);
    await expect.poll(textCoverage).toBeGreaterThan(originalText * 1.7);
    const changed = await projectSnapshot(page);
    expect(changed.layerMasks).toEqual(project.layerMasks);
    expect(changed.layers.slice(0, 3)).toEqual(project.layers.slice(0, 3));
    expect(changed.layers[3].keys[0].shapes[0].text?.content).toBe('HHHH');
    await stage.press('Control+z');
    await expect.poll(() => projectSnapshot(page)).toEqual(project);
    await expect.poll(textCoverage).toBe(originalText);
    const displays = await page.evaluate(async () => {
      const native = (
        window as unknown as Window & {
          __TAURI_INTERNALS__: { invoke: (command: string) => Promise<unknown> };
        }
      ).__TAURI_INTERNALS__;
      const monitors = (await native.invoke('plugin:window|available_monitors')) as Array<{
        size: { width: number; height: number };
        scaleFactor: number;
      }>;
      return {
        current: devicePixelRatio,
        displays: monitors.map(({ size, scaleFactor }) => ({ ...size, scaleFactor })),
      };
    });
    console.log('Native render workflow display scales:', JSON.stringify(displays));
  } finally {
    await current?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('Windows authoring saves and exports the drawn nested tween from the reopened project', async ({ playwright }, testInfo) => {
  test.skip(process.platform !== 'win32' || !binary || !license,
    'Requires the isolated signed Windows release build and its fixture license.');
  const root = testInfo.outputPath('integrated-output');
  await mkdir(root, { recursive: true });
  const original = newProject();
  Object.assign(original, { width: 500, height: 300, duration: 12, fps: 4 });
  original.layers[0].drawingMode = 'object';
  const profile = await mkdtemp(path.join(root, 'integrated-webview-'));
  const current = await launchNative(playwright.chromium, root, path.basename(profile), async page => {
    await page.addInitScript(project => {
      if (!sessionStorage.getItem('integrated-seeded')) {
        localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
        sessionStorage.setItem('integrated-seeded', '1');
      }
    }, original);
  });
  try {
    const { page, owner } = current;
    const toolbar = (name: string) => page.getByRole('button', { name, exact: true });
    const stage = page.getByLabel('Drawing stage', { exact: true });
    const timeline = page.getByLabel('Timeline frames', { exact: true });
    await toolbar('Open editor').click();
    await toolbar('Recover changes').click();
    await toolbar('Help').click();
    await toolbar('Register…').click();
    const register = page.getByRole('dialog', { name: 'Register Splash Animator' });
    const code = register.getByLabel('Signed license code');
    if (await code.isVisible()) {
      await code.fill(await readFile(license!, 'utf8'));
      await register.getByRole('button', { name: 'Register license', exact: true }).click();
      await expect(register.getByRole('status')).toContainText('License registered.');
    }
    await register.getByRole('button', { name: 'Close Register', exact: true }).click();
    await page.getByRole('combobox', { name: 'Zoom', exact: true }).selectOption('1');
    const point = async (x: number, y: number) => {
      const bounds = (await stage.boundingBox())!;
      return { x: bounds.x + bounds.width / 2 + x - 250, y: bounds.y + bounds.height / 2 + y - 150 };
    };
    const a = await point(70, 80), b = await point(110, 120), center = await point(90, 100);
    const drawTile = async () => {
      await toolbar('Rectangle').click();
      await page.mouse.move(a.x, a.y);
      await page.mouse.down();
      await page.mouse.move(b.x, b.y, { steps: 4 });
      await page.mouse.up();
      await toolbar('Selection').click();
      await page.mouse.click(center.x, center.y);
    };
    await drawTile();
    await expect.poll(async () => (await projectSnapshot(page)).layers[0].keys[0].shapes.length).toBe(1);
    await page.getByLabel('Selected fill', { exact: true }).fill('#168acc');
    await page.getByLabel('Selected stroke', { exact: true }).fill('#ab300e');
    await page.getByLabel('Stroke width', { exact: true }).fill('6');
    await page.getByLabel('Stroke width', { exact: true }).press('Tab');
    const painted = (await projectSnapshot(page)).layers[0].keys[0].shapes[0];
    expect(painted).toMatchObject({ fill: '#168acc', stroke: '#ab300e', strokeWidth: 6 });
    const framePixels = [[22, 138, 204, 255], [171, 48, 14, 255]];
    const probes: [number, number][] = [
      [Math.floor(painted.x + painted.width / 2), Math.floor(painted.y + painted.height / 2)],
      [Math.round(painted.x + 1), Math.floor(painted.y + painted.height / 2)],
    ];
    const empty = await point(300, 180);
    await page.mouse.click(empty.x, empty.y);
    await expect.poll(() => sampleArtwork(page, probes)).toEqual(framePixels);
    await page.mouse.click(center.x, center.y);

    const convert = async (name: string) => {
      await toolbar('Edit').click();
      await toolbar('Convert to symbol…').click();
      const dialog = page.getByRole('dialog', { name: 'Convert selection to symbol', exact: true });
      await dialog.getByLabel('Symbol name').fill(name);
      await dialog.getByRole('button', { name: 'Convert selection', exact: true }).click();
      await expect(dialog, `Convert ${name}`).toHaveCount(0).catch(async cause => {
        throw Error(`Conversion for ${name}: ${await dialog.getByRole('alert').allTextContents()}`, { cause });
      });
    };
    await convert('Painted tile');
    await stage.press('Delete');
    await drawTile();
    await convert('Animated container');
    await page.mouse.dblclick(center.x, center.y);
    const crumbs = page.getByRole('navigation', { name: 'Symbol edit breadcrumbs' });
    await expect(crumbs).toContainText('Animated container');
    await stage.press('Control+a');
    await stage.press('Delete');
    await page.getByRole('option', { name: 'Library item Painted tile', exact: true }).click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Place symbol', exact: true }).click();
    await stage.press('Control+a');
    for (const axis of ['X', 'Y']) {
      const field = page.getByLabel(`Shape ${axis}`, { exact: true });
      await field.fill('0');
      await field.press('Tab');
    }
    const frameMenu = async (at: number, label: string) => {
      await timeline.click({ button: 'right', position: { x: at * 18 + 8, y: 40 } });
      await page.getByRole('menuitem', { name: label, exact: true }).click();
    };
    await frameMenu(0, 'Convert to motion tween');
    await frameMenu(6, 'Insert keyframe');
    await stage.press('Control+a');
    const x = page.getByLabel('Shape X', { exact: true });
    const originalX = Number(await x.inputValue());
    await x.fill(String(originalX + 120));
    await x.press('Tab');
    await crumbs.getByRole('button', { name: 'Scene 1', exact: true }).click();
    await expect(crumbs).toHaveCount(0);
    const authored = await projectSnapshot(page);
    const outer = authored.symbols!.find(symbol => symbol.name === 'Animated container')!;
    const leaf = authored.symbols!.find(symbol => symbol.name === 'Painted tile')!;
    const tracks = [
      { keys: [{ frame: 0, shapes: outer.shapes }, ...outer.timeline?.keys ?? []], motionSpans: outer.timeline?.motionSpans },
      ...outer.timeline?.layers ?? [],
    ];
    const animated = tracks.find(track => track.keys.some(key => key.frame === 0 && key.shapes.some(shape => shape.symbolId === leaf.id)));
    expect(animated?.keys[0].shapes[0]).toMatchObject({ kind: 'symbol', symbolId: leaf.id, x: originalX });
    expect(animated?.motionSpans?.map(({ start, end }) => [start, end])).toEqual([[0, 6]]);
    expect(animated?.keys.find(key => key.frame === 3)?.shapes[0].x).toBeCloseTo(originalX + 60);
    expect(leaf.shapes[0]).toMatchObject({ fill: painted.fill, stroke: painted.stroke, strokeWidth: 6 });

    const poses = [0, 3, 6].map(at => ({
      at,
      pixels: [
        ...probes.map(([x, y]): [number, number] => [x + at * 20, y]),
        [probes[0][0] + (at === 0 ? 120 : 0), probes[0][1]] as [number, number],
      ],
    }));
    const posePixels = [...framePixels, [255, 255, 255, 255]];
    const verifyStageFrames = async () => {
      for (const { at, pixels } of poses) {
        await timeline.click({ position: { x: at * 18 + 8, y: 10 } });
        await expect(timeline).toHaveAccessibleDescription(new RegExp(`Frame ${at + 1} of 12`));
        await expect.poll(() => sampleArtwork(page, pixels)).toEqual(posePixels);
      }
    };
    await verifyStageFrames();
    await timeline.press('Home');
    await stage.press('Enter');
    await expect(timeline).toHaveAccessibleDescription(/Frame [4-6] of 12/);
    await stage.press('Enter');
    expect(await projectSnapshot(page)).toEqual(authored);

    await toolbar('File').click();
    await toolbar('Save As / duplicate…').click();
    await page.getByLabel('Project name').fill(fixtureName);
    await Promise.all([
      selectFolder(owner, 'Choose parent folder for new .spl project', root),
      toolbar('Save project folder').click(),
    ]);
    const savedPath = path.join(root, fixtureName + '.spl');
    const store = new NodeDirectoryStore(savedPath);
    await expect.poll(() => store.exists('project.json')).toBe(true);
    const saved = await loadProject(store);
    expect(saved.missingAssets).toEqual([]);
    expect(saved.project).toEqual({ ...authored, name: fixtureName });
    await expect(page.locator('.status-message').first()).toContainText('Saved ');
    await toolbar('Close ' + fixtureName).click();
    await expect(toolbar('Close ' + fixtureName)).toHaveCount(0);
    await openNativeProject(current, savedPath);
    await verifyStageFrames();

    const exportName = fixtureName.replace(/ /g, '-') + '-web';
    const title = `Choose where to create ${exportName}`;
    const output = path.join(root, exportName, 'index.html');
    const exportHTML = async (folder?: string) => {
      const settings = page.getByRole('dialog', { name: 'Export', exact: true });
      if (!(await settings.isVisible())) {
        await toolbar('File').click();
        await toolbar('Export HTML animation…').click();
      }
      await expect(settings.getByLabel('Export format')).toHaveValue('html');
      await Promise.all([
        selectFolder(owner, title, folder),
        settings.getByRole('button', { name: 'Export HTML animation…', exact: true }).click(),
      ]);
    };
    await exportHTML();
    await expect.poll(() => readFile(output).then(() => true, () => false)).toBe(false);
    await exportHTML(root);
    await expect(page.locator('.status-message').first()).toContainText('Exported web folder');
    expect(await loadProject(store)).toEqual(saved);

    const player = await playwright.chromium.launch();
    try {
      const playback = await player.newPage();
      await playback.addInitScript(() => {
        const native = requestAnimationFrame;
        (window as typeof window & { frameTime: number }).frameTime = 1000;
        window.requestAnimationFrame = callback => native(() =>
          callback((window as typeof window & { frameTime: number }).frameTime));
      });
      await playback.goto(pathToFileURL(output).href);
      const canvas = playback.locator('canvas');
      for (const { at, pixels } of poses) {
        await playback.evaluate(at => {
          (window as typeof window & { frameTime: number }).frameTime = 1000 + at * 250 + 1;
        }, at);
        await expect.poll(() => canvas.evaluate((canvas: HTMLCanvasElement, pixels) => {
          const context = canvas.getContext('2d')!;
          return pixels.map(([x, y]) => Array.from(context.getImageData(x, y, 1, 1).data));
        }, pixels)).toEqual(posePixels);
      }
    } finally {
      await player.close();
    }
  } finally {
    await current.close();
  }
});

test('Windows project folders save, reopen and recover edited nested artwork', async ({
  playwright,
}) => {
  test.skip(
    process.platform !== 'win32' || !binary || !license,
    'Requires the isolated signed Windows release build and its fixture license.',
  );
  const root = await mkdtemp(path.join(tmpdir(), 'splash-native-project-'));
  let current: Awaited<ReturnType<typeof launchNative>> | undefined;
  try {
    const initial = await launchNative(playwright.chromium, root, 'webview');
    current = initial;
    const { page } = initial;
    const stage = page.getByLabel('Drawing stage', { exact: true });
    const splash = page.getByRole('dialog', { name: 'Splash Animator startup' });
    await splash.getByRole('button', { name: 'Open editor', exact: true }).click();
    const bitmap = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 1;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#228fe6';
      ctx.fillRect(0, 0, 1, 1);
      return canvas.toDataURL();
    });
    await page.evaluate(
      (project) =>
        localStorage.setItem(
          'splash-recovery-v1',
          JSON.stringify({ project, folder: null, manifest: null }),
        ),
      fixture(bitmap),
    );
    await page.reload();
    await splash.getByRole('button', { name: 'Open editor', exact: true }).click();
    await page.getByRole('button', { name: 'Recover changes', exact: true }).click();

    const openMenu = (name: string) => page.getByRole('button', { name, exact: true }).click();
    await openMenu('Help');
    await page.getByRole('button', { name: 'Register…', exact: true }).click();
    const register = page.getByRole('dialog', { name: 'Register Splash Animator' });
    const code = register.getByLabel('Signed license code');
    if (await code.isVisible()) {
      await code.fill(await readFile(license!, 'utf8'));
      await register.getByRole('button', { name: 'Register license', exact: true }).click();
      await expect(register.getByRole('status')).toContainText('License registered.');
    }
    await register.getByRole('button', { name: 'Close Register', exact: true }).click();
    await page.getByRole('combobox', { name: 'Zoom', exact: true }).selectOption('1');

    async function canvasPoint(x: number, y: number) {
      const box = (await stage.boundingBox())!;
      return { x: box.x + box.width / 2 + x - 250, y: box.y + box.height / 2 + y - 150 };
    }
    const artwork = await canvasPoint(90, 90);
    await page.mouse.dblclick(artwork.x, artwork.y);
    const crumbs = page.getByRole('navigation', { name: 'Symbol edit breadcrumbs' });
    await expect(crumbs).toContainText('Outer artwork');
    await page.mouse.dblclick(artwork.x, artwork.y);
    await expect(crumbs).toContainText('Nested artwork');

    const timeline = page.getByLabel('Timeline frames', { exact: true });
    await timeline.click({ button: 'right', position: { x: 8, y: 40 } });
    await page.getByRole('menuitem', { name: 'Convert to motion tween', exact: true }).click();
    await crumbs.getByRole('button', { name: 'Scene 1', exact: true }).click();
    await expect(crumbs).toHaveCount(0);

    await page.getByRole('button', { name: 'Rectangle', exact: true }).click();
    const from = await canvasPoint(240, 120),
      to = await canvasPoint(305, 175);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 4 });
    await page.mouse.up();
    const points: [number, number][] = [
      [90, 90],
      [275, 145],
    ];
    const pixels = await sampleArtwork(page, points);
    expect(pixels[0]).toEqual([230, 49, 34, 255]);
    expect(pixels[1]).not.toEqual([255, 255, 255, 255]);
    const edited = await projectSnapshot(page);
    expect(edited.layers[0].keys[0].shapes).toHaveLength(2);
    const nested = edited.symbols?.find((symbol) => symbol.id === 'native-inner');
    expect(nested?.timeline?.motionSpans).toHaveLength(1);

    await openMenu('File');
    await page.getByRole('button', { name: 'Save As / duplicate…', exact: true }).click();
    await page.getByLabel('Project name').fill(fixtureName);
    await Promise.all([
      selectFolder(initial.owner, 'Choose parent folder for new .spl project', root),
      page.getByRole('button', { name: 'Save project folder', exact: true }).click(),
    ]);
    const savedPath = path.join(root, fixtureName + '.spl');
    const store = new NodeDirectoryStore(savedPath);
    await expect.poll(() => store.exists('project.json')).toBe(true);
    const saved = await loadProject(store);
    expect(saved.missingAssets).toEqual([]);
    expect(saved.project).toEqual({ ...edited, name: fixtureName });

    await page.getByRole('button', { name: 'Close ' + fixtureName, exact: true }).click();
    await expect(
      page.getByRole('button', { name: 'Close ' + fixtureName, exact: true }),
    ).toHaveCount(0);

    await openNativeProject(initial, savedPath);
    expect(await loadProject(store)).toEqual(saved);
    await expect.poll(() => sampleArtwork(page, points)).toEqual(pixels);

    await page.getByRole('button', { name: 'Selection', exact: true }).click();
    const editable = await canvasPoint(275, 145);
    await page.mouse.click(editable.x, editable.y);
    const fill = page.getByLabel('Selected fill', { exact: true });
    await expect(fill).toBeVisible();
    await fill.fill('#00aa44');
    const unsaved = await projectSnapshot(page);
    const [layer] = saved.project.layers;
    const [key] = layer.keys;
    const [symbol, rectangle] = key.shapes;
    expect(unsaved).toEqual({
      ...saved.project,
      layers: [
        { ...layer, keys: [{ ...key, shapes: [symbol, { ...rectangle, fill: '#00aa44' }] }] },
      ],
    });
    const empty = await canvasPoint(180, 90);
    await page.mouse.click(empty.x, empty.y);
    await expect(fill).toHaveCount(0);
    const unsavedPixels = [pixels[0], [0, 170, 68, 255]];
    await expect.poll(() => sampleArtwork(page, points)).toEqual(unsavedPixels);
    await expect(page.locator('.status-message').first()).toContainText('Recovery snapshot saved', {
      timeout: 25_000,
    });
    const autosaved = await loadProject(store, true);
    expect(autosaved.project).toEqual(unsaved);
    expect(autosaved.missingAssets).toEqual([]);
    expect(await loadProject(store)).toEqual(saved);
    await initial.close(true);
    current = undefined;

    current = await launchNative(playwright.chromium, root, 'fresh-recovery-webview');
    const fresh = current.page;
    await fresh
      .getByRole('dialog', { name: 'Splash Animator startup' })
      .getByRole('button', { name: 'Open editor', exact: true })
      .click();
    const recover = fresh.getByRole('button', { name: 'Recover changes', exact: true });
    await expect(recover).toHaveCount(0);
    await openNativeProject(current, savedPath);
    await expect(recover).toBeVisible();
    await expect.poll(() => sampleArtwork(fresh, points)).toEqual(pixels);
    await recover.click();
    await expect(fresh.locator('.status-message').first()).toContainText('Recovered changes');
    await expect(recover).toHaveCount(0);
    await expect.poll(() => sampleArtwork(fresh, points)).toEqual(unsavedPixels);
    expect(await projectSnapshot(fresh)).toEqual(unsaved);
    expect(await loadProject(store)).toEqual(saved);

    await fresh.getByLabel('Drawing stage', { exact: true }).press('Control+s');
    await expect.poll(async () => (await loadProject(store)).project).toEqual(unsaved);

    const committed = await loadProject(store);
    const originalFolder = path.join(root, 'parked-original.spl');
    const replacementFolder = path.join(root, 'parked-replacement.spl');
    await rename(savedPath, originalFolder);
    await cp(originalFolder, savedPath, { recursive: true, errorOnExist: true, force: false });
    const unrelated = path.join(savedPath, 'unrelated-artwork.txt');
    await writeFile(unrelated, 'replacement artwork', { flag: 'wx' });

    await fresh.getByRole('button', { name: 'Selection', exact: true }).click();
    const freshStage = fresh.getByLabel('Drawing stage', { exact: true });
    const bounds = (await freshStage.boundingBox())!;
    await fresh.mouse.click(bounds.x + bounds.width / 2 + 25, bounds.y + bounds.height / 2 - 5);
    const changedFill = fresh.getByLabel('Selected fill', { exact: true });
    await changedFill.fill('#4444dd');
    const changed = await projectSnapshot(fresh);
    expect(changed.layers[0].keys[0].shapes[1].fill).toBe('#4444dd');

    const rejectedAudio = await fresh.evaluate(async () => {
      const { folder } = JSON.parse(localStorage.getItem('splash-recovery-v1')!);
      const native = (
        window as unknown as Window & {
          __TAURI_INTERNALS__: { invoke: (command: string, args: object) => Promise<unknown> };
        }
      ).__TAURI_INTERNALS__;
      try {
        await native.invoke('project_audio_read', {
          owner: { project: folder, path: 'assets/audio/test.wav' },
        });
        return '';
      } catch (error) {
        return String(error);
      }
    });
    expect(rejectedAudio).toContain('Project folder changed on disk');
    await freshStage.press('Control+s');
    await expect(fresh.getByText(/Project folder changed on disk/).first()).toBeVisible();
    expect(await loadProject(store)).toEqual(committed);
    expect(await readFile(unrelated, 'utf8')).toBe('replacement artwork');

    await rename(savedPath, replacementFolder);
    await rename(originalFolder, savedPath);
    await freshStage.press('Control+s');
    await expect.poll(async () => (await loadProject(store)).project).toEqual(changed);

    await rename(savedPath, originalFolder);
    await rename(replacementFolder, savedPath);
    await fresh.getByRole('button', { name: 'Close ' + fixtureName, exact: true }).click();
    await expect(
      fresh.getByRole('button', { name: 'Close ' + fixtureName, exact: true }),
    ).toHaveCount(0);
    await openNativeProject(current, savedPath);
    await expect.poll(() => sampleArtwork(fresh, points)).toEqual(unsavedPixels);
    expect(await loadProject(store)).toEqual(committed);
    const originalStore = new NodeDirectoryStore(originalFolder);
    expect((await loadProject(originalStore)).project).toEqual(changed);
    expect(await readFile(unrelated, 'utf8')).toBe('replacement artwork');

    await fresh.getByRole('button', { name: 'Selection', exact: true }).click();
    const retryBounds = (await freshStage.boundingBox())!;
    await fresh.mouse.click(
      retryBounds.x + retryBounds.width / 2 + 25,
      retryBounds.y + retryBounds.height / 2 - 5,
    );
    await fresh.getByLabel('Selected fill', { exact: true }).fill('#cc3300');
    const retryDraft = await projectSnapshot(fresh);
    expect(retryDraft.layers[0].keys[0].shapes[1].fill).toBe('#cc3300');

    const readerReady = path.join(root, 'manifest-reader-ready');
    const holdManifest = [
      "$ErrorActionPreference = 'Stop'",
      '$file = [IO.File]::Open($env:SPLASH_TEST_MANIFEST, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)',
      "try { [IO.File]::WriteAllText($env:SPLASH_TEST_READER_READY, 'ready'); Start-Sleep -Seconds 45 }",
      'finally { $file.Dispose() }',
    ].join('\n');
    const reader = spawn(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-EncodedCommand',
        Buffer.from(holdManifest, 'utf16le').toString('base64'),
      ],
      {
        windowsHide: true,
        stdio: ['ignore', 'ignore', 'pipe'],
        env: {
          ...process.env,
          SPLASH_TEST_MANIFEST: path.join(savedPath, 'project.json'),
          SPLASH_TEST_READER_READY: readerReady,
        },
      },
    );
    let readerError = '';
    reader.stderr.on('data', (data: Buffer) => {
      readerError = (readerError + data.toString('utf8')).slice(-1000);
    });
    const readerStopped = new Promise<void>((resolve) => {
      reader.once('exit', () => resolve());
      reader.once('error', () => resolve());
    });
    try {
      await expect
        .poll(() => {
          if (reader.exitCode !== null) throw Error('The sharing fixture exited: ' + readerError);
          return readFile(readerReady, 'utf8').catch(() => '');
        })
        .toBe('ready');
      await freshStage.press('Control+s');
      await expect(fresh.getByText(/Cannot replace the saved project file/).first()).toBeVisible();
      expect(await projectSnapshot(fresh)).toEqual(retryDraft);
      expect(await loadProject(store)).toEqual(committed);
      expect(await readFile(unrelated, 'utf8')).toBe('replacement artwork');
    } finally {
      reader.kill();
      await readerStopped;
    }
    await freshStage.press('Control+s');
    await expect.poll(async () => (await loadProject(store)).project).toEqual(retryDraft);
    await expect(fresh.getByText(/Cannot replace the saved project file/)).toHaveCount(0);

    await fresh.getByLabel('Selected fill', { exact: true }).fill('#118899');
    const unstabilized = await projectSnapshot(fresh);
    expect(unstabilized.layers[0].keys[0].shapes[1].fill).toBe('#118899');
    const componentMarker = path.join(savedPath, '.splash', 'native-test-component-failure');
    const beforeComponentFailure = await loadProject(store);
    await writeFile(componentMarker, 'fixture', { flag: 'wx' });
    await freshStage.press('Control+s');
    const componentWarning = fresh.getByText(
      /Fixture refused to publish the staged project component/,
    );
    await expect(componentWarning.first()).toBeVisible();
    expect(await loadProject(store)).toEqual(beforeComponentFailure);
    expect(await projectSnapshot(fresh)).toEqual(unstabilized);
    await unlink(componentMarker);

    const flushMarker = path.join(savedPath, '.splash', 'native-test-flush-failure');
    const saveFromMenu = async () => {
      await fresh.getByRole('button', { name: 'File', exact: true }).click();
      await fresh.getByRole('button', { name: /^Save(?:\s|$)(?!As)/ }).first().click();
    };
    await writeFile(flushMarker, 'fixture', { flag: 'wx' });
    await saveFromMenu();
    const warning = fresh.getByText(
      /The file was written, but disk synchronization could not be confirmed/,
    );
    await expect(warning.first()).toBeVisible();
    await expect(componentWarning).toHaveCount(0);
    const written = await loadProject(store);
    expect(written.project).toEqual(unstabilized);
    await expect
      .poll(() =>
        fresh.evaluate(() => {
          const recovery = JSON.parse(localStorage.getItem('splash-recovery-v1')!);
          return recovery?.manifest;
        }),
      )
      .toBe(written.manifest);
    await unlink(flushMarker);
    await saveFromMenu();
    await expect(warning).toHaveCount(0);
    const synchronized = await loadProject(store);
    expect(synchronized.project).toEqual(unstabilized);
    expect(synchronized.manifest).not.toBe(written.manifest);

    const beginSaveAs = async () => {
      await fresh.getByRole('button', { name: 'File', exact: true }).click();
      await fresh.getByRole('button', { name: 'Save As / duplicate…', exact: true }).click();
    };
    const saveCopy = async (name: string) => {
      await fresh.getByLabel('Project name').fill(name);
      await Promise.all([
        selectFolder(current!.owner, 'Choose parent folder for new .spl project', root),
        fresh.getByRole('button', { name: 'Save project folder', exact: true }).click(),
      ]);
      return new NodeDirectoryStore(path.join(root, name + '.spl'));
    };
    await fresh.getByLabel('Selected fill', { exact: true }).fill('#556677');
    const copyDraft = await projectSnapshot(fresh);
    const copyMarker = path.join(savedPath, '.splash', 'native-test-copy-failure');
    await writeFile(copyMarker, 'fixture', { flag: 'wx' });
    await beginSaveAs();
    const interrupted = await saveCopy('Interrupted copy');
    await expect(fresh.getByText(/fixture interrupted Save As/).first()).toBeVisible();
    expect(await interrupted.exists('project.json')).toBe(false);
    expect(await interrupted.read('unrelated-artwork.txt')).toBe('replacement artwork');
    expect(await loadProject(store)).toEqual(synchronized);
    expect(await projectSnapshot(fresh)).toEqual(copyDraft);

    await unlink(copyMarker);
    const copied = await saveCopy('Recovered copy');
    await expect(fresh.locator('dialog.file-dialog[open]')).toHaveCount(0, { timeout: 15000 });
    await expect(fresh.locator('.status-message').first()).toContainText('Saved Recovered copy.spl');
    expect((await loadProject(copied)).project).toEqual({
      ...copyDraft,
      name: 'Recovered copy',
    });
    expect(await copied.read('unrelated-artwork.txt')).toBe('replacement artwork');
    expect(await loadProject(store)).toEqual(synchronized);
    expect(await readFile(unrelated, 'utf8')).toBe('replacement artwork');

    const beforeReuse = await loadProject(copied);
    const bitmapPath = 'assets/bitmaps/native-bitmap.json';
    const existingBitmap = await copied.read(bitmapPath);
    const reuseMarker = path.join(copied.root, '.splash', 'native-test-reuse-failure');
    await writeFile(reuseMarker, 'fixture', { flag: 'wx' });
    await fresh.getByLabel('Selected fill', { exact: true }).fill('#135786');
    const reuseDraft = await projectSnapshot(fresh);
    expect(reuseDraft.layers[0].keys[0].shapes[1].fill).toBe('#135786');
    await saveFromMenu();
    const reuseWarning = fresh.getByText(/Fixture refused to synchronize the existing bitmap directory/);
    await expect(reuseWarning.first()).toBeVisible();
    expect(await loadProject(copied)).toEqual(beforeReuse);
    expect(await copied.read(bitmapPath)).toBe(existingBitmap);
    expect(await projectSnapshot(fresh)).toEqual(reuseDraft);

    await unlink(reuseMarker);
    await saveFromMenu();
    await expect(reuseWarning).toHaveCount(0);
    const reused = await loadProject(copied);
    expect(reused.project).toEqual(reuseDraft);
    expect(reused.missingAssets).toEqual([]);
    expect(await copied.read(bitmapPath)).toBe(existingBitmap);
  } finally {
    await current?.close();
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

type DesktopAudioProfile = {
  name: string;
  format: 'matroska' | 'quickTime' | 'avi' | 'hevc' | 'mpeg' | 'avc' | 'webm';
  extension: string;
  title: string;
  label: string;
  codec: string;
  start: number;
  end: number;
  full: boolean;
  stream?: boolean;
  mono?: boolean;
  clipping?: boolean;
  output?: 'mono' | 'stereo';
  direct?: 'MP4' | 'WebM';
  audioBitrate?: number;
};

for (const mode of ['high-rate', 'graphic', 'nested', 'movie'] as const) test(mode === 'high-rate'
  ? 'Windows desktop timeline preserves 96 kHz edits in a selected FFmpeg export'
  : `Windows desktop timeline includes the ${mode === 'movie' ? 'Movie Clip' : mode === 'nested' ? 'nested graphic' : 'placed graphic'} soundtrack in a selected FFmpeg export`, async ({ playwright }, testInfo) => {
  const ffmpeg = process.env.SPLASH_QA_FFMPEG, ffprobe = process.env.SPLASH_QA_FFPROBE;
  test.skip(process.platform !== 'win32' || !binary || !license || !ffmpeg || !ffprobe,
    'Requires the packaged Windows editor and explicit FFmpeg and ffprobe paths.');
  test.setTimeout(120000);
  const root = testInfo.outputPath('desktop-' + mode);
  const fixture = mode === 'high-rate' ? selectedHighRateOpusFixture() : graphicVideoAudioFixture(undefined, mode === 'graphic' ? 'placed' : mode);
  const { project, bytes } = fixture;
  project.name = fixtureName;
  project.width = project.height = 32;
  const art: Vector = { id: 'picture', kind: 'rectangle', x: 0, y: 0, width: 32, height: 32, rotation: 0,
    fill: '#ff0000', stroke: '#ff0000', strokeWidth: 0, points: [] };
  if (mode === 'high-rate')
    project.layers[0].keys = [{ frame: 0, shapes: [art] }, { frame: 3, shapes: [{ ...art, fill: '#00ff00' }] }];
  const folder = path.join(root, fixtureName + '.spl'), audioPath = project.assets[0].path;
  await mkdir(folder, { recursive: true });
  const store = new NodeDirectoryStore(folder);
  await store.writeNewAudio(audioPath, bytes);
  await saveProject(store, project, null);
  const app = await launchNative(playwright.chromium, root, 'desktop-' + mode);
  try {
    const { page, owner } = app;
    await page.getByRole('button', { name: 'Open editor', exact: true }).click();
    await page.getByRole('button', { name: 'Help', exact: true }).click();
    await page.getByRole('button', { name: 'Register…', exact: true }).click();
    const registration = page.getByRole('dialog', { name: 'Register Splash Animator', exact: true });
    const code = registration.getByLabel('Signed license code');
    if (await code.isVisible()) {
      await code.fill(await readFile(license!, 'utf8'));
      await registration.getByRole('button', { name: 'Register license', exact: true }).click();
      await expect(registration.getByRole('status')).toContainText('License registered.');
    }
    await page.keyboard.press('Escape');
    await openNativeProject(app, folder);
    await page.getByRole('button', { name: 'File', exact: true }).click();
    await page.getByRole('button', { name: 'Export…', exact: true }).click();
    const exportSettings = page.getByRole('dialog', { name: 'Export', exact: true });
    await exportSettings.getByLabel('Export format').selectOption('mkv');
    await exportSettings.getByLabel('Export start frame').fill(mode === 'high-rate' ? '3' : '4');
    await exportSettings.getByLabel('Export end frame').fill('9');
    const dialog = exportSettings;
    await expect(dialog.getByLabel('Include project audio', { exact: true })).toBeChecked();
    await dialog.getByLabel('Stop export if the mix clips').check();
    const output = path.join(root, mode === 'high-rate' ? 'high-rate.mkv' : `${mode === 'graphic' ? '' : `${mode}-`}graphic-video.mkv`);
    const choose = (title: string, file: string) => exec('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass',
      '-File', path.resolve('tests/native/select-windows-audio-file.ps1'), '-OwnerProcess', String(owner),
      '-Title', title, '-FilePath', file], { timeout: 20000 });
    await Promise.all([
      choose('Save lossless Matroska video', output),
      dialog.getByRole('button', { name: 'Export Matroska video…', exact: true }).click(),
    ]);
    const frames = mode === 'high-rate' ? 7 : 6;
    await expect(dialog.getByRole('status')).toHaveText(`Saved ${frames} frames as lossless Matroska with mono PCM audio.`, { timeout: 60000 });
    const expected = 'tone' in fixture ? await page.evaluate(async tone => {
      const context = new OfflineAudioContext(1, 11211, 48000);
      const input = context.createBuffer(1, 22423, 96000), data = input.getChannelData(0);
      data.set(tone.slice(1).map(sample => sample / 16384), 3204);
      data[3204] *= .25;
      const source = context.createBufferSource();
      source.buffer = input; source.connect(context.destination); source.start();
      const rendered = await context.startRendering();
      return Array.from(rendered.getChannelData(0), sample => Math.round(sample * 32768) || 0);
    }, fixture.tone) : fixture.mix.slice(3 * 2400, 9 * 2400).map(sample => sample * 32768 || 0);
    const { stdout: probe } = await exec(ffprobe!, ['-v', 'error', '-show_streams', '-of', 'json', output]);
    expect(JSON.parse(probe).streams).toEqual([
      expect.objectContaining({ codec_name: 'ffv1', width: 32, height: 32, start_time: '0.000000' }),
      expect.objectContaining({ codec_name: 'pcm_s16le', sample_rate: '48000', channels: 1, start_time: '0.000000' }),
    ]);
    const { stdout: pcm } = await exec(ffmpeg!, ['-v', 'error', '-i', output, '-map', '0:a:0', '-f', 's16le', 'pipe:1'], { encoding: 'buffer' });
    expect(pcm.length).toBe(expected.length * 2);
    expect(Array.from({ length: expected.length }, (_, i) => pcm.readInt16LE(i * 2))).toEqual(expected);
    const { stdout: rgba } = await exec(ffmpeg!, ['-v', 'error', '-i', output, '-map', '0:v:0', '-pix_fmt', 'rgba', '-f', 'rawvideo', 'pipe:1'], { encoding: 'buffer' });
    expect(rgba.length).toBe(frames * 32 * 32 * 4);
    for (let frame = 0; frame < frames; frame++) {
      const pixel = (frame * 32 * 32 + 16 * 32 + 16) * 4;
      const channel = mode === 'high-rate' ? (frame === 0 ? 0 : 1) : frame >= 2 && frame <= 4 ? 2 : 1;
      expect([...rgba.subarray(pixel, pixel + 4)]).toEqual([0, 1, 2].map(index => index === channel ? 255 : 0).concat(255));
    }
    expect((await loadProject(store)).project).toEqual(project);
    expect(await store.readAudio(audioPath)).toEqual(bytes);
  } finally {
    await app.close();
  }
});

const desktopAudioProfiles: DesktopAudioProfile[] = [
  {name:'mono animated balance full timeline',format:'matroska',extension:'mkv',title:'Save lossless Matroska video',label:'lossless Matroska',codec:'ffv1',start:0,end:6,full:true,mono:true},
  {name:'mono animated balance selected range',format:'matroska',extension:'mkv',title:'Save lossless Matroska video',label:'lossless Matroska',codec:'ffv1',start:2,end:5,full:false,mono:true},
  {name:'Matroska full timeline',format:'matroska',extension:'mkv',title:'Save lossless Matroska video',label:'lossless Matroska',codec:'ffv1',start:0,end:6,full:true},
  {
    name: 'Matroska Stream curves full timeline', format: 'matroska', extension: 'mkv',
    title: 'Save lossless Matroska video', label: 'lossless Matroska', codec: 'ffv1',
    start: 0, end: 6, full: true, stream: true,
  },
  {name:'Matroska Stream curves selected range',format:'matroska',extension:'mkv',title:'Save lossless Matroska video',label:'lossless Matroska',codec:'ffv1',start:2,end:5,full:false,stream:true},
  {name:'clipping-protected Matroska selection',format:'matroska',extension:'mkv',title:'Save lossless Matroska video',label:'lossless Matroska',codec:'ffv1',start:2,end:5,full:false,clipping:true},
  {name:'mono output Matroska',format:'matroska',extension:'mkv',title:'Save lossless Matroska video',label:'lossless Matroska',codec:'ffv1',start:2,end:5,full:false,output:'mono'},
  {name:'stereo output Matroska from mono',format:'matroska',extension:'mkv',title:'Save lossless Matroska video',label:'lossless Matroska',codec:'ffv1',start:0,end:6,full:true,mono:true,output:'stereo'},
  {name:'mono output MPEG-2',format:'mpeg',extension:'mpg',title:'Save MPEG-2 video',label:'MPEG-2',codec:'mpeg2video',start:2,end:5,full:false,output:'mono'},
  {name:'Matroska',format:'matroska',extension:'mkv',title:'Save lossless Matroska video',label:'lossless Matroska',codec:'ffv1',start:2,end:5,full:false},
  {name:'QuickTime MOV full timeline',format:'quickTime',extension:'mov',title:'Save QuickTime MOV video',label:'lossless QuickTime MOV',codec:'qtrle',start:0,end:6,full:true},
  {name:'QuickTime MOV selected range',format:'quickTime',extension:'mov',title:'Save QuickTime MOV video',label:'lossless QuickTime MOV',codec:'qtrle',start:2,end:5,full:false},
  {
    name: 'QuickTime MOV Stream curves full timeline', format: 'quickTime', extension: 'mov',
    title: 'Save QuickTime MOV video', label: 'lossless QuickTime MOV', codec: 'qtrle',
    start: 0, end: 6, full: true, output: 'stereo', stream: true,
  },
  {name:'QuickTime MOV Stream curves selected range',format:'quickTime',extension:'mov',title:'Save QuickTime MOV video',label:'lossless QuickTime MOV',codec:'qtrle',start:2,end:5,full:false,output:'stereo',stream:true},
  {name:'AVI full timeline',format:'avi',extension:'avi',title:'Save lossless AVI video',label:'lossless AVI',codec:'ffv1',start:0,end:6,full:true},
  {name:'AVI selected range',format:'avi',extension:'avi',title:'Save lossless AVI video',label:'lossless AVI',codec:'ffv1',start:2,end:5,full:false},
  {
    name: 'AVI Stream curves full timeline', format: 'avi', extension: 'avi',
    title: 'Save lossless AVI video', label: 'lossless AVI', codec: 'ffv1',
    start: 0, end: 6, full: true, output: 'stereo', stream: true,
  },
  {name:'AVI Stream curves selected range',format:'avi',extension:'avi',title:'Save lossless AVI video',label:'lossless AVI',codec:'ffv1',start:2,end:5,full:false,output:'stereo',stream:true},
  {name:'direct H.264 MP4 full timeline',format:'avc',extension:'mp4',title:'Save H.264 MP4 video',label:'H.264 MP4',codec:'h264',start:0,end:6,full:true,direct:'MP4',audioBitrate:192000,output:'stereo'},
  {name:'direct H.264 MP4 selected range',format:'avc',extension:'mp4',title:'Save H.264 MP4 video',label:'H.264 MP4',codec:'h264',start:2,end:5,full:false,direct:'MP4',audioBitrate:96000,output:'mono',clipping:true},
  {
    name: 'direct H.264 MP4 Stream curves full timeline', format: 'avc', extension: 'mp4',
    title: 'Save H.264 MP4 video', label: 'H.264 MP4', codec: 'h264', direct: 'MP4',
    start: 0, end: 6, full: true, audioBitrate: 192000, output: 'stereo', stream: true,
  },
  {name:'direct H.264 MP4 Stream curves selected range',format:'avc',extension:'mp4',title:'Save H.264 MP4 video',label:'H.264 MP4',codec:'h264',start:2,end:5,full:false,direct:'MP4',audioBitrate:192000,output:'stereo',stream:true},
  {name:'direct WebM full timeline',format:'webm',extension:'webm',title:'Save WebM video',label:'WebM',codec:'vp8',start:0,end:6,full:true,direct:'WebM',audioBitrate:192000,output:'stereo'},
  {name:'direct WebM selected range',format:'webm',extension:'webm',title:'Save WebM video',label:'WebM',codec:'vp8',start:2,end:5,full:false,direct:'WebM',audioBitrate:192000,output:'mono',clipping:true},
  {
    name: 'direct WebM Stream curves full timeline', format: 'webm', extension: 'webm',
    title: 'Save WebM video', label: 'WebM', codec: 'vp8', direct: 'WebM',
    start: 0, end: 6, full: true, audioBitrate: 192000, output: 'stereo', stream: true,
  },
  {name:'direct WebM Stream curves selected range',format:'webm',extension:'webm',title:'Save WebM video',label:'WebM',codec:'vp8',start:2,end:5,full:false,direct:'WebM',audioBitrate:192000,output:'stereo',stream:true},
  {name:'HEVC MP4 full timeline',format:'hevc',extension:'mp4',title:'Save HEVC MP4 video',label:'HEVC MP4',codec:'hevc',start:0,end:6,full:true},
  {name:'HEVC MP4 selected range',format:'hevc',extension:'mp4',title:'Save HEVC MP4 video',label:'HEVC MP4',codec:'hevc',start:2,end:5,full:false},
  {
    name: 'HEVC MP4 Stream curves full timeline', format: 'hevc', extension: 'mp4',
    title: 'Save HEVC MP4 video', label: 'HEVC MP4', codec: 'hevc',
    start: 0, end: 6, full: true, output: 'stereo', stream: true,
  },
  {name:'HEVC MP4 Stream curves selected range',format:'hevc',extension:'mp4',title:'Save HEVC MP4 video',label:'HEVC MP4',codec:'hevc',start:2,end:5,full:false,output:'stereo',stream:true},
  {name:'MPEG-2 full timeline',format:'mpeg',extension:'mpg',title:'Save MPEG-2 video',label:'MPEG-2',codec:'mpeg2video',start:0,end:6,full:true},
  {name:'MPEG-2 selected range',format:'mpeg',extension:'mpg',title:'Save MPEG-2 video',label:'MPEG-2',codec:'mpeg2video',start:2,end:5,full:false},
  {
    name: 'MPEG-2 Stream curves full timeline', format: 'mpeg', extension: 'mpg',
    title: 'Save MPEG-2 video', label: 'MPEG-2', codec: 'mpeg2video',
    start: 0, end: 6, full: true, output: 'stereo', stream: true,
  },
  {name:'MPEG-2 Stream curves selected range',format:'mpeg',extension:'mpg',title:'Save MPEG-2 video',label:'MPEG-2',codec:'mpeg2video',start:2,end:5,full:false,output:'stereo',stream:true},
];

for (const profile of desktopAudioProfiles.flatMap(profile=>profile.format==='matroska'||profile.output?[profile]:[profile,{...profile,name:`mono animated balance ${profile.name}`,mono:true}]))test(`Windows desktop timeline exports authored audio into a decoded ${profile.name} file`, async ({playwright},testInfo)=>{
  const ffmpeg=process.env.SPLASH_QA_FFMPEG,ffprobe=process.env.SPLASH_QA_FFPROBE;
  test.skip(process.platform!=='win32'||!binary||!license||!ffmpeg||!ffprobe,'Requires packaged Windows editor and explicit FFmpeg/ffprobe paths.');
  test.setTimeout(120000);
  const root=testInfo.outputPath('native-audio-export');await mkdir(root,{recursive:true});
  let app:Awaited<ReturnType<typeof launchNative>>|undefined;
  try{
    const aac = profile.format === 'avc';
    const opus = profile.format === 'webm';
    const height = profile.format === 'hevc' || aac ? 16 : 12;
    const fps = profile.format === 'mpeg' ? 30 : 29.97;
    const lossy = profile.format === 'hevc' || profile.format === 'mpeg' || aac || opus;
    const project=newProject(fixtureName);Object.assign(project,{width:16,height,fps,duration:6,schemaVersion:71,audioMasterGain:.5});
    const art:Vector={id:'picture',kind:'rectangle',x:0,y:0,width:16,height,rotation:0,fill:'#ff0000',stroke:'#ff0000',strokeWidth:0,points:[]};
    project.layers[0].keys=[{frame:0,shapes:[art]},{frame:3,shapes:[{...art,fill:'#0000ff',stroke:'#0000ff'}]}];
    const mono = profile.mono === true;
    const channelChoice = profile.output ?? 'authored';
    const outputChannels = channelChoice === 'mono' ? 1 : 2;
    const source=(mono?[443]:[443,733]).map(frequency=>Array.from({length:4000},(_,i)=>Math.round(12000*Math.sin(i*2*Math.PI*frequency/48000))));
    const wav=pcm16WavFixture(source,48000),audioPath='assets/audio/native-tone.wav';
    project.assets=[{id:'tone',path:audioPath,audio:{name:'Tone',format:'pcm16-wav',sampleRate:48000,channels:mono?1:2,frames:4000}}];
    project.audioClips=[
      {id:'cue',assetId:'tone',layerId:project.layers[0].id,startFrame:1,offsetSamples:400,endSamples:2000,gain:.5,repeatCount:3,loopToEnd:true,solo:true,balance:-.5,balanceEnvelope:[{sample:0,balance:-1},{sample:800,balance:1}],fadeInSamples:100,fadeOutSamples:200,volumeEnvelope:[{sample:0,gain:.25},{sample:800,gain:1}]},
      {id:'overlap',assetId:'tone',startFrame:3,offsetSamples:100,endSamples:1700,gain:.25,repeatCount:2,balance:.5,solo:true},
      {id:'muted',assetId:'tone',startFrame:0,offsetSamples:0,gain:16,muted:true},
      {id:'excluded',assetId:'tone',startFrame:0,offsetSamples:0,gain:16},
    ];
    if (profile.stream) setAudioClips(project, [{
      id:'cue', assetId:'tone', layerId:project.layers[0].id, startFrame:1, startMode:'stream',
      offsetSamples:400, endSamples:2000, gain:.75, loopToEnd:true,
      leftVolumeEnvelope:[{sample:0,gain:1},{sample:1599,gain:0}],
      rightVolumeEnvelope:[{sample:0,gain:.25},{sample:1599,gain:.75}],
    }]);
    if (mono) for (const clip of project.audioClips) {
      delete clip.balance;
      if (channelChoice === 'stereo') delete clip.balanceEnvelope;
    }
    const clipping = profile.clipping === true;
    if (clipping) project.audioClips.push({
      id: 'clipping-cue', assetId: 'tone', startFrame: profile.start, offsetSamples: 0,
      endSamples: 4000, gain: 16, solo: true,
    });
    const folder=path.join(root,fixtureName+'.spl');await mkdir(folder);
    const store=new NodeDirectoryStore(folder);await store.writeNewAudio(audioPath,wav);await saveProject(store,project,null);
    app=await launchNative(playwright.chromium,root,'audio-export');const {page,owner}=app;
    await page.getByRole('button',{name:'Open editor',exact:true}).click();
    await page.getByRole('button',{name:'Help',exact:true}).click();await page.getByRole('button',{name:'Register…',exact:true}).click();
    const register=page.getByRole('dialog',{name:'Register Splash Animator',exact:true});
    if(await register.getByLabel('Signed license code').isVisible()){
      await register.getByLabel('Signed license code').fill(await readFile(license!,'utf8'));
      await register.getByRole('button',{name:'Register license',exact:true}).click();await expect(register.getByRole('status')).toContainText('License registered.');
    }
    await page.keyboard.press('Escape');
    await openNativeProject(app,folder);
    const recovery=()=>page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));const before=await recovery();
    await page.getByRole('button',{name:'File',exact:true}).click();await page.getByRole('button',{name:'Export…',exact:true}).click();
    const exporter=page.getByRole('dialog',{name:'Export',exact:true});
    await exporter.getByLabel('Export format').selectOption(profile.extension);
    await exporter.getByLabel('Export start frame').fill(String(profile.start+1));await exporter.getByLabel('Export end frame').fill(String(profile.end));
    const dialog = exporter;
    await expect(dialog.getByLabel('Include project audio')).toBeChecked();
    if (profile.format === 'hevc') await dialog.getByLabel('MP4 codec').selectOption('hevc');
    const bitrate = dialog.getByLabel(opus ? 'Opus target bitrate' : 'AAC target bitrate', { exact: true });
    if (profile.audioBitrate) {
      await expect(bitrate).toHaveValue('128000');
      await bitrate.selectOption(String(profile.audioBitrate));
    }
    const channels = dialog.getByLabel('Audio channels', { exact: true });
    await expect(channels).toHaveValue('authored');
    if (channelChoice !== 'authored') await channels.selectOption(channelChoice);
    const output=path.join(root,`authored-audio.${profile.extension}`),frameCount=profile.end-profile.start;
    const choose=async(title:string,file:string)=>exec('powershell.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',path.resolve('tests/native/select-windows-audio-file.ps1'),'-OwnerProcess',String(owner),'-Title',title,'-FilePath',file],{timeout:20000});
    const start = dialog.getByRole('button', { name: /^Export .+ video…$/ });
    const encode = (destination = output) => Promise.all([
      choose(profile.title, destination),
      start.click(),
    ]);
    if (clipping) {
      const protect = dialog.getByLabel('Stop export if the mix clips', { exact: true });
      await protect.check();
      await encode();
      await expect(dialog.getByRole('alert')).toContainText(/\d+ channel samples would clip/);
      await expect(start).toBeEnabled();
      await expect(readFile(output)).rejects.toMatchObject({ code: 'ENOENT' });
      await expect(protect).toBeChecked();
      if (profile.audioBitrate) await expect(bitrate).toHaveValue(String(profile.audioBitrate));
      await protect.uncheck();
    }
    await encode();
    const target = profile.audioBitrate ? ` at target ${profile.audioBitrate / 1000} kbps` : '';
    const success = `Saved ${frameCount} frames as ${profile.label} with ${outputChannels === 1 ? 'mono' : 'stereo'} ${aac ? 'AAC' : opus ? 'Opus' : 'PCM'} audio${target}.`;
    const result = dialog.getByRole('status');
    if (clipping) {
      await expect(result).toContainText(success, { timeout: 60000 });
      await expect(result).toContainText(/\d+ channel samples clipped/);
    } else await expect(result).toHaveText(success, { timeout: 60000 });
    expect(await recovery()).toBe(before);expect((await loadProject(store)).project).toEqual(project);expect(await store.readAudio(audioPath)).toEqual(wav);
    const {stdout:metadata}=await exec(ffprobe!,['-v','error','-show_streams','-show_packets','-of','json',output]);
    const probe=JSON.parse(metadata);expect(probe.streams).toHaveLength(2);
    const audioStream = probe.streams.find((stream: { codec_type: string }) => stream.codec_type === 'audio');
    expect(audioStream).toMatchObject({ codec_name: aac ? 'aac' : opus ? 'opus' : profile.format === 'mpeg' ? 'pcm_dvd' : 'pcm_s16le',
      sample_rate: '48000', channels: outputChannels });
    expect(probe.streams.find((s:{codec_type:string})=>s.codec_type==='video')).toMatchObject({codec_name:profile.codec,width:16,height});
    const audioStart=Number(probe.packets.find((p:{codec_type:string})=>p.codec_type==='audio').pts_time);
    const videoPackets=probe.packets.filter((p:{codec_type:string})=>p.codec_type==='video');
    // MPEG-2 carries a decode clock on every packet, but can omit later PTS.
    // Verify that clock separately and compare the first actual PTS to audio.
    const times=videoPackets.map((p:{pts_time:string;dts_time:string})=>Number(profile.format==='mpeg'?p.dts_time:p.pts_time));
    const base=profile.format==='mpeg'?times[0]:0,tolerance=profile.format==='mpeg'?1/90000:profile.format==='matroska'||opus?.001:.000001;
    expect(Number.isFinite(base)).toBe(true);
    if (aac) {
      expect(audioStream).toMatchObject({ profile: 'LC', start_time: '0.000000', time_base: '1/48000' });
      expect(audioStart).toBeCloseTo(-1024 / 48000, 5);
    } else if (opus) {
      expect(audioStream).toMatchObject({ start_time: '0.000000', time_base: '1/1000' });
      expect(audioStart).toBeCloseTo(-.007, 3);
    } else if (profile.format === 'mpeg') expect(Math.abs(audioStart - Number(videoPackets[0].pts_time))).toBeLessThanOrEqual(tolerance);
    else expect(audioStart).toBe(0);
    expect(times).toHaveLength(frameCount);times.forEach((time:number,i:number)=>expect(Math.abs(time-base-i/fps)).toBeLessThanOrEqual(tolerance));
    const {stdout:pcm}=await exec(ffmpeg!,['-v','error','-i',output,'-map','0:a:0','-f','s16le','pipe:1'],{encoding:'buffer',maxBuffer:4*1024*1024});
    const first = Math.round(profile.start * 48000 / fps), last = Math.round(profile.end * 48000 / fps);
    const streamStart = Math.round(48000 / fps);
    const streamCutoff = Math.round(3 * 48000 / fps);
    if (aac) {
      expect(audioStream.duration_ts).toBe(last - first);
      expect(pcm.length).toBeGreaterThanOrEqual((last - first) * outputChannels * 2);
      expect(pcm.length).toBeLessThan((last - first + 1024) * outputChannels * 2);
    } else expect(pcm.length).toBe((last - first) * outputChannels * 2);
    let peak = 0, squaredError = 0, referenceEnergy = 0;
    const lossyStream = (aac || opus) && profile.stream;
    const openingStart = Math.max(0, streamStart - first);
    const openingError = [0, 0], openingEnergy = [0, 0];
    let silencePeak = 0, leadSilencePeak = 0;
    for(let i=0;i<last-first;i++)for(let channel=0;channel<outputChannels;channel++){
      let sum=0;
      for(const clip of project.audioClips){
        if(clip.muted||(project.audioClips.some(c=>c.solo)&&!clip.solo))continue;
        const elapsed=first+i-Math.round(clip.startFrame*48000/fps),span=clip.endSamples!-clip.offsetSamples;
        if(clip.startMode==='stream'&&first+i>=streamCutoff)continue;
        if(elapsed<0||(!clip.loopToEnd&&elapsed>=span*(clip.repeatCount??1)))continue;
        const age=elapsed%span,fadeIn=clip.fadeInSamples?Math.min(1,age/(clip.fadeInSamples-1)):1,fadeOut=clip.fadeOutSamples?Math.min(1,(span-1-age)/(clip.fadeOutSamples-1)):1;
        // Fixture-specific independent formula: the cue sweeps left to right
        // over its first 800 trimmed samples, then holds right until it loops.
        const balance=clip.balanceEnvelope?Math.min(1,-1+age/400):(clip.balance??0);
        const sourceSample = clip.offsetSamples + age;
        const left = source[0][sourceSample] / 32768 * (1 - Math.max(0, balance)) *
          (clip.leftVolumeEnvelope ? 1 - age / (span - 1) : 1);
        const right = source[mono ? 0 : 1][sourceSample] / 32768 * (1 + Math.min(0, balance)) *
          (clip.rightVolumeEnvelope ? .25 + .5 * age / (span - 1) : 1);
        const value = outputChannels === 1 ? (left + right) / 2 : channel === 0 ? left : right;
        sum += value * (clip.gain * project.audioMasterGain!) * fadeIn * fadeOut *
          (clip.volumeEnvelope ? Math.min(1, .25 + .75 * age / 800) : 1);
      }
      const quantized=Math.min(32767,Math.max(-32768,Math.round(Math.fround(Math.max(-1,Math.min(1,sum)))*32768)));
      // Signed integer PCM has one zero; JavaScript rounding can return -0.
      const expected=quantized===0?0:quantized;
      const actual = pcm.readInt16LE((i * outputChannels + channel) * 2);
      if (aac || opus) {
        squaredError += (actual - expected) ** 2;
        referenceEnergy += expected ** 2;
      } else expect(actual).toBe(expected);
      if (lossyStream && i >= openingStart && i < openingStart + 400) {
        openingError[channel] += (actual - expected) ** 2;
        openingEnergy[channel] += expected ** 2;
      }
      if (lossyStream && first + i < streamStart - 1024)
        leadSilencePeak = Math.max(leadSilencePeak, Math.abs(actual));
      if (lossyStream && first + i >= streamCutoff + 1024)
        silencePeak = Math.max(silencePeak, Math.abs(actual));
      peak = Math.max(peak, Math.abs(expected));
    }
    if (aac || opus) expect(Math.sqrt(squaredError / referenceEnergy)).toBeLessThan(.15);
    if (lossyStream) {
      // Check each channel where Stream becomes audible in the output and
      // measure silence away from the codec's overlap on either side.
      const openingRelativeError = openingError.map((error, channel) => Math.sqrt(error / openingEnergy[channel]));
      await writeFile(path.join(root, 'stream-timing.json'), JSON.stringify({
        first, last, streamStart, streamCutoff, openingRelativeError, silencePeak, leadSilencePeak,
      }, null, 2));
      expect(openingRelativeError[0]).toBeLessThan(.18);
      expect(openingRelativeError[1]).toBeLessThan(.18);
      expect(silencePeak).toBeLessThan(96);
      expect(leadSilencePeak).toBeLessThan(96);
    }
    expect(peak).toBeGreaterThan(1000);
    const {stdout:rgba}=await exec(ffmpeg!,['-v','error','-i',output,'-map','0:v:0','-pix_fmt','rgba','-f','rawvideo','pipe:1'],{encoding:'buffer',maxBuffer:4*1024*1024});
    expect(rgba.length).toBe(frameCount*16*height*4);
    for(let frame=0;frame<frameCount;frame++){
      const actual=[...rgba.subarray((frame*16*height+6*16+8)*4,(frame*16*height+6*16+8)*4+4)],expected=profile.start+frame<3?[255,0,0,255]:[0,0,255,255];
      if(lossy)actual.forEach((value,channel)=>expect(Math.abs(value-expected[channel])).toBeLessThanOrEqual(3));
      else expect(actual).toEqual(expected);
    }
    if (aac && profile.full && !profile.stream) {
      const smaller = path.join(root, 'authored-audio-96kbps.mp4');
      await bitrate.selectOption('96000');
      await encode(smaller);
      await expect(result).toContainText('AAC audio at target 96 kbps', { timeout: 60000 });
      const { stdout: smallerMetadata } = await exec(ffprobe!, [
        '-v', 'error', '-select_streams', 'a:0', '-show_streams', '-of', 'json', smaller,
      ]);
      const [smallerTrack] = JSON.parse(smallerMetadata).streams;
      expect(smallerTrack).toMatchObject({ codec_name: 'aac', channels: outputChannels,
        sample_rate: '48000', duration_ts: last - first, start_time: '0.000000' });
      expect(Number(smallerTrack.bit_rate)).toBeGreaterThan(0);
      expect(Number(smallerTrack.bit_rate)).toBeLessThan(Number(audioStream.bit_rate));
    } else if (opus && profile.full && !profile.stream) {
      const smaller = path.join(root, 'authored-audio-64kbps.webm');
      await bitrate.selectOption('64000');
      await encode(smaller);
      await expect(result).toContainText('Opus audio at target 64 kbps', { timeout: 60000 });
      const { stdout: smallerMetadata } = await exec(ffprobe!, [
        '-v', 'error', '-select_streams', 'a:0', '-show_streams', '-show_packets', '-of', 'json', smaller,
      ]);
      const lower = JSON.parse(smallerMetadata);
      expect(lower.streams[0]).toMatchObject({ codec_name: 'opus', channels: outputChannels,
        sample_rate: '48000', start_time: '0.000000' });
      const packetBytes = (packets: Array<{ size: string }>) => packets.reduce((total, packet) => total + Number(packet.size), 0);
      const originalPackets = probe.packets.filter((packet: { codec_type: string }) => packet.codec_type === 'audio');
      expect(lower.packets).toHaveLength(originalPackets.length);
      expect(packetBytes(lower.packets)).toBeLessThan(packetBytes(originalPackets));
      const decoded = await exec(ffmpeg!, ['-v','error','-i',smaller,'-map','0:a:0','-f','s16le','pipe:1'],
        { encoding: 'buffer', maxBuffer: 4 * 1024 * 1024 });
      expect(decoded.stdout.length).toBe((last - first) * outputChannels * 2);
    }
  }finally{await app?.close();}
});
