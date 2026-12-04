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

<PopupWindow title="Splash Animator Update" closeDisabled={!!phase || encoderBusy === 'installing'} closeLabel="Close Update" class="dialog popup-update-dialog" titleId="update-title" bind:dialog {onclose} onkeydown={wrapDialogTab}
  oncancel={event => { if (phase || encoderBusy === 'installing') event.preventDefault(); }}>
  <dl>
    <div><dt>Installed version</dt><dd data-testid="installed-version">{$desktopUpdate.installed}</dd></div>
    <div><dt>Latest version</dt><dd data-testid="latest-version">{$desktopUpdate.release?.latest ?? '—'}</dd></div>
  </dl>
  <label class="prerelease-option">
    <input type="checkbox" checked={$desktopUpdate.includePrereleases} disabled={!!phase || $desktopUpdate.checking}
      onchange={event => { problem = ''; setPrereleaseSubscription(event.currentTarget.checked); }} />
    Subscribe to prereleases
  </label>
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
  <footer>
    <button disabled={!!phase || $desktopUpdate.checking} onclick={() => { problem = ''; void checkDesktopUpdate(); void checkEncoder(); }}>
      Check again
    </button>
    {#if $desktopUpdate.release?.ticket}
      <button class="install" disabled={!!phase || encoderBusy === 'installing' || !!blocked || $desktopUpdate.checking} onclick={update}>Download and install</button>
    {/if}
  </footer>
  {#if desktop}
    <section aria-label="Video encoder">
      <h3>Video encoder</h3>
      <dl>
        <div><dt>Installed package</dt><dd>{installedEncoder?.version ?? (installedEncoder === null ? 'Not installed' : '—')}</dd></div>
        <div><dt>Latest package</dt><dd>{availableEncoder?.version ?? '—'}</dd></div>
      </dl>
      <p aria-live="polite">{encoderError || (encoderBusy === 'checking' ? 'Checking encoder version…'
        : encoderBusy === 'installing' ? 'Downloading and verifying the encoder…'
        : availableEncoder?.older ? 'The installed encoder is newer than the configured source.'
        : availableEncoder?.digest && installedEncoder?.digest === availableEncoder.digest ? 'Video encoder is up to date.' : '')}</p>
      {#if availableEncoder && !availableEncoder.older && availableEncoder.digest !== installedEncoder?.digest}
        <button disabled={!!encoderBusy || !!phase} onclick={installEncoder}>
          {installedEncoder ? 'Update video encoder' : 'Download video encoder'}
        </button>
      {/if}
    </section>
  {/if}
</PopupWindow>

<style>
  :global(.popup-update-dialog) {
    position: fixed;
    box-sizing: border-box;
    width: min(480px, calc(100vw - 32px));
    color: inherit;
  }
  :global(.popup-update-dialog::backdrop) { background: #11151cbf; backdrop-filter: blur(4px); }
  dl { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
  dl > div { padding: 12px; border: 1px solid var(--line); border-radius: 6px; }
  dd { margin: 6px 0 0; font-weight: 700; font-size: 18px; overflow-wrap: anywhere; }
  .prerelease-option { display: flex; align-items: center; gap: 8px; margin-bottom: 12px; }
  .status { min-height: 2.5em; }
  progress { display: block; width: 100%; margin-top: 8px; accent-color: var(--accent); }
  footer { display: flex; justify-content: flex-end; flex-wrap: wrap; gap: 8px; margin-top: 14px; }
  .install { border-color: var(--accent); }
</style>
