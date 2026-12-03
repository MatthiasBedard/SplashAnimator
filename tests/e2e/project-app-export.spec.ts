import { pcm16WavFixture } from '../wav-fixture';
import { selectedHighRateOpusFixture } from '../timeline-audio-repeats';
import { installMovieAudioClock, testMovieAuthoredStopFixture, testMovieEventFixture, testMovieStartFixture, verifyMovieAuthoredStop, verifyPublishedDynamicStart } from '../test-movie-audio';
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';
import { livePresentationFixture } from '../live-motion-presentation-fixture';
import { newLayer, setAudioClips, type SymbolDefinition } from '../../packages/document/src';
import { symbolInstance } from '../../packages/geometry/src/symbols';
import { openExportSettings } from './export-settings';
import { openWebExport, readWebDownload } from './web-export-files';
import { movieButtonSoundFixture, verifyPublishedButtonSounds } from '../button-sound';
import { graphicVideoAudioFixture, publishedMovieTimelineEventFixture, verifyPublishedMovieTimelineEvents, loopMovieClipFixture, sceneGraphicAudioFixture, verifyPublishedMovieLoop, verifyPublishedMovieOnePass, verifyGraphicSoundtrackWav, verifyPublishedGraphicSoundtrack, verifyPublishedMovieSoundtrack } from '../symbol-timeline-audio';

function entries(bytes: Buffer) {
  const files = new Map<string, Buffer>();
  let offset = 0;
  while (bytes.readUInt32LE(offset) === 0x04034b50) {
    expect(bytes.readUInt16LE(offset + 8)).toBe(0);
    const nameEnd = offset + 30 + bytes.readUInt16LE(offset + 26);
    const start = nameEnd + bytes.readUInt16LE(offset + 28);
    const end = start + bytes.readUInt32LE(offset + 18);
    const name = bytes.toString('utf8', offset + 30, nameEnd);
    expect(files.has(name)).toBe(false);
    files.set(name, bytes.subarray(start, end));
    offset = end;
  }
  expect(bytes.readUInt32LE(offset)).toBe(0x02014b50);
  return files;
}

for (const mode of ['scene-loop', 'local-loop', 'event-once'] as const)
for (const [target, platform] of [['windows', 'Windows'], ['android', 'Android'], ['ios', 'iOS']] as const)
  test(mode === 'event-once' ? `${platform} app kit plays single-pass Movie Clip audio and independent Event sounds`
    : `${platform} app kit loops Movie Clip audio with ${mode === 'local-loop' ? 'Movie Clip-local cues' : 'independent scene cues'}`, async ({ page, browser }, testInfo) => {
    const license = process.env.SPLASH_TEST_LICENSE;
    test.skip(!license, 'Requires a signed export fixture.');
    const onePass = mode === 'event-once', localCues = mode === 'local-loop';
    const { project, path, bytes, samples } = localCues
      ? publishedMovieTimelineEventFixture('Local Movie Cue Kit') : loopMovieClipFixture('Looping Movie Kit', true);
    await page.addInitScript(({ project, license }) => {
      localStorage.setItem('splash-license-v1', license!);
      localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
    }, { project, license });
    await page.goto('/');
    await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
    const recovery = () => page.evaluate(() => localStorage.getItem('splash-recovery-v1'));
    const before = await recovery();
    const settings = await openExportSettings(page);
    await settings.getByLabel('Export format').selectOption(target + '-app');
    await settings.getByLabel('Include app audio (WAV)', { exact: true }).check();
    const loop = settings.getByLabel('Loop Movie Clip audio in the app', { exact: true });
    await expect(loop).toBeVisible({ timeout: 4000 });
    if (onePass) {
      await expect(loop).not.toBeChecked();
      await settings.getByLabel('Play Event and Start sounds independently', { exact: true }).check();
      await expect(settings.getByLabel('Include app Movie Clip audio', { exact: true })).toBeChecked();
    } else await loop.check();
    await expect(settings.getByLabel('Stop export if the mix clips')).toHaveCount(0);
    const action = settings.getByRole('button', { name: `Export ${platform} app build kit…`, exact: true });
    await expect(action).toBeDisabled();
    await settings.getByLabel(`App WAV for ${path}`, { exact: true }).setInputFiles({
      name: 'beep.wav', mimeType: 'audio/wav', buffer: Buffer.from(bytes),
    });
    const download = page.waitForEvent('download');
    await action.click();
    const archive = await readFile((await (await download).path())!);
    expect(await recovery()).toBe(before);
    const files = entries(archive), root = target === 'android' ? 'src/main/assets/' : '';
    const html = files.get(root + 'index.html')!.toString();
    const script = target === 'ios' ? html : files.get(root + 'player.js')!.toString();
    const waves = [...script.matchAll(/data:audio\/wav;base64,([A-Za-z0-9+/=]+)/g)].map(match => Buffer.from(match[1], 'base64'));
    expect(waves.map(wav => wav.readUInt32LE(24))).toEqual(Array(localCues ? 7 : 3).fill(48000));
    expect(waves.map(wav => (wav.length - 44) / 2).sort((a, b) => a - b)).toEqual(
      localCues ? [4800, 4800, 4800, 9600, 9600, 9600, 28800] : onePass ? [4800, 7200, 9600] : [4800, 9600, 21600]);
    await Promise.all(waves.map((wave, index) => writeFile(testInfo.outputPath(`${onePass ? 'one-pass' : 'loop'}-${index}.wav`), wave)));
    if (target === 'windows') await writeFile(testInfo.outputPath(onePass ? 'one-pass-windows.zip' : 'loop-windows.zip'), archive);
    const csp = target === 'windows' ? JSON.parse(files.get('tauri.conf.json')!.toString()).app.security.csp
      : html.match(/http-equiv="Content-Security-Policy" content="([^"]+)/)![1];
    expect(csp).toContain("connect-src 'none'");
    const player = await browser.newPage(target === 'windows' ? {} : {
      hasTouch: true, isMobile: true, viewport: { width: 320, height: 600 },
    });
    try {
      await player.route('**/movie-loop-app/**', route => {
        const name = new URL(route.request().url()).pathname.split('/').at(-1)!;
        const body = files.get(root + name);
        return body ? route.fulfill({ body, contentType: name === 'index.html' ? 'text/html' : 'text/javascript',
          headers: { 'content-security-policy': csp } }) : route.abort();
      });
      await player.goto(new URL('/movie-loop-app/index.html', page.url()).href);
      if (onePass) {
        await verifyPublishedMovieOnePass(player, samples);
        await player.getByRole('button', { name: 'Replay animation', exact: true }).click();
        await expect(player.locator('canvas')).toHaveAttribute('data-audio', 'playing');
      } else if (localCues) await verifyPublishedMovieTimelineEvents(player);
      else await verifyPublishedMovieLoop(player, samples);
      if (target !== 'windows') {
        const stop = await player.getByRole('button', { name: onePass ? 'Stop Event sounds' : 'Stop animation', exact: true }).boundingBox();
        expect(stop?.height).toBeGreaterThanOrEqual(44);
        expect(stop!.y + stop!.height).toBeLessThanOrEqual(600);
      }
      await player.evaluate(() => window.dispatchEvent(new Event('splash-app-pause')));
      await expect(player.getByRole('button', { name: 'Play animation', exact: true })).toBeEnabled();
      await expect(player.getByRole('button', { name: onePass ? 'Stop Event sounds' : 'Stop animation', exact: true })).toBeDisabled();
      expect(await player.evaluate(() => Reflect.get(window, 'movieAudioClock').closed)).toBe(onePass ? 3 : 2);
    } finally { await player.close(); }
  });

