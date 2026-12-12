<script lang="ts">
  import PopupWindow from './PopupWindow.svelte';
  import { onMount, untrack } from 'svelte';
  import { showFocusedDialog, wrapDialogTab } from './dialog-focus';

  type Connection = { link: string; state: 'connecting' | 'connected' | 'offline'; detail?: string } | null;
  let { connection, onconnect, ondisconnect, onclose }: {
    connection: Connection;
    onconnect: (link: string) => void;
    ondisconnect: () => void;
    onclose: () => void;
  } = $props();

  const saved = (() => { try { return localStorage.getItem('splash-remote-link') ?? ''; } catch { return ''; } })();
  let dialog = $state<HTMLDialogElement>(null!);
  let field = $state<HTMLInputElement>(null!);
  let link = $state(untrack(() => connection?.link) ?? saved);
  let problem = $state('');
  let scanning = $state(false);

  /** What a link must look like: the address from the PC's Web Server window. */
  function check(text: string) {
    let url: URL;
    try { url = new URL(text.trim()); } catch { return 'Paste the whole link from the Web Server window on the PC.'; }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return 'A Web Server link starts with http:// or https://.';
    if (!url.searchParams.get('k')) return 'This link has no access key. Copy it again from the Web Server window.';
    if (url.protocol === 'https:' && !/^[0-9a-f]{64}$/i.test(url.searchParams.get('fp') ?? ''))
      return 'This HTTPS link has no certificate fingerprint. Copy it again from the Web Server window.';
  }
  const host = (text: string) => { try { return new URL(text).host; } catch { return text; } };

  function connect() {
    problem = check(link) ?? '';
    if (!problem) onconnect(link.trim());
  }
  async function paste() {
    problem = '';
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (text) link = text;
      else problem = 'The clipboard is empty.';
    } catch {
      problem = 'Pasting is not allowed here. Long-press the box and choose Paste.';
      field?.focus();
    }
  }
  async function scan() {
    if (scanning) return;
    scanning = true;
    problem = '';
    try {
      const scanner = await import('@tauri-apps/plugin-barcode-scanner');
      let permission = await scanner.checkPermissions();
      if (permission !== 'granted') permission = await scanner.requestPermissions();
      if (permission !== 'granted') { problem = 'Allow camera access to scan the code, or paste the link instead.'; return; }
      const result = await scanner.scan({ windowed: false, formats: [scanner.Format.QRCode] });
      const text = result.content.trim();
      link = text;
      problem = check(text) ?? '';
      if (!problem) onconnect(text);
    } catch (error) {
      const text = String(error);
      // Backing out of the camera is not a problem.
      if (!/cancel/i.test(text)) problem = `Could not scan: ${text}`;
    } finally { scanning = false; }
  }

  onMount(() => showFocusedDialog(dialog).destroy);
</script>

