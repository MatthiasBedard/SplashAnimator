import sandboxPage from './sandbox.html?raw';
import panelPage from './panel.html?raw';
import { isNetworkOrigin } from './manifest';

/** `worker` runs a plugin's code; `panel` shows one of its panels. */
export type SandboxKind = 'worker' | 'panel';

/**
 * The content policy of a sandbox page. Code runs only from the page itself and from blobs, frames
 * cannot load any address (so a panel cannot navigate away with data), and the network is closed
 * except for the places the plugin declared and the user accepted. Evaluating code is allowed: it
 * gives a plugin nothing it does not already have. src-tauri/src/plugin_sandbox.rs builds the same
 * policy for the desktop app.
 */
export function sandboxPolicy(kind: SandboxKind, network: readonly string[]): string {
  const places = network.filter(isNetworkOrigin);
  const connect = places.length ? places.join(' ') : `'none'`;
  const scripts = `script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob:; worker-src blob:; connect-src ${connect}`;
  if (kind === 'worker') return `default-src 'none'; ${scripts}; base-uri 'none'; form-action 'none'`;
  const media = ['data:', 'blob:', ...places.filter(place => place.startsWith('http'))].join(' ');
  return `default-src 'none'; ${scripts}; style-src 'unsafe-inline' ${media}; img-src ${media}; font-src ${media}; media-src ${media}; base-uri 'none'; form-action 'none'`;
}

/** The sandbox attribute: scripts only, so the page has no origin of its own. Panels may use forms. */
export const sandboxFlags = (kind: SandboxKind) => (kind === 'worker' ? 'allow-scripts' : 'allow-scripts allow-forms');

/** The sandbox page with its policy, for browsers: a srcdoc frame takes the page as text. */
export function sandboxDocument(kind: SandboxKind, network: readonly string[]): string {
  const meta = `<meta http-equiv="Content-Security-Policy" content="${sandboxPolicy(kind, network)}">`;
  return (kind === 'worker' ? sandboxPage : panelPage).replace('<!--splash-csp-->', meta);
}

/**
 * A frame for a sandbox page. The desktop app's own policy does not let a srcdoc page run inline
 * code, so there the page comes from the app's splash-plugin address, which sends its policy along.
 */
export async function sandboxFrame(kind: SandboxKind, network: readonly string[], desktop: boolean): Promise<HTMLIFrameElement> {
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', sandboxFlags(kind));
  frame.setAttribute('referrerpolicy', 'no-referrer');
  if (desktop) {
    const { convertFileSrc } = await import('@tauri-apps/api/core');
    frame.src = `${convertFileSrc(kind === 'worker' ? 'sandbox' : 'panel', 'splash-plugin')}?connect=${encodeURIComponent(network.join(' '))}`;
  } else frame.srcdoc = sandboxDocument(kind, network);
  return frame;
}
