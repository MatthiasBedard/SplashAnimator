import { defineConfig } from 'vitest/config';
import { tweenRuntime } from './packages/export-web/tween-runtime-plugin';
import { splashPlayer } from './packages/player/player-plugin';
// Several suites build full artwork-budget projects. Shared CI runners are slower
// and more variable than a developer machine, so the default deadline is generous.
// Tests that need over 30 s declare their own timeout (60 s or more), which also
// opts them into the worker pause in tests/setup/long-tests.ts.
//
// `--mode fast` (pnpm test:fast / test:changed) skips those long tests for quick
// feedback while editing. They are about 40 tests but most of the suite's CPU
// time. `pnpm test` (no mode) still runs everything and is the required check.
export default defineConfig(({ mode }) => ({
  plugins: [tweenRuntime(), splashPlayer()],
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    testTimeout: 30_000,
    hookTimeout: 60_000,
    setupFiles: ['tests/setup/long-tests.ts'],
    env: mode === 'fast' ? { SPLASH_SKIP_LONG_TESTS: '1' } : {},
  },
}));
