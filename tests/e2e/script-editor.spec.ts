import { sourceEditor, fillSource, expectSource } from './monaco-source';
import { expect, test, type Page } from '@playwright/test';
import { newProject } from '../../packages/document/src';
import { NodeDirectoryStore, createDirectory } from '../../packages/document/src/node-store';

async function openEditorFromStartup(page: Page) {
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  const open = page.getByRole('button', { name: 'Open editor', exact: true });
  const menu = page.getByRole('navigation', { name: 'Application menu' });
  await expect(open.or(menu)).toBeVisible({ timeout: 15_000 });
  if (await open.isVisible()) await open.click();
}

async function reopenScriptEditor(page: Page) {
  await expect(page.getByRole('tab', { name: 'Script Editor', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Window', exact: true }).click();
  await page.getByRole('button', { name: 'Script Editor', exact: true }).click();
}

async function removeScriptDockTab(page: Page) {
  await page.getByRole('tab', { name: 'Script Editor', exact: true }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Remove tab', exact: true }).click();
}

async function setup(page: Page, source: string | null = 'stop();') {
  const errors: string[] = [],
    workers: { url: string; closed: boolean }[] = [],
    requests: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (r) => requests.push(r.url()));
  page.on('worker', (worker) => {
    const item = { url: worker.url(), closed: false };
    workers.push(item);
    worker.on('close', () => (item.closed = true));
  });
  await openEditorFromStartup(page);
  expect(requests.some(url => /source-code-editor|language-worker/.test(url))).toBe(false);
  await page.getByRole('button', { name: 'Control', exact: true }).click();
  await page.getByRole('button', { name: 'Check frame TypeScript…', exact: true }).click();
  const d = page.getByRole('dialog', { name: 'Check frame TypeScript', exact: true });
  if (source !== null) await fillSource(sourceEditor(d), source);
  const before = await page.evaluate(() => localStorage.getItem('splash-recovery-v1'));
  return { d, before, workers, requests, errors };
}
async function code(page: Page, d: ReturnType<Page['getByRole']>) {
  const input = d.getByRole('textbox', { name: 'Frame source code editor', exact: true });
  await expect(input).toBeVisible();
  return input;
}
test('Monaco is lazy, completes typed timeline capabilities and closes its language worker', async ({
  page,
}) => {
  const f = await setup(page, 'goto');
  const input = await code(page, f.d);
  await input.focus();
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Control+Space');
  const suggestion = f.d.getByRole('listitem', { name: /gotoAndStop/ });
  await expect(suggestion).toBeVisible();
  await suggestion.click();
  await page.keyboard.press('Escape');
  await expectSource(sourceEditor(f.d), 'gotoAndStop');
  await f.d.getByRole('button', {name:'Close dialog', exact:true}).click();
  await expect.poll(() => f.workers.filter((w) => !w.closed).length).toBe(0);
  expect(f.workers.some((w) => /language-worker/.test(w.url))).toBe(true);
  expect(await page.evaluate(() => localStorage.getItem('splash-recovery-v1'))).toBe(f.before);
  expect(f.errors).toEqual([]);
});
test('Monaco suggests core JavaScript and TypeScript as you type', async ({ page }) => {
  const f = await setup(page, '');
  const input = await code(page, f.d);
  await input.focus();
  await page.keyboard.insertText('parseI');
  const global = f.d.getByRole('listitem', { name: /parseInt/ });
  await expect(global).toBeVisible();
  await global.click();
  await page.keyboard.press('Escape');
  await expectSource(sourceEditor(f.d), 'parseInt');

  const complete = async (source: string, name: RegExp) => {
    await fillSource(sourceEditor(f.d), source);
    await input.focus();
    await page.keyboard.press('Control+End');
    await page.keyboard.press('Control+Space');
    await expect(f.d.getByRole('listitem', { name })).toBeVisible();
    await page.keyboard.press('Escape');
  };
  await complete('Array.', /from/);
  await complete('const scores = new Map<string, number>();\nscores.', /size/);
  await complete('const stringEnds = "Start".at', /at/);
  await complete('const names: Recor', /Record/);
  await fillSource(sourceEditor(f.d), 'const scores: Record<string, number> = Object.fromEntries([["a", 1]]);\nvar lastValue = Array.from(new Set([scores.a ?? 0, 3])).at(-1) ?? 0;');
  await f.d.getByRole('button', { name: 'Check TypeScript', exact: true }).click();
  await expect(f.d.getByRole('status')).toHaveText('No type errors. Source was not executed.');
  await fillSource(sourceEditor(f.d), 'alert("Hello");');
  await f.d.getByRole('button', { name: 'Check TypeScript', exact: true }).click();
  await expect(f.d.getByRole('button', { name: /Cannot find name 'alert'/ })).toBeVisible();
  await f.d.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await expect.poll(() => f.workers.filter(worker => !worker.closed).length).toBe(0);
  expect(f.errors).toEqual([]);
});

test('Monaco preserves text through editing and local undo and explicit type checks', async ({
  page,
}) => {
  const f = await setup(page, 'const emoji="😀";\nstop();'),
    input = await code(page, f.d);
  await input.focus();
  await page.keyboard.press('Control+End');
  await page.keyboard.insertText('x');
  await page.keyboard.press('Control+z');
  await expectSource(sourceEditor(f.d),
    'const emoji="😀";\nstop();',
  );
  await code(page, f.d);
  await f.d.getByRole('button', { name: 'Check TypeScript', exact: true }).click();
  await expect(f.d.getByRole('status')).toHaveText('No type errors. Source was not executed.');
  await f.d.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await expect.poll(() => f.workers.filter((w) => !w.closed).length).toBe(0);
  expect(await page.evaluate(() => localStorage.getItem('splash-recovery-v1'))).toBe(f.before);
  expect(f.errors).toEqual([]);
});
test('Monaco uses authoritative source diagnostics and navigation without executing code', async ({
  page,
}) => {
  const f = await setup(page, 'const n: number=1;\ngotoAndStop(false);');
  await code(page, f.d);
  await expect(f.d.getByLabel('Code editor status', { exact: true })).toContainText(
    '1 source diagnostic',
  );
  await f.d.getByRole('button', { name: 'Check TypeScript', exact: true }).click();
  await f.d.getByRole('button', { name: /Line 2, column/ }).click();
  const input = f.d.getByRole('textbox', { name: 'Frame source code editor', exact: true });
  await expect(input).toBeFocused();
  await fillSource(sourceEditor(f.d), 'throw Error("source must never run");');
  await code(page, f.d);
  await expect(f.d.getByLabel('Code editor status', { exact: true })).toHaveText(
    'Code editor ready. Source was not executed.',
  );
  await f.d.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await expect.poll(() => f.workers.filter((w) => !w.closed).length).toBe(0);
  expect(f.errors).toEqual([]);
  expect(await page.evaluate(() => localStorage.getItem('splash-recovery-v1'))).toBe(f.before);
});

// One language worker serves every open script. A newer request no longer replaces it.
for (const action of ['close'] as const)
  test(`Monaco ${action} cancels a pending language worker without stale diagnostics`, async ({
    page,
  }) => {
    await page.route('**/assets/language-worker-*.js', (route) =>
      route.fulfill({ contentType: 'text/javascript', body: 'while(true){}' }),
    );
    const f = await setup(page, 'timeline.bad();'),
      input = await code(page, f.d);
    await expect.poll(() => f.workers.length).toBe(1);
    await expect(input).toBeVisible();
    await f.d.getByRole('button', { name: 'Close dialog', exact: true }).click();
    await expect.poll(() => f.workers.filter((w) => !w.closed).length).toBe(0);
    expect(await page.evaluate(() => localStorage.getItem('splash-recovery-v1'))).toBe(f.before);
    expect(f.errors).toEqual([]);
  });

test('Monaco worker failure keeps editable source and permits a fresh reopen', async ({ page }) => {
  await page.route('**/assets/language-worker-*.js', (route) =>
    route.fulfill({ contentType: 'text/javascript', body: 'throw Error("worker load failure");' }),
  );
  const f = await setup(page),
    input = await code(page, f.d);
  await expect(input).toBeVisible();
  await expect(f.d.getByLabel('Code editor status', { exact: true })).toContainText(
    'Script help could not start',
  );
  await page.unroute('**/assets/language-worker-*.js');
  await expectSource(sourceEditor(f.d), 'stop();');
  await f.d.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await page.getByRole('button', { name: 'Control', exact: true }).click();
  await page.getByRole('button', { name: 'Check frame TypeScript…', exact: true }).click();
  await code(page,f.d);
  await expect(f.d.getByLabel('Code editor status', { exact: true })).toHaveText(
    'Code editor ready. Source was not executed.',
  );
  await f.d.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await expect.poll(() => f.workers.filter((w) => !w.closed).length).toBe(0);
  expect(await page.evaluate(() => localStorage.getItem('splash-recovery-v1'))).toBe(f.before);
  expect(f.errors).toEqual([]);
});

test('Monaco language deadline terminates a hanging worker while retaining source', async ({
  page,
}) => {
  await page.route('**/assets/language-worker-*.js', (route) =>
    route.fulfill({ contentType: 'text/javascript', body: 'while(true){}' }),
  );
  // The first answer may wait for the compiler to load, so the deadline is half a minute.
  test.setTimeout(120_000);
  const f = await setup(page);
  await code(page, f.d);
  await expect(f.d.getByLabel('Code editor status', { exact: true })).toContainText('Script help took too long', {
    timeout: 45_000,
  });
  await expect.poll(() => f.workers.filter((w) => !w.closed).length).toBe(0);
  await expectSource(sourceEditor(f.d), 'stop();');
  expect(await page.evaluate(() => localStorage.getItem('splash-recovery-v1'))).toBe(f.before);
  expect(f.errors).toEqual([]);
});

test('Monaco coalesces typing into one frame edit on close with exact Undo Redo and reopen', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await openEditorFromStartup(page);
  const open = async () => {
    await page.getByRole('button', { name: 'Control', exact: true }).click();
    await page.getByRole('button', { name: 'Edit current frame source…', exact: true }).click();
  };
  await open();
  const d = page.getByRole('dialog', { name: 'Edit frame source', exact: true });
  const input = await code(page, d);
  const before = await page.evaluate(() => localStorage.getItem('splash-recovery-v1'));
  const source = 'const n: number = 3;\nvar nValue=n; stop();';
  await input.focus();
  await page.keyboard.insertText(source.slice(0, 20));
  await page.keyboard.insertText(source.slice(20));
  expect(await page.evaluate(() => localStorage.getItem('splash-recovery-v1'))).toBe(before);
  await d.getByRole('button', { name: 'Close dialog', exact: true }).evaluate(button => (button as HTMLButtonElement).click());
  const read = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project);
  const saved = await read();
  expect(saved.frameScripts).toEqual([{ frame: 0, source, layerId: saved.layers[0].id }]);
  await page.getByLabel('Drawing stage').focus();
  await page.keyboard.press('Control+z');
  await expect.poll(async () => (await read()).frameScripts).toBeUndefined();
  await page.keyboard.press('Control+Shift+z');
  await expect.poll(read).toEqual(saved);
  await open();
  await expectSource(sourceEditor(d), source);
  await code(page, d);
  await d.getByRole('button', { name: 'Remove frame source', exact: true }).click();
  await expect.poll(async () => (await read()).frameScripts).toBeUndefined();
  await d.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await page.getByLabel('Drawing stage').focus();
  await page.keyboard.press('Control+z');
  await expect.poll(read).toEqual(saved);
  expect(errors).toEqual([]);
});

test('Monaco preserves saved CRLF source on no-op Apply and subsequent editing', async ({
  page,
}) => {
  const p = newProject(),
    source = 'const emoji="😀";\r\nstop();';
  p.frameScripts = [{ frame: 0, source }];
  await page.addInitScript(
    (p) =>
      localStorage.setItem(
        'splash-recovery-v1',
        JSON.stringify({ project: p, folder: null, manifest: null }),
      ),
    p,
  );
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await page.getByRole('button', { name: 'Control', exact: true }).click();
  await page.getByRole('button', { name: 'Edit current frame source…', exact: true }).click();
  const d = page.getByRole('dialog', { name: 'Edit frame source', exact: true }),
    before = await page.evaluate(() => localStorage.getItem('splash-recovery-v1')),
    input = await code(page, d);
  await d.getByRole('button', { name: 'Apply frame source', exact: true }).click();
  expect(await page.evaluate(() => localStorage.getItem('splash-recovery-v1'))).toBe(before);
  await input.focus();
  await page.keyboard.press('Control+End');
  await page.keyboard.insertText('\nvar nValue=1;');
  await d.getByRole('button', { name: 'Apply frame source', exact: true }).click();
  const actual = await page.evaluate(
    () => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project.frameScripts[0].source,
  );
  expect(actual).toBe(source + '\r\nvar nValue=1;');
});

test('closing while Monaco loads cannot create a late editor or worker', async ({ page }) => {
  let held: import('@playwright/test').Route | undefined;
  await page.route('**/assets/source-code-editor-*.js', async (route) => {
    held = route;
  });
  const f = await setup(page,null);
  await expect.poll(() => !!held).toBe(true);
  await f.d.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await held!.continue();
  await page.waitForLoadState('networkidle');
  expect(f.workers).toHaveLength(0);
  await page.unroute('**/assets/source-code-editor-*.js');
  await page.getByRole('button', { name: 'Control', exact: true }).click();
  await page.getByRole('button', { name: 'Check frame TypeScript…', exact: true }).click();
  await code(page, f.d);
  await expect(f.d.getByLabel('Code editor status', { exact: true })).toHaveText(
    'Code editor ready. Source was not executed.',
  );
  await f.d.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await expect.poll(() => f.workers.filter((w) => !w.closed).length).toBe(0);
  expect(f.errors).toEqual([]);
});

test('Monaco module failure shows a load error without another editor', async ({
  page,
}) => {
  await page.route('**/assets/source-code-editor-*.js', (route) => route.abort());
  const f = await setup(page,null);
  await expect(f.d.getByLabel('Code editor status', { exact: true })).toContainText('Monaco could not load');
  await expect(sourceEditor(f.d)).toHaveCount(0);
  await expect(f.d.getByRole('button', { name: 'Check TypeScript', exact: true })).toBeDisabled();
  expect(await page.evaluate(() => localStorage.getItem('splash-recovery-v1'))).toBe(f.before);
  expect(f.errors).toEqual([]);
});

for (const docked of [false, true]) test(`Monaco keeps an oversized frame draft open on ${docked ? 'tab removal' : 'close'} and accepts a corrected retry`, async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Control', exact: true }).click();
  await page.getByRole('button', { name: 'Edit current frame source…', exact: true }).click();
  const d = page.getByRole('dialog', { name: 'Edit frame source', exact: true }),
    before = await page.evaluate(() => localStorage.getItem('splash-recovery-v1')),
    source = 'é'.repeat(131073);
  if (docked) await d.getByLabel('Script editor location').selectOption('timeline');
  const input = await code(page, d);
  await input.focus();
  await input.evaluate((element, text) => {
    const data = new DataTransfer();
    data.setData('text/plain', text);
    element.dispatchEvent(
      new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: data }),
    );
  }, source);
  const close = () => docked ? removeScriptDockTab(page) : d.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await close();
  await expect(d.getByRole('button', { name: 'Discard frame draft and close' })).toBeVisible();
  await expect(d.getByLabel('Frame save status')).toContainText('frame script');
  expect(await page.evaluate(() => localStorage.getItem('splash-recovery-v1'))).toBe(before);
  await expectSource(sourceEditor(d), source);
  await fillSource(sourceEditor(d), 'const unfinished =');
  await close();
  await expect(d).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => {
    const project = JSON.parse(localStorage.getItem('splash-recovery-v1')!).project;
    return project.frameScripts?.[0]?.layerId === project.layers[0].id ? project.frameScripts[0].source : null;
  })).toBe('const unfinished =');
});

