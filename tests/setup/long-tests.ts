import { beforeEach } from 'vitest';
import { getFn, setFn } from 'vitest/suite';

// Vitest's worker waits at most 60 s for replies to its progress messages. A
// synchronous test that blocks longer than that, which the artwork-budget
// suites legitimately do on slower machines, makes the reply arrive after the
// worker's deadline and fails the run ("Timeout calling onTaskUpdate") even
// though every test passed. Tests that declare a long timeout (60 s or more)
// therefore start their body only once every progress message sent so far has
// its reply.
//
// This has to happen inside the test function, not in a beforeEach hook: the
// runner reports "before-hook-end" after the hooks return, and that message
// leaves right before the body starts. Progress messages are also throttled to
// one send per 100 ms, so wait out that window, then for the replies.
//
// The same deadline also breaks files made of many short synchronous tests.
// Between them the runner awaits only microtasks, so the worker never returns
// to the event loop and never reads the replies: a file of 723 such tests kept
// the loop busy for over 100 s, and when it finally yielded the expired
// deadlines fired before the waiting replies were read. So the worker also
// passes through a full event-loop turn (timers, then I/O, then check) at
// least once a second between tests.
const THROTTLE_MS = 100;
const YIELD_EVERY_MS = 1_000;
// Tests may install fake timers; these waits must use the real clock and timers.
const realSetTimeout = globalThis.setTimeout;
const realSetImmediate = globalThis.setImmediate;
const now = performance.now.bind(performance);
type WorkerState = { rpc?: object };
// Vitest's own rpc proxy answers every property name with a callable, so the
// wrapped proxy is remembered here rather than tagged on the rpc object.
const TRACKED = Symbol.for('splash-animator.tracked-rpc-replies');
const scope = globalThis as typeof globalThis & {
  __vitest_worker__?: WorkerState;
  [TRACKED]?: { rpc: object; replies: Set<Promise<unknown>> };
};
const state = scope.__vitest_worker__;
if (state?.rpc && scope[TRACKED]?.rpc !== state.rpc) {
  const replies = new Set<Promise<unknown>>();
  // The runner reads `rpc` from the worker state on every call, so this proxy
  // sees each request and records its reply promise until it settles.
  const tracked = new Proxy(state.rpc, {
    get(target, key) {
      const value: unknown = Reflect.get(target, key);
      if (typeof value !== 'function') return value;
      return (...args: unknown[]) => {
        const result: unknown = value(...args);
        if (result instanceof Promise) {
          replies.add(result);
          const done = () => replies.delete(result);
          result.then(done, done);
        }
        return result;
      };
    },
  });
  state.rpc = tracked;
  scope[TRACKED] = { rpc: tracked, replies };
}
const pending = scope[TRACKED]?.replies;

async function drainProgressReplies() {
  await new Promise((resolve) => realSetTimeout(resolve, THROTTLE_MS + 10));
  while (pending?.size) await Promise.allSettled([...pending]);
}

let lastYield = now();
beforeEach(async () => {
  if (now() - lastYield < YIELD_EVERY_MS) return;
  await new Promise((resolve) => realSetTimeout(resolve, 0));
  await new Promise((resolve) => realSetImmediate(resolve));
  lastYield = now();
});

// The fast tier (`vitest --mode fast`, see vitest.config.ts) skips the long
// tests. They are few but take most of the suite's CPU time; the full run
// (`pnpm test`) keeps them.
const skipLong = process.env.SPLASH_SKIP_LONG_TESTS === '1';

beforeEach((context) => {
  const task = context.task;
  if ((task.timeout ?? 0) < 60_000) return;
  if (skipLong) return context.skip('long test: run pnpm test to include it');
  const body = getFn(task);
  setFn(task, async () => {
    await drainProgressReplies();
    return body();
  });
  return () => setFn(task, body);
});
