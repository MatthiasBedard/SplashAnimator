import { defineConfig } from 'vitest/config';
// Several suites build full artwork-budget projects. Shared CI runners are slower
// and more variable than a developer machine, so the default deadline is generous.
// Tests that need over 30 s declare their own timeout (60 s or more), which also
// opts them into the worker pause in tests/setup/long-tests.ts.
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    testTimeout: 30_000,
    hookTimeout: 60_000,
    setupFiles: ['tests/setup/long-tests.ts'],
  },
});