test('Monaco blur save rejects an actual intervening document Undo and retains the draft', async ({
  page,
}) => {
  await page.goto('/');
  const open = async () => {
    await page.getByRole('button', { name: 'Control', exact: true }).click();
    await page.getByRole('button', { name: 'Edit current frame source…', exact: true }).click();
  };
  await open();
  const d = page.getByRole('dialog', { name: 'Edit frame source', exact: true });
  await fillSource(sourceEditor(d), 'var originalValue=true;');
  await d.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await open();
  const input = await code(page, d);
  await input.focus();
  await page.keyboard.press('Control+a');
  await page
    .getByRole('button', { name: 'Edit', exact: true })
    .evaluate((button) => (button as HTMLButtonElement).click());
  await page
    .getByRole('button', { name: /^Undo Apply frame source/ })
    .evaluate((button) => (button as HTMLButtonElement).click());
  const read = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project);
  await expect.poll(async () => (await read()).frameScripts).toBeUndefined();
  const original = await read();
  await fillSource(sourceEditor(d), 'var candidateValue=true;');
  await d.getByRole('button', { name: 'Check TypeScript', exact: true }).focus();
  await expect(d.getByLabel('Frame save status')).toContainText('Frame source changed');
  await expect(d.getByRole('button', { name: 'Apply frame source', exact: true }))
    .toHaveAccessibleDescription(/Frame source changed/);
  expect(await read()).toEqual(original);
  await d.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await expectSource(sourceEditor(d), 'var candidateValue=true;');
  await d.getByRole('button', { name: 'Discard frame draft and close' }).click();
  await expect(d).toHaveCount(0);
  expect(await read()).toEqual(original);
  await page.getByLabel('Drawing stage').focus();
  await page.keyboard.press('Control+Shift+z');
  await expect
    .poll(async () => (await read()).frameScripts)
    .toEqual([{ frame: 0, source: 'var originalValue=true;' }]);
});

test('the script check supports keyboard dismissal and diagnostic navigation', async ({ page }) => {
  const project = newProject();
  const source = '// Authored frame\nconst count: number = "bad";';
  project.duration = 2;
  project.frameScripts = [{ frame: 1, source }];
  await page.addInitScript(project => localStorage.setItem('splash-recovery-v1',
    JSON.stringify({ project, folder: null, manifest: null })), project);
  await openEditorFromStartup(page);
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const recovery = () => page.evaluate(() => localStorage.getItem('splash-recovery-v1'));
  const before = await recovery();
  const control = page.getByRole('button', { name: 'Control', exact: true });
  const item = page.getByRole('button', { name: 'Check scripts…', exact: true });
  const open = async () => {
    await control.press('ArrowDown');
    // Down to the command, however many the Control menu has above it.
    for (let i = 0; i < 16 && !await item.evaluate(element => element === document.activeElement); i++) await page.keyboard.press('ArrowDown');
    await expect(item).toBeFocused();
    await page.keyboard.press('Enter');
  };
  const dialog = page.getByRole('dialog', { name: 'Check scripts', exact: true });
  const again = dialog.getByRole('button', { name: 'Check again', exact: true });
  await open();
  await expect(again).toBeFocused();
  await expect(dialog.getByRole('status')).toHaveText('1 problem.', { timeout: 60_000 });
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(control).toBeFocused();

  await open();
  const diagnostic = dialog.getByRole('button', { name: /^Scene 1, frame 2, line 2: Type 'string'/ });
  await expect(diagnostic).toBeVisible({ timeout: 60_000 });
  await page.keyboard.press('Tab');
  await expect(diagnostic).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  const editor = page.getByRole('dialog', { name: 'Edit frame source', exact: true });
  await expectSource(sourceEditor(editor), source);
  await expect(sourceEditor(editor)).toBeFocused();
  expect(await recovery()).toBe(before);
});

test('frame save feedback distinguishes pending edits, applied source and diagnostics', async ({
  page,
}) => {
  await openEditorFromStartup(page);
  await page.getByRole('button', { name: 'Control', exact: true }).click();
  await page.getByRole('button', { name: 'Edit current frame source…', exact: true }).click();
  const d = page.getByRole('dialog', { name: 'Edit frame source', exact: true }),
    input = await code(page, d),
    source = 'const unfinished: =';
  const feedback = d.getByLabel('Frame save status', { exact: true });
  const check = d.getByRole('button', { name: 'Check TypeScript', exact: true });
  const apply = d.getByRole('button', { name: 'Apply frame source', exact: true });
  await expect(feedback).toBeEmpty();
  await expect(feedback).toHaveAttribute('aria-live', 'polite');
  await feedback.evaluate(node => {
    let updates = 0;
    new MutationObserver(() => node.setAttribute('data-announcement-updates', String(++updates)))
      .observe(node, { childList: true, characterData: true, subtree: true });
  });
  await input.focus();
  await page.keyboard.insertText(source.slice(0, -2));
  await page.keyboard.insertText(source.slice(-2));
  await expect(feedback).toHaveAttribute('data-announcement-updates', '1');
  await expect(d.getByLabel('Code editor status', { exact: true })).toContainText(
    'source diagnostic',
  );
  await expect(feedback).toHaveText('Frame changes pending.');
  await expect(apply).toHaveAccessibleDescription(/^Frame changes pending\./);
  await check.focus();
  await expect(feedback).toHaveText('Frame changes applied.');
  await expect(apply).toHaveAccessibleDescription(/^Frame changes applied\./);
  await check.click();
  await expect(d.getByRole('status')).toContainText('diagnostic');
  await expect(feedback).toHaveText('Frame changes applied.');
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project);
  expect(saved.frameScripts).toEqual([{ frame: 0, source, layerId: saved.layers[0].id }]);
});

test('Monaco keyboard users can indent undo and move focus out of the editor', async ({ page }) => {
  const f = await setup(page),
    input = await code(page, f.d);
  await input.focus();
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Control+z');
  await page.keyboard.press('Control+m');
  await page.keyboard.press('Tab');
  await expect(f.d.getByRole('button', { name: 'Check TypeScript', exact: true })).toBeFocused();
  await expectSource(sourceEditor(f.d), 'stop();');
  expect(f.errors).toEqual([]);
});