for (const target of ['html', 'windows-app'] as const)
  test(`${target} export finds independent Event sounds authored only inside Movie Clips`, async ({ page, browser }, testInfo) => {
    const license = process.env.SPLASH_TEST_LICENSE;
    test.skip(!license, 'Requires a signed export fixture.');
    const { project, path, bytes } = publishedMovieTimelineEventFixture('Local Event single pass');
    const timeline = project.symbols![0].timeline!;
    delete timeline.audioClips![0].playbackFrames;
    project.layers[0].keys[0].shapes[0].symbolPlayback = { mode: 'movie', firstFrame: 0 };
    expect(project.audioClips ?? []).toHaveLength(0);
    await page.addInitScript(({ project, license }) => {
      localStorage.setItem('splash-license-v1', license!);
      localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
    }, { project, license });
    await page.goto('/');
    await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
    const settings = await openExportSettings(page);
    await settings.getByLabel('Export format').selectOption(target);
    const html = target === 'html';
    if (html) await settings.getByLabel('HTML audio format').selectOption('wav-events');
    else {
      await settings.getByLabel('Include app audio (WAV)', { exact: true }).check();
      await settings.getByLabel('Play Event and Start sounds independently', { exact: true }).check();
    }
    await settings.getByLabel(`${html ? '' : 'App '}WAV for ${path}`, { exact: true }).setInputFiles({
      name: 'beep.wav', mimeType: 'audio/wav', buffer: Buffer.from(bytes),
    });
    const action = settings.getByRole('button', { name: html ? 'Export HTML animation…' : 'Export Windows app build kit…', exact: true });
    const [download] = await Promise.all([page.waitForEvent('download'), action.click()]);
    const files = html ? await readWebDownload(download) : entries(await readFile((await download.path())!));
    const embedded = !html ? [...files.get('player.js')!.toString().matchAll(/data:audio\/wav;base64,([A-Za-z0-9+/=]+)/g)]
      .map(match => Buffer.from(match[1], 'base64')) : [];
    const waves = html ? [...files].filter(([name]) => name.startsWith('assets/audio/')).map(([, wav]) => wav) : embedded;
    expect(waves.map(wav => (wav.length - 44) / 2).sort((a, b) => a - b)).toEqual([4800, 7200, 9600]);
    await Promise.all(waves.map((wave, index) => writeFile(testInfo.outputPath(`movie-local-${index}.wav`), wave)));
    const player = await browser.newPage();
    try {
      await openWebExport(player, files);
      const clock = await installMovieAudioClock(player, 48000);
      const canvas = player.locator('canvas');
      const at = (seconds: number) => player.evaluate(value => { Reflect.get(window, 'movieAudioClock').time = value; }, seconds);
      await player.getByRole('button', { name: 'Play animation', exact: true }).click();
      await expect(canvas).toHaveAttribute('data-audio', 'playing');
      await at(.153);
      await expect(canvas).toHaveAttribute('data-frame', '2');
      await expect(canvas).toHaveAttribute('data-audio', 'tail');
      const { records } = await clock();
      expect(records.map(record => record.samples.length)).toEqual([7200, 9600]);
      expect(records[0].samples.every(sample => sample === 0)).toBe(true);
      await at(.21);
      await expect(player.getByRole('button', { name: 'Replay animation', exact: true })).toBeEnabled();
      expect(await clock()).toMatchObject({ closed: 1 });
    } finally { await player.close(); }
  });

for (const movie of [false, true])
for (const [target, platform] of [['windows', 'Windows'], ['android', 'Android'], ['ios', 'iOS']] as const)
  test(`${platform} build kit includes the synchronized ${movie ? 'Movie Clip' : 'graphic symbol'} soundtrack`, async ({ page, browser }, testInfo) => {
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
    await settings.getByLabel('Export format').selectOption(target + '-app');
    await settings.getByLabel('Include app audio (WAV)', { exact: true }).check();
    const action = settings.getByRole('button', { name: `Export ${platform} app build kit…`, exact: true });
    await expect(action).toBeDisabled();
    await settings.getByLabel(`App WAV for ${path}`, { exact: true }).setInputFiles({
      name: 'beep.wav', mimeType: 'audio/wav', buffer: Buffer.from(bytes),
    });
    const pending = page.waitForEvent('download');
    await action.click();
    const archive = await readFile((await (await pending).path())!);
    const files = entries(archive), root = target === 'android' ? 'src/main/assets/' : '';
    const html = files.get(root + 'index.html')!.toString();
    const wav = Buffer.from(html.match(/data:audio\/wav;base64,([A-Za-z0-9+/=]+)/)![1], 'base64');
    verifyGraphicSoundtrackWav(wav, mix);
    await writeFile(testInfo.outputPath(movie ? 'movie-app.wav' : 'graphic-app.wav'), wav);
    if (movie && target === 'windows') await writeFile(testInfo.outputPath('movie-windows.zip'), archive);
    const csp = target === 'windows' ? JSON.parse(files.get('tauri.conf.json')!.toString()).app.security.csp
      : html.match(/http-equiv="Content-Security-Policy" content="([^"]+)/)![1];
    const player = await browser.newPage();
    try {
      await player.route('**/graphic-app/**', route => {
        const name = new URL(route.request().url()).pathname.split('/').at(-1)!;
        const body = files.get(root + name);
        return body ? route.fulfill({ body, contentType: name === 'index.html' ? 'text/html' : 'text/javascript',
          headers: { 'content-security-policy': csp } }) : route.abort();
      });
      await player.goto(new URL('/graphic-app/index.html', page.url()).href);
      if (movie) {
        await verifyPublishedMovieSoundtrack(player);
        if (target !== 'windows') {
          await player.evaluate(() => {
            Object.defineProperty(document, 'hidden', { configurable: true, value: true });
            document.dispatchEvent(new Event('visibilitychange'));
          });
          await expect(player.locator('canvas')).toHaveAttribute('data-audio', 'paused');
          await player.evaluate(() => Reflect.deleteProperty(document, 'hidden'));
          await player.getByRole('button', { name: 'Play animation', exact: true }).click();
          await expect(player.getByRole('button', { name: 'Replay animation', exact: true })).toBeEnabled();
        }
      } else await verifyPublishedGraphicSoundtrack(player);
    } finally { await player.close(); }
  });

for (const [target, platform] of [['windows', 'Windows'], ['android', 'Android'], ['ios', 'iOS']] as const)
  test(`${platform} build kit embeds and plays independent button sounds`, async ({ page, browser }, testInfo) => {
    const license = process.env.SPLASH_TEST_LICENSE;
    const { project, path } = movieButtonSoundFixture();
    const frames = 16000;
    const left = [0, 4096, -8192, 8192, 0, ...new Array<number>(frames - 5).fill(2400)];
    const right = [0, -2048, 8192, -4096, 0, ...new Array<number>(frames - 5).fill(-1200)];
    Object.assign(project.assets[0].audio!, { frames, channels: 2 });
    const source = Buffer.from(pcm16WavFixture([left, right]));
    await page.addInitScript(({ project, license }) => {
      if (window !== window.top) return;
      if (license) localStorage.setItem('splash-license-v1', license);
      localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
    }, { project, license });
    await page.goto('/');
    await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
    const settings = await openExportSettings(page);
    await settings.getByLabel('Export format').selectOption(`${target}-app`);
    await expect(settings.getByLabel('Include app button sounds', { exact: true })).toBeChecked({ timeout: 4500 });
    test.skip(!license, 'Requires a signed export fixture.');
    const publish = settings.getByRole('button', { name: `Export ${platform} app build kit…`, exact: true });
    await expect(publish).toBeDisabled();
    await settings.getByLabel(`App WAV for ${path}`, { exact: true }).setInputFiles({ name: 'beep.wav', mimeType: 'audio/wav', buffer: source });
    const pending = page.waitForEvent('download');
    await publish.click();
    const archive = await readFile((await (await pending).path())!);
    const files = entries(archive), root = target === 'android' ? 'src/main/assets/' : '';
    const html = files.get(root + 'index.html')!.toString();
    const script = target === 'ios' ? html : files.get(root + 'player.js')!.toString();
    const wave = [...script.matchAll(/data:audio\/wav;base64,([A-Za-z0-9+/=]+)/g)].map(match => Buffer.from(match[1], 'base64'));
    expect(wave).toEqual([source]);
    await writeFile(testInfo.outputPath('app-button.wav'), wave[0]);
    if (target === 'windows') await writeFile(testInfo.outputPath('button-windows.zip'), archive);
    const csp = target === 'windows' ? JSON.parse(files.get('tauri.conf.json')!.toString()).app.security.csp
      : html.match(/http-equiv="Content-Security-Policy" content="([^"]+)/)![1];
    expect(csp).toContain("connect-src 'none'");
    const player = await browser.newPage(target !== 'windows' ? { viewport: { width: 320, height: 600 }, isMobile: true, hasTouch: true } : {});
    try {
      await player.route('**/button-app/**', route => {
        const name = new URL(route.request().url()).pathname.split('/').at(-1)!;
        const body = files.get(root + name);
        return body ? route.fulfill({ body, contentType: name === 'index.html' ? 'text/html' : 'text/javascript',
          headers: { 'content-security-policy': csp } }) : route.abort();
      });
      await player.goto(new URL('/button-app/index.html', page.url()).href);
      await verifyPublishedButtonSounds(player, project, { frames, shutdownEvent: 'splash-app-pause' });
    } finally { await player.close(); }
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project)).toEqual(project);
  });

