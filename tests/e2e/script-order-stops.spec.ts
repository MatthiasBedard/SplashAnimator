import { test, expect } from '@playwright/test';
import fs from 'node:fs/promises';
import { transformWithEsbuild } from 'vite';
test('numeric mixed predicates use real isolated runtime and preserve atomic replay', async ({
  page,
}) => {
  const files = await Promise.all(
      ['timeline', 'isolated-frame', 'session'].map((name) =>
        fs.readFile('packages/scripting/src/' + name + '.ts', 'utf8'),
      ),
    ),
    input =
      files
        .map((source) => source.replace(/^import[^\n]+\n/gm, ''))
        .join('\n')
        .replace(/export /g, '') + '\nObject.assign(window,{createScriptSession});',
    compiled = await transformWithEsbuild(input, 'numeric-session-test.ts', {
      loader: 'ts',
      target: 'es2022',
      minify: true,
    });
  await page.goto('/');
  await page.addScriptTag({ content: compiled.code });
  const result = await page.evaluate(async () => {
    const session = (
        window as unknown as {
          createScriptSession: typeof import('../../packages/scripting/src/session').createScriptSession;
        }
      ).createScriptSession(
        { duration: 4, fps: 24, seed: 8 },
        [
          { frame: 0, source: 'state.n+=2;state.random=runtime.random();' },
          { frame: 1, source: 'state.n+=2;' },
          { frame: 2, source: 'throw Error("later failure");' },
        ],
        { n: 0 },
        'entry',
      ),
      initial = session.checkpoint(),
      options = {
        stopWhenState: [
          { path: ['n'], comparison: 'gte' as const, value: 3 },
          { path: ['n'], equals: 4 },
        ],
        events: [
          { tick: 0, data: { key: 'used' } },
          { tick: 2, data: { key: 'unused' } },
        ],
      };
    const first = await session.runWithPresentation(4, options),
      held = await session.runWithPresentation(
        3,
        options.stopWhenState ? { stopWhenState: options.stopWhenState } : {},
      );
    let failure = '';
    try {
      await session.run(1);
    } catch (e) {
      failure = String(e);
    }
    const after = session.checkpoint();
    session.restore(initial);
    const replay = await session.runWithPresentation(4, options);
    return { first, held, failure, after, replay };
  });
  expect(result.first.stoppedOnState).toEqual([0, 1]);
  expect(result.first.checkpoint.state.n).toBe(4);
  expect(result.first.events).toEqual([{ tick: 0, data: { key: 'used' } }]);
  expect(result.held.presentation).toHaveLength(1);
  expect(result.failure).toContain('later failure');
  expect(result.after).toEqual(result.first.checkpoint);
  expect(result.replay).toEqual(result.first);
  await expect(page.locator('iframe[title="Isolated script frame"]')).toHaveCount(0);
});
