import { readFile, writeFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { pcm16WavFixture } from '../wav-fixture';
import { testMovieAuthoredStopFixture, testMovieStartFixture, verifyMovieAuthoredStop, verifyPublishedDynamicStart } from '../test-movie-audio';
import { movieLocalOnePassFixture, verifyPublishedMovieLocalOnePass } from '../symbol-timeline-audio';
import { newProject, type Project } from '../../packages/document/src';
import { instance, layer, rectangle, symbol } from '../player/build';
import { openExportSettings } from './export-settings';
import { openWebExport, readWebDownload } from './web-export-files';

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

/** A movie that counts clicks, keeps the count and beeps. */
function game(): Project {
  const hero = symbol('Hero', [rectangle(0, 0, 40, 40, '#cc3344')]);
  return { ...newProject(), name: 'Touch & "draw" <demo>', width: 400, height: 300, symbols: [hero], layers: [layer('a', [0, [instance(hero, 100, 100, { instanceName: 'hero' })]])],
    assets: [{ id: 'beep', path: 'assets/audio/beep.wav', audio: { name: 'beep.wav', sampleRate: 8000, channels: 1, frames: 800, format: 'pcm16-wav' } }],
    frameScripts: [{ frame: 0, source: `stop();
const save = SharedObject.getLocal('save');
save.data.count ??= 0;
let seconds = 0;
stage.on('update', (e) => { seconds += e.delta; document.title = \`\${save.data.count} 0 \${seconds.toFixed(2)}\`; });
hero.on('click', () => { save.data.count++; save.flush(); new Sound('beep.wav').play(); });` }] };
}
for (const [target, platform, names] of [
  ['windows', 'Windows', ['BUILD.txt', 'Cargo.lock', 'Cargo.toml', 'build.rs', 'icon.ico', 'icon.png', 'index.html', 'main.rs', 'player.js', 'tauri.conf.json']],
  ['android', 'Android', ['BUILD.txt', 'build.gradle', 'project-app.properties', 'settings.gradle', 'src/main/AndroidManifest.xml', 'src/main/assets/index.html', 'src/main/assets/player.js',
    'src/main/java/com/splashanimator/player/PlayerActivity.java', 'src/main/res/drawable-nodpi/app_icon.png', 'src/main/res/values/strings.xml']],
  ['ios', 'iOS', ['Assets.xcassets/AppIcon.appiconset/AppIcon.png', 'Assets.xcassets/AppIcon.appiconset/Contents.json', 'Assets.xcassets/Contents.json', 'BUILD.txt', 'Info.plist', 'SplashPlayer.swift',
    'SplashPlayer.xcodeproj/project.pbxproj', 'index.html']],
] as const)
  test(`${platform} build kit runs the movie with its scripts`, async ({ page, browser }, testInfo) => {
    const license = process.env.SPLASH_TEST_LICENSE;
    test.skip(!license, 'Requires a signed export fixture.');
    await page.addInitScript(({ project, license }) => {
      localStorage.setItem('splash-license-v1', license!);
      localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
    }, { project: game(), license });
    await page.goto('/');
    const launch = page.getByRole('button', { name: 'Open editor', exact: true }), recover = page.getByRole('button', { name: 'Recover changes', exact: true });
    await expect(launch.or(recover).first()).toBeVisible({ timeout: 30_000 });
    if (await launch.isVisible()) await launch.click();
    await recover.click();
    const settings = await openExportSettings(page);
    await settings.getByLabel('Export format').selectOption(target + '-app');
    await settings.getByLabel('Sound file for assets/audio/beep.wav').setInputFiles({ name: 'beep.wav', mimeType: 'audio/wav', buffer: Buffer.from(pcm16WavFixture([Array(800).fill(8000)], 8000)) });
    const [download] = await Promise.all([page.waitForEvent('download'), settings.getByRole('button', { name: `Export ${platform} app build kit…`, exact: true }).click()]);
    expect(download.suggestedFilename()).toBe(`Touch-draw-demo-${target}-app.zip`);
    const bytes = await readFile((await download.path())!), files = entries(bytes), root = target === 'android' ? 'src/main/assets/' : '';
    await writeFile(testInfo.outputPath(target + '.zip'), bytes);
    expect([...files.keys()].sort()).toEqual([...names].sort());
    const html = files.get(root + 'index.html')!.toString();
    const csp = target === 'windows' ? JSON.parse(files.get('tauri.conf.json')!.toString()).app.security.csp as string
      : /http-equiv="Content-Security-Policy" content="([^"]+)/.exec(html)![1];
    expect(csp).toContain("connect-src 'none'");
    const player = await browser.newPage({ viewport: { width: 400, height: 300 } }), errors: string[] = [];
    player.on('pageerror', (e) => errors.push(String(e)));
    await player.route('http://app.test/**', (route) => {
      const name = new URL(route.request().url()).pathname.slice(1), body = files.get(root + name);
      return body ? route.fulfill({ body, contentType: name === 'index.html' ? 'text/html' : 'text/javascript', headers: { 'content-security-policy': csp } }) : route.fulfill({ status: 404 });
    });
    await player.goto('http://app.test/index.html');
    const state = async () => (await player.title()).split(' ').map(Number);
    await expect.poll(async () => (await state())[0]).toBe(0);
    await player.mouse.click(120, 120);
    await expect.poll(async () => (await state())[0]).toBe(1);
    // In the background time stands still.
    await player.evaluate(() => window.dispatchEvent(new Event('splash-app-pause')));
    const at = (await state())[2];
    await player.waitForTimeout(200);
    expect((await state())[2]).toBeLessThan(at + 0.05);
    await player.evaluate(() => window.dispatchEvent(new Event('splash-app-resume')));
    await expect.poll(async () => (await state())[2]).toBeGreaterThan(at + 0.1);
    await player.reload();
    await expect.poll(async () => (await state())[0]).toBe(1);
    expect(errors).toEqual([]);
    await player.close();
  });