test('exports a standalone Windows kit with script-free sparse and nested playback', async ({ page, context }) => {
  const license = process.env.SPLASH_TEST_LICENSE;
  test.skip(!license, 'Run with the isolated licensing fixture.');
  const project = livePresentationFixture('button');
  project.name = 'Stage / Snow & Co';
  project.frameScripts = [{ frame: 0, source: 'globalThis.privateProjectAppScript = true;' }];
  await page.addInitScript(({ project, license }) => {
    if (location.pathname !== '/') return;
    localStorage.setItem('splash-license-v1', license!);
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
  }, { project, license });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  const launch = page.getByRole('button', { name: 'Open editor', exact: true });
  const recover = page.getByRole('button', { name: 'Recover changes', exact: true });
  await expect(launch.or(recover)).toBeVisible();
  if (await launch.isVisible()) await launch.click();
  await recover.click();
  const recovery = await page.evaluate(() => localStorage.getItem('splash-recovery-v1'));
  const settings = await openExportSettings(page);
  await settings.getByLabel('Export format', { exact: true }).selectOption('windows-app');
  await expect(settings.getByLabel('Export start frame', { exact: true })).toHaveCount(0);
  const pending = page.waitForEvent('download');
  await settings.getByRole('button', { name: 'Export Windows app build kit…', exact: true }).click();
  const download = await pending;
  expect(download.suggestedFilename()).toBe('Stage-Snow-Co-windows-app.zip');
  const bytes = await readFile((await download.path())!);
  const files = entries(bytes);
  expect([...files.keys()].sort()).toEqual([
    'BUILD.txt', 'Cargo.lock', 'Cargo.toml', 'build.rs', 'icon.ico', 'icon.png',
    'index.html', 'main.rs', 'player.js', 'tauri.conf.json',
  ]);
  const config = JSON.parse(files.get('tauri.conf.json')!.toString());
  expect(config.productName).toBe('Stage Snow & Co');
  expect(config.identifier).toMatch(/^com\.splashanimator\.project-[0-9a-f]{32}$/);
  expect(config.app.windows[0].title).toBe(project.name);
  expect(config.app.withGlobalTauri).toBe(false);
  expect(config.app.security.capabilities).toEqual([]);
  expect(config.bundle.icon).toEqual(['icon.ico', 'icon.png']);
  expect(files.get('icon.ico')!.subarray(0, 4).toString('hex')).toBe('00000100');
  expect(files.get('icon.png')!.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  expect(files.get('BUILD.txt')!.toString()).toContain('cargo build --release --locked');
  expect(files.get('index.html')!.toString()).toContain('<script src="./player.js"></script>');
  expect(files.get('player.js')!.toString()).not.toContain('privateProjectAppScript');
  expect(await page.evaluate(() => localStorage.getItem('splash-recovery-v1'))).toBe(recovery);
  if (process.env.SPLASH_PROJECT_APP_TEST_ZIP) await writeFile(process.env.SPLASH_PROJECT_APP_TEST_ZIP, bytes);

  const player = await context.newPage();
  const errors: string[] = [];
  player.on('pageerror', error => errors.push(error.message));
  try {
    await player.addInitScript(() => {
      const frames: FrameRequestCallback[] = [];
      window.requestAnimationFrame = callback => frames.push(callback);
      Reflect.set(window, 'projectAppFrames', frames);
    });
    await player.route('**/project-app/**', route => {
      const filename = new URL(route.request().url()).pathname.split('/').at(-1)!;
      const body = files.get(filename);
      if (!body || !['index.html', 'player.js'].includes(filename)) return route.abort();
      return route.fulfill({
        body, contentType: filename === 'index.html' ? 'text/html' : 'text/javascript',
        headers: { 'content-security-policy': config.app.security.csp },
      });
    });
    await player.goto('/project-app/index.html');
    await player.waitForFunction(() => Reflect.get(window, 'projectAppFrames').length > 0);
    const actual = await player.evaluate(() => {
      const frames = Reflect.get(window, 'projectAppFrames') as FrameRequestCallback[];
      const ctx = document.querySelector('canvas')!.getContext('2d')!;
      const pixel = (x: number, y: number) => Array.from(ctx.getImageData(x, y, 1, 1).data);
      return [0, 1, 2, 3].map(frame => {
        for (const callback of frames.splice(0)) callback(frame === 0 ? 0 : (frame + 0.01) * 1000 / 24);
        return [pixel(frame * 20 + 8, 10), pixel([4, 45, 65, 125][frame], 45)];
      });
    });
    for (const [frame, [root, nested]] of actual.entries()) {
      expect(root).toEqual([255, 0, 0, 255]);
      expect(nested).toEqual(frame === 0 ? [255, 255, 255, 255] : [0, 0, 255, 255]);
    }
    expect(errors).toEqual([]);
  } finally {
    await player.close();
  }
});

test('exports an Android Studio kit with touch playback in portrait and landscape', async ({ page, browser }) => {
  const license = process.env.SPLASH_TEST_LICENSE;
  test.skip(!license, 'Run with the isolated licensing fixture.');
  const project = livePresentationFixture('button');
  project.name = 'Touch & "draw" <demo>';
  const button: SymbolDefinition = {
    id: 'touch-button', name: 'Touch button', width: 20, height: 20,
    shapes: [{ ...project.layers[0].keys[0].shapes[0], id: 'green', fill: '#008000' }],
    buttonStates: { up: 0, over: 0, down: 0, hit: 0 },
  };
  project.symbols!.push(button);
  project.layers.unshift({
    ...newLayer('Touch target'),
    keys: [{ frame: 0, shapes: [symbolInstance(button, 120, 5)] }],
  });
  await page.addInitScript(({ project, license }) => {
    localStorage.setItem('splash-license-v1', license!);
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
  }, { project, license });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  const launch = page.getByRole('button', { name: 'Open editor', exact: true });
  const recover = page.getByRole('button', { name: 'Recover changes', exact: true });
  await expect(launch.or(recover)).toBeVisible();
  if (await launch.isVisible()) await launch.click();
  await recover.click();
  const recovery = await page.evaluate(() => localStorage.getItem('splash-recovery-v1'));
  const settings = await openExportSettings(page);
  await settings.getByLabel('Export format', { exact: true }).selectOption('android-app');
  await expect(settings.getByLabel('Export start frame', { exact: true })).toHaveCount(0);
  const pending = page.waitForEvent('download');
  await settings.getByRole('button', { name: 'Export Android app build kit…', exact: true }).click();
  const download = await pending;
  expect(download.suggestedFilename()).toBe('Touch-draw-demo-android-app.zip');
  const bytes = await readFile((await download.path())!);
  const files = entries(bytes);
  expect([...files.keys()].sort()).toEqual([
    'BUILD.txt', 'build.gradle', 'project-app.properties', 'settings.gradle',
    'src/main/AndroidManifest.xml', 'src/main/assets/index.html', 'src/main/assets/player.js',
    'src/main/java/com/splashanimator/player/PlayerActivity.java',
    'src/main/res/drawable-nodpi/app_icon.png', 'src/main/res/values/strings.xml',
  ]);
  expect(files.get('project-app.properties')!.toString())
    .toMatch(/^applicationId=com\.splashanimator\.project\.p[0-9a-f]{32}\n$/);
  expect(files.get('src/main/res/values/strings.xml')!.toString())
    .toContain(String.raw`"Touch &amp; \"draw\" &lt;demo&gt;"`);
  expect(files.get('src/main/res/drawable-nodpi/app_icon.png')!.subarray(0, 8).toString('hex'))
    .toBe('89504e470d0a1a0a');
  expect(files.get('BUILD.txt')!.toString()).toContain('gradle assembleDebug');
  expect(files.get('settings.gradle')!.toString())
    .toMatch(/dependencyResolutionManagement\s*\{\s*repositories\s*\{\s*google\(\)/);
  expect(files.get('src/main/AndroidManifest.xml')!.toString()).not.toContain('<uses-permission');
  expect(files.get('src/main/assets/player.js')!.toString()).not.toContain('Live read-only preview must remain script-free');
  expect(await page.evaluate(() => localStorage.getItem('splash-recovery-v1'))).toBe(recovery);
  if (process.env.SPLASH_ANDROID_APP_TEST_ZIP) await writeFile(process.env.SPLASH_ANDROID_APP_TEST_ZIP, bytes);

  const mobile = await browser.newContext({ isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 } });
  try {
    const player = await mobile.newPage();
    const errors: string[] = [];
    player.on('pageerror', error => errors.push(error.message));
    await player.addInitScript(() => {
      const frames: FrameRequestCallback[] = [];
      window.requestAnimationFrame = callback => frames.push(callback);
      Reflect.set(window, 'projectAppFrames', frames);
    });
    await player.route('https://appassets.androidplatform.net/**', route => {
      const filename = new URL(route.request().url()).pathname.slice(1);
      if (filename !== 'index.html' && filename !== 'player.js') return route.abort();
      return route.fulfill({
        body: files.get('src/main/assets/' + filename)!,
        contentType: filename === 'index.html' ? 'text/html' : 'text/javascript',
      });
    });
    await player.goto('https://appassets.androidplatform.net/index.html');
    await player.waitForFunction(() => Reflect.get(window, 'projectAppFrames').length > 0);
    const pixels = await player.evaluate(() => {
      const frames = Reflect.get(window, 'projectAppFrames') as FrameRequestCallback[];
      const ctx = document.querySelector('canvas')!.getContext('2d')!;
      for (const ms of [0, 42]) for (const draw of frames.splice(0)) draw(ms);
      return [[28, 10], [45, 45], [130, 15]].map(([x, y]) => Array.from(ctx.getImageData(x, y, 1, 1).data));
    });
    expect(pixels).toEqual([[255, 0, 0, 255], [0, 0, 255, 255], [0, 128, 0, 255]]);
    const canvas = player.locator('canvas');
    for (const [width, height] of [[390, 844], [844, 390]]) {
      await player.setViewportSize({ width, height });
      const box = (await canvas.boundingBox())!;
      expect(box.width).toBeCloseTo(Math.min(width, height * 2), 0);
      expect(box.height).toBeCloseTo(box.width / 2, 0);
      await player.touchscreen.tap(box.x + box.width * 130 / 160, box.y + box.height * 15 / 80);
    }
    await expect(canvas).toHaveAttribute('data-activations', '2');
    expect(errors).toEqual([]);
  } finally {
    await mobile.close();
  }
});

test('exports an iPhone and iPad Xcode kit with local touch playback', async ({ page, browser }, testInfo) => {
  const license = process.env.SPLASH_TEST_LICENSE;
  test.skip(!license, 'Run with the isolated licensing fixture.');
  const project = livePresentationFixture('button');
  project.name = 'Studio & <雪> $(OPTION)';
  project.frameScripts = [{ frame: 0, source: 'throw Error("privateIOSAuthoringScript");' }];
  const button: SymbolDefinition = {
    id: 'ios-touch-button', name: 'Touch button', width: 20, height: 20,
    shapes: [{ ...project.layers[0].keys[0].shapes[0], id: 'green', fill: '#008000' }],
    buttonStates: { up: 0, over: 0, down: 0, hit: 0 },
  };
  project.symbols!.push(button);
  project.layers.unshift({ ...newLayer('Touch target'), keys: [{ frame: 0, shapes: [symbolInstance(button, 120, 5)] }] });
  await page.addInitScript(({ project, license }) => {
    localStorage.setItem('splash-license-v1', license!);
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
  }, { project, license });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  const launch = page.getByRole('button', { name: 'Open editor', exact: true });
  const recover = page.getByRole('button', { name: 'Recover changes', exact: true });
  await expect(launch.or(recover)).toBeVisible();
  if (await launch.isVisible()) await launch.click();
  await recover.click();
  const recovery = await page.evaluate(() => localStorage.getItem('splash-recovery-v1'));
  const settings = await openExportSettings(page);
  await settings.getByLabel('Export format', { exact: true }).selectOption('ios-app');
  await expect(settings.getByLabel('Export start frame', { exact: true })).toHaveCount(0);
  const save = settings.getByRole('button', { name: 'Export iOS app build kit…', exact: true });
  await page.evaluate(() => {
    const encode = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function (callback, ...options) {
      if (this.width !== 1024 || this.height !== 1024) return encode.call(this, callback, ...options);
      HTMLCanvasElement.prototype.toBlob = encode;
      setTimeout(() => callback(null), 0);
    };
  });
  let downloads = 0;
  page.on('download', () => downloads++);
  await save.click();
  await expect(page.getByText('Error: Could not encode the iOS app icon.', { exact: true })).toBeVisible();
  expect(downloads).toBe(0);
  const [download] = await Promise.all([
    page.waitForEvent('download'), save.click(),
  ]);
  expect(download.suggestedFilename()).toBe('Studio-OPTION-ios-app.zip');
  const bytes = await readFile((await download.path())!);
  const files = entries(bytes);
  const icon = 'Assets.xcassets/AppIcon.appiconset/';
  expect([...files.keys()].sort()).toEqual([
    icon + 'AppIcon.png', icon + 'Contents.json', 'Assets.xcassets/Contents.json',
    'BUILD.txt', 'Info.plist', 'SplashPlayer.swift', 'SplashPlayer.xcodeproj/project.pbxproj', 'index.html',
  ]);
  const pbx = files.get('SplashPlayer.xcodeproj/project.pbxproj')!.toString();
  const defined = [...pbx.matchAll(/^\s*([A-F0-9]{24}) = \{/gm)].map(match => match[1]);
  expect([...new Set(pbx.match(/[A-F0-9]{24}(?![a-f0-9])/g))].sort()).toEqual(defined.sort());
  expect(pbx.match(/PRODUCT_BUNDLE_IDENTIFIER = com\.splashanimator\.project\.p[0-9a-f]{32};/g)).toHaveLength(2);
  expect(pbx).toContain('TARGETED_DEVICE_FAMILY = "1,2";');
  expect(files.get('Info.plist')!.toString()).toContain('Studio &amp; &lt;雪&gt; ＄(OPTION)');
  expect(files.get('SplashPlayer.swift')!.toString()).toContain('loadFileURL(animation, allowingReadAccessTo: animation)');
  expect(files.get('BUILD.txt')!.toString()).toContain('CODE_SIGNING_ALLOWED=NO');
  const png = files.get(icon + 'AppIcon.png')!;
  expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  expect([png.readUInt32BE(16), png.readUInt32BE(20), png[25]]).toEqual([1024, 1024, 2]);
  const html = files.get('index.html')!;
  expect(html.toString()).toContain("connect-src 'none'");
  expect(html.toString()).not.toMatch(/<script src=|privateIOSAuthoringScript/);
  expect(await page.evaluate(() => localStorage.getItem('splash-recovery-v1'))).toBe(recovery);
  await writeFile(testInfo.outputPath('ios-app.zip'), bytes);
  const output = testInfo.outputPath('index.html');
  await writeFile(output, html);
  const mobile = await browser.newContext({ offline: true, isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 } });
  try {
    const player = await mobile.newPage();
    const errors: string[] = [], requests: string[] = [];
    player.on('pageerror', error => errors.push(error.message));
    player.on('request', request => { if (/^https?:/.test(request.url())) requests.push(request.url()); });
    await player.addInitScript(() => {
      const frames: FrameRequestCallback[] = [];
      window.requestAnimationFrame = callback => frames.push(callback);
      Reflect.set(window, 'projectAppFrames', frames);
    });
    await player.goto(pathToFileURL(output).href);
    await player.waitForFunction(() => Reflect.get(window, 'projectAppFrames').length > 0);
    const canvas = player.locator('canvas');
    const pixels = await canvas.evaluate((node: HTMLCanvasElement) => {
      const frames = Reflect.get(window, 'projectAppFrames') as FrameRequestCallback[];
      for (const ms of [0, 42]) for (const draw of frames.splice(0)) draw(ms);
      const ctx = node.getContext('2d')!;
      return [[28, 10], [45, 45], [130, 15]].map(([x, y]) => Array.from(ctx.getImageData(x, y, 1, 1).data));
    });
    expect(pixels).toEqual([[255, 0, 0, 255], [0, 0, 255, 255], [0, 128, 0, 255]]);
    for (const [width, height] of [[390, 844], [844, 390]]) {
      await player.setViewportSize({ width, height });
      const box = (await canvas.boundingBox())!;
      expect(box.width).toBeCloseTo(Math.min(width, height * 2), 0);
      expect(box.height).toBeCloseTo(box.width / 2, 0);
      await player.touchscreen.tap(box.x + box.width * 130 / 160, box.y + box.height * 15 / 80);
    }
    await expect(canvas).toHaveAttribute('data-activations', '2');
    expect(errors).toEqual([]);
    expect(requests).toEqual([]);
  } finally { await mobile.close(); }
});

for(const target of ['windows','android','ios'] as const)test(`${target} app kit includes decoded authored audio and user-gesture playback under its CSP`,async({page,browser})=>{
  const license=process.env.SPLASH_TEST_LICENSE;test.skip(!license,'Requires the isolated licensing fixture.');
  const animatedPan=target==='ios', inputChannels=animatedPan?1:2;
  const project=livePresentationFixture('button');Object.assign(project,{schemaVersion:animatedPan?71:67,fps:10,duration:12});
  const source=(animatedPan?[443]:[443,733]).map(hz=>Array.from({length:12000},(_,i)=>Math.round(12000*Math.sin(i*2*Math.PI*hz/48000))));
  const wav=pcm16WavFixture(source,48000),path='assets/audio/tone.wav';
  project.assets=[{id:'tone',path,audio:{name:'Tone',format:'pcm16-wav',sampleRate:48000,channels:inputChannels,frames:12000}}];
  project.audioClips=[{id:'cue',assetId:'tone',layerId:project.layers[0].id,startFrame:2,offsetSamples:4800,endSamples:9600,gain:.5,repeatCount:3,balance:-.5,fadeInSamples:100,volumeEnvelope:[{sample:0,gain:.25},{sample:2400,gain:1}]},{id:'overlap',assetId:'tone',startFrame:4,offsetSamples:0,endSamples:2400,gain:.25,repeatCount:2,balance:.5},{id:'mute',assetId:'tone',startFrame:0,offsetSamples:0,gain:16,muted:true}];
  if (animatedPan) {
    project.audioClips.forEach(clip => delete clip.balance);
    project.audioClips[0].balanceEnvelope = [{ sample: 0, balance: -1 }, { sample: 2400, balance: 1 }];
  }
  project.frameScripts=[{frame:0,source:'globalThis.forbiddenAppAudioScript=true;'}];
  await page.addInitScript(({project,license})=>{if(location.pathname!=='/')return;localStorage.setItem('splash-license-v1',license!);localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:null,manifest:null}));
    const post=Worker.prototype.postMessage;Reflect.set(window,'holdAppAudioWorker',true);
    Worker.prototype.postMessage=function(message:unknown,options?:StructuredSerializeOptions|Transferable[]){if(Reflect.get(window,'holdAppAudioWorker'))return;Reflect.apply(post,this,[message,options]);};
  },{project,license});
  await page.goto('/',{waitUntil:'domcontentloaded'});const launch=page.getByRole('button',{name:'Open editor',exact:true}),recover=page.getByRole('button',{name:'Recover changes',exact:true});await expect(launch.or(recover)).toBeVisible();if(await launch.isVisible())await launch.click();await recover.click();
  const before=await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'));
  const settings=await openExportSettings(page);await settings.getByLabel('Export format',{exact:true}).selectOption(target+'-app');
  await settings.getByLabel('Include app audio (WAV)',{exact:true}).check();
  await settings.getByLabel('Stop export if the mix clips', { exact: true }).check();
  const save=settings.getByRole('button',{name:target==='windows'?'Export Windows app build kit…':target==='android'?'Export Android app build kit…':'Export iOS app build kit…',exact:true});await expect(save).toBeDisabled();
  await settings.getByLabel(`App WAV for ${path}`,{exact:true}).setInputFiles({name:'tone.wav',mimeType:'audio/wav',buffer:Buffer.from(wav)});
  const downloads:string[]=[];page.on('download',download=>downloads.push(download.suggestedFilename()));
  await save.click();await settings.getByRole('button',{name:'Cancel app export',exact:true}).click();await expect(save).toBeEnabled();expect(downloads).toEqual([]);expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);
  await page.evaluate(()=>Reflect.set(window,'holdAppAudioWorker',false));
  const pending=page.waitForEvent('download');await save.click();const download=await pending,bytes=await readFile((await download.path())!),files=entries(bytes);
  if(target==='windows'&&process.env.SPLASH_AUDIO_APP_TEST_ZIP)await writeFile(process.env.SPLASH_AUDIO_APP_TEST_ZIP,bytes);
  const assetRoot=target==='android'?'src/main/assets/':'';
  expect(files.get(assetRoot+'index.html')!.toString()).toContain('data:audio/wav;base64,');expect(files.get(assetRoot+(target==='ios'?'index.html':'player.js'))!.toString()).not.toContain('forbiddenAppAudioScript');
  const config=target==='windows'?JSON.parse(files.get('tauri.conf.json')!.toString()):{app:{security:{csp:files.get(assetRoot+'index.html')!.toString().match(/http-equiv="Content-Security-Policy" content="([^"]+)/)![1]}}};expect(config.app.security.csp).toContain('media-src data:');expect(config.app.security.csp).toContain("connect-src 'none'");
  expect(await page.evaluate(()=>localStorage.getItem('splash-recovery-v1'))).toBe(before);
  const playback=await browser.newContext({hasTouch:target!=='windows',isMobile:target!=='windows',viewport:target!=='windows'?{width:390,height:844}:{width:960,height:640}});
  const player=await playback.newPage();const errors:string[]=[];player.on('pageerror',error=>errors.push(error.message));
  try{
    await player.route('**/audio-app/**',route=>{const name=new URL(route.request().url()).pathname.split('/').at(-1)!,body=files.get(assetRoot+name);return body?route.fulfill({body,contentType:name==='index.html'?'text/html':'text/javascript',headers:{'content-security-policy':config.app.security.csp}}):route.abort();});
    await player.goto('/audio-app/index.html');const play=player.getByRole('button',{name:'Play animation',exact:true});await expect(play).toBeEnabled();
    const result=await player.locator('audio').evaluate(async(media:HTMLAudioElement,{source,clips})=>{
      const bytes=Uint8Array.from(atob(media.src.split(',')[1]),c=>c.charCodeAt(0));const context=new OfflineAudioContext(2,1,48000),buffer=await context.decodeAudioData(bytes.buffer);let error=0,peak=0;
      for(let c=0;c<2;c++)for(let i=0;i<buffer.length;i++){
        let expected=0;for(const clip of clips){if(clip.muted)continue;const elapsed=i-clip.startFrame*4800,span=clip.endSamples!-clip.offsetSamples;if(elapsed<0||elapsed>=span*(clip.repeatCount??1))continue;const age=elapsed%span,balance=clip.balanceEnvelope?Math.min(1,-1+2*age/2400):clip.balance??0,level=c===0?1-Math.max(0,balance):1+Math.min(0,balance);expected+=source[source.length===1?0:c][clip.offsetSamples+age]/32768*clip.gain*level*(clip.fadeInSamples?Math.min(1,age/99):1)*(clip.volumeEnvelope?Math.min(1,.25+.75*age/2400):1);}
        error=Math.max(error,Math.abs(buffer.getChannelData(c)[i]-expected));peak=Math.max(peak,Math.abs(expected));
      }return {frames:buffer.length,channels:buffer.numberOfChannels,error,peak,paused:media.paused};
    },{source,clips:project.audioClips});
    expect(result).toMatchObject({frames:57600,channels:2,paused:true});expect(result.error).toBeLessThan(.00004);expect(result.peak).toBeGreaterThan(.1);
    // A host pause can interrupt the native play promise before playback starts.
    // Use the real browser rejection, then verify the user can retry.
    await player.evaluate(()=>{
      const audio=document.querySelector('audio')!,start=audio.play;
      audio.play=function(){
        audio.play=start;
        audio.load();
        const pending=start.call(audio);audio.pause();
        return pending.catch(error=>{audio.dataset.interrupted=error.name;throw error;});
      };
    });
    await play.click();
    await expect(player.locator('audio')).toHaveAttribute('data-interrupted','AbortError');
    await expect(play).toBeEnabled();
    await expect(player.locator('canvas')).toHaveAttribute('data-audio','paused');
    await play.click();await expect(player.locator('canvas')).toHaveAttribute('data-frame',/^[2-8]$/);await player.getByRole('button',{name:'Pause animation',exact:true}).click();await expect(player.locator('canvas')).toHaveAttribute('data-audio','paused');
    const timing=await player.evaluate(()=>({frame:Number(document.querySelector('canvas')!.dataset.frame),time:document.querySelector('audio')!.currentTime}));expect(Math.abs(timing.frame-Math.floor(timing.time*10))).toBeLessThanOrEqual(1);expect(errors).toEqual([]);
    if(target!=='windows'){
      if(target==='ios'){const swift=files.get('SplashPlayer.swift')!.toString();expect(swift).toContain('mediaTypesRequiringUserActionForPlayback = .all');expect(swift).toContain('scenePhase != .active');expect(swift).toContain('pauseAllMediaPlayback(completionHandler: nil)');expect(swift).toContain('dismantleUIView');}
      else {const activity=files.get('src/main/java/com/splashanimator/player/PlayerActivity.java')!.toString();expect(activity).toContain('setMediaPlaybackRequiresUserGesture(true)');expect(activity).toContain("document.querySelectorAll('audio').forEach(a => a.pause())");}
      for(const viewport of [{width:390,height:844},{width:844,height:390}]){
        await player.setViewportSize(viewport);const button=await play.boundingBox(),canvas=await player.locator('canvas').boundingBox();expect(button).not.toBeNull();expect(canvas).not.toBeNull();expect(button!.height).toBeGreaterThanOrEqual(44);expect(button!.y+button!.height).toBeLessThanOrEqual(viewport.height);expect(canvas!.y+canvas!.height).toBeLessThanOrEqual(button!.y);
        await play.tap();await expect(player.locator('canvas')).toHaveAttribute('data-audio','playing');await player.getByRole('button',{name:'Pause animation',exact:true}).tap();
      }
      await play.tap();await player.evaluate(()=>{Object.defineProperty(document,'hidden',{get:()=>true,configurable:true});document.dispatchEvent(new Event('visibilitychange'));});await expect(player.locator('canvas')).toHaveAttribute('data-audio','paused');
      await player.evaluate(()=>{Object.defineProperty(document,'hidden',{get:()=>false,configurable:true});document.dispatchEvent(new Event('visibilitychange'));});expect(await player.locator('audio').evaluate((audio:HTMLAudioElement)=>audio.paused)).toBe(true);
    }
    await player.evaluate(()=>{document.querySelector('audio')!.src='data:audio/wav;base64,AAAA';});
    await expect(player.getByRole('button',{name:'Audio unavailable',exact:true})).toBeDisabled();
    await expect(player.locator('canvas')).toHaveAttribute('data-audio','error');
  }finally{await playback.close();}
});

