<script lang="ts">
  import PopupWindow from './PopupWindow.svelte';
  import { onMount } from 'svelte';
  import { showFocusedDialog, wrapDialogTab } from './dialog-focus';
  import type { RemoteHost, WebServerStatus } from './remote-session';

  let { host, status, onclose }: { host: RemoteHost; status: WebServerStatus; onclose: () => void } = $props();
  const portKey = 'splash-web-server-port';
  const httpsKey = 'splash-web-server-https';
  const confirmKey = 'splash-web-server-confirm';
  const savedPort = Number(localStorage.getItem(portKey));
  let dialog = $state<HTMLDialogElement>(null!);
  let port = $state(Number.isInteger(savedPort) && savedPort >= 1024 && savedPort <= 65535 ? savedPort : 8420);
  let https = $state(localStorage.getItem(httpsKey) === 'true');
  let confirm = $state<'note' | 'full'>(localStorage.getItem(confirmKey) === 'full' ? 'full' : 'note');
  let busy = $state(false);
  let problem = $state('');
  let copied = $state('');
  const validPort = $derived(Number.isInteger(port) && port >= 1024 && port <= 65535);
  const address = $derived(status.urls[0] ?? '');
  const others = $derived(status.urls.slice(1));
  const shown = (url: string) => url.replace(/\/\?k=.*$/, '');
  const devices = $derived(status.clients === 0 ? 'Waiting for a device' :
    status.clients === 1 ? '1 device connected' : `${status.clients} devices connected`);

  async function run(action: () => Promise<void>) {
    if (busy) return;
    busy = true;
    problem = '';
    try { await action(); } catch (error) { problem = String(error); } finally { busy = false; }
  }
  const deploy = () => run(async () => {
    localStorage.setItem(portKey, String(port));
    localStorage.setItem(httpsKey, String(https));
    localStorage.setItem(confirmKey, confirm);
    await host.start(port, https, confirm);
  });
  const takeDown = () => run(() => host.stop());
  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      copied = url;
      setTimeout(() => { if (copied === url) copied = ''; }, 1600);
    } catch { copied = ''; }
  }

  onMount(() => {
    void run(() => host.refresh());
    return showFocusedDialog(dialog).destroy;
  });
</script>

