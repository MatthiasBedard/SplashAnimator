import { readFileSync } from 'node:fs';
import { chromium, type Browser, type Page } from '@playwright/test';
import { afterAll, beforeAll } from 'vitest';
import type { Project } from '../../packages/document/src';
import { singlePage, type MovieBuild, type PageOptions } from '../../packages/player/src/compile/publish';
import { build } from './build';

let browser: Browser;
/** One browser for a test file. */
export function useBrowser(): void {
  beforeAll(async () => { browser = await chromium.launch(); });
  afterAll(() => browser?.close());
}
export interface Played { page: Page; errors: string[]; logs: string[]; made: MovieBuild }
/** Publish a project as one HTML file and open it. Compile problems count as errors. */
export async function play(project: Project, files: Record<string, string> = {}, options: PageOptions = {}): Promise<Played> {
  const made = await build(project, files, { readSound: async () => ({ bytes: tone(), type: 'audio/wav' }) });
  const page = await browser.newPage({ viewport: { width: project.width, height: project.height } });
  const errors = made.scripts.problems.map((p) => `${JSON.stringify(p.place)} ${p.line}: ${p.message}`), logs: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e.stack)));
  page.on('console', (m) => m.text().includes('GL Driver') || (m.type() === 'error' ? errors : logs).push(m.text()));
  // A page with an address of its own has storage.
  await page.route('http://movie.test/', (route) => route.fulfill({ contentType: 'text/html', body: singlePage(made, options) }));
  await page.goto('http://movie.test/');
  return { page, errors, logs, made };
}
/** Open a page as it is. */
export async function open(html: string, width = 900, height = 700): Promise<{ page: Page; errors: string[] }> {
  const page = await browser.newPage({ viewport: { width, height } }), errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e.stack)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.setContent(html);
  return { page, errors };
}
/** Open a page that says nothing, and give a picture of it once it has drawn. */
export async function openPage(html: string, width: number, height: number): Promise<string> {
  const page = await browser.newPage({ viewport: { width, height } }), errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e.stack)));
  await page.setContent(html);
  await page.waitForTimeout(400);
  const shot = (await page.screenshot()).toString('base64');
  await page.close();
  if (errors.length) throw Error(errors.join('\n'));
  return shot;
}
/** How many pixels are clearly different in two pictures, and the mean difference (0 to 255). */
export async function difference(a: string, b: string): Promise<{ far: number; mean: number }> {
  const blank = await browser.newPage();
  const result = await blank.evaluate(async (shots) => {
    const [p, q] = await Promise.all(shots.map(async (data) => {
      const image = await createImageBitmap(await (await fetch('data:image/png;base64,' + data)).blob()), ctx = new OffscreenCanvas(image.width, image.height).getContext('2d')!;
      ctx.drawImage(image, 0, 0);
      return ctx.getImageData(0, 0, image.width, image.height).data;
    }));
    let far = 0, sum = 0;
    for (let i = 0; i < p.length; i += 4) {
      const d = Math.max(...[0, 1, 2].map((k) => Math.abs(p[i + k] - q[i + k])));
      sum += d;
      if (d > 24) far++;
    }
    return { far, mean: sum / (p.length / 4) };
  }, [a, b]);
  await blank.close();
  return result;
}
/** Colors of points in a screenshot, as '#rrggbb'. */
export async function colors(page: Page, ...points: [number, number][]): Promise<string[]> {
  const shot = (await page.screenshot()).toString('base64');
  // Not in the movie's page: its policy allows no requests.
  const blank = await browser.newPage();
  const found = await blank.evaluate(async ([data, list]) => {
    const image = await createImageBitmap(await (await fetch('data:image/png;base64,' + data)).blob()), canvas = new OffscreenCanvas(image.width, image.height), ctx = canvas.getContext('2d')!;
    ctx.drawImage(image, 0, 0);
    return list.map(([x, y]) => '#' + [...ctx.getImageData(x, y, 1, 1).data].slice(0, 3).map((v) => v.toString(16).padStart(2, '0')).join(''));
  }, [shot, points] as const);
  await blank.close();
  return found;
}
/** A short beep as a WAV file. */
export function tone(seconds = 0.2, rate = 8000): Uint8Array {
  const n = Math.round(seconds * rate), bytes = new Uint8Array(44 + n * 2), view = new DataView(bytes.buffer);
  const text = (at: number, s: string) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF');
  view.setUint32(4, 36 + n * 2, true);
  text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) view.setInt16(44 + i * 2, Math.sin((i / rate) * 440 * Math.PI * 2) * 8000, true);
  return bytes;
}
/** Open the desktop app's test window, with the page and the policies it serves. */
export async function openDesktop(html: string): Promise<{ page: Page; errors: string[]; shown: string[] }> {
  const source = readFileSync('apps/editor/src-tauri/src/script_playback.rs', 'utf8');
  const shell = /const SHELL: &str = r#"(.*)"#;/.exec(source)![1], policy = (name: string) => new RegExp(`const ${name}: &str = "(.*)";`).exec(source)![1];
  const page = await browser.newPage({ viewport: { width: 1100, height: 800 } }), errors: string[] = [], shown: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e.stack)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.route('http://splash-script.localhost/**', (route) => {
    const url = new URL(route.request().url()), answer = (body: string, csp: string) => route.fulfill({ contentType: 'text/html; charset=utf-8', headers: { 'content-security-policy': csp }, body });
    if (url.pathname === '/') return answer(shell, policy('SHELL_POLICY'));
    if (url.pathname === '/player') return answer(html, policy('PLAYER_POLICY'));
    if (url.pathname === '/go') shown.push(decodeURIComponent(url.search.slice(1)));
    return route.fulfill({ status: 204 });
  });
  await page.goto('http://splash-script.localhost/');
  return { page, errors, shown };
}