for (const target of ['html', 'windows'] as const)
  test(`${target} independent playback applies authored Stop at the resumed playhead`, async ({ page, browser }, testInfo) => {
    const license = process.env.SPLASH_TEST_LICENSE;
    test.skip(!license, 'Run with the isolated licensing fixture.');
    const { project, bytes } = testMovieAuthoredStopFixture(undefined, 48000);
    await page.addInitScript(({ project, license }) => {
      if (window !== window.top) return;
      localStorage.setItem('splash-license-v1', license!);
      localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
    }, { project, license });
    await page.goto('/');
    const launch = page.getByRole('button', { name: 'Open editor', exact: true });
    const recover = page.getByRole('button', { name: 'Recover changes', exact: true });
    await expect(launch.or(recover).first()).toBeVisible();
    if (await launch.isVisible()) await launch.click();
    await recover.click();
    const recovery = () => page.evaluate(() => localStorage.getItem('splash-recovery-v1'));
    const before = await recovery();
    const settings = await openExportSettings(page);
    await settings.getByLabel('Export format').selectOption(target === 'html' ? 'html' : 'windows-app');
    if (target === 'html') await settings.getByLabel('HTML audio format').selectOption('wav-events');
    else {
      await settings.getByLabel('Include app audio (WAV)').check();
      await settings.getByLabel('Play Event and Start sounds independently').check();
    }
    const input = (target === 'html' ? '' : 'App ') + 'WAV for assets/audio/tone.wav';
    await settings.getByLabel(input, { exact: true }).setInputFiles({ name: 'tone.wav', mimeType: 'audio/wav', buffer: Buffer.from(bytes) });
    const pending = page.waitForEvent('download');
    await settings.getByRole('button', { name: target === 'html' ? 'Export HTML animation…' : 'Export Windows app build kit…', exact: true }).click();
    const download = await pending, viewer = await browser.newPage();
    try {
      let cue: Buffer;
      if (target === 'html') {
        const files = await readWebDownload(download);
        cue = files.get('assets/audio/event-1.wav')!;
        await openWebExport(viewer, files, true);
      } else {
        const zip = await readFile((await download.path())!), files = entries(zip);
        const script = files.get('player.js')!.toString();
        cue = Buffer.from([...script.matchAll(/data:audio\/wav;base64,([A-Za-z0-9+/=]+)/g)][1][1], 'base64');
        await writeFile(testInfo.outputPath('stop-windows.zip'), zip);
        const csp = JSON.parse(files.get('tauri.conf.json')!.toString()).app.security.csp;
        await viewer.route('**/stop-app/**', route => {
          const name = new URL(route.request().url()).pathname.split('/').at(-1)!;
          const body = files.get(name);
          return body ? route.fulfill({ body, contentType: name === 'index.html' ? 'text/html' : 'text/javascript',
            headers: { 'content-security-policy': csp } }) : route.abort();
        });
        await viewer.goto(new URL('/stop-app/index.html', page.url()).href);
      }
      await verifyMovieAuthoredStop(viewer, true);
      expect(cue.length).toBe(44 + 19200 * 2);
      expect(cue.readInt16LE(44)).toBe(8192);
      await writeFile(testInfo.outputPath('authored-stop-cue.wav'), cue);
      expect(await recovery()).toBe(before);
    } finally { await viewer.close(); }
  });