test('Monaco preserves a source BOM and projects raw diagnostic coordinates onto the model', async ({
  page,
}) => {
  const p = newProject(),
    source = '\uFEFFgotoAndStop(false);';
  p.frameScripts = [{ frame: 0, source }];
  await page.addInitScript(
    (p) =>
      localStorage.setItem(
        'splash-recovery-v1',
        JSON.stringify({ project: p, folder: null, manifest: null }),
      ),
    p,
  );
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await page.getByRole('button', { name: 'Control', exact: true }).click();
  await page.getByRole('button', { name: 'Edit current frame source…', exact: true }).click();
  const d = page.getByRole('dialog', { name: 'Edit frame source', exact: true }),
    before = await page.evaluate(() => localStorage.getItem('splash-recovery-v1'));
  await code(page, d);
  await d.getByRole('button', { name: 'Apply frame source', exact: true }).click();
  expect(await page.evaluate(() => localStorage.getItem('splash-recovery-v1'))).toBe(before);
  await d.getByRole('button', { name: 'Check TypeScript', exact: true }).click();
  await d.getByRole('button', { name: /Line 1, column/ }).click();
  await page.keyboard.insertText('X');
  await d.getByRole('button', { name: 'Apply frame source', exact: true }).click();
  const index = source.indexOf('false');
  const actual = await page.evaluate(
    () => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project.frameScripts[0].source,
  );
  expect(actual).toBe(source.slice(0, index) + 'X' + source.slice(index + 1));
  expect(actual.charCodeAt(0)).toBe(0xfeff);
});

test('Monaco keeps completed composition in the frame draft until leaving the editor', async ({ page }) => {
  const project = newProject();
  project.frameScripts = [{ frame: 0, source: 'var firstValue = true;\n// ' }];
  await page.addInitScript((project) => localStorage.setItem('splash-recovery-v1',
    JSON.stringify({ project, folder: null, manifest: null })), project);
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const before = await page.evaluate(() => localStorage.getItem('splash-recovery-v1'));
  await page.getByRole('button', { name: 'Control', exact: true }).click();
  await page.getByRole('button', { name: 'Edit current frame source…', exact: true }).click();
  const panel = page.getByRole('dialog', { name: 'Edit frame source', exact: true });
  const editor = sourceEditor(panel);
  const apply = panel.getByRole('button', { name: 'Apply frame source', exact: true });
  const check = panel.getByRole('button', { name: 'Check TypeScript', exact: true });
  const workers = () => page.workers().filter((worker) => /language-worker(?:[-.])/.test(worker.url()));
  await editor.press('Control+End');
  await expect.poll(() => workers().length).toBe(1);
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('Input.imeSetComposition', { text: 'にほん', selectionStart: 3, selectionEnd: 3 });
    await expect(panel.locator('.view-lines:visible')).toContainText('にほん');
    await expect(apply).toBeDisabled();
    await expect(check).toBeDisabled();
    // Past the language service's 300 ms debounce while the IME is still open.
    await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 400)));
    expect(await page.evaluate(() => localStorage.getItem('splash-recovery-v1'))).toBe(before);
    await cdp.send('Input.insertText', { text: '日本語' });
    await expect(apply).toBeEnabled();
    await expect.poll(() => workers().length).toBe(1);
  } finally {
    await cdp.detach();
  }
  expect(await page.evaluate(() => localStorage.getItem('splash-recovery-v1'))).toBe(before);
  const expected = project.frameScripts[0].source + '日本語';
  await expectSource(editor, expected);
  await panel.getByLabel('Script editor location').selectOption('timeline');
  await expectSource(editor, expected);
  await expect.poll(() => page.evaluate(() =>
    JSON.parse(localStorage.getItem('splash-recovery-v1')!).project.frameScripts[0].source)).toBe(expected);
  await removeScriptDockTab(page);
  await expect.poll(() => workers().length).toBe(0);
  await page.getByLabel('Drawing stage', { exact: true }).focus();
  await page.keyboard.press('Control+z');
  await expect.poll(() => page.evaluate(() => localStorage.getItem('splash-recovery-v1'))).toBe(before);
});

test('script dock tabs expose one keyboard stop and named panels', async ({ page }) => {
  const { d, before } = await setup(page, 'const draft =');
  for (const dock of ['canvas', 'timeline']) {
    await d.getByLabel('Script editor location').selectOption(dock);
    const name = dock === 'canvas' ? 'Canvas' : 'Timeline';
    const tabs = page.getByRole('tablist', { name: dock + ' workspace', exact: true });
    const script = tabs.getByRole('tab', { name: 'Script Editor', exact: true });
    const artwork = tabs.getByRole('tab', { name, exact: true });
    await expect(script).toHaveAttribute('tabindex', '0');
    await expect(artwork).toHaveAttribute('tabindex', '-1');
    await expect(script).toHaveAttribute('aria-controls', dock + '-script-panel');
    await expect(artwork).toHaveAttribute('aria-controls', dock + '-workspace-panel');
    await expect(page.getByRole('tabpanel', { name: 'Script Editor', exact: true })).toBeVisible();
    await script.focus();
    await script.press('Home');
    await expect(artwork).toBeFocused();
    await expect(artwork).toHaveAttribute('aria-selected', 'true');
    await expect(artwork).toHaveAttribute('tabindex', '0');
    await expect(script).toHaveAttribute('tabindex', '-1');
    await expect(page.getByRole('tabpanel', { name, exact: true })).toBeVisible();
    await expect(d).toBeHidden();
    await artwork.press('ArrowLeft');
    await expect(script).toBeFocused();
    await expectSource(sourceEditor(d), 'const draft =');
    await script.press('ArrowRight');
    await expect(artwork).toBeFocused();
    await artwork.press('End');
    await expect(script).toBeFocused();
    await expect(script).toHaveAttribute('aria-selected', 'true');
    if (dock === 'timeline') {
      await page.getByRole('button', { name: 'Collapse timeline dock', exact: true }).click();
      await expect(d).toBeHidden();
      await expect(script).toHaveAttribute('aria-selected', 'true');
      await page.getByRole('button', { name: 'Window', exact: true }).click();
      await page.getByRole('button', { name: 'Script Editor', exact: true }).click();
      await expectSource(sourceEditor(d), 'const draft =');
      await expect(page.getByRole('button', { name: 'Collapse timeline dock', exact: true })).toBeVisible();
    }
  }
  expect(await page.evaluate(() => localStorage.getItem('splash-recovery-v1'))).toBe(before);
});

test('hidden frame editor keeps its Monaco model and undo', async ({ page }) => {
  const { d } = await setup(page, 'stop();');
  await d.getByLabel('Script editor location').selectOption('canvas');
  const editor = sourceEditor(d);
  const workers = () => page.workers().filter((worker) => /language-worker(?:[-.])/.test(worker.url()));
  const frameModel = d.locator('.monaco-editor[data-uri*="/script-"]').first();
  await fillSource(editor, 'stop();\nconst draft =');
  await expect.poll(() => workers().length).toBe(1);
  const uri = await frameModel.getAttribute('data-uri');
  await page.getByRole('tab', { name: 'Canvas', exact: true }).click();
  await expect(d).toBeHidden();
  const scriptTab = page.getByRole('tab', { name: 'Script Editor', exact: true });
  await scriptTab.focus();
  await scriptTab.press('Enter');
  await expect(scriptTab).toBeFocused();
  await expect(scriptTab).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('button', { name: 'Play animation', exact: true })).toBeVisible();
  await expect(frameModel).toHaveAttribute('data-uri', uri!);

  await d.getByRole('button', { name: 'New TypeScript file', exact: true }).click();
  await d.getByLabel('New file path').fill('helper');
  await d.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(d.getByRole('textbox', { name: 'scripts/helper.ts', exact: true })).toBeVisible();
  await d.getByRole('tab', { name: 'Scratchpad', exact: true }).click();
  await expect(frameModel).toHaveAttribute('data-uri', uri!);
  await expectSource(editor, 'stop();\nconst draft =');
  await editor.press('Control+z');
  await expectSource(editor, 'stop();');
  await removeScriptDockTab(page);
  await expect(frameModel).toHaveCount(0);
  await expect.poll(() => workers().length).toBe(0);
});

test('Switching frame targets autosaves each source to its own frame', async ({
  page,
}) => {
  const p = newProject();
  p.duration = 2;
  p.frameScripts = [
    { frame: 0, source: 'var firstValue=true;' },
    { frame: 1, source: 'var secondValue=true;' },
  ];
  await page.addInitScript(
    (p) =>
      localStorage.setItem(
        'splash-recovery-v1',
        JSON.stringify({ project: p, folder: null, manifest: null }),
      ),
    p,
  );
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const open = async () => {
    await page
      .getByRole('button', { name: 'Control', exact: true })
      .evaluate((button) => (button as HTMLButtonElement).click());
    await page
      .getByRole('button', { name: 'Edit current frame source…', exact: true })
      .evaluate((button) => (button as HTMLButtonElement).click());
  };
  await open();
  const d = page.getByRole('dialog', { name: 'Edit frame source', exact: true }),
    input = await code(page, d);
  await input.focus();
  await page.keyboard.press('Control+a');
  await page.keyboard.insertText('var updatedValue=true;');
  await page
    .getByRole('button', { name: 'Last frame', exact: true })
    .evaluate((button) => (button as HTMLButtonElement).click());
  await open();
  await expect(d.getByRole('heading', { name: 'TypeScript for main frame 2', exact: true })).toBeVisible();
  await expectSource(sourceEditor(d), 'var secondValue=true;');

  await d.getByRole('tab',{name:/Frame 1/}).click();
  await expectSource(sourceEditor(d), 'var updatedValue=true;');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project.frameScripts)).toEqual([
    { frame: 0, source: 'var updatedValue=true;', layerId: p.layers[0].id },
    { frame: 1, source: 'var secondValue=true;' },
  ]);
});

test('direct frame source commands preserve composition until the original frame is confirmed', async ({ page }) => {
  const project = newProject();
  project.duration = 2;
  project.frameScripts = [{ frame: 0, source: '// first ' }, { frame: 1, source: '// second' }];
  await page.addInitScript(project => localStorage.setItem('splash-recovery-v1',
    JSON.stringify({ project, folder: null, manifest: null })), project);
  await openEditorFromStartup(page);
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  // Deliver the menu command before a compositionend event can reach Monaco.
  async function controlCommand(name: string) {
    await page.getByRole('button', { name: 'Control', exact: true }).dispatchEvent('click', { detail: 1 });
    await page.getByRole('button', { name, exact: true }).evaluate(button => (button as HTMLButtonElement).click());
  }
  await controlCommand('Edit current frame source…');
  const panel = page.getByRole('dialog', { name: 'Edit frame source', exact: true });
  const first = panel.getByRole('heading', { name: 'TypeScript for main frame 1', exact: true });
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project.frameScripts);
  await page.getByRole('button', { name: 'Last frame', exact: true }).evaluate(button => (button as HTMLButtonElement).click());
  await sourceEditor(panel).press('Control+End');
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('Input.imeSetComposition', { text: 'にほん', selectionStart: 3, selectionEnd: 3 });
    const apply = panel.getByRole('button', { name: 'Apply frame source', exact: true });
    await expect(apply).toBeDisabled();
    await controlCommand('Edit current frame source…');
    await expect(first).toBeVisible();
    await controlCommand('Check frame TypeScript…');
    await expect(first).toBeVisible();
    await expect(panel.getByText('Finish entering text in the frame editor before switching files.')).toBeVisible();
    await expect(panel.locator('.view-lines:visible')).toContainText('にほん');
    expect(await saved()).toEqual(project.frameScripts);
    await cdp.send('Input.insertText', { text: '日本語' });
    await expect(apply).toBeEnabled();
  } finally { await cdp.detach(); }
  await controlCommand('Edit current frame source…');
  await expect(panel.getByRole('heading', { name: 'TypeScript for main frame 2', exact: true })).toBeVisible();
  await expectSource(sourceEditor(panel), '// second');
  await expect.poll(saved).toEqual([{ frame: 0, source: '// first 日本語', layerId: project.layers[0].id }, project.frameScripts[1]]);
  await panel.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await page.getByLabel('Drawing stage', { exact: true }).press('Control+z');
  await expect.poll(saved).toEqual(project.frameScripts);
});

