import type { HTMLSoundtrack } from '../../../packages/export-web/src/html-soundtrack';
import type { Project } from '../../../packages/document/src';
import { PNGArchive } from './png-archive';

export type ProjectAppTarget = 'windows' | 'android' | 'ios';

export async function createProjectAppArchive(project: Project, target: ProjectAppTarget, soundtrack?: HTMLSoundtrack) {
  if(soundtrack && target==='ios')throw Error('Audio is not supported in this app build kit.');
  const { filename, files } = target === 'android'
    ? await (await import('../../../packages/export-app/src/android')).prepareAndroidProjectApp(project, soundtrack)
    : target === 'ios'
      ? await (await import('../../../packages/export-app/src/ios')).prepareIOSProjectApp(project)
      : await (await import('../../../packages/export-app/src')).prepareWindowsProjectApp(project, soundtrack);
  const archive = target === 'windows' ? new PNGArchive() : PNGArchive.forFileTree();
  for (const [name, file] of files) await archive.add(name, file);
  return { filename, blob: archive.finish() };
}