for (const [target, label] of [['html', 'HTML web folder'], ['remembered', 'Remembered HTML web folder'],
  ['windows', 'Windows app kit'], ['android', 'Android app kit'], ['ios', 'iOS app kit']] as const)
  test(`${label} evaluates independent Start sounds during playback`, async ({ page, browser }, testInfo) => {
    const license = process.env.SPLASH_TEST_LICENSE;
    test.skip(!license, 'Run with the isolated licensing fixture.');
    const { project } = testMovieStartFixture();
    Object.assign(project.assets[0].audio!, { sampleRate: 48000, frames: 19200 });
    const bytes = pcm16WavFixture([Array(19200).fill(16384)], 48000);
    await page.addInitScript(({ project, license }) => {
      if (window !== window.top) return;
      localStorage.setItem('splash-license-v1', license!);
      localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
    }, { project, license });
    await page.goto('/');
    const splash = page.getByRole('button', { name: 'Open editor', exact: true });
    const recover = page.getByRole('button', { name: 'Recover changes', exact: true });
    await expect(splash.or(recover).first()).toBeVisible();
    if (await splash.isVisible()) await splash.click();
    await recover.click();
    const recovery = () => page.evaluate(() => localStorage.getItem('splash-recovery-v1'));
    const before = await recovery();
    const settings = await openExportSettings(page);
    const web = target === 'html' || target === 'remembered';
    await settings.getByLabel('Export format').selectOption(web ? 'html' : target + '-app');
    if (web) await settings.getByLabel('HTML audio format').selectOption('wav-events');
    else {
      await settings.getByLabel('Include app audio (WAV)').check();
      await settings.getByLabel(/Play Event.* independently/).check();
    }
    await settings.getByLabel(`${web ? '' : 'App '}WAV for assets/audio/tone.wav`).setInputFiles({
      name: 'tone.wav', mimeType: 'audio/wav', buffer: Buffer.from(bytes),
    });
    const button = web ? (target === 'html' ? 'Export HTML animation…' : 'Export remembered HTML animation…')
      : `Export ${label.replace(' app kit', '')} app build kit…`;
    const pending = page.waitForEvent('download');
    await settings.getByRole('button', { name: button, exact: true }).click();
    const download = await pending;
    const viewer = await browser.newPage();
    try {
      let waves: Buffer[];
      if (web) {
        const files = await readWebDownload(download);
        waves = ['soundtrack', 'event-1', 'event-2'].map(name => files.get(`assets/audio/${name}.wav`)!);
        await openWebExport(viewer, files, true);
      } else {
        const zip = await readFile((await download.path())!);
        const files = entries(zip), root = target === 'android' ? 'src/main/assets/' : '';
        const html = files.get(root + 'index.html')!.toString();
        const script = target === 'ios' ? html : files.get(root + 'player.js')!.toString();
        const csp = target === 'windows' ? JSON.parse(files.get('tauri.conf.json')!.toString()).app.security.csp
          : html.match(/http-equiv="Content-Security-Policy" content="([^"]+)/)![1];
        waves = [...script.matchAll(/data:audio\/wav;base64,([A-Za-z0-9+/=]+)/g)].map(match => Buffer.from(match[1], 'base64'));
        if (target === 'windows') await writeFile(testInfo.outputPath('start-windows.zip'), zip);
        await viewer.route('**/start-app/**', route => {
          const name = new URL(route.request().url()).pathname.split('/').at(-1)!;
          const body = files.get(root + name);
          return body ? route.fulfill({ body, contentType: name === 'index.html' ? 'text/html' : 'text/javascript',
            headers: { 'content-security-policy': csp } }) : route.abort();
        });
        await viewer.goto(new URL('/start-app/index.html', page.url()).href);
      }
      await verifyPublishedDynamicStart(viewer);
      expect(waves).toHaveLength(3);
      for (const [i, wav] of waves.entries()) {
        expect(wav.readUInt32LE(24)).toBe(48000);
        expect(wav.readUInt16LE(22)).toBe(1);
        expect(wav.length).toBe(44 + (i === 0 ? 38400 : 19200) * 2);
        expect(wav.readInt16LE(44)).toBe([0, 4096, 8192][i]);
        await writeFile(testInfo.outputPath(`independent-${i}.wav`), wav);
      }
      expect(await recovery()).toBe(before);
    } finally { await viewer.close(); }
  });