test('open script tabs support keyboard navigation, activation and close without changing other frames', async ({ page }) => {
  const p = newProject();
  p.duration = 3;
  p.frameScripts = [0, 1, 2].map(frame => ({ frame, source: '// original frame ' + (frame + 1) }));
  await page.addInitScript(p => localStorage.setItem('splash-recovery-v1',
    JSON.stringify({ project: p, folder: null, manifest: null })), p);
  await page.goto('/');
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await page.getByRole('button', { name: 'Control', exact: true }).click();
  await page.getByRole('button', { name: 'Edit current frame source…', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit frame source', exact: true });
  const files = dialog.getByRole('region', { name: 'Frame scripts', exact: true });
  await files.getByRole('button', { name: 'Frame 2', exact: true }).click();
  await files.getByRole('button', { name: 'Frame 3', exact: true }).click();
  const tabList = dialog.getByRole('tablist', { name: 'Open scripts', exact: true });
  const frameOne = tabList.getByRole('tab', { name: 'Frame 1', exact: true });
  const frameTwo = tabList.getByRole('tab', { name: 'Frame 2', exact: true });
  const frameThree = tabList.getByRole('tab', { name: 'Frame 3', exact: true });
  await expect(frameThree).toHaveAttribute('aria-selected', 'true');
  await frameThree.press('ArrowRight');
  await expect(frameOne).toBeFocused();
  await expect(frameThree).toHaveAttribute('aria-selected', 'true');
  await expect(frameOne).toHaveAttribute('tabindex', '0');
  await expect(frameThree).toHaveAttribute('tabindex', '-1');
  await page.keyboard.press('End');
  await expect(frameThree).toBeFocused();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowRight');
  await expect(frameTwo).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(frameTwo).toHaveAttribute('aria-selected', 'true');
  const pane = dialog.getByRole('tabpanel', { name: 'Frame 2', exact: true });
  await expect(pane).toHaveAttribute('id', (await frameTwo.getAttribute('aria-controls'))!);
  await expect(sourceEditor(pane)).toBeVisible();
  await expect(frameTwo).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(sourceEditor(pane)).toBeFocused();
  await fillSource(sourceEditor(pane), '// edited frame 2');
  const read = () => page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project.frameScripts);
  expect(await read()).toEqual(p.frameScripts);
  await frameThree.focus();
  await page.keyboard.press('Enter');
  await expect(frameThree).toHaveAttribute('aria-selected', 'true');
  await expect.poll(read).toEqual([p.frameScripts![0], { frame: 1, source: '// edited frame 2' }, p.frameScripts![2]]);
  await page.keyboard.press('Delete');
  await expect(frameThree).toHaveCount(0);
  await expect(frameTwo).toBeFocused();
  await expect(frameTwo).toHaveAttribute('aria-selected', 'true');
  await expectSource(sourceEditor(pane), '// edited frame 2');
});

test('a delayed file open keeps unfinished composition in its original frame', async ({ page }) => {
  const project = newProject();
  project.duration = 2;
  project.frameScripts = [{ frame: 0, source: '// first' }, { frame: 1, source: '// second ' }];
  await page.addInitScript(project => localStorage.setItem('splash-recovery-v1',
    JSON.stringify({ project, folder: 'Compose.spl', manifest: null })), project);
  let startRead!: () => void, finishRead!: () => void;
  const readStarted = new Promise<void>(resolve => { startRead = resolve; });
  const allowRead = new Promise<void>(resolve => { finishRead = resolve; });
  await page.route('**/api/projects', async route => {
    const { op } = route.request().postDataJSON();
    if (op === 'read') { startRead(); await allowRead; }
    await route.fulfill({ json: { result: op === 'listScripts' ? ['scripts/slow.ts'] : op === 'read' ? 'const ready = true;' : null } });
  });
  await openEditorFromStartup(page);
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await page.getByRole('button', { name: 'Control', exact: true }).click();
  await page.getByRole('button', { name: 'Edit current frame source…', exact: true }).click();
  const panel = page.getByRole('dialog', { name: 'Edit frame source', exact: true });
  await panel.getByRole('button', { name: 'Frame 2', exact: true }).click();
  const editor = sourceEditor(panel.getByRole('tabpanel'));
  const apply = panel.getByRole('button', { name: 'Apply frame source', exact: true });
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project.frameScripts);
  const cdp = await page.context().newCDPSession(page);
  try {
    await panel.getByRole('button', { name: 'slow.ts', exact: true }).click();
    await readStarted;
    await editor.press('Control+End');
    await cdp.send('Input.imeSetComposition', { text: 'にほん', selectionStart: 3, selectionEnd: 3 });
    await expect(apply).toBeDisabled();
    finishRead();
    const fileTab = panel.getByRole('tab', { name: 'slow.ts', exact: true });
    await expect(fileTab).toHaveAttribute('aria-selected', 'false');
    await expect(panel.getByText('Finish entering text in the frame editor before switching files.')).toBeVisible();
    await expect(panel.locator('.view-lines:visible')).toContainText('にほん');
    expect(await saved()).toEqual(project.frameScripts);
    await cdp.send('Input.insertText', { text: '日本語' });
    await expect(apply).toBeEnabled();
    await fileTab.click();
    await expect(panel.getByRole('textbox', { name: 'scripts/slow.ts', exact: true })).toBeVisible();
    await expect(panel.getByRole('tabpanel')).toContainText('const ready = true;');
    await expect.poll(saved).toEqual([project.frameScripts[0], { frame: 1, source: '// second 日本語' }]);
  } finally {
    finishRead();
    await cdp.detach();
  }
  await panel.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await page.getByLabel('Drawing stage', { exact: true }).press('Control+z');
  await expect.poll(saved).toEqual(project.frameScripts);
});

test('opening a slow project file saves the last frame edit and keeps file edits manual', async ({ page }) => {
  const project = newProject();
  project.duration = 2;
  project.frameScripts = [0, 1].map(frame => ({ frame, source: `// Frame ${frame + 1}` }));
  const license = process.env.SPLASH_TEST_LICENSE;
  await page.addInitScript(({ project, license }) => {
    localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: 'Scripts.spl', manifest: null }));
    if (license) localStorage.setItem('splash-license-v1', license);
  }, { project, license });
  let startRead!: () => void, finishRead!: () => void;
  const readStarted = new Promise<void>(resolve => { startRead = resolve; });
  const allowRead = new Promise<void>(resolve => { finishRead = resolve; });
  const initialFile = 'export const speed = 1;\r\n// Original project file';
  const writes: { expected: string; content: string }[] = [];
  let finishFirstSave!: () => void;
  const allowFirstSave = new Promise<void>(resolve => { finishFirstSave = resolve; });
  await page.route('**/api/projects', async route => {
    const command = route.request().postDataJSON();
    if (command.op === 'read' && command.path === 'scripts/slow.ts') {
      startRead();
      await allowRead;
      await route.fulfill({ json: { result: initialFile } });
    } else if (command.op === 'listScripts') {
      await route.fulfill({ json: { result: ['scripts/slow.ts'] } });
    } else if (command.op === 'commit' && command.path === 'scripts/slow.ts') {
      writes.push({ expected: command.expected, content: command.content });
      if (writes.length === 1) await allowFirstSave;
      await route.fulfill({ json: { result: true } });
    } else {
      await route.fulfill({ json: { result: null } });
    }
  });
  const savedFrames = () => page.evaluate(() =>
    JSON.parse(localStorage.getItem('splash-recovery-v1')!).project.frameScripts);
  await openEditorFromStartup(page);
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await page.getByRole('button', { name: 'Control', exact: true }).click();
  await page.getByRole('button', { name: 'Edit current frame source…', exact: true }).click();
  const panel = page.getByRole('dialog', { name: 'Edit frame source', exact: true });
  await panel.getByRole('button', { name: 'Frame 2', exact: true }).click();
  const frameEditor = sourceEditor(panel.getByRole('tabpanel'));
  await expectSource(frameEditor, '// Frame 2');

  try {
    await panel.getByRole('button', { name: 'slow.ts', exact: true }).click();
    await readStarted;
    await fillSource(frameEditor, '// Edited while the file was loading');
    expect(await savedFrames()).toEqual(project.frameScripts);
  } finally {
    finishRead();
  }
  const fileEditor = panel.getByRole('textbox', { name: 'scripts/slow.ts', exact: true });
  await expect(fileEditor).toBeVisible();
  await expect.poll(savedFrames).toEqual([
    project.frameScripts[0], { frame: 1, source: '// Edited while the file was loading' },
  ]);

  await fileEditor.focus();
  await page.keyboard.press('Control+End');
  const fileDraft = '\r\nexport const draft = true;';
  await page.keyboard.insertText(fileDraft);
  await panel.getByRole('tab', { name: 'Frame 2', exact: true }).click();
  await panel.getByRole('tab', { name: /slow\.ts/ }).click();
  await expect(panel.getByRole('tabpanel')).toContainText('draft');
  const save = panel.getByRole('button', { name: 'Save file', exact: true });
  await expect(save).toBeEnabled();
  expect(writes).toEqual([]);
  await fileEditor.press('Control+s');
  if (license) {
    const shortcutSaved = initialFile + fileDraft;
    const secondSave = shortcutSaved + '\r\n// second save';
    try {
      await expect.poll(() => writes).toEqual([{ expected: initialFile, content: shortcutSaved }]);
      await fileEditor.press('Control+End');
      await page.keyboard.insertText('\r\n// second save');
      await fileEditor.press('Control+s');
      await page.keyboard.insertText('\r\n// still a draft');
    } finally {
      finishFirstSave();
    }
    await expect.poll(() => writes).toEqual([
      { expected: initialFile, content: shortcutSaved },
      { expected: shortcutSaved, content: secondSave },
    ]);
    await save.click();
    await expect.poll(() => writes).toEqual([
      { expected: initialFile, content: shortcutSaved },
      { expected: shortcutSaved, content: secondSave },
      { expected: secondSave, content: secondSave + '\r\n// still a draft' },
    ]);
    await expect(save).toBeDisabled();
  } else {
    await expect(panel.getByRole('status')).toContainText('license');
    expect(writes).toEqual([]);
  }
});

