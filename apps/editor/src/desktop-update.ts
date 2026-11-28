import { writable } from 'svelte/store';
import { version } from '../src-tauri/tauri.conf.json';

type ReleaseCheck = {
  installed: string;
  latest: string | null;
  ticket: string | null;
  unavailable: string | null;
};

type UpdateStatus = {
  installed: string;
  includePrereleases: boolean;
  release?: ReleaseCheck;
  checking: boolean;
  error?: string;
};

export type DownloadProgress = { received: number; total: number | null };

const preferenceKey = 'splash-update-prereleases';
function readPrereleasePreference() {
  try { return localStorage.getItem(preferenceKey) === 'true'; }
  catch { return false; }
}
let includePrereleases = readPrereleasePreference();
const status = writable<UpdateStatus>({ installed: version, checking: false, includePrereleases });
export const desktopUpdate = { subscribe: status.subscribe };
let pendingCheck: Promise<void> | undefined;

export function checkDesktopUpdate() {
  if (pendingCheck) return pendingCheck;
  status.update(previous => ({ ...previous, checking: true, error: undefined }));
  pendingCheck = import('@tauri-apps/api/core')
    .then(({ invoke }) => invoke<ReleaseCheck>('desktop_update_check', { includePrereleases }))
    .then(release => status.set({ installed: release.installed, release, checking: false, includePrereleases }))
    .catch(cause => status.update(({ installed }) => ({
      installed, checking: false, includePrereleases, error: updateError(cause),
    })))
    .finally(() => { pendingCheck = undefined; });
  return pendingCheck;
}

export function setPrereleaseSubscription(value: boolean) {
  if (pendingCheck || value === includePrereleases) return;
  includePrereleases = value;
  try { localStorage.setItem(preferenceKey, String(value)); }
  catch { /* The selection still applies for the current session. */ }
  status.update(({ installed }) => ({ installed, checking: false, includePrereleases }));
  void checkDesktopUpdate();
}

export async function downloadDesktopUpdate(ticket: string, onprogress: (value: DownloadProgress) => void) {
  const { Channel, invoke } = await import('@tauri-apps/api/core');
  await invoke('desktop_update_download', { ticket, progress: new Channel(onprogress) });
}

export async function installDesktopUpdate(ticket: string) {
  const { invoke } = await import('@tauri-apps/api/core');
  await invoke('desktop_update_install', { ticket });
}

export function updateError(cause: unknown) {
  if (typeof cause === 'string') return cause;
  return 'An update operation failed. Try again.';
}
