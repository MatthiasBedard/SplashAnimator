import type { Project } from '../../../packages/document/src';
import type { Breakpoint, ScriptPlace } from '../../../packages/player/src/compile/scripts';
import { buildMovie, projectScripts, publishTargets, testMovie, testWindowPage, type MovieBuild, type PageOptions, type PublishedFiles } from '../../../packages/player/src/compile/publish';
import type { TestMovie } from '../../../packages/player/src/test/window';
import { encodeOggOpus } from '../../../packages/export-video/src/ogg-opus';
import { defaultOpusBitrate } from '../../../packages/export-video/src/opus-presets';
import { breakpointsOf } from './script-breakpoints';

/** A project with everything that lies outside of it. */
export interface MovieSources {
  project: Project;
  /** Class files by path below scripts. */
  files: Record<string, string>;
  /** A sound file of the project. */
  readSound: (path: string, signal: AbortSignal) => Promise<Blob>;
  signal: AbortSignal;
}
const compiler = async () => (await import('typescript')).default;
const playerParts = async () => (await import('virtual:splash-player')).default;
const soundAsset = (project: Project, id: string) => project.assets.find((a) => a.id === id)!;

/** A tenth of a second of nothing, in place of a sound that can't be read. */
function silence(): Uint8Array {
  const bytes = new Uint8Array(44 + 1600), view = new DataView(bytes.buffer), text = (at: number, value: string) => [...value].forEach((c, i) => (bytes[at + i] = c.charCodeAt(0)));
  text(0, 'RIFF'); view.setUint32(4, bytes.length - 8, true); text(8, 'WAVEfmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, 8000, true); view.setUint32(28, 16000, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true); text(36, 'data'); view.setUint32(40, 1600, true);
  return bytes;
}
/** Stored breakpoints as places of scripts. */
function breakpoints(project: string): Breakpoint[] {
  return Object.entries(breakpointsOf(project)).flatMap(([key, lines]) => {
    const [kind, owner, frame] = key.split(/:(.*?)(?::(\d+))?$/);
    const place: ScriptPlace = kind === 'file' ? { kind: 'file', path: key.slice(5) } : { kind: 'frame', symbol: owner, symbolName: '', scene: false, frame: Number(frame) + 1 };
    return lines.map((line) => ({ place, line }));
  });
}
/** Compile for the test window. A missing sound is silent and reported there. */
export async function compileTest({ project, files, readSound, signal }: MovieSources): Promise<TestMovie> {
  const missing: string[] = [], [parts, typescript] = await Promise.all([playerParts(), compiler()]);
  signal.throwIfAborted();
  const build = await buildMovie({
    project, files, parts, typescript, test: true, breakpoints: breakpoints(project.id),
    async readSound(id) {
      const asset = soundAsset(project, id);
      try {
        return { bytes: new Uint8Array(await (await readSound(asset.path, signal)).arrayBuffer()), type: 'audio/wav' };
      } catch {
        signal.throwIfAborted();
        missing.push(asset.audio!.name);
        return { bytes: silence(), type: 'audio/wav' };
      }
    },
  });
  signal.throwIfAborted();
  const movie = testMovie(build);
  for (const name of missing) movie.problems.push({ place: { kind: 'file', path: 'Library' }, line: 0, column: 0, message: `The sound ${name} could not be read, so it is silent.`, severity: 'warning' });
  return movie;
}
/** The test window as a page, for the desktop app's own window. */
export async function testPage(sources: MovieSources): Promise<string> {
  return testWindowPage(await compileTest(sources), await playerParts(), sources.project.id);
}
export class ScriptErrors extends Error {
  constructor(readonly build: MovieBuild) {
    const all = build.scripts.problems.filter((p) => p.severity === 'error'), [first] = all;
    const where = first.place.kind === 'file' ? first.place.path : `${first.place.symbolName}, frame ${first.place.frame}`;
    super(`Fix the scripts before exporting. ${where}, line ${first.line}: ${first.message}${all.length > 1 ? ` (and ${all.length - 1} more)` : ''}`);
  }
}
export interface ExportOptions extends PageOptions {
  /** Keep sounds as WAV, or make them smaller. */
  sound?: 'wav' | 'opus';
  opusBitrate?: number;
}
/** Compile a movie to publish. */
export async function compileExport({ project, files, readSound, signal }: MovieSources, { sound = 'wav', opusBitrate = defaultOpusBitrate }: ExportOptions = {}): Promise<MovieBuild> {
  const parts = await playerParts(), typescript = projectScripts(project, files).length || project.symbols?.some((s) => s.scriptClass) ? await compiler() : undefined;
  signal.throwIfAborted();
  const build = await buildMovie({
    project, files, parts, typescript,
    async readSound(id) {
      const bytes = new Uint8Array(await (await readSound(soundAsset(project, id).path, signal)).arrayBuffer());
      const small = sound === 'opus' ? await toOpus(bytes, signal, opusBitrate) : undefined;
      return small && small.length < bytes.length ? { bytes: small, type: 'audio/ogg' } : { bytes, type: 'audio/wav' };
    },
  });
  signal.throwIfAborted();
  if (build.scripts.problems.some((p) => p.severity === 'error')) throw new ScriptErrors(build);
  return build;
}
async function toOpus(wav: Uint8Array, signal: AbortSignal, bitrate: number): Promise<Uint8Array> {
  const [{ decodePcm16WavAsync }, { resamplePcm }] = await Promise.all([import('../../../packages/audio/src/wav-async'), import('../../../packages/audio/src/resample')]);
  const decoded = await decodePcm16WavAsync(wav, { signal });
  const channels = decoded.sampleRate === 48_000 ? decoded.channels : (await resamplePcm(decoded.channels, decoded.sampleRate, 48_000, { signal, timeoutMs: 60_000 })).channels;
  return encodeOggOpus(channels, { signal, timeoutMs: 60_000, maxBytes: 64 * 1024 * 1024, bitrate });
}
export async function publish(sources: MovieSources, target: string, options: ExportOptions): Promise<PublishedFiles> {
  const found = publishTargets.find((t) => t.id === target);
  if (!found) throw Error('This export format is not available.');
  const build = await compileExport(sources, options);
  const files = await found.publish(build, options);
  sources.signal.throwIfAborted();
  return files;
}

const savedKey = (project: string) => 'splash-test-data:' + project;
/** What tests of a project saved, so that the next test finds it. */
export function testData(project: string): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(savedKey(project)) ?? '{}') as Record<string, string>;
  } catch {
    return {};
  }
}
export function keepTestData(project: string, saved: Record<string, string>): void {
  try {
    localStorage.setItem(savedKey(project), JSON.stringify(saved));
  } catch {
    // The data lasts as long as the test window then.
  }
}
