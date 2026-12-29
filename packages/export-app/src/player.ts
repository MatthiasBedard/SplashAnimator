import { appPage, singlePage, type MovieBuild, type PageOptions } from '../../player/src/compile/publish';
import png from '../../../apps/editor/src-tauri/icons/icon.png?inline';

export function decodePlayerIcon(data = png): Blob {
  return new Blob([Uint8Array.from(atob(data.slice(data.indexOf(',') + 1)), c => c.charCodeAt(0))]);
}

/** A movie to wrap in an app. `projectId` gives the app an identity that stays the same. */
export interface AppMovie {
  build: MovieBuild;
  projectId: string;
  options?: PageOptions;
}

export async function preparePlayerAssets({ build, projectId, options = {} }: AppMovie) {
  const { title } = build;
  const filename = title.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '')
    .slice(0, 64) || 'splash-movie';
  const identifier = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(projectId)))
    .subarray(0, 16), byte => byte.toString(16).padStart(2, '0')).join('');
  return { title, filename, identifier, ...appPage(build, options), single: () => singlePage(build, options, true) };
}