/** Makes the next code editor fail while it is set up, and counts the Monaco views left where it was. */
function failNextMonacoMount(page: Page) {
  return page.evaluateHandle(() => {
    const mounted = new WeakSet(document.querySelectorAll('.monaco-editor'));
    const original = Element.prototype.getClientRects;
    const failed: Element[] = [];
    // The editor asks whether its place is visible right after Monaco has made its view there.
    Element.prototype.getClientRects = function (this: Element) {
      const view = this.querySelector(':scope > .monaco-editor');
      if (!failed.length && view && !mounted.has(view)) {
        failed.push(this);
        Element.prototype.getClientRects = original;
        throw Error('Injected Monaco setup failure');
      }
      return original.call(this);
    };
    return { read: () => ({ injected: failed.length > 0, views: failed[0]?.querySelectorAll('.monaco-editor').length ?? 0 }) };
  });
}

test('a failed frame code mount releases Monaco resources and retries on the original frame', async ({ page }) => {
  const project = newProject();
  project.duration = 2;
  project.frameScripts = [0, 1].map(frame => ({ frame, source: `// Frame ${frame + 1}` }));
  await page.addInitScript(project => localStorage.setItem('splash-recovery-v1',
    JSON.stringify({ project, folder: null, manifest: null })), project);
  await openEditorFromStartup(page);
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await page.getByRole('button', { name: 'Control', exact: true }).click();
  await page.getByRole('button', { name: 'Edit current frame source…', exact: true }).click();
  const panel = page.getByRole('dialog', { name: 'Edit frame source', exact: true });
  await expectSource(sourceEditor(panel.getByRole('tabpanel')), '// Frame 1');
  const probe = await failNextMonacoMount(page);
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project.frameScripts);
  await panel.getByRole('button', { name: 'Frame 2', exact: true }).click();
  await expect.poll(() => probe.evaluate(value => value.read())).toEqual({ injected: true, views: 0 });
  await expect(panel.getByText('Monaco could not load.', { exact: false })).toBeVisible();
  expect(await saved()).toEqual(project.frameScripts);
  await panel.getByRole('button', { name: 'Retry frame editor', exact: true }).press('Enter');
  const input = sourceEditor(panel.getByRole('tabpanel'));
  await expect(input).toBeFocused();
  await expectSource(input, '// Frame 2');
  const text = '// unfinished frame source\nconst value =';
  await fillSource(input, text);
  await panel.getByRole('button', { name: 'Apply frame source', exact: true }).click();
  await expect.poll(saved).toEqual([project.frameScripts[0], { frame: 1, source: text }]);
  await panel.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await expect(panel).toHaveCount(0);
  await expect.poll(() => probe.evaluate(value => value.read())).toEqual({ injected: true, views: 0 });
  await page.getByLabel('Drawing stage', { exact: true }).press('Control+z');
  await expect.poll(saved).toEqual(project.frameScripts);
  await probe.dispose();
});

test('a failed project code mount releases Monaco resources and retries without losing another draft', async ({ page }) => {
  const project = newProject();
  project.frameScripts = [{ frame: 0, source: '// frame source' }];
  await page.addInitScript(project => localStorage.setItem('splash-recovery-v1',
    JSON.stringify({ project, folder: 'Retry.spl', manifest: null })), project);
  const original = 'export const speed = 1;';
  await page.route('**/api/projects', async route => {
    const { op } = route.request().postDataJSON();
    await route.fulfill({ json: { result: op === 'listScripts' ? ['scripts/keep.ts', 'scripts/retry.ts'] : op === 'read' ? original : null } });
  });
  await openEditorFromStartup(page);
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await page.getByRole('button', { name: 'Control', exact: true }).click();
  await page.getByRole('button', { name: 'Edit current frame source…', exact: true }).click();
  const panel = page.getByRole('dialog', { name: 'Edit frame source', exact: true });
  await panel.getByRole('button', { name: 'keep.ts', exact: true }).click();
  const keep = panel.getByRole('textbox', { name: 'scripts/keep.ts', exact: true });
  await expect(keep).toBeVisible();
  await keep.press('Control+End');
  await page.keyboard.insertText(' // unsaved');

  const probe = await failNextMonacoMount(page);
  const read = () => probe.evaluate(value => value.read());
  await panel.getByRole('button', { name: 'retry.ts', exact: true }).click();
  await expect.poll(read).toEqual({ injected: true, views: 0 });
  await expect(panel.getByText('Monaco could not load. Your file is still open.')).toBeVisible();
  await panel.getByRole('button', { name: 'Retry code editor', exact: true }).press('Enter');
  const retry = panel.getByRole('textbox', { name: 'scripts/retry.ts', exact: true });
  await expect(retry).toBeFocused();
  await expect(panel.getByRole('tabpanel')).toContainText(original);
  await expect.poll(read).toEqual({ injected: true, views: 1 });
  await retry.press('Control+End');
  await page.keyboard.insertText(' // edited after retry');
  await expect(panel.getByRole('tabpanel')).toContainText('// edited after retry');
  await expect(panel.getByRole('button', { name: 'Save file', exact: true })).toBeEnabled();
  await Promise.all([
    page.waitForEvent('dialog').then(async dialog => {
      const message = dialog.message();
      await dialog.accept();
      expect(message).toBe('Discard unsaved changes to scripts/retry.ts?');
    }),
    panel.getByRole('button', { name: 'Close scripts/retry.ts', exact: true }).click(),
  ]);
  await expect.poll(read).toEqual({ injected: true, views: 0 });
  await expect(keep).toBeVisible();
  await expect(panel.getByRole('tabpanel')).toContainText('// unsaved');
  await probe.dispose();
});

