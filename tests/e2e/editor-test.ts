import { createRequire } from 'node:module';
import type { BrowserContext } from '../../node_modules/@playwright/test/index.js';
import type { OnAppOpen } from '../../apps/editor/src/app-open';
import { chooseAppOpen } from '../app-open-choice';
export type { Locator, Page } from '../../node_modules/@playwright/test/index.js';

// Resolve the installed runner from inside its own package, past the E2E fixture alias.
const require = createRequire(import.meta.url);
const packageRequire = createRequire(require.resolve('@playwright/test/package.json'));
const { test: base, expect }: typeof import('../../node_modules/@playwright/test/index.js') = packageRequire('@playwright/test');
export { expect };

/** Editor workflows start by clicking the same control a user uses to dismiss the splash. */
export async function openEditorAtStartup(context: BrowserContext) {
  // The regression runner may move to another port (SPLASH_REGRESSION_PORT); license that one too.
  const ports = ['1420', '1422', '1423', process.env.SPLASH_REGRESSION_PORT].filter(Boolean);
  await context.addInitScript(({ testLicense, ports }) => {
    if (window !== window.top) return;
    if (testLicense && location.hostname === '127.0.0.1' && ports.includes(location.port))
      localStorage.setItem('splash-license-v1', testLicense);
    const openWhenReady = () => {
      const button = document.querySelector('#startup-screen[data-ready]')?.shadowRoot
        ?.querySelector<HTMLButtonElement>('#startup-open');
      if (!button) return;
      observer.disconnect();
      button.click();
    };
    const observer = new MutationObserver(openWhenReady);
    observer.observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-ready'] });
    document.addEventListener('DOMContentLoaded', () => {
      if (!document.getElementById('startup-screen')) observer.disconnect();
    }, { once: true });
    openWhenReady();
  }, { testLicense: process.env.SPLASH_TEST_LICENSE, ports });
}

export { chooseAppOpen };

export const test = base.extend<{ keepStartupScreen: boolean; onAppOpen: OnAppOpen | 'default' }>({
  keepStartupScreen: [false, { option: true }],
  // Editor workflows start on the new project. 'default' leaves the choice unset, as on a first
  // launch, which shows the welcome screen.
  onAppOpen: ['new', { option: true }],
  context: async ({ context, keepStartupScreen, onAppOpen }, use) => {
    if (onAppOpen !== 'default') await chooseAppOpen(context, onAppOpen);
    if (!keepStartupScreen) await openEditorAtStartup(context);
    await use(context);
  },
});
