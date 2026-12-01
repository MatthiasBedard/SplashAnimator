import type { HTMLSoundtrack } from '../../../packages/export-web/src/html-soundtrack';
import type { HTMLButtonSounds } from '../../../packages/export-web/src/button-sounds';
import type { Project } from '../../../packages/document/src';
import { PNGArchive } from './png-archive';

export type ProjectAppTarget = 'windows' | 'android' | 'ios';

export async function createProjectAppArchive(project: Project, target: ProjectAppTarget, soundtrack?: HTMLSoundtrack, buttonSounds?: HTMLButtonSounds) {

  const { filename, files } = target === 'android'
    ? await (await import('../../../packages/export-app/src/android')).prepareAndroidProjectApp(project, soundtrack, buttonSounds)
    : target === 'ios'
      ? await (await import('../../../packages/export-app/src/ios')).prepareIOSProjectApp(project, soundtrack, buttonSounds)
      : await (await import('../../../packages/export-app/src')).prepareWindowsProjectApp(project, soundtrack, buttonSounds);
  const archive = target === 'windows' ? new PNGArchive() : PNGArchive.forFileTree();
  for (const [name, file] of files) await archive.add(name, file);
  return { filename, blob: archive.finish() };
}
