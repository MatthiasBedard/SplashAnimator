import type { AppMovie } from '../../../packages/export-app/src/player';
import { PNGArchive } from './png-archive';

export type ProjectAppTarget = 'windows' | 'android' | 'ios';

export async function createProjectAppArchive(movie: AppMovie, target: ProjectAppTarget) {
  const { filename, files } = target === 'android'
    ? await (await import('../../../packages/export-app/src/android')).prepareAndroidProjectApp(movie)
    : target === 'ios'
      ? await (await import('../../../packages/export-app/src/ios')).prepareIOSProjectApp(movie)
      : await (await import('../../../packages/export-app/src')).prepareWindowsProjectApp(movie);
  const archive = target === 'windows' ? new PNGArchive() : PNGArchive.forFileTree();
  for (const [name, file] of files) await archive.add(name, file);
  return { filename, blob: archive.finish() };
}