test('the animation player finds independent Event sounds authored only inside Movie Clips', async ({ page, browser }, testInfo) => {
  const license = process.env.SPLASH_TEST_LICENSE;
  test.skip(!license, 'Requires a signed export fixture.');
  const { project, path, bytes } = movieLocalOnePassFixture('Local Event single pass');
  expect(project.audioClips ?? []).toHaveLength(0);
  await page.addInitScript(({ project, license }) => {
    localStorage.setItem('splash-license-v1', license!);
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
  }, { project, license });
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const settings = await openExportSettings(page);
  await settings.getByLabel('Export format').selectOption('html');
  await settings.getByLabel('HTML audio format').selectOption('wav-events');
  await settings.getByLabel(`WAV for ${path}`, { exact: true }).setInputFiles({
    name: 'beep.wav', mimeType: 'audio/wav', buffer: Buffer.from(bytes),
  });
  const action = settings.getByRole('button', { name: 'Export HTML animation…', exact: true });
  const [download] = await Promise.all([page.waitForEvent('download'), action.click()]);
  const files = await readWebDownload(download);
  const waves = [...files].filter(([name]) => name.startsWith('assets/audio/')).map(([, wav]) => wav);
  expect(waves.map(wav => (wav.length - 44) / 2).sort((a, b) => a - b)).toEqual([4800, 7200, 9600]);
  await Promise.all(waves.map((wave, index) => writeFile(testInfo.outputPath(`movie-local-${index}.wav`), wave)));
  const player = await browser.newPage();
  try {
    await openWebExport(player, files);
    await verifyPublishedMovieLocalOnePass(player);
  } finally { await player.close(); }
});

test('the animation player’s independent playback applies authored Stop at the resumed playhead', async ({ page, browser }, testInfo) => {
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
  await settings.getByLabel('Export format').selectOption('html');
  await settings.getByLabel('HTML audio format').selectOption('wav-events');
  const input = 'WAV for assets/audio/tone.wav';
  await settings.getByLabel(input, { exact: true }).setInputFiles({ name: 'tone.wav', mimeType: 'audio/wav', buffer: Buffer.from(bytes) });
  const pending = page.waitForEvent('download');
  await settings.getByRole('button', { name: 'Export HTML animation…', exact: true }).click();
  const download = await pending, viewer = await browser.newPage();
  try {
    const files = await readWebDownload(download), cue = files.get('assets/audio/event-1.wav')!;
    await openWebExport(viewer, files, true);
    await verifyMovieAuthoredStop(viewer, true);
    expect(cue.length).toBe(44 + 19200 * 2);
    expect(cue.readInt16LE(44)).toBe(8192);
    await writeFile(testInfo.outputPath('authored-stop-cue.wav'), cue);
    expect(await recovery()).toBe(before);
  } finally { await viewer.close(); }
});

test('the animation player evaluates independent Start sounds during playback', async ({ page, browser }, testInfo) => {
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
  await settings.getByLabel('Export format').selectOption('html');
  await settings.getByLabel('HTML audio format').selectOption('wav-events');
  await settings.getByLabel('WAV for assets/audio/tone.wav').setInputFiles({
    name: 'tone.wav', mimeType: 'audio/wav', buffer: Buffer.from(bytes),
  });
  const pending = page.waitForEvent('download');
  await settings.getByRole('button', { name: 'Export HTML animation…', exact: true }).click();
  const download = await pending;
  const viewer = await browser.newPage();
  try {
    const files = await readWebDownload(download);
    const waves = ['soundtrack', 'event-1', 'event-2'].map(name => files.get(`assets/audio/${name}.wav`)!);
    await openWebExport(viewer, files, true);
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