test('project TypeScript completions and script explorer operations preserve open drafts', async ({page}, info) => {
  test.skip(!process.env.SPLASH_TEST_LICENSE, 'Run with the isolated licensing fixture.');
  const root = info.outputPath('Explorer.spl');
  await createDirectory(root);
  const store = new NodeDirectoryStore(root);
  await page.addInitScript(({project,license})=>{
    localStorage.setItem('splash-license-v1',license!);
    localStorage.setItem('splash-recovery-v1',JSON.stringify({project,folder:'Explorer.spl',manifest:null}));
  },{project:newProject(),license:process.env.SPLASH_TEST_LICENSE});
  await page.route('**/api/projects',async route=>{
    const q=route.request().postDataJSON();
    try {
      const result=q.op==='scriptEntry'?await store.scriptEntry(q.content,q.path,q.directory,q.source,q.expected)
        :q.op==='listScripts'?await store.listScripts(true):q.op==='commit'?await store.commit(q.path,q.content,q.expected)
        :q.op==='read'?await store.read(q.path):null;
      await route.fulfill({json:{result:result??null}});
    }catch(error){await route.fulfill({json:{error:String(error)}});}
  });
  await openEditorFromStartup(page);
  await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  await page.getByRole('button',{name:'Window',exact:true}).click();
  await page.getByRole('button',{name:'Script Editor',exact:true}).click();
  const panel=page.getByRole('dialog',{name:'Edit frame source'});
  const button=(name:string)=>panel.getByRole('button',{name,exact:true});
  await button('New folder').click();
  await panel.getByLabel('New folder path').fill('actors');
  await panel.getByLabel('New folder path').press('Enter');
  await button('New file in scripts/actors').click();
  await panel.getByLabel('New file path').fill('actors/hero.ts');
  await button('Create').click();
  const input=panel.getByRole('textbox',{name:'scripts/actors/hero.ts',exact:true});
  await input.focus();
  await page.keyboard.insertText('export const hero = { speed: 4 };\nhero.');
  await input.press('Control+Space');
  await expect(page.getByRole('listitem',{name:/speed/}).first()).toBeVisible({timeout:15000});
  await input.press('Escape');
  await page.keyboard.insertText('speed;');
  await button('Save file').click();
  await expect.poll(()=>store.read('scripts/actors/hero.ts').catch(()=>null)).toContain('hero.speed;');
  await input.focus();await page.keyboard.insertText(' // draft');
  await button('actors').press('F2');
  await panel.getByLabel('New name').fill('characters');
  await button('Rename').click();
  await expect(panel.getByRole('textbox',{name:'scripts/characters/hero.ts'})).toBeVisible();
  await expect(panel.locator('.view-lines:visible')).toContainText('// draft');
  await button('hero.ts').press('Delete');
  await button('Delete').click();
  await expect.poll(()=>store.exists('scripts/characters/hero.ts')).toBe(false);
  await expect(button('characters')).toBeVisible();
});
test('project explorer keeps nested drafts across floating and docking',async({page})=>{
  const p=newProject();
  const files = [
    'scripts/main.ts',
    'scripts/actors/setup.ts',
    ...Array.from({ length: 24 }, (_, i) => `scripts/utility-${i + 1}.ts`),
  ];
  await page.addInitScript(p=>{
    localStorage.removeItem('splash-license-v1');
    localStorage.setItem('splash-recovery-v1',JSON.stringify({project:p,folder:'Code.spl',manifest:null}));
  },p);
  await page.route('**/api/projects',async route=>{
    const q=route.request().postDataJSON();
    const result=q.op==='listScripts'?files:q.op==='read'?'export const value = 2;':false;
    await route.fulfill({json:{result}});
  });
  await openEditorFromStartup(page);await page.getByRole('button',{name:'Recover changes',exact:true}).click();
  await page.getByRole('button',{name:'Window',exact:true}).click();
  await page.getByRole('button',{name:'Script Editor',exact:true}).click();
  const panel=page.getByRole('dialog',{name:'Edit frame source'});
  const explorer=panel.getByRole('complementary',{name:'Project Explorer'});
  await expect(explorer.getByRole('navigation').getByRole('heading')).toHaveText(['TypeScript files', 'Frame scripts']);
  await expect(explorer.getByRole('button', { name: 'project.json', exact: true })).toHaveCount(0);
  const folder=explorer.getByRole('button',{name:'scripts',exact:true});
  const main=explorer.getByRole('button',{name:'main.ts',exact:true});
  const actors=explorer.getByRole('button',{name:'actors',exact:true});
  await expect(folder).toHaveAttribute('aria-expanded','true');
  await folder.click();
  await expect(main).toHaveCount(0);
  await folder.press('ArrowRight');
  await expect(folder).toHaveAttribute('aria-expanded','true');
  await folder.press('ArrowRight');
  await expect(actors).toBeFocused();
  await actors.press('ArrowLeft');
  await expect(explorer.getByRole('button',{name:'setup.ts',exact:true})).toHaveCount(0);
  await actors.press('ArrowDown');
  await expect(main).toBeFocused();
  await main.click();
  await expect(main).toHaveAttribute('aria-current','true');
  await expect(panel.locator('.view-lines:visible')).toContainText('value');
  await panel.getByRole('button',{name:'New TypeScript file'}).click();
  const filePath=explorer.getByLabel('New file path');
  await expect(filePath).toBeFocused();
  await filePath.fill('main.ts');
  await explorer.getByRole('button',{name:'Create',exact:true}).click();
  await expect(explorer.getByRole('status')).toContainText('already in use');
  await filePath.fill('main.ts/impossible.ts');
  await filePath.press('Enter');
  await expect(explorer.getByRole('status')).toContainText('file and a folder');
  await filePath.press('Escape');
  await expect(filePath).toHaveCount(0);
  await expect(explorer.getByRole('button',{name:'New TypeScript file'})).toBeFocused();
  await actors.click();
  await explorer.getByRole('button',{name:'New TypeScript file'}).click();
  await expect(filePath).toHaveValue('actors/');
  await filePath.pressSequentially('player');
  await panel.getByRole('button',{name:'Create',exact:true}).click();
  await expect(explorer.getByRole('button',{name:'player.ts',exact:true})).toHaveAttribute('aria-current','true');
  await expect(explorer.getByRole('button',{name:'player.ts',exact:true})).toBeFocused();
  await expect(explorer.getByRole('button',{name:'player.ts',exact:true})).toHaveClass(/\bdraft\b/);
  const input=panel.getByRole('textbox',{name:'scripts/actors/player.ts',exact:true});
  await input.focus();await page.keyboard.insertText('export const speed = 4;');
  await panel.getByRole('tab',{name:'main.ts',exact:true}).click();
  await expect(panel.locator('.view-lines:visible')).toContainText('value');
  await panel.getByRole('tab',{name:/player.ts/}).click();
  await expect(panel.locator('.view-lines:visible')).toContainText('speed');
  await panel.getByLabel('Script editor location').selectOption('timeline');
  await expect(panel.locator('.view-lines:visible')).toContainText('speed');
  await expect(panel.getByRole('status')).toHaveCount(0);
  await expect(panel.getByRole('tab',{name:/player.ts/})).toContainText('•');
  await input.press('Control+s');
  await expect(panel.getByRole('status')).toContainText('license');
  await panel.getByRole('button',{name:'Save file'}).click();
  await expect(panel.getByRole('status')).toContainText('license');
  await expect(panel.getByRole('tab',{name:/player.ts/})).toContainText('•');
  await panel.getByLabel('Filter project files').fill('player');
  await expect(panel.getByRole('navigation',{name:'Project files'})).not.toContainText('main.ts');
  await actors.click();
  await expect(actors).toHaveAttribute('aria-expanded','false');
  await expect(explorer.getByRole('button',{name:'player.ts',exact:true})).toHaveCount(0);
  await actors.press('ArrowRight');
  await expect(explorer.getByRole('button',{name:'player.ts',exact:true})).toBeVisible();
  await page.getByRole('separator',{name:'Resize timeline',exact:true}).press('Home');
  await explorer.getByRole('button',{name:'New TypeScript file'}).click();
  await expect(filePath).toHaveValue('actors/');
  await expect(panel.getByRole('navigation',{name:'Project files'})).toHaveCount(0);
  await explorer.getByRole('button',{name:'Cancel',exact:true}).click();
  await expect(panel.getByLabel('Filter project files')).toHaveValue('player');
  await panel.getByLabel('Filter project files').fill('no-such-file');
  await expect(explorer.getByText('No matching files.')).toBeVisible();
  const divider=panel.getByRole('separator',{name:'Resize Project Explorer'});
  await divider.press('Home');
  await panel.getByLabel('Script editor location').selectOption('floating');
  await expect(panel.getByLabel('Filter project files')).toHaveValue('no-such-file');
  await expect(divider).toHaveAttribute('aria-valuenow','156');
  await page.setViewportSize({width:510,height:465});
  const heading=explorer.getByRole('button',{name:'Project Explorer',exact:true});
  const add=explorer.getByRole('button',{name:'New TypeScript file'});
  const reload=explorer.getByRole('button',{name:'Refresh project files'});
  const [titleBox,addBox,reloadBox]=await Promise.all([heading.boundingBox(),add.boundingBox(),reload.boundingBox()]);
  expect(titleBox!.x).toBeLessThan(addBox!.x);
  expect(addBox!.x).toBeLessThan(reloadBox!.x);
  expect(reloadBox!.x+reloadBox!.width).toBeLessThan(510);
  await heading.click();
  await expect(add).toHaveCount(0);
  await heading.click();
  await expect(add).toBeVisible();
  const handle=(await divider.boundingBox())!;
  const x=handle.x+handle.width/2, y=handle.y+handle.height/2;
  await page.mouse.move(x,y);
  await page.mouse.down();
  await page.mouse.move(x-48,y);
  await page.mouse.up();
  await expect(divider).toHaveAttribute('aria-valuenow','204');
  const fileList = explorer.getByRole('navigation', { name: 'Project files' });
  await explorer.getByRole('button', { name: 'Reveal active file' }).click();
  await expect(panel.getByLabel('Filter project files')).toHaveValue('');
  const player = fileList.getByRole('button', { name: 'player.ts', exact: true });
  await expect(player).toBeFocused();
  await expect(fileList.locator('[tabindex="0"]')).toHaveCount(1);
  await panel.getByLabel('Filter project files').press('ArrowDown');
  await expect(player).toBeFocused();
  const lastUtility = fileList.getByRole('button', { name: 'utility-24.ts', exact: true });
  await lastUtility.click();
  expect(await fileList.evaluate((nav) => nav.scrollTop)).toBeGreaterThan(0);
  await expect(lastUtility).toHaveAttribute('aria-current', 'true');
  await expect(add).toBeInViewport();
  await expect(panel.getByRole('tab', { name: 'utility-24.ts', exact: true })).toBeVisible();
  const filter = explorer.getByLabel('Filter project files');
  await filter.fill('utility-13');
  await filter.press('Enter');
  await expect(panel.getByRole('tab', { name: 'utility-13.ts', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(fileList.getByRole('button', { name: 'utility-13.ts', exact: true })).toBeFocused();

  await panel.getByRole('tab', { name: 'utility-24.ts', exact: true }).click();
  await expect(filter).toHaveValue('');
  await expect(lastUtility).toHaveAttribute('aria-current', 'true');
  await expect(lastUtility).toBeInViewport({ ratio: 1 });
  await panel.getByRole('tab', { name: /player.ts/ }).click();
  await expect(player).toBeInViewport({ ratio: 1 });
  const addUnderActors = explorer.getByRole('button', { name: 'New file in scripts/actors', exact: true });
  await actors.click();
  await expect(actors).toHaveAttribute('aria-expanded', 'false');
  await addUnderActors.click();
  await expect(filePath).toHaveValue('actors/');
  await filePath.press('Escape');
  await expect(addUnderActors).toBeFocused();
  await expect(actors).toHaveAttribute('aria-expanded', 'false');
  await filter.fill('utility-13');

  await page.setViewportSize({ width: 400, height: 465 });
  const view = panel.getByRole('group', { name: 'Script workspace view' });
  const code = view.getByRole('button', { name: 'Code', exact: true });
  const browse = view.getByRole('button', { name: 'Project Explorer', exact: true });
  await expect(code).toHaveAttribute('aria-pressed', 'true');
  await expect(explorer).toBeHidden();
  await expect(divider).toHaveCount(0);
  const editorPane = panel.getByRole('region', { name: 'Code editor', exact: true });
  const workspace = panel.getByRole('region', { name: 'Script workspace', exact: true });
  expect((await editorPane.boundingBox())!.width).toBe((await workspace.boundingBox())!.width);

  await browse.click();
  await expect(editorPane).toBeHidden();
  expect((await explorer.boundingBox())!.width).toBe((await workspace.boundingBox())!.width);
  await expect(filter).toHaveValue('utility-13');
  await filter.fill('player');
  await filter.press('Enter');
  await expect(code).toBeFocused();
  await expect(explorer).toBeHidden();
  await expect(panel.locator('.view-lines:visible')).toContainText('speed');

  await browse.click();
  await add.click();
  await filePath.fill('actors/compact');
  await filePath.press('Enter');
  await expect(code).toBeFocused();
  await expect(panel.getByRole('tab', { name: /compact.ts/ })).toHaveAttribute('aria-selected', 'true');
  await expect(panel.getByRole('textbox', { name: 'scripts/actors/compact.ts', exact: true })).toBeVisible();
  await page.setViewportSize({ width: 510, height: 465 });
  await expect(view).toHaveCount(0);
  await expect(divider).toHaveAttribute('aria-valuenow', '204');
  await expect(explorer.getByRole('button', { name: 'compact.ts', exact: true })).toHaveAttribute('aria-current', 'true');
});

test('browser Script Editor pops out and returns live drafts to the workspace', async ({ page }) => {
  const project = newProject();
  project.duration = 2;
  project.frameScripts = [
    { frame: 0, source: 'var firstValue = true;' },
    { frame: 1, source: 'var secondValue = true;' },
  ];
  await page.addInitScript((project) => {
    if (!location.hash.startsWith('#script-panel='))
      localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
  }, project);
  await openEditorFromStartup(page);
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const openFrame = async () => {
    await page.getByRole('button', { name: 'Control', exact: true }).click();
    await page.getByRole('button', { name: 'Edit current frame source…', exact: true }).click();
  };
  await openFrame();
  const edit = { name: 'Edit frame source', exact: true };
  const main = page.getByRole('dialog', edit);
  const popOut = async () => {
    const [popup] = await Promise.all([
      page.waitForEvent('popup'),
      main.getByRole('button', { name: 'Pop Out', exact: true }).click(),
    ]);
    const panel = popup.getByRole('dialog', edit);
    await expect(panel).toBeVisible();
    await expect(main).toHaveCount(0);
    expect(await popup.evaluate(() => window.opener)).toBeNull();
    await expect(panel.getByLabel('Script editor location').locator('option:checked')).toHaveText('Pop-out window');
    await expect(panel.getByRole('button', { name: 'Close dialog', exact: true })).toHaveCount(0);
    return { popup, panel };
  };
  await fillSource(sourceEditor(main), 'var preparedValue = true;');
  let { popup, panel } = await popOut();
  await expectSource(sourceEditor(panel), 'var preparedValue = true;');
  await panel.getByRole('button', { name: 'Apply frame source', exact: true }).click();
  await expect.poll(() => page.evaluate(() =>
    JSON.parse(localStorage.getItem('splash-recovery-v1')!).project.frameScripts[0].source)).toBe('var preparedValue = true;');
  await fillSource(sourceEditor(panel), 'const frameDraft =');
  await panel.getByRole('button', { name: 'New TypeScript file', exact: true }).click();
  await panel.getByLabel('New file path').fill('actors/setup');
  await panel.getByRole('button', { name: 'Create', exact: true }).click();
  const file = panel.getByRole('textbox', { name: 'scripts/actors/setup.ts', exact: true });
  await file.focus();
  await popup.keyboard.insertText('export const speed = 4;');
  await Promise.all([popup.waitForEvent('close'), panel.getByLabel('Script editor location').selectOption('timeline')]);
  await expect(main.getByLabel('Script editor location')).toHaveValue('timeline');
  await expect(main.locator('.view-lines:visible')).toContainText('speed');
  await main.getByRole('tab', { name: 'Frame 1', exact: true }).click();
  await expectSource(sourceEditor(main), 'const frameDraft =');

  ({ popup, panel } = await popOut());
  await fillSource(sourceEditor(panel), 'const closedDraft =');
  await Promise.all([
    popup.waitForEvent('close'),
    popup.evaluate(() => { setTimeout(() => window.close(), 0); }),
  ]);
  await reopenScriptEditor(page);
  await expectSource(sourceEditor(main), 'const closedDraft =');
  await expect.poll(() => page.evaluate(() =>
    JSON.parse(localStorage.getItem('splash-recovery-v1')!).project.frameScripts[0].source)).toBe('const closedDraft =');

  ({ popup, panel } = await popOut());
  await fillSource(sourceEditor(panel), 'const retargetedDraft =');
  await page.getByRole('button', { name: 'Last frame', exact: true }).click();
  await Promise.all([popup.waitForEvent('close'), openFrame()]);
  await expectSource(sourceEditor(main), 'var secondValue = true;');
  await main.getByRole('tab', { name: /^Frame 1(?: •)?$/ }).click();
  await expectSource(sourceEditor(main), 'const retargetedDraft =');
});

test('a requested Script Editor return waits for detached frame composition', async ({ page }) => {
  const project = newProject();
  project.duration = 2;
  project.frameScripts = [{ frame: 0, source: '// first ' }, { frame: 1, source: '// second' }];
  await page.addInitScript(project => {
    if (!location.hash.startsWith('#script-panel='))
      localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: null, manifest: null }));
  }, project);
  await openEditorFromStartup(page);
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  const openFrame = async () => {
    await page.getByRole('button', { name: 'Control', exact: true }).dispatchEvent('click', { detail: 1 });
    await page.getByRole('button', { name: 'Edit current frame source…', exact: true }).dispatchEvent('click');
  };
  await openFrame();
  const edit = { name: 'Edit frame source', exact: true };
  const main = page.getByRole('dialog', edit);
  const [popup] = await Promise.all([page.waitForEvent('popup'), main.getByRole('button', { name: 'Pop Out', exact: true }).click()]);
  const panel = popup.getByRole('dialog', edit);
  await page.getByRole('button', { name: 'Last frame', exact: true }).dispatchEvent('click');
  await popup.bringToFront();
  await sourceEditor(panel).press('Control+End');
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('splash-recovery-v1')!).project.frameScripts);
  const cdp = await popup.context().newCDPSession(popup);
  try {
    await cdp.send('Input.imeSetComposition', { text: 'にほん', selectionStart: 3, selectionEnd: 3 });
    await expect(panel.getByRole('button', { name: 'Apply frame source', exact: true })).toBeDisabled();
    await openFrame();
    await expect(panel.getByText('Finish entering text to return to the workspace.')).toBeVisible();
    await expect(panel.locator('.view-lines:visible')).toContainText('にほん');
    await expect(main).toHaveCount(0);
    expect(await saved()).toEqual(project.frameScripts);
    await Promise.all([popup.waitForEvent('close'), cdp.send('Input.insertText', { text: '日本語' })]);
  } finally { await cdp.detach().catch(() => {}); }
  await expect(main.getByRole('heading', { name: 'TypeScript for main frame 2', exact: true })).toBeVisible();
  await expectSource(sourceEditor(main), '// second');
  await expect.poll(saved).toEqual([{ frame: 0, source: '// first 日本語', layerId: project.layers[0].id }, project.frameScripts[1]]);
  await main.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await page.getByLabel('Drawing stage', { exact: true }).press('Control+z');
  await expect.poll(saved).toEqual(project.frameScripts);
});

