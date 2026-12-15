import type { RecentProject } from './recent-projects';

/** Preferences > General > On app open: what the editor shows under the splash screen. */
export type OnAppOpen = 'welcome' | 'new' | 'last';

export const ON_APP_OPEN_KEY = 'splash-on-app-open-v1';
export const ON_APP_OPEN_DEFAULT: OnAppOpen = 'welcome';
export const ON_APP_OPEN_CHOICES: readonly { value: OnAppOpen; label: string }[] = [
  { value: 'welcome', label: 'Welcome screen' },
  { value: 'new', label: 'New project' },
  { value: 'last', label: 'Last project' },
];

export function normalizeOnAppOpen(value: unknown): OnAppOpen {
  return ON_APP_OPEN_CHOICES.some(choice => choice.value === value) ? value as OnAppOpen : ON_APP_OPEN_DEFAULT;
}

export function loadOnAppOpen(storage: Pick<Storage, 'getItem'>): OnAppOpen {
  try { return normalizeOnAppOpen(storage.getItem(ON_APP_OPEN_KEY)); }
  catch { return ON_APP_OPEN_DEFAULT; }
}

export function saveOnAppOpen(storage: Pick<Storage, 'setItem'>, value: OnAppOpen) {
  try { storage.setItem(ON_APP_OPEN_KEY, value); }
  catch { /* The choice still applies the next time it can be saved. */ }
}

export type AppOpenAction =
  | { show: 'welcome' }
  | { show: 'new' }
  /** Reopen this project; show the welcome screen if it cannot be loaded. */
  | { show: 'last'; project: RecentProject };

/**
 * What to show when the app starts.
 * `shared`: this window shows another computer's projects (a Web Server link), which arrive
 * on their own, so it starts on the empty project they replace.
 */
export function resolveAppOpen(choice: OnAppOpen, recent: readonly RecentProject[], shared = false): AppOpenAction {
  if (shared || choice === 'new') return { show: 'new' };
  if (choice === 'last' && recent.length) return { show: 'last', project: recent[0] };
  return { show: 'welcome' };
}
