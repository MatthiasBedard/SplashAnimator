import { expect, test } from 'vitest';
import { isNetworkOrigin } from '../apps/editor/src/plugins/manifest';
import { sandboxDocument, sandboxFlags, sandboxPolicy } from '../apps/editor/src/plugins/sandbox';

test('network places are secure sites, or this computer for local tools, never the app\'s own addresses', () => {
  // The same cases as is_network_origin in src-tauri/src/plugin_sandbox.rs.
  for (const good of ['https://api.example.com', 'wss://live.example.com:8443', 'http://localhost:5173', 'ws://127.0.0.1:9000', 'https://localhost'])
    expect([good, isNetworkOrigin(good)]).toEqual([good, true]);
  for (const bad of [
    'http://example.com', 'https://example.com/', 'https://example.com/path', 'https://*.example.com', 'https://EXAMPLE.com',
    'https://ipc.localhost', 'http://ipc.localhost', 'https://splash-plugin.localhost', 'https://example.com:0', 'https://example.com:08080',
    'https://example.com:70000', 'ftp://example.com', 'https://-bad.example.com', 'https://user@example.com', 'https://example..com',
    'https://example.com:', 'javascript://x', '', 42, null,
  ]) expect([bad, isNetworkOrigin(bad)]).toEqual([bad, false]);
});

test('the sandbox policy closes the network and frames, and matches the desktop app', () => {
  // The same strings as the_policy_matches_the_browser_sandbox in src-tauri/src/plugin_sandbox.rs.
  expect(sandboxPolicy('worker', [])).toBe("default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob:; worker-src blob:; connect-src 'none'; base-uri 'none'; form-action 'none'");
  expect(sandboxPolicy('panel', ['https://api.example.com', 'wss://live.example.com'])).toBe("default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob:; worker-src blob:; connect-src https://api.example.com wss://live.example.com; style-src 'unsafe-inline' data: blob: https://api.example.com; img-src data: blob: https://api.example.com; font-src data: blob: https://api.example.com; media-src data: blob: https://api.example.com; base-uri 'none'; form-action 'none'");
  // A place that is not allowed never reaches the policy, even if a caller passes it.
  expect(sandboxPolicy('worker', ['https://ipc.localhost', "'self'", 'https://a.example.com; script-src *'])).toContain("connect-src 'none';");
  for (const kind of ['worker', 'panel'] as const) expect(sandboxPolicy(kind, [])).not.toMatch(/frame-src|child-src|'self'/);
});

test('sandbox pages carry their policy and get no origin of their own', () => {
  expect(sandboxFlags('worker')).toBe('allow-scripts');
  expect(sandboxFlags('panel')).toBe('allow-scripts allow-forms');
  for (const kind of ['worker', 'panel'] as const) {
    const page = sandboxDocument(kind, ['https://api.example.com']);
    expect(page).toContain(`<meta http-equiv="Content-Security-Policy" content="${sandboxPolicy(kind, ['https://api.example.com'])}">`);
    expect(page).not.toContain('<!--splash-csp-->');
    // The policy comes before any script.
    expect(page.indexOf('Content-Security-Policy')).toBeLessThan(page.indexOf('<script'));
    expect(page).not.toMatch(/allow-same-origin|allow-top-navigation|allow-popups/);
  }
});
