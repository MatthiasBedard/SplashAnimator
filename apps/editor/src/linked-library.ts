import type { Project } from '../../../packages/document/src';
import { loadProject, saveProjectWithReceipt } from '../../../packages/document/src/storage';
import type { AudioCopy } from '../../../packages/document/src/linked-projects';
import { android, audioDirectory, desktop, directory, request } from './storage';

/** A linked project as read from its folder. */
export type LinkedLibrary = {
  status: 'loading' | 'ready' | 'missing';
  /** Folder the storage layer reads and writes. */
  folder?: string;
  project?: Project;
  manifest?: string;
  revision?: string;
  error?: string;
};

/** The desktop app only opens folders the user chose. A linked folder was chosen when it was
 * linked, so it is registered again each time it is used. */
export async function linkedFolder(location: string): Promise<string> {
  return desktop || android ? request<string>('link', { project: location }) : location;
}

export async function readLinkedLibrary(location: string): Promise<LinkedLibrary> {
  const folder = await linkedFolder(location);
  const loaded = await loadProject(directory(folder));
  const revision = (JSON.parse(loaded.manifest) as { revision?: string }).revision;
  return { status: 'ready', folder, project: loaded.project, manifest: loaded.manifest, revision };
}

/** Saves the linked project; the save fails rather than overwrite a newer revision. */
export async function saveLinkedLibrary(library: LinkedLibrary, project: Project): Promise<LinkedLibrary> {
  if (!library.folder || library.manifest === undefined) throw Error('The linked project is not open.');
  const receipt = await saveProjectWithReceipt(directory(library.folder), project, library.manifest);
  const revision = (JSON.parse(receipt.manifest) as { revision?: string }).revision;
  return { status: 'ready', folder: library.folder, project, manifest: receipt.manifest, revision,
    ...(receipt.warning ? { error: receipt.warning } : {}) };
}

/** Copies sound files between project folders. A file that is already there with the same
 * bytes counts as copied; audio stores never replace a file. */
export async function copyLinkedAudio(from: string, to: string, copies: AudioCopy[]): Promise<void> {
  if (!copies.length) return;
  const source = audioDirectory(from),
    target = audioDirectory(to);
  for (const file of copies) {
    const bytes = await source.readAudio(file.from);
    try {
      await target.writeNewAudio(file.to, bytes);
    } catch (cause) {
      const existing = await target.readAudio(file.to).catch(() => undefined);
      if (!existing || existing.length !== bytes.length || existing.some((value, i) => value !== bytes[i])) throw cause;
    }
  }
}

/** Name of a project folder without its .spl extension and parent folders. */
export function linkedProjectName(location: string): string {
  return location.split(/[\\/]/).filter(Boolean).pop()!.replace(/\.spl$/i, '') || 'Linked project';
}
