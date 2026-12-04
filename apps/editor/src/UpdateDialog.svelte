<script lang="ts">
  import PopupWindow from './PopupWindow.svelte';
  import { onMount } from 'svelte';
  import { showFocusedDialog, wrapDialogTab } from './dialog-focus';
  import {
    checkDesktopUpdate, desktopUpdate, downloadDesktopUpdate, installDesktopUpdate, updateError,
    setPrereleaseSubscription,
    type DownloadProgress,
  } from './desktop-update';

  import { invoke } from '@tauri-apps/api/core';
  import { encoderSource } from './encoder-source';

  let { desktop, onclose, getBlock }: { desktop: boolean; onclose: () => void; getBlock: () => string | undefined } = $props();
  const blocked = $derived(getBlock());
  let dialog = $state<HTMLDialogElement>(null!);
  let phase = $state<'downloading' | 'installing'>();
  let progress = $state<DownloadProgress>();
  let problem = $state('');
  type Encoder = { version: string; digest: string };
  let installedEncoder = $state<Encoder | null>();
  let availableEncoder = $state<Encoder & {older: boolean}>();
  let encoderBusy = $state<'' | 'checking' | 'installing'>('');
  let encoderError = $state('');
  let source = '';
  async function checkEncoder() {
    if (!desktop || encoderBusy) return;
    encoderBusy = 'checking';
    encoderError = '';
    availableEncoder = undefined;
    try {
      installedEncoder = await invoke<Encoder | null>('encoder_installed');
      source = encoderSource();
      availableEncoder = await invoke<Encoder & {older: boolean}>('encoder_check', { source });
    } catch (error) { encoderError = updateError(error); }
    finally { encoderBusy = ''; }
  }
  async function installEncoder() {
    if (!availableEncoder || encoderBusy || phase) return;
    encoderBusy = 'installing';
    encoderError = '';
    try {
      installedEncoder = await invoke<Encoder>('encoder_install', { source, digest: availableEncoder.digest });
    } catch (error) { encoderError = updateError(error); }
    finally { encoderBusy = ''; }
  }
  onMount(() => {
    void checkDesktopUpdate();
    void checkEncoder();
    const focus = showFocusedDialog(dialog);
    return focus.destroy;
  });

  async function update() {
    const ticket = $desktopUpdate.release?.ticket;
    if (!ticket || phase || encoderBusy === 'installing' || getBlock() || $desktopUpdate.checking) return;
    phase = 'downloading';
    progress = undefined;
    problem = '';
    try {
      await downloadDesktopUpdate(ticket, value => { progress = value; });
      const block = getBlock();
      if (block || $desktopUpdate.release?.ticket !== ticket || $desktopUpdate.checking) {
        problem = block ?? 'Check for updates again before installing.';
        return;
      }
      phase = 'installing';
      await installDesktopUpdate(ticket);
    } catch (cause) {
      problem = updateError(cause);
    } finally {
      phase = undefined;
    }
  }
</script>

