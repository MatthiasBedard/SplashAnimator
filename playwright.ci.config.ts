import { defineConfig } from '@playwright/test';
// Push/PR smoke check against the built editor. The complete browser suites
// (playwright.config.ts and playwright.production.config.ts, over 20,000 cases)
// take far longer than a hosted CI job may run, so they stay local
// verification; see AGENTS.md for focused and regression runs.
export default defineConfig({
  testDir: './tests/e2e',
  testMatch: [
    'startup.spec.ts',
    'scenes.spec.ts',
    'licensing.spec.ts',
    'editor-accessibility.spec.ts',
    'toolbar-icons.spec.ts',
    'drawing-snap.spec.ts',
    'text-selection.spec.ts',
  ],
  retries: 1,
  workers: 1,
  reporter: process.env.CI ? [['list'], ['github']] : 'list',
  use: { baseURL: 'http://127.0.0.1:1422', viewport: { width: 1440, height: 1000 } },
  webServer: {
    command:
      'pnpm exec vite preview --config apps/editor/vite.config.ts --host 127.0.0.1 --port 1422 --strictPort',
    url: 'http://127.0.0.1:1422',
    reuseExistingServer: false,
  },
});
