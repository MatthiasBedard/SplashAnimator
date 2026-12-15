<script lang="ts">
  import PopupWindow from './PopupWindow.svelte';
  import { onMount, tick } from 'svelte';
  import { wrapDialogTab } from './dialog-focus';

  let {
    kind, name = $bindable(), folders, desktop, android, copy, busy, error, save, open, browse, close,
  }: {
    kind: 'open' | 'save' | 'link';
    name: string;
    folders: string[];
    desktop: boolean;
    android: boolean;
    copy: boolean;
    busy: boolean;
    error: string;
    save: (external: boolean) => Promise<void>;
    open: (folder: string) => Promise<unknown>;
    browse: () => Promise<unknown>;
    close: () => void;
  } = $props();
  let dialog = $state<HTMLDialogElement>(null!);
  let nameInput = $state<HTMLInputElement>();
  let progress = $state<HTMLElement>();
  let external = $state(false);

  onMount(() => {
    const element = dialog;
    element.showModal();
    const initial = kind === 'save' ? nameInput : element.querySelector<HTMLButtonElement>('.project-list button');
    initial?.focus();
    return () => { if (element.open) element.close(); };
  });

  async function run(action: () => Promise<unknown>) {
    const element = dialog;
    const origin = document.activeElement;
    const pending = action();
    await tick();
    if (busy && element.open && element.isConnected) progress?.focus({ preventScroll: true });
    await pending;
    await tick();
    if (element.open && element.isConnected && origin instanceof HTMLElement &&
        element.contains(origin) && !origin.matches(':disabled')) origin.focus();
  }

</script>

<PopupWindow title={kind === 'save' ? 'Save project' : kind === 'link' ? 'Link project' : 'Open project'} close={close} closeDisabled={busy}
  bind:dialog
  class="dialog file-dialog popup-project-file-dialog"
  aria-label={kind === 'save' ? 'Save project' : kind === 'link' ? 'Link project' : 'Open project'}
  onkeydown={wrapDialogTab}
  oncancel={(event) => { event.preventDefault(); if (!busy) close(); }}
>
  {#if kind === 'save'}
    <span class="eyebrow">PROJECT DIRECTORY</span>
    <h2>{copy ? 'Save a new copy' : 'Give your project a home'}</h2>
    <p>All editable vectors and project data stay together in a real <strong>.spl folder</strong>.</p>
    <form onsubmit={(event) => { event.preventDefault(); void run(() => save(external)); }}>
      <label>Project name<input class="name-input" bind:this={nameInput} bind:value={name} disabled={busy} /></label>
      {#if android}
        <label>Save in
          <select bind:value={external} disabled={busy}>
            <option value={false}>App library</option>
            <option value={true}>Device or network drive…</option>
          </select>
        </label>
      {/if}
      <p class="hint">
        {desktop || external ? 'Choose a parent folder in the next dialog.' : android ? 'Stored in the app library.' : 'Stored in the local development projects directory.'}
        Existing folders are never overwritten.
      </p>
      <button type="submit" class="primary-button" disabled={busy}>{busy ? 'Saving…' : 'Save project folder'}</button>
    </form>
  {:else if kind === 'link'}
    <span class="eyebrow">SHARED LIBRARY</span>
    <h2>Link a project</h2>
    <p>Its Library appears under <strong>Linked Projects</strong>. Assets you use stay in that project, and your edits are saved back into it.</p>
    {#if !folders.length}<p>No other saved .spl folders to link.</p>{/if}
    <div class="project-list">
      {#each folders as folder}
        <button type="button" disabled={busy} onclick={() => void run(() => open(folder))}>
          ▣ <span>{folder}</span><span>→</span>
        </button>
      {/each}
    </div>
  {:else}
    <span class="eyebrow">{android ? 'PROJECT FOLDERS' : 'LOCAL PROJECTS'}</span>
    <h2>Open a project</h2>
    {#if android}
      <button type="button" class="primary-button" disabled={busy} onclick={() => void run(browse)}>Browse device or network drive…</button>
      <p class="hint">Choose the <strong>.spl folder</strong> containing project.json. Network drives must be available in the Android folder picker.</p>
      <h3>App library</h3>
    {/if}
    {#if !folders.length}<p>{android ? 'No projects in the app library yet.' : 'No saved .spl folders yet. Save a project to get started.'}</p>{/if}
    <div class="project-list">
      {#each folders as folder}
        <button type="button" disabled={busy} onclick={() => void run(() => open(folder))}>
          ▣ <span>{folder}</span><span>→</span>
        </button>
      {/each}
    </div>
  {/if}
  {#if busy}
    <p role="status" tabindex="-1" bind:this={progress}>{kind === 'save' ? 'Saving project…' : kind === 'link' ? 'Linking project…' : 'Opening project…'}</p>
  {/if}
  {#if error}<p role="alert">{error}</p>{/if}
</PopupWindow>

<style>
  :global(.popup-project-file-dialog) {
    position: fixed;
    inset: 0;
    box-sizing: border-box;
    width: min(480px, calc(100vw - 32px));
    max-height: calc(100dvh - 32px);
    color: inherit;
  }
  :global(.popup-project-file-dialog::backdrop) {
    background: #11151cbf;
    backdrop-filter: blur(4px);
  }
</style>