{#snippet versions(installed: string, latest: string | undefined | null, app = false)}
  <dl class="versions">
    <div><dt>Installed</dt><dd data-testid={app ? 'installed-version' : undefined}>{installed}</dd></div>
    <div><dt>Latest</dt><dd data-testid={app ? 'latest-version' : undefined}>{latest ?? '—'}</dd></div>
  </dl>
{/snippet}

<PopupWindow title="Splash Animator Update" closeDisabled={!!phase || encoderBusy === 'installing'} closeLabel="Close Update" class="dialog popup-update-dialog" titleId="update-title" bind:dialog {onclose} onkeydown={wrapDialogTab}
  oncancel={event => { if (phase || encoderBusy === 'installing') event.preventDefault(); }}>
  <section aria-labelledby="application-update-heading">
    <div class="summary">
      <h3 id="application-update-heading"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="14" rx="2"/><path d="M3 8h18M8 21h8m-4-3v3"/></svg>Splash Animator</h3>
      {@render versions($desktopUpdate.installed, $desktopUpdate.release?.latest, true)}
    </div>
    <label class="prerelease-option">
      <input type="checkbox" checked={$desktopUpdate.includePrereleases} disabled={!!phase || $desktopUpdate.checking}
        onchange={event => { problem = ''; setPrereleaseSubscription(event.currentTarget.checked); }} />
      Subscribe to prereleases
    </label>
    <div class="actions">
      <div class="status" role="status">
        {#if phase === 'downloading'}
          <label for="update-progress">Downloading and verifying the update…</label>
          <progress id="update-progress" max={progress?.total ?? 1} value={progress?.total ? progress.received : undefined}></progress>
        {:else if phase === 'installing'}
          Installing the update. Splash Animator will close.
        {:else if $desktopUpdate.checking}
          Checking for updates…
        {:else if problem || $desktopUpdate.error}
          {problem || $desktopUpdate.error}
        {:else if $desktopUpdate.release?.unavailable}
          {$desktopUpdate.release.unavailable}
        {:else if $desktopUpdate.release?.ticket}
          {blocked ?? 'An update is available. Splash Animator will close to install it.'}
        {:else}
          No newer release is available.
        {/if}
      </div>
      {#if $desktopUpdate.release?.ticket}
        <button class="primary-button" disabled={!!phase || encoderBusy === 'installing' || !!blocked || $desktopUpdate.checking} onclick={update}>Download and install</button>
      {/if}
    </div>
  </section>
  {#if desktop}
    <section aria-labelledby="encoder-update-heading">
      <div class="summary">
        <h3 id="encoder-update-heading"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16m10-16v16M3 9h4m-4 6h4m10-6h4m-4 6h4"/></svg>Video encoder</h3>
        {@render versions(installedEncoder?.version ?? (installedEncoder === null ? 'Not installed' : '—'), availableEncoder?.version)}
      </div>
      <div class="actions">
        <p aria-live="polite">{encoderError || (encoderBusy === 'checking' ? 'Checking encoder version…'
          : encoderBusy === 'installing' ? 'Downloading and verifying the encoder…'
          : availableEncoder?.older ? 'The installed encoder is newer than the configured source.'
          : availableEncoder?.digest && installedEncoder?.digest === availableEncoder.digest ? 'Video encoder is up to date.'
          : availableEncoder ? (installedEncoder ? 'An encoder update is available.' : 'Needed for desktop video export.') : '')}</p>
        {#if availableEncoder && !availableEncoder.older && availableEncoder.digest !== installedEncoder?.digest}
          <button disabled={!!encoderBusy || !!phase} onclick={installEncoder}>
            {installedEncoder ? 'Update video encoder' : 'Download video encoder'}
          </button>
        {/if}
      </div>
    </section>
  {/if}
  <footer>
    <button disabled={!!phase || $desktopUpdate.checking || !!encoderBusy} onclick={() => { problem = ''; void checkDesktopUpdate(); void checkEncoder(); }}>
      Check again
    </button>
  </footer>
</PopupWindow>

<style>
  :global(.dialog.popup-update-dialog) {
    position: fixed;
    width: min(560px, calc(100vw - 24px));
    color: inherit;
  }
  :global(.popup-update-dialog .popup-body) { padding: 0; }
  :global(.popup-update-dialog::backdrop) { background: #11151cbf; backdrop-filter: blur(4px); }
  section { padding: 20px; display: grid; gap: 12px; }
  section + section, footer { border-top: 1px solid var(--accent-divider); }
  .summary { display: grid; grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr); gap: 16px; align-items: center; }
  h3 { display: flex; align-items: center; gap: 10px; margin: 0; font-size: 16px; font-weight: 600; }
  h3 svg {
    flex: none; width: 32px; height: 32px; padding: 6px; border-radius: 6px;
    color: var(--accent-text); background: var(--accent-subtle);
    fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round;
  }
  .versions { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; margin: 0; }
  dt { color: var(--accent-muted); font-size: 12px; }
  dd { margin: 3px 0 0; font-size: 14px; font-weight: 600; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
  .prerelease-option { display: inline-flex; align-items: center; gap: 7px; justify-self: start; }
  .prerelease-option input { margin: 0; }
  .actions { display: flex; align-items: center; justify-content: space-between; gap: 10px 16px; flex-wrap: wrap; }
  .actions p, .status { margin: 0; flex: 1 1 180px; line-height: 1.5; overflow-wrap: anywhere; }
  .actions button, footer button { padding: 6px 12px; }
  .actions .primary-button { width: auto; margin: 0; }
  progress { display: block; width: 100%; margin-top: 6px; accent-color: var(--accent); }
  footer { display: flex; justify-content: flex-end; padding: 10px 20px; background: var(--surface-dark); }
  @media (max-width: 520px) {
    section { padding: 16px; }
    .summary { grid-template-columns: 1fr; gap: 12px; }
    footer { padding-inline: 16px; }
  }
</style>