for (const [target, platform, stream] of [
  ['windows', 'Windows', false], ['android', 'Android', false], ['ios', 'iOS', false], ['windows', 'Windows', true],
] as const)
  test(stream ? 'Windows build kit keeps Event playback independent of a stereo Stream' :
    `${platform} build kit plays independent Event sounds and releases them on background`, async ({ page, browser }, testInfo) => {
    const license = process.env.SPLASH_TEST_LICENSE;
    test.skip(!license, 'Run with the isolated licensing fixture.');
    const { project, event } = testMovieEventFixture(undefined, true);
    Object.assign(project.assets[0].audio!, { sampleRate: 96000, frames: 92000 });
    const timeline = { ...project.audioClips![0] };
    if (stream) {
      const layer = newLayer('Stream');
      layer.keys = [0, 6, 7].map(frame => ({ frame, shapes: [] }));
      project.layers.push(layer);
      Object.assign(timeline, {
        layerId: layer.id, startMode: 'stream',
        leftVolumeEnvelope: [{ sample: 0, gain: 1 }],
        rightVolumeEnvelope: [{ sample: 0, gain: .5 }, { sample: 9599, gain: 0 }],
      });
    }
    setAudioClips(project, [timeline, { ...event, offsetSamples: 1,
      volumeEnvelope: [{ sample: 0, gain: .25 }, { sample: 1, gain: 1 }] }]);
    await page.addInitScript(({ project, license }) => {
      if (window !== window.top) return;
      localStorage.setItem('splash-license-v1', license!);
      localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
    }, { project, license });
    await page.goto('/');
    const splash = page.getByRole('button', { name: 'Open editor', exact: true });
    const recover = page.getByRole('button', { name: 'Recover changes', exact: true });
    await expect(splash.or(recover).first()).toBeVisible();
    if (await splash.isVisible()) await splash.click();
    await recover.click();
    const recovery = () => page.evaluate(() => localStorage.getItem('splash-recovery-v1'));
    const before = await recovery();
    const settings = await openExportSettings(page);
    await settings.getByLabel('Export format').selectOption(target + '-app');
    await settings.getByLabel('Include app audio (WAV)').check();
    const eventOption = settings.getByLabel('Play Event and Start sounds independently', { exact: true });
    await expect(eventOption).toBeVisible({ timeout: 4000 });
    await eventOption.check();
    await expect(settings.getByLabel('Stop export if the mix clips')).toHaveCount(0);
    const bytes = pcm16WavFixture([Array(92000).fill(16384)], 96000);
    await settings.getByLabel('App WAV for assets/audio/tone.wav').setInputFiles({
      name: 'tone.wav', mimeType: 'audio/wav', buffer: Buffer.from(bytes),
    });
    const pending = page.waitForEvent('download');
    await settings.getByRole('button', { name: `Export ${platform} app build kit…`, exact: true }).click();
    const archive = await readFile((await (await pending).path())!);
    const files = entries(archive), root = target === 'android' ? 'src/main/assets/' : '';
    const html = files.get(root + 'index.html')!.toString(), script = target === 'ios' ? html : files.get(root + 'player.js')!.toString();
    if (target !== 'windows') {
      const host = target === 'ios' ? 'SplashPlayer.swift' : 'src/main/java/com/splashanimator/player/PlayerActivity.java';
      expect(files.get(host)!.toString()).toContain("window.dispatchEvent(new Event('splash-app-pause'))");
    }
    const waves = [...script.matchAll(/data:audio\/wav;base64,([A-Za-z0-9+/=]+)/g)].map(match => Buffer.from(match[1], 'base64'));
    const channels = stream ? 2 : 1;
    expect(waves.map(wav => [wav.readUInt32LE(24), wav.readUInt16LE(22), wav.length])).toEqual(
      [76800, 91999].map(frames => [96000, channels, 44 + frames * channels * 2]));
    expect([waves[1].readInt16LE(44), waves[1].readInt16LE(44 + channels * 2)]).toEqual([2048, 8192]);
    if (stream) {
      const soundtrack = Buffer.alloc(76800 * 4);
      for (let sample = 0; sample < 9600; sample++) {
        const at = (57600 + sample) * 4;
        soundtrack.writeInt16LE(8192, at);
        soundtrack.writeInt16LE(Math.round(Math.fround(.125 * (1 - sample / 9599)) * 32768), at + 2);
      }
      expect(waves[0].subarray(44)).toEqual(soundtrack);
      const cue = Buffer.alloc(91999 * 4, Buffer.from([0, 32]));
      cue.writeInt16LE(2048, 0);
      cue.writeInt16LE(2048, 2);
      expect(waves[1].subarray(44)).toEqual(cue);
    }
    await writeFile(testInfo.outputPath('app-timeline.wav'), waves[0]);
    await writeFile(testInfo.outputPath('app-event.wav'), waves[1]);
    if (target === 'windows') await writeFile(testInfo.outputPath('event-windows.zip'), archive);
    expect(await recovery()).toBe(before);

    const viewer = await browser.newPage(target === 'windows' ? {} : {
      hasTouch: true, isMobile: true, viewport: { width: 320, height: 600 },
    });
    const failures: string[] = [];
    viewer.on('pageerror', error => failures.push(error.message));
    const csp = target === 'windows' ? JSON.parse(files.get('tauri.conf.json')!.toString()).app.security.csp
      : html.match(/http-equiv="Content-Security-Policy" content="([^"]+)/)![1];
    expect(csp).toContain("connect-src 'none'");
    try {
      await viewer.addInitScript(() => {
        const clock = { time: 0, starts: [] as { when: number; offset: number; stopped: boolean }[], closed: 0 };
        Reflect.set(window, 'appEventClock', clock);
        window.AudioContext = class {
          state = 'running'; sampleRate = 96000; destination = {};
          get currentTime() { return clock.time; }
          async resume() {}
          async close() { this.state = 'closed'; clock.closed++; }
          decodeAudioData(bytes: ArrayBuffer) { return new OfflineAudioContext(1, 1, this.sampleRate).decodeAudioData(bytes); }
          createBuffer(channels: number, length: number, sampleRate: number) { return new AudioBuffer({ numberOfChannels: channels, length, sampleRate }); }
          createBufferSource() {
            let record: (typeof clock.starts)[number];
            return { loop: false, connect() {}, disconnect() {},
              start(when: number, offset = 0) { record = { when, offset, stopped: false }; clock.starts.push(record); },
              stop() { if (record) record.stopped = true; } };
          }
        } as unknown as typeof AudioContext;
      });
      await viewer.route('**/event-app/**', route => {
        const name = new URL(route.request().url()).pathname.split('/').at(-1)!;
        const body = files.get(root + name);
        return body ? route.fulfill({ body, contentType: name === 'index.html' ? 'text/html' : 'text/javascript',
          headers: { 'content-security-policy': csp } }) : route.abort();
      });
      await viewer.goto(new URL('/event-app/index.html', page.url()).href);
      const canvas = viewer.locator('canvas'), play = viewer.getByRole('button', { name: 'Play animation', exact: true });
      const stopEvents = viewer.getByRole('button', { name: 'Stop Event sounds', exact: true });
      const clock = () => viewer.evaluate(() => Reflect.get(window, 'appEventClock') as {
        time: number; starts: { when: number; offset: number; stopped: boolean }[]; closed: number;
      });
      const time = (value: number) => viewer.evaluate(value => { Reflect.get(window, 'appEventClock').time = value; }, value);
      expect((await clock()).starts).toEqual([]);
      await expect(stopEvents).toBeDisabled();
      if (target !== 'windows') {
        const button = (await stopEvents.boundingBox())!;
        expect(button.height).toBeGreaterThanOrEqual(44);
        expect(button.x + button.width).toBeLessThanOrEqual(320);
        expect(button.y + button.height).toBeLessThanOrEqual(600);
      }
      await play.click();
      await expect(canvas).toHaveAttribute('data-audio', 'playing');
      await time(.5);
      await expect.poll(async () => (await clock()).starts.length).toBe(2);
      expect((await clock()).starts[1].when).toBeCloseTo(.6, 8);
      await time(.65);
      await expect(canvas).toHaveAttribute('data-frame', '6');
      await viewer.getByRole('button', { name: 'Pause animation', exact: true }).click();
      await time(.75);
      await expect(canvas).toHaveAttribute('data-frame', '6');
      expect((await clock()).starts.map(source => source.stopped)).toEqual([true, false]);
      await stopEvents.focus();
      await viewer.keyboard.press('Enter');
      await expect(stopEvents).toBeDisabled();
      await expect(play).toBeFocused();
      await expect(canvas).toHaveAttribute('data-audio', 'paused');
      await expect(canvas).toHaveAttribute('data-frame', '6');
      expect((await clock()).starts.every(source => source.stopped)).toBe(true);
      expect((await clock()).closed).toBe(0);
      await play.click();
      await time(1.36);
      await expect.poll(async () => (await clock()).starts.length).toBe(4);
      if (stream) expect((await clock()).starts[2].offset).toBeCloseTo(.65, 8);
      expect((await clock()).starts[3].when).toBeCloseTo(1.5, 8);
      await viewer.evaluate(() => window.dispatchEvent(new Event('splash-app-pause')));
      await expect(canvas).toHaveAttribute('data-audio', 'paused');
      expect(await clock()).toMatchObject({ closed: 1 });
      expect((await clock()).starts.every(source => source.stopped)).toBe(true);
      await time(2);
      expect((await clock()).starts).toHaveLength(4);
      await play.click();
      await expect(canvas).toHaveAttribute('data-audio', 'playing');
      expect((await clock()).starts[4].when).toBeCloseTo(2, 8);
      expect(failures).toEqual([]);
    } finally { await viewer.close(); }
  });