test('an explicit script file save finishing after popup close keeps newer edits as a draft', async ({ page }) => {
  const license = process.env.SPLASH_TEST_LICENSE;
  test.skip(!license, 'Requires a signed fixture license for project file writes.');
  await page.addInitScript(({ project, license }) => {
    if (!location.hash.startsWith('#script-panel='))
      localStorage.setItem('splash-recovery-v1', JSON.stringify({ project, folder: 'Scripts.spl', manifest: null }));
    if (license) localStorage.setItem('splash-license-v1', license);
  }, { project: newProject(), license });
  const path = 'scripts/player.ts';
  const initial = '// Player\r\nexport const speed = 1;';
  const firstSave = initial + '\r\n// Saved in the popup';
  const laterDraft = firstSave + '\r\n// Still a draft';
  let saved = initial;
  const writes: { expected: string; content: string }[] = [];
  let finishWrite!: () => void;
  const allowWrite = new Promise<void>(resolve => { finishWrite = resolve; });
  await page.route('**/api/projects', async route => {
    const command = route.request().postDataJSON();
    if (command.op === 'listScripts') return route.fulfill({ json: { result: [path] } });
    if (command.op === 'read' && command.path === path) return route.fulfill({ json: { result: saved } });
    if (command.op !== 'commit' || command.path !== path) return route.fulfill({ json: { result: null } });
    writes.push({ expected: command.expected, content: command.content });
    if (writes.length === 1) await allowWrite;
    if (command.expected !== saved) return route.fulfill({ json: { error: 'Script changed on disk.' } });
    saved = command.content;
    await route.fulfill({ json: { result: true } });
  });
  await openEditorFromStartup(page);
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  await page.getByRole('button', { name: 'Control', exact: true }).click();
  await page.getByRole('button', { name: 'Edit current frame source…', exact: true }).click();
  const dialog = { name: 'Edit frame source', exact: true };
  const main = page.getByRole('dialog', dialog);
  const [popup] = await Promise.all([
    page.waitForEvent('popup'),
    main.getByRole('button', { name: 'Pop Out', exact: true }).click(),
  ]);
  const panel = popup.getByRole('dialog', dialog);
  await panel.getByRole('button', { name: 'player.ts', exact: true }).click();
  const editor = panel.getByRole('textbox', { name: path, exact: true });
  await editor.press('Control+End');
  await popup.keyboard.insertText('\n// Saved in the popup');
  expect(writes).toEqual([]);
  await editor.press('Control+s');
  try {
    await expect.poll(() => writes).toEqual([{ expected: initial, content: firstSave }]);
    await popup.keyboard.insertText('\n// Still a draft');
    await expect(panel.getByRole('tabpanel')).toContainText('Still a draft');
    await Promise.all([
      popup.waitForEvent('close'),
      popup.evaluate(() => { setTimeout(() => window.close(), 0); }),
    ]);
    await reopenScriptEditor(page);
    await expect(main.getByRole('tabpanel')).toContainText('Still a draft');
    expect(saved).toBe(initial);
  } finally {
    finishWrite();
  }
  await expect.poll(() => saved).toBe(firstSave);
  expect(writes).toEqual([{ expected: initial, content: firstSave }]);
  const save = main.getByRole('button', { name: 'Save file', exact: true });
  await expect(save).toBeEnabled();
  const returnedEditor = main.getByRole('textbox', { name: path, exact: true });
  await returnedEditor.press('Control+End');
  await page.keyboard.press('Shift+Home');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Backspace');
  await expect(save).toBeDisabled();
  await page.keyboard.insertText('\n// Still a draft');
  await save.click();
  await expect.poll(() => saved).toBe(laterDraft);
  expect(writes).toEqual([
    { expected: initial, content: firstSave },
    { expected: firstSave, content: laterDraft },
  ]);
  await expect(save).toBeDisabled();
});

test('a blocked browser popup keeps the Script Editor draft in place', async ({ page }) => {
  const { d, before } = await setup(page, 'const unsaved =');
  await page.evaluate(() => { window.open = () => null; });
  await d.getByRole('button', { name: 'Pop Out', exact: true }).click();
  await expect(d.getByRole('alert')).toContainText('browser blocked');
  await expect(d.getByLabel('Script editor location')).toHaveValue('floating');
  await expectSource(sourceEditor(d), 'const unsaved =');
  await d.getByLabel('Script editor location').selectOption('canvas');
  await page.getByRole('tab', { name: 'Canvas', exact: true }).click();
  await expect(d).toHaveCount(0);
  await page.getByRole('button', { name: 'Window', exact: true }).click();
  await page.getByRole('button', { name: 'Pop Out Script Editor', exact: true }).click();
  await expect(d.getByRole('alert')).toContainText('browser blocked');
  await expect(d.getByLabel('Script editor location')).toHaveValue('canvas');
  await expectSource(sourceEditor(d), 'const unsaved =');
  expect(await page.evaluate(() => localStorage.getItem('splash-recovery-v1'))).toBe(before);
});