<PopupWindow title="Connect to Web Server" closeLabel="Close Connect to Web Server" class="dialog connect-web-server-dialog" titleId="connect-web-server-title" bind:dialog {onclose} onkeydown={wrapDialogTab}>
  {#if connection}
    <div class="state" class:live={connection.state === 'connected'} role="status">
      <span class="dot" aria-hidden="true"></span>
      {#if connection.state === 'connected'}
        <strong>Connected to {host(connection.link)}</strong>
      {:else if connection.state === 'connecting'}
        <strong>Connecting to {host(connection.link)}…</strong>
      {:else}
        <strong>Not connected</strong><span class="sep" aria-hidden="true">·</span><span>{connection.detail ?? 'Trying again…'}</span>
      {/if}
    </div>
    <p class="note">The PC's open projects appear as tabs here. Edits on either side show up on the other, and Save saves on the PC.</p>
  {:else}
    <p class="intro">On the PC, open <strong>Window › Web Server…</strong> and deploy it. Then scan its QR code with this device, or paste its link.</p>
    <button type="button" class="scan" disabled={scanning} onclick={scan}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M7 12h10" /></svg>
      {scanning ? 'Opening the camera…' : 'Scan QR code'}
    </button>
    <label class="link">
      <span class="label">Or paste the link</span>
      <span class="row">
        <input bind:this={field} type="url" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false"
          placeholder="http://192.168.1.20:8420/?k=…" bind:value={link}
          onkeydown={event => { if (event.key === 'Enter') { event.preventDefault(); connect(); } }} />
        <button type="button" onclick={paste}>Paste</button>
      </span>
    </label>
  {/if}

  {#if problem}<p class="problem" role="alert">{problem}</p>{/if}

  <footer>
    {#if connection}
      <button type="button" class="danger" onclick={ondisconnect}>Disconnect</button>
      <button type="button" class="primary" onclick={onclose}>Done</button>
    {:else}
      <button type="button" onclick={onclose}>Cancel</button>
      <button type="button" class="primary" disabled={!link.trim()} onclick={connect}>Connect</button>
    {/if}
  </footer>
</PopupWindow>

<style>
  :global(.connect-web-server-dialog) {
    --ws-panel: color-mix(in srgb, var(--surface-dark) 90%, var(--surface-text));
    --ws-line: color-mix(in srgb, var(--surface-dark) 70%, var(--surface-text));
    --ws-muted: color-mix(in srgb, var(--surface-text) 62%, var(--surface-dark));
    --ws-live: #3ecf8e;
    position: fixed;
    width: min(480px, calc(100vw - 32px));
    color: inherit;
    font-size: 13px;
    line-height: 1.45;
  }
  :global(.connect-web-server-dialog::backdrop) { background: #11151cbf; backdrop-filter: blur(4px); }
  :global(.connect-web-server-dialog .popup-body) { padding: 18px 22px 20px; display: grid; gap: 14px; }

  .intro, .note { margin: 0; color: var(--ws-muted); }
  .intro strong { color: var(--surface-text); }
  .state {
    display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
    padding: 9px 12px; border-radius: 8px;
    background: var(--ws-panel); border: 1px solid var(--ws-line); color: var(--ws-muted);
  }
  .state strong { color: var(--surface-text); font-weight: 600; }
  .sep { opacity: 0.6; }
  .dot { width: 9px; height: 9px; border-radius: 50%; background: var(--ws-muted); flex: none; }
  .state.live { border-color: color-mix(in srgb, var(--ws-live) 45%, transparent); background: color-mix(in srgb, var(--ws-live) 10%, var(--surface-dark)); }
  .state.live .dot { background: var(--ws-live); }

  .scan {
    display: flex; align-items: center; justify-content: center; gap: 10px;
    min-height: 48px; border-radius: 8px; font-size: 15px; font-weight: 600;
    color: var(--on-brand); background: var(--brand); border-color: var(--brand);
  }
  .scan svg { width: 22px; height: 22px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; }
  .label { display: block; margin-bottom: 6px; font-size: 11px; font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase; color: var(--ws-muted); }
  .row { display: flex; gap: 8px; }
  .row input { flex: 1; min-width: 0; padding: 8px 10px; border-radius: 6px; font-size: 14px; }
  .row button { flex: none; padding: 0 14px; border-radius: 6px; }
  .problem {
    margin: 0; padding: 8px 12px; border-radius: 8px;
    color: #ffd9df; background: #4a2f37; border: 1px solid #6d3f4b;
  }
  footer { display: flex; justify-content: flex-end; gap: 8px; padding-top: 4px; }
  footer button { min-width: 96px; min-height: 36px; padding: 7px 14px; border-radius: 6px; font-weight: 600; }
  footer .danger { margin-right: auto; color: #ffd9df; background: #4a2f37; border-color: #6d3f4b; }
  footer .primary { color: var(--on-brand); background: var(--brand); border-color: var(--brand); }
  footer .primary:hover:not(:disabled) { background: var(--brand-hover); border-color: var(--brand-hover); }
</style>