<PopupWindow title="Web Server" closeLabel="Close Web Server" class="dialog web-server-dialog" titleId="web-server-title" bind:dialog {onclose} onkeydown={wrapDialogTab}>
  <div class="state" class:live={status.running} role="status">
    <span class="dot" aria-hidden="true"></span>
    {#if status.running}
      <strong>Live on port {status.port}</strong><span class="sep" aria-hidden="true">·</span><span>{status.https ? 'HTTPS' : 'HTTP'}</span><span class="sep" aria-hidden="true">·</span><span>{devices}</span>
    {:else}
      <strong>Offline</strong><span class="sep" aria-hidden="true">·</span><span>Not shared on your network</span>
    {/if}
  </div>

  {#if status.running}
    <div class="live-panel">
      {#if status.qrSvg}
        <figure class="qr">
          <img alt="QR code for the web address" src={'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(status.qrSvg)} />
          <figcaption>Scan with your tablet's camera</figcaption>
        </figure>
      {/if}
      <div class="details">
        <span class="label" id="web-server-address">Or type this address into its browser</span>
        <div class="address" aria-labelledby="web-server-address">
          <code class="web-server-url" title={address}>{shown(address)}</code>
          <button type="button" class="copy" onclick={() => copy(address)}>{copied === address ? 'Copied' : 'Copy link'}</button>
        </div>
        <ul class="facts">
          <li>Projects open on this PC appear as tabs on the tablet.</li>
          <li>Edits on either side show up on the other as you make them.</li>
          <li>Save on the tablet saves the project on this PC.</li>
        </ul>
        {#if others.length}
          <details class="others">
            <summary>Other network addresses</summary>
            <ul>
              {#each others as url (url)}
                <li><code title={url}>{shown(url)}</code>
                  <button type="button" class="copy small" onclick={() => copy(url)}>{copied === url ? 'Copied' : 'Copy'}</button></li>
              {/each}
            </ul>
          </details>
        {/if}
      </div>
    </div>
    {#if status.https}
      <p class="note">This PC made its own certificate, so a browser warns about it the first time. Choose to continue to the site (in Chrome: Advanced, then Proceed). The Splash Animator app checks the certificate from the link instead.</p>
    {/if}
    <p class="note"><span aria-hidden="true">🔒</span> The link carries a private key. Only devices you give it to can connect, until you take the server down.</p>
  {:else}
    <div class="intro">
      <svg class="hero" viewBox="0 0 64 64" aria-hidden="true">
        <rect x="6" y="14" width="34" height="42" rx="5" />
        <rect x="11" y="19" width="24" height="30" rx="1.5" class="screen" />
        <path d="M44 22a12 12 0 0 1 12 12M44 29a5 5 0 0 1 5 5" class="waves" />
        <circle cx="44" cy="34" r="2.2" class="spot" />
      </svg>
      <div>
        <h3>Draw on your tablet</h3>
        <p>Share Splash Animator with tablets and other computers on your Wi‑Fi. They open your current projects in their browser, and edits sync both ways live.</p>
      </div>
    </div>
    <label class="port">
      <span class="label">Port</span>
      <input type="number" min="1024" max="65535" step="1" bind:value={port} disabled={busy} aria-invalid={!validPort} />
      <span class="hint">{validPort ? 'Any free port from 1024 to 65535' : 'Choose a port from 1024 to 65535'}</span>
    </label>
    <fieldset class="protocol" disabled={busy}>
      <legend class="label">Connection</legend>
      <label><input type="radio" name="web-server-protocol" value={false} bind:group={https} /> <span><strong>HTTP</strong> Opens without warnings. Browsers limit some features on plain HTTP, such as smooth brush input.</span></label>
      <label><input type="radio" name="web-server-protocol" value={true} bind:group={https} /> <span><strong>HTTPS</strong> Encrypted, with every browser feature. The browser asks you to accept this PC's certificate once.</span></label>
    </fieldset>
    <fieldset class="protocol" disabled={busy}>
      <legend class="label">After a device's edit</legend>
      <label><input type="radio" name="web-server-confirm" value="note" bind:group={confirm} /> <span><strong>Short confirmation</strong> The device that drew gets a short note instead of its own edit back. About half the data per stroke.</span></label>
      <label><input type="radio" name="web-server-confirm" value="full" bind:group={confirm} /> <span><strong>Full changes</strong> The PC sends every edit back to the device that made it as well.</span></label>
    </fieldset>
    <p class="note">The first time, Windows may ask to let Splash Animator through the firewall. Allow it on private networks so your tablet can connect.</p>
  {/if}

  {#if problem}<p class="problem" role="alert">{problem}</p>{/if}

  <footer>
    {#if status.running}
      <button type="button" class="danger" disabled={busy} onclick={takeDown}>Take down</button>
      <button type="button" class="primary" onclick={onclose}>Done</button>
    {:else}
      <button type="button" onclick={onclose}>Cancel</button>
      <button type="button" class="primary" disabled={busy || !validPort} onclick={deploy}>{busy ? 'Starting…' : 'Deploy'}</button>
    {/if}
  </footer>
</PopupWindow>

<style>
  :global(.web-server-dialog) {
    --ws-panel: color-mix(in srgb, var(--surface-dark) 90%, var(--surface-text));
    --ws-line: color-mix(in srgb, var(--surface-dark) 70%, var(--surface-text));
    --ws-muted: color-mix(in srgb, var(--surface-text) 62%, var(--surface-dark));
    --ws-live: #3ecf8e;
    position: fixed;
    width: min(600px, calc(100vw - 32px));
    color: inherit;
    font-size: 13px;
    line-height: 1.45;
  }
  :global(.web-server-dialog::backdrop) { background: #11151cbf; backdrop-filter: blur(4px); }
  :global(.web-server-dialog .popup-body) { padding: 18px 22px 20px; display: grid; gap: 16px; }

  .state {
    display: flex; align-items: center; gap: 8px;
    padding: 9px 12px; border-radius: 8px;
    background: var(--ws-panel); border: 1px solid var(--ws-line);
    color: var(--ws-muted);
  }
  .state strong { color: var(--surface-text); font-weight: 600; }
  .sep { opacity: 0.6; }
  .dot { width: 9px; height: 9px; border-radius: 50%; background: var(--ws-muted); flex: none; }
  .state.live { border-color: color-mix(in srgb, var(--ws-live) 45%, transparent); background: color-mix(in srgb, var(--ws-live) 10%, var(--surface-dark)); }
  .state.live .dot { background: var(--ws-live); box-shadow: 0 0 0 0 color-mix(in srgb, var(--ws-live) 60%, transparent); animation: pulse 1.8s ease-out infinite; }
  @keyframes pulse { to { box-shadow: 0 0 0 7px transparent; } }
  @media (prefers-reduced-motion: reduce) { .state.live .dot { animation: none; } }

  .intro { display: flex; gap: 16px; align-items: center; }
  .intro h3 { margin: 0 0 4px; font-size: 15px; color: var(--surface-text); }
  .intro p { margin: 0; color: var(--ws-muted); }
  .hero { width: 64px; height: 64px; flex: none; }
  .hero rect { fill: var(--accent-subtle); stroke: var(--accent-border); stroke-width: 2; }
  .hero .screen { fill: var(--accent-surface); stroke: none; }
  .hero .waves { fill: none; stroke: var(--accent); stroke-width: 2.4; stroke-linecap: round; }
  .hero .spot { fill: var(--accent); }

  .label { display: block; font-size: 11px; font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase; color: var(--ws-muted); }
  .port { display: grid; grid-template-columns: auto 120px 1fr; align-items: center; gap: 6px 12px; }
  .port input { width: 100%; padding: 7px 9px; border-radius: 6px; font-variant-numeric: tabular-nums; font-size: 14px; }
  .port input[aria-invalid='true'] { outline: 1px solid #e5484d; }
  .hint { color: var(--ws-muted); font-size: 12px; }

  .protocol { margin: 0; padding: 0; border: 0; display: grid; gap: 6px; }
  .protocol legend { margin-bottom: 6px; }
  .protocol label { display: flex; gap: 8px; align-items: flex-start; color: var(--ws-muted); cursor: pointer; }
  .protocol label input { margin-top: 3px; }
  .protocol strong { color: var(--surface-text); margin-right: 4px; }

  .live-panel { display: grid; grid-template-columns: 196px 1fr; gap: 20px; align-items: start; }
  .qr { margin: 0; display: grid; gap: 8px; justify-items: center; }
  .qr img {
    width: 196px; height: 196px; display: block; padding: 8px; border-radius: 12px;
    background: #fff; image-rendering: pixelated; box-shadow: 0 6px 24px #0006;
  }
  .qr figcaption { font-size: 12px; color: var(--ws-muted); }
  .details { display: grid; gap: 10px; min-width: 0; }
  .address {
    display: flex; align-items: center; gap: 8px; padding: 6px 6px 6px 12px;
    border-radius: 8px; background: var(--ws-panel); border: 1px solid var(--ws-line);
  }
  .address code {
    flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    font-size: 15px; font-weight: 600; color: var(--surface-text); user-select: all;
  }
  .copy { flex: none; border-radius: 6px; padding: 5px 10px; }
  .copy.small { padding: 2px 8px; font-size: 11px; }
  .facts { margin: 2px 0 0; padding: 0; list-style: none; display: grid; gap: 5px; color: var(--ws-muted); }
  .facts li { position: relative; padding-left: 18px; }
  .facts li::before { content: '✓'; position: absolute; left: 0; color: var(--ws-live); font-weight: 700; }
  .others summary { cursor: pointer; color: var(--ws-muted); font-size: 12px; }
  .others ul { margin: 6px 0 0; padding: 0; list-style: none; display: grid; gap: 4px; }
  .others li { display: flex; align-items: center; gap: 8px; }

  .note { margin: 0; font-size: 12px; color: var(--ws-muted); }
  .problem {
    margin: 0; padding: 8px 12px; border-radius: 8px;
    color: #ffd9df; background: #4a2f37; border: 1px solid #6d3f4b;
  }

  footer { display: flex; justify-content: flex-end; gap: 8px; padding-top: 4px; }
  footer button { min-width: 96px; padding: 7px 14px; border-radius: 6px; font-weight: 600; }
  footer .danger { margin-right: auto; color: #ffd9df; background: #4a2f37; border-color: #6d3f4b; }
  footer .danger:hover:not(:disabled) { background: #5a3540; border-color: #87505e; }
  footer .primary { color: var(--on-brand); background: var(--brand); border-color: var(--brand); }
  footer .primary:hover:not(:disabled) { background: var(--brand-hover); border-color: var(--brand-hover); }

  @media (max-width: 520px) {
    .live-panel { grid-template-columns: 1fr; justify-items: center; }
    .port { grid-template-columns: auto 1fr; }
    .hint { grid-column: 1 / -1; }
  }
</style>
