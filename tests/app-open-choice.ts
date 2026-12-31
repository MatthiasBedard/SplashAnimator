import type { BrowserContext, Page } from '@playwright/test';
import { ON_APP_OPEN_KEY, type OnAppOpen } from '../apps/editor/src/app-open';

/**
 * Preferences > General > On app open for pages that load after this call. Editor workflow
 * tests use 'new' to start on the new project; a first launch shows the welcome screen instead.
 * A choice the page saved earlier is kept, so a test can change it and reload.
 */
export async function chooseAppOpen(target: BrowserContext | Page, choice: OnAppOpen) {
  await target.addInitScript(({ key, choice }) => {
    if (window !== window.top) return;
    if (localStorage.getItem(key) === null) localStorage.setItem(key, choice);
  }, { key: ON_APP_OPEN_KEY, choice });
}