for (const [target, platform] of [['windows', 'Windows'], ['android', 'Android'], ['ios', 'iOS']] as const)
  test(`${platform} build kit preserves 96 kHz timeline edits in its soundtrack`, async ({ page, browser }, testInfo) => {
    const license = process.env.SPLASH_TEST_LICENSE;
    test.skip(!license, 'Run with the isolated licensing fixture.');
    const { project, bytes, tone } = selectedHighRateOpusFixture();
    project.width = project.height = 32;
    project.duration = 45;
    await page.addInitScript(({ project, license }) => {
      if (window !== window.top) return;
      localStorage.setItem('splash-license-v1', license!);
      localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
    }, { project, license });
    await page.goto('/');
    const splash = page.getByRole('button', { name: 'Open editor', exact: true });
    const recover = page.getByRole('button', { name: 'Recover changes', exact: true });
    await expect(splash.or(recover).first()).toBeVisible();
    if (await splash.isVisible()) await splash.click();
    await recover.click();
    const recovery = () => page.evaluate(() => localStorage.getItem('splash-recovery-v1'));
    const before = await recovery();
    const settings = await openExportSettings(page);
    await settings.getByLabel('Export format').selectOption(target + '-app');
    await settings.getByLabel('Include app audio (WAV)').check();
    await settings.getByLabel('Stop export if the mix clips').check();
    const action = settings.getByRole('button', { name: `Export ${platform} app build kit…`, exact: true });
    const input = settings.getByLabel(`App WAV for ${project.assets[0].path}`, { exact: true });
    const select = (wav: Uint8Array) => input.setInputFiles({ name: 'tone.wav', mimeType: 'audio/wav', buffer: Buffer.from(wav) });
    let downloads = 0;
    page.on('download', () => downloads++);
    await select(pcm16WavFixture([Array(tone.length).fill(24576)], 96000));
    await action.click();
    await expect(page.getByRole('alert')).toContainText('channel samples would clip (peak 1.500)');
    expect(downloads).toBe(0);
    await select(bytes);
    const pending = page.waitForEvent('download');
    await action.click();
    const archive = await readFile((await (await pending).path())!);
    expect(downloads).toBe(1);
    const files = entries(archive), root = target === 'android' ? 'src/main/assets/' : '';
    const html = files.get(root + 'index.html')!.toString();
    const wav = Buffer.from(html.match(/data:audio\/wav;base64,([A-Za-z0-9+/=]+)/)![1], 'base64');
    const frames = 144144, start = 9610;
    expect(wav.readUInt32LE(24)).toBe(96000);
    expect(wav.readUInt16LE(22)).toBe(1);
    expect(wav.length).toBe(44 + frames * 2);
    const expected = Buffer.alloc(frames * 2);
    tone.slice(1).forEach((sample, i) => expected.writeInt16LE(Math.round(sample * (i === 0 ? .5 : 2)), (start + i) * 2));
    expect(wav.subarray(44)).toEqual(expected);
    await writeFile(testInfo.outputPath('high-rate-app.wav'), wav);
    if (target === 'windows') await writeFile(testInfo.outputPath('high-rate-windows.zip'), archive);
    expect(await recovery()).toBe(before);

    const player = await browser.newPage();
    try {
      await player.route('**/high-rate-app/**', route => {
        const name = new URL(route.request().url()).pathname.split('/').at(-1)!;
        const body = files.get(root + name);
        return body ? route.fulfill({ body, contentType: name === 'index.html' ? 'text/html' : 'text/javascript' }) : route.abort();
      });
      await player.goto(new URL('/high-rate-app/index.html', page.url()).href);
      const audio = player.locator('audio'), canvas = player.locator('canvas');
      expect(await audio.evaluate((media: HTMLAudioElement) => media.paused)).toBe(true);
      await player.getByRole('button', { name: 'Play animation', exact: true }).click();
      await expect.poll(async () => Number(await canvas.getAttribute('data-frame'))).toBeGreaterThanOrEqual(5);
      await player.getByRole('button', { name: 'Pause animation', exact: true }).click();
      await expect(canvas).toHaveAttribute('data-audio', 'paused');
      const timing = await audio.evaluate((media: HTMLAudioElement) => ({
        time: media.currentTime, frame: Number(document.querySelector('canvas')!.dataset.frame),
      }));
      expect(Math.abs(timing.frame - Math.floor(timing.time * 29.97))).toBeLessThanOrEqual(1);
    } finally { await player.close(); }
  });