test('browser Script Editor floats always on top and returns its draft on close', async ({ page }) => {
  await openEditorFromStartup(page);
  await page.getByRole('button', { name: 'Control', exact: true }).click();
  await page.getByRole('button', { name: 'Edit current frame source…', exact: true }).click();
  const d = page.getByRole('dialog', { name: 'Edit frame source', exact: true });
  await fillSource(sourceEditor(d), 'const unsaved =');
  const open = d.getByRole('button', { name: 'Always on Top', exact: true });
  await page.getByRole('button', { name: 'Window', exact: true }).click();
  await page.getByRole('button', { name: 'Always-on-top Script Editor', exact: true }).click();
  await expect.poll(() => page.evaluate(() => {
    const api = (window as Window & { documentPictureInPicture?: { window: Window | null } })
      .documentPictureInPicture;
    const frame = api?.window?.document.querySelector('iframe');
    return frame?.contentDocument?.querySelector('.view-lines')?.textContent?.replaceAll('\u00a0', ' ');
  })).toContain('const unsaved =');
  await expect(d).toHaveCount(0);
  await page.evaluate(() => {
    const api = (window as Window & { documentPictureInPicture?: { window: Window | null } })
      .documentPictureInPicture;
    api?.window?.close();
  });
  await reopenScriptEditor(page);
  await expectSource(sourceEditor(d), 'const unsaved =');

  const draft = 'var appliedFromWindowValue = true;';
  await fillSource(sourceEditor(d), draft);
  await open.click();
  await expect.poll(() => page.evaluate(() => {
    const api = (window as Window & { documentPictureInPicture?: { window: Window | null } })
      .documentPictureInPicture;
    const doc = api?.window?.document.querySelector('iframe')?.contentDocument;
    const button = Array.from(doc?.querySelectorAll('button') ?? [])
      .find(button => button.textContent?.trim() === 'Apply frame source');
    return !!button && !button.disabled;
  })).toBe(true);
  await page.evaluate(() => {
    const api = (window as Window & { documentPictureInPicture?: { window: Window | null } })
      .documentPictureInPicture;
    const doc = api?.window?.document.querySelector('iframe')?.contentDocument;
    Array.from(doc?.querySelectorAll('button') ?? [])
      .find(button => button.textContent?.trim() === 'Apply frame source')?.click();
  });
  await expect.poll(() => page.evaluate(() =>
    JSON.parse(localStorage.getItem('splash-recovery-v1')!).project.frameScripts[0].source
  )).toBe(draft);
  await page.evaluate(() => {
    const api = (window as Window & { documentPictureInPicture?: { window: Window | null } })
      .documentPictureInPicture;
    const frame = api?.window?.document.querySelector('iframe');
    const dock = frame?.contentDocument?.querySelector<HTMLSelectElement>('[aria-label="Script editor location"]');
    if (!dock) throw new Error('Missing Script Editor location');
    dock.value = 'timeline';
    dock.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await expect(d.getByLabel('Script editor location')).toHaveValue('timeline');
  await expectSource(sourceEditor(d), draft);
});

test('a denied always-on-top window keeps the draft and regular Pop Out available', async ({ page }) => {
  const { d } = await setup(page, 'const retained =');
  await page.evaluate(() => {
    Object.defineProperty(window, 'documentPictureInPicture', {
      value: { requestWindow: () => Promise.reject(new DOMException('Denied', 'NotAllowedError')) },
    });
  });
  await d.getByRole('button', { name: 'Always on Top', exact: true }).click();
  await expect(d.getByRole('alert')).toContainText('Try the regular Pop Out');
  await expectSource(sourceEditor(d), 'const retained =');
  await expect(d.getByRole('button', { name: 'Pop Out', exact: true })).toBeEnabled();
});

test('Window menu opens the browser Script Editor directly in a pop-out', async ({ page }) => {
  await openEditorFromStartup(page);
  const command = { name: 'Pop Out Script Editor', exact: true };
  const edit = { name: 'Edit frame source', exact: true };
  await page.getByRole('button', { name: 'Window', exact: true }).click();
  const [popup] = await Promise.all([
    page.waitForEvent('popup'),
    page.getByRole('button', command).click(),
  ]);
  const panel = popup.getByRole('dialog', edit);
  await expect(panel).toBeVisible();
  await expect(page.getByRole('dialog', edit)).toHaveCount(0);
  await fillSource(sourceEditor(panel), 'const directPopOutDraft =');

  await page.getByRole('button', { name: 'Window', exact: true }).click();
  await page.getByRole('button', command).click();
  expect(page.context().pages()).toEqual([page, popup]);
  await popup.close();
  await reopenScriptEditor(page);
  await expectSource(sourceEditor(page.getByRole('dialog', edit)), 'const directPopOutDraft =');
});

async function openCodeEditorPreferences(page: Page) {
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await page.getByRole('button', { name: 'Preferences…', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Preferences', exact: true });
  await dialog.getByRole('tab', { name: 'Code Editor', exact: true }).click();
  return dialog;
}

async function openFrameEditor(page: Page) {
  await page.getByRole('button', { name: 'Window', exact: true }).click();
  await page.getByRole('button', { name: 'Script Editor', exact: true }).click();
  return page.getByRole('dialog', { name: 'Edit frame source', exact: true });
}

test('Code Editor preferences persist and apply to frame scripts and project files', async ({ page }) => {
  await openEditorFromStartup(page);
  let preferences = await openCodeEditorPreferences(page);
  await expect(preferences.getByLabel('Indent using')).toHaveValue('spaces');
  await expect(preferences.getByLabel('Indent size')).toHaveValue('2');
  await preferences.getByLabel('Indent size').selectOption('4');
  await preferences.getByLabel('Font size (px)').fill('19');
  await preferences.getByLabel('Wrap long lines').check();
  await preferences.getByLabel('Show line numbers').uncheck();
  await preferences.getByRole('button', { name: 'Done', exact: true }).click();

  const panel = await openFrameEditor(page);
  await panel.getByLabel('Script editor location').selectOption('canvas');
  const frame = sourceEditor(panel);
  await frame.press('Tab');
  await page.keyboard.insertText('const speed = 4;');
  await expectSource(frame, '    const speed = 4;');
  await panel.getByRole('button', { name: 'Apply frame source', exact: true }).click();
  const saved = await page.evaluate(() => localStorage.getItem('splash-recovery-v1'));
  expect(JSON.parse(saved!).project.frameScripts[0].source).toBe('    const speed = 4;');
  const lines = panel.locator('.view-lines:visible');
  await expect(lines).toHaveCSS('font-size', '19px');
  await expect(panel.locator('.line-numbers:visible')).toHaveCount(0);

  preferences = await openCodeEditorPreferences(page);
  await preferences.getByLabel('Indent using').selectOption('tabs');
  await preferences.getByRole('button', { name: 'Done', exact: true }).click();
  await expectSource(frame, '    const speed = 4;');
  expect(await page.evaluate(() => localStorage.getItem('splash-recovery-v1'))).toBe(saved);

  await panel.getByRole('button', { name: 'New TypeScript file', exact: true }).click();
  await panel.getByLabel('New file path').fill('indent-check');
  await panel.getByRole('button', { name: 'Create', exact: true }).click();
  const file = panel.getByRole('textbox', { name: 'scripts/indent-check.ts', exact: true });
  await file.press('Tab');
  await page.keyboard.insertText('export const speed = 4;');
  await expectSource(file, '\texport const speed = 4;');
  await expect(lines).toHaveCSS('font-size', '19px');

  await page.reload();
  const launch = page.getByRole('button', { name: 'Open editor', exact: true });
  if (await launch.isVisible()) await launch.click();
  await page.getByRole('button', { name: 'Recover changes', exact: true }).click();
  preferences = await openCodeEditorPreferences(page);
  await expect(preferences.getByLabel('Indent using')).toHaveValue('tabs');
  await expect(preferences.getByLabel('Indent size')).toHaveValue('4');
  await expect(preferences.getByLabel('Font size (px)')).toHaveValue('19');
  await expect(preferences.getByLabel('Wrap long lines')).toBeChecked();
  await expect(preferences.getByLabel('Show line numbers')).not.toBeChecked();
});

test('an open Script Editor pop-out receives indentation changes without replacing its buffer', async ({ page }) => {
  await openEditorFromStartup(page);
  const panel = await openFrameEditor(page);
  await fillSource(sourceEditor(panel), 'const draft = 1;\n');
  const [popup] = await Promise.all([
    page.waitForEvent('popup'),
    panel.getByRole('button', { name: 'Pop Out', exact: true }).click(),
  ]);
  const floating = popup.getByRole('dialog', { name: 'Edit frame source', exact: true });
  const editor = sourceEditor(floating);
  const model = floating.locator('.monaco-editor:visible');
  await expectSource(editor, 'const draft = 1;\n');
  const uri = await model.getAttribute('data-uri');
  const preferences = await openCodeEditorPreferences(page);
  await preferences.getByLabel('Indent using').selectOption('tabs');
  await preferences.getByLabel('Indent size').selectOption('6');
  await preferences.getByLabel('Font size (px)').fill('17');
  await preferences.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(floating.locator('.view-lines:visible')).toHaveCSS('font-size', '17px');
  await expect(model).toHaveAttribute('data-uri', uri!);
  await editor.press('Control+End');
  await editor.press('Tab');
  await popup.keyboard.insertText('const another = 2;');
  await expectSource(editor, 'const draft = 1;\n\tconst another = 2;');

  const existing = 'if (true) {\n    const existing = 3;\n}\n';
  await fillSource(editor, existing);
  const detection = await openCodeEditorPreferences(page);
  await detection.getByLabel('Detect indentation from source').check();
  await detection.getByRole('button', { name: 'Done', exact: true }).click();
  await expectSource(editor, existing);
  await editor.press('Control+End');
  await editor.press('Tab');
  await popup.keyboard.insertText('const detected = 4;');
  await expectSource(editor, existing + '    const detected = 4;');
  await popup.close();
});

test('script editor opens in a movable floating panel by default and can dock', async ({ page }) => {
  const popups: Page[] = [];
  page.on('popup', popup => popups.push(popup));
  await page.goto('/');
  await page.getByRole('button', { name: 'Window', exact: true }).click();
  await page.getByRole('button', { name: 'Script Editor', exact: true }).click();
  const panel = page.getByRole('dialog', { name: 'Edit frame source' });
  const location = panel.getByLabel('Script editor location');
  const move = page.getByRole('button', { name: 'Move script editor window' });
  await expect(location).toHaveValue('floating');
  const explorer = panel.getByRole('complementary', { name: 'Project Explorer' });
  await explorer.getByRole('button', { name: 'Create a TypeScript file', exact: true }).click();
  await expect(explorer.getByLabel('New file path')).toBeFocused();
  await explorer.getByRole('button', { name: 'Cancel', exact: true }).click();
  const scriptsRoot = explorer.getByRole('button', { name: 'scripts', exact: true });
  await scriptsRoot.focus();
  await scriptsRoot.press('ArrowRight');
  await expect(scriptsRoot).toBeFocused();
  const start = (await move.boundingBox())!;
  await page.mouse.move(start.x + 20, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(start.x + 60, start.y + start.height / 2 + 30);
  await page.mouse.up();
  expect((await move.boundingBox())!.x).toBeGreaterThanOrEqual(start.x + 39);
  expect((await move.boundingBox())!.y).toBeGreaterThanOrEqual(start.y + 29);
  const moved = (await move.boundingBox())!;
  await page.mouse.move(moved.x + 20, moved.y + moved.height / 2);
  await page.mouse.down();
  await page.mouse.move(moved.x + 20, 1);
  await page.mouse.up();
  expect((await move.boundingBox())!.y).toBeGreaterThanOrEqual(30);
  await fillSource(sourceEditor(panel), 'var firstValue=true;');
  await page.getByRole('button', { name: 'Window', exact: true }).click();
  await page.getByRole('button', { name: 'Script Editor', exact: true }).click();
  await expectSource(sourceEditor(panel), 'var firstValue=true;');
  await location.selectOption('canvas');
  await expect(move).toHaveCount(0);
  await page.getByRole('tab', { name: 'Canvas', exact: true }).click();
  await expect(panel).toBeHidden();
  await page.getByRole('tab', { name: 'Script Editor' }).click();
  await expectSource(sourceEditor(panel), 'var firstValue=true;');
  await location.selectOption('timeline');
  await page.getByRole('tab', { name: 'Timeline', exact: true }).click();
  await expect(panel).toBeHidden();
  await page.getByRole('tab', { name: 'Script Editor' }).click();
  await location.selectOption('floating');
  await expect(move).toBeVisible();
  await fillSource(sourceEditor(panel), 'var firstValue=true;\nvar secondValue=true;');
  await panel.getByRole('button', { name: 'Apply frame source' }).click();
  await expect(panel.getByRole('status')).toContainText('Frame source applied');
  await panel.getByRole('button', { name: 'Close dialog' }).click();
  await expect(panel).toBeHidden();
  await page.getByRole('button', { name: 'Window', exact: true }).click();
  await page.getByRole('button', { name: 'Script Editor', exact: true }).click();
  await expect(location).toHaveValue('floating');
  await expectSource(sourceEditor(panel), 'var firstValue=true;\nvar secondValue=true;');
  expect(popups).toHaveLength(0);
});

test('removes the Script Editor tab from either dock and reopens its saved frame', async ({ page }) => {
  await openEditorFromStartup(page);
  await reopenScriptEditor(page);
  const editor = page.getByRole('dialog', { name: 'Edit frame source', exact: true });
  const script = page.getByRole('tab', { name: 'Script Editor', exact: true });
  const close = editor.getByRole('button', { name: 'Close dialog', exact: true });
  for (const dock of ['canvas', 'timeline']) {
    await expect(close).toHaveCount(1);
    await expect(editor.locator('.window-header').getByRole('button', { name: 'Close dialog' })).toBeVisible();
    await editor.getByLabel('Script editor location').selectOption(dock);
    await expect(close).toHaveCount(0);
    await fillSource(sourceEditor(editor), '// ' + dock);
    if (dock === 'canvas') {
      await page.getByRole('tab', { name: 'Canvas', exact: true }).click();
      await removeScriptDockTab(page);
    } else {
      await script.press('Shift+F10');
      await page.getByRole('menuitem', { name: 'Remove tab' }).press('Escape');
      await expect(script).toBeFocused();
      await script.press('Shift+F10');
      await page.getByRole('menuitem', { name: 'Remove tab' }).press('Enter');
    }
    await expect(script).toHaveCount(0);
    await expect(editor).toHaveCount(0);
    await reopenScriptEditor(page);
    await expectSource(sourceEditor(editor), '// ' + dock);
  }
});
