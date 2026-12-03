import { expect, test } from '@playwright/test';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { createServer } from 'node:net';

test('generated Windows app plays one pass and finishes independent Event audio in WebView2', async ({ playwright }, testInfo) => {
  const executable = process.env.SPLASH_SINGLE_PASS_KIT_EXE;
  test.skip(process.platform !== 'win32' || !executable, 'Requires a generated Windows single-pass Movie Clip and Event build kit.');
  const profile = testInfo.outputPath('profile');
  await mkdir(profile, { recursive: true });
  const server = createServer();
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  const endpoint = `http://127.0.0.1:${port}`;
  const app = spawn(executable!, [], { stdio: 'ignore', windowsHide: true, env: {
    ...process.env,
    WEBVIEW2_USER_DATA_FOLDER: profile,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-address=127.0.0.1 --remote-debugging-port=${port}`,
  } });
  const stopped = new Promise<void>(resolve => {
    app.once('exit', () => resolve());
    app.once('error', () => resolve());
  });
  let browser: Awaited<ReturnType<typeof playwright.chromium.connectOverCDP>> | undefined;
  try {
    await expect.poll(async () => {
      try {
        const targets = await (await fetch(`${endpoint}/json/list`)).json() as { type: string }[];
        return targets.some(target => target.type === 'page');
      } catch { return false; }
    }, { timeout: 30000 }).toBe(true);
    browser = await playwright.chromium.connectOverCDP(endpoint);
    const page = browser.contexts()[0].pages()[0];
    const play = page.getByRole('button', { name: 'Play animation', exact: true });
    const replay = page.getByRole('button', { name: 'Replay animation', exact: true });
    const canvas = page.locator('canvas');
    await expect(play).toBeEnabled();
    await page.evaluate(() => {
      const sources: AudioBufferSourceNode[] = [];
      const phases: { audio: string | undefined; frame: string | undefined }[] = [];
      const canvas = document.querySelector('canvas')!;
      new MutationObserver(() => phases.push({ audio: canvas.dataset.audio, frame: canvas.dataset.frame }))
        .observe(canvas, { attributeFilter: ['data-audio'] });
      const start = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function (...args: Parameters<typeof start>) {
        sources.push(this);
        return start.apply(this, args);
      };
      Reflect.set(window, 'movieOnePass', () => ({ phases, sources: sources.map(source => ({
        length: source.buffer!.length, rate: source.buffer!.sampleRate, loop: source.loop, state: source.context.state,
      })) }));
    });
    const probe = () => page.evaluate(() => Reflect.get(window, 'movieOnePass')()) as Promise<{
      phases: { audio?: string; frame?: string }[];
      sources: { length: number; rate: number; loop: boolean; state: string }[];
    }>;
    expect((await probe()).sources).toEqual([]);
    await play.click();
    await expect(replay).toBeEnabled();
    await expect(canvas).toHaveAttribute('data-frame', '2');
    await expect.poll(async () => (await probe()).sources.every(source => source.state === 'closed')).toBe(true);
    const first = await probe();
    expect(first.phases).toContainEqual({ audio: 'tail', frame: '2' });
    expect(first.phases).toContainEqual({ audio: 'ended', frame: '2' });
    expect(first.sources.map(source => source.length).sort((a, b) => a - b)).toEqual([4800, 7200, 9600]);
    expect(first.sources.every(source => source.rate === 48000 && !source.loop)).toBe(true);
    await replay.click();
    await expect(replay).toBeEnabled();
    await expect.poll(async () => (await probe()).sources.filter(source => source.length === 7200).length).toBe(2);
  } finally {
    app.kill();
    await stopped;
    await browser?.close();
  }
});
