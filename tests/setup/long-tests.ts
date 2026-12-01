import { beforeEach } from 'vitest';

// Vitest's worker waits at most 60 s for replies to its progress messages. A
// synchronous test that blocks longer than that, which the artwork-budget
// suites legitimately do on slower machines, makes the reply arrive after the
// worker's deadline and fails the run even though every test passed. Tests
// that declare a long timeout first give the worker a moment to receive the
// replies to messages sent before they start.
beforeEach(async (context) => {
  if ((context.task.timeout ?? 0) >= 60_000) await new Promise((resolve) => setTimeout(resolve, 50));
});