for (const [target, platform] of [['windows', 'Windows'], ['android', 'Android'], ['ios', 'iOS']] as const)
  test(`${platform} build kit stops a clipped soundtrack before downloading`, async ({ page }, testInfo) => {
    const license = process.env.SPLASH_TEST_LICENSE;
    test.skip(!license, 'Run with the isolated licensing fixture.');
    const project = livePresentationFixture('button');
    Object.assign(project, { fps: 24, schemaVersion: 67 });
    const path = 'assets/audio/tone.wav';
    project.assets = [{ id: 'tone', path, audio: {
      name: 'Tone', format: 'pcm16-wav', sampleRate: 48000, channels: 2, frames: 4000,
    } }];
    project.audioClips = [{ id: 'cue', assetId: 'tone', startFrame: 1, offsetSamples: 0, gain: 3 }];
    await page.addInitScript(({ project, license }) => {
      if (window !== window.top) return;
      localStorage.setItem('splash-license-v1', license!);
      localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
    }, { project, license });
    await page.goto('/');
    const splash = page.getByRole('button', { name: 'Open editor', exact: true });
    const recover = page.getByRole('button', { name: 'Recover changes', exact: true });
    await expect(splash.or(recover).first()).toBeVisible();
    if (await splash.isVisible()) await splash.click();
    await recover.click();
    const before = await page.evaluate(() => localStorage.getItem('splash-recovery-v1'));
    const settings = await openExportSettings(page);
    await settings.getByLabel('Export format', { exact: true }).selectOption(target + '-app');
    const guard = settings.getByLabel('Stop export if the mix clips', { exact: true });
    await expect(guard).toHaveCount(0);
    await settings.getByLabel('Include app audio (WAV)', { exact: true }).check();
    await expect(guard).toBeVisible({ timeout: 4000 });
    await expect(guard).not.toBeChecked();
    const input = settings.getByLabel(`App WAV for ${path}`, { exact: true });
    const selectSource = (sample: number) => input.setInputFiles({
      name: 'tone.wav', mimeType: 'audio/wav',
      buffer: Buffer.from(pcm16WavFixture([Array(4000).fill(sample), Array(4000).fill(-sample)], 48000)),
    });
    await selectSource(16384);
    let downloads = 0;
    page.on('download', () => downloads++);
    const action = settings.getByRole('button', { name: `Export ${platform} app build kit…`, exact: true });
    await guard.check();
    await action.click();
    await expect(page.getByRole('alert')).toContainText('8000 channel samples would clip (peak 1.500)');
    await expect(guard).toBeChecked();
    await expect(action).toBeEnabled();
    expect(downloads).toBe(0);

    await selectSource(4096);
    const pending = page.waitForEvent('download');
    await action.click();
    const download = await pending;
    const archive = await readFile((await download.path())!);
    if (target === 'windows') await writeFile(testInfo.outputPath('guarded-windows.zip'), archive);
    const files = entries(archive);
    const html = files.get(target === 'android' ? 'src/main/assets/index.html' : 'index.html')!.toString();
    const wav = Buffer.from(html.match(/data:audio\/wav;base64,([A-Za-z0-9+/=]+)/)![1], 'base64');
    expect(wav.length).toBe(44 + 20000 * 4);
    const expected = Buffer.alloc(20000 * 4);
    for (let frame = 2000; frame < 6000; frame++) {
      expected.writeInt16LE(12288, frame * 4);
      expected.writeInt16LE(-12288, frame * 4 + 2);
    }
    expect(wav.subarray(44)).toEqual(expected);
    await writeFile(testInfo.outputPath('guarded-app.wav'), wav);
    expect(await page.evaluate(() => localStorage.getItem('splash-recovery-v1'))).toBe(before);
  });
